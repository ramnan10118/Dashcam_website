import * as THREE from 'three';
import { canvasTexture, clamp, lerp } from './scene.js';

/* ──────────────────────────────────────────────────────────────────────────
 *  The car — one module, used by the road film and the highlights.
 *
 *  The model is assets/model/suv.glb, made from the reference SUV by tools/build-car.mjs. Cars near the camera use it;
 *  traffic in the distance uses the lighter suv-lod.glb, and on phones every car does.
 *    · any model is scaled to CAR_LENGTH, centred and stood on the ground; nose along +Z (or set CAR_YAW)
 *    · wheels: nodes named Wheel_… spin, the front pair steer; Brake_… nodes steer with them
 *    · paintwork: the material named "paint" — each car on the road gets its own colour
 *    · lamps: the model's own "lamp-red" and "lamp-white" materials brighten for braking and headlamps;
 *      soft glows and indicators are laid over them, and a number plate on the model's plate
 *  If the model cannot be loaded, a simple built-in SUV stands in (with a light kit placed by LIGHTS).
 * ────────────────────────────────────────────────────────────────────────── */
export const CAR_URL = new URL('../assets/model/suv.glb', import.meta.url).href;
export const CAR_LOD_URL = new URL('../assets/model/suv-lod.glb', import.meta.url).href;      // null = use CAR_URL for every car
export const CAR_YAW = 0;
export const CAR_LENGTH = 4.95;
/* stand-in only: light kit positions, as fractions of the car's width / height (from the ground) / half-length */
export const LIGHTS = { tailX: 0.335, tailY: 0.545, tailW: 0.19, tailH: 0.036, headX: 0.32, headY: 0.515, plateY: 0.36, stopY: 0.93 };

const TAU = Math.PI * 2;
const sgnpow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);

/** skin a list of rings (each an array of [x,y,z]) into one smooth surface; fn(i, j) picks a material group */
function loft(rings, groupOf) {
  const n = rings[0].length, pos = [], idx = [[], []];
  rings.forEach((r) => r.forEach((p) => pos.push(p[0], p[1], p[2])));
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + ((j + 1) % n), c = (i + 1) * n + j, d = (i + 1) * n + ((j + 1) % n);
    idx[groupOf ? groupOf(i, j, n) : 0].push(a, c, b, b, c, d);
  }
  // end caps
  [0, rings.length - 1].forEach((ri, k) => {
    const r = rings[ri]; const cx = r.reduce((s, p) => s + p[0], 0) / n, cy = r.reduce((s, p) => s + p[1], 0) / n;
    const ci = pos.length / 3; pos.push(cx, cy, r[0][2]);
    for (let j = 0; j < n; j++) { const a = ri * n + j, b = ri * n + ((j + 1) % n); if (k === 0) idx[0].push(ci, a, b); else idx[0].push(ci, b, a); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex([...idx[0], ...idx[1]]);
  g.addGroup(0, idx[0].length, 0); g.addGroup(idx[0].length, idx[1].length, 1);
  g.computeVertexNormals();
  return g;
}

/* interpolate station tables smoothly along the car */
function sampler(table) {
  const zs = table.map((r) => r[0]);
  return (z) => {
    let i = 0; while (i < zs.length - 2 && z > zs[i + 1]) i++;
    const t = clamp((z - zs[i]) / (zs[i + 1] - zs[i])); const s = t * t * (3 - 2 * t);
    return table[i].map((v, k) => lerp(v, table[i + 1][k], k === 0 ? t : s));
  };
}

function buildSUV() {
  const car = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: 0x0b0c0e, metalness: 0.55, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.2 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x030405, metalness: 0.1, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.9 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.75, metalness: 0.1 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x060606, roughness: 0.92 });
  const alloy = new THREE.MeshPhysicalMaterial({ color: 0x5a5b60, metalness: 1, roughness: 0.28 });

  /* lower body: z, half-width, underside, deck height */
  const tub = sampler([
    [-2.48, 0.80, 0.52, 1.00], [-2.42, 0.93, 0.42, 1.17], [-2.22, 0.975, 0.34, 1.245], [-1.6, 0.99, 0.31, 1.255], [0.0, 0.995, 0.3, 1.255],
    [1.0, 0.99, 0.3, 1.25], [1.25, 0.985, 0.3, 1.225], [1.8, 0.98, 0.31, 1.19], [2.2, 0.962, 0.33, 1.145], [2.4, 0.925, 0.4, 1.09], [2.485, 0.83, 0.5, 0.98],
  ]);
  const N = 72, tubRings = [];
  for (let k = 0; k <= 64; k++) {
    const z = lerp(-2.48, 2.485, k / 64), [, hw, y0, y1] = tub(z), yc = (y0 + y1) / 2, hh = (y1 - y0) / 2, ring = [];
    for (let j = 0; j < N; j++) {
      const th = (j / N) * TAU, c = Math.cos(th), s = Math.sin(th);
      const e = s > 0 ? 0.36 : 0.5;                                  // squarer shoulders than sills
      let x = hw * sgnpow(c, e), y = yc + hh * sgnpow(s, e);
      if (s > 0) y += (1 - Math.abs(x) / hw) * 0.025;                 // slight crown on the bonnet
      x *= 1 - 0.035 * clamp((y - (y0 + 0.75 * (y1 - y0))) / (0.25 * (y1 - y0)));   // tumblehome above the shoulder line
      ring.push([x, y, z]);
    }
    tubRings.push(ring);
  }
  car.add(new THREE.Mesh(loft(tubRings), paint));

  /* cabin: z, half-width at base, half-width at roof, base height, roof height */
  const cab = sampler([
    [-2.38, 0.9, 0.86, 1.2, 1.24], [-2.2, 0.925, 0.82, 1.2, 1.74], [-2.02, 0.93, 0.8, 1.2, 1.905], [-1.5, 0.935, 0.8, 1.2, 1.93], [0.1, 0.935, 0.8, 1.2, 1.925],
    [0.42, 0.935, 0.79, 1.2, 1.88], [0.6, 0.93, 0.8, 1.2, 1.72], [0.86, 0.925, 0.84, 1.2, 1.44], [1.06, 0.92, 0.9, 1.2, 1.23],
  ]);
  const cabRings = [], cabZ = [];
  for (let k = 0; k <= 56; k++) {
    const z = lerp(-2.38, 1.06, k / 56), [, hb, hr, yb, yr] = cab(z), ring = [];
    for (let j = 0; j < N; j++) {
      const th = (j / N) * TAU, c = Math.cos(th), s = Math.sin(th);
      const u = clamp(0.5 + 0.5 * sgnpow(s, 0.3)), y = lerp(yb - 0.12, yr, u);
      ring.push([lerp(hb, hr, clamp((y - yb) / Math.max(0.02, yr - yb))) * sgnpow(c, 0.32), y + (s > 0 ? (1 - Math.abs(sgnpow(c, 0.32))) * 0.02 : 0), z]);
    }
    cabRings.push(ring); cabZ.push(z);
  }
  // glass everywhere except the roof skin and the pillars
  const pillar = (z) => z < -1.92 || Math.abs(z + 1.22) < 0.07 || Math.abs(z + 0.2) < 0.06 || (z > 0.36 && z < 0.5);
  const cabGeo = loft(cabRings, (i, j, n) => {
    const th = ((j + 0.5) / n) * TAU, z = (cabZ[i] + cabZ[i + 1]) / 2, top = th > 0.62 && th < Math.PI - 0.62, side = Math.sin(th) > -0.2;
    if (!side) return 0;
    if (z > 0.5) return top ? 1 : 0;                                   // windscreen
    if (z < -2.02) return top ? 1 : 0;                                 // rear screen
    return top || pillar(z) ? 0 : 1;                                   // side glass between pillars
  });
  car.add(new THREE.Mesh(cabGeo, [paint, glass]));

  // wheels
  const tyre = new THREE.CylinderGeometry(0.41, 0.41, 0.29, 48); tyre.rotateZ(Math.PI / 2);
  const rim = new THREE.CylinderGeometry(0.27, 0.27, 0.3, 32); rim.rotateZ(Math.PI / 2);
  const wheels = [];
  [[-1, 1.46], [1, 1.46], [-1, -1.42], [1, -1.42]].forEach(([sx, z]) => {
    const w = new THREE.Group(); w.position.set(sx * 0.865, 0.41, z); w.userData.front = z > 0; wheels.push(w);
    w.add(new THREE.Mesh(tyre, rubber), new THREE.Mesh(rim, alloy));
    car.add(w);
  });
  // details
  const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); car.add(m); return m; };
  box(1.24, 0.4, 0.04, trim, 0, 0.78, 2.47);                          // grille
  box(1.7, 0.2, 0.06, trim, 0, 0.44, 2.44);                           // front valance
  box(1.7, 0.22, 0.06, trim, 0, 0.5, -2.45);                          // rear valance
  [-1, 1].forEach((s) => {
    box(0.2, 0.13, 0.12, paint, s * 1.08, 1.3, 0.9);                  // mirrors
    box(0.035, 0.03, 1.9, alloy, s * 0.7, 1.955, -0.75);              // roof rails
  });
  standInPaint = paint;
  return car;
}


/* ───────────── template: supplied model or the stand-in ───────────── */
let template = null, templateLod = null, supplied = false, standInPaint = null, loading = null;
const INFO = new Map();       // per template: size, and where its lamps and plate are

/** scale to CAR_LENGTH, centre, stand on the ground */
function fit(g) {
  g.rotation.y = CAR_YAW; g.updateMatrixWorld(true);
  const wrap = new THREE.Group(); wrap.add(g);
  const box = new THREE.Box3().setFromObject(wrap), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const k = CAR_LENGTH / size.z; g.scale.multiplyScalar(k); g.position.set(-c.x * k, -box.min.y * k, -c.z * k);
  return wrap;
}
/** measure a model once: body size (mirrors do not count as width), where the tail and head lamps are, where the plate is */
function prepare(wrap, lod) {
  wrap.updateMatrixWorld(true);
  const size = new THREE.Box3().setFromObject(wrap).getSize(new THREE.Vector3()), v = new THREE.Vector3();
  const pts = { 'lamp-red': [], 'lamp-white': [] }, paintBox = new THREE.Box3(), plateBox = new THREE.Box3();
  wrap.traverse((o) => {
    if (!o.isMesh) return; const n = o.material.name, pos = o.geometry.attributes.position;
    if (lod && n === 'glass') { o.material.transparent = false; o.material.opacity = 1; o.material.color.set(0x040506); }      // the light build has no cabin to see into
    if (/paint|body|carpaint/i.test(n)) paintBox.expandByObject(o);
    else if (n === 'plate-surround') plateBox.expandByObject(o);
    else if (pts[n]) for (let i = 0; i < pos.count; i += 2) pts[n].push(v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).clone());
  });
  const W = paintBox.isEmpty() ? size.x : paintBox.max.x - paintBox.min.x;
  const centre = (list, sgn, test) => { const c = new THREE.Vector3(); let n = 0; for (const q of list) if (Math.sign(q.x) === sgn && test(q)) { c.add(q); n++; } return n ? c.divideScalar(n) : null; };
  const pair = (list, test) => { const a = centre(list, -1, test), b = centre(list, 1, test); return a && b ? { '-1': a, 1: b } : null; };
  const tail = pair(pts['lamp-red'], (q) => Math.abs(q.x) > W * 0.3 && q.y < size.y * 0.62 && q.z < 0), head = pair(pts['lamp-white'], (q) => q.z > 0);
  const plate = plateBox.isEmpty() ? null : { x: (plateBox.min.x + plateBox.max.x) / 2, y: (plateBox.min.y + plateBox.max.y) / 2, z: plateBox.min.z, w: plateBox.max.x - plateBox.min.x, h: plateBox.max.y - plateBox.min.y };
  INFO.set(wrap, { dims: { l: size.z, w: W, h: size.y }, tail, head, plate });
  return wrap;
}
/** load once, however many scenes ask */
export function loadCar() { return (loading ??= load()); }
async function load() {
  if (CAR_URL) {
    try {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'), loader = new GLTFLoader();
      const light = !!CAR_LOD_URL && matchMedia('(max-width: 760px), (pointer: coarse)').matches;      // phones: the light build for every car
      const [full, low] = await Promise.all([light ? null : loader.loadAsync(CAR_URL), CAR_LOD_URL ? loader.loadAsync(CAR_LOD_URL) : null]);
      templateLod = low ? prepare(fit(low.scene), true) : null;
      template = full ? prepare(fit(full.scene), false) : templateLod;
      supplied = true; return;
    } catch (e) { console.warn('[DriveCam] car model failed to load, using the stand-in', e); templateLod = null; supplied = false; }
  }
  template = buildSUV();
}

const glowTex = {};
const glow = (rgb) => (glowTex[rgb] ??= canvasTexture(128, (x) => { const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, `rgba(${rgb},1)`); g.addColorStop(0.22, `rgba(${rgb},.42)`); g.addColorStop(0.55, `rgba(${rgb},.08)`); g.addColorStop(1, `rgba(${rgb},0)`); x.fillStyle = g; x.fillRect(0, 0, 128, 128); }));
const plateTex = (text) => canvasTexture(256, (x) => { x.fillStyle = '#e9e9e4'; x.fillRect(0, 0, 256, 256); x.fillStyle = '#0c0c0e'; x.font = '700 150px "Euclid", "Helvetica Neue", Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.save(); x.scale(1, 256 / 62); x.fillText(text, 128, 33, 236); x.restore(); });

/** a car instance: { group, body, dims, lights, paint, plateY, setLit, useEnv, spin } */
export function makeCar({ paint = null, plate = null, headlights = false, lod = false } = {}) {
  const tpl = lod && templateLod ? templateLod : template, info = INFO.get(tpl) || {};
  const group = new THREE.Group(), body = new THREE.Group(); group.add(body);
  const model = tpl.clone(true); body.add(model);
  // every instance gets its own materials so cars can be lit / coloured separately
  const mats = new Map(), named = {}; let paintMat = null;
  model.traverse((o) => {
    if (!o.isMesh) return;
    const swap = (m) => { if (!mats.has(m)) mats.set(m, supplied || m === standInPaint ? m.clone() : m); const n = mats.get(m); if (m === standInPaint || (supplied && /paint|body|carpaint/i.test(m.name))) paintMat = n; named[m.name] = n; return n; };
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });
  if (paint !== null && paintMat) paintMat.color.set(paint);
  // on the road your own headlamps shine straight back at the lens off anything mirror-smooth; a car in traffic is never that clean
  if (supplied) mats.forEach((m) => { if (m.clearcoat > 0) m.clearcoatRoughness = Math.max(m.clearcoatRoughness, 0.3); if (m.name === 'glass') m.roughness = 0.16; });
  const wheels = [], steered = [];
  model.traverse((o) => {
    if (!supplied) { if (o.userData.front !== undefined) wheels.push(o); return; }
    const wheel = /^Wheel_/i.test(o.name), brake = /^Brake_/i.test(o.name); if (!wheel && !brake) return;
    o.rotation.order = 'YXZ'; if (wheel) wheels.push(o); if (o.position.z > 0) steered.push(o);
  });
  if (supplied && !wheels.length) model.traverse((o) => { if (/wheel|tyre|tire/i.test(o.name) && !o.isMesh && !/wheel|tyre|tire/i.test(o.parent?.name || '')) wheels.push(o); });      // any other model: by name

  const dims = info.dims || (() => { const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3()); return { l: size.z, w: size.x, h: size.y }; })();
  const hz = dims.l / 2, L = LIGHTS, own = !!(info.tail && info.head);       // own: the model has its own lamps, so no flat ones are laid over it

  /* lamps */
  const quad = (w, h, hex) => new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: hex, toneMapped: false, transparent: true }));
  const halo = (rgb, size) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(rgb), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })); s.scale.setScalar(size); return s; };
  const tail = [], tailHalo = [], amber = [], head = [];
  [-1, 1].forEach((s) => {
    const tp = own ? info.tail[s] : new THREE.Vector3(s * dims.w * L.tailX, dims.h * L.tailY, -hz - 0.012), hp = own ? info.head[s] : new THREE.Vector3(s * dims.w * L.headX, dims.h * L.headY, hz + 0.012);
    if (!own) { const t = quad(dims.w * L.tailW, dims.h * L.tailH, 0xff1a14); t.position.copy(tp); t.rotation.y = Math.PI; body.add(t); tail.push(t); }
    const th = halo('255,30,22', own ? 1.25 : 1.5); th.position.copy(tp); th.position.z -= 0.05; body.add(th); tailHalo.push(th);
    [-1, 1].forEach((f) => { const a = halo('255,165,40', 0.85); a.position.set(s * dims.w * (own ? 0.45 : 0.43), f < 0 ? tp.y : hp.y, f * (hz + 0.04 - (own ? 0.14 : 0))); a.visible = false; a.userData = { side: s }; body.add(a); amber.push(a); });
    if (!own) { const h = quad(dims.w * 0.2, dims.h * 0.03, 0xffffff); h.position.copy(hp); body.add(h); head.push(h); }
    const hh = halo('235,242,255', 2.6); hh.position.copy(hp); hh.position.z += 0.07; body.add(hh); head.push(hh);
  });
  let stop = null;
  if (!own) { stop = quad(dims.w * 0.34, 0.03, 0xff2018); stop.position.set(0, dims.h * L.stopY, -hz * 0.9); stop.rotation.y = Math.PI; stop.visible = false; body.add(stop); }
  let plateMesh = null; const pa = info.plate, plateY = pa ? pa.y : dims.h * L.plateY;
  if (plate) {
    plateMesh = new THREE.Mesh(new THREE.PlaneGeometry(pa ? pa.w : 0.5, pa ? Math.max(pa.h * 1.25, pa.w / 4.4) : 0.12), new THREE.MeshBasicMaterial({ map: plateTex(plate), toneMapped: false, color: 0x7c7c7a }));
    plateMesh.position.set(pa ? pa.x : 0, plateY, pa ? pa.z - 0.006 : -hz - 0.02); plateMesh.rotation.y = Math.PI; body.add(plateMesh);
  }

  const red = own ? named['lamp-red'] : null, white = own ? named['lamp-white'] : null;
  const lights = {
    brake(v) {
      const k = 0.34 + 0.66 * v;
      tail.forEach((t) => t.material.color.setRGB(0.6 + 1.0 * v, 0.06 + 0.07 * v, 0.05 + 0.05 * v));
      if (red) red.emissiveIntensity = 0.85 + 2.3 * v;                                  // tail lamps are on at night; braking brightens them
      tailHalo.forEach((h) => { h.material.opacity = 0.3 * k + 0.22 * v; h.scale.setScalar((own ? 0.85 : 1.0) + 0.8 * v); });
      if (stop) { stop.visible = v > 0.15; stop.material.opacity = v; }
    },
    signal(left, right, t) { const on = Math.sin(t * 9.4) > 0; amber.forEach((a) => { a.visible = on && (a.userData.side < 0 ? left : right); }); },
    head(on) { head.forEach((h) => { h.visible = on; }); if (white) white.emissiveIntensity = on ? 3.2 : 1.1; },
  };
  lights.brake(0); lights.head(headlights);
  let envBase = 1;
  return {
    group, body, dims, lights, wheels, plate: plateMesh, plateY, paint: paintMat,
    /** reflections come from the scene's sky; holding it per material is what lets each car be dimmed or lit on its own */
    useEnv(env, base = 1) { envBase = base; mats.forEach((m) => { if (!('envMapIntensity' in m)) return; m.userData.env0 ??= m.envMapIntensity; m.envMap = env; m.envMapIntensity = m.userData.env0 * base; m.needsUpdate = true; }); },
    setLit(k) { mats.forEach((m) => { if ('envMapIntensity' in m) m.envMapIntensity = k * envBase; }); },
    spin(angle, steer = 0) {
      if (supplied) { wheels.forEach((w) => { w.rotation.x = angle; }); steered.forEach((w) => { w.rotation.y = steer; }); }
      else wheels.forEach((w) => { w.rotation.x = angle; if (w.userData.front) w.rotation.y = steer; });
    },
  };
}
