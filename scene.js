const MASK_WIDTH_IN_FACE_WIDTHS = 1.95;

export function cover(vw, vh, w, h) {
  const scale = Math.max(w / vw, h / vh);
  const width = vw * scale, height = vh * scale;
  return { x: (w - width) / 2, y: (h - height) / 2, width, height };
}

const HEAD_OUTLINE = [10, 338, 284, 389, 454, 361, 397, 379, 152, 150, 172, 132, 234, 162, 54, 109];

function pose(points, video, w, h, mirrored, profile) {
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
  const yaw = THREE.MathUtils.clamp(-sign * 2 * (db-da) / Math.max(da+db,.001), -.5, .5);
  const left = local(234), right = local(454), chin = local(152), forehead = local(10);
  const height = Math.max(1, forehead.y - chin.y);
  // The cheeks approach each other in profile. Face height stays a useful size reference.
  const width = Math.max(Math.abs(right.x - left.x), height * .78);
  const cx = (left.x + right.x) / 2;
  const outline = HEAD_OUTLINE.map(local);
  const base = Math.min(chin.y, ...outline.map(p => p.y)) - height * .015;
  // FaceMesh ends at the skin. Reserve space beyond the temples and above the forehead.
  for (const side of [-1, 1]) {
    outline.push({ x: cx + side * width * .57, y: chin.y + height * .72 },
      { x: cx + side * width * .44, y: chin.y + height * .97 },
      { x: cx + side * width * .20, y: chin.y + height * 1.12 });
  }
  const edge = profile(yaw);
  const half = (edge.right - edge.left) / 2;
  const mid = (edge.left + edge.right) / 2;
  const slopeL = (edge.tip - edge.left) / edge.height;
  const slopeR = (edge.tip - edge.right) / edge.height;
  let scale = width * MASK_WIDTH_IN_FACE_WIDTHS;
  for (const p of outline) {
    const x = p.x - cx, y = p.y - base;
    scale = Math.max(scale, (slopeL*y - x) / half, (x - slopeR*y) / half);
  }
  const px = cx - mid * scale, py = base - edge.base * scale;
  return { x: cos*px - sin*py, y: sin*px + cos*py, scale, roll, yaw };
}

// Use the model's own projected sides to fit the head for each yaw angle.
function maskProfile(meshes, bounds, width, center) {
  const lower = bounds.min.y + .06 * (bounds.max.y - bounds.min.y);
  const rim = [];
  let tip;
  for (const [part, vertices] of meshes) {
    const index = part.geometry.index;
    for (const p of vertices) if (!tip || p.y > tip.y) tip = p;
    const count = index ? index.count : vertices.length;
    for (let i = 0; i < count; i += 3) {
      for (let j = 0; j < 3; j++) {
        const a = i + j, b = i + (j + 1) % 3;
        const p = vertices[index ? index.getX(a) : a], q = vertices[index ? index.getX(b) : b];
        if ((p.y < lower) === (q.y < lower)) continue;
        rim.push(p.clone().lerp(q, (lower - p.y) / (q.y - p.y)));
      }
    }
  }
  return yaw => {
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const project = p => ((p.x-center.x)*cos + (p.z-center.z)*sin) / width;
    let left = Infinity, right = -Infinity;
    for (const p of rim) {
      const x = project(p);
      left = Math.min(left, x); right = Math.max(right, x);
    }
    return { left, right, tip: project(tip), height: (tip.y-lower)/width, base: (lower-bounds.min.y)/width };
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
  const root = new THREE.Group();
  root.rotation.x = .4;
  root.add(model);
  root.updateMatrixWorld(true);
  // Measure the actual tilted mesh. A rotated bounding box includes empty space.
  const bounds = new THREE.Box3();
  const meshes = [];
  model.traverse(part => {
    if (!part.isMesh) return;
    const positions = part.geometry.getAttribute('position');
    const vertices = [];
    for (let i = 0; i < positions.count; i++) {
      const vertex = new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(part.matrixWorld);
      vertices.push(vertex);
      bounds.expandByPoint(vertex);
    }
    meshes.push([part, vertices]);
  });
  const width = bounds.max.x - bounds.min.x;
  const center = bounds.getCenter(new THREE.Vector3());
  const profile = maskProfile(meshes, bounds, width, center);
  // The live anchor is the chin. Give the mask a unit width and a base at y = 0.
  root.scale.setScalar(1 / width);
  root.position.set(-center.x / width, -bounds.min.y / width, -center.z / width);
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

  mask.visible = false;
  let target = null, smoothed = null, w = 0, h = 0, previous = 0;
  function reset() { target = null; smoothed = null; mask.visible = false; }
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
      mask.rotation.set(0,smoothed.yaw,smoothed.roll,'ZXY');
    }
    previous = now;
    renderer.render(scene, camera);
  }
  return {
    reset, render,
    track(points, mirrored) {
      if (!points || !video.videoWidth || !w || !h) return reset();
      target = pose(points, video, w, h, mirrored, profile);
    }
  };
}

