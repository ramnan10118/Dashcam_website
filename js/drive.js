/* ──────────────────────────────────────────────────────────────────────────
 *  Night-drive POV, rendered in 2D canvas — stands in for real DriveCam footage.
 *  Pure perspective maths, no assets. It can also stage events (a signal, cars
 *  that cut in, an impact) and reports where they are on screen so the page can
 *  pin evidence brackets to them.
 *
 *  To use real footage instead: replace a <canvas data-drive> with a <video>.
 * ────────────────────────────────────────────────────────────────────────── */

const TAU = Math.PI * 2;
export const SPEED = 22;   // m/s ≈ 80 km/h
const LAMP_GAP = 34;
const DASH = 3, GAP = 9;
const CAM_H = 1.3;
export const LANE = 3.6;
const FAR = 320;

const rand = (s) => { const x = Math.sin(s * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

let grain;
function grainTile() {
  if (grain) return grain;
  grain = document.createElement('canvas'); grain.width = grain.height = 180;
  const g = grain.getContext('2d'); const img = g.createImageData(180, 180);
  for (let i = 0; i < img.data.length; i += 4) { const v = 128 + (Math.random() - 0.5) * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 30; }
  g.putImageData(img, 0, 0);
  return grain;
}
const TREES = Array.from({ length: 240 }, (_, i) => rand(i * 0.37) * 0.5 + rand(Math.floor(i / 3) + 900) * 0.35 + rand(Math.floor(i / 9) + 400) * 0.25);

/* traffic that is always there */
const AMBIENT = [
  { lane: 0, z0: 19, amp: 3, f: 0.045, ph: 0.0, w: 1.85, bar: true, near: true },
  { lane: 1, z0: 70, amp: 14, f: 0.03, ph: 1.7, w: 1.9, near: true },
  { lane: -1, z0: 120, amp: 20, f: 0.022, ph: 3.1, w: 1.8 },
  { lane: 0, z0: 190, amp: 12, f: 0.035, ph: 4.4, w: 1.75, bar: true },
  { lane: 1, z0: 250, amp: 10, f: 0.02, ph: 2.2, w: 1.8 },
];
const ONCOMING = [{ lane: 0, z0: 40, v: 46 }, { lane: 1, z0: 150, v: 43 }, { lane: 0, z0: 235, v: 47 }, { lane: 1, z0: 300, v: 44 }];

const glowDot = (ctx, x, y, r, rgb, a) => {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${rgb},${a})`); g.addColorStop(0.2, `rgba(${rgb},${a * 0.35})`); g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
};

/* one car seen from behind. returns its on-screen boxes */
function drawCar(ctx, P, c, t) {
  const base = P(c.x, 0, c.z); const s = base.s;
  const w = c.w ?? 1.85, h = c.h ?? 1.46;
  const bw = w * s, bh = h * s;
  const lit = clamp(1 - c.z / 55) * (c.lit ?? 1);                 // caught in our headlights
  const tone = c.tone ?? 0.55;                                    // paint lightness
  const roll = (c.roll ?? 0) * s * 0.05;                          // body lean while swerving
  const L = base.x - bw / 2, R = base.x + bw / 2, B = base.y;
  const yAt = (m) => B - m * s;
  const shade = (k) => { const v = Math.round(10 + (26 + 170 * tone) * lit * k + 10 * tone * k); return `rgb(${v},${v},${Math.round(v * 1.04)})`; };

  // contact shadow
  ctx.save(); ctx.translate(base.x, B - bh * 0.03); ctx.scale(1, 0.13);
  let g = ctx.createRadialGradient(0, 0, 0, 0, 0, bw * 0.66); g.addColorStop(0, 'rgba(0,0,0,0.85)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(-bw, -bw, bw * 2, bw * 2); ctx.restore();

  // tyres
  ctx.fillStyle = '#030303';
  ctx.fillRect(L + bw * 0.03, yAt(0.34), bw * 0.16, 0.34 * s); ctx.fillRect(R - bw * 0.19, yAt(0.34), bw * 0.16, 0.34 * s);

  // lower body
  g = ctx.createLinearGradient(0, yAt(0.95), 0, yAt(0.18));
  g.addColorStop(0, shade(0.62)); g.addColorStop(0.45, shade(0.9)); g.addColorStop(1, shade(0.42));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.roundRect(L, yAt(0.96) + roll * 0.3, bw, 0.78 * s, [s * 0.16, s * 0.16, s * 0.1, s * 0.1]); ctx.fill();
  // the body turns away at its sides, and a shut line under the glass
  g = ctx.createLinearGradient(L, 0, R, 0); g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(0.16, 'rgba(0,0,0,0)'); g.addColorStop(0.84, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(L, yAt(0.96) + roll * 0.3, bw, 0.78 * s, [s * 0.16, s * 0.16, s * 0.1, s * 0.1]); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(L + bw * 0.06, yAt(0.7), bw * 0.88, Math.max(1, s * 0.012));
  // bumper
  ctx.fillStyle = shade(0.3); ctx.beginPath(); ctx.roundRect(L + bw * 0.02, yAt(0.36), bw * 0.96, 0.2 * s, s * 0.06); ctx.fill();

  // greenhouse
  const gt = yAt(h) + roll, gb = yAt(0.94);
  ctx.fillStyle = shade(0.5);
  ctx.beginPath();
  ctx.moveTo(L + bw * 0.05, gb); ctx.lineTo(L + bw * 0.14 + roll, gt + s * 0.1); ctx.quadraticCurveTo(L + bw * 0.16 + roll, gt, L + bw * 0.24 + roll, gt);
  ctx.lineTo(R - bw * 0.24 + roll, gt); ctx.quadraticCurveTo(R - bw * 0.16 + roll, gt, R - bw * 0.14 + roll, gt + s * 0.1); ctx.lineTo(R - bw * 0.05, gb); ctx.closePath(); ctx.fill();
  // rear glass
  g = ctx.createLinearGradient(0, gt, 0, gb); g.addColorStop(0, '#0d1117'); g.addColorStop(1, '#04060a');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(L + bw * 0.13, gb - s * 0.05); ctx.lineTo(L + bw * 0.2 + roll, gt + s * 0.12); ctx.lineTo(R - bw * 0.2 + roll, gt + s * 0.12); ctx.lineTo(R - bw * 0.13, gb - s * 0.05); ctx.closePath(); ctx.fill();
  // a lamp reflection sliding across the glass
  ctx.fillStyle = `rgba(210,225,255,${0.06 + 0.1 * lit})`;
  ctx.beginPath(); ctx.moveTo(L + bw * 0.3, gb - s * 0.07); ctx.lineTo(L + bw * 0.42 + roll, gt + s * 0.14); ctx.lineTo(L + bw * 0.5 + roll, gt + s * 0.14); ctx.lineTo(L + bw * 0.4, gb - s * 0.07); ctx.closePath(); ctx.fill();

  ctx.globalCompositeOperation = 'lighter';
  const brake = c.brake ?? 0;
  const ly = yAt(0.82), lh = Math.max(1.2, 0.1 * s), lw = bw * 0.24;
  const red = 0.5 + 0.5 * brake;
  // tail lamps
  [L + bw * 0.03, R - bw * 0.03 - lw].forEach((x) => {
    const cx = x + lw / 2;
    glowDot(ctx, cx, ly, lw * (1.0 + 1.5 * brake), '255,30,24', 0.22 + 0.3 * brake);
    ctx.fillStyle = `rgba(255,${Math.round(34 + 46 * brake)},${Math.round(30 + 34 * brake)},${0.8 + 0.2 * brake})`;
    ctx.beginPath(); ctx.roundRect(x, ly - lh / 2, lw, lh, lh / 2); ctx.fill();
    if (brake > 0.3) { ctx.fillStyle = `rgba(255,190,170,${0.5 * brake})`; ctx.beginPath(); ctx.roundRect(x + lw * 0.2, ly - lh * 0.22, lw * 0.6, lh * 0.44, lh * 0.22); ctx.fill(); }
    // soft streak on the wet road
    const len = s * (2.0 + 1.6 * brake);
    ctx.save(); ctx.translate(cx, B); ctx.scale(lw * 0.5 / len, 1);
    const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, len); rg.addColorStop(0, `rgba(255,40,30,${0.1 * red + 0.1 * brake})`); rg.addColorStop(1, 'rgba(255,40,30,0)');
    ctx.fillStyle = rg; ctx.fillRect(-len, 0, len * 2, len); ctx.restore();
  });
  if (c.bar) { ctx.fillStyle = `rgba(255,36,32,${0.5 + 0.4 * brake})`; ctx.fillRect(L + bw * 0.27, ly - lh * 0.25, bw * 0.46, lh * 0.5); }
  if (brake > 0.05) {                                              // high-mount stop lamp
    ctx.fillStyle = `rgba(255,70,60,${brake})`; ctx.fillRect(base.x - bw * 0.12 + roll, gt + s * 0.13, bw * 0.24, Math.max(1, s * 0.035));
    glowDot(ctx, base.x + roll, gt + s * 0.14, bw * 0.3, '255,40,34', 0.35 * brake);
  }
  // hazards / indicators
  const blink = Math.sin(t * 9.5) > 0 ? 1 : 0;
  const amber = (x) => { glowDot(ctx, x, ly, lw * 1.6, '255,170,40', 0.7); ctx.fillStyle = 'rgba(255,205,120,0.95)'; ctx.beginPath(); ctx.arc(x, ly, lh * 0.55, 0, TAU); ctx.fill(); };
  if (blink && (c.hazard || c.indL)) amber(L + bw * 0.045);
  if (blink && (c.hazard || c.indR)) amber(R - bw * 0.045);
  ctx.globalCompositeOperation = 'source-over';

  // number plate
  const pw = 0.52 * s, ph = 0.13 * s, px = base.x - pw / 2, py = yAt(0.6);
  ctx.fillStyle = `rgba(${232 + 20 * lit},${232 + 20 * lit},${226 + 20 * lit},${0.45 + 0.55 * lit})`;
  ctx.beginPath(); ctx.roundRect(px, py, pw, ph, ph * 0.14); ctx.fill();
  if (c.plate && pw > 30) {
    ctx.fillStyle = 'rgba(12,12,14,0.92)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.max(6, ph * 0.66)}px "Euclid", "Helvetica Neue", Arial, sans-serif`;
    ctx.fillText(c.plate, base.x, py + ph * 0.54, pw * 0.92);
  }
  return { car: { x: L, y: gt, w: bw, h: B - gt }, plate: { x: px, y: py, w: pw, h: ph } };
}

/** @param scene optional staging: { travel, shake:{x,y}, flash, pitch, signal:{z}, cars:[...], nearTraffic } */
export function drawDrive(ctx, W, H, t, scene = {}) {
  const anchors = {};
  const horizon = H * 0.46 + (scene.pitch ?? 0) * H;
  const sway = Math.sin(t * 0.31) * W * 0.005 + Math.sin(t * 1.27) * W * 0.0012;
  const bob = Math.sin(t * 2.3) * H * 0.0012 + Math.sin(t * 5.1) * H * 0.0004;
  const sx = scene.shake?.x ?? 0, sy = scene.shake?.y ?? 0;
  const vx = W / 2 + sway + sx, vy = horizon + bob + sy;
  const f = H * 1.05;
  const travel = scene.travel ?? t * SPEED;
  const P = (x, y, z) => ({ x: vx + (x / z) * f, y: vy + ((CAM_H - y) / z) * f, s: f / z });
  const unit = H / 800;

  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;

  // ── sky
  let g = ctx.createLinearGradient(0, 0, 0, vy);
  g.addColorStop(0, '#020204'); g.addColorStop(0.55, '#05060a'); g.addColorStop(0.9, '#0c0e14'); g.addColorStop(1, '#141720');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, vy + 2);
  g = ctx.createRadialGradient(vx, vy, 0, vx, vy, W * 0.45);
  g.addColorStop(0, 'rgba(255,214,170,0.10)'); g.addColorStop(0.5, 'rgba(180,190,220,0.03)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, vy + 2);

  // ── distant city lights
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 70; i++) {
    const spread = rand(i) - 0.5;
    const x = vx + spread * W * 0.9, y = vy - 1 - rand(i + 50) * H * 0.012 * (1 - Math.abs(spread)), r = (0.5 + rand(i + 9) * 1.1) * unit;
    ctx.fillStyle = rand(i + 3) > 0.45 ? `rgba(255,210,160,${0.25 + rand(i + 7) * 0.45})` : `rgba(210,225,255,${0.2 + rand(i + 7) * 0.4})`;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';

  // ── treelines
  const roadL = -LANE * 1.5 - 1.4, roadR = LANE * 1.5 + 1.4;
  ctx.fillStyle = '#020203';
  [-1, 1].forEach((side) => {
    ctx.beginPath();
    const edge = side < 0 ? P(roadL - 6, 0, FAR).x : P(roadR + 6, 0, FAR).x;
    const startX = side < 0 ? -10 : edge, endX = side < 0 ? edge : W + 10;
    ctx.moveTo(startX, vy + 1);
    for (let i = 0; i <= 80; i++) {
      const x = startX + (endX - startX) * (i / 80), dist = Math.abs(x - vx) / (W / 2);
      const idx = Math.floor((i + travel * 0.06 * side) * 1.7) & 239;
      ctx.lineTo(x, vy - (0.006 + TREES[(idx + 240) % 240] * 0.03) * H * (0.4 + dist * 1.1));
    }
    ctx.lineTo(endX, vy + 1); ctx.closePath(); ctx.fill();
  });

  // ── ground + road
  ctx.fillStyle = '#030304'; ctx.fillRect(0, vy, W, H - vy);
  const near = 1.0;
  const a = P(roadL, 0, near), b = P(roadR, 0, near), c = P(roadR, 0, FAR), d = P(roadL, 0, FAR);
  g = ctx.createLinearGradient(0, vy, 0, H); g.addColorStop(0, '#0d0e10'); g.addColorStop(0.4, '#0f1012'); g.addColorStop(1, '#151618');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath(); ctx.fill();

  // ── our headlights
  ctx.globalCompositeOperation = 'lighter';
  ctx.save();
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath(); ctx.clip();
  [[6, 5.5, 0.11], [18, 7, 0.06]].forEach(([z, spread, alpha]) => {
    const p = P(0, 0, z); const rx = (spread / z) * f * 1.6, ry = Math.max(4, (H - p.y) * 0.9);
    ctx.save(); ctx.translate(p.x, p.y); ctx.scale(1, ry / rx);
    const hg = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    hg.addColorStop(0, `rgba(255,246,232,${alpha})`); hg.addColorStop(0.55, `rgba(255,246,232,${alpha * 0.45})`); hg.addColorStop(1, 'rgba(255,246,232,0)');
    ctx.fillStyle = hg; ctx.fillRect(-rx, -rx, rx * 2, rx * 2); ctx.restore();
  });
  ctx.restore();

  // ── wet road: lamp reflections
  const lampPhase = travel % LAMP_GAP;
  for (let k = 0; k < 10; k++) {
    const z = (k + 1) * LAMP_GAP - lampPhase; if (z < 2.5) continue;
    [roadL - 1.2, roadR + 1.2].forEach((x) => {
      const p = P(x * 0.8, 0, z); const len = Math.min(H * 0.45, (f / z) * 7), wid = Math.max(0.8, (f / z) * 0.35);
      const rg = ctx.createLinearGradient(0, p.y, 0, p.y + len); const alpha = Math.min(0.16, 2.6 / z);
      rg.addColorStop(0, `rgba(220,232,255,${alpha})`); rg.addColorStop(1, 'rgba(220,232,255,0)');
      ctx.fillStyle = rg; ctx.fillRect(p.x - wid / 2, p.y, wid, len);
    });
  }
  ctx.globalCompositeOperation = 'source-over';

  // ── signal junction: stop line, crossing and the green's reflection on the wet road
  const sig = scene.signal && scene.signal.z > 1.2 && scene.signal.z < FAR ? scene.signal : null;
  if (sig) {
    const quad = (x0, x1, z0, z1, fill) => { if (z1 < near) return; z0 = Math.max(near, z0); const p0 = P(x0, 0, z0), p1 = P(x1, 0, z0), p2 = P(x1, 0, z1), p3 = P(x0, 0, z1); ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(p3.x, p3.y); ctx.closePath(); ctx.fill(); };
    const fade = clamp(60 / sig.z, 0.2, 1);
    quad(roadL + 0.5, roadR - 0.5, sig.z - 5.2, sig.z - 4.7, `rgba(238,238,242,${0.85 * fade})`);
    for (let x = roadL + 0.9; x < roadR - 1.2; x += 1.25) quad(x, x + 0.62, sig.z - 3.9, sig.z - 0.9, `rgba(232,232,236,${0.62 * fade})`);
    ctx.globalCompositeOperation = 'lighter';
    [0, roadL - 0.4].forEach((x, i) => {
      const p = P(x, 0, sig.z + 0.5); const len = Math.min(H * 0.6, p.s * (i ? 5 : 11)), wid = Math.max(1.5, p.s * (i ? 0.4 : 0.9));
      const rg = ctx.createLinearGradient(0, p.y, 0, p.y + len); const al = Math.min(0.42, 9 / sig.z) * (i ? 0.6 : 1);
      rg.addColorStop(0, `rgba(70,255,160,${al})`); rg.addColorStop(1, 'rgba(70,255,160,0)');
      ctx.fillStyle = rg; ctx.fillRect(p.x - wid / 2, p.y, wid, len);
    });
    ctx.globalCompositeOperation = 'source-over';
  }

  // ── edge lines
  const line = (x, alpha, w) => {
    const p1 = P(x, 0, near), p2 = P(x, 0, FAR); const lg = ctx.createLinearGradient(0, p2.y, 0, p1.y);
    lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(0.12, `rgba(230,230,236,${alpha * 0.5})`); lg.addColorStop(1, `rgba(230,230,236,${alpha})`);
    ctx.strokeStyle = lg; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
  };
  line(roadL + 0.35, 0.55, Math.max(1, unit * 3)); line(roadR - 0.35, 0.55, Math.max(1, unit * 3));

  // ── lane dashes
  const period = DASH + GAP, ph = travel % period;
  [-LANE / 2, LANE / 2].forEach((x) => {
    for (let z = near - ph + period; z < FAR; z += period) {
      const z1 = Math.max(near, z), z2 = z + DASH; if (z2 <= near) continue;
      if (sig && z2 > sig.z - 5.4 && z1 < sig.z + 6) continue;      // no dashes through the junction
      const w1 = 0.14 * f / z1, w2 = 0.14 * f / z2, p1 = P(x, 0, z1), p2 = P(x, 0, z2);
      const lit = z2 < 50 ? 1 : Math.max(0.18, 50 / z2 * 0.8);
      ctx.fillStyle = `rgba(242,242,246,${0.92 * lit})`;
      ctx.beginPath(); ctx.moveTo(p1.x - w1 / 2, p1.y); ctx.lineTo(p1.x + w1 / 2, p1.y); ctx.lineTo(p2.x + w2 / 2, p2.y); ctx.lineTo(p2.x - w2 / 2, p2.y); ctx.closePath(); ctx.fill();
    }
  });

  // ── barrier reflectors (left) and the median (right)
  ctx.globalCompositeOperation = 'lighter';
  for (let z = 6 - (travel % 6) + 3; z < 140; z += 6) {
    const p = P(roadL - 0.6, 0.7, z);
    ctx.fillStyle = `rgba(255,175,90,${Math.min(0.85, 7 / z)})`; ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(0.7, p.s * 0.05), 0, TAU); ctx.fill();
    const q = P(roadR + 0.9, 0.8, z);
    ctx.fillStyle = `rgba(235,240,255,${Math.min(0.6, 5 / z)})`; ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(0.6, q.s * 0.04), 0, TAU); ctx.fill();
  }
  // ── oncoming traffic beyond the median
  ONCOMING.forEach((o, i) => {
    const z = FAR - ((o.z0 + t * o.v) % FAR); if (z < 3) return;
    const x = roadR + 4.2 + o.lane * LANE; const p = P(x, 0.7, z); const r = Math.max(1.4, p.s * 0.14);
    const al = clamp(z / 30, 0.25, 1);
    [-0.72, 0.72].forEach((dx) => {
      const hx = p.x + dx * p.s;
      glowDot(ctx, hx, p.y, r * 10, '236,242,255', 0.5 * al);
      ctx.fillStyle = `rgba(255,255,255,${al})`; ctx.beginPath(); ctx.arc(hx, p.y, r * 0.85, 0, TAU); ctx.fill();
    });
    const fl = ctx.createLinearGradient(p.x - r * 60, 0, p.x + r * 60, 0);
    fl.addColorStop(0, 'rgba(215,228,255,0)'); fl.addColorStop(0.5, `rgba(215,228,255,${0.2 * al})`); fl.addColorStop(1, 'rgba(215,228,255,0)');
    ctx.fillStyle = fl; ctx.fillRect(p.x - r * 60, p.y - Math.max(0.6, r * 0.12), r * 120, Math.max(1.2, r * 0.24));
    const road = P(x, 0, z); const rg = ctx.createLinearGradient(0, road.y, 0, road.y + p.s * 3.2);
    rg.addColorStop(0, `rgba(225,235,255,${0.1 * al})`); rg.addColorStop(1, 'rgba(225,235,255,0)');
    ctx.fillStyle = rg; ctx.fillRect(road.x - p.s * 0.9, road.y, p.s * 1.8, p.s * 3.2);
    void i;
  });
  ctx.globalCompositeOperation = 'source-over';

  // ── traffic ahead (ambient + staged), far → near
  const list = AMBIENT.filter((cr) => scene.nearTraffic !== false || !cr.near)
    .map((cr) => ({ ...cr, x: cr.lane * LANE + Math.sin(t * 0.21 + cr.ph) * 0.12, z: cr.z0 + Math.sin(t * cr.f * TAU + cr.ph) * cr.amp, tone: 0.22 }));
  (scene.cars || []).forEach((cr) => { if (cr.z > 1.3 && cr.z < FAR) list.push(cr); });
  list.sort((p, q) => q.z - p.z).forEach((cr) => { const box = drawCar(ctx, P, cr, t); if (cr.id) { anchors[cr.id] = box.car; anchors[`${cr.id}:plate`] = box.plate; } });

  // ── street lamps, far → near
  for (let k = 9; k >= 0; k--) {
    const z = (k + 1) * LAMP_GAP - lampPhase; if (z < 1.4) continue;
    [roadL - 1.8, roadR + 1.8].forEach((x, side) => {
      const base = P(x, 0, z), top = P(x, 10, z), head = P(x + (side ? -2 : 2), 10, z);
      ctx.strokeStyle = `rgba(28,29,32,${Math.min(1, 24 / z)})`; ctx.lineWidth = Math.max(0.8, base.s * 0.12);
      ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(top.x, top.y); ctx.lineTo(head.x, head.y); ctx.stroke();
      ctx.globalCompositeOperation = 'lighter';
      const r = Math.max(1.2, head.s * 0.22);
      glowDot(ctx, head.x, head.y, r * 6.5, '226,236,255', 0.5);
      ctx.fillStyle = 'rgba(250,252,255,1)'; ctx.beginPath(); ctx.ellipse(head.x, head.y + r * 0.2, r * 1.6, r * 0.55, 0, 0, TAU); ctx.fill();
      if (z < 40) {
        const fl = ctx.createLinearGradient(head.x - r * 40, 0, head.x + r * 40, 0);
        fl.addColorStop(0, 'rgba(200,215,255,0)'); fl.addColorStop(0.5, `rgba(200,215,255,${0.16 * (1 - z / 40)})`); fl.addColorStop(1, 'rgba(200,215,255,0)');
        ctx.fillStyle = fl; ctx.fillRect(head.x - r * 40, head.y - 0.6, r * 80, 1.2);
      }
      const pool = P(x * 0.72, 0, z), pr = pool.s * 6;
      ctx.save(); ctx.translate(pool.x, pool.y); ctx.scale(1, 0.24);
      const pg = ctx.createRadialGradient(0, 0, 0, 0, 0, pr); pg.addColorStop(0, `rgba(215,228,255,${Math.min(0.09, 1.8 / z)})`); pg.addColorStop(1, 'rgba(215,228,255,0)');
      ctx.fillStyle = pg; ctx.fillRect(-pr, -pr, pr * 2, pr * 2); ctx.restore();
      ctx.globalCompositeOperation = 'source-over';
    });
  }

  // ── the signal itself: mast arm over the road, one head above our lane and one on the pole
  if (sig) {
    const z = sig.z, armH = 6.6;
    const foot = P(roadL - 1.0, 0, z), top = P(roadL - 1.0, armH, z), tip = P(1.2, armH, z);
    ctx.strokeStyle = `rgba(34,35,38,${clamp(40 / z, 0.35, 1)})`; ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1, foot.s * 0.2); ctx.beginPath(); ctx.moveTo(foot.x, foot.y); ctx.lineTo(top.x, top.y); ctx.stroke();
    ctx.lineWidth = Math.max(1, foot.s * 0.13); ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
    const head = (x, yTop, scale, key) => {
      const p = P(x, yTop, z); const hw = 0.4 * p.s * scale, hh = 1.12 * p.s * scale;
      ctx.fillStyle = '#060607'; ctx.beginPath(); ctx.roundRect(p.x - hw / 2, p.y, hw, hh, hw * 0.22); ctx.fill();
      const lr = hw * 0.3;
      ['rgba(70,14,12,0.9)', 'rgba(64,44,10,0.9)'].forEach((col, i) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p.x, p.y + hh * (0.19 + i * 0.31), lr, 0, TAU); ctx.fill(); });
      const gy = p.y + hh * 0.81;
      ctx.globalCompositeOperation = 'lighter';
      glowDot(ctx, p.x, gy, lr * 16, '60,255,150', 0.42);
      glowDot(ctx, p.x, gy, lr * 4.5, '120,255,190', 0.85);
      ctx.fillStyle = 'rgba(215,255,232,1)'; ctx.beginPath(); ctx.arc(p.x, gy, lr * 0.95, 0, TAU); ctx.fill();
      const fl = ctx.createLinearGradient(p.x - lr * 26, 0, p.x + lr * 26, 0); fl.addColorStop(0, 'rgba(90,255,170,0)'); fl.addColorStop(0.5, 'rgba(90,255,170,0.3)'); fl.addColorStop(1, 'rgba(90,255,170,0)');
      ctx.fillStyle = fl; ctx.fillRect(p.x - lr * 26, gy - Math.max(0.5, lr * 0.1), lr * 52, Math.max(1, lr * 0.2));
      ctx.globalCompositeOperation = 'source-over';
      if (key) anchors[key] = { x: p.x - hw * 1.1, y: p.y - hh * 0.1, w: hw * 2.2, h: hh * 1.2 };
    };
    head(0, armH - 0.1, 1, 'signal');
    head(roadL - 1.0, 3.9, 0.9, null);
  }

  // ── bonnet edge
  g = ctx.createLinearGradient(0, H * 0.87, 0, H); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.3, 'rgba(3,3,4,0.96)'); g.addColorStop(1, '#020203');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(0, H * 0.95 + sy); ctx.quadraticCurveTo(W / 2, H * 0.875 + sy, W, H * 0.95 + sy); ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(220,230,255,0.07)'; ctx.lineWidth = Math.max(1, unit * 1.5);
  ctx.beginPath(); ctx.moveTo(W * 0.12, H * 0.93 + sy); ctx.quadraticCurveTo(W / 2, H * 0.879 + sy, W * 0.88, H * 0.93 + sy); ctx.stroke();

  // ── vignette
  g = ctx.createRadialGradient(W / 2, H * 0.46, Math.min(W, H) * 0.3, W / 2, H * 0.5, Math.max(W, H) * 0.78);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  if (scene.flash > 0.004) { ctx.fillStyle = `rgba(255,255,255,${scene.flash})`; ctx.fillRect(0, 0, W, H); }

  // ── sensor grain
  ctx.save(); ctx.globalCompositeOperation = 'overlay';
  ctx.translate(-((t * 997) % 180), -((t * 571) % 180));
  ctx.fillStyle = ctx.createPattern(grainTile(), 'repeat'); ctx.fillRect(0, 0, W + 180, H + 180);
  ctx.restore();
  return anchors;
}

/** size a canvas to its box (capped so full-bleed stays cheap) */
export function fitCanvas(canvas, maxW = 1920) {
  const ctx = canvas.getContext('2d'); const state = { ctx, w: 0, h: 0, scale: 1 };
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75, maxW / w);
    state.w = w; state.h = h; state.scale = dpr;
    canvas.width = Math.max(1, Math.round(w * dpr)); canvas.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    state.onResize?.();
  };
  new ResizeObserver(resize).observe(canvas); resize();
  return state;
}

/** animate every <canvas data-drive> while it is on screen */
export function mountDrives(root = document) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const items = [...root.querySelectorAll('canvas[data-drive]')].map((canvas, i) => {
    const s = fitCanvas(canvas, 1600); const item = { s, visible: false, offset: 7 + i * 13 };
    s.onResize = () => { if (reduced && s.w) drawDrive(s.ctx, s.w, s.h, item.offset); };
    new IntersectionObserver(([e]) => { item.visible = e.isIntersecting; }).observe(canvas);
    s.onResize();
    return item;
  });
  if (reduced || !items.length) return;
  const t0 = performance.now();
  const loop = (now) => {
    const t = (now - t0) / 1000;
    items.forEach((it) => { if (it.visible && it.s.w) drawDrive(it.s.ctx, it.s.w, it.s.h, t + it.offset); });
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/** still frames for thumbnails (data URLs) */
export function driveStills(times, w = 320, h = 180, scene) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const ctx = c.getContext('2d');
  return times.map((t) => { drawDrive(ctx, w, h, t, typeof scene === 'function' ? scene(t) : scene); return c.toDataURL('image/jpeg', 0.85); });
}
