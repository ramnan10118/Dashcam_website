import * as THREE from 'three';
import { Stage, damp, clamp, lerp, map, reduced, haze } from './scene.js';
import { loadModel, Product, MM, A } from './product.js';
import { macroState, heroState, ease, bezier } from './main.js';

const settle = bezier(0.16, 1, 0.3, 1);          // long, soft landing
const inOut = ease.inOutCubic;
const TAU = Math.PI * 2;

/** a value that tweens to a target with its own duration, delay and curve */
class Tween {
  constructor(v = 0) { this.v = v; this.from = v; this.to = v; this.k = 1; this.dur = 1; this.delay = 0; this.curve = inOut; }
  go(to, { dur = 0.9, delay = 0, curve = inOut } = {}) { if (reduced) { this.v = this.to = to; this.k = 1; return this; } this.from = this.v; this.to = to; this.k = 0; this.dur = dur; this.delay = delay; this.curve = curve; return this; }
  step(dt) { if (this.k >= 1) return this.v; if (this.delay > 0) { this.delay -= dt; return this.v; } this.k = Math.min(1, this.k + dt / this.dur); this.v = lerp(this.from, this.to, this.curve(this.k)); return this.v; }
}

const geo = await loadModel();
document.documentElement.classList.add('model-ready');

/* ═══════════ FIRST FOLD — rises out of the dark, lens-up into the light, then turns to you ═══════════ */
{
  const stage = new Stage(document.getElementById('hero-canvas-v2'), { fov: 26, distance: 6.4, spot: true, envIntensity: 1.15, portraitFit: 0.9 });
  const product = new Product(geo, { stand: false });
  const pivot = new THREE.Group(); pivot.add(product.root); stage.scene.add(pivot);
  const dust = haze(reduced ? 0 : 280); stage.scene.add(dust);
  const cur = { y: -3, z: -0.6, rx: -1.25, ry: 0.5 };
  let first = true;

  stage.onTick = (t, dt) => {
    const p = heroState.p;
    const hh = stage.halfH(stage.fitDistance);
    const portrait = stage.camera.aspect < 0.8;
    const load = reduced ? 1 : settle(clamp((performance.now() - heroState.loadedAt) / 2800));

    const mPos = inOut(map(p, 0.02, 0.8));
    const mRot = inOut(map(p, 0.1, 0.9));
    const startY = -hh - (portrait ? 0.3 : 0.42) - (1 - load) * 0.8;
    const endY = hh * (portrait ? 0.24 : 0.14);

    const target = { y: lerp(startY, endY, mPos), z: lerp(-0.6, 0, mPos), rx: lerp(-1.25, 0.1, mRot), ry: lerp(0.5, -0.52, mRot) };
    if (first) { Object.assign(cur, target); first = false; }
    for (const k in cur) cur[k] = damp(cur[k], target[k], 9, dt);

    const idle = reduced ? 0 : 1;
    pivot.position.set(0, cur.y + Math.sin(t * 0.8) * 0.016 * idle * mPos, cur.z);
    pivot.rotation.set(cur.rx + Math.sin(t * 0.55) * 0.01 * idle, cur.ry + Math.sin(t * 0.4) * 0.028 * idle * mPos, 0);
    stage.camera.position.set(0, 0, stage.fitDistance);

    // brightest while the lens faces the beam; eases off as the camera turns to you
    stage.lights.spot.intensity = lerp(150, 110, mRot) * (0.4 + 0.6 * load);
    stage.lights.key.intensity = lerp(0.8, 2.4, mRot);
    stage.lights.fill.intensity = lerp(0.2, 1.0, mRot);
    stage.scene.environmentRotation.y = lerp(0.5, 0, mRot);
    dust.userData.update?.(t);
    dust.material.opacity = 0.75 * load * (1 - 0.45 * mPos);
    product.update(t);
  };
}

/* ═══════════ CAMERA — macro dolly into the lens ═══════════ */
{
  const stage = new Stage(document.getElementById('macro-canvas'), { fov: 24, distance: 6.2, envIntensity: 1.3, portraitFit: 0.95 });
  const product = new Product(geo, { stand: false });
  const pivot = new THREE.Group(); pivot.add(product.root); stage.scene.add(pivot);
  const cam = { z: 6, rx: 0.12, ry: -0.62 };
  let first = true;

  stage.onTick = (t, dt) => {
    const p = macroState.p;
    const tan = Math.tan((stage.camera.fov * Math.PI) / 360);
    const fill = clamp(stage.camera.aspect, 0.72, 1);              // on phones the barrel overflows the sides rather than shrinking
    const closeD = (A.barrelR * MM) / (0.9 * tan * fill);          // the whole lens fills the frame
    const front = A.lensTip * MM;

    const mRot = inOut(map(p, 0.0, 0.5));
    const mDolly = inOut(map(p, 0.06, 0.62));
    const push = ease.inOutSine(map(p, 0.62, 1));                  // keeps moving while the title holds

    const target = { z: lerp(stage.fitDistance, front + closeD * (1 - 0.12 * push), mDolly), rx: lerp(0.12, 0, mRot), ry: lerp(-0.62, 0, mRot) };
    if (first) { Object.assign(cam, target); first = false; }
    for (const k in cam) cam[k] = damp(cam[k], target[k], 10, dt);

    pivot.rotation.set(cam.rx, cam.ry, 0);
    stage.camera.position.set(0, 0, cam.z);

    // turn the studio as you scroll so reflections glide across the glass
    stage.scene.environmentRotation.y = lerp(-0.9, 0.9, p);
    stage.scene.environmentRotation.x = lerp(0.25, -0.2, p);
    const a = lerp(-1.1, 1.1, p);
    stage.lights.key.position.set(Math.sin(a) * 5, 3.5, Math.cos(a) * 4);
    stage.lights.key.intensity = 2.4;
    product.update(t);
  };
}

/* ═══════════ CLOSER LOOK — side-by-side viewer ═══════════ */
{
  const root = document.querySelector('[data-viewer]');
  const canvas = document.getElementById('closer-canvas');
  const stage = new Stage(canvas, { fov: 24, distance: 7.0, envIntensity: 1.3, portraitFit: 0.72 });
  const product = new Product(geo, { stand: true });
  const pivot = new THREE.Group(); pivot.add(product.root); stage.scene.add(pivot);

  /* poses: rotation (rad), distance factor, product offset (scene units) */
  const POSE = {
    overview: { rx: 0.12, ry: -0.5, d: 1.0, x: 0, y: -0.36 },
    layers:   { rx: 0.1, ry: -1.02, d: 1.1, x: 0.86, y: 0.02 },
    fov:      { rx: 0.7, ry: -0.3, d: 1.32, x: 0, y: 0.5 },
    flip:     { rx: 0.2, ry: -0.44, d: 1.02, x: 0, y: -0.36 },
    storage:  { rx: 0.1, ry: -1.0, d: 0.98, x: -0.42, y: -0.3 },
    controls: { rx: 0.1, ry: Math.PI + 0.6, d: 0.96, x: 0.05, y: -0.3 },
  };
  const pose = { rx: 0.4, ry: -2.2, d: 1.25, x: 0, y: -0.36 };     // starts turned away, settles on reveal
  const target = { ...POSE.overview };
  const tw = { stand: new Tween(1), explode: new Tween(0), fan: new Tween(0), fanO: new Tween(0), card: new Tween(0), swivel: new Tween(0), cam: new Tween(1), mic: new Tween(1) };

  /* labels pinned to parts of the model */
  const layer = root.querySelector('.viewer-labels');
  const labels = {};
  const label = (key, anchor, text, dir = 'up', len = 64) => {
    const el = document.createElement('div');
    el.className = `l3d ${dir}`; el.style.setProperty('--len', `${len}px`);
    el.innerHTML = `<i class="dot"></i><i class="line"></i><span>${text}</span>`;
    layer.append(el); labels[key] = { el, anchor, on: false };
  };
  label('glass', 'glass', 'Wide‑angle glass', 'up', 76);
  label('filter', 'filter', 'Night vision', 'down', 70);
  label('sensor', 'sensor', '1440p sensor', 'up', 96);
  label('fov', 'fan', '<b data-fov>156</b>° field of view', 'up', 54);
  label('card', 'card', 'Up to 512GB', 'up', 70);
  label('cam', 'ledCamera', 'Camera <em data-led="camera">on</em>', 'down', 58);
  label('mic', 'ledMic', 'Microphone <em data-led="mic">on</em>', 'up', 104);
  const show = (...keys) => { for (const k in labels) { const on = keys.includes(k); labels[k].on = on; labels[k].el.classList.toggle('on', on); } };
  const fovNum = layer.querySelector('[data-fov]');
  const chip = root.querySelector('.viewer-chip');

  let state = 'overview', timers = [], flipT0 = 0, ledT0 = 0;
  const later = (fn, ms) => timers.push(setTimeout(fn, reduced ? 0 : ms));
  const NARROW = { layers: { d: 1.82, x: 1.55 }, fov: { d: 1.45, y: 0.4 }, storage: { d: 1.12, x: -0.7 }, controls: { d: 1.05 } };
  let wide = false;
  const setPose = (name) => {
    const p = { ...POSE[name], ...(wide ? null : NARROW[name]) };
    Object.assign(target, p);
    target.ry = p.ry + Math.round((pose.ry - p.ry) / TAU) * TAU;   // shortest way round
  };

  function go(feature, sub) {
    timers.forEach(clearTimeout); timers = [];
    const prev = state;
    state = feature === 'lens' ? (sub === 'fov' ? 'fov' : 'layers') : (feature || 'overview');
    setPose(state);
    root.dataset.state = state;
    show();
    chip.classList.remove('on');

    // everything that does not belong to this state returns home
    tw.stand.go(state === 'layers' || state === 'fov' ? 0 : 1, { dur: 0.7 });
    if (state !== 'layers') tw.explode.go(0, { dur: 0.55 });
    if (state !== 'fov') { tw.fanO.go(0, { dur: 0.4 }); }
    if (state !== 'storage') tw.card.go(0, { dur: 0.6 });
    if (state !== 'flip') tw.swivel.go(Math.round(tw.swivel.v / TAU) * TAU, { dur: 0.8 });
    if (state !== 'controls') { tw.cam.go(1, { dur: 0.3 }); tw.mic.go(1, { dur: 0.3 }); }

    if (state === 'layers') {
      tw.explode.go(1, { dur: 1.15, delay: prev === 'fov' ? 0.45 : 0.35, curve: settle });
      later(() => show('glass', 'filter', 'sensor'), 950);
    } else if (state === 'fov') {
      tw.fan.v = 0; tw.fanO.go(1, { dur: 0.4, delay: 0.5 }); tw.fan.go(1, { dur: 1.5, delay: 0.55, curve: inOut });
      later(() => show('fov'), 900);
    } else if (state === 'flip') {
      flipT0 = performance.now();
      later(() => chip.classList.add('on'), 600);
    } else if (state === 'storage') {
      tw.card.go(1, { dur: 1.7, delay: 0.75, curve: (k) => k });
      later(() => show('card'), 2150);
    } else if (state === 'controls') {
      ledT0 = performance.now();
      later(() => show('cam', 'mic'), 900);
    }
  }
  document.addEventListener('drivecam:viewer', (e) => go(e.detail.feature, e.detail.sub));

  /* drag to rotate (with a little inertia on release) */
  let drag = null, vel = 0;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; vel = 0; canvas.setPointerCapture(e.pointerId); root.classList.add('dragged'); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.x) * 0.008; target.ry += dx; vel = dx;
    target.rx = clamp(target.rx + (e.clientY - drag.y) * 0.004, -0.5, 0.9);
    drag = { x: e.clientX, y: e.clientY };
  });
  const end = () => { if (drag) target.ry += vel * 8; drag = null; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);

  const layout = (w) => { wide = w > 860; setPose(state); };
  stage.onResize = layout; layout(stage.w, stage.h);

  let seen = false;
  new IntersectionObserver(([e], io) => { if (e.isIntersecting) { seen = true; io.disconnect(); } }, { threshold: 0.35 }).observe(canvas);

  const v = new THREE.Vector3(), scr = { x: 0, y: 0, behind: false };
  stage.onTick = (t, dt) => {
    const dragging = !!drag;
    const tg = seen ? target : pose;
    pose.rx = damp(pose.rx, tg.rx, dragging ? 14 : 4.2, dt);
    pose.ry = damp(pose.ry, tg.ry, dragging ? 14 : 3.4, dt);
    pose.d = damp(pose.d, tg.d, 3.6, dt);
    pose.x = damp(pose.x, tg.x, 3.6, dt);
    pose.y = damp(pose.y, tg.y, 3.6, dt);

    // product state
    product.setStand(tw.stand.step(dt));
    product.setExplode(tw.explode.step(dt));
    product.setFan(tw.fan.step(dt), tw.fanO.step(dt));
    product.setCard(tw.card.step(dt));

    if (state === 'flip' && !reduced) {
      // road → cabin → road, with a pause on each
      const T = 6.4, k = (((performance.now() - flipT0) / 1000 - 0.9) % T + T) % T;
      const a = k < 1.7 ? inOut(k / 1.7) * Math.PI : k < 3.2 ? Math.PI : k < 4.9 ? Math.PI + inOut((k - 3.2) / 1.7) * Math.PI : TAU;
      const base = Math.floor(tw.swivel.to / TAU) * TAU;
      tw.swivel.v = tw.swivel.to = base + ((performance.now() - flipT0) / 1000 < 0.9 ? 0 : a);
      chip.dataset.side = a > Math.PI * 0.5 && a < Math.PI * 1.5 ? 'cabin' : 'road';
    } else tw.swivel.step(dt);
    product.setSwivel(tw.swivel.v);

    if (state === 'controls' && !reduced) {
      // camera off → on, then microphone off → on
      const k = ((performance.now() - ledT0) / 1000 - 1.6) % 6.4;
      const camOn = !(k > 0 && k < 1.7), micOn = !(k > 3.2 && k < 4.9);
      if ((tw.cam.to > 0.5) !== camOn) { tw.cam.go(camOn ? 1 : 0, { dur: 0.35 }); layer.querySelector('[data-led="camera"]').textContent = camOn ? 'on' : 'off'; labels.cam.el.classList.toggle('off', !camOn); }
      if ((tw.mic.to > 0.5) !== micOn) { tw.mic.go(micOn ? 1 : 0, { dur: 0.35 }); layer.querySelector('[data-led="mic"]').textContent = micOn ? 'on' : 'off'; labels.mic.el.classList.toggle('off', !micOn); }
    }
    product.setLed('camera', tw.cam.step(dt)); product.setLed('mic', tw.mic.step(dt));

    const idle = reduced || dragging ? 0 : 1;
    pivot.rotation.set(pose.rx, pose.ry + Math.sin(t * 0.5) * 0.02 * idle, 0);
    pivot.position.set(wide ? pose.x : pose.x * 0.35, pose.y + Math.sin(t * 0.8) * 0.012 * idle, 0);
    stage.camera.position.z = stage.fitDistance * pose.d;
    product.update(t);

    // labels follow their anchors
    pivot.updateMatrixWorld(true);
    for (const k in labels) {
      const l = labels[k]; if (!l.on && !l.el.classList.contains('on')) continue;
      stage.project(product.anchor(l.anchor, v), scr);
      l.el.style.transform = `translate3d(${scr.x.toFixed(1)}px, ${scr.y.toFixed(1)}px, 0)`;
    }
    if (state === 'fov') fovNum.textContent = Math.round(tw.fan.v * 156);
  };
}

/* ═══════════ HIGHLIGHT STILLS — rendered once from the same model, then the context is released ═══════════ */
{
  const flip = document.querySelector('img[data-still="flip"]'), card = document.querySelector('img[data-still="card"]');
  if (flip || card) {
    const c = document.createElement('canvas');
    c.style.cssText = 'position:fixed;left:-4000px;top:0;width:1280px;height:840px;max-width:none;pointer-events:none';   // max-width:none: the page's canvas reset would squeeze it to the window width and crop the still
    document.body.append(c);
    const st = new Stage(c, { fov: 24, distance: 8.1, envIntensity: 1.3 });
    const pr = new Product(geo, { stand: true }); const pv = new THREE.Group(); pv.add(pr.root); st.scene.add(pv);
    const shoot = (img, setup) => { if (!img) return; setup(); pv.updateMatrixWorld(true); img.src = st.snapshot('image/webp', 0.92); };
    shoot(flip, () => { pr.setSwivel(-0.9); pv.rotation.set(0.16, -0.42, 0); pv.position.set(0, -0.82, 0); });
    shoot(card, () => { pr.setSwivel(0); pr.setCard(1); pv.rotation.set(0.1, -1.0, 0); pv.position.set(-0.3, -0.42, 0); st.camera.position.z = 6.2; });
    st.renderer.setAnimationLoop(null); st.renderer.dispose(); st.renderer.forceContextLoss(); c.remove();
  }
}


