import { cover, createScene } from './scene.js?v=base-20261205';
import { setupCapture } from './capture.js?v=base-20261205';
import { createPerformanceController } from './performance.js?v=tracking-start-2';

const el = id => document.getElementById(id);
const camera = el('camera'), overlay = el('overlay'), start = el('start');
let scenePromise, detectorPromise, scene, mesh, active = false, reviewing = false, busy = false;
let generation = 0, submittedGeneration = -1, lastTime = -1, facing = 'user';
const mobile = matchMedia('(pointer: coarse)').matches;
const detectorInput = document.createElement('canvas');
const detectorContext = detectorInput.getContext('2d', { alpha: false });
let pendingQuality;
let pendingTap, submittedCrop;
const performanceController = createPerformanceController(profile => { pendingQuality = profile; }, mobile ? 0 : 1);
let nextRender = 0, nextDetection = 0, detectorCost = 0;
let warmingDetector = true;
let detectionTimer = null;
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
  pendingTap = null;
  lastTime = -1;
  detectorCost = 0;
  warmingDetector = true;
  nextDetection = 0;
  nextRender = 0;
  performanceController.reset();
  scene?.reset();
  el('tracking').textContent = 'Preparando seguimiento…';
  el('tracking').hidden = false;
}
function closeCamera() {
  active = false;
  cameraRequest++;
  cameraOpening = false;
  cancelAnimationFrame(frameId);
  clearTimeout(detectionTimer); detectionTimer = null;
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
  if (detectorPromise) return detectorPromise;
  const detector = new FaceMesh({
    locateFile: name => 'https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh@0.4.1633559619/' + name
  });
  detector.setOptions({ maxNumFaces: 1, refineLandmarks: true, minDetectionConfidence: .6, minTrackingConfidence: .6 });
  detector.onResults(result => {
    if (!active || reviewing || submittedGeneration !== generation) return;
    let points = result.multiFaceLandmarks?.[0];
    if (points && submittedCrop) {
      const { x, y, scale } = submittedCrop;
      points = points.map(point => ({
        ...point, x: x + point.x * scale, y: y + point.y * scale, z: point.z * scale
      }));
    }
    if (points) performanceController.recordFaceUpdate();
    scene.track(points, facing === 'user');
    el('tracking').textContent = 'Mira a la cámara';
    el('tracking').hidden = Boolean(points);
  });
  mesh = detector;
  // Download/configure the model separately from the first measured inference.
  detectorPromise = Promise.resolve().then(() => detector.initialize()).catch(error => {
    mesh = null; detectorPromise = null;
    Promise.resolve(detector.close()).catch(() => {});
    throw error;
  });
  return detectorPromise;
}
function detect(now) {
  if (!active || document.hidden || reviewing || !mesh || busy || now < nextDetection - 1 ||
      camera.readyState < 2 || (!pendingTap && camera.currentTime === lastTime)) return;
  busy = true;
  const crop = pendingTap;
  pendingTap = null;
  submittedCrop = crop;
  const requestGeneration = generation;
  submittedGeneration = requestGeneration;
  lastTime = camera.currentTime;
  const detector = mesh;
  const profile = performanceController.profile;
  // Reserve the next slot when submitting, not after inference completes.
  // Keep a stable cadence despite small callback timing differences.
  // Fast devices keep the 30 Hz target. Slow inference gets a short idle budget
  // so it cannot consume every available frame on a mobile CPU/GPU.
  const interval = Math.max(1000 / profile.detectionFps, detectorCost > 45 ? detectorCost * 1.2 : 0);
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
    if (crop) {
      const vw = camera.videoWidth, vh = camera.videoHeight;
      detectorContext.drawImage(camera, crop.x * vw, crop.y * vh,
        crop.scale * vw, crop.scale * vh, 0, 0, w, h);
    } else {
      detectorContext.drawImage(camera, 0, 0, w, h);
    }
    return detector.send({ image: detectorInput });
  }).catch(() => {
    if (requestGeneration !== generation) return;
    closeCamera();
    mesh = null; detectorPromise = null;
    Promise.resolve(detector.close()).catch(() => {});
    showIntro('No se pudo cargar el seguimiento facial. Revisá tu conexión y volvé a intentar.');
  }).finally(() => {
    busy = false;
    if (requestGeneration === generation) {
      // First inference may initialize the model on this camera session.
      if (warmingDetector) warmingDetector = false;
      else {
        const cost = performance.now() - started;
        detectorCost = detectorCost ? .8 * detectorCost + .2 * cost : cost;
      }
    }
    // The next animation/video callback schedules work in another task.
    // Never recurse from a promise: rendering and input must get a turn.
  });
}
function scheduleDetection() {
  if (!active || busy || detectionTimer !== null || document.hidden || reviewing) return;
  const request = cameraRequest;
  // Yield to the browser between inference calls, including synchronous WASM work.
  detectionTimer = setTimeout(() => {
    detectionTimer = null;
    if (request === cameraRequest) detect(performance.now());
  }, 0);
}
function watchVideoFrames() {
  if (typeof camera.requestVideoFrameCallback !== 'function') return;
  const request = cameraRequest;
  const tick = now => {
    if (!active || request !== cameraRequest) return;
    videoFrameId = camera.requestVideoFrameCallback(tick);
    scheduleDetection();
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
  // Resizing clears WebGL's drawing buffer; apply changes before drawing, never after.
  if (pendingQuality) { scene.setQuality(pendingQuality); pendingQuality = null; }
  scene.render(now);
  afterRender(now);
  // Some browsers expose rVFC but stop delivering callbacks. Keep a live fallback
  // even when that API exists; busy/currentTime still deduplicate every image.
  scheduleDetection();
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
        width: { ideal: mobile ? 960 : 1280 }, height: { ideal: mobile ? 540 : 720 },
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
    el('start-label').textContent = 'Cargando filtro…';
    await Promise.all([getScene(), getDetector()]);
    openingCamera = true;
    el('start-label').textContent = 'Activando cámara…';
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
el('live').onclick = event => {
  if (!active || reviewing || event.target.closest('button') ||
      !camera.videoWidth || !camera.videoHeight) return;
  const bounds = camera.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const frame = cover(camera.videoWidth, camera.videoHeight, bounds.width, bounds.height);
  const screenX = event.clientX - bounds.left;
  const x = ((facing === 'user' ? bounds.width - screenX : screenX) - frame.x) / frame.width;
  const y = (event.clientY - bounds.top - frame.y) / frame.height;
  const scale = .65;
  pendingTap = {
    x: Math.max(0, Math.min(1 - scale, x - scale / 2)),
    y: Math.max(0, Math.min(1 - scale, y - scale / 2)),
    scale
  };
  nextDetection = 0;
  scheduleDetection();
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

