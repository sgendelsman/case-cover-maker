// 3D preview: a disc case standing upright, half open, with the cover art wrapped on it.
// Three.js loads only the first time the preview opens. Units are millimetres.

let THREE, OrbitControls, RoomEnvironment, RoundedBoxGeometry;
let caseStyle = null; // null = pick from the case type
let renderer, scene, camera, controls, caseGroup, inner, spineHinge, frontHinge, dims = null, raf = null;
let sheets = []; // the printed insert: outside art and its reverse, each one bending mesh
const disposables = [];
const el = id => document.getElementById(id);

async function loadThree() {
  if (THREE) return;
  THREE = await import('three');
  ({ OrbitControls } = await import('three/addons/controls/OrbitControls.js'));
  ({ RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js'));
  ({ RoundedBoxGeometry } = await import('three/addons/geometries/RoundedBoxGeometry.js'));
}

function initRenderer() {
  if (renderer) return;
  const host = el('pvCanvas');
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap; // soft, blurred shadows
  host.append(renderer.domElement);

  scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  camera = new THREE.PerspectiveCamera(32, 1, 1, 5000);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minDistance = 220;
  controls.maxDistance = 1100;
  controls.maxPolarAngle = Math.PI * 0.53; // don't go far under the floor

  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  // Light from high overhead, a little in front, so the shadow pools under the case like on a table.
  key.position.set(60, 700, 220);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -220, right: 220, top: 220, bottom: -220, near: 100, far: 1200 });
  key.shadow.radius = 14;
  key.shadow.blurSamples = 20;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.6;
  const fill = new THREE.DirectionalLight(0xffffff, 0.6); // shadowless fill from the camera side
  fill.position.set(-200, 200, 500);
  scene.add(key, fill, new THREE.HemisphereLight(0xffffff, 0xd8d8de, 0.5));

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.ShadowMaterial({ opacity: 0.22 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  new ResizeObserver(resize).observe(host);
}

function resize() {
  const host = el('pvCanvas');
  const w = host.clientWidth, h = host.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function track(x) { disposables.push(x); return x; }
function clearCase() {
  if (caseGroup) scene.remove(caseGroup);
  for (const d of disposables.splice(0)) d.dispose?.();
}

function sheetTexture(canvas) {
  const tex = track(new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

// Where the case's moving parts are for an opening angle o (radians), seen from above (x, z).
// The spine is its own piece, hinged to both halves: it turns o/2 about its back hinge A,
// and the front turns another o/2 about hinge B at the spine's other end. Fully open, all three lie flat.
function caseFrame(o) {
  const { S, t, L } = dims;
  const A = { x: -t / 2, z: -S / 2 - t / 2 };
  const a = -o / 2, b = -o;
  const rot = (ang, v) => ({ x: v.x * Math.cos(ang) + v.z * Math.sin(ang), z: -v.x * Math.sin(ang) + v.z * Math.cos(ang) });
  const Bl = rot(a, { x: 0, z: L - t });
  const B = { x: A.x + Bl.x, z: A.z + Bl.z };
  return { A, B, a, b, rot };
}

// The insert as seen from above: a line along the back, along the spine, and along the front,
// with soft bends between them. off = how far outside the plastic the paper sits.
// Returns sampled points and the running length along them.
function sheetPath(off, o) {
  const { P, S, t } = dims;
  const r = dims.bend;
  const { A, B, a, b, rot } = caseFrame(o);
  // Each face as a point and a direction, all on the outside of the case.
  const backP = { x: 0, z: -S / 2 - t - off }, backD = { x: -1, z: 0 };
  const sp = rot(a, { x: -t / 2 - off, z: 0 }), spineP = { x: A.x + sp.x, z: A.z + sp.z }, spineD = rot(a, { x: 0, z: 1 });
  const fp = rot(b, { x: 0, z: t / 2 + off }), frontP = { x: B.x + fp.x, z: B.z + fp.z }, frontD = rot(b, { x: 1, z: 0 });
  const meet = (p1, d1, p2, d2, fallback) => {
    const den = d1.x * d2.z - d1.z * d2.x;
    if (Math.abs(den) < 1e-4) return fallback;            // faces in line: no corner
    const s1 = ((p2.x - p1.x) * d2.z - (p2.z - p1.z) * d2.x) / den;
    return { x: p1.x + d1.x * s1, z: p1.z + d1.z * s1 };
  };
  const spineStart = { x: spineP.x + spineD.x * (-t / 2), z: spineP.z + spineD.z * (-t / 2) };
  const spineEnd = { x: spineP.x + spineD.x * (dims.L - t / 2), z: spineP.z + spineD.z * (dims.L - t / 2) };
  const corners = [
    { x: P + 30, z: backP.z },
    meet(backP, backD, spineP, spineD, spineStart),
    meet(spineP, spineD, frontP, frontD, spineEnd),
    { x: frontP.x + frontD.x * (P + 30), z: frontP.z + frontD.z * (P + 30) },
  ];
  const pts = [corners[0]];
  let spineFrom = 0, spineTo = 0;
  for (let i = 1; i < corners.length - 1; i++) {
    const p0 = corners[i - 1], p1 = corners[i], p2 = corners[i + 1];
    const l1 = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1e-6, l2 = Math.hypot(p2.x - p1.x, p2.z - p1.z) || 1e-6;
    const rr = Math.min(r, l1 * 0.45, l2 * 0.45);
    const A1 = { x: p1.x - (p1.x - p0.x) / l1 * rr, z: p1.z - (p1.z - p0.z) / l1 * rr };
    const B1 = { x: p1.x + (p2.x - p1.x) / l2 * rr, z: p1.z + (p2.z - p1.z) / l2 * rr };
    if (i === 2) spineTo = pts.length;
    for (let k = 0; k <= 24; k++) { // quadratic bend from A1 to B1, pulled toward the corner
      const q = k / 24, m = 1 - q;
      pts.push({ x: m * m * A1.x + 2 * m * q * p1.x + q * q * B1.x, z: m * m * A1.z + 2 * m * q * p1.z + q * q * B1.z });
    }
    if (i === 1) spineFrom = pts.length - 1;
  }
  pts.push(corners[3]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  const mid = (cum[spineFrom] + cum[spineTo]) / 2; // middle of the spine's flat part
  return { pts, cum, mid };
}
function pointAlong(path, L) {
  const { pts, cum } = path;
  let lo = 0, hi = cum.length - 1;
  L = Math.max(0, Math.min(L, cum[hi]));
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= L) lo = m; else hi = m; }
  const k = (L - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
  return { x: pts[lo].x + (pts[hi].x - pts[lo].x) * k, z: pts[lo].z + (pts[hi].z - pts[lo].z) * k };
}

// One printed sheet as a mesh: a strip of columns across its width, top and bottom rows.
// reverse = true for the inside art, which is the back of the same paper (so left and right swap).
function makeSheet(canvas, off, reverse) {
  const { R, c } = dims;
  const n = Math.ceil(c.w / 0.5), us = [];
  const pos = new Float32Array((n + 1) * 2 * 3), uv = new Float32Array((n + 1) * 2 * 2), idx = [];
  for (let j = 0; j <= n; j++) {
    const u = c.w * j / n; us.push(u);
    const cu = reverse ? c.w - u : u;              // where this column is on the designed artwork
    const U = (cu - R.all.x) / R.all.w;
    uv.set([U, 1 - (0 - R.all.y) / R.all.h, U, 1 - (c.h - R.all.y) / R.all.h], j * 4);
    if (j < n) { const a = j * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geo = track(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const mat = printMaterial(sheetTexture(canvas));
  mat.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  sheets.push({ mesh, off, us });
  return mesh;
}
function updateSheets(o) {
  const { R, c } = dims;
  const u0 = R.panel + c.spine / 2; // the sheet's spine centre sits on the case's spine centre
  for (const sh of sheets) {
    const path = sheetPath(sh.off, o);
    const pos = sh.mesh.geometry.attributes.position;
    sh.us.forEach((u, j) => {
      const p = pointAlong(path, path.mid + (u - u0));
      pos.setXYZ(j * 2, p.x, dims.yOff + c.h / 2, p.z);
      pos.setXYZ(j * 2 + 1, p.x, dims.yOff - c.h / 2, p.z);
    });
    pos.needsUpdate = true;
    sh.mesh.geometry.computeVertexNormals();
    sh.mesh.geometry.computeBoundingSphere();
  }
}

function printMaterial(tex) {
  // Paper under a clear plastic sleeve: matte print with a glossy coat on top.
  return track(new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.75, clearcoat: 1, clearcoatRoughness: 0.18 }));
}

// Faint rainbow bands, the way light splits off a disc's data surface.
function rainbowTexture() {
  const n = 512, cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const c = cv.getContext('2d');
  const g = c.createConicGradient(0.4, n / 2, n / 2);
  const hues = ['#f4f6fa', '#ffd9ec', '#f4f6fa', '#d4f0ff', '#e3ffd9', '#f4f6fa', '#fff1c9', '#f0d9ff', '#f4f6fa', '#d4f0ff', '#f4f6fa'];
  hues.forEach((h, i) => g.addColorStop(i / (hues.length - 1), h));
  c.fillStyle = g; c.fillRect(0, 0, n, n);
  const tex = track(new THREE.CanvasTexture(cv));
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Plastic for each case style. Blue and clear let light through, so the back of the
// printed insert shows through the tray tinted by the plastic.
const CASE_STYLES = {
  blue:  { color: 0x5f95ff, transmission: 0.92, roughness: 0.1, attenuationColor: 0x1e5be8, attenuationDistance: 5.5 },
  clear: { color: 0xe4e9ee, transmission: 0.9, roughness: 0.12, attenuationColor: 0x8c99a6, attenuationDistance: 4 },
  black: { color: 0x141416, transmission: 0, roughness: 0.38, attenuationColor: 0xffffff, attenuationDistance: Infinity },
};
let plastic = null;
function applyCaseStyle(name) {
  const st = CASE_STYLES[name];
  document.querySelectorAll('#pvColor button').forEach(b => b.classList.toggle('active', b.dataset.color === name));
  if (!plastic) return;
  plastic.color.set(st.color);
  plastic.attenuationColor.set(st.attenuationColor);
  Object.assign(plastic, { transmission: st.transmission, roughness: st.roughness, attenuationDistance: st.attenuationDistance });
  plastic.needsUpdate = true;
}

// Rounded rectangle path, (x, y) = bottom-left corner. rl = radius of the two left corners, rr = the right ones.
function rrect(path, x, y, w, h, rl, rr = rl) {
  path.moveTo(x + rl, y);
  path.lineTo(x + w - rr, y); path.absarc(x + w - rr, y + rr, rr, -Math.PI / 2, 0);
  path.lineTo(x + w, y + h - rr); path.absarc(x + w - rr, y + h - rr, rr, 0, Math.PI / 2);
  path.lineTo(x + rl, y + h); path.absarc(x + rl, y + h - rl, rl, Math.PI / 2, Math.PI);
  path.lineTo(x, y + rl); path.absarc(x + rl, y + rl, rl, Math.PI, Math.PI * 1.5);
  return path;
}

// One half of the case: a flat plate with a raised rim, all edges rounded.
// Local coords: the plate's outer face is at z = 0, the plate fills z in [-t, 0], and the rim rises to z = -t - rimD.
// It runs from x = 0 (next to the spine) to x = P. Corners by the spine are tight; the far corners get the case's big radius.
// hd > 0 adds a Blu-ray header: a ridge across the inside where the insert's pocket ends.
function makeTray(P, H, t, rimD, hd) {
  const g = new THREE.Group();
  const bev = 0.7, rS = 1.4, r = 5, wall = 1.3, x0 = bev, w = P - 2 * bev;
  const ext = (shape, depth) => track(new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(depth - 2 * bev, 0.05), bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 5, curveSegments: 16,
  }));
  const plateGeo = ext(rrect(new THREE.Shape(), x0, -H / 2 + bev, w, H - 2 * bev, rS, r), t);
  plateGeo.translate(0, 0, -t + bev);
  const plate = new THREE.Mesh(plateGeo, plastic);
  plate.castShadow = true; plate.receiveShadow = true;
  g.add(plate);
  if (rimD > 0.8) {
    const rimShape = rrect(new THREE.Shape(), x0, -H / 2 + bev, w, H - 2 * bev, rS, r);
    rimShape.holes.push(rrect(new THREE.Path(), x0 + wall, -H / 2 + bev + wall, w - 2 * wall, H - 2 * bev - 2 * wall, 0.4, r - wall));
    const rimGeo = ext(rimShape, rimD); rimGeo.translate(0, 0, -t - rimD + bev);
    const rim = new THREE.Mesh(rimGeo, plastic);
    rim.castShadow = true;
    g.add(rim);
  }
  if (hd > 0) {
    const ridge = new THREE.Mesh(track(new RoundedBoxGeometry(P - 6, 1.4, 1.2, 2, 0.5)), plastic);
    ridge.position.set(P / 2, H / 2 - hd, -t - 0.6);
    g.add(ridge);
  }
  return g;
}

// Stadium (pill) outline: a rectangle whose short ends are full half-circles.
function stadium(path, x, y, w, h) {
  return rrect(path, x, y, w, h, Math.min(w, h) / 2 - 0.01);
}

async function buildCase() {
  const { renderSide, regions, caseDef, prepareImages } = window.CCM;
  await prepareImages();
  const c = caseDef(), R = regions();
  const isBluray = c.id.startsWith('br');

  // t = plastic thickness, S = gap inside a closed case, L = the spine piece's width.
  // A Blu-ray case is taller than its insert: a solid header strip (hd) runs across the top.
  const t = 1.6, S = Math.max(c.spine - 2 * t, 1.6), L = S + 2 * t;
  const hd = isBluray ? 17 : 0, P = R.panel + 4, H = c.h + 6 + hd;
  const rimD = S / 2 - 0.15;
  plastic = track(new THREE.MeshPhysicalMaterial({ ior: 1.49, thickness: t, clearcoat: 0.7, clearcoatRoughness: 0.12, specularIntensity: 1 }));
  applyCaseStyle(caseStyle || (isBluray ? 'blue' : 'black'));

  // caseGroup turns on the slider; inner is shifted so the case turns about its own middle.
  caseGroup = new THREE.Group();
  caseGroup.position.y = H / 2;
  scene.add(caseGroup);
  inner = new THREE.Group();
  caseGroup.add(inner);
  dims = { P, S, t, H, L, R, c, yOff: -hd / 2, bend: 1.0 }; // paper bend radius: tight enough to stay outside the plastic's rounded corners
  sheets = [];

  // The insert is one sheet that bends round the spine: outside art faces out under the clear sleeve,
  // its reverse (the inside art) faces in and is seen through the tray's plastic. Blank inside = plain white paper.
  const outside = renderSide('outside', 150);
  const inside = renderSide('inside', 150);
  inner.add(makeSheet(outside, 0.3, false), makeSheet(inside, 0.15, true));

  // Back half (holds the disc). Mirrored in z so its rim points into the case and its header stays on top.
  const back = makeTray(P, H, t, rimD, hd);
  back.scale.z = -1;
  back.position.set(0, 0, -S / 2 - t);
  inner.add(back);

  // Spine: its own pill-shaped piece, hinged to the back at A. Local frame: runs along +z, outer face at x = -t/2.
  const { A } = caseFrame(0);
  spineHinge = new THREE.Group();
  spineHinge.position.set(A.x, 0, A.z);
  inner.add(spineHinge);
  const bev = 0.6;
  const spineGeo = track(new THREE.ExtrudeGeometry(stadium(new THREE.Shape(), -t / 2 + bev, -H / 2 + 1 + bev, L - 2 * bev, H - 2 - 2 * bev), {
    depth: t - 2 * bev, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 5, curveSegments: 24,
  }));
  spineGeo.rotateY(-Math.PI / 2);          // shape's x -> local z, extrusion -> local -x
  spineGeo.translate(t / 2 - bev, 0, 0);   // centre the thickness on the hinge line
  const spine = new THREE.Mesh(spineGeo, plastic);
  spine.castShadow = true;
  spineHinge.add(spine);

  // Disc hub: a ring of rounded teeth like a real press-fit hub, centred on the insert area.
  const discY = dims.yOff;
  const hub = new THREE.Group();
  const base = new THREE.Mesh(track(new THREE.CylinderGeometry(11, 12, 1.2, 64)), plastic);
  base.rotation.x = Math.PI / 2; base.position.z = 0.6;
  hub.add(base);
  for (let i = 0; i < 12; i++) {
    const ang = i / 12 * Math.PI * 2;
    const tooth = new THREE.Mesh(track(new RoundedBoxGeometry(2.2, 3.4, 4, 2, 0.5)), plastic);
    tooth.position.set(Math.cos(ang) * 7, Math.sin(ang) * 7, 2.4);
    tooth.rotation.z = ang + Math.PI / 2;
    hub.add(tooth);
  }
  // Curved ridges round the disc, like the tray in a real case
  for (let i = 0; i < 4; i++) {
    const arc = new THREE.Mesh(track(new THREE.TorusGeometry(62, 0.7, 8, 48, Math.PI / 3.2)), plastic);
    arc.rotation.z = Math.PI / 4 + i * Math.PI / 2 - Math.PI / 6.4;
    arc.position.z = 0.7;
    hub.add(arc);
  }
  hub.position.set(P / 2, discY, -S / 2);
  inner.add(hub);

  // Disc: mirror-like data area with a rainbow sheen, a clear plastic centre, and a thin stacking ring.
  const disc = new THREE.Group();
  const ring = (r0, r1, mat, z = 0) => {
    const geo = track(new THREE.RingGeometry(r0, r1, 160, 1));
    const uv = geo.attributes.uv, pos = geo.attributes.position; // map the square texture across the whole disc
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 120 + 0.5, pos.getY(i) / 120 + 0.5);
    const m = new THREE.Mesh(geo, mat);
    m.position.z = z; m.castShadow = true; return m;
  };
  const dataMat = track(new THREE.MeshPhysicalMaterial({
    map: rainbowTexture(), metalness: 0.85, roughness: 0.2, iridescence: 1, iridescenceIOR: 1.8,
    iridescenceThicknessRange: [250, 900], side: THREE.DoubleSide,
  }));
  const clearMat = track(new THREE.MeshPhysicalMaterial({
    color: 0xffffff, transmission: 1, roughness: 0.05, thickness: 1.2, ior: 1.58, side: THREE.DoubleSide,
  }));
  const greyMat = track(new THREE.MeshStandardMaterial({ color: 0xaab2bc, metalness: 0.6, roughness: 0.35, side: THREE.DoubleSide }));
  disc.add(
    ring(7.5, 10.5, clearMat),
    ring(10.5, 11.5, greyMat, 0.05),       // stacking ring
    ring(11.5, 16.5, clearMat),
    ring(16.5, 17.2, greyMat),
    ring(17.2, 59.2, dataMat),
    ring(59.2, 60, clearMat),
  );
  const edge = new THREE.Mesh(track(new THREE.CylinderGeometry(60, 60, 1.2, 160, 1, true)), clearMat);
  edge.rotation.x = Math.PI / 2; edge.position.z = -0.6;
  disc.add(edge);
  disc.position.set(P / 2, discY, -S / 2 + Math.min(2.6, S - 0.4));
  inner.add(disc);

  // Front half, hinged to the spine's far end. Local frame: hinge line at the origin, plate's outer face at z = t/2.
  frontHinge = new THREE.Group();
  frontHinge.position.set(0, 0, L - t);
  spineHinge.add(frontHinge);
  const front = makeTray(P, H, t, rimD, hd);
  front.position.set(t / 2, 0, t / 2);
  frontHinge.add(front);
  // Booklet clips along the open edge, near the top and bottom of the insert
  if (rimD > 1.2) for (const dy of [c.h / 2 - 14, -c.h / 2 + 14]) {
    const h = Math.min(rimD, 3);
    const clip = new THREE.Mesh(track(new RoundedBoxGeometry(3.2, 11, h, 3, 0.7)), plastic);
    clip.position.set(t / 2 + P - 4, dims.yOff + dy, -t / 2 - h / 2);
    clip.castShadow = true;
    frontHinge.add(clip);
  }

  applySliders();
  placeCamera();
}

// Camera distance scales with the case, so a tall DVD case fits as well as a Blu-ray.
function placeCamera() {
  const H = dims.H;
  camera.position.set(H * 0.95, H * 0.85, H * 3.05);
  controls.target.set(0, H * 0.48, 0);
  controls.update();
}

function applySliders() {
  const rot = +el('pvRotate').value, open = +el('pvOpen').value;
  el('pvRotateVal').textContent = rot + '°';
  el('pvOpenVal').textContent = open + '°';
  if (caseGroup) caseGroup.rotation.y = rot * Math.PI / 180;
  if (!dims || !spineHinge) return;
  const o = open * Math.PI / 180;
  spineHinge.rotation.y = -o / 2;
  frontHinge.rotation.y = -o / 2;
  updateSheets(o);
  // Keep the case centred on the turntable however far it's open.
  const { P, S, t } = dims;
  const { B, b, rot: r } = caseFrame(o);
  const far = r(b, { x: P + t / 2, z: 0 });
  const xs = [-t, P, B.x, B.x + far.x], zs = [-S / 2 - t, B.z, B.z + far.z, S / 2];
  inner.position.x = -(Math.min(...xs) + Math.max(...xs)) / 2;
  inner.position.z = -(Math.min(...zs) + Math.max(...zs)) / 2;
}

function loop() {
  controls.update();
  renderer.render(scene, camera);
  raf = requestAnimationFrame(loop);
}

async function open3D() {
  const pv = el('preview3d');
  pv.classList.add('open', 'loading');
  try {
    await loadThree();
    initRenderer();
    resize();
    clearCase();
    await buildCase();
    pv.classList.remove('loading');
    if (!raf) loop();
  } catch (e) {
    pv.classList.remove('open', 'loading');
    window.CCM.status('3D preview could not load: ' + e.message);
  }
}
function close3D() {
  el('preview3d').classList.remove('open');
  if (raf) cancelAnimationFrame(raf);
  raf = null;
}

el('btn3d').addEventListener('click', open3D);
el('pvDone').addEventListener('click', close3D);
el('pvRotate').addEventListener('input', applySliders);
el('pvOpen').addEventListener('input', applySliders);
document.querySelectorAll('#pvColor button').forEach(b => b.addEventListener('click', () => { caseStyle = b.dataset.color; applyCaseStyle(caseStyle); }));
el('pvReset').addEventListener('click', () => {
  el('pvRotate').value = 55; el('pvOpen').value = 100; applySliders();
  if (dims) placeCamera();
});
window.addEventListener('keydown', e => { if (e.key === 'Escape' && el('preview3d').classList.contains('open')) { e.stopImmediatePropagation(); close3D(); } }, true);
