/* ──────────────────────────────────────────────────────────────────────────
 *  Ambassador photos: the camera in their hand is a ~100px black box held in
 *  a black glove, so on a dark page it disappears. This relights just that
 *  part of the photo — lifts the shadows on the camera body, adds an edge
 *  light and a glint on the lens — and leaves skin and everything else alone.
 *  Coordinates are in source-image pixels.
 * ────────────────────────────────────────────────────────────────────────── */

export const PEOPLE = {
  dhoni:    { src: 'assets/people/dhoni.webp',    w: 919,  h: 1912, cam: { cx: 117.8, cy: 388.6, hw: 62.5, hh: 48.5, rot: 0.03, r: 7 }, lens: { cx: 116.6, cy: 390, r: 33.5 } },
  madhavan: { src: 'assets/people/madhavan.webp', w: 1104, h: 1814, cam: { cx: 858.6, cy: 378.8, hw: 54.5, hh: 43, rot: 0.055, r: 6 }, lens: { cx: 858.2, cy: 377.8, r: 29.5 } },
};

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function relight(ctx, { cam, lens }) {
  const padX = cam.hw + 14, padY = cam.hh + 14;
  const x0 = Math.floor(cam.cx - padX), y0 = Math.floor(cam.cy - padY), w = Math.ceil(padX * 2), h = Math.ceil(padY * 2);
  const img = ctx.getImageData(x0, y0, w, h), d = img.data;
  const cs = Math.cos(-cam.rot), sn = Math.sin(-cam.rot);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4; if (d[i + 3] < 8) continue;
    // signed distance to the camera's rounded rectangle (in its own rotated frame)
    const dx = x + x0 - cam.cx, dy = y + y0 - cam.cy, lx = dx * cs - dy * sn, ly = dx * sn + dy * cs;
    const qx = Math.abs(lx) - (cam.hw - cam.r), qy = Math.abs(ly) - (cam.hh - cam.r);
    const sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - cam.r;
    const inside = 1 - smooth(-2.2, 0.8, sd); if (inside <= 0) continue;
    const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const sat = mx ? (mx - mn) / mx : 0;
    const skin = smooth(0.2, 0.42, sat) * smooth(60, 110, mx);         // leave fingers untouched
    const k = inside * (1 - skin);
    // lift: gamma on the shadows, a touch of contrast, a cool-neutral cast
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const shade = 1.12 - 0.26 * clamp((lx / cam.hw) * 0.35 + (ly / cam.hh) * 0.5 + 0.5);      // key light from upper left, as on the faces
    const lifted = Math.min(1, (0.9 * Math.pow(lum, 0.8) + 0.012) * shade);
    // edge light along the top and left edges
    const edge = Math.exp(-Math.pow((sd + 2.6) / 1.9, 2)) * clamp((-ly / cam.hh) * 1.1 + (-lx / cam.hw) * 0.35 - 0.1);   // a soft catch-light on the top edge only
    // soft sweep of light across the face
    const sweep = 0.07 * Math.exp(-Math.pow((lx + ly * 0.6 + cam.hw * 0.25) / (cam.hw * 0.55), 2));
    const gain = lum > 0.002 ? lifted / lum : 1;
    const add = (edge * 0.2 + sweep * 0.45) * 255 + (Math.random() - 0.5) * 7;                     // grain, so lifted shadows match the photo
    d[i] = Math.min(255, r + k * (r * gain - r + add * 0.98));
    d[i + 1] = Math.min(255, g + k * (g * gain - g + add * 1.0));
    d[i + 2] = Math.min(255, b + k * (b * gain - b + add * 1.04));
  }
  ctx.putImageData(img, x0, y0);

  ctx.save(); ctx.globalCompositeOperation = 'source-atop';
  const hl = ctx.createRadialGradient(cam.cx - cam.hw * 0.2, cam.cy - cam.hh * 0.3, 0, cam.cx, cam.cy, cam.hw * 2.5);
  hl.addColorStop(0, 'rgba(255,255,255,0.09)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hl; ctx.fillRect(cam.cx - cam.hw * 2.6, cam.cy - cam.hw * 2.6, cam.hw * 5.2, cam.hw * 5.2); ctx.restore();

  // lens: ring highlights and a glint, drawn only over existing pixels
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  const R = lens.r;
  const arc = (rad, a0, a1, width, alpha) => {
    const g = ctx.createLinearGradient(lens.cx - rad, lens.cy - rad, lens.cx + rad, lens.cy + rad);
    g.addColorStop(0, `rgba(255,255,255,${alpha})`); g.addColorStop(0.55, 'rgba(255,255,255,0)');
    ctx.strokeStyle = g; ctx.lineWidth = width; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(lens.cx, lens.cy, rad, a0, a1); ctx.stroke();
  };
  ctx.globalCompositeOperation = 'lighter';
  arc(R * 0.96, Math.PI * 1.0, Math.PI * 1.62, 1.3, 0.34);
  arc(R * 0.7, Math.PI * 1.05, Math.PI * 1.58, 1.0, 0.24);
  arc(R * 0.47, Math.PI * 1.08, Math.PI * 1.5, 0.8, 0.18);
  // coated-glass tint and glint
  let g = ctx.createRadialGradient(lens.cx + R * 0.16, lens.cy + R * 0.2, 0, lens.cx + R * 0.16, lens.cy + R * 0.2, R * 0.42);
  g.addColorStop(0, 'rgba(90,150,170,0.2)'); g.addColorStop(1, 'rgba(90,150,170,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(lens.cx, lens.cy, R * 0.6, 0, Math.PI * 2); ctx.fill();
  g = ctx.createRadialGradient(lens.cx - R * 0.2, lens.cy - R * 0.24, 0, lens.cx - R * 0.2, lens.cy - R * 0.24, R * 0.2);
  g.addColorStop(0, 'rgba(255,255,255,0.8)'); g.addColorStop(0.3, 'rgba(255,255,255,0.22)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(lens.cx - R, lens.cy - R, R * 2, R * 2);
  ctx.restore();
}

export function enhancePeople(root = document) {
  root.querySelectorAll('canvas[data-person]').forEach((canvas) => {
    const cfg = PEOPLE[canvas.dataset.person]; if (!cfg) return;
    canvas.width = cfg.w; canvas.height = cfg.h;
    // where the camera sits, as percentages, so the page can frame it
    const fig = canvas.closest('.person');
    const m = Math.max(cfg.cam.hw, cfg.cam.hh) * 0.34;
    fig?.style.setProperty('--bx', `${(((cfg.cam.cx - cfg.cam.hw - m) / cfg.w) * 100).toFixed(2)}%`);
    fig?.style.setProperty('--by', `${(((cfg.cam.cy - cfg.cam.hh - m) / cfg.h) * 100).toFixed(2)}%`);
    fig?.style.setProperty('--bw', `${(((cfg.cam.hw + m) * 2) / cfg.w * 100).toFixed(2)}%`);
    fig?.style.setProperty('--bh', `${(((cfg.cam.hh + m) * 2) / cfg.h * 100).toFixed(2)}%`);
    const img = new Image(); img.decoding = 'async';
    img.onload = () => {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, cfg.w, cfg.h);
      try { relight(ctx, cfg); } catch (e) { console.warn('[DriveCam] relight skipped', e); }
      fig?.classList.add('ready');
    };
    img.src = cfg.src;
  });
}
