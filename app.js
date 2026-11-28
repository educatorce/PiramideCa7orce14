import { createScene } from './scene.js';
import { setupCapture } from './capture.js';

const el = id => document.getElementById(id);
const camera = el('camera'), overlay = el('overlay'), start = el('start');
let scenePromise, scene, mesh, active = false, reviewing = false, busy = false;
let generation = 0, submittedGeneration = -1, lastTime = -1, facing = 'user';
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
  scene?.reset();
  el('tracking').hidden = false;
}
function closeCamera() {
  active = false;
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
      requestAnimationFrame(frame);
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
  detector.setOptions({ maxNumFaces: 1, refineLandmarks: false, minDetectionConfidence: .6, minTrackingConfidence: .6 });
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
  requestAnimationFrame(frame);
  if (document.hidden || reviewing) return;
  if (active && !busy && camera.readyState >= 2 && camera.currentTime !== lastTime) {
    busy = true;
    submittedGeneration = generation;
    lastTime = camera.currentTime;
    const detector = mesh;
    detector.send({ image: camera }).catch(() => {
      if (submittedGeneration !== generation) return;
      closeCamera();
      mesh = null;
      Promise.resolve(detector.close()).catch(() => {});
      showIntro('No se pudo cargar el seguimiento facial. Revis� tu conexi�n y volv� a intentar.');
    }).finally(() => { busy = false; });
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
}
function showIntro(message) {
  scene?.intro();
  el('live').hidden = true;
  el('intro').hidden = false;
  start.disabled = false; start.textContent = 'Activar c�mara';
  notify(message);
}
start.onclick = async () => {
  start.disabled = true; start.textContent = 'Activando.'; notify('');
  let openingCamera = false;
  try {
    await getScene();
    getDetector();
    openingCamera = true;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Unavailable');
    await openCamera(facing);
    scene.live();
    el('intro').hidden = true; el('live').hidden = false;
    el('shutter').focus();
  } catch (error) {
    closeCamera();
    const message = !openingCamera ? 'No se pudo cargar el filtro. Revis� tu conexi�n y volv� a intentar.'
      : error.name === 'NotAllowedError' ? 'Para activar el filtro, permit� el acceso a la c�mara en tu navegador.'
      : 'No se pudo abrir la c�mara. Revis� que est� disponible y volv� a intentar.';
    showIntro(message);
  }
};
el('switch').onclick = async () => {
  const previous = facing;
  el('switch').disabled = el('shutter').disabled = true;
  notify('');
  try {
    await openCamera(previous === 'user' ? 'environment' : 'user');
    if (facing === previous) notify('Solo se encontr� esta c�mara.', true);
  } catch {
    try { await openCamera(previous); notify('No se pudo cambiar de c�mara.', true); }
    catch { closeCamera(); showIntro('Se perdi� la c�mara. Volv� a activarla.'); }
  } finally { el('switch').disabled = el('shutter').disabled = false; }
};
getScene().catch(() => notify('No se pudo cargar la vista previa. Toc� Activar c�mara para reintentar.'));

