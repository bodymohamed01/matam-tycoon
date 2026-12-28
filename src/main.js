import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createGame } from './game.js';

/* ================= assets ================= */
const PACK = { rk: 'kaykit-restaurant-bits', fb: 'kaykit-furniture-bits', fk: 'kenney-food-kit', mc: 'kenney-mini-characters' };
const NEED = {
  rk: ['wall','wall_half','wall_window_open','wall_doorway','door_a','floor_kitchen','pillar_a',
       'kitchencounter_straight_a','kitchencounter_straight_b','kitchencounter_sink','oven','stove_multi',
       'extractorhood','kitchencabinet','fridge_a','table_round_a','table_round_b','table_round_a_small',
       'chair_a','chair_b','chair_stool','plate','plate_small','bowl','bowl_small','pot_a_stew','pot_large','pan_a',
       'jar_a_large','jar_a_medium','jar_a_small','jar_b_medium','jar_c_medium','jar_d_medium','menu',
       'cuttingboard','dishrack_plates','stew_pot','food_stew','crate','towelrail'],
  fb: ['rug_rectangle_a','rug_rectangle_b','rug_rectangle_stripes_a','lamp_table','lamp_standing','shelf_a_big','shelf_a_small',
       'pictureframe_medium','pictureframe_large_a','cactus_small_a','cactus_medium_a','pillow_a','cabinet_small','table_small'],
  fk: ['tajine','tajine_lid','skewer','skewer_vegetables','pot_stew','bowl_soup','plate_dinner','cup_tea',
       'cup_coffee','glass','bread','loaf_round','meat_cooked','salad','mortar','honey','lemon','watermelon',
       'grapes','orange','pepper_mill'],
  mc: ['character_male_a','character_male_b','character_male_c','character_male_d','character_male_e',
       'character_female_a','character_female_b','character_female_c','character_female_d','character_female_e']
};

/* ================= renderer ================= */
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
const QUALITY = {
  low:  { dpr: 1.0,  shadows: false, dust: false, steam: false },
  med:  { dpr: 1.25, shadows: false, dust: true,  steam: true  },
  high: { dpr: 1.5,  shadows: true,  dust: true,  steam: true  }
};
const params = new URLSearchParams(location.search);
let qName = params.get('q') || 'med';
if (!QUALITY[qName]) qName = 'med';
let Q = QUALITY[qName];
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.dpr));
renderer.shadowMap.enabled = Q.shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.22;

const camera = new THREE.OrthographicCamera(-8, 8, 12, -12, 0.1, 200);
const ROOM = { w: 12, d: 10, wallH: 3.3 };
const root = new THREE.Group();
scene.add(root);

/* ================= texture grading =================
   KayKit's atlas is bright mint/white; grading it (desaturate + warm tint)
   pulls every prop into one hand-painted clay/saffron palette.          */
const gradeCache = new Map();
function gradedTexture(tex, sat, tint, lift) {
  if (!tex || !tex.image) return tex;
  const key = tex.uuid + '|' + sat + '|' + tint + '|' + lift;
  if (gradeCache.has(key)) return gradeCache.get(key);
  const img = tex.image;
  const w = img.width, h = img.height;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const id = ctx.getImageData(0, 0, w, h);
  const d = id.data;
  const t = new THREE.Color(tint);
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    let nr = (r + (l - r) * sat) * t.r;
    let ng = (g + (l - g) * sat) * t.g;
    let nb = (b + (l - b) * sat) * t.b;
    nr = nr * (1 - lift) + lift; ng = ng * (1 - lift) + lift; nb = nb * (1 - lift) + lift;
    d[i] = Math.min(255, nr * 255);
    d[i + 1] = Math.min(255, ng * 255);
    d[i + 2] = Math.min(255, nb * 255);
  }
  ctx.putImageData(id, 0, 0);
  const out = new THREE.CanvasTexture(cv);
  out.colorSpace = THREE.SRGBColorSpace;
  out.flipY = tex.flipY;
  out.wrapS = tex.wrapS; out.wrapT = tex.wrapT;
  out.magFilter = THREE.LinearFilter;
  out.minFilter = THREE.LinearMipmapLinearFilter;
  out.anisotropy = 4;
  out.needsUpdate = true;
  gradeCache.set(key, out);
  return out;
}

/* ================= load ================= */
const loader = new GLTFLoader();
const proto = {};
async function loadAll() {
  const jobs = [];
  for (const pack of Object.keys(NEED)) {
    for (const name of NEED[pack]) {
      const url = './assets/models/' + PACK[pack] + '/' + name + '.glb';
      jobs.push(loader.loadAsync(url).then(g => { proto[pack + '/' + name] = g.scene; }));
    }
  }
  await Promise.all(jobs);
}

const _b = new THREE.Box3(), _s = new THREE.Vector3(), _c = new THREE.Vector3();
const blobs = [];   // cheap fake shadows, merged into one instanced draw call
function spawn(key, o = {}) {
  const src = proto[key];
  if (!src) { console.warn('missing', key); return null; }
  const obj = skeletonClone(src);
  const grade = o.grade === undefined ? (o.pack || key.split('/')[0]) : null;
  obj.traverse(n => {
    if (!n.isMesh) return;
    n.castShadow = !o.noShadow;
    n.receiveShadow = true;
    const m = n.material;
    if (!m) return;
    const pack = key.split('/')[0];
    let mat = m;
    if (pack === 'rk' || pack === 'fb') {
      mat = m.clone();
      const g = o.grade || { sat: 0.34, tint: 0xfff4e6, lift: 0.03 };
      mat.map = gradedTexture(m.map, g.sat, g.tint, g.lift);
      mat.needsUpdate = true;
    } else if (pack === 'fk') {
      mat = m.clone();
      mat.map = gradedTexture(m.map, 0.10, 0xfff6ea, 0.0);
      mat.needsUpdate = true;
    }
    if (o.tint) { mat = mat.clone(); mat.color.multiply(new THREE.Color(o.tint)); }
    if (o.emissive) {
      mat = mat.clone();
      mat.emissive = new THREE.Color(o.emissive);
      mat.emissiveMap = mat.map;
      mat.emissiveIntensity = o.emissiveIntensity ?? 1.0;
    }
    n.material = mat;
  });
  obj.updateMatrixWorld(true);
  _b.setFromObject(obj); _b.getSize(_s);
  let sx = 1, sy = 1, sz = 1;
  if (o.fit) { sx = o.fit.w / _s.x; sy = o.fit.h / _s.y; sz = o.fit.d / _s.z; }
  else if (o.s) { sx = sy = sz = o.s; }
  obj.scale.set(sx, sy, sz);
  obj.rotation.y = o.ry || 0;
  obj.updateMatrixWorld(true);
  _b.setFromObject(obj); _b.getCenter(_c);
  obj.position.x += (o.x || 0) - _c.x;
  obj.position.z += (o.z || 0) - _c.z;
  obj.position.y += (o.y || 0) - _b.min.y;
  (o.parent || root).add(obj);
  if (!o.noBlob) {
    const bb = new THREE.Box3().setFromObject(obj);
    const w = bb.max.x - bb.min.x, d = bb.max.z - bb.min.z;
    blobs.push({ x: (bb.min.x + bb.max.x) / 2, z: (bb.min.z + bb.max.z) / 2, r: Math.max(w, d) * 0.62 });
  }
  return obj;
}

/* ================= lights ================= */
scene.add(new THREE.HemisphereLight(0xffd6a8, 0x34220f, 0.42));

const sun = new THREE.DirectionalLight(0xffd7ad, 2.6);
sun.position.set(10, 14, 12);
sun.castShadow = Q.shadows;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 70;
const S = 16;
sun.shadow.camera.left = -S; sun.shadow.camera.right = S;
sun.shadow.camera.top = S; sun.shadow.camera.bottom = -S;
sun.shadow.bias = -0.0007;
sun.shadow.normalBias = 0.03;
sun.target.position.set(6, 0, 5);
scene.add(sun, sun.target);

const fill = new THREE.DirectionalLight(0x9ec9e0, 0.5);
fill.position.set(-12, 8, -8);
scene.add(fill);

function warmLight(x, y, z, intensity, dist, color) {
  const l = new THREE.PointLight(color || 0xffa94a, intensity, dist, 2);
  l.position.set(x, y, z);
  scene.add(l);
  return l;
}

/* soft pool of light on a surface */
const poolTex = (() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,196,110,0.85)');
  g.addColorStop(0.45, 'rgba(255,170,70,0.35)');
  g.addColorStop(1, 'rgba(255,150,50,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
function lightPool(x, z, y, size, opacity = 0.9) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, y, z);
  root.add(m);
  return m;
}

/* ================= room ================= */
function buildFloor() {
  const T = 1.5, cols = 8, rows = 7;   // 12 x 10.5 of small tiles
  for (let ix = 0; ix < cols; ix++)
    for (let iz = 0; iz < rows; iz++)
      spawn('rk/floor_kitchen', {
        x: T / 2 + ix * T, z: T / 2 + iz * T, y: -0.4,
        fit: { w: T, h: 0.4, d: T },
        grade: { sat: 0.42, tint: 0xa9663a, lift: 0.30 }
      });
}

function buildWalls() {
  const WT = 0xffffff;
  const WG = { sat: 0.82, tint: 0xfffaf3, lift: 0.24 };
  spawn('rk/wall_window_open', { x: 2, z: -0.25, fit: { w: 4, h: ROOM.wallH, d: 0.5 }, tint: WT, grade: WG });
  spawn('rk/wall', { x: 6, z: -0.25, fit: { w: 4, h: ROOM.wallH, d: 0.5 }, tint: WT, grade: WG });
  spawn('rk/wall', { x: 10, z: -0.25, fit: { w: 4, h: ROOM.wallH, d: 0.5 }, tint: WT, grade: WG });
  spawn('rk/wall', { x: -0.25, z: 2, ry: Math.PI / 2, fit: { w: 4, h: ROOM.wallH, d: 0.5 }, tint: WT, grade: WG });
  spawn('rk/wall_doorway', { x: -0.25, z: 5.4, ry: Math.PI / 2, fit: { w: 4, h: ROOM.wallH, d: 0.5 }, tint: WT, grade: WG });
  spawn('rk/wall_half', { x: -0.25, z: 9, ry: Math.PI / 2, fit: { w: 2, h: ROOM.wallH, d: 0.5 }, tint: WT, grade: WG });
  spawn('rk/door_a', { x: 0.15, z: 6.35, ry: Math.PI / 2 - 0.5, s: 0.76, tint: 0x9fd6cf, grade: { sat: 0.55, tint: 0xffffff, lift: 0.05 } });

  // street glow behind the window
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.6, 2.0),
    new THREE.MeshBasicMaterial({ color: 0xffa64d, transparent: true, opacity: 0.9 })
  );
  glow.position.set(2, 1.95, -0.9);
  root.add(glow);
  warmLight(2, 2.0, -0.2, 7, 8, 0xff9a3d);
}

function buildKitchen() {
  const cz = 1.95, H = 0.95;
  spawn('rk/kitchencounter_straight_a', { x: 2.6, z: cz, fit: { w: 2, h: H, d: 1.35 }, tint: 0xfff6e6, grade: { sat: 0.86, tint: 0xffffff, lift: 0.22 } });
  spawn('rk/kitchencounter_straight_a', { x: 4.6, z: cz, fit: { w: 2, h: H, d: 1.35 }, tint: 0xfff6e6, grade: { sat: 0.86, tint: 0xffffff, lift: 0.22 } });
  spawn('rk/kitchencounter_sink', { x: 6.6, z: cz, fit: { w: 2, h: H, d: 1.35 }, tint: 0xfff6e6, grade: { sat: 0.86, tint: 0xffffff, lift: 0.22 } });
  spawn('rk/kitchencounter_straight_b', { x: 8.6, z: cz, fit: { w: 2, h: H, d: 1.35 }, tint: 0xfff6e6, grade: { sat: 0.86, tint: 0xffffff, lift: 0.22 } });
  spawn('rk/stove_multi', { x: 10.6, z: cz, fit: { w: 2, h: 1.0, d: 1.35 } });
  spawn('rk/fridge_a', { x: 0.95, z: 1.2, ry: Math.PI / 2, fit: { w: 1.45, h: 2.05, d: 1.25 }, tint: 0xf7ecd9, grade: { sat: 0.8, tint: 0xffffff, lift: 0.16 } });

  spawn('rk/extractorhood', { x: 10.6, z: 1.2, y: 2.0, fit: { w: 2.0, h: 1.1, d: 1.2 } });
  spawn('rk/kitchencabinet', { x: 4.6, z: 0.5, y: 2.15, fit: { w: 2.0, h: 1.1, d: 0.8 }, tint: 0x8f5f36, grade: { sat: 0.45, tint: 0xfff2e2, lift: 0.05 } });
  spawn('rk/kitchencabinet', { x: 6.6, z: 0.5, y: 2.15, fit: { w: 2.0, h: 1.1, d: 0.8 }, tint: 0x8f5f36, grade: { sat: 0.45, tint: 0xfff2e2, lift: 0.05 } });

  // shelf of jars
  spawn('fb/shelf_a_big', { x: 2.9, z: 0.45, y: 2.2, fit: { w: 1.9, h: 0.4, d: 0.5 } });
  for (let i = 0; i < 4; i++) spawn('rk/jar_a_medium', { x: 2.1 + i * 0.5, z: 0.45, y: 2.6, s: 0.5, noShadow: true });

  // menu board
  spawn('rk/menu', { x: 8.3, z: 0.15, y: 1.85, s: 1.6 });

  // counter top
  spawn('rk/pot_a_stew', { x: 2.2, z: 1.9, y: H, s: 0.78 });
  spawn('rk/pan_a', { x: 3.3, z: 1.9, y: H, s: 0.72 });
  spawn('rk/cuttingboard', { x: 5.4, z: 2.1, y: H, s: 0.55 });
  spawn('fk/skewer', { x: 5.35, z: 2.05, y: H + 0.08, ry: 0.4, s: 1.0, noShadow: true });
  spawn('fk/skewer', { x: 5.4, z: 2.15, y: H + 0.08, ry: 0.2, s: 1.0, noShadow: true });
  spawn('fk/skewer_vegetables', { x: 5.3, z: 2.24, y: H + 0.08, ry: 0.5, s: 1.0, noShadow: true });
  spawn('fk/tajine', { x: 7.5, z: 1.8, y: H, s: 1.1 });
  spawn('fk/tajine_lid', { x: 7.5, z: 1.8, y: H + 0.15, s: 1.1 });
  spawn('rk/dishrack_plates', { x: 9.5, z: 2.15, y: H, s: 0.6 });
  spawn('fk/bowl_soup', { x: 3.9, z: 1.65, y: H, s: 1.0, noShadow: true });
  spawn('fk/pot_stew', { x: 2.9, z: 1.55, y: H, s: 0.8, noShadow: true });
  spawn('fk/loaf_round', { x: 6.2, z: 2.2, y: H, s: 0.95, noShadow: true });
  spawn('rk/pot_large', { x: 11.4, z: 1.9, y: H, s: 0.55 });

  // hanging brass lamps over the pass
  [3.6, 7.0].forEach((x) => {
    spawn('fb/lamp_standing', { x, z: 1.3, y: 1.3, s: 0.6, emissive: 0xffb457, emissiveIntensity: 1.8 });
    warmLight(x, 2.3, 1.3, 8, 9);
    lightPool(x, 1.9, H + 0.02, 3.2, 0.55);
  });
}

function buildDining() {
  spawn('fb/rug_rectangle_stripes_a', { x: 6.1, z: 6.6, fit: { w: 5.4, h: 0.07, d: 3.6 }, tint: 0x9d4a30, grade: { sat: 0.35, tint: 0xffffff, lift: 0.04 } });

  const tables = [
    { x: 3.0, z: 5.0, r: 2.1, kind: 'rk/table_round_a' },
    { x: 9.1, z: 4.9, r: 2.1, kind: 'rk/table_round_a' },
    { x: 6.3, z: 8.1, r: 2.3, kind: 'rk/table_round_b' }
  ];
  tables.forEach((t, i) => {
    spawn(t.kind, { x: t.x, z: t.z, fit: { w: t.r, h: 0.95, d: t.r }, tint: 0xe8bb8a });
    spawn('fb/lamp_table', { x: t.x, z: t.z, y: 0.95, s: 0.32, emissive: 0xffc06a, emissiveIntensity: 1.6 });
    warmLight(t.x, 1.3, t.z, 5, 6.5, 0xffa94a);
    lightPool(t.x, t.z, 0.96, 1.9, 0.5);
    spawn('fk/plate_dinner', { x: t.x + 0.4, z: t.z + 0.28, y: 0.95, s: 0.6, noShadow: true });
    spawn('fk/tajine', { x: t.x + 0.4, z: t.z + 0.28, y: 1.0, s: 0.68, noShadow: true });
    spawn('fk/plate_dinner', { x: t.x - 0.42, z: t.z + 0.24, y: 0.95, s: 0.6, noShadow: true });
    spawn('fk/bowl_soup', { x: t.x - 0.42, z: t.z + 0.24, y: 0.99, s: 0.7, noShadow: true });
    spawn('fk/cup_tea', { x: t.x - 0.08, z: t.z - 0.42, y: 0.95, s: 1.2, noShadow: true });
    spawn('fk/bread', { x: t.x + 0.46, z: t.z - 0.4, y: 0.96, s: 1.0, noShadow: true });
    const seats = [
      { dx: 0, dz: t.r * 0.63, ry: Math.PI },
      { dx: 0, dz: -t.r * 0.63, ry: 0 },
      { dx: t.r * 0.63, dz: 0, ry: -Math.PI / 2 },
      { dx: -t.r * 0.63, dz: 0, ry: Math.PI / 2 }
    ];
    seats.forEach((s, si) => {
      if (i === 2 && si === 3) return;
      CHAIRS.push({ x: t.x + s.dx, z: t.z + s.dz, ry: s.ry + Math.PI, tx: t.x, tz: t.z });
      spawn(si === 0 ? 'rk/chair_a' : 'rk/chair_b', {
        x: t.x + s.dx, z: t.z + s.dz, ry: s.ry, fit: { w: 0.78, h: 0.92, d: 0.82 }, tint: 0xdca877
      });
    });
  });

  [[3.0, 5.0, 0], [3.0, 5.0, Math.PI], [9.1, 4.9, 0], [6.3, 8.1, Math.PI]].forEach(c => {
    spawn('fb/pillow_a', { x: c[0], z: c[1] + (c[2] === 0 ? 1.1 : -1.1), y: 0.55, ry: c[2], s: 0.9, tint: 0x6fb3ae, grade: { sat: 0.4, tint: 0xffffff, lift: 0.02 } });
  });
  [[2.0, 2.6], [8.6, 2.6]].forEach(([x, y]) => {
    spawn('fb/lamp_table', { x, z: 0.28, y, s: 0.3, emissive: 0xffb457, emissiveIntensity: 1.9 });
    warmLight(x, y + 0.35, 0.6, 4.5, 5.5, 0xffa040);
  });
  [[4.3, 2.3], [7.4, 2.3]].forEach(([z, y]) => {
    spawn('fb/lamp_table', { x: 0.28, z, y, s: 0.3, emissive: 0xffb457, emissiveIntensity: 1.9 });
    warmLight(0.7, y + 0.35, z, 4.5, 5.5, 0xffa040);
  });
  spawn('fb/shelf_a_small', { x: 0.42, z: 2.6, ry: Math.PI / 2, y: 1.95, fit: { w: 1.6, h: 0.35, d: 0.45 } });
  for (let i = 0; i < 3; i++) spawn('rk/jar_a_small', { x: 0.42, z: 2.1 + i * 0.5, y: 2.3, s: 0.55, noShadow: true });
  spawn('fb/pictureframe_medium', { x: 0.12, z: 8.6, ry: Math.PI / 2, y: 1.85, s: 1.0 });
  spawn('fb/lamp_standing', { x: 6.3, z: 8.1, y: 1.9, s: 0.55, emissive: 0xffb457, emissiveIntensity: 1.7 });
  warmLight(6.3, 2.7, 8.1, 7, 8);
  spawn('fb/cactus_medium_a', { x: 11.35, z: 9.35, s: 0.8 });
  spawn('fb/cactus_small_a', { x: 0.75, z: 9.45, s: 0.85 });
  spawn('fb/pictureframe_large_a', { x: 3.4, z: 0.12, y: 1.8, s: 1.0 });
  spawn('fb/pictureframe_medium', { x: 9.6, z: 0.12, y: 1.8, s: 1.0 });
  spawn('rk/pillar_a', { x: 11.72, z: 0.4, s: 0.76 });
  spawn('rk/crate', { x: 11.15, z: 2.75, s: 0.4 });
  spawn('fb/cabinet_small', { x: 0.75, z: 4.1, ry: -Math.PI / 2, s: 0.8 });
  spawn('fb/shelf_a_small', { x: 11.5, z: 7.2, ry: -Math.PI / 2, y: 1.1, s: 0.9 });
}

const chars = [];
const CHAIRS = [];
function person(key, x, z, ry, h = 1.62) {
  const p = spawn(key, { x, z, ry, fit: { w: h * 0.5, h, d: h * 0.5 } });
  if (p) {
    p.traverse(n => { n.userData.dyn = true; });
    chars.push({ obj: p, phase: Math.random() * 6.28 });
  }
  return p;
}

function buildPeople() {
  person('mc/character_male_b', 4.15, 0.72, 0, 1.78);          // chef at the grill
  person('mc/character_female_b', 8.2, 3.25, Math.PI, 1.72);      // waiter
  person('mc/character_male_d', 1.7, 6.5, 0.55, 1.75);        // customer at the door
  person('mc/character_female_a', 10.25, 6.4, -0.75, 1.68);
  person('mc/character_male_e', 6.35, 3.5, 2.5, 1.74);
  person('mc/character_female_c', 8.3, 8.55, -2.2, 1.66);
  person('mc/character_male_a', 0.95, 7.8, 0.15, 1.72);
}

/* ================= dust & steam ================= */
function buildDust() {
  const n = 150;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = Math.random() * ROOM.w;
    pos[i * 3 + 1] = 0.5 + Math.random() * 2.6;
    pos[i * 3 + 2] = Math.random() * ROOM.d;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({
    color: 0xffd9a0, size: 0.05, transparent: true, opacity: 0.5,
    depthWrite: false, blending: THREE.AdditiveBlending
  }));
  root.add(p);
  return p;
}

function buildSteam(x, z, y) {
  const n = 26;
  const pos = new Float32Array(n * 3);
  const seed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = x + (Math.random() - 0.5) * 0.35;
    pos[i * 3 + 1] = y + Math.random() * 1.2;
    pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.35;
    seed[i] = Math.random() * 6.28;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({
    color: 0xfff4e2, size: 0.2, transparent: true, opacity: 0.34,
    depthWrite: false, blending: THREE.AdditiveBlending
  }));
  p.userData = { seed, base: y };
  root.add(p);
  return p;
}

/* ============ draw-call reduction: merge static meshes ============ */
function mergeStatic() {
  const byMat = new Map();
  root.traverse(o => {
    if (!o.isMesh || o.userData.dyn || o.isInstancedMesh) return;
    const m = o.material;
    const k = (m.map ? m.map.uuid : 'nomap') + '|' + m.color.getHexString() + '|' + (m.emissive ? m.emissive.getHexString() : '') + '|' + (m.transparent ? 't' : 'o');
    if (!byMat.has(k)) byMat.set(k, []);
    byMat.get(k).push(o);
  });
  const out = new THREE.Group();
  let before = 0, after = 0;
  for (const [, meshes] of byMat) {
    before += meshes.length;
    if (meshes.length < 3) { after += meshes.length; continue; }
    try {
      const geos = [];
      for (const m of meshes) {
        const g = m.geometry.clone();
        for (const name of Object.keys(g.attributes))
          if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
        if (!g.attributes.normal) g.computeVertexNormals();
        if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        g.morphAttributes = {};
        g.applyMatrix4(m.matrixWorld);
        geos.push(g);
      }
      const mg = mergeGeometries(geos, false);
      if (!mg) { after += meshes.length; continue; }
      const mesh = new THREE.Mesh(mg, meshes[0].material);
      mesh.castShadow = meshes[0].castShadow;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      out.add(mesh);
      after += 1;
      meshes.forEach(m => m.parent && m.parent.remove(m));
      geos.forEach(g => g.dispose());
    } catch (e) { after += meshes.length; }
  }
  root.add(out);
  console.log('MESHES', before, '->', after);
}

function buildBlobs() {
  if (!blobs.length) return;
  const size = 64;
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0,0,0,0.55)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.28)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.85 });
  const inst = new THREE.InstancedMesh(geo, mat, blobs.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
  blobs.forEach((b, i) => {
    pos.set(b.x, 0.02, b.z);
    sc.set(b.r * 2.1, 1, b.r * 2.1);
    m4.compose(pos, q, sc);
    inst.setMatrixAt(i, m4);
  });
  inst.instanceMatrix.needsUpdate = true;
  inst.renderOrder = 1;
  root.add(inst);
}

/* ================= fps meter ================= */
let fpsEl = null, fpsAcc = 0, fpsFrames = 0, fpsVal = 0, autoChecked = false, lastFrameTs = 0;
if (params.has('fps')) {
  fpsEl = document.createElement('div');
  fpsEl.id = 'fps';
  fpsEl.style.cssText = 'position:fixed;top:8px;left:8px;z-index:99;font:700 12px/1.4 ui-monospace,monospace;color:#9dffa8;background:rgba(0,0,0,.6);padding:4px 8px;border-radius:8px;pointer-events:none';
  fpsEl.textContent = 'fps …';
  document.body.appendChild(fpsEl);
}
function stepQualityDown() {
  if (qName === 'low') return;
  qName = 'low'; Q = QUALITY.low;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.dpr));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  if (dust) dust.visible = false;
  if (steam) steam.visible = false;
  console.log('QUALITY -> low');
}

/* ================= camera ================= */
function visibleBox(group) {
  const box = new THREE.Box3();
  group.updateMatrixWorld(true);
  group.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh) return;
    let p = o, vis = true;
    while (p) { if (p.visible === false) { vis = false; break; } p = p.parent; }
    if (!vis) return;
    box.expandByObject(o);
  });
  return box;
}

function frameCamera() {
  const box = visibleBox(root);
  const corners = [];
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));

  const target = new THREE.Vector3((box.min.x + box.max.x) / 2, 1.25, (box.min.z + box.max.z) / 2);
  const dir = new THREE.Vector3(0.82, 1.12, 0.82).normalize();
  camera.position.copy(target).addScaledVector(dir, 45);
  camera.lookAt(target);
  camera.updateMatrixWorld(true);

  const inv = camera.matrixWorldInverse;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const c of corners) {
    const v = c.clone().applyMatrix4(inv);
    minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
    minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
  }
  const W = window.innerWidth, H = window.innerHeight;
  const aspect = W / H;
  const zoom = 1.33;                     // diorama bleeds a little past the edges
  const roomW = (maxX - minX) / zoom;
  const halfW = roomW / 2;
  const halfH = halfW / aspect;
  const cx = (minX + maxX) / 2;
  const ppu = H / (2 * halfH);           // screen px per world unit
  const topPx = H * 0.165;               // where the room's top edge lands
  const shift = maxY - (H / 2 - topPx) / ppu;
  camera.left = cx - halfW; camera.right = cx + halfW;
  camera.top = shift + halfH; camera.bottom = shift - halfH;
  camera.updateProjectionMatrix();
  const scr = corners.map(c => {
    const v = c.clone().applyMatrix4(inv);
    return [W / 2 + (v.x - (camera.left + camera.right) / 2) * ppu, H / 2 - (v.y - (camera.top + camera.bottom) / 2) * ppu];
  });
  const sx = scr.map(p => p[0]), sy = scr.map(p => p[1]);
  console.log('CAM', JSON.stringify({
    W, H, minY: +minY.toFixed(2), maxY: +maxY.toFixed(2), roomHv: +(maxY - minY).toFixed(2),
    roomWv: +(maxX - minX).toFixed(2), ppu: +ppu.toFixed(2),
    screenX: [Math.round(Math.min(...sx)), Math.round(Math.max(...sx))],
    screenY: [Math.round(Math.min(...sy)), Math.round(Math.max(...sy))]
  }));
}

/* ================= post ================= */
function resize() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.dpr));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  frameCamera();
}
window.addEventListener('resize', resize);

/* ================= loop ================= */
const clock = new THREE.Clock();
let dust, steam;
let game = null;
let lastDt = 0;
function animate() {
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();
  const dt = Math.min(t - lastDt, 0.1); lastDt = t;
  const nowMs = performance.now();
  const dtms = lastFrameTs ? Math.min(nowMs - lastFrameTs, 250) : 16;
  lastFrameTs = nowMs;
  fpsAcc += dtms / 1000; fpsFrames += 1;
  if (fpsAcc >= 0.5) {
    fpsVal = Math.round(fpsFrames / fpsAcc);
    if (fpsEl) fpsEl.textContent = 'fps ' + fpsVal + ' · ' + qName;
    if (!autoChecked && t > 3.5) {
      autoChecked = true;
      if (fpsVal < 45) stepQualityDown();
    }
    fpsAcc = 0; fpsFrames = 0;
  }
  chars.forEach(c => {
    const o = c.obj;
    o.position.y = Math.sin(t * 1.05 + c.phase) * 0.012;
    o.rotation.z = Math.sin(t * 0.65 + c.phase) * 0.007;
  });
  if (dust) {
    const p = dust.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let y = p.getY(i) + 0.0011;
      if (y > 3.3) y = 0.4;
      p.setY(i, y);
      p.setX(i, p.getX(i) + Math.sin(t * 0.3 + i) * 0.0004);
    }
    p.needsUpdate = true;
  }
  if (steam) {
    const p = steam.geometry.attributes.position;
    const seed = steam.userData.seed, base = steam.userData.base;
    for (let i = 0; i < p.count; i++) {
      let y = p.getY(i) + 0.0045;
      if (y > base + 1.6) y = base;
      p.setY(i, y);
      p.setX(i, p.getX(i) + Math.sin(t * 1.4 + seed[i]) * 0.0018);
    }
    p.needsUpdate = true;
  }
  if (game) { game.update(dt); game.updateLabels(); }
  renderer.render(scene, camera);
}

(async function boot() {
  await loadAll();
  buildFloor();
  buildWalls();
  buildKitchen();
  buildDining();
  buildPeople();
  game = createGame({ spawn, camera, canvas, chairs: CHAIRS });
  game.init();
  mergeStatic();
  buildBlobs();
  dust = buildDust();
  steam = buildSteam(10.6, 1.9, 1.05);
  if (!Q.dust && dust) dust.visible = false;
  if (!Q.steam && steam) steam.visible = false;
  resize();
  animate();
  const l = document.getElementById('loader');
  if (l) { l.classList.add('hide'); setTimeout(() => l.remove(), 700); }
  window.__game = game;
  window.__camera = camera;
  window.__renderInfo = () => ({ calls: renderer.info.render.calls, tris: renderer.info.render.triangles, q: qName, dpr: renderer.getPixelRatio(), fps: fpsVal });
  window.__ready = true;
})().catch(e => {
  console.error(e);
  const l = document.querySelector('#loader p');
  if (l) l.textContent = 'خطأ: ' + e.message;
});
