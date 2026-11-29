// Adapted from the exterior pyramid in Antes De (js/piramide.js).
const B = 12.65, H = 18.7;

// The lower ring narrows towards the neck; dimensions are in model units.
const BEVEL = B * .16, COLLAR = B * .38;
const corners = [[-1,-1],[1,-1],[1,1],[-1,1]];

// Project the shell and collar vertices after yaw and pitch (roll is handled by the caller).
export function pyramidProfile(yaw, pitch) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const height = H / (2 * B);
  const vertices = [[0, height * cp]];
  for (const [sx,sz] of corners) {
    for (const [radius,y] of [[B,0],[COLLAR,-BEVEL]]) {
      const x=sx*radius/(2*B), z=sz*radius/(2*B);
      vertices.push([cy*x+sy*z, cp*y/(2*B)+sp*(sy*x-cy*z)]);
    }
  }
  vertices.sort((a,b) => a[0]-b[0] || a[1]-b[1]);
  function append(chain, p) {
    while (chain.length >= 2) {
      const a = chain[chain.length-2], b = chain[chain.length-1];
      if ((b[0]-a[0])*(p[1]-a[1]) > (b[1]-a[1])*(p[0]-a[0])) break;
      chain.pop();
    }
    chain.push(p);
  }
  const lower = [], upper = [];
  for (const p of vertices) append(lower,p);
  for (let i=vertices.length-1; i>=0; i--) append(upper,vertices[i]);
  // The pivot sits just inside the lower rim, towards the back of the head.
  return { hull: lower.slice(0,-1).concat(upper.slice(0,-1)),
    pivotX: -.075*sy, pivotY: .045*cp + .075*cy*sp };
}

export function createPyramid(maxAnisotropy) {
  const CZ = 0, L = Math.hypot(B, H);
  const hw = y => B * (1 - y / H);                         // semiancho de la pirámide a la altura y
  const grp = new THREE.Group();

  // Estuco azul rugoso (como la pirámide de referencia)
  const bc = document.createElement('canvas'); bc.width = bc.height = 512;
  const bg = bc.getContext('2d');
  bg.fillStyle = '#3d7db4'; bg.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 9000; i++) {
    bg.fillStyle = Math.random() < 0.5 ? 'rgba(150,200,240,' + (0.05 + Math.random() * 0.12) + ')' : 'rgba(10,40,90,' + (0.05 + Math.random() * 0.14) + ')';
    const s = 1 + Math.random() * 4; bg.fillRect(Math.random() * 512, Math.random() * 512, s, s);
  }
  const brick = new THREE.CanvasTexture(bc);
  brick.wrapS = brick.wrapT = THREE.RepeatWrapping; brick.encoding = THREE.sRGBEncoding; brick.anisotropy = Math.min(4, maxAnisotropy);
  const stoneMat = new THREE.MeshStandardMaterial({ map: brick, roughness: 0.95 });

  const pos = [], uv = [];
  const PT = {
    front: (s, y) => [s, y, CZ + hw(y)], back: (s, y) => [s, y, CZ - hw(y)],
    right: (s, y) => [hw(y), y, CZ + s], left: (s, y) => [-hw(y), y, CZ + s]
  };
  const NRM = { front: [0, B, H], back: [0, B, -H], right: [H, B, 0], left: [-H, B, 0] };
  function tri(face, a, b, c) {                            // a, b, c = [s, y]; se orienta solo hacia afuera
    const V = [a, b, c], P = V.map(v => PT[face](v[0], v[1])), n = NRM[face];
    const e1 = P[1].map((q, i) => q - P[0][i]), e2 = P[2].map((q, i) => q - P[0][i]);
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const order = (cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2]) >= 0 ? [0, 1, 2] : [0, 2, 1];
    for (const i of order) { pos.push(...P[i]); uv.push(V[i][0] / 6, V[i][1] * L / H / 6); }
  }
  for (const face of ['front', 'back', 'right', 'left']) tri(face, [-B, 0], [B, 0], [0, H]);
  function ringPoint(i, radius, y) {
    return [corners[i][0]*radius, y, corners[i][1]*radius];
  }
  function bevelTriangle(a,b,c) {
    for (const p of [a,b,c]) { pos.push(...p); uv.push(p[0]/6,p[2]/6); }
  }
  for (let i=0; i<4; i++) {
    const j=(i+1)%4;
    const a=ringPoint(i,B,0), b=ringPoint(j,B,0);
    const c=ringPoint(j,COLLAR,-BEVEL), d=ringPoint(i,COLLAR,-BEVEL);
    bevelTriangle(a,b,c);
    bevelTriangle(a,c,d);
  }
  const cap=corners.map((_,i)=>ringPoint(i,COLLAR,-BEVEL));
  bevelTriangle(cap[0],cap[1],cap[2]);
  bevelTriangle(cap[0],cap[2],cap[3]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  grp.add(new THREE.Mesh(geo, stoneMat));

  // El ojo en relieve (3D), en el centro de la cara frontal: globo circular blanco, pupila al frente y párpado azul
  const EY = 8.58;                                          // altura del centro del ojo sobre el suelo
  const SX = 1.7, SY = 1.7, SZ = 1.7, ZC0 = -0.3;          // el globo es una esfera (el párpado puede girar a su alrededor sin atravesarlo)
  const eyeG = new THREE.Group();
  const ballM = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.3 }));
  ballM.scale.set(SX, SY, SZ); ballM.position.z = ZC0; eyeG.add(ballM);
  // pupila: un abultamiento oscuro sobre la superficie del globo, mirando hacia el frente
  const dir = new THREE.Vector3(0, 0, 1);
  const pP = new THREE.Vector3(SX * dir.x, SY * dir.y, SZ * dir.z + ZC0);
  const pN = new THREE.Vector3(dir.x / SX, dir.y / SY, dir.z / SZ).normalize();
  const pupil = new THREE.Group();
  const pm = new THREE.Mesh(new THREE.SphereGeometry(0.6, 24, 12), new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.25 }));
  pm.scale.z = 0.3; pupil.add(pm);
  const glint = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  glint.position.set(-0.2, -0.22, 0.14)   /* en la mitad baja de la pupila: la alta queda bajo el párpado */; pupil.add(glint);
  pupil.position.copy(pP).addScaledVector(pN, -0.05);
  pupil.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), pN);
  eyeG.add(pupil);
  // párpado: casquete del mismo estuco azul, inclinado para que su borde haga un arco, con un reborde
  const lidTex = brick.clone(); lidTex.needsUpdate = true; lidTex.repeat.set(6, 3);
  const TH = 105 * Math.PI / 180, TILT = 15 * Math.PI / 180;   // TH - TILT = 90°: el borde del párpado pasa justo por el centro de la pupila
  const radius = SX * 1.12;
  const segments = 36, rows = 60;
  const lidGeo = new THREE.SphereGeometry(radius, segments, rows);
  const lid = new THREE.Mesh(lidGeo, new THREE.MeshStandardMaterial({ map: lidTex, roughness: .95, side: THREE.DoubleSide }));
  const lidG = new THREE.Group();
  lidG.position.z = ZC0;
  eyeG.add(lidG);
  lidG.add(lid);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1, .09 / radius, 6, 48),
    new THREE.MeshStandardMaterial({ color: 0x2f628f, roughness: .9 }));
  rim.rotation.x = Math.PI / 2;
  lidG.add(rim);
  eyeG.position.set(0, EY, CZ + hw(EY));
  eyeG.scale.setScalar(1.375);                              // tamaño del ojo (1 = original)
  eyeG.rotation.x = -Math.atan2(B, H);                     // el eje z del ojo sale perpendicular a la cara inclinada
  grp.add(eyeG);
  // La pupila sigue al usuario (con suavizado); el resto del ojo queda fijo
  const look = new THREE.Vector3(0, 0, 1), tgt = new THREE.Vector3(), eyeC = new THREE.Vector3(0, 0, ZC0), zAxis = new THREE.Vector3(0, 0, 1);
  let closure = 0, lift = 0;
  function updateEye(dt, target, closed, gaze = null, aperture = 0) {
    eyeG.updateWorldMatrix(true, false);
    tgt.copy(target); eyeG.worldToLocal(tgt).sub(eyeC).normalize();
    if (gaze) {
      tgt.x += gaze.x;
      tgt.y += gaze.y;
    }
    tgt.x = Math.max(-0.55, Math.min(0.55, tgt.x));       // límites para que la pupila no choque con el párpado
    tgt.y = Math.max(-0.6, Math.min(0.3, tgt.y));
    tgt.z = Math.sqrt(Math.max(0.05, 1 - tgt.x * tgt.x - tgt.y * tgt.y));
    look.lerp(tgt, 1 - Math.exp(-8 * dt)).normalize();
    const goal = closed ? 1 : 0;
    closure = THREE.MathUtils.lerp(closure, goal, 1 - Math.exp(-dt / (closed ? .019 : .036)));
    if (Math.abs(closure - goal) < .005) closure = goal;
    lift = THREE.MathUtils.lerp(lift, aperture, 1 - Math.exp(-dt / .05));
    const row = Math.round(THREE.MathUtils.lerp(TH / Math.PI - lift * .067, 1, closure) * rows);
    // SphereGeometry indices are ordered from the upper pole downwards.
    lidGeo.setDrawRange(0, row === rows ? lidGeo.index.count : segments * (6 * row - 3));
    const angle = Math.PI * row / rows;
    rim.visible = row < rows;
    rim.scale.setScalar(radius * Math.sin(angle));
    rim.position.y = radius * Math.cos(angle);
    lidG.rotation.x = -TILT - Math.asin(look.y);
    pP.set(SX * look.x, SY * look.y, SZ * look.z + ZC0);
    pN.set(look.x / SX, look.y / SY, look.z / SZ).normalize();
    pupil.position.copy(pP).addScaledVector(pN, -0.05);
    pupil.quaternion.setFromUnitVectors(zAxis, pN);
  }

  grp.scale.setScalar(1 / (2 * B));
  function resetEye() {
    closure = lift = 0;
    look.set(0, 0, 1);
  }
  return { model: grp, updateEye, resetEye };
}
