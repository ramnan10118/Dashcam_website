/* ──────────────────────────────────────────────────────────────────────────
 *  Footer — the car on the road.
 *    · it drives in when the footer comes into view (as before)
 *    · a small game: pull the car back and let go. It runs forward, slows down and stops in its place,
 *      like a pull-back toy. As often as you like.
 *    · its headlight keeps flashing a message in Morse code — "DRIVE SAFE" — and a small readout under
 *      the road spells it out as it goes. Change the message with data-morse on .footer-morse.
 * ────────────────────────────────────────────────────────────────────────── */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

const MORSE = { A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..' };
const UNIT = 150;                 // milliseconds: a dot. A dash is three, the gap between letters three, between words seven.

export function initFooter() {
  const road = document.querySelector('[data-footer-road]'); if (!road) return;
  const car = road.querySelector('.footer-car'), handle = car.querySelector('svg'), readout = road.querySelector('.footer-morse');

  /* ───────────── the message ───────────── */
  const words = (readout?.dataset.morse || 'DRIVE SAFE').toUpperCase().split(/\s+/).map((w) => [...w].filter((c) => MORSE[c])).filter((w) => w.length);
  const letters = [], steps = [{ on: false, units: 4, reset: true }];
  if (readout) readout.textContent = '';
  words.forEach((word, wi) => {
    word.forEach((ch, ci) => {
      const code = [...MORSE[ch]], el = document.createElement('span'), row = document.createElement('i'), name = document.createElement('b');
      el.className = 'fm-l'; name.textContent = ch;
      const marks = code.map((sym) => { const u = document.createElement('u'); if (sym === '-') u.className = 'dash'; row.append(u); return u; });
      el.append(row, name); readout?.append(el);
      const li = letters.push({ el, marks }) - 1, lastLetter = ci === word.length - 1, lastWord = wi === words.length - 1;
      code.forEach((sym, si) => {
        steps.push({ on: true, units: sym === '-' ? 3 : 1, letter: li, mark: si });
        steps.push({ on: false, units: si < code.length - 1 ? 1 : lastLetter ? (lastWord ? 4 : 7) : 3, letter: li, sent: si, done: si === code.length - 1 });
      });
    });
    if (readout && wi < words.length - 1) { const gap = document.createElement('span'); gap.className = 'fm-gap'; readout.append(gap); }
  });
  steps.push({ on: true, units: 16, all: true });         // a steady light before it starts again

  let at = -1, left = 0;
  const enter = (i) => {
    const s = steps[i]; at = i; left = s.units * UNIT;
    road.classList.toggle('lamp-off', !s.on);
    if (s.reset) { letters.forEach((l) => { l.el.classList.remove('done'); l.marks.forEach((m) => { m.className = m.className.replace(/ ?(now|sent)/g, ''); }); }); readout?.classList.remove('all'); }
    if (s.on && s.letter !== undefined) letters[s.letter].marks[s.mark].classList.add('now');
    if (s.sent !== undefined) { const m = letters[s.letter].marks[s.sent]; m.classList.remove('now'); m.classList.add('sent'); }
    if (s.done) letters[s.letter].el.classList.add('done');
    if (s.all) readout?.classList.add('all');
  };

  /* ───────────── the pull-back car ───────────── */
  const ACCEL = 2600, BRAKE = 560;             // px/s²: it gets away quickly and takes its time stopping
  let x = 0, speed = 0, pulled = 0, mode = 'idle', grabX = 0, grabAt = 0, maxPull = 200, pitch = 0, pitchV = 0, lean = 0, auto = 0;
  const place = () => {
    road.style.setProperty('--car-x', `${x.toFixed(1)}px`); road.style.setProperty('--car-tilt', `${pitch.toFixed(2)}deg`);
    road.style.setProperty('--car-far', (clamp(x / maxPull, 0, 1) * 42).toFixed(1));        // the further back the car, the less of the line its light reaches
  };
  const measure = () => { const r = handle.getBoundingClientRect(); maxPull = clamp(innerWidth - (r.right - x) + r.width * 0.5, 80, 240); };
  const rubber = (raw) => (raw >= 0 ? maxPull * (1 - Math.exp(-raw / (maxPull * 0.8))) : -10 * (1 - Math.exp(raw / 40)));      // it resists more the further you pull
  const release = () => {
    if (mode !== 'drag' && mode !== 'auto') return;
    road.classList.remove('grab'); pulled = Math.max(0, x); speed = 0;
    if (reduced) { x = 0; mode = 'idle'; place(); return; }
    mode = 'run';
  };
  handle.addEventListener('pointerdown', (e) => {
    if (!road.classList.contains('live') || mode === 'auto' || (e.pointerType === 'mouse' && e.button !== 0)) return;
    measure(); mode = 'drag'; grabX = e.clientX; grabAt = x; speed = 0;
    road.classList.add('grab', 'played'); road.classList.remove('hint');
    try { handle.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault(); wake();
  });
  handle.addEventListener('pointermove', (e) => { if (mode === 'drag') { x = rubber(grabAt + e.clientX - grabX); place(); } });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => handle.addEventListener(ev, release));
  // keyboard: Enter or Space pulls it back for you and lets go
  car.addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || !road.classList.contains('live') || mode !== 'idle') return;
    e.preventDefault(); measure(); mode = 'auto'; auto = 0; road.classList.add('played'); road.classList.remove('hint'); wake();
  });

  /* ───────────── one clock for both ───────────── */
  let running = false, visible = false, last = 0;
  const frame = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    // Morse
    if (!reduced && visible && road.classList.contains('live')) { left -= dt * 1000; while (left <= 0) { const over = left; enter((at + 1) % steps.length); left += over; } }
    // car
    if (mode === 'auto') { auto += dt; x = maxPull * 0.72 * (1 - Math.pow(1 - clamp(auto / 0.45, 0, 1), 3)); if (auto > 0.62) release(); }
    if (mode === 'run') {
      const dist = Math.abs(x), dir = -Math.sign(x), before = speed, want = Math.min(380 + pulled * 5.5, Math.sqrt(2 * BRAKE * dist));
      speed = speed < want ? Math.min(want, speed + ACCEL * dt) : want;
      x += dir * speed * dt; lean = dir < 0 ? (speed - before) / dt : 0;
      if (dist < 0.6 || Math.sign(x) === dir) { x = 0; speed = 0; lean = 0; mode = 'idle'; }
    } else lean = 0;
    // the body squats as it gets away and dips as it brakes, then settles
    const want = clamp(lean / ACCEL, -1, 1) * 1.7; pitchV += ((want - pitch) * 190 - pitchV * 17) * dt; pitch += pitchV * dt;
    if (mode !== 'idle' || Math.abs(pitch) > 0.01 || Math.abs(pitchV) > 0.05) place(); else if (pitch !== 0) { pitch = 0; pitchV = 0; place(); }
    if (visible || mode !== 'idle') requestAnimationFrame(frame); else running = false;
  };
  const wake = () => { if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); } };

  /* ───────────── arrival ───────────── */
  const live = () => {
    if (road.classList.contains('live')) return;
    road.classList.add('live'); place();
    if (reduced) { letters.forEach((l) => l.el.classList.add('done')); readout?.classList.add('all'); } else enter(0);
    road.classList.add('hint'); setTimeout(() => road.classList.remove('hint'), 4200);        // say once that it can be pulled
    wake();
  };
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting; if (visible) wake();
    if (e.intersectionRatio >= 0.6 && !road.classList.contains('in')) { road.classList.add('in'); setTimeout(live, reduced ? 0 : 2100); }
  }, { threshold: [0, 0.6] }).observe(road);
}
