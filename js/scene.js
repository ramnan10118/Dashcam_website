import * as THREE from 'three';

/* ──────────────────────────────────────────────────────────────────────────
 *  Stage — one canvas, one renderer, a dark product studio.
 *  The studio is a set of softboxes on black (STUDIO below): their reflections
 *  give black plastic and glass clean, soft-edged highlights.
 * ────────────────────────────────────────────────────────────────────────── */

export const damp = (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt));
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const map = (x, a, b) => clamp((x - a) / (b - a));
export const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* The studio the product is photographed in: softboxes on black, each facing the product.
   [width, height, [x, y, z], brightness, softness of its edge (0 hard … 1 fades from the centre), tint]
   The viewer stands at +Z. Reflections of these panels are what you see on the camera's
   surfaces and along its edges; its soft overall shading is baked into the model.
   The camera usually leans a little towards the viewer, so its upright faces mirror what is
   level with or just below them: that is why the side panels hang low.
   To see the whole studio at once: tools/cam-lab.html?ball=1 */
/** a point on the sphere round the product: degrees round from the viewer (+ to their right) and degrees up */
const at = (round, up, r = 10.5) => { const p = (round * Math.PI) / 180, t = (up * Math.PI) / 180; return [r * Math.cos(t) * Math.sin(p), r * Math.sin(t), r * Math.cos(t) * Math.cos(p)]; };
export const STUDIO = [
  [17, 13, [0, 8.5, 0.5], 7.6, 0.95],                // overhead: a wide ceiling of light, brightest in the middle
  [11, 10, at(-76, 3), 7.2, 0.9],                    // key, front left: its soft shoulder is the gradient across the face
  [9, 10, at(134, -4), 3.8, 0.85],                   // right and behind: the far flank
  [7, 9, at(60, -8), 2.5, 0.8],                      // front right: fills that side when the camera turns
  [4, 10, at(-130, 0), 5.5, 0.6, 0xdfe8ff],          // cool rim, left and behind: separates the silhouette from the dark
  [10, 4, at(180, 14), 1.4, 0.8],                    // low and behind: a sheen along top faces
  [0.6, 8, at(17, -10), 8.3, 0.5],                   // thin strip by the viewer: the crisp line down a front corner
  [10, 5, [0, -7.5, 2], 0.44, 0.8, 0xfff1e0],        // a little warm bounce from below
  [16, 11, at(0, -6, 12), 1.4, 0.95],                // broad, dim fill from the viewer's side
];
function softbox([w, h, pos, intensity, soft = 0.5, tint = 0xffffff]) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(tint).multiplyScalar(intensity) }, uSoft: { value: soft }, uAspect: { value: new THREE.Vector2(Math.max(w / h, 1), Math.max(h / w, 1)) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    // full brightness in the middle, falling away towards the edges like a real diffuser
    fragmentShader: 'varying vec2 vUv; uniform vec3 uColor; uniform float uSoft; uniform vec2 uAspect; void main(){ vec2 d = (1.0 - abs(vUv - 0.5) * 2.0) * uAspect; float e = min(d.x, d.y); gl_FragColor = vec4(uColor * smoothstep(0.0, max(uSoft, 0.001), e), 1.0); }',
  }));
  m.position.set(...pos); m.lookAt(0, 0, 0);
  return m;
}
function studioScene(rig = STUDIO) {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(30, 32, 16), new THREE.MeshBasicMaterial({ color: 0x020203, side: THREE.BackSide })));
  for (const box of rig) s.add(softbox(box));
  return s;
}

export class Stage {
  constructor(canvas, { fov = 26, distance = 6, exposure = 1.0, envIntensity = 1, spot = false, portraitFit = 1.0, rig = STUDIO, margin = '160px' } = {}) {
    this.canvas = canvas;
    this.baseDistance = distance;
    this.portraitFit = portraitFit;
    this.visible = false;
    this.onTick = null;
    this.onResize = null;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;      // keeps blacks clean and highlights from going grey
    renderer.toneMappingExposure = exposure;
    renderer.setClearColor(0x000000, 0);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(studioScene(rig), 0.01).texture;
    scene.environmentIntensity = envIntensity;
    pmrem.dispose();
    this.scene = scene;

    // The softboxes do the lighting (as reflections) and the model carries their soft light baked in.
    // These small direct lights only add a glint on glass and metal; they cast no shadows.
    const key = new THREE.DirectionalLight(0xffffff, 0.5); key.position.set(0.5, 6, 3); scene.add(key);
    const rim = new THREE.DirectionalLight(0xd8e4ff, 0.4); rim.position.set(-4, 2, -4); scene.add(rim);
    const rim2 = new THREE.DirectionalLight(0xffffff, 0.25); rim2.position.set(4, 1, -3); scene.add(rim2);
    const bounce = new THREE.DirectionalLight(0xfff0e0, 0.0); bounce.position.set(0, -4, 2); scene.add(bounce);
    const fill = new THREE.DirectionalLight(0xffffff, 0.2); fill.position.set(-3, 2.5, 6); scene.add(fill);
    this.lights = { key, rim, rim2, bounce, fill };
    if (spot) {
      const s = new THREE.SpotLight(0xffffff, 260, 22, 0.3, 0.95, 1.6);
      s.position.set(0, 9, 1.2); s.target.position.set(0, -1, 0);
      scene.add(s, s.target);
      this.lights.spot = s;
    }

    this.camera = new THREE.PerspectiveCamera(fov, 1, 0.02, 200);
    this.camera.position.set(0, 0, distance);

    this.clock = new THREE.Clock();
    new ResizeObserver(() => this._resize()).observe(canvas);
    this._resize();
    new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; }, { rootMargin: margin }).observe(canvas);
    renderer.setAnimationLoop(() => this._frame());
  }

  /** half-height of the view frustum at distance z */
  halfH(z) { return z * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)); }

  /** project a world-space point to CSS pixels inside the canvas box */
  project(v, out = { x: 0, y: 0, behind: false }) {
    _v.copy(v).project(this.camera);
    out.x = (_v.x * 0.5 + 0.5) * this.w; out.y = (-_v.y * 0.5 + 0.5) * this.h; out.behind = _v.z > 1;
    return out;
  }

  _resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.w = w; this.h = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // pull back on narrow (portrait) canvases so the subject keeps its margins
    this.fitDistance = this.baseDistance * Math.max(1, this.portraitFit / this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.onResize?.(w, h);
  }

  _frame() {
    if (!this.visible || this.enabled === false) { this.clock.getDelta(); return; }
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.onTick?.(this.clock.elapsedTime, dt);
    this.renderer.render(this.scene, this.camera);
  }

  /** render one frame right now and return it as an image URL (for stills) */
  snapshot(type = 'image/webp', q = 0.92) {
    this.onTick?.(this.clock.elapsedTime, 0);
    this.renderer.render(this.scene, this.camera);
    return this.canvas.toDataURL(type, q);
  }
}
const _v = new THREE.Vector3();

/* ───────────── small texture helpers ───────────── */
export function canvasTexture(size, draw, { srgb = true } = {}) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
export const dotTexture = () => canvasTexture(64, (x) => {
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
});

/** dust drifting through the light beam (hero) */
export function haze(count = 260) {
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const y = Math.random() * 5 - 2.2;
    const spread = 0.25 + (2.8 - y) * 0.16;
    const r = Math.sqrt(Math.random()) * spread, a = Math.random() * Math.PI * 2;
    pos.set([Math.cos(a) * r, y, Math.sin(a) * r * 0.8 - 0.4], i * 3);
    const b = (1 - r / spread) * (0.35 + Math.random() * 0.65);
    col.set([b, b, b], i * 3);
    seed[i] = Math.random() * 100;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({ size: 0.028, map: dotTexture(), vertexColors: true, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
  const pts = new THREE.Points(geo, mat);
  const base = pos.slice();
  pts.userData.update = (t) => {
    const p = geo.attributes.position.array;
    for (let i = 0; i < count; i++) {
      const s = seed[i];
      p[i * 3] = base[i * 3] + Math.sin(t * 0.13 + s) * 0.06;
      p[i * 3 + 1] = base[i * 3 + 1] + Math.sin(t * 0.09 + s * 1.3) * 0.12 - ((t * 0.02 + s) % 1) * 0.05;
      p[i * 3 + 2] = base[i * 3 + 2] + Math.cos(t * 0.11 + s) * 0.05;
    }
    geo.attributes.position.needsUpdate = true;
  };
  return pts;
}
