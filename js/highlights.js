/* ──────────────────────────────────────────────────────────────────────────
 *  Highlights — one continuous shot through the 3D road, scrubbed by scroll.
 *    video  dash-cam view; a divider you drag compares it with no night vision
 *    fov    the camera lifts out of the car; the field of view opens to 156°
 *    lock   another car swerves into yours (a recorded simulation you scrub);
 *           the clip is locked at the moment of impact, and you pull over
 *    cover  the camera comes down to the side of the car; the ACKO shield
 *           appears above it: it comes with ACKO car insurance
 *  There are no cuts: every beat is the same camera moving on.
 * ────────────────────────────────────────────────────────────────────────── */
import * as THREE from 'three';
import { RoadWorld, Vehicle, collide, LANE, CRUISE } from './world.js';
import { loadCar } from './car.js';
import { clamp, lerp, damp, map, reduced } from './scene.js';

const io3 = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const TAU = Math.PI * 2;

/* the field of view, drawn on the road: one quad, animated by uniforms */
function fovFan(R) {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uHalf: { value: 0 }, uOpacity: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec2 vUv; uniform float uHalf; uniform float uOpacity;
      void main(){
        vec2 p = (vUv - 0.5) * 2.0; float r = length(p); float a = atan(p.x, p.y);
        float aa = fwidth(a) * 1.5 + 0.001, ar = fwidth(r) * 1.5;
        float inside = 1.0 - smoothstep(uHalf - aa, uHalf, abs(a));
        float body = inside * pow(1.0 - clamp(r, 0.0, 1.0), 1.25) * 0.30 * smoothstep(0.02, 0.08, r);
        float edge = (1.0 - smoothstep(0.0, aa * 1.5, abs(abs(a) - uHalf))) * (1.0 - smoothstep(0.4, 0.98, r)) * 0.5 * step(0.05, r);
        float arc = (1.0 - smoothstep(0.0, ar * 1.3, abs(r - 0.46))) * inside * 0.6;
        float v = (body + edge + arc) * (1.0 - smoothstep(0.86, 1.0, r));
        gl_FragColor = vec4(vec3(0.93, 0.96, 1.0), v * uOpacity);
      }`,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2 * R, 2 * R), mat);
  m.rotation.x = -Math.PI / 2; m.rotation.z = Math.PI;       // flat on the road, opening towards +Z
  return m;
}

/* a loop of ACKO-purple light drawn on the road round the car: the cover */
function coverRing() {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uArc: { value: 0 }, uOpacity: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec2 vUv; uniform float uArc, uOpacity;
      void main(){ vec2 p = (vUv - 0.5) * 2.0; vec2 q = abs(p) - vec2(0.42, 0.72); float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.16;
        float a = fract(atan(p.x, -p.y) / 6.2831853 + 0.5), on = 1.0 - smoothstep(uArc - 0.03, uArc, a);
        float line = (1.0 - smoothstep(0.0, 0.01, abs(d))) * 0.8 + 0.2 * exp(-abs(d) * 18.0), fill = (1.0 - smoothstep(-0.3, 0.0, d)) * 0.05 * smoothstep(0.6, 1.0, uArc);
        gl_FragColor = vec4(vec3(0.56, 0.4, 1.0), (line * on + fill) * uOpacity); }`,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(7.4, 7.4), mat); m.rotation.x = -Math.PI / 2; m.renderOrder = 6; return m;
}

export async function initHighlights({ progress, beats }) {
  const section = document.getElementById('highlights'), canvas = section.querySelector('canvas[data-hx]');
  const $ = (s) => section.querySelector(s), $$ = (s) => [...section.querySelectorAll(s)];
  await loadCar();
  const world = new RoadWorld(canvas), ego = world.ego;
  section.classList.add('ready');

  /* the cars around you: [lane, metres ahead]. The one ahead on the right is the one that swerves. */
  const near = [[LANE, 3.6, 0x24262a], [-LANE, 8.2, 0x4b4e54], [LANE, 16, 0x15161a], [0, 25, 0x2f3136]].map(([x, z, paint], i) => { const v = new Vehicle(world, { x, z, paint, lod: i > 1 }); v.home = { x, z }; world.staged.push(v); return v; });
  const merger = near[1], cast = [ego, ...near];
  world.ambient.forEach((v) => { v.z += 60; });

  /* ── the incident is simulated once at load, so scrolling can scrub it in both directions ── */
  const REC = { dt: 1 / 120, frames: [], hit: null, hitAt: 0, T: 8.6 };
  {
    const grab = () => cast.map((v) => [v.x, v.z, v.psi, v.roll, v.pitch, v.steer, v.braking, v.hazard ? 1 : 0, v.wheel]);
    merger.reset({ x: -LANE, z: merger.home.z, v: CRUISE - 2, targetV: CRUISE - 2, targetX: -LANE, grip: 3.4, kp: 1.7, kd: 2.3, steerRate: 3 });
    let phase = 0, tHit = -1;
    for (let k = 0, n = Math.round(REC.T / REC.dt); k <= n; k++) {
      const t = k * REC.dt;
      if (phase === 0 && t > 0.8) { phase = 1; merger.targetX = -0.05; }                                     // a sudden swerve, no signal
      if (phase >= 1) { const h = collide(ego, merger); if (h && phase === 1) { phase = 2; tHit = t; REC.hit = { x: h.x, z: h.z - ego.z, k }; REC.hitAt = t; merger.targetX = -LANE * 0.85; merger.grip = 4; merger.kp = 1.4; merger.kd = 2.2; } }
      if (phase === 2 && t - tHit > 1.4 && merger.targetV > 0) { merger.targetV = 0; merger.maxBrake = 3.6; merger.hazard = true; }           // the other driver takes a moment, then stops further up the road
      if (phase === 2 && t - tHit > 0.45 && !ego.hazard) { ego.targetV = 9; ego.maxBrake = 5.2; ego.targetX = LANE; ego.hazard = true; }      // you slow down and move over to the left…
      if (ego.hazard && ego.targetV > 0 && ((Math.abs(ego.x - LANE) < 0.3 && Math.abs(ego.psi) < 0.02) || t - tHit > 4.4)) { ego.targetV = 0; ego.maxBrake = 4.2; }   // …and stop once the car is straight
      REC.frames.push(grab());
      cast.forEach((v) => v.step(REC.dt, t));
    }
    if (!REC.hit) { REC.hit = { x: 1, z: 3, k: REC.frames.length >> 1 }; REC.hitAt = REC.T / 2; }
  }
  const pose = (f, base) => cast.forEach((v, i) => { const s = f[i]; v.x = s[0]; v.z = base + s[1]; v.psi = s[2]; v.roll = s[3]; v.pitch = s[4]; v.steer = s[5]; v.braking = s[6]; v.hazard = !!s[7]; v.wheel = s[8]; v.car.lights.brake(s[6]); v.car.lights.signal(!!s[7], !!s[7], world.t); });
  const live = (base) => { pose(REC.frames[0], base); cast.forEach((v) => { v.reset({ v: CRUISE, targetV: CRUISE, targetX: v === ego ? 0 : v.home.x }); }); };
  let base = 0, scrubbing = false; live(0);

  /* ── furniture in the scene ── */
  const fanG = new THREE.Group(), fan = fovFan(30); fanG.add(fan); world.scene.add(fanG);
  const ring = coverRing(); world.scene.add(ring);
  // the side-on shot needs light on the flank of the car; the shield lends the roof a little of its purple
  const flank = new THREE.DirectionalLight(0xdde6ff, 0); world.scene.add(flank, flank.target);
  const halo = new THREE.PointLight(0x7a52ff, 0, 10, 2); halo.position.set(0, 3.6, 0.2); world.scene.add(halo);
  const paintDark = new THREE.Color(0x101114), paintLit = new THREE.Color(0x565a63);
  const pulse = [0, 1].map(() => { const m = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 72), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb340).multiplyScalar(2.2), transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide })); m.rotation.x = -Math.PI / 2; m.renderOrder = 7; world.scene.add(m); return m; });

  /* ── overlays ── */
  const arts = Object.fromEntries($$('[data-art]').map((a) => [a.dataset.art, a]));
  const rail = $$('.hx-rail li'), sticky = $('.hx-sticky'), wipeEl = $('.hx-wipe'), grip = $('.hx-grip'), clips = $$('.hx-clips i'), clipsEl = $('.hx-clips'), numFov = $('[data-hx-num="fov"]');
  const lockIdx = Math.min(clips.length - 1, Math.floor((REC.hitAt / REC.T) * clips.length));
  const total = beats.reduce((s, b) => s + b.w, 0);
  const goTo = (id) => { const b = beats.findIndex((x) => x.id === id); let a = 0; for (let j = 0; j < b; j++) a += beats[j].w; window.scrollTo({ top: section.offsetTop + ((a + beats[b].w * 0.62) / total) * (section.offsetHeight - innerHeight), behavior: reduced ? 'auto' : 'smooth' }); };
  rail.forEach((li) => { li.addEventListener('click', () => goTo(li.dataset.beat)); li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goTo(li.dataset.beat); } }); });

  /* ── the night-vision divider: yours to drag. Scrolling never moves it. ── */
  const W = { pos: 0.5, v: 0.5, amt: 0, drag: false, touched: false, since: -1, shownAs: -1 };
  const setFrom = (clientX) => { const r = sticky.getBoundingClientRect(); W.pos = clamp((clientX - r.left) / r.width, 0.06, 0.94); };
  grip.addEventListener('pointerdown', (e) => { W.drag = W.touched = true; section.classList.add('dragging', 'touched'); try { grip.setPointerCapture(e.pointerId); } catch {} setFrom(e.clientX); e.preventDefault(); });
  grip.addEventListener('pointermove', (e) => { if (W.drag) setFrom(e.clientX); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => grip.addEventListener(ev, () => { W.drag = false; section.classList.remove('dragging'); }));
  grip.addEventListener('keydown', (e) => { const d = e.key === 'ArrowLeft' ? -0.05 : e.key === 'ArrowRight' ? 0.05 : 0; if (d) { W.touched = true; section.classList.add('touched'); W.pos = clamp(W.pos + d, 0.06, 0.94); e.preventDefault(); } });

  /* ── cameras ── */
  const cam = world.camera, pA = new THREE.Vector3(), qA = new THREE.Quaternion(), pB = new THREE.Vector3(), qB = new THREE.Quaternion();
  const AIR = () => { const p = world.portrait; return {
    fov: { az: 0, el: p ? 1.14 : 1.04, d: p ? 46 : 41, tz: p ? 9 : 5.6, ty: 0, fov: 30 },          // far enough back that the whole 156° wedge is in the picture
    lock: { az: 0, el: 1.12, d: p ? 38 : 26, tz: 3.6, ty: 0, fov: 30 },
    cover: p ? { az: -0.5, el: 0.24, d: 12, tz: 0.3, ty: 2.74, fov: 52 } : { az: -1.2, el: 0.2, d: 9.3, tz: 0.1, ty: 1.78, fov: 34 },   // low, from the side
  }; };
  const mix = (a, b, k) => { const o = {}; for (const key in a) o[key] = lerp(a[key], b[key], k); return o; };
  const povFov = () => (world.portrait ? 66 : 54);
  /** blend the dash-cam view (k = 0) into a view from outside the car (k = 1) */
  const shot = (air, k, light) => {
    if (k <= 0.001) { world.pov({ fov: povFov() }); return; }
    world.pov({ fov: povFov() }); pA.copy(cam.position); qA.copy(cam.quaternion);
    world.aerial(air); pB.copy(cam.position); qB.copy(cam.quaternion);
    cam.position.lerpVectors(pA, pB, k); cam.quaternion.slerpQuaternions(qA, qB, k); cam.fov = lerp(povFov(), air.fov, k); cam.updateProjectionMatrix();
    world.hood.visible = k < 0.1; ego.car.group.visible = k >= 0.1; world.drone.intensity = light * k;
  };

  let visible = false, last = performance.now(), cur = '', lit = near.map(() => 1), lastFov = -1, lastDown = 0;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; last = performance.now(); }, { rootMargin: '60px' }).observe(section);

  const frame = (now) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!visible || !world.w) return;

    // where are we in the shot
    let u = progress() * total, i = 0; while (i < beats.length - 1 && u > beats[i].w) { u -= beats[i].w; i++; }
    const id = beats[i].id, t = clamp(u / beats[i].w), air = AIR();
    if (id !== cur) {
      cur = id; section.dataset.beat = id;
      rail.forEach((li) => li.classList.toggle('on', li.dataset.beat === id));
    }

    /* ── time: live driving, or the recorded incident under your scroll ── */
    const wantScrub = id === 'lock' || id === 'cover';
    if (wantScrub && !scrubbing) { scrubbing = true; base = ego.z; }
    if (!wantScrub && scrubbing) { scrubbing = false; live(base); }
    let tau = 0;
    if (scrubbing) { tau = id === 'cover' ? REC.T : map(t, 0.14, 0.94) * REC.T; pose(REC.frames[Math.min(REC.frames.length - 1, Math.round(tau / REC.dt))], base); }
    else if (!reduced) cast.forEach((v) => v.step(dt, world.t));
    if (id === 'cover' && t > 0.15) cast.forEach((v) => v.car.lights.signal(false, false, 0));
    if (id === 'cover') ego.car.lights.brake(lerp(1, 0.15, io3(map(t, 0.1, 0.5))));                    // foot off the brake: the car is parked
    world.step(dt); world.sync();

    /* ── camera, field of view, light ── */
    const wide = world.w > 860;
    let fanHalf = 0, fanO = 0, k = 1, a = air.fov, light = 1, shift = 0, down = 0;
    if (id === 'video') k = 0;
    else if (id === 'fov') { k = io3(map(t, 0, 0.5)); const o = io3(map(t, 0.2, 0.8)); fanHalf = 78 * o; fanO = clamp(o * 6); light = 0.4; shift = -0.06 * k; }   // a dark road: the field of view is the light
    else if (id === 'lock') { const m = io3(map(t, 0, 0.16)); a = mix(air.fov, air.lock, m); fanHalf = 78; fanO = 1 - m; light = lerp(0.4, 1, m); shift = lerp(-0.06, -0.1, m); }
    else { down = io3(map(t, 0, 0.6)); a = mix(air.lock, air.cover, down); a.az += reduced ? 0 : Math.sin(world.t * 0.22) * 0.05 * down; light = lerp(1, 1.5, down); shift = -0.1 * (1 - down); }
    shot(a, k, light);
    // the overhead signs stay out of the way while the camera climbs through their height
    { const clearing = (id === 'video' && t > 0.7) || (id === 'fov' && k < 0.9);
      world.signs.forEach((g) => { const z = g.position.z; if (z > 110 || z < -30) g.userData.skip = false; else if ((clearing && z > 70) || (k > 0.02 && k < 0.9)) g.userData.skip = true; g.visible = !g.userData.skip; }); }
    if (wide && shift) cam.setViewOffset(world.w, world.h, world.w * shift, 0, world.w, world.h); else cam.clearViewOffset();
    cam.updateProjectionMatrix();
    world.lens.uniforms.uDistort.value = lerp(0.1, 0, k); world.lens.uniforms.uVignette.value = lerp(0.5, 0.25, k);

    /* ── night vision: the comparison fades in where you left the divider ── */
    const comparing = id === 'video' && t > 0.06 && t < 0.88;
    if (comparing && W.since < 0) W.since = now; if (!comparing) W.since = -1;
    const held = (now - W.since) / 1000, nudge = comparing && !W.touched && held > 0.9 && held < 2.5 ? 0.06 * Math.sin(((held - 0.9) / 1.6) * TAU) : 0;    // a small nudge: it moves
    W.v = W.drag ? W.pos : damp(W.v, W.pos + nudge, 14, dt);
    W.amt = reduced ? (comparing ? 1 : 0) : damp(W.amt, comparing ? 1 : 0, 7, dt);
    world.lens.uniforms.uWipe.value = W.amt > 0.01 ? W.v : -1; world.lens.uniforms.uWipeAmt.value = W.amt;

    fanG.position.set(ego.x, 0.016, 0.62); fanG.rotation.y = ego.psi;
    fan.visible = fanO > 0.002; fan.material.uniforms.uHalf.value = (fanHalf * Math.PI) / 180; fan.material.uniforms.uOpacity.value = fanO;
    // cars the field of view reaches come out of the dark
    near.forEach((v, n) => { const dx = v.x - ego.x, dz = v.z - ego.z - 0.62, ang = Math.abs(Math.atan2(dx, dz)), inFan = k < 0.5 || ang < (fanHalf * Math.PI) / 180 - 0.03 || id === 'lock' || id === 'cover'; lit[n] = damp(lit[n], inFan ? 1 : 0, 5, dt); v.car.setLit(lerp(0.12, 0.85, lit[n])); });

    // impact: two amber rings spread from the point of contact
    const since = scrubbing ? tau - REC.hitAt : -1;
    pulse.forEach((m, n) => { const s = since - n * 0.22; m.visible = s > 0 && s < 1.6 && id === 'lock'; if (m.visible) { m.position.set(REC.hit.x, 0.05, base + REC.frames[REC.hit.k][0][1] + REC.hit.z - ego.z); m.scale.setScalar(0.6 + s * 7); m.material.opacity = Math.pow(1 - s / 1.6, 1.6) * 0.9; } });
    // cover: the car comes out of the dark as the camera comes down; the loop closes round it
    const cov = id === 'cover' ? io3(map(t, 0.42, 0.9)) : 0;
    if (down !== lastDown) { lastDown = down; ego.car.paint?.color.copy(paintDark).lerp(paintLit, down); ego.car.setLit(lerp(1.2, 2.2, down)); }
    flank.intensity = 3.6 * down; flank.position.set(ego.x - 6, 3.4, -2.5); flank.target.position.set(ego.x, 1, 0); halo.intensity = 22 * cov; halo.position.x = ego.x;
    ring.visible = cov > 0.001; ring.position.set(ego.x, 0.03, 0); ring.rotation.z = -ego.psi; ring.material.uniforms.uArc.value = cov * 1.04; ring.material.uniforms.uOpacity.value = clamp(cov * 5);

    world.render();

    /* ── overlays follow ── */
    for (const key in arts) arts[key].classList.toggle('on', key === id && (key !== 'cover' || t > 0.4));
    section.style.setProperty('--wipe', W.v.toFixed(4)); wipeEl.classList.toggle('on', comparing);
    const pct = Math.round(W.v * 100); if (pct !== W.shownAs) { W.shownAs = pct; grip.setAttribute('aria-valuenow', pct); }
    const deg = Math.round(id === 'fov' ? fanHalf * 2 : 156); if (numFov && deg !== lastFov) { lastFov = deg; numFov.textContent = deg; }
    clipsEl.classList.toggle('on', id === 'lock' && t > 0.08);
    const head = (tau / REC.T) * clips.length;
    clips.forEach((c, n) => { c.style.setProperty('--f', clamp(head - n).toFixed(3)); c.classList.toggle('locked', n === lockIdx && since > 0.25); });
    section.classList.toggle('pov', k < 0.5);
  };
  requestAnimationFrame(frame);
}
