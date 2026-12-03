import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { makeCar } from './car.js';
import { canvasTexture, clamp, lerp, damp } from './scene.js';

/* ──────────────────────────────────────────────────────────────────────────
 *  RoadWorld — a night highway in real 3D, shared by the road film, the
 *  highlights and the first fold. Everything is drawn relative to the ego car
 *  (it stays at z = 0 and the road streams past), so numbers stay small.
 *
 *  Vehicles are simulated, not key-framed: a kinematic bicycle model with
 *  steering-rate and grip limits, a lane-keeping driver, a car-following
 *  driver with a reaction delay, body roll and pitch on springs, and an
 *  impulse response when two cars touch.
 * ────────────────────────────────────────────────────────────────────────── */

export const LANE = 3.6, CRUISE = 22, WHEELBASE = 2.85;
const ROAD_W = 16.2, LAMP_GAP = 34, TILE = 12, SPAN = 612, BACK = 60;
/* Looking along +Z (the way we drive), +X is on the LEFT of the picture. India keeps left,
   so the verge and guard rail are at +X and the median and oncoming traffic at -X. */
const MEDIAN_X = -(ROAD_W / 2 + 0.8), OPP_X = -(ROAD_W + 1.6), VERGE = ROAD_W / 2;
const wrap = (z, span = SPAN) => ((z % span) + span) % span - BACK;
const rnd = (s) => { const x = Math.sin(s * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/* ───────────── textures ───────────── */
const roadTexture = () => {
  const t = canvasTexture(1024, (x, S) => {
    x.fillStyle = '#1a1b1d'; x.fillRect(0, 0, S, S);
    for (let i = 0; i < 30000; i++) { const v = 16 + Math.random() * 36; x.fillStyle = `rgba(${v},${v},${v + 2},.55)`; x.fillRect(Math.random() * S, Math.random() * S, 1.5, 1.5); }
    const m = S / ROAD_W;
    [-1, 0, 1].forEach((l) => [-0.82, 0.82].forEach((o) => { const cx = (ROAD_W / 2 + l * LANE + o) * m, g = x.createLinearGradient(cx - 36, 0, cx + 36, 0); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.5, 'rgba(0,0,0,.3)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(cx - 36, 0, 72, S); }));
    const line = (xm, y0, y1, a) => { x.fillStyle = `rgba(228,228,222,${a})`; x.fillRect((ROAD_W / 2 + xm) * m - 4.7, y0, 9.4, y1 - y0); };
    line(-LANE * 1.5, 0, S, 0.82); line(LANE * 1.5, 0, S, 0.82);
    line(-LANE / 2, 0, (S * 3) / TILE, 0.92); line(LANE / 2, 0, (S * 3) / TILE, 0.92);
    for (let i = 0; i < 1100; i++) { x.fillStyle = 'rgba(26,27,29,.55)'; x.fillRect(Math.random() * S, Math.random() * S, 2 + Math.random() * 6, 1); }
  });
  t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16; t.repeat.set(1, (SPAN + 120) / TILE);
  return t;
};
const poolTexture = () => canvasTexture(128, (x) => { const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,.5)'); g.addColorStop(0.45, 'rgba(255,255,255,.16)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); });
const windowTexture = () => canvasTexture(256, (x, S) => {
  x.fillStyle = '#050608'; x.fillRect(0, 0, S, S);
  for (let r = 0; r < 20; r++) for (let c = 0; c < 10; c++) if (Math.random() > 0.72) { const w = Math.random() > 0.3; x.fillStyle = w ? `rgba(255,${190 + Math.random() * 40},${120 + Math.random() * 50},${0.5 + Math.random() * 0.5})` : 'rgba(190,215,255,.7)'; x.fillRect(c * 25.6 + 6, r * 12.8 + 3, 13, 6); }
});
const signTexture = () => canvasTexture(512, (x, S) => {
  x.fillStyle = '#0b5a34'; x.fillRect(0, 0, S, S); x.strokeStyle = '#e9efe9'; x.lineWidth = 10; x.strokeRect(16, 16, S - 32, S - 32);
  x.fillStyle = '#eef2ee'; x.font = '600 74px "Euclid", "Helvetica Neue", Arial, sans-serif'; x.textBaseline = 'middle';
  x.save(); x.scale(1, 512 / 205);
  [['City Centre', '12'], ['Airport', '27'], ['Outer Ring Rd', '4']].forEach(([a, b], i) => { x.textAlign = 'left'; x.fillText(a, 44, 44 + i * 58); x.textAlign = 'right'; x.fillText(b, S - 44, 44 + i * 58); });
  x.restore();
});
const zebraTexture = () => canvasTexture(512, (x, S) => {
  x.clearRect(0, 0, S, S); x.fillStyle = 'rgba(232,232,226,.9)';
  x.fillRect(0, S * 0.04, S, S * 0.07);                                   // stop line (nearest the approaching car)
  for (let i = 0; i < 13; i++) x.fillRect(i * (S / 13) + 6, S * 0.3, S / 13 - 18, S * 0.58);
});

/* an unhurried driver: lateral grip used (m/s²), how firmly they hold a lane, how fast they turn the wheel */
export const DRIVER = { grip: 2.6, kp: 1.1, kd: 1.9, steerRate: 2.4, maxAccel: 2.6, maxBrake: 7.6 };

/* ───────────── a simulated vehicle ───────────── */
export class Vehicle {
  constructor(world, { x = 0, z = 0, v = CRUISE, paint = null, plate = null, headlights = false, dir = 1, lod = false } = {}) {
    this.world = world; this.car = makeCar({ paint, plate, headlights, lod }); this.car.useEnv(world.scene.environment, world.scene.environmentIntensity);
    Object.assign(this, { x, z, v, psi: 0, steer: 0, slip: 0, yawRate: 0, roll: 0, pitch: 0, rollV: 0, pitchV: 0, a: 0, wheel: 0, dir });
    Object.assign(this, { targetX: x, targetV: v, ...DRIVER, hazard: false, left: false, right: false, lead: null, reaction: 0.55, braking: 0, brakeHold: 0, _since: 0 });
    world.scene.add(this.car.group);
  }
  reset(o) { Object.assign(this, { psi: 0, steer: 0, slip: 0, yawRate: 0, roll: 0, pitch: 0, rollV: 0, pitchV: 0, a: 0, hazard: false, left: false, right: false, lead: null, brakeHold: 0, _since: 0 }, DRIVER, o); this.targetX ??= this.x; this.targetV ??= this.v; }

  step(dt, t) {
    // ── longitudinal: cruise, or follow the car ahead after a human reaction delay
    let want = clamp((this.targetV - this.v) * 1.4, -this.maxBrake, this.maxAccel);
    const L = this.lead;
    if (L) {
      const gap = L.z - this.z - 4.9, closing = this.v - L.v, safe = 2.2 + this.v * 0.75;
      const threat = gap < safe || (closing > 1 && gap / closing < 2.2);
      this._since = threat ? this._since + dt : 0;
      if (this._since > this.reaction) want = Math.min(want, clamp((gap - safe) * 0.9 - closing * 1.5, -this.maxBrake, 1.5));
    }
    if (this.brakeHold > 0) { this.brakeHold -= dt; want = -this.maxBrake; }
    this.a = damp(this.a, want, 9, dt);                               // pedals are not instant
    this.v = Math.max(0, this.v + this.a * dt);

    // ── lateral: the driver corrects towards the target lane, but only as hard as the tyres grip.
    //    At 80 km/h that is a degree or two at the wheels, never a visible swing of the nose.
    const vv = Math.max(this.v, 4), vx = this.v * Math.sin(this.psi) + this.slip;
    const wantAy = clamp(this.kp * (this.targetX - this.x) - this.kd * vx, -this.grip, this.grip);
    const wantSteer = Math.atan((WHEELBASE * wantAy) / (vv * vv)), rate = this.steerRate * Math.atan((WHEELBASE * this.grip) / (vv * vv));
    this.steer += clamp(wantSteer - this.steer, -rate * dt, rate * dt);
    const yaw = (this.v / WHEELBASE) * Math.tan(this.steer) + this.yawRate;
    this.psi += yaw * dt;
    this.x += (this.v * Math.sin(this.psi) + this.slip) * dt;
    this.z += this.v * Math.cos(this.psi) * dt * this.dir;
    this.slip *= Math.exp(-3.2 * dt); this.yawRate *= Math.exp(-2.6 * dt);      // tyres scrub the knock away

    // ── body on its springs: rolls out of a turn, dives under braking
    const ay = this.v * yaw, k = 55, c = 9;
    this.rollV += ((-ay * 0.0105 - this.roll) * k - this.rollV * c) * dt; this.roll += this.rollV * dt;
    this.pitchV += ((this.a * 0.0062 - this.pitch) * k - this.pitchV * c) * dt; this.pitch += this.pitchV * dt;
    this.wheel += (this.v / 0.4) * dt;
    this.braking = damp(this.braking, this.a < -0.7 || (this.v < 0.4 && this.targetV < 0.5) ? 1 : 0, 22, dt);

    this.car.lights.brake(this.braking);
    this.car.lights.signal(this.hazard || this.left, this.hazard || this.right, t);
  }

  /** place the model relative to the ego car */
  sync(egoZ) {
    const g = this.car.group; g.position.set(this.x, 0, this.z - egoZ); g.rotation.y = this.dir > 0 ? this.psi : Math.PI - this.psi;
    this.car.body.rotation.set(-this.pitch, 0, this.roll); this.car.body.position.y = Math.abs(this.pitch) * 0.6;
    this.car.spin(this.wheel, this.steer);
  }
}

/** side-swipe response between two vehicles; returns the contact point (world x, z) on the first hit */
export function collide(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z, W = (a.car.dims.w + b.car.dims.w) / 2 - 0.06, Lh = (a.car.dims.l + b.car.dims.l) / 2 - 0.1;
  if (Math.abs(dx) >= W || Math.abs(dz) >= Lh) return null;
  const s = Math.sign(dx) || 1, pen = W - Math.abs(dx);
  a.x -= s * pen / 2; b.x += s * pen / 2;                                       // bodies cannot overlap
  const va = a.v * Math.sin(a.psi) + a.slip, vb = b.v * Math.sin(b.psi) + b.slip, rel = (va - vb) * s;
  if (rel <= 0) return null;                                                    // already separating
  const j = rel * 0.62;                                                         // equal masses, a little bounce
  a.slip -= s * j; b.slip += s * j;
  const cz = (Math.max(a.z - a.car.dims.l / 2, b.z - b.car.dims.l / 2) + Math.min(a.z + a.car.dims.l / 2, b.z + b.car.dims.l / 2)) / 2;
  a.yawRate += s * j * (cz - a.z) * 0.085; b.yawRate -= s * j * (cz - b.z) * 0.085;   // off-centre hit spins each car
  a.rollV -= s * j * 0.5; b.rollV += s * j * 0.5;
  return { x: a.x + s * a.car.dims.w / 2, z: cz, j };
}

/* ───────────── lens pass: what makes it read as dash-cam footage ───────────── */
const LensShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uAspect: { value: 1.78 }, uDistort: { value: 0.1 }, uGrain: { value: 0.013 }, uVignette: { value: 0.5 }, uWipe: { value: -1 }, uWipeAmt: { value: 1 }, uGain: { value: 1 }, uFlash: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime, uAspect, uDistort, uGrain, uVignette, uWipe, uWipeAmt, uGain, uFlash; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    vec2 lens(vec2 uv, float k){ vec2 c = uv - 0.5; float r2 = dot(c * vec2(uAspect, 1.0), c * vec2(uAspect, 1.0)); return 0.5 + c * (1.0 + k * r2) / (1.0 + k * 0.25 * (uAspect * uAspect + 1.0) * 0.72); }
    void main(){
      vec2 c = vUv - 0.5; float r2 = dot(c, c);
      vec3 col = vec3(texture2D(tDiffuse, lens(vUv, uDistort * 1.035)).r, texture2D(tDiffuse, lens(vUv, uDistort)).g, texture2D(tDiffuse, lens(vUv, uDistort * 0.965)).b);
      float n = h(floor(vUv * vec2(1600.0 * uAspect, 1600.0)) * 0.013 + fract(uTime * 7.31)) - 0.5;
      if (uWipe > -0.5) {
        // left of the line: an ordinary sensor after dark — coarse, noisy, crushed shadows
        vec2 q = vec2(256.0 * uAspect, 256.0), pu = (floor(vUv * q) + 0.5) / q;
        vec3 lo = texture2D(tDiffuse, lens(pu, uDistort)).rgb;
        lo = pow(max(lo - 0.012, 0.0), vec3(1.5)) * 0.9 + (h(pu * 311.0 + fract(uTime * 0.5) * 7.0) - 0.5) * 0.085;
        lo = mix(vec3(dot(lo, vec3(0.3, 0.6, 0.1))), lo, 0.55);
        float e = smoothstep(uWipe - 0.0015, uWipe + 0.0015, vUv.x);
        col = mix(mix(col, lo, uWipeAmt), col * (1.0 + 0.12 * uWipeAmt), e);
        col += vec3(1.0) * (1.0 - smoothstep(0.0, 0.0022, abs(vUv.x - uWipe))) * 0.9 * uWipeAmt;
      }
      col *= uGain;
      col += n * uGrain * (0.35 + 0.65 * (1.0 - clamp(dot(col, vec3(0.33)), 0.0, 1.0)));
      col *= 1.0 - uVignette * smoothstep(0.12, 0.62, r2);
      col += uFlash;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }`,
};

export class RoadWorld {
  constructor(canvas, { maxW = 1800 } = {}) {
    this.canvas = canvas; this.maxW = maxW; this.t = 0; this.visible = false;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }));
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0; r.outputColorSpace = THREE.SRGBColorSpace;
    const scene = (this.scene = new THREE.Scene());
    scene.fog = new THREE.FogExp2(0x06080c, 0.0058);
    scene.background = new THREE.Color(0x030406);
    this.camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.12, 1400);
    this.cam = { x: 0, y: 0, roll: 0, vx: 0, vy: 0, vr: 0 };          // impact shake, on springs

    this._environment(); this._road(); this._roadside(); this._junction();

    /* lights */
    scene.add(new THREE.HemisphereLight(0x1f2a3d, 0x050505, 0.5));
    this.beams = new THREE.SpotLight(0xfff3e2, 36, 95, 0.6, 1.0, 1.0); this.beams.position.set(0, 0.72, 2.75); this.beams.target.position.set(0, 0, 40); scene.add(this.beams, this.beams.target);
    this.lampLights = [0, 1, 2].map(() => { const l = new THREE.PointLight(0xdfe8ff, 150, 46, 1.7); scene.add(l); return l; });
    this.drone = new THREE.DirectionalLight(0xcfd8ee, 0); this.drone.position.set(2, 30, -6); scene.add(this.drone);

    /* vehicles */
    this.ego = new Vehicle(this, { x: 0, z: 0, paint: 0x101114 });
    this.staged = [];
    const tones = [0x1c1d20, 0x2a2c30, 0x121316, 0x34363b, 0x0e0f11, 0x23252a];
    this.ambient = [[-LANE, 62, -1], [LANE, 118, 0.6], [0, 176, 0.3], [-LANE, 240, 1], [LANE, 300, -0.6], [0, 372, 0.2]].map(([x, z, dv], i) => { const v = new Vehicle(this, { x, z, v: CRUISE + dv, paint: tones[i], lod: true }); v.home = { x, z, dv }; return v; });
    this.oncoming = [40, 150, 265, 360, 480].map((z, i) => new Vehicle(this, { x: OPP_X + (i % 2 ? 1 : -1) * LANE * 0.5, z, v: CRUISE + 1 + (i % 3), dir: -1, headlights: true, paint: tones[i], lod: true }));
    // a bonnet for the dash-cam view (the real camera sits behind the windscreen and sees a strip of it)
    const hood = new THREE.PlaneGeometry(2.0, 1.5, 16, 10); hood.rotateX(-Math.PI / 2);
    const hp = hood.attributes.position; for (let i = 0; i < hp.count; i++) { const x = hp.getX(i), z = hp.getZ(i); hp.setY(i, -0.035 * (x * x) - 0.1 * Math.pow((z + 0.75) / 1.5, 2)); } hood.computeVertexNormals();
    this.hood = new THREE.Mesh(hood, new THREE.MeshPhysicalMaterial({ color: 0x050607, metalness: 0.7, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.1 }));
    this.hood.position.set(0, 0.88, 1.85); scene.add(this.hood);

    /* debris */
    const N = 60; this.debris = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3)), new THREE.PointsMaterial({ color: 0xfff1d6, size: 0.05, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    this.debris.frustumCulled = false; this.debris.userData = { v: new Float32Array(N * 3), life: 0, z0: 0 }; scene.add(this.debris);

    /* post */
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(r, rt);
    this.composer.addPass(new RenderPass(scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.48, 0.6, 1.0); this.composer.addPass(this.bloom);
    this.lens = new ShaderPass(LensShader); this.composer.addPass(this.lens);
    this.composer.addPass(new OutputPass());

    new ResizeObserver(() => this.resize()).observe(canvas); this.resize();
    new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; }, { rootMargin: '120px' }).observe(canvas);
  }

  /* reflections on paint and glass: a dark sky with a line of lamps overhead */
  _environment() {
    const s = new THREE.Scene();
    s.add(new THREE.Mesh(new THREE.SphereGeometry(30, 24, 12), new THREE.MeshBasicMaterial({ color: 0x05070b, side: THREE.BackSide })));
    for (let i = -4; i <= 4; i++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.5), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xdfe8ff).multiplyScalar(2.4), side: THREE.DoubleSide })); m.position.set(5, 8, i * 5); m.lookAt(0, 0, i * 5); s.add(m); }
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(29, 29, 3, 32, 1, true), new THREE.MeshBasicMaterial({ color: 0x241a12, side: THREE.BackSide })); s.add(glow);
    const pm = new THREE.PMREMGenerator(this.renderer); this.scene.environment = pm.fromScene(s, 0.02).texture; this.scene.environmentIntensity = 0.75; pm.dispose();
    // sky dome with a warm city glow on the horizon
    const sky = new THREE.Mesh(new THREE.SphereGeometry(1200, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec3 vP; void main(){ vec3 d = normalize(vP); float h = clamp(d.y, 0.0, 1.0); vec3 c = mix(vec3(0.030, 0.036, 0.052), vec3(0.004, 0.005, 0.010), pow(h, 0.42)); c += vec3(0.16, 0.10, 0.055) * exp(-h * 16.0) * (0.45 + 0.55 * smoothstep(-0.2, 1.0, d.z)); gl_FragColor = vec4(c, 1.0); }' }));
    this.scene.add(sky);
  }

  _road() {
    const tex = (this.roadTex = roadTexture());
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.66, metalness: 0.0, envMapIntensity: 0.4 });
    const geo = new THREE.PlaneGeometry(ROAD_W, SPAN + 120); geo.rotateX(-Math.PI / 2);
    const mk = (x) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, 0, (SPAN + 120) / 2 - BACK - 60); this.scene.add(m); return m; };
    mk(0); mk(OPP_X);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 1500), new THREE.MeshStandardMaterial({ color: 0x060807, roughness: 1 })); ground.rotation.x = -Math.PI / 2; ground.position.set(0, -0.04, 500); this.scene.add(ground);
    const median = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.86, SPAN + 120), new THREE.MeshStandardMaterial({ color: 0x3a3b3d, roughness: 0.9 })); median.position.set(MEDIAN_X, 0.43, (SPAN + 120) / 2 - BACK - 60); this.scene.add(median);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.32, SPAN + 120), new THREE.MeshStandardMaterial({ color: 0x8a8d92, metalness: 0.85, roughness: 0.45 })); rail.position.set(VERGE + 0.45, 0.62, (SPAN + 120) / 2 - BACK - 60); this.scene.add(rail);
  }

  _roadside() {
    const inst = (geo, mat, n) => { const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; this.scene.add(m); return m; };
    const dark = new THREE.MeshStandardMaterial({ color: 0x232427, roughness: 0.7, metalness: 0.5 });
    const NL = Math.round(SPAN / LAMP_GAP);
    this.sets = [];
    // lamp columns on the median, twin arms
    const pole = inst(new THREE.CylinderGeometry(0.09, 0.13, 10, 8), dark, NL), arm = inst(new THREE.BoxGeometry(5.6, 0.1, 0.12), dark, NL);
    const head = inst(new THREE.BoxGeometry(0.95, 0.09, 0.34), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xe6eeff).multiplyScalar(3.2), toneMapped: false }), NL * 2);
    const pool = inst((() => { const g = new THREE.PlaneGeometry(19, 30); g.rotateX(-Math.PI / 2); return g; })(), new THREE.MeshBasicMaterial({ map: poolTexture(), color: 0x9fb0d0, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending, fog: true }), NL * 2);
    this.sets.push({ gap: LAMP_GAP, n: NL, place: (k, z, M) => {
      pole.setMatrixAt(k, M.makeTranslation(MEDIAN_X, 5, z)); arm.setMatrixAt(k, M.makeTranslation(MEDIAN_X, 9.9, z));
      head.setMatrixAt(k * 2, M.makeTranslation(MEDIAN_X - 2.6, 9.82, z)); head.setMatrixAt(k * 2 + 1, M.makeTranslation(MEDIAN_X + 2.6, 9.82, z));
      pool.setMatrixAt(k * 2, M.makeTranslation(MEDIAN_X - 4.4, 0.012, z)); pool.setMatrixAt(k * 2 + 1, M.makeTranslation(MEDIAN_X + 4.4, 0.012, z));
    }, meshes: [pole, arm, head, pool] });
    // guard-rail posts, reflectors on rail and median
    const NP = SPAN / 4, post = inst(new THREE.BoxGeometry(0.1, 0.8, 0.08), dark, NP);
    const refl = inst(new THREE.PlaneGeometry(0.1, 0.1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffa040).multiplyScalar(1.6), toneMapped: false, side: THREE.DoubleSide }), NP);
    this.sets.push({ gap: 4, n: NP, place: (k, z, M) => { post.setMatrixAt(k, M.makeTranslation(VERGE + 0.52, 0.4, z)); refl.setMatrixAt(k, k % 3 ? M.makeScale(0, 0, 0) : M.makeTranslation(VERGE + 0.4, 0.62, z)); }, meshes: [post, refl] });
    // trees: dark masses that the headlamps only just pick out
    const NT = 96, tree = inst(new THREE.IcosahedronGeometry(3, 1), new THREE.MeshStandardMaterial({ color: 0x0a110c, roughness: 1, flatShading: true }), NT), S3 = new THREE.Vector3(), Q = new THREE.Quaternion(), P3 = new THREE.Vector3();
    this.sets.push({ gap: SPAN / NT, n: NT, place: (k, z, M) => { const far = rnd(k) > 0.62, s = 0.7 + rnd(k + 7) * 1.1; P3.set(far ? OPP_X - ROAD_W / 2 - 6 - rnd(k + 3) * 26 : VERGE + 4 + rnd(k + 3) * 30, 2.6 * s + 1.2, z + rnd(k + 11) * 5); M.compose(P3, Q, S3.set(s, s * (0.8 + rnd(k + 5) * 0.7), s)); tree.setMatrixAt(k, M); }, meshes: [tree] });
    // lit buildings well back from the road
    const NB = 18, bmat = new THREE.MeshStandardMaterial({ color: 0x08090b, roughness: 0.9, emissive: 0xffffff, emissiveMap: windowTexture(), emissiveIntensity: 0.55 });
    const bld = inst(new THREE.BoxGeometry(1, 1, 1), bmat, NB);
    this.sets.push({ gap: 720 / NB, n: NB, span: 720, place: (k, z, M) => { const left = k % 2, w = 14 + rnd(k) * 22, hgt = 10 + rnd(k + 2) * 34; P3.set(left ? 48 + rnd(k + 4) * 70 : OPP_X - 40 - rnd(k + 4) * 70, hgt / 2, z); M.compose(P3, Q, S3.set(w, hgt, 12 + rnd(k + 6) * 14)); bld.setMatrixAt(k, M); }, meshes: [bld] });
    // overhead direction signs
    const gm = new THREE.MeshStandardMaterial({ color: 0x2c2d30, roughness: 0.6, metalness: 0.6 }), sm = new THREE.MeshStandardMaterial({ map: signTexture(), roughness: 0.7, emissive: 0xffffff, emissiveMap: signTexture(), emissiveIntensity: 0.16 });
    this.signs = [0, 1, 2].map(() => { const g = new THREE.Group(); const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 8, 0.28), gm); p1.position.set(VERGE + 0.9, 4, 0); const p2 = p1.clone(); p2.position.x = MEDIAN_X; const b = new THREE.Mesh(new THREE.BoxGeometry(ROAD_W + 2.2, 0.36, 0.3), gm); b.position.set(-0.1, 7.8, 0); const s = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 2.56), sm); s.position.set(1.9, 6.9, -0.2); s.rotation.y = Math.PI; g.add(p1, p2, b, s); this.scene.add(g); return g; });
  }

  /* a signalled junction that can be placed ahead on the road */
  _junction() {
    const g = (this.junction = new THREE.Group()); g.visible = false; this.scene.add(g);
    const metal = new THREE.MeshStandardMaterial({ color: 0x2a2b2e, roughness: 0.55, metalness: 0.6 });
    const add = (m, x, y, z) => { m.position.set(x, y, z); g.add(m); return m; };
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 7.2, 10), metal), VERGE + 1.0, 3.6, 0);
    add(new THREE.Mesh(new THREE.BoxGeometry(ROAD_W / 2 + 2.4, 0.16, 0.16), metal), ROAD_W / 4 - 0.2, 6.9, 0);
    const lampMat = (hex, k) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), toneMapped: false });
    const headAt = (x, y) => { const b = add(new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.2, 0.3), new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: 0.6 })), x, y, 0); [[0.38, 0x3a0a08, 1], [0, 0x33230a, 1], [-0.38, 0x38ff9a, 4.2]].forEach(([dy, hex, k]) => { const l = new THREE.Mesh(new THREE.CircleGeometry(0.135, 20), lampMat(hex, k)); l.position.set(0, dy, -0.16); l.rotation.y = Math.PI; b.add(l); }); return b; };
    this.signalHead = headAt(0, 6.15); headAt(VERGE + 1.0, 3.3);
    // countdown display beside the head
    this._count = { n: -1, cv: document.createElement('canvas') }; this._count.cv.width = this._count.cv.height = 64;
    this._count.tex = new THREE.CanvasTexture(this._count.cv); this._count.tex.colorSpace = THREE.SRGBColorSpace;
    const cd = add(new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), new THREE.MeshBasicMaterial({ map: this._count.tex, toneMapped: false, color: new THREE.Color(1.8, 1.8, 1.8) })), -0.78, 6.3, -0.02); cd.rotation.y = Math.PI;
    add(new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.72, 0.2), new THREE.MeshStandardMaterial({ color: 0x0a0a0b })), -0.78, 6.3, 0.1);
    const zebra = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W - 1.2, 7), new THREE.MeshBasicMaterial({ map: zebraTexture(), transparent: true, depthWrite: false, color: 0x9a9a96 })); zebra.rotation.x = -Math.PI / 2; add(zebra, 0, 0.014, -4.6);
    const cross = new THREE.Mesh(new THREE.PlaneGeometry(90, 11), new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.6 })); cross.rotation.x = -Math.PI / 2; add(cross, 0, 0.006, 6.5);
    const gl = new THREE.PointLight(0x4dffa6, 60, 38, 1.6); add(gl, 0, 5.6, -1.5);
    // green on the wet road beneath it
    const streak = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 26), new THREE.MeshBasicMaterial({ map: poolTexture(), color: 0x35ff98, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending })); streak.rotation.x = -Math.PI / 2; add(streak, 0, 0.02, -10);
    this.junctionZ = null;
  }
  setJunction(z) { this.junctionZ = z; this.junction.visible = z !== null; }

  /** spray of fragments at a world-space contact point */
  burst(x, z, dirX) {
    const d = this.debris, p = d.geometry.attributes.position.array, v = d.userData.v;
    for (let i = 0; i < p.length / 3; i++) { p[i * 3] = x; p[i * 3 + 1] = 0.6 + Math.random() * 0.4; p[i * 3 + 2] = z + (Math.random() - 0.5) * 0.8; v[i * 3] = dirX * (0.5 + Math.random() * 3.5) + (Math.random() - 0.5) * 2; v[i * 3 + 1] = 1 + Math.random() * 3.2; v[i * 3 + 2] = (Math.random() - 0.5) * 5 + this.ego.v * 0.92; }
    d.userData.life = 1.4; d.material.opacity = 1;
  }
  knock(x, y, roll) { this.cam.vx += x; this.cam.vy += y; this.cam.vr += roll; }

  /** advance everything that drives itself */
  step(dt) {
    this.t += dt; const t = this.t, ez = this.ego.z;
    this.ambient.forEach((v) => { if (v.z - ez < -30 || v.z - ez > 520) { v.z = ez + 380 + rnd(v.home.z + t) * 120; v.x = v.home.x; } v.step(dt, t); });
    this.oncoming.forEach((v) => { if (v.z - ez < -BACK) v.z = ez + 470 + rnd(v.x + t) * 90; v.step(dt, t); });
    // camera shake springs
    const c = this.cam; [['x', 'vx'], ['y', 'vy'], ['roll', 'vr']].forEach(([p, vv]) => { c[vv] += (-c[p] * 190 - c[vv] * 13) * dt; c[p] += c[vv] * dt; });
    // debris falls, bounces once, fades
    const d = this.debris; if (d.userData.life > 0) {
      const p = d.geometry.attributes.position.array, v = d.userData.v; d.userData.life -= dt;
      for (let i = 0; i < p.length / 3; i++) { v[i * 3 + 1] -= 9.8 * dt; p[i * 3] += v[i * 3] * dt; p[i * 3 + 1] += v[i * 3 + 1] * dt; p[i * 3 + 2] += v[i * 3 + 2] * dt; if (p[i * 3 + 1] < 0.03) { p[i * 3 + 1] = 0.03; v[i * 3 + 1] *= -0.3; v[i * 3] *= 0.6; v[i * 3 + 2] *= 0.6; } }
      d.geometry.attributes.position.needsUpdate = true; d.material.opacity = clamp(d.userData.life * 1.6);
    }
  }

  /** put every object where it belongs relative to the ego car */
  sync() {
    const ez = this.ego.z, M = _M;
    [this.ego, ...this.staged, ...this.ambient, ...this.oncoming].forEach((v) => v.sync(ez));
    this.roadTex.offset.y = -((ez / TILE) % 1);
    this.sets.forEach((s) => { const span = s.span || SPAN; for (let k = 0; k < s.n; k++) s.place(k, wrap(k * s.gap - ez, span), M); s.meshes.forEach((m) => { m.instanceMatrix.needsUpdate = true; }); });
    this.signs.forEach((g, i) => { g.position.z = wrap(i * 204 + 120 - ez); });
    const ph = (((ez + BACK) % LAMP_GAP) + LAMP_GAP) % LAMP_GAP;            // keep the real lights on the nearest three columns
    this.lampLights.forEach((l, i) => l.position.set(MEDIAN_X + 2.6, 9.4, i * LAMP_GAP - ph));
    this.beams.position.set(this.ego.x, 0.72, 2.75); this.beams.target.position.set(this.ego.x + Math.sin(this.ego.psi) * 40, -0.6, 42);
    this.debris.position.z = -ez;
    if (this.junctionZ !== null) {
      this.junction.position.z = this.junctionZ - ez;
      const n = Math.max(0, Math.ceil((this.junctionZ - ez) / CRUISE) + 3);
      if (n !== this._count.n) { this._count.n = n; const x = this._count.cv.getContext('2d'); x.fillStyle = '#020403'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#42ff9c'; x.font = '700 46px "Euclid", Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(n).padStart(2, '0'), 32, 35); this._count.tex.needsUpdate = true; }
    }
  }

  /** dash-cam view from behind the ego car's windscreen */
  pov({ yaw = 0, fov = 52, pitch = 0.05 } = {}) {
    const e = this.ego, c = this.camera, k = this.cam;
    this.hood.visible = true; e.car.group.visible = false; this.drone.intensity = 0;
    c.fov = fov; c.updateProjectionMatrix();
    c.position.set(e.x + k.x, 1.4 + k.y + Math.abs(e.pitch) * 0.5, 0.62);
    c.rotation.order = 'YXZ'; c.rotation.set(-pitch + e.pitch * 0.9, Math.PI + e.psi + yaw, -e.roll * 0.8 + k.roll);
    this.hood.position.set(e.x, 0.88 - e.pitch * 1.2, 1.85); this.hood.rotation.set(-e.pitch, e.psi, e.roll);
  }
  /** drone view: azimuth / elevation / distance around a point near the ego car */
  aerial({ az = 0, el = 1, d = 30, tx = 0, ty = 0, tz = 0, fov = 30, light = 1.0 } = {}) {
    const e = this.ego, c = this.camera, ce = Math.cos(el);
    this.hood.visible = false; e.car.group.visible = true; this.drone.intensity = light;
    c.fov = fov; c.updateProjectionMatrix(); c.rotation.order = 'XYZ';
    c.position.set(e.x + tx + Math.sin(az) * ce * d, ty + Math.sin(el) * d, tz - Math.cos(az) * ce * d);
    c.lookAt(e.x + tx, ty, tz);
  }

  project(x, y, z, out = { x: 0, y: 0, behind: false }) {
    _v.set(x, y, z - this.ego.z).project(this.camera);
    // undo nothing for the lens: distortion is small enough that pins stay on their targets
    out.x = (_v.x * 0.5 + 0.5) * this.w; out.y = (-_v.y * 0.5 + 0.5) * this.h; out.behind = _v.z > 1 || _v.z < -1;
    return out;
  }
  /** screen rectangle of a box in world space */
  rect(cx, cy, cz, w, h, l, out = {}) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, ok = true;
    for (let i = 0; i < 8; i++) { const p = this.project(cx + (i & 1 ? w : -w) / 2, cy + (i & 2 ? h : 0), cz + (i & 4 ? l : -l) / 2, _p); if (p.behind) ok = false; x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    out.x = x0; out.y = y0; out.w = x1 - x0; out.h = y1 - y0; out.ok = ok; return out;
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight; if (!w || !h) return;
    this.w = w; this.h = h;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5, this.maxW / w);
    this.renderer.setPixelRatio(dpr); this.renderer.setSize(w, h, false); this.composer.setPixelRatio(dpr); this.composer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.lens.uniforms.uAspect.value = w / h;
    this.portrait = w / h < 0.8;
  }
  render() { this.lens.uniforms.uTime.value = this.t; this.composer.render(); }
}
const _M = new THREE.Matrix4(), _v = new THREE.Vector3(), _p = { x: 0, y: 0, behind: false };
