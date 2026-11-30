import { createScene } from './scene.js';
import { setupCapture } from './capture.js';

const el = id => document.getElementById(id);
const camera = el('camera'), overlay = el('overlay'), start = el('start');
let scenePromise, scene, mesh, active = false, reviewing = false, busy = false;
let generation = 0, submittedGeneration = -1, lastTime = -1, facing = 'user';
const mobile = matchMedia('(pointer: coarse)').matches;
const detectorInput = mobile ? document.createElement('canvas') : null;
const detectorContext = detectorInput?.getContext('2d', { alpha: false });
let lastRender = -Infinity, nextDetection = 0, detectorCost = 40;
let frameId;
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
  lastRender = -Infinity;
  scene?.reset();
  el('tracking').hidden = false;
}
function closeCamera() {
  active = false;
  cancelAnimationFrame(frameId);
  resetTracking();
  camera.srcObject?.getTracks().forEach(track => track.stop());
  camera.srcObject = null;
}
const afterRender = setupCapture({
  camera, overlay, render: now => scene.render(now), notify,
  setReview(value) {
    reviewing = value;
    resetTracking(); notify('');
    el('live').hidden = value; el('review').hidden = !value;
  }
});

function getScene() {
  if (!scenePromise) {
    scenePromise = createScene(overlay, camera).then(value => {
      scene = value;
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
function frame(now) {
  frameId = requestAnimationFrame(frame);
  if (document.hidden || reviewing) return;
  if (mobile && now - lastRender < 1000 / 30 - 1) return;
  lastRender = now;
  if (active && now >= nextDetection && !busy && camera.readyState >= 2 && camera.currentTime !== lastTime) {
    busy = true;
    submittedGeneration = generation;
    lastTime = camera.currentTime;
    const detector = mesh;
    let input = camera;
    if (detectorContext && camera.videoWidth && camera.videoHeight) {
      const ratio = Math.min(1, 480 / Math.max(camera.videoWidth, camera.videoHeight));
      const w = Math.max(1, Math.round(camera.videoWidth * ratio));
      const h = Math.max(1, Math.round(camera.videoHeight * ratio));
      if (detectorInput.width !== w || detectorInput.height !== h) {
        detectorInput.width = w; detectorInput.height = h;
      }
      detectorContext.drawImage(camera, 0, 0, w, h);
      input = detectorInput;
    }
    const started = performance.now();
    detector.send({ image: input }).catch(() => {
      if (submittedGeneration !== generation) return;
      closeCamera();
      mesh = null;
      Promise.resolve(detector.close()).catch(() => {});
      showIntro('No se pudo cargar el seguimiento facial. Revisá tu conexión y volvé a intentar.');
    }).finally(() => {
      busy = false;
      if (mobile && submittedGeneration === generation) {
        detectorCost = .8 * detectorCost + .2 * (performance.now() - started);
        nextDetection = started + Math.max(50, Math.min(150, detectorCost * 1.35));
      }
    });
  }
  scene.render(now);
  afterRender(now);
}
async function openCamera(mode) {
  closeCamera();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: { ideal: mode } }
  });
  const track = stream.getVideoTracks()[0];
  facing = track.getSettings?.().facingMode || mode;
  camera.classList.toggle('mirror', facing === 'user');
  camera.srcObject = stream;
  try { await camera.play(); }
  catch (error) { closeCamera(); throw error; }
  active = true;
  frameId = requestAnimationFrame(frame);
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
    await openCamera(facing);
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

