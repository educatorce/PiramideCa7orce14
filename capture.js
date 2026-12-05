import { cover } from './scene.js?v=base-20261205';
import { openMicrophone } from './microphone.js?v=mic-20261130';

const LIMIT = 10000;
const HOLD = 320;

export function setupCapture({ camera, overlay, render, setReview, notify, getRecordingProfile = () => ({ width: 720, height: 1280, fps: 30 }),
  requestMicrophone = openMicrophone }) {
  const el = id => document.getElementById(id);
  const shutter = el('shutter'), flip = el('switch'), hint = el('instruction');
  const photo = el('photo'), clip = el('clip'), share = el('share');
  const canRecord = typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
  let microphone = null, audioRequest = 0;
  function releaseMicrophone() {
    audioRequest++;
    microphone?.getTracks().forEach(track => track.stop());
    microphone = null;
  }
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
    if (isVideo) {
      clip.muted = false;
      clip.defaultMuted = false;
      clip.volume = 1;
      clip.removeAttribute('muted');
      clip.play().catch(() => notify('Tocá ▶ en el video para reproducirlo con sonido.'));
    }
    (share.hidden ? el('save') : share).focus();
  }

  async function takePhoto() {
    phase = 'finishing'; flip.disabled = true;
    try {
      output.width = 720; output.height = 1280;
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

  async function record() {
    if (press === null || phase !== 'idle') return;
    phase = 'requesting';
    hint.textContent = 'Activando micrófono…';
    const request = ++audioRequest;
    let stream;
    try {
      const mic = await requestMicrophone();
      if (request !== audioRequest || phase !== 'requesting' || press === null || document.hidden) {
        mic.getTracks().forEach(track => track.stop());
        return;
      }
      microphone = mic;
      if (!mic.getAudioTracks().some(track => track.readyState === 'live')) throw new Error('No microphone');
      for (const track of mic.getAudioTracks()) track.onended = () => {
        if (microphone !== mic) return;
        releaseMicrophone();
        stopRecording(true);
        notify('Se perdió el micrófono. Volvé a intentar grabar.');
      };
      // Select once per clip; never resize a canvas while its recorder is running.
      const profile = getRecordingProfile();
      output.width = profile.width; output.height = profile.height;
      render(performance.now());
      compose();
      stream = output.captureStream(profile.fps);
      for (const track of microphone.getAudioTracks()) {
        if (track.readyState !== 'live') continue;
        track.enabled = true;
        stream.addTrack(track);
      }
      if (!stream.getAudioTracks().length) throw new Error('No microphone');
      // Prefer a complete audio/video codec pair. A generic MP4 support check
      // does not tell us which audio codec will be selected by that browser.
      const formats = [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm', 'video/mp4'
      ];
      let recorder;
      for (const mimeType of formats) {
        if (!MediaRecorder.isTypeSupported(mimeType)) continue;
        try {
          recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 128000 });
          break;
        } catch { /* Try the next supported container/codec pair. */ }
      }
      if (!recorder) recorder = new MediaRecorder(stream, { audioBitsPerSecond: 128000 });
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
      if (request !== audioRequest) return;
      phase = 'idle';
      press = null;
      releaseMicrophone();
      resetControls();
      notify('No se pudo iniciar el video con audio. Revisá el permiso del micrófono y volvé a intentar.');
    }
  }

  function begin(id) {
    if (phase !== 'idle' || press !== null || shutter.disabled || camera.readyState < 2) return false;
    press = id;
    flip.disabled = true;
    if (canRecord) holdTimer = setTimeout(record, HOLD);
    return true;
  }
  function end(id, cancelled = false) {
    if (press === null || press !== id) return;
    press = null;
    clearTimeout(holdTimer);
    if (phase === 'requesting') {
      if (!cancelled) notify('Micrófono en preparación. Cuando termines de dar permiso, mantené presionado otra vez para grabar.');
      releaseMicrophone();
      phase = 'idle';
      resetControls();
    } else if (phase === 'recording') stopRecording(cancelled);
    else if (phase === 'idle' && !cancelled) takePhoto();
    else if (phase === 'idle') { flip.disabled = false; }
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
  el('again').onclick = async () => {
    el('again').disabled = true;
    clip.pause(); clip.removeAttribute('src'); clip.load(); photo.removeAttribute('src');
    clip.hidden = photo.hidden = true;
    URL.revokeObjectURL(url); file = url = null;
    phase = 'idle'; press = null;
    shutter.disabled = flip.disabled = true;
    try { await setReview(false); }
    finally {
      el('again').disabled = false;
      if (!document.hidden) shutter.disabled = flip.disabled = false;
      shutter.focus();
    }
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


