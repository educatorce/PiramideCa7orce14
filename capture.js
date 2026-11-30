import { cover } from './scene.js';

const LIMIT = 10000;
const HOLD = 320;

export function setupCapture({ camera, overlay, render, setReview, notify }) {
  const el = id => document.getElementById(id);
  const shutter = el('shutter'), flip = el('switch'), hint = el('instruction');
  const photo = el('photo'), clip = el('clip'), share = el('share');
  const canRecord = typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
  const audioButton = el('audio-toggle');
  audioButton.hidden = !canRecord;
  let microphone = null, audioRequest = 0;
  function releaseMicrophone() {
    audioRequest++;
    microphone?.getTracks().forEach(track => track.stop());
    microphone = null;
    audioButton.setAttribute('aria-pressed', 'false');
    audioButton.textContent = 'Audio desactivado';
  }
  audioButton.onclick = async () => {
    if (microphone) { releaseMicrophone(); return; }
    const request = ++audioRequest;
    audioButton.disabled = shutter.disabled = flip.disabled = true;
    audioButton.textContent = 'Activando audio…';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (request !== audioRequest || document.hidden) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      if (!stream.getAudioTracks().some(track => track.readyState === 'live')) {
        stream.getTracks().forEach(track => track.stop());
        throw new Error('No microphone');
      }
      microphone = stream;
      audioButton.setAttribute('aria-pressed', 'true');
      audioButton.textContent = 'Audio activado';
      for (const track of stream.getAudioTracks()) track.onended = () => {
        if (microphone !== stream) return;
        releaseMicrophone();
        stopRecording(true);
        notify('Se perdió el micrófono. Volvé a activar el audio.');
      };
    } catch {
      releaseMicrophone();
      notify('No se pudo activar el micrófono. Revisá el permiso y volvé a intentar.');
    } finally {
      audioButton.disabled = shutter.disabled = flip.disabled = false;
      if (!microphone) audioButton.textContent = 'Audio desactivado';
    }
  };
  const idleHint = canRecord ? 'Tocá para foto · Mantené para video' : 'Tocá para sacar una foto';
  hint.textContent = idleHint;
  const output = document.createElement('canvas');
  output.width = 720; output.height = 1280;
  const ctx = output.getContext('2d', { alpha: false });
  let phase = 'idle', press = null, holdTimer, limitTimer, session, started, file, url;

  function compose() {
    const w = output.width, h = output.height;
    const frame = cover(camera.videoWidth, camera.videoHeight, w, h);
    ctx.save();
    if (camera.classList.contains('mirror')) { ctx.translate(w, 0); ctx.scale(-1, 1); }
    ctx.drawImage(camera, frame.x, frame.y, frame.width, frame.height);
    ctx.restore();
    ctx.drawImage(overlay, 0, 0, w, h);
  }

  function resetControls() {
    clearTimeout(limitTimer);
    shutter.classList.remove('recording');
    shutter.style.removeProperty('--progress');
    hint.textContent = idleHint;
    flip.disabled = false;
    shutter.disabled = false;
    audioButton.disabled = false;
  }

  function show(blob, isVideo) {
    if (!blob?.size) throw new Error('La captura quedó vacía. Volvé a intentar.');
    const ext = isVideo ? (blob.type.includes('mp4') ? 'mp4' : 'webm') : 'png';
    file = new File([blob], 'CA7ORCE-' + Date.now() + '.' + ext, { type: blob.type });
    url = URL.createObjectURL(file);
    const media = isVideo ? clip : photo;
    media.src = url;
    media.hidden = false;
    el('again').textContent = isVideo ? 'Volver a grabar' : 'Volver a sacar';
    share.hidden = !navigator.canShare?.({ files: [file] });
    phase = 'review';
    releaseMicrophone();
    setReview(true);
    if (isVideo) clip.play().catch(() => {});
    (share.hidden ? el('save') : share).focus();
  }

  async function takePhoto() {
    phase = 'finishing'; flip.disabled = true;
    try {
      render(performance.now());
      compose();
      const blob = await new Promise(resolve => output.toBlob(resolve, 'image/png'));
      show(blob, false);
    } catch (e) { phase = 'idle'; notify(e.message); }
    finally { resetControls(); }
  }

  function stopRecording(discard = false) {
    if (phase !== 'recording') return;
    phase = 'finishing';
    session.discard = discard;
    clearTimeout(limitTimer);
    if (session.recorder.state !== 'inactive') session.recorder.stop();
  }

  function record() {
    if (press === null || phase !== 'idle') return;
    let stream;
    try {
      render(performance.now());
      compose();
      stream = output.captureStream(30);
      const withAudio = Boolean(microphone);
      if (microphone) {
        for (const track of microphone.getAudioTracks()) stream.addTrack(track.clone());
      }
      const mimeType = (withAudio ? ['video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'] :
        ['video/mp4', 'video/webm;codecs=vp8', 'video/webm'])
        .find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
      const current = { recorder, discard: false };
      const chunks = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => {
        current.discard = true;
        notify('No se pudo grabar el video. Volvé a intentar.');
        stopRecording(true);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach(track => track.stop());
        releaseMicrophone();
        resetControls();
        session = null;
        phase = 'idle';
        if (current.discard) return;
        try { show(new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type }), true); }
        catch (e) { notify(e.message); }
      };
      recorder.start();
      session = current;
      phase = 'recording';
      started = performance.now();
      shutter.classList.add('recording');
      flip.disabled = true;
      limitTimer = setTimeout(() => stopRecording(), LIMIT);
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      press = null;
      releaseMicrophone();
      resetControls();
      notify('Este navegador no pudo iniciar el video. Podés sacar una foto.');
    }
  }

  function begin(id) {
    if (phase !== 'idle' || press !== null || shutter.disabled || camera.readyState < 2) return false;
    press = id;
    flip.disabled = true;
    audioButton.disabled = true;
    if (canRecord) holdTimer = setTimeout(record, HOLD);
    return true;
  }
  function end(id, cancelled = false) {
    if (press === null || press !== id) return;
    press = null;
    clearTimeout(holdTimer);
    if (phase === 'recording') stopRecording(cancelled);
    else if (phase === 'idle' && !cancelled) takePhoto();
    else if (phase === 'idle') { flip.disabled = audioButton.disabled = false; }
  }

  shutter.addEventListener('pointerdown', e => {
    if (e.button === 0 && begin(e.pointerId)) shutter.setPointerCapture(e.pointerId);
  });
  shutter.addEventListener('pointerup', e => end(e.pointerId));
  shutter.addEventListener('pointercancel', e => end(e.pointerId, true));
  shutter.addEventListener('lostpointercapture', e => end(e.pointerId, true));
  shutter.addEventListener('contextmenu', e => e.preventDefault());
  shutter.addEventListener('keydown', e => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) begin(e.key); }
  });
  shutter.addEventListener('keyup', e => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); end(e.key); }
  });
  shutter.addEventListener('click', e => {
    if (e.detail === 0 && begin('assistive')) end('assistive');
  });
  window.addEventListener('blur', () => end(press, true));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { end(press, true); releaseMicrophone(); }
  });
  window.addEventListener('pagehide', () => { end(press, true); releaseMicrophone(); });

  el('save').onclick = () => {
    const a = document.createElement('a');
    a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove();
  };
  share.onclick = async () => {
    try { await navigator.share({ files: [file] }); }
    catch (e) { if (e.name !== 'AbortError') notify('No se pudo compartir. Podés guardar el archivo.'); }
  };
  el('again').onclick = () => {
    clip.pause(); clip.removeAttribute('src'); clip.load(); photo.removeAttribute('src');
    clip.hidden = photo.hidden = true;
    URL.revokeObjectURL(url); file = url = null;
    phase = 'idle'; press = null;
    setReview(false); shutter.focus();
  };

  return function afterRender(now) {
    if (phase !== 'recording') return;
    compose();
    const elapsed = Math.max(0, now - started);
    shutter.style.setProperty('--progress', Math.min(1, elapsed / LIMIT) + 'turn');
    hint.textContent = 'Grabando · ' + Math.max(0, Math.ceil((LIMIT - elapsed) / 1000)) + ' s';
    if (elapsed >= LIMIT) stopRecording();
  };
}

