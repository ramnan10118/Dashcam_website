/* ACKO DriveCam — page motion & interactions */
import { driveStills } from './drive.js';
import { enhancePeople } from './people.js';
import { initFooter } from './footer.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const map = (x, a, b) => clamp((x - a) / (b - a));
const damp = (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt));
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* cubic-bezier easing (same maths as CSS) */
export function bezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t) => ((ax * t + bx) * t + cx) * t, sy = (t) => ((ay * t + by) * t + cy) * t, dx = (t) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => {
    if (x <= 0) return 0; if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) { const e = sx(t) - x; if (Math.abs(e) < 1e-5) break; const d = dx(t); if (Math.abs(d) < 1e-6) break; t -= e / d; }
    return sy(clamp(t));
  };
}
export const ease = {
  apple: bezier(0.4, 0, 0.6, 1),        // Apple's dominant UI curve
  out: bezier(0.25, 0.1, 0.3, 1),
  gallery: bezier(0.5, 0.1, 0.5, 1),    // fitted to apple.com highlights gallery (1.0s)
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
};

/* shared state read by the 3D scenes */
export const macroState = { p: 0 };                       // how far the lens zoom has run, 0…1
export const heroState = { p: 0, loadedAt: Infinity };   // the pinned first fold
const hxState = { p: 0 };

/* the highlights shot: beats and their share of the scroll (see highlights.js) */
const BEATS = [{ id: 'video', w: 1.15 }, { id: 'fov', w: 1.45 }, { id: 'lock', w: 1.65 }, { id: 'cover', w: 1.35 }];
document.getElementById('highlights').style.height = (BEATS.reduce((a, b) => a + b.w, 0) * 105 + 100) + 'vh';

/* ═══════════════════════════ smoothed scroll engine ═══════════════════════════
 * Scroll-linked scenes read a damped copy of scrollY, which gives scrubbed
 * motion its weight. */
const S = { y: scrollY, last: -1 };
const el = {
  hx: $('#highlights'), camera: $('#camera'), cameraSticky: $('.camera-sticky'),
  duo: $('[data-duo]'), localnav: $('.localnav'),
  hero: $('.hero'), heroSticky: $('.hero .hero-sticky'), heroEnd: $('.hero .hero-end'),
};

let L = {};
function measure() {
  const box = (n) => { const r = n.getBoundingClientRect(); return { top: r.top + scrollY, h: n.offsetHeight }; };
  L = { vh: innerHeight, vw: innerWidth, hero: box(el.hero), hx: box(el.hx), camera: box(el.camera), duo: box(el.duo) };
  S.last = -1;
}
const pin = (b, y) => clamp((y - b.top) / Math.max(1, b.h - L.vh));

function render(y) {
  // HIGHLIGHTS — progress through the continuous shot
  hxState.p = pin(L.hx, y);
  // FIRST FOLD — pinned; the copy and the light follow the scroll
  const hp = pin(L.hero, y); heroState.p = hp;
  el.heroSticky.style.setProperty('--intro', (1 - ease.inOutSine(map(hp, 0.0, 0.15))).toFixed(4));
  el.heroSticky.style.setProperty('--beam', (1 - 0.4 * ease.apple(map(hp, 0.45, 0.95))).toFixed(4));
  el.heroSticky.style.setProperty('--floor', ease.apple(map(hp, 0.5, 0.9)).toFixed(4));
  const endOn = el.heroEnd.classList.contains('on');
  if (!endOn && hp > 0.86) el.heroEnd.classList.add('on'); else if (endOn && hp < 0.8) el.heroEnd.classList.remove('on');
  // the local nav appears once the first fold is nearly through
  el.localnav.classList.toggle('show', y > L.hero.top + L.hero.h - L.vh * 0.55);

  // CAMERA — the lens zooms in; the title arrives once it fills the frame
  const cp = pin(L.camera, y);
  macroState.p = cp;
  el.cameraSticky.style.setProperty('--ct', ease.apple(map(cp, 0.56, 0.7)).toFixed(4));

  // ambassadors: the pair drifts up a little slower than the page
  const dp = clamp((y + L.vh - L.duo.top) / (L.vh + L.duo.h));
  el.duo.style.setProperty('--drift', `${((0.5 - dp) * 46).toFixed(1)}px`);
}

let prevT = performance.now();
function tick(now) {
  const dt = Math.min(0.05, (now - prevT) / 1000); prevT = now;
  const target = scrollY;
  if (reduced || Math.abs(target - S.y) > L.vh * 1.6) S.y = target; else S.y = damp(S.y, target, 11, dt);
  if (Math.abs(S.y - target) < 0.05) S.y = target;
  if (Math.abs(S.y - S.last) > 0.01) { render(S.y); S.last = S.y; }
  requestAnimationFrame(tick);
}
measure(); render(scrollY); requestAnimationFrame(tick);
addEventListener('resize', measure);
new ResizeObserver(measure).observe(document.body);

/* page-load choreography */
const markLoaded = () => { document.documentElement.classList.add('loaded'); heroState.loadedAt = performance.now(); };
const fontsReady = Promise.race([Promise.all([document.fonts?.load?.('600 20px Euclid'), document.fonts?.load?.('400 20px Euclid'), document.fonts?.ready]).catch(() => {}), new Promise((r) => setTimeout(r, 1400))]);
fontsReady.then(() => requestAnimationFrame(markLoaded));

/* ═══════════════════════════ reveal (Apple's measured timing) ═══════════════════════════ */
const countUp = (node) => {
  const to = +node.dataset.count;
  if (reduced) { node.textContent = to; return; }
  const t0 = performance.now(), dur = 1500, curve = bezier(0.2, 0.7, 0.2, 1);
  const step = (t) => { const kk = clamp((t - t0) / dur); node.textContent = Math.round(to * curve(kk)); if (kk < 1) requestAnimationFrame(step); };
  node.textContent = '0'; requestAnimationFrame(step);
};
const rio = new IntersectionObserver((entries) => {
  const entering = entries.filter((e) => e.isIntersecting).map((e) => e.target);
  entering.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  entering.forEach((t, i) => {
    t.style.setProperty('--d', `${(i * 0.16).toFixed(2)}s`);
    t.classList.add('in');
    $$('[data-count]', t).forEach((n) => setTimeout(() => countUp(n), i * 160 + 120));
    rio.unobserve(t);
  });
}, { threshold: 0.15, rootMargin: '0px 0px -12% 0px' });
$$('.reveal').forEach((n) => rio.observe(n));
new IntersectionObserver(([e], io) => { if (e.isIntersecting) { el.duo.classList.add('in'); io.disconnect(); } }, { threshold: 0.3 }).observe(el.duo);

/* ═══════════════════════════ eased horizontal scrolling ═══════════════════════════ */
function scrollToX(track, left, duration = 1000, curve = ease.gallery) {
  if (reduced) { track.scrollLeft = left; return; }
  const from = track.scrollLeft, delta = left - from, t0 = performance.now();
  track.classList.add('animating'); cancelAnimationFrame(track._raf);
  const step = (t) => {
    const kk = clamp((t - t0) / duration); track.scrollLeft = from + delta * curve(kk);
    if (kk < 1) track._raf = requestAnimationFrame(step); else track.classList.remove('animating');
  };
  track._raf = requestAnimationFrame(step);
}

/* ═══════════════════════════ segmented controls ═══════════════════════════ */
function segmented(root, onSelect) {
  const tabs = $$('button', root);
  const pill = document.createElement('span'); pill.className = 'thumb-pill'; root.prepend(pill);
  const place = (btn, animate = true) => {
    if (!animate) pill.style.transition = 'none';
    pill.style.width = `${btn.offsetWidth}px`; pill.style.transform = `translateX(${btn.offsetLeft}px)`;
    if (!animate) { pill.offsetWidth; pill.style.transition = ''; }
  };
  const current = () => tabs.find((t) => t.getAttribute('aria-selected') === 'true') || tabs[0];
  tabs.forEach((b) => b.addEventListener('click', () => {
    if (b === current()) return;
    tabs.forEach((t) => t.setAttribute('aria-selected', t === b)); place(b);
    b.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); onSelect(b);
  }));
  root.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const i = tabs.indexOf(current()); const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; n.focus(); n.click();
  });
  const relayout = () => place(current(), false);
  relayout(); document.fonts?.ready.then(relayout); new ResizeObserver(relayout).observe(root);
}
function swapCaption(node, html) {
  const span = $('span', node); node.classList.add('out'); clearTimeout(node._t);
  node._t = setTimeout(() => { span.innerHTML = html; node.classList.remove('out'); }, 210);
}

/* ═══════════════════════════ closer look: the feature list ═══════════════════════════
 * Pills open into cards (Apple's product-viewer pattern). The 3D side listens for
 * `drivecam:viewer` events, so this works even before / without WebGL. */
(() => {
  const root = $('[data-viewer]'), list = $('.viewer-list', root), items = $$('.v-item', root);
  const caption = document.createElement('div'); caption.className = 'viewer-caption'; $('.viewer-controls', root).append(caption);
  const mobile = { matches: true, addEventListener() {} };      // stacked layout at every width
  let active = null, sub = 'layers', auto;

  const emit = () => document.dispatchEvent(new CustomEvent('drivecam:viewer', { detail: { feature: active?.dataset.feature ?? null, sub } }));
  const size = () => items.forEach((it) => {
    const pill = $('.v-pill', it), card = $('.v-card', it);
    if (mobile.matches) { it.style.width = it.style.height = ''; return; }
    const open = it === active;
    it.style.width = `${open ? card.offsetWidth : pill.offsetWidth}px`;
    it.style.height = `${open ? card.offsetHeight : pill.offsetHeight}px`;
  });
  const syncSub = () => $$('[data-sub]', root).forEach((b) => b.setAttribute('aria-pressed', b.dataset.sub === sub));
  const select = (it, { keepSub = false } = {}) => {
    clearTimeout(auto);
    active = it === active ? null : it;
    if (!keepSub) sub = 'layers';
    items.forEach((i) => { const on = i === active; i.classList.toggle('open', on); $('.v-pill', i).setAttribute('aria-expanded', on); });
    root.classList.toggle('has-active', !!active);
    caption.innerHTML = active ? $('.v-card', active).innerHTML : '';
    syncSub(); size(); emit();
    if (active && list.scrollWidth > list.clientWidth) list.scrollTo({ left: active.offsetLeft - (list.clientWidth - active.offsetWidth) / 2, behavior: 'smooth' });
    // the lens shows its layers first, then opens the field of view by itself
    if (active?.dataset.feature === 'lens' && sub === 'layers' && !reduced) auto = setTimeout(() => { sub = 'fov'; syncSub(); emit(); }, 5200);
  };
  items.forEach((it) => $('.v-pill', it).addEventListener('click', () => select(it)));
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sub]'); if (!b) return;
    clearTimeout(auto); sub = b.dataset.sub; syncSub(); emit();
  });
  $('.viewer-close', root).addEventListener('click', () => { if (active) select(active); });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && active) select(active); });
  const relayout = () => { root.classList.add('no-anim'); size(); requestAnimationFrame(() => root.classList.remove('no-anim')); };
  relayout(); fontsReady.then(relayout); addEventListener('resize', relayout); mobile.addEventListener('change', relayout);
})();

/* ═══════════════════════════ recording explainer ═══════════════════════════ */
(() => {
  const panel = $('.rec-panel'), caption = $('.rec-caption'), track = $('.strip-track'), fill = $('.storage .bar i');
  const copy = {
    always: '<strong>Always recording.</strong> It starts when your car does. Nothing to press, nothing to remember.',
    impact: '<strong>Locks on impact.</strong> The instant it senses an impact, the footage is protected from being recorded over.',
    offline: '<strong>No internet needed.</strong> It records without the internet. Connect your phone over Wi‑Fi to browse, clip and download videos in the ACKO app.',
  };
  const stills = driveStills([2, 7.5, 13, 18.5, 24, 29.5, 35, 40.5, 46, 51.5], 352, 198);
  $$('.phone-list .thumb').forEach((img, i) => { img.src = stills[(i * 3 + 1) % stills.length]; });

  let minute = 31, hour = 22, n = 0;
  const label = () => { const s = `${hour}:${String(minute).padStart(2, '0')}`; minute++; if (minute > 59) { minute = 0; hour = (hour + 1) % 24; } return s; };
  const makeClip = () => { const c = document.createElement('div'); c.className = 'clip'; c.innerHTML = `<img alt="" src="${stills[n++ % stills.length]}" /><span class="lock-label">Locked</span><time>${label()}</time>`; return c; };
  for (let i = 0; i < 12; i++) track.append(makeClip());

  let state = 'always', offset = 0, speed = 42, visible = false, lockTimer;
  segmented($('[data-rec-tabs]'), (btn) => {
    state = btn.dataset.state; panel.dataset.recState = state; swapCaption(caption, copy[state]);
    clearTimeout(lockTimer); $$('.clip.locked', track).forEach((c) => c.classList.remove('locked'));
    if (state === 'impact') lockTimer = setTimeout(() => {
      const mid = track.parentElement.getBoundingClientRect(), cx = mid.left + mid.width / 2; let best = null, bd = Infinity;
      $$('.clip', track).forEach((c) => { const r = c.getBoundingClientRect(); const d = Math.abs(r.left + r.width / 2 - cx); if (d < bd) { bd = d; best = c; } });
      best?.classList.add('locked');
    }, 700);
  });
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(panel);
  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (visible && !reduced) {
      speed = damp(speed, state === 'always' ? 42 : 0, state === 'always' ? 2 : 3.2, dt); offset += speed * dt;
      const first = track.firstElementChild, w = first.offsetWidth + 12;
      if (offset >= w) { offset -= w; first.remove(); track.append(makeClip()); }
      track.style.transform = `translate3d(${-offset}px,0,0)`;
      fill.style.setProperty('--fill', (0.74 + Math.sin(now / 2400) * 0.03).toFixed(3));
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
})();

/* ═══════════════════════════ privacy toggles ═══════════════════════════ */
$$('.toggle').forEach((t) => {
  const input = $('input', t), small = $('small', t);
  input.addEventListener('change', () => { small.textContent = input.checked ? small.dataset.on : small.dataset.off; });
});

/* ═══════════════════════════ benefits scroller ═══════════════════════════ */
(() => {
  const root = $('[data-scroller]'), track = $('.scroller-track', root), prev = $('.prev', root), next = $('.next', root), cards = $$('.b-card', track);
  const pl = () => parseFloat(getComputedStyle(track).paddingLeft);
  const idx = () => { let best = 0, bd = Infinity; cards.forEach((c, i) => { const d = Math.abs(c.offsetLeft - pl() - track.scrollLeft); if (d < bd) { bd = d; best = i; } }); return best; };
  const max = () => track.scrollWidth - track.clientWidth;
  const go = (i) => scrollToX(track, clamp(cards[clamp(i, 0, cards.length - 1)].offsetLeft - pl(), 0, max()), 900);
  const update = () => { prev.disabled = track.scrollLeft < 8; next.disabled = track.scrollLeft > max() - 8; };
  prev.addEventListener('click', () => go(idx() - 1)); next.addEventListener('click', () => go(idx() + 1));
  track.addEventListener('scroll', update, { passive: true }); addEventListener('resize', update); update();
})();

/* ═══════════════════════════ early access form ═══════════════════════════ */
(() => {
  const form = $('.early-form'), done = $('.early-done');
  const rules = {
    reg: (v) => /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$/.test(v) || /^\d{2}BH\d{4}[A-Z]{1,2}$/.test(v),
    mobile: (v) => /^[6-9]\d{9}$/.test(v),
    pincode: (v) => /^[1-9]\d{5}$/.test(v),
  };
  const clean = { reg: (v) => v.toUpperCase().replace(/[^A-Z0-9]/g, ''), mobile: (v) => v.replace(/\D/g, ''), pincode: (v) => v.replace(/\D/g, '') };
  $$('input', form).forEach((input) => {
    const field = input.closest('.field');
    input.addEventListener('input', () => {
      const c = clean[input.name](input.value); if (c !== input.value) input.value = c;
      field.classList.toggle('filled', !!input.value);
      if (field.classList.contains('invalid') && rules[input.name](input.value)) field.classList.remove('invalid');
    });
    input.addEventListener('blur', () => { if (input.value) field.classList.toggle('invalid', !rules[input.name](input.value)); });
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault(); let firstBad = null;
    $$('input', form).forEach((input) => {
      const field = input.closest('.field'), ok = rules[input.name](input.value);
      field.classList.toggle('invalid', !ok);
      if (!ok) { firstBad ??= input; field.classList.remove('shake'); void field.offsetWidth; field.classList.add('shake'); }
    });
    if (firstBad) { firstBad.focus(); return; }
    const data = Object.fromEntries(new FormData(form));
    // TODO: send to the early-access endpoint, e.g.
    // await fetch('/api/drivecam/early-access', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    void data;
    form.classList.add('leaving'); setTimeout(() => { form.hidden = true; done.hidden = false; }, 420);
  });
})();

/* ═══════════════════════════ FAQ ═══════════════════════════ */
$$('.faq-list details').forEach((d) => {
  const summary = $('summary', d), body = $('div', d);
  summary.addEventListener('click', (e) => {
    if (reduced) return; e.preventDefault(); body.getAnimations().forEach((a) => a.cancel());
    if (d.open) {
      const a = body.animate([{ height: `${body.offsetHeight}px`, opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 380, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' });
      a.onfinish = () => { d.open = false; };
    } else {
      d.open = true;
      body.animate([{ height: '0px', opacity: 0 }, { height: `${body.offsetHeight}px`, opacity: 1 }], { duration: 480, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' });
    }
  });
});

/* ═══════════════════════════ local nav: active link + eased anchor scroll ═══════════════════════════ */
(() => {
  const links = $$('.localnav-links a');
  const byId = new Map(links.map((a) => [a.getAttribute('href').slice(1), a]));
  const io = new IntersectionObserver((entries) => {
    entries.forEach(({ target, isIntersecting }) => { if (isIntersecting) links.forEach((a) => a.classList.toggle('active', a === byId.get(target.id))); });
  }, { rootMargin: '-45% 0px -50% 0px' });
  byId.forEach((_, id) => { const s = document.getElementById(id); if (s) io.observe(s); });

  // pinned sections: land where the scene has already resolved
  const into = { camera: 0.75, highlights: 0.1 };
  $$('a[href^="#"]').forEach((a) => a.addEventListener('click', (e) => {
    const id = a.getAttribute('href').slice(1); if (!id) return;
    const target = id === 'top' ? document.body : document.getElementById(id); if (!target) return;
    e.preventDefault();
    let top = id === 'top' ? 0 : target.getBoundingClientRect().top + scrollY;
    if (into[id]) top += (target.offsetHeight - innerHeight) * into[id]; else if (id !== 'top') top -= 20;
    if (reduced) { scrollTo(0, top); return; }
    const from = scrollY, dist = top - from, dur = clamp(Math.abs(dist) / 3, 700, 1400), t0 = performance.now();
    const step = (t) => { const kk = clamp((t - t0) / dur); scrollTo(0, from + dist * ease.apple(kk)); if (kk < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }));
})();

/* ═══════════════════════════ HUD clock ═══════════════════════════ */
(() => {
  const clocks = $$('[data-clock]'); const pad = (x) => String(x).padStart(2, '0');
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const tickClock = () => { const d = new Date(); const s = `${pad(d.getDate())} ${months[d.getMonth()]} ${d.getFullYear()}  ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; clocks.forEach((c) => { c.textContent = s; }); };
  tickClock(); setInterval(tickClock, 1000);
})();

/* ═══════════════════════════ people, highlights, 3D ═══════════════════════════ */
enhancePeople();
fontsReady.then(() => import('./highlights.js')).then((m) => m.initHighlights({ progress: () => hxState.p, beats: BEATS })).catch((err) => console.warn('[DriveCam] highlights unavailable', err));
fontsReady.then(() => import('./three-scenes.js')).catch((err) => console.warn('[DriveCam] 3D unavailable', err));

/* footer: the line lights up, the car drives in; then it can be pulled back, and its headlight flashes Morse (footer.js) */
initFooter();
