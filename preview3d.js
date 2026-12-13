// 3D preview: a disc case standing upright, half open, with the cover art wrapped on it.
// Three.js loads only the first time the preview opens. Units are millimetres.

let THREE, OrbitControls, RoomEnvironment, RoundedBoxGeometry;
let caseStyle = null; // null = pick from the case type
let renderer, scene, camera, controls, caseGroup, inner, frontHinge, dims = null, raf = null;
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

// A texture showing one rectangle (in mm) of a rendered cover sheet.
function cropTexture(sheet, R, rect) {
  const tex = track(new THREE.CanvasTexture(sheet));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.repeat.set(rect.w / R.all.w, rect.h / R.all.h);
  tex.offset.set((rect.x - R.all.x) / R.all.w, 1 - (rect.y - R.all.y + rect.h) / R.all.h);
  return tex;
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
  clear: { color: 0xffffff, transmission: 0.96, roughness: 0.08, attenuationColor: 0xf2f6fa, attenuationDistance: 40 },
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

// Rounded rectangle path, (x, y) = bottom-left corner.
function rrect(path, x, y, w, h, r) {
  path.moveTo(x + r, y);
  path.lineTo(x + w - r, y); path.absarc(x + w - r, y + r, r, -Math.PI / 2, 0);
  path.lineTo(x + w, y + h - r); path.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  path.lineTo(x + r, y + h); path.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
  path.lineTo(x, y + r); path.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
  return path;
}

// One half of the case: a flat plate with a raised rim, all edges rounded.
// Local coords: the plate's outer face is at z = 0, the plate fills z in [-t, 0], and the rim rises to z = -t - rimD.
function makeTray(P, H, t, rimD) {
  const g = new THREE.Group();
  const bev = 0.7, r = 5, wall = 1.3;
  const ext = (shape, depth) => track(new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(depth - 2 * bev, 0.05), bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 5, curveSegments: 16,
  }));
  const plateShape = rrect(new THREE.Shape(), bev, -H / 2 + bev, P - 2 * bev, H - 2 * bev, r);
  const plateGeo = ext(plateShape, t); plateGeo.translate(0, 0, -t + bev);
  const plate = new THREE.Mesh(plateGeo, plastic);
  if (rimD > 0.8) {
    const rimShape = rrect(new THREE.Shape(), bev, -H / 2 + bev, P - 2 * bev, H - 2 * bev, r);
    rimShape.holes.push(rrect(new THREE.Path(), bev + wall, -H / 2 + bev + wall, P - 2 * bev - 2 * wall, H - 2 * bev - 2 * wall, r - wall));
    const rimGeo = ext(rimShape, rimD); rimGeo.translate(0, 0, -t - rimD + bev);
    const rim = new THREE.Mesh(rimGeo, plastic);
    rim.castShadow = true;
    g.add(rim);
  }
  plate.castShadow = true; plate.receiveShadow = true;
  g.add(plate);
  return g;
}

async function buildCase() {
  const { renderSide, regions, caseDef, prepareImages } = window.CCM;
  await prepareImages();
  const c = caseDef(), R = regions();
  const isBluray = c.id.startsWith('br');

  // The case is a little bigger than the printed insert. t = plastic thickness, S = gap inside a closed case.
  const P = R.panel + 4, H = c.h + 6, t = 1.6, S = Math.max(c.spine - 2 * t, 1.6);
  const rimD = S / 2 - 0.15;
  plastic = track(new THREE.MeshPhysicalMaterial({ ior: 1.49, thickness: t, clearcoat: 0.7, clearcoatRoughness: 0.12, specularIntensity: 1 }));
  applyCaseStyle(caseStyle || (isBluray ? 'blue' : 'black'));

  // caseGroup turns on the slider; inner is shifted so the case turns about its own middle.
  caseGroup = new THREE.Group();
  caseGroup.position.y = H / 2;
  scene.add(caseGroup);
  inner = new THREE.Group();
  caseGroup.add(inner);
  dims = { P, S, t, H };

  const plane = (w, h, mat) => { const m = new THREE.Mesh(track(new THREE.PlaneGeometry(w, h)), mat); m.receiveShadow = true; return m; };

  // The insert is one sheet: outside art faces out under the clear sleeve, its reverse (the inside art)
  // faces in and is seen through the tray's plastic. Blank inside = plain white paper, as in real life.
  const outside = renderSide('outside', 150);
  const inside = renderSide('inside', 150);
  const trimY = { y: 0, h: c.h };
  const reg = {
    back:  { x: 0, w: R.panel, ...trimY },
    spine: { x: R.panel, w: c.spine, ...trimY },
    front: { x: R.panel + c.spine, w: R.panel, ...trimY },
  };
  const out = 0.16, rev = 0.08; // how far outside the plate the art and its reverse sit

  // Spine: a rounded bar joining the two halves.
  const spineDepth = S + 2 * t;
  const spine = new THREE.Mesh(track(new RoundedBoxGeometry(t + 0.8, H, spineDepth, 4, 0.9)), plastic);
  spine.position.set(-t / 2 - 0.4, 0, 0);
  spine.castShadow = true;
  inner.add(spine);
  const spinePrint = plane(c.spine, c.h, printMaterial(cropTexture(outside, R, reg.spine)));
  spinePrint.rotation.y = -Math.PI / 2;
  spinePrint.position.set(-t - 0.8 - out, 0, 0);
  spinePrint.scale.x = spineDepth / c.spine; // the printed spine wraps the case's real thickness
  inner.add(spinePrint);

  // Back half (holds the disc). Flip the tray about X so its rim points into the case.
  const back = makeTray(P, H, t, rimD);
  back.rotation.x = Math.PI;
  back.position.set(0, 0, -S / 2 - t);
  inner.add(back);
  const backPrint = plane(R.panel, c.h, printMaterial(cropTexture(outside, R, reg.back)));
  backPrint.rotation.y = Math.PI;
  backPrint.position.set(P / 2, 0, -S / 2 - t - out);
  inner.add(backPrint);
  const inRight = plane(R.panel, c.h, printMaterial(cropTexture(inside, R, reg.front)));
  inRight.position.set(P / 2, 0, -S / 2 - t - rev);
  inner.add(inRight);

  // Disc hub: a ring of rounded teeth like a real press-fit hub.
  const hub = new THREE.Group();
  const base = new THREE.Mesh(track(new THREE.CylinderGeometry(11, 12, 1.2, 64)), plastic);
  base.rotation.x = Math.PI / 2; base.position.z = 0.6;
  hub.add(base);
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2;
    const tooth = new THREE.Mesh(track(new RoundedBoxGeometry(2.2, 3.4, 4, 2, 0.5)), plastic);
    tooth.position.set(Math.cos(a) * 7, Math.sin(a) * 7, 2.4);
    tooth.rotation.z = a + Math.PI / 2;
    hub.add(tooth);
  }
  hub.position.set(P / 2, 0, -S / 2);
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
  disc.position.set(P / 2, 0, -S / 2 + Math.min(2.6, S - 0.4));
  inner.add(disc);

  // Front half on a hinge at the spine. Its outer face is at z = t from the hinge.
  frontHinge = new THREE.Group();
  frontHinge.position.set(0, 0, S / 2);
  inner.add(frontHinge);
  const front = makeTray(P, H, t, rimD);
  front.position.set(0, 0, t);
  frontHinge.add(front);
  const frontPrint = plane(R.panel, c.h, printMaterial(cropTexture(outside, R, reg.front)));
  frontPrint.position.set(P / 2, 0, t + out);
  frontHinge.add(frontPrint);
  // Booklet clips on the inside of the front half
  if (rimD > 1.5) for (const cy of [H / 2 - 4.5, -H / 2 + 4.5]) {
    const clip = new THREE.Mesh(track(new RoundedBoxGeometry(16, 3.2, Math.min(rimD, 3.2), 3, 0.7)), plastic);
    clip.position.set(P / 2, cy, -Math.min(rimD, 3.2) / 2);
    clip.castShadow = true;
    frontHinge.add(clip);
  }
  const inLeft = plane(R.panel, c.h, printMaterial(cropTexture(inside, R, reg.back)));
  inLeft.rotation.y = Math.PI;
  inLeft.position.set(P / 2, 0, t + rev);
  frontHinge.add(inLeft);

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
  if (frontHinge) frontHinge.rotation.y = -open * Math.PI / 180;
  if (inner && dims) {
    const o = open * Math.PI / 180, { P, S, t } = dims;
    const xs = [-t, P, 0, P * Math.cos(o)], zs = [-S / 2 - t, S / 2, S / 2 + P * Math.sin(o)];
    inner.position.x = -(Math.min(...xs) + Math.max(...xs)) / 2;
    inner.position.z = -(Math.min(...zs) + Math.max(...zs)) / 2;
  }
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
