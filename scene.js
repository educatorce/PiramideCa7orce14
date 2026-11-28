const OVAL = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];

export function cover(vw, vh, w, h) {
  const scale = Math.max(w / vw, h / vh);
  const width = vw * scale, height = vh * scale;
  return { x: (w - width) / 2, y: (h - height) / 2, width, height };
}

function pose(points, video, w, h, mirrored) {
  const frame = cover(video.videoWidth, video.videoHeight, w, h);
  let left = 1, right = 0, top = 1, bottom = 0;
  for (const i of OVAL) {
    const { x, y } = points[i];
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const a = points[33], b = points[263], nose = points[1];
  const roll = Math.atan2((b.y - a.y) * frame.height, (b.x - a.x) * frame.width);
  const distance = eye => Math.hypot((eye.x - nose.x) * frame.width, (eye.y - nose.y) * frame.height);
  const da = distance(a), db = distance(b);
  const yaw = 2 * (db - da) / Math.max(da + db, 0.001);
  const scale = Math.max(90, 2.5 * Math.max((right - left) * frame.width, (bottom - top) * frame.height));
  const x = frame.x + (left + right) * frame.width / 2 - w / 2;
  return {
    x: mirrored ? -x : x, y: h / 2 - frame.y - (top + bottom) * frame.height / 2 + scale * .3,
    scale, roll: THREE.MathUtils.clamp(mirrored ? roll : -roll, -.6, .6),
    yaw: THREE.MathUtils.clamp(mirrored ? yaw : -yaw, -.5, .5)
  };
}

export async function createScene(canvas, video) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  try {
    const asset = await new THREE.GLTFLoader().loadAsync('./assets/piramide.glb');
    return setup(renderer, asset.scene, canvas, video);
  } catch (error) {
    renderer.dispose();
    throw error;
  }
}

function setup(renderer, model, canvas, video) {
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputEncoding = THREE.sRGBEncoding;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 3000);
  camera.position.z = 1000;
  model.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  model.position.sub(center);
  model.position.x += .2;
  const root = new THREE.Group();
  root.rotation.x = .4;
  root.scale.setScalar(1.6 / (Math.max(size.x, size.y, size.z) || 1));
  root.add(model);
  const mask = new THREE.Group();
  mask.add(root);
  scene.add(mask);
  const key = new THREE.DirectionalLight(0xffffff, 1.7);
  key.position.set(1, 2, 3);
  const fill = new THREE.DirectionalLight(0xbfd9ff, .25);
  fill.position.set(-2, -1, 2);
  const point = new THREE.PointLight(0xffffff, 1.2, 0, 2);
  point.position.set(-.6, .4, 1.2);
  scene.add(key, fill, point, new THREE.AmbientLight(0x8899aa, .25));

  // A sculpted bust wears the same mask as the live camera during the intro.
  const outline = [[.66,-1.04],[.68,-.91],[.64,-.81],[.56,-.75],[.30,-.66],
    [.15,-.57],[.12,-.45],[.115,-.28],[.15,-.20],[.17,-.08],[.15,.04],[.01,.12]];
  const bust = new THREE.Mesh(
    new THREE.LatheGeometry(outline.map(([r,y]) => new THREE.Vector2(r,y)), 64),
    new THREE.MeshStandardMaterial({ color: 0x65596e, metalness: .28, roughness: .58 })
  );
  scene.add(bust);
  let target = null, smoothed = null, intro = true, w = 0, h = 0, previous = 0;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  function reset() { target = null; smoothed = null; mask.visible = intro; }
  const observer = new ResizeObserver(() => {
    w = canvas.clientWidth; h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    Object.assign(camera, { left: -w/2, right: w/2, top: h/2, bottom: -h/2 });
    camera.updateProjectionMatrix();
    reset();
  });
  observer.observe(canvas);
  function render(now) {
    if (intro) {
      const t = reducedMotion.matches ? .65 : now / 1150;
      mask.visible = true;
      mask.scale.setScalar(w * .54);
      mask.position.set(0,h * .035,0);
      mask.rotation.set(0, Math.sin(t) * .46, Math.sin(t * .5) * .045);
      bust.position.set(0,h * .035,-w * .12);
      bust.scale.set(w * .75,w * .75,w * .49);
      bust.rotation.y = Math.sin(t) * .16;
    } else if (target) {
      const blend = 1 - Math.exp(-Math.max(0, now - previous) / 28);
      if (!smoothed) smoothed = { ...target };
      for (const k of Object.keys(target)) smoothed[k] += (target[k] - smoothed[k]) * blend;
      mask.visible = true;
      mask.scale.setScalar(smoothed.scale);
      mask.position.set(smoothed.x,smoothed.y,0);
      mask.rotation.set(0,smoothed.yaw,smoothed.roll);
    }
    previous = now;
    renderer.render(scene, camera);
  }
  return {
    intro() { intro = true; bust.visible = true; reset(); },
    live() { intro = false; bust.visible = false; reset(); },
    reset, render,
    track(points, mirrored) {
      if (!points || !video.videoWidth || !w || !h) return reset();
      target = pose(points, video, w, h, mirrored);
    }
  };
}

