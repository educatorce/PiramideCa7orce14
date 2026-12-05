import { createPyramid, pyramidProfile } from './piramide-antes.js?v=base-20261205';

const MASK_WIDTH_IN_FACE_WIDTHS = 1.95;

export function cover(vw, vh, w, h) {
  const scale = Math.max(w / vw, h / vh);
  const width = vw * scale, height = vh * scale;
  return { x: (w - width) / 2, y: (h - height) / 2, width, height };
}

const HEAD_OUTLINE = [10, 338, 284, 389, 454, 361, 397, 379, 152, 150, 172, 132, 234, 162, 54, 109];

function pose(points, video, w, h, mirrored, neutral) {
  const frame = cover(video.videoWidth, video.videoHeight, w, h);
  const sign = mirrored ? -1 : 1;
  function screen(i) {
    const p = points[i];
    return { x: sign * (frame.x + p.x * frame.width - w / 2), y: h / 2 - frame.y - p.y * frame.height };
  }
  const a = screen(33), b = screen(263), nose = screen(1);
  const roll = Math.atan2(sign * (b.y - a.y), sign * (b.x - a.x));
  const cos = Math.cos(roll), sin = Math.sin(roll);
  function local(i) {
    const p = screen(i);
    return { x: cos * p.x + sin * p.y, y: cos * p.y - sin * p.x };
  }
  const da = Math.hypot(nose.x-a.x,nose.y-a.y), db = Math.hypot(nose.x-b.x,nose.y-b.y);
  const depth = (a,b) => (points[a].z - points[b].z) * frame.width;
  const cheekDepth = depth(454,234);
  const foreheadDepth = depth(152,10);
  const yawEstimate = -sign * 2 * (db-da) / Math.max(da+db,.001);
  const left = local(234), right = local(454), chin = local(152), forehead = local(10);
  const visibleHeight = Math.max(1, forehead.y - chin.y);
  const yaw = Number.isFinite(cheekDepth) ? sign * Math.atan2(cheekDepth, Math.max(1,Math.abs(right.x-left.x))) : yawEstimate;
  const pitch = Number.isFinite(foreheadDepth) ? Math.atan2(foreheadDepth, visibleHeight) : 0;
  // Learn proportions while upright. Store a ratio so moving closer still works.
  const cheekSpan = Math.abs(right.x-left.x);
  const faceWidth = Math.hypot(cheekSpan, Number.isFinite(cheekDepth) ? cheekDepth : 0);
  if (faceWidth > 2 && Math.abs(pitch)<.24 && Math.abs(yaw)<.30) {
    const ratio = THREE.MathUtils.clamp(visibleHeight/faceWidth, 1, 1.75);
    neutral.ratio += (ratio-neutral.ratio)*(neutral.ready ? .10 : 1);
    neutral.ready = true;
  }
  const width = Math.max(faceWidth, visibleHeight*.78);
  const height = Math.max(visibleHeight, faceWidth*neutral.ratio);
  const nod = Math.max(0, Math.sin(pitch));
  // The facial landmarks move towards the nose in profile. The skull extends behind them.
  const skullOffset = -Math.sin(yaw) * width * .44;
  const cx = skullOffset + .7 * (left.x + right.x) / 2 + .3 * forehead.x;
  const outline = HEAD_OUTLINE.map(local);
  const base = Math.min(chin.y, ...outline.map(p => p.y)) - height * .13;
  // FaceMesh ends at the skin. Reserve space beyond the temples and above the forehead.
  for (const side of [-1, 1]) {
    const hairCenter = cx + (side * skullOffset < 0 ? -skullOffset : 0);
    outline.push({ x: hairCenter + side * width * (.64 + .20*Math.abs(Math.sin(yaw))), y: chin.y + height * .72 },
      { x: hairCenter + side * width * (.64 + .18*Math.abs(Math.sin(yaw))), y: chin.y + height * (1.10 + .13*nod) },
      { x: hairCenter + side * width * .43, y: chin.y + height * (1.32 + .18*nod) });
  }
  outline.push({ x: chin.x, y: base });
  // Track the entire gesture for coverage, but rotate the visible shell only a little.
  const shellYaw = .72 * Math.tanh(yaw);
  const shellPitch = .15 * Math.tanh(Math.max(0, pitch - .20));
  const shellRoll = .38 * Math.tanh(roll / .55);
  const { hull, pivotX, pivotY } = pyramidProfile(shellYaw,shellPitch);
  // The neck is behind the chin; its projection rises as the face points down.
  const anchorY = base + height*.10;
  const anchorX = cx;
  const delta = roll - shellRoll;
  const cd = Math.cos(delta), sd = Math.sin(delta);
  for (const p of outline) {
    const x = p.x-anchorX, y = p.y-anchorY;
    p.x = cd*x - sd*y;
    p.y = sd*x + cd*y;
  }
  let scale = width * MASK_WIDTH_IN_FACE_WIDTHS;
  // Fit the skull and chin inside every projected edge, including the tilted base.
  for (let i=0; i<hull.length; i++) {
    const a=hull[i], b=hull[(i+1)%hull.length];
    const nx=b[1]-a[1], ny=a[0]-b[0];
    const support=nx*(a[0]-pivotX) + ny*(a[1]-pivotY);
    if (support <= 1e-8) continue;
    for (const p of outline) scale=Math.max(scale,(nx*p.x+ny*p.y)/support);
  }
  const ox = -pivotX*scale, oy = -pivotY*scale;
  const cr = Math.cos(shellRoll), sr = Math.sin(shellRoll);
  return {
    x: cos*anchorX - sin*anchorY + cr*ox - sr*oy,
    y: sin*anchorX + cos*anchorY + sr*ox + cr*oy,
    scale, roll: shellRoll, yaw: shellYaw, pitch: shellPitch
  };
}

// Project the lid gap onto the perpendicular to the eye corners, in video pixels.
function eyeOpening(points, video, outer, inner, top, bottom) {
  const width = video.videoWidth, height = video.videoHeight;
  const dx = (points[inner].x - points[outer].x) * width;
  const dy = (points[inner].y - points[outer].y) * height;
  const gapX = (points[bottom].x - points[top].x) * width;
  const gapY = (points[bottom].y - points[top].y) * height;
  const lengthSquared = dx * dx + dy * dy;
  return lengthSquared > 1 ? Math.abs(dx * gapY - dy * gapX) / lengthSquared : Infinity;
}

function irisDirection(points, video, mirrored) {
  if (!points[468] || !points[473]) return null;
  let x = 0, y = 0, count = 0;
  for (const [left, right, top, bottom, iris] of [[33,133,159,145,468],[362,263,386,374,473]]) {
    const a = points[left], b = points[right], p = points[iris];
    const dx = (b.x-a.x)*video.videoWidth, dy = (b.y-a.y)*video.videoHeight;
    const span = Math.hypot(dx,dy);
    if (span < 2) continue;
    const ex = dx/span, ey = dy/span;
    const px = (p.x-(a.x+b.x)/2)*video.videoWidth;
    const py = (p.y-(a.y+b.y)/2)*video.videoHeight;
    const lidsX = (p.x-(points[top].x+points[bottom].x)/2)*video.videoWidth;
    const lidsY = (p.y-(points[top].y+points[bottom].y)/2)*video.videoHeight;
    x += (ex*px + ey*py)/span;
    y += (ey*lidsX - ex*lidsY)/span;
    count++;
  }
  return count ? { x: (mirrored ? -1 : 1)*4*x/count, y: 6*y/count } : null;
}

function expressiveOpening(left, right, samples) {
  // A wink or blink must not lower the reference for a relaxed pair of eyes.
  if (!Number.isFinite(left + right) || Math.min(left, right) < .19 ||
      Math.min(left, right) < .63 * Math.max(left, right)) return 0;
  const gap = (left + right) / 2;
  if (samples.length < 9) {
    samples.push(gap);
    samples.sort((a, b) => a - b);
    return 0;
  }
  // Follow a more relaxed posture slowly. Holding the eyes wide must not
  // redefine their resting position.
  const reference = samples[4];
  if (gap > reference * .72 && gap < reference * 1.10) samples[4] += .04 * (gap - reference);
  return THREE.MathUtils.clamp((gap / reference - 1.12) / .40, 0, 1);
}

export async function createScene(canvas, video) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: !matchMedia('(pointer: coarse)').matches });
  try {
    return setup(renderer, createPyramid(renderer.capabilities.getMaxAnisotropy()), canvas, video);
  } catch (error) {
    renderer.dispose();
    throw error;
  }
}

function setup(renderer, pyramid, canvas, video) {
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.25));
  renderer.outputEncoding = THREE.sRGBEncoding;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 3000);
  camera.position.z = 1000;
  const mask = new THREE.Group();
  mask.add(pyramid.model);
  scene.add(mask);
  const key = new THREE.DirectionalLight(0xffffff, 1.7);
  key.position.set(1, 2, 3);
  const fill = new THREE.DirectionalLight(0xbfd9ff, .25);
  fill.position.set(-2, -1, 2);
  const point = new THREE.PointLight(0xffffff, 1.2, 0, 2);
  point.position.set(-.6, .4, 1.2);
  const undersideLight = new THREE.DirectionalLight(0xffffff, .95);
  undersideLight.position.set(0, -1, 0);
  scene.add(key, fill, point, undersideLight, new THREE.AmbientLight(0x8899aa, .25));

  mask.visible = false;
  let target = null, smoothed = null, w = 0, h = 0, previous = 0;
  const neutral = { ratio: 1.28, ready: false };
  const restingSamples = [];
  let opening = 0;
  let gaze = null, closed = false;
  function reset() {
    target = smoothed = null;
    previous = 0;
    closed = false;
    neutral.ratio = 1.28; neutral.ready = false;
    restingSamples.length = 0;
    opening = 0;
    gaze = null;
    pyramid.resetEye();
    mask.visible = false;
  }
  const observer = new ResizeObserver(() => {
    w = canvas.clientWidth; h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    Object.assign(camera, { left: -w/2, right: w/2, top: h/2, bottom: -h/2 });
    camera.updateProjectionMatrix();
    reset();
  });
  observer.observe(canvas);
  function render(now) {
    if (target) {
      const blend = 1 - Math.exp(-Math.max(0, now - previous) / 15);
      if (!smoothed) smoothed = { ...target };
      for (const k of Object.keys(target)) smoothed[k] += (target[k] - smoothed[k]) * blend;
      mask.visible = true;
      mask.scale.setScalar(smoothed.scale);
      mask.position.set(smoothed.x,smoothed.y,0);
      mask.rotation.set(smoothed.pitch,smoothed.yaw,smoothed.roll,'ZXY');
      camera.position.z = Math.max(1000, smoothed.scale);
      if (camera.far < 2.5 * camera.position.z) {
        camera.far = 3 * camera.position.z;
        camera.updateProjectionMatrix();
      }
      pyramid.updateEye(Math.max(0, now - previous) / 1000, camera.position, closed, gaze, opening);
    }
    previous = now;
    renderer.render(scene, camera);
  }
  return {
    reset, render,
    setQuality(profile) {
      const ratio = Math.min(devicePixelRatio || 1, profile.pixelRatio);
      if (renderer.getPixelRatio() === ratio) return;
      renderer.setPixelRatio(ratio);
      // Keep CSS coordinates, pose calibration and tracking intact while resizing the buffer.
      if (w && h) renderer.setSize(w, h, false);
    },
    track(points, mirrored) {
      if (!points || !video.videoWidth || !w || !h) return reset();
      const left = eyeOpening(points, video, 33, 133, 159, 145);
      const right = eyeOpening(points, video, 362, 263, 386, 374);
      const threshold = closed ? .22 : .16;
      closed = left < threshold && right < threshold;
      opening = expressiveOpening(left, right, restingSamples);
      if (!closed) gaze = irisDirection(points, video, mirrored);
      target = pose(points, video, w, h, mirrored, neutral);
    }
  };
}



