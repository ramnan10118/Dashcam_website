import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { canvasTexture, clamp, lerp } from './scene.js';

/* ──────────────────────────────────────────────────────────────────────────
 *  The DriveCam product.
 *  Geometry and lighting come from assets/model/drivecam.glb, built by
 *  tools/build-cam.mjs: every part is rebuilt from the CAD measurements with
 *  true edge radii and exact normals, and the studio's soft light and ambient
 *  occlusion are baked into one texture (see tools/cam/bake.mjs).
 *  This file adds what moves or changes: materials, the lens optics, the card,
 *  the LEDs and the field-of-view fan. Everything is in millimetres, then
 *  scaled to the scene.
 * ────────────────────────────────────────────────────────────────────────── */

export const MODEL_URL = new URL('../assets/model/drivecam.glb', import.meta.url).href;
export const MM = 1 / 36;                       // scene units per millimetre

/** measured anchors, millimetres, model space (lens faces +Z, Y up, origin = body centre) */
export const A = {
  lensTip: 14.11,
  bore: { r: 9.9, front: 14.01, floor: 9.74, innerR: 6, innerFloor: 6.76 },
  barrelR: 16,
  swivelZ: -1.99,
  slot: { x: 30.79, y: -6.1, z: -2.445, h: 12.04, w: 1.65 },
  button: { x: 30.79, y: 11.25, z: -2.46, r: 4.43 },
  leds: { z: -9.3, y: -16.0, camera: 5.96, mic: 0, wifi: -5.96 },
  body: { w: 61.58, h: 50, d: 19.37, r: 6 },
  bodyTop: 25, standTop: 53.3,
};

const models = new Map();
/** → { geo: { body, barrel, button, stand, hardware, pad }, bake: { map, plate } } */
export function loadModel(url = MODEL_URL) {
  if (!models.has(url)) models.set(url, new GLTFLoader().loadAsync(url).then((gltf) => {
    const geo = {}; let map = null;
    gltf.scene.traverse((o) => { if (o.isMesh) { geo[o.name] = o.geometry; map ??= o.material.aoMap; } });
    map.anisotropy = 8;
    return { geo, bake: { map, ...gltf.scene.getObjectByName('drivecam').userData.bake } };
  }));
  return models.get(url);
}

/* ───────────── baked lighting ─────────────
   The model's texture holds, per point of the surface: ambient occlusion (R), the soft light of
   the studio (G, as a square root) and how much of it the stand's collar leaves (B).
   The studio light replaces the environment's diffuse light; occlusion also quietens reflections
   and the scene's direct lights where the surface is tucked away. Reflections themselves stay
   live, so highlights still travel across the edges as the camera turns. */
function baked(mat, P, { body = false, ao = 1, gain = 1 } = {}) {
  mat.aoMap = P.bake.map;
  mat.defines = { ...mat.defines, ...(body ? { BAKE_BODY: '' } : null) };
  mat.customProgramCacheKey = () => `baked${body ? 1 : 0}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, P.uniforms, { uAo: { value: ao }, uGain: { value: gain } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vNo;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position; vNo = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vObj; varying vec3 vNo;
        uniform float uAo, uGain, uLight, uStand; uniform vec2 uSwivel; uniform vec4 uPlateUv; uniform vec3 uPlate;
        float rrect(vec2 p, vec2 h, float r) { vec2 q = abs(p) - h + r; return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r; }
        float hair(float d, float w) { float a = fwidth(d) * 0.75; return 1.0 - smoothstep(w - a, w + a, abs(d)) * 1.0; }`)
      .replace('#include <aomap_fragment>', `
        vec3 bk = texture2D( aoMap, vAoMapUv ).rgb;
        float bAo = bk.r, bLight = bk.g * bk.g;
        #ifdef BAKE_BODY
          // the stand: its collar's contact shadow is in the texture; its plate's shadow is a top-down
          // patch in the stand's own frame, because the body turns underneath it
          vec2 q = vObj.xz - uPlate.xy; q = vec2(q.x * uSwivel.x + q.y * uSwivel.y, q.y * uSwivel.x - q.x * uSwivel.y);
          float plate = texture2D( aoMap, mix( uPlateUv.xy, uPlateUv.zw, clamp( q / uPlate.z * 0.5 + 0.5, 0.0, 1.0 ) ) ).r;
          float top = smoothstep( 0.3, 0.8, vNo.y ) * smoothstep( 23.5, 24.6, vObj.y );
          float st = mix( 1.0, bk.b * mix( 1.0, plate, top ), uStand );
          bAo *= st; bLight *= st;
          // part lines too fine to model: the back cover and the mount latch
          float seam = max( hair( rrect( vObj.xy, vec2( 29.29, 23.5 ), 4.5 ), 0.045 ) * step( vNo.z, -0.9 ),
                            hair( rrect( vObj.xz - vec2( 7.4, -2.05 ), vec2( 4.7, 3.15 ), 0.35 ), 0.04 ) * step( 0.9, vNo.y ) * step( 24.9, vObj.y ) );
          bAo *= 1.0 - 0.8 * seam; bLight *= 1.0 - 0.8 * seam;
        #endif
        float occ = mix( 1.0, bAo, uAo );
        reflectedLight.indirectDiffuse = material.diffuseColor * ( bLight * uLight * uGain );
        reflectedLight.directDiffuse *= occ;
        float so = saturate( pow( saturate( dot( geometryNormal, geometryViewDir ) ) + occ, exp2( -16.0 * material.roughness - 1.0 ) ) - 1.0 + occ );
        so *= mix( 1.0, occ, 0.6 );
        reflectedLight.indirectSpecular *= so; reflectedLight.directSpecular *= so;
        #ifdef USE_SHEEN
          sheenSpecularDirect *= so; sheenSpecularIndirect *= so;
        #endif
        #ifdef USE_CLEARCOAT
          clearcoatSpecularDirect *= so; clearcoatSpecularIndirect *= so;
        #endif`);
  };
  return mat;
}

/* glass that only adds its reflections on top of what is behind it */
const glassMat = (thickness, { ior = 1.6, env = 1.0, strength = 1, film = 0.75 } = {}) => new THREE.MeshPhysicalMaterial({
  color: 0x000000, metalness: 0, roughness: 0.03, ior,
  iridescence: film, iridescenceIOR: 1.38, iridescenceThicknessRange: [thickness, thickness],
  specularIntensity: strength, envMapIntensity: env,
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
});

/** spherical cap pointing +Z with rim radius a and bulge height h */
function dome(a, h, seg = 96) {
  const R = (a * a + h * h) / (2 * h);
  const g = new THREE.SphereGeometry(R, seg, 28, 0, Math.PI * 2, 0, Math.asin(a / R));
  g.rotateX(Math.PI / 2); g.translate(0, 0, -(R - h));
  return g; // rim sits on z = 0, apex at z = h
}

function microSD() {
  const s = new THREE.Shape();
  // 15 × 11 mm outline with the stepped edge; contacts end at -x
  const p = [[-7.5, -5.5], [7.5, -5.5], [7.5, 5.5], [0.6, 5.5], [0.6, 4.75], [-0.9, 4.75], [-0.9, 5.5], [-2.2, 5.5], [-3.3, 4.3], [-7.5, 4.3]];
  s.moveTo(p[0][0] + 0.6, p[0][1]);
  for (let i = 1; i <= p.length; i++) {
    const a = p[i % p.length], b = p[(i + 1) % p.length];
    const r = [1, 2, 0].includes(i % p.length) ? 0.6 : 0.18;
    const d0 = Math.hypot(a[0] - p[i - 1][0], a[1] - p[i - 1][1]), d1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const rr = Math.min(r, d0 / 2, d1 / 2);
    s.lineTo(a[0] - ((a[0] - p[i - 1][0]) / d0) * rr, a[1] - ((a[1] - p[i - 1][1]) / d0) * rr);
    s.quadraticCurveTo(a[0], a[1], a[0] + ((b[0] - a[0]) / d1) * rr, a[1] + ((b[1] - a[1]) / d1) * rr);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.8, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, -0.4);
  return g;
}

const cardFace = () => canvasTexture(512, (x, S) => {
  x.fillStyle = '#0b0b0c'; x.fillRect(0, 0, S, S);
  // canvas spans the 15×11 outline stretched to a square: compensate so type isn't squashed
  x.save(); x.scale(1, 15 / 11);
  x.fillStyle = '#e9e9ee'; x.textBaseline = 'alphabetic';
  x.font = '600 132px "Euclid", "Helvetica Neue", Arial, sans-serif'; x.fillText('512', 150, 215);
  x.font = '500 52px "Euclid", "Helvetica Neue", Arial, sans-serif'; x.fillStyle = '#9a9aa0'; x.fillText('GB', 392, 215);
  x.font = '500 30px "Euclid", "Helvetica Neue", Arial, sans-serif'; x.fillStyle = '#77777d'; x.fillText('microSD  ·  V30  ·  U3', 152, 268);
  x.fillStyle = '#2a2a2e'; x.fillRect(152, 80, 300, 3);
  x.restore();
});

const glowTex = (rgb) => canvasTexture(128, (x) => {
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, `rgba(${rgb},1)`); g.addColorStop(0.18, `rgba(${rgb},.55)`); g.addColorStop(0.5, `rgba(${rgb},.12)`); g.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
});

/* printed marks: the three status pictograms on the back, as seen from behind (camera, microphone, Wi-Fi) */
const marksTex = () => {
  const c = document.createElement('canvas'); c.width = 1152; c.height = 256;               // 18 × 4 mm at 64 px per mm
  const x = c.getContext('2d'), u = 64; x.strokeStyle = x.fillStyle = '#fff'; x.lineWidth = 0.26 * u; x.lineCap = x.lineJoin = 'round';
  const at = (mm, draw) => { x.save(); x.translate((9 + mm) * u, 2 * u); x.scale(u, u); x.lineWidth = 0.26; draw(); x.restore(); };
  at(-5.96, () => {                                                                         // camera
    x.beginPath(); x.roundRect(-1.75, -0.95, 2.45, 1.9, 0.38); x.stroke();
    x.beginPath(); x.moveTo(0.7, -0.28); x.lineTo(1.75, -0.86); x.lineTo(1.75, 0.86); x.lineTo(0.7, 0.28); x.stroke();
  });
  at(0, () => {                                                                             // microphone
    x.beginPath(); x.roundRect(-0.55, -1.45, 1.1, 1.95, 0.55); x.stroke();
    x.beginPath(); x.arc(0, -0.05, 1.05, 0, Math.PI); x.stroke();
    x.beginPath(); x.moveTo(0, 1.0); x.lineTo(0, 1.5); x.moveTo(-0.6, 1.5); x.lineTo(0.6, 1.5); x.stroke();
  });
  at(5.96, () => {                                                                          // Wi-Fi
    for (const r of [0.75, 1.45, 2.15]) { x.beginPath(); x.arc(0, 1.1, r, -Math.PI * 0.75, -Math.PI * 0.25); x.stroke(); }
    x.beginPath(); x.arc(0, 1.1, 0.2, 0, Math.PI * 2); x.fill();
  });
  const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t;
};
const resetTex = () => {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;                // 8 × 2 mm
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.textBaseline = 'middle';
  x.font = '500 84px "Euclid", "Helvetica Neue", Arial, sans-serif'; x.fillText('Reset', 24, 68);
  const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t;
};

/* field-of-view fan: one quad, everything drawn in the shader so it animates by a uniform */
function fovFan(R) {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uHalf: { value: 0 }, uOpacity: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec2 vUv; uniform float uHalf; uniform float uOpacity;
      void main(){
        vec2 p = (vUv - 0.5) * 2.0; float r = length(p);
        float a = atan(p.x, p.y);                       // 0 = straight ahead
        float aa = fwidth(a) * 1.5 + 0.002, ar = fwidth(r) * 1.5;
        float inside = 1.0 - smoothstep(uHalf - aa, uHalf, abs(a));
        float body = inside * pow(1.0 - clamp(r, 0.0, 1.0), 1.6) * 0.34 * smoothstep(0.0, 0.05, r);
        float edge = (1.0 - smoothstep(0.0, aa * 1.6, abs(abs(a) - uHalf))) * (1.0 - smoothstep(0.55, 0.98, r)) * 0.6 * step(0.02, r);
        float arc = (1.0 - smoothstep(0.0, ar * 1.4, abs(r - 0.62))) * inside * 0.75;
        float tick = (1.0 - smoothstep(0.0, aa, abs(fract(a / 0.1047198 + 0.5) - 0.5) * 0.1047198)) * step(0.62, r) * (1.0 - step(0.66, r)) * inside * 0.55;
        float v = (body + edge + arc + tick) * (1.0 - smoothstep(0.9, 1.0, r));
        gl_FragColor = vec4(vec3(1.0), v * uOpacity);
      }`,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2 * R, 2 * R), mat);
  m.rotation.x = Math.PI / 2;                           // lie flat; shader +y becomes model +Z
  m.renderOrder = 5;
  return m;
}

export class Product {
  /** @param model what loadModel() resolves to */
  constructor(model, { stand = true } = {}) {
    const { geo, bake } = model;
    this.bake = bake;
    this.root = new THREE.Group(); this.root.scale.setScalar(MM);
    this.swivel = new THREE.Group(); this.swivel.position.set(0, 0, A.swivelZ);
    this.body = new THREE.Group(); this.body.position.set(0, 0, -A.swivelZ);
    this.swivel.add(this.body); this.root.add(this.swivel);
    this.state = { stand: stand ? 1 : 0, explode: 0, fan: 0, card: 0, leds: { camera: 1, mic: 1, wifi: 1 }, button: 0 };
    // shared by every baked material of this product
    this.uniforms = {
      uLight: { value: 3.6 },                                             // how bright the baked studio light is
      uStand: { value: stand ? 1 : 0 }, uSwivel: { value: new THREE.Vector2(1, 0) },
      uPlateUv: { value: new THREE.Vector4(...bake.plate.uv) }, uPlate: { value: new THREE.Vector3(bake.plate.centre[0], bake.plate.centre[1], bake.plate.half) },
    };

    /* ── finishes ── */
    const shell = { color: 0x333336, metalness: 0, roughness: 0.4, envMapIntensity: 1.0 };
    this.mats = {
      body: baked(new THREE.MeshPhysicalMaterial({ ...shell }), this, { body: true }),                                             // satin graphite polycarbonate
      barrel: baked(new THREE.MeshPhysicalMaterial({ color: 0x262628, metalness: 0, roughness: 0.3, envMapIntensity: 1.0 }), this, { body: true }),    // the lens housing: darker and a shade glossier
      button: baked(new THREE.MeshPhysicalMaterial({ color: 0x2a2a2c, metalness: 0, roughness: 0.3, envMapIntensity: 1.0 }), this, { body: true }),
      stand: baked(new THREE.MeshPhysicalMaterial({ ...shell }), this),
      hardware: baked(new THREE.MeshPhysicalMaterial({ color: 0x5a5b60, metalness: 1, roughness: 0.42, envMapIntensity: 1.0 }), this),                 // hinge bolt, nut, set screws
      pad: baked(new THREE.MeshPhysicalMaterial({ color: 0x141415, metalness: 0, roughness: 0.92, envMapIntensity: 0.6 }), this),                     // adhesive pad
    };
    for (const k of ['body', 'barrel', 'button']) this.body.add(new THREE.Mesh(geo[k], this.mats[k]));
    this.stand = new THREE.Group();
    for (const k of ['stand', 'hardware', 'pad']) this.stand.add(new THREE.Mesh(geo[k], this.mats[k]));
    this.root.add(this.stand);

    this._optics();
    this._card();
    this._leds();
    this._marks();

    this.fan = fovFan(58); this.fan.position.set(0, 0, A.lensTip + 0.4); this.fan.visible = false;
    this.body.add(this.fan);

    this._apply();
  }

  /* ── lens: real elements seated in the barrel's stepped bore ── */
  _optics() {
    const b = A.bore;
    const blackMetal = new THREE.MeshPhysicalMaterial({ color: 0x0a0a0b, metalness: 0.9, roughness: 0.38 });
    const matte = new THREE.MeshStandardMaterial({ color: 0x030303, metalness: 0, roughness: 0.9 });
    const bright = new THREE.MeshPhysicalMaterial({ color: 0x9a9ba2, metalness: 1, roughness: 0.2, envMapIntensity: 1.3 });
    const tint = (hex, o) => new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: o, depthWrite: false, toneMapped: false });
    const ring = (r, tube, mat) => new THREE.Mesh(new THREE.TorusGeometry(r, tube, 20, 128), mat);
    const annulus = (r0, r1, mat) => new THREE.Mesh(new THREE.RingGeometry(r0, r1, 128), mat);
    const layers = (this.layers = []);
    const layer = (name, z, out) => { const g = new THREE.Group(); g.position.z = z; g.userData = { name, z, out }; this.body.add(g); layers.push(g); return g; };

    // 1 — front element: a bulging wide-angle glass
    const g1 = layer('glass', 12.75, 54);
    const front = new THREE.Mesh(dome(9.72, 2.9), glassMat(330, { ior: 1.62, env: 0.55, film: 0.6 })); front.renderOrder = 4;
    g1.add(front, ring(9.74, 0.2, blackMetal));
    const body1 = new THREE.Mesh(new THREE.CircleGeometry(9.7, 96), tint(0x0c1418, 0.0)); body1.position.z = -0.05; g1.add(body1);
    this._glassBody = [body1];

    // 2 — baffle + second element
    const g2 = layer('element', 11.0, 41);
    const second = new THREE.Mesh(dome(7.5, 1.5), glassMat(430, { ior: 1.6, env: 0.6, film: 0.45 })); second.renderOrder = 3;
    const baffle = annulus(7.55, 9.86, matte); baffle.position.z = -0.02;
    const body2 = new THREE.Mesh(new THREE.CircleGeometry(7.5, 96), tint(0x0c1418, 0.0)); body2.position.z = -0.05;
    g2.add(second, baffle, ring(7.6, 0.16, bright), body2);
    this._glassBody.push(body2);

    // 3 — the low-light filter: a thin coated plate with a warm, dichroic reflection
    const g3 = layer('filter', 9.95, 28);
    const filter = new THREE.Mesh(dome(6.5, 0.55), glassMat(640, { ior: 1.6, env: 0.55, film: 0.7 })); filter.renderOrder = 2;
    const stop = annulus(6.5, 9.86, matte); stop.position.z = -0.03;
    const body3 = new THREE.Mesh(new THREE.CircleGeometry(6.5, 96), tint(0x2a0610, 0.0)); body3.position.z = -0.04;
    g3.add(filter, stop, ring(6.55, 0.14, blackMetal), body3);
    this._filterBody = body3;

    // the deep parts sit in shadow; the shade clears when the lens is opened up
    this._shade = new THREE.Mesh(new THREE.CircleGeometry(6.1, 64), tint(0x000000, 0.6)); this._shade.position.z = 9.72; this._shade.renderOrder = 1; this.body.add(this._shade);

    // 4 — the sensor
    const g4 = layer('sensor', 7.0, 15.5);
    const pcb = new THREE.Mesh(new THREE.CircleGeometry(5.85, 64), new THREE.MeshStandardMaterial({ color: 0x030806, metalness: 0.3, roughness: 0.7 }));
    const chip = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 3.72), new THREE.MeshPhysicalMaterial({ color: 0x05060a, metalness: 0.7, roughness: 0.22, iridescence: 0.55, iridescenceIOR: 1.6, iridescenceThicknessRange: [300, 300], envMapIntensity: 0.9 }));
    chip.position.z = 0.25;
    const frame = new THREE.Mesh(new THREE.PlaneGeometry(7.3, 4.42), new THREE.MeshPhysicalMaterial({ color: 0x3d3016, metalness: 1, roughness: 0.5, envMapIntensity: 0.6 })); frame.position.z = 0.2;
    const pkg = new THREE.Mesh(new THREE.BoxGeometry(7.9, 5.0, 0.36), new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.55, metalness: 0.2 })); pkg.position.z = 0.0;
    g4.add(pcb, pkg, frame, chip);
  }

  _card() {
    const s = A.slot;
    const face = cardFace(); face.repeat.set(1 / 15, 1 / 11); face.offset.set(0.5, 0.5);
    const black = new THREE.MeshPhysicalMaterial({ color: 0x0c0c0d, roughness: 0.42, metalness: 0.1, map: null });
    const front = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: face, roughness: 0.4, metalness: 0.05 });
    const card = new THREE.Mesh(microSD(), [front, black]);
    const gold = new THREE.MeshPhysicalMaterial({ color: 0xb08a3c, metalness: 1, roughness: 0.32 });
    for (let i = 0; i < 8; i++) { const c = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.72, 0.04), gold); c.position.set(-5.9, -4.4 + i * 1.08, -0.43); card.add(c); }
    // long edge along the slot (model Y), thickness along model Z, length along model X
    this.card = new THREE.Group(); this.card.add(card);   // outline already matches the slot: length X, long edge Y, thickness Z
    this.card.userData = { home: new THREE.Vector3(s.x - 8.2, s.y, s.z) };
    this.card.visible = false;
    this.body.add(this.card);
    this._cardMesh = card;
  }

  /* status lights: each sits at the bottom of its light pipe in the back cover */
  _leds() {
    const L = A.leds; this.leds = {};
    const mk = (name, x, rgb, hex) => {
      const g = new THREE.Group(); g.position.set(x, L.y, L.z - 0.02); g.rotation.y = Math.PI;
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.62, 24), new THREE.MeshBasicMaterial({ color: hex, toneMapped: false, transparent: true }));
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), new THREE.MeshBasicMaterial({ map: glowTex(rgb), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      halo.position.z = 0.45; halo.renderOrder = 6;                      // just proud of the back face
      g.add(dot, halo); this.body.add(g); this.leds[name] = { g, dot, halo, v: 1 };
    };
    mk('camera', L.camera, '255,69,58', 0xff453a);
    mk('mic', L.mic, '255,255,255', 0xffffff);
    mk('wifi', L.wifi, '255,255,255', 0xffffff);
  }

  /* pad-printed marks */
  _marks() {
    const ink = (map) => new THREE.MeshStandardMaterial({ color: 0x9a9ba0, roughness: 0.6, metalness: 0, alphaMap: map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const icons = new THREE.Mesh(new THREE.PlaneGeometry(18, 4), ink(marksTex()));
    icons.position.set(0, -12.5, -A.body.d / 2 - 0.005); icons.rotation.y = Math.PI;
    const reset = new THREE.Mesh(new THREE.PlaneGeometry(8, 2), ink(resetTex()));
    reset.position.set(12.85, -A.body.h / 2 - 0.005, 2.6); reset.rotation.set(Math.PI / 2, 0, Math.PI / 2);
    this.body.add(icons, reset);
  }

  /* ── state setters (all 0..1 unless noted) ── */
  setStand(v) { this.state.stand = v; this._apply(); }
  setExplode(v) { this.state.explode = v; this._apply(); }
  setFan(v, opacity = v > 0 ? 1 : 0) { this.state.fan = v; this.state.fanOpacity = opacity; this._apply(); }
  setCard(v) { this.state.card = v; this._apply(); }
  setSwivel(rad) { this.swivel.rotation.y = rad; this.uniforms.uSwivel.value.set(Math.cos(rad), Math.sin(rad)); }
  setLed(name, v) { this.state.leds[name] = v; this._apply(); }

  _apply() {
    const s = this.state;
    // stand: lowers into place and fades up; its shadow on the body comes and goes with it
    const sv = s.stand; this.stand.visible = sv > 0.002;
    this.stand.position.y = (1 - sv) * (1 - sv) * 16;
    for (const k of ['stand', 'hardware', 'pad']) { const m = this.mats[k]; m.transparent = sv < 0.999; m.opacity = clamp(sv * 1.4); m.depthWrite = sv > 0.5; }
    this.uniforms.uStand.value = clamp(sv * sv * 1.2);

    // lens layers
    const e = s.explode;
    this.layers.forEach((g, i) => {
      const k = clamp(e * 1.25 - (this.layers.length - 1 - i) * 0.06);     // front element leads
      const ee = k * k * (3 - 2 * k);
      g.position.z = g.userData.z + ee * g.userData.out;
    });
    this._glassBody.forEach((b) => { b.material.opacity = 0.2 * e; });
    this._filterBody.material.opacity = 0.42 * e;
    this._shade.material.opacity = 0.6 * (1 - clamp(e * 3));

    // field of view
    this.fan.visible = (s.fanOpacity ?? 0) > 0.002;
    this.fan.material.uniforms.uHalf.value = (s.fan * 78 * Math.PI) / 180;
    this.fan.material.uniforms.uOpacity.value = s.fanOpacity ?? 0;

    // microSD: slide out of the slot, then turn its face to you
    const c = s.card; this.card.visible = c > 0.002;
    const slide = clamp(c / 0.6), turn = clamp((c - 0.5) / 0.5);
    const es = 1 - Math.pow(1 - slide, 3), et = turn * turn * (3 - 2 * turn);
    const home = this.card.userData.home;
    this.card.position.set(home.x + es * 30 + et * 5, home.y + et * 2, home.z + et * 9);
    this.card.rotation.set(0, lerp(0, 1.02, et), lerp(0, 0.1, et));

    // LEDs
    for (const k in this.leds) { const l = this.leds[k]; const v = s.leds[k]; l.dot.material.opacity = 0.12 + 0.88 * v; l.halo.material.opacity = v * 0.85; }
  }

  /** blink the recording LED; call every frame */
  update(t) {
    const rec = this.leds.camera; const on = this.state.leds.camera;
    const pulse = 0.72 + 0.28 * Math.sin(t * 3.1);
    rec.halo.material.opacity = on * 0.85 * pulse;
  }

  /** world position of a named anchor (for HTML labels) */
  anchor(name, out = new THREE.Vector3()) {
    const s = A.slot, L = A.leds;
    switch (name) {
      case 'glass': return this.layers[0].getWorldPosition(out);
      case 'element': return this.layers[1].getWorldPosition(out);
      case 'filter': return this.layers[2].getWorldPosition(out);
      case 'sensor': return this.layers[3].getWorldPosition(out);
      case 'fan': return this.body.localToWorld(out.set(0, 0, A.lensTip + 0.4 + 58 * 0.62));
      case 'card': return this._cardMesh.getWorldPosition(out);
      case 'slot': return this.body.localToWorld(out.set(s.x, s.y, s.z));
      case 'button': return this.body.localToWorld(out.set(A.button.x, A.button.y, A.button.z));
      case 'ledCamera': return this.body.localToWorld(out.set(L.camera, L.y, -A.body.d / 2));
      case 'ledMic': return this.body.localToWorld(out.set(L.mic, L.y, -A.body.d / 2));
      case 'ledWifi': return this.body.localToWorld(out.set(L.wifi, L.y, -A.body.d / 2));
      case 'collar': return this.root.localToWorld(out.set(0, A.bodyTop + 4, A.swivelZ));
      case 'lens': return this.body.localToWorld(out.set(0, 0, A.lensTip));
      case 'front': return this.body.localToWorld(out.set(0, 0, A.lensTip + 34));
      case 'back': return this.body.localToWorld(out.set(0, 0, -A.body.d / 2 - 30));
      default: return this.root.getWorldPosition(out);
    }
  }
}
