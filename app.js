import { createScene } from './scene.js';
import { setupCapture } from './capture.js';
import { createPerformanceController } from './performance.js';

const el = id => document.getElementById(id);
const camera = el('camera'), overlay = el('overlay'), start = el('start');
let scenePromise, scene, mesh, active = false, reviewing = false, busy = false;
let generation = 0, submittedGeneration = -1, lastTime = -1, facing = 'user';
const detectorInput = document.createElement('canvas');
const detectorContext = detectorInput.getContext('2d', { alpha: false });
let pendingQuality;
const performanceController = createPerformanceController(profile => { pendingQuality = profile; });
let nextRender = 0, nextDetection = 0, detectorCost = 40;
let frameId, videoFrameId, cameraRequest = 0, resumeOnVisible = false;
let cameraOpening = false;
let noticeTimer;
function notify(message, temporary = false) {
  clearTimeout(noticeTimer);
  el('notice').textContent = message;
  el('notice').hidden = !message;
  if (temporary) noticeTimer = setTimeout(() => notify(''), 4000);
}
function resetTracking() {
  generation++;
  lastTime = -1;
  nextDetection = 0;
  nextRender = 0;
  performanceController.reset();
  scene?.reset();
  el('tracking').hidden = false;
}
function closeCamera() {
  active = false;
  cameraRequest++;
  cameraOpening = false;
  cancelAnimationFrame(frameId);
  if (videoFrameId !== undefined) camera.cancelVideoFrameCallback?.(videoFrameId);
  videoFrameId = undefined;
  resetTracking();
  camera.srcObject?.getTracks().forEach(track => track.stop());
  camera.srcObject = null;
}
const afterRender = setupCapture({
  camera, overlay, render: now => scene.render(now), notify,
  getRecordingProfile: () => performanceController.profile,
  async setReview(value) {
    reviewing = value;
    notify('');
    el('live').hidden = value; el('review').hidden = !value;
    if (value) closeCamera();
    else if (!document.hidden) await resumeCamera();
    else resumeOnVisible = true;
  }
});

function getScene() {
  if (!scenePromise) {
    scenePromise = createScene(overlay, camera).then(value => {
      scene = value;
      scene.setQuality(performanceController.profile);
      return value;
    }).catch(error => { scenePromise = null; throw error; });
  }
  return scenePromise;
}
function getDetector() {
  if (mesh) return mesh;
  const detector = new FaceMesh({
    locateFile: name => 'https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh@0.4.1633559619/' + name
  });
  detector.setOptions({ maxNumFaces: 1, refineLandmarks: true, minDetectionConfidence: .6, minTrackingConfidence: .6 });
  detector.onResults(result => {
    if (!active || reviewing || submittedGeneration !== generation) return;
    const points = result.multiFaceLandmarks?.[0];
    scene.track(points, facing === 'user');
    el('tracking').hidden = Boolean(points);
  });
  mesh = detector;
  return mesh;
}
function detect(now) {
  if (!active || document.hidden || reviewing || !mesh || busy || now < nextDetection - 1 ||
      camera.readyState < 2 || camera.currentTime === lastTime) return;
  busy = true;
  const requestGeneration = generation;
  submittedGeneration = requestGeneration;
  lastTime = camera.currentTime;
  const detector = mesh;
  const profile = performanceController.profile;
  // Reserve the next slot when submitting, not after inference completes.
  // Keep a stable cadence despite small callback timing differences.
  const interval = 1000 / profile.detectionFps;
  nextDetection = Math.max(nextDetection + interval, now + interval - 1);
  const started = performance.now();
  const ratio = Math.min(1, profile.detectorSize / Math.max(camera.videoWidth, camera.videoHeight));
  const w = Math.max(1, Math.round(camera.videoWidth * ratio));
  const h = Math.max(1, Math.round(camera.videoHeight * ratio));
  if (detectorInput.width !== w || detectorInput.height !== h) {
    detectorInput.width = w; detectorInput.height = h;
  }
  // A rejection or synchronous canvas/detector error must release the busy flag.
  Promise.resolve().then(() => {
    if (requestGeneration !== generation) return;
    detectorContext.drawImage(camera, 0, 0, w, h);
    return detector.send({ image: detectorInput });
  }).catch(() => {
    if (requestGeneration !== generation) return;
    closeCamera();
    mesh = null;
    Promise.resolve(detector.close()).catch(() => {});
    showIntro('No se pudo cargar el seguimiento facial. Revisá tu conexión y volvé a intentar.');
  }).finally(() => {
    busy = false;
    if (requestGeneration === generation) {
      detectorCost = .8 * detectorCost + .2 * (performance.now() - started);
    }
    // If a fresh camera frame arrived during inference, consume it immediately.
    // busy + currentTime prevent overlapping work or processing a frame twice.
    detect(performance.now());
  });
}
function watchVideoFrames() {
  if (typeof camera.requestVideoFrameCallback !== 'function') return;
  const request = cameraRequest;
  const tick = now => {
    if (!active || request !== cameraRequest) return;
    videoFrameId = camera.requestVideoFrameCallback(tick);
    detect(performance.now());
  };
  videoFrameId = camera.requestVideoFrameCallback(tick);
}
function frame(now) {
  if (!active || document.hidden || reviewing) return;
  frameId = requestAnimationFrame(frame);
  // Advance a deadline instead of resetting it: 90/120 Hz screens still target 30 FPS.
  if (now < nextRender - .5) return;
  nextRender += 1000 / 30;
  if (nextRender <= now) nextRender = now + 1000 / 30;
  const started = performance.now();
  if (typeof camera.requestVideoFrameCallback !== 'function') detect(performance.now());
  // Resizing clears WebGL's drawing buffer; apply changes before drawing, never after.
  if (pendingQuality) { scene.setQuality(pendingQuality); pendingQuality = null; }
  scene.render(now);
  afterRender(now);
  performanceController.observe(now, performance.now() - started, detectorCost);
}
async function openCamera(mode) {
  closeCamera();
  const request = cameraRequest;
  cameraOpening = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: {
        width: { ideal: 1280 }, height: { ideal: 720 },
        frameRate: { ideal: 30, max: 30 }, facingMode: { ideal: mode }
      }
    });
    if (request !== cameraRequest || document.hidden || reviewing) {
      stream.getTracks().forEach(track => track.stop());
      return false;
    }
    const track = stream.getVideoTracks()[0];
    facing = track.getSettings?.().facingMode || mode;
    camera.classList.toggle('mirror', facing === 'user');
    camera.srcObject = stream;
    await camera.play();
    if (request !== cameraRequest || document.hidden || reviewing) {
      stream.getTracks().forEach(track => track.stop());
      return false;
    }
    active = true;
    watchVideoFrames();
    frameId = requestAnimationFrame(frame);
    return true;
  } catch (error) {
    stream?.getTracks().forEach(track => track.stop());
    if (request !== cameraRequest) return false;
    closeCamera();
    throw error;
  } finally {
    if (request === cameraRequest) cameraOpening = false;
  }
}
async function resumeCamera() {
  el('switch').disabled = el('shutter').disabled = true;
  try { await openCamera(facing); }
  catch {
    closeCamera();
    showIntro('No se pudo reactivar la cámara. Volvé a intentarlo.');
  } finally { el('switch').disabled = el('shutter').disabled = false; }
}
function showIntro(message) {
  camera.hidden = overlay.hidden = true;
  el('live').hidden = true;
  el('intro').hidden = false;
  start.disabled = false; el('start-label').textContent = 'Activar cámara';
  notify(message);
}
start.onclick = async () => {
  start.disabled = true; el('start-label').textContent = 'Activando…'; notify('');
  let openingCamera = false;
  try {
    await getScene();
    getDetector();
    openingCamera = true;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Unavailable');
    if (!await openCamera(facing)) {
      showIntro('Volvé a activar la cámara para continuar.');
      return;
    }
    camera.hidden = overlay.hidden = false;
    el('intro').hidden = true; el('live').hidden = false;
    el('shutter').focus();
  } catch (error) {
    closeCamera();
    const message = !openingCamera ? 'No se pudo cargar el filtro. Revisá tu conexión y volvé a intentar.'
      : error.name === 'NotAllowedError' ? 'Para activar el filtro, permití el acceso a la cámara en tu navegador.'
      : 'No se pudo abrir la cámara. Revisá que esté disponible y volvé a intentar.';
    showIntro(message);
  }
};
el('switch').onclick = async () => {
  const previous = facing;
  el('switch').disabled = el('shutter').disabled = true;
  notify('');
  try {
    await openCamera(previous === 'user' ? 'environment' : 'user');
    if (facing === previous) notify('Solo se encontró esta cámara.', true);
  } catch {
    try { await openCamera(previous); notify('No se pudo cambiar de cámara.', true); }
    catch { closeCamera(); showIntro('Se perdió la cámara. Volvé a activarla.'); }
  } finally { el('switch').disabled = el('shutter').disabled = false; }
};



// Stop the hardware stream as well as the drawing loop during review/backgrounding.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    resumeOnVisible = resumeOnVisible || (!reviewing && el('intro').hidden && (active || cameraOpening));
    closeCamera();
    el('shutter').disabled = el('switch').disabled = resumeOnVisible;
  } else if (resumeOnVisible && !reviewing) {
    resumeOnVisible = false;
    void resumeCamera();
  }
});
window.addEventListener('pagehide', () => {
  resumeOnVisible = resumeOnVisible || (!reviewing && el('intro').hidden && (active || cameraOpening));
  closeCamera();
});
window.addEventListener('pageshow', event => {
  if (event.persisted && resumeOnVisible && !reviewing && !document.hidden) {
    resumeOnVisible = false;
    void resumeCamera();
  }
});
