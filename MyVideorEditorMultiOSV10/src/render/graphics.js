// Drawn clips: shapes, stickers and generated backgrounds / overlays, on a 2D canvas context.
// Every function draws into the box (0, 0)–(w, h) of the context it is given at clip time `t`
// (seconds from the clip's start) and `d` (the clip's length). Deterministic: the same time gives
// the same picture (random parts come from a seeded generator), so preview and export match.
import { STICKER_EMOJI } from '../domain/presets.js';
import { drawExtraGenerator } from './backgrounds.js';
import { drawMoreSticker, moreShapeBox, moreShapePath, moreStickerEmoji } from './graphics-more.js';

const TAU = Math.PI * 2;
/** A small seeded generator (mulberry32). */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const ease = (x) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;

function polygon(ctx, cx, cy, r, sides, rotation = -Math.PI / 2) {
  ctx.beginPath();
  for (let i = 0; i < sides; i += 1) {
    const a = rotation + (i * TAU) / sides;
    ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  ctx.closePath();
}

function starPath(ctx, cx, cy, outer, inner, points = 5) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 ? inner : outer;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  ctx.closePath();
}

function heartPath(ctx, x, y, w, h) {
  ctx.beginPath();
  ctx.moveTo(x + w / 2, y + h * 0.95);
  ctx.bezierCurveTo(x - w * 0.1, y + h * 0.55, x + w * 0.05, y - h * 0.05, x + w / 2, y + h * 0.28);
  ctx.bezierCurveTo(x + w * 0.95, y - h * 0.05, x + w * 1.1, y + h * 0.55, x + w / 2, y + h * 0.95);
  ctx.closePath();
}

function arrowPath(ctx, w, h, direction) {
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate({ arrowRight: 0, arrowDown: Math.PI / 2, arrowLeft: Math.PI, arrowUp: -Math.PI / 2 }[direction] ?? 0);
  const L = direction === 'arrowUp' || direction === 'arrowDown' ? h : w;
  const S = direction === 'arrowUp' || direction === 'arrowDown' ? w : h;
  ctx.beginPath();
  ctx.moveTo(-L / 2, -S * 0.18);
  ctx.lineTo(L * 0.1, -S * 0.18);
  ctx.lineTo(L * 0.1, -S * 0.45);
  ctx.lineTo(L / 2, 0);
  ctx.lineTo(L * 0.1, S * 0.45);
  ctx.lineTo(L * 0.1, S * 0.18);
  ctx.lineTo(-L / 2, S * 0.18);
  ctx.closePath();
  ctx.restore();
}

function roundedRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
export { roundedRect };

/** The size a shape or sticker is drawn at before the clip's scale (pixels on the project canvas). */
export function graphicSize(clip, project) {
  const base = Math.min(project.width, project.height);
  if (clip.type === 'shape') {
    const k = clip.shape?.kind;
    const wide = ['rect', 'rounded', 'ellipse', 'banner', 'speech', 'thought', 'arrowRight', 'arrowLeft', 'line'].includes(k);
    const tall = ['arrowUp', 'arrowDown'].includes(k);
    if (k === 'frame') return { w: project.width, h: project.height };
    if (clip.shape?.w && clip.shape?.h) return { w: project.width * clip.shape.w, h: project.height * clip.shape.h };
    const more = moreShapeBox(k);
    if (more === 'full') return { w: project.width, h: project.height };
    if (more) return { w: base * more[0], h: base * more[1] };
    return { w: base * (wide ? 0.5 : 0.32), h: base * (tall ? 0.5 : wide ? 0.28 : 0.32) };
  }
  if (clip.type === 'sticker') {
    const k = clip.sticker?.kind;
    if (k === 'progress') return { w: project.width * 0.8, h: base * 0.05 };
    if (k === 'subscribe' || k === 'sale' || k === 'new' || k === 'underline') return { w: base * 0.45, h: base * 0.16 };
    if (k === 'confetti' || k === 'hearts' || k === 'sparkle') return { w: project.width, h: project.height };
    return { w: base * 0.26, h: base * 0.26 };
  }
  return { w: project.width, h: project.height };
}

/** A shape: fill, outline, corner rounding. */
export function drawShape(ctx, shape, w, h) {
  const kind = shape?.kind ?? 'rect';
  const fill = shape?.fill ?? '#ffffff';
  const stroke = shape?.stroke ?? '';
  const lw = (shape?.strokeWidth ?? 0) * Math.min(w, h) / 100;
  ctx.save();
  const m = lw / 2;
  let rule = null;
  switch (kind) {
    case 'rect': ctx.beginPath(); ctx.rect(m, m, w - lw, h - lw); break;
    case 'rounded': roundedRect(ctx, m, m, w - lw, h - lw, Math.min(w, h) * 0.18); break;
    case 'circle': ctx.beginPath(); ctx.arc(w / 2, h / 2, Math.min(w, h) / 2 - m, 0, TAU); break;
    case 'ellipse': ctx.beginPath(); ctx.ellipse(w / 2, h / 2, w / 2 - m, h / 2 - m, 0, 0, TAU); break;
    case 'ring': ctx.beginPath(); ctx.arc(w / 2, h / 2, Math.min(w, h) / 2 - m, 0, TAU); ctx.arc(w / 2, h / 2, Math.min(w, h) * 0.32, 0, TAU, true); break;
    case 'triangle': ctx.beginPath(); ctx.moveTo(w / 2, m); ctx.lineTo(w - m, h - m); ctx.lineTo(m, h - m); ctx.closePath(); break;
    case 'diamond': ctx.beginPath(); ctx.moveTo(w / 2, m); ctx.lineTo(w - m, h / 2); ctx.lineTo(w / 2, h - m); ctx.lineTo(m, h / 2); ctx.closePath(); break;
    case 'star': starPath(ctx, w / 2, h / 2 + h * 0.04, Math.min(w, h) / 2 - m, Math.min(w, h) * 0.2); break;
    case 'burst': starPath(ctx, w / 2, h / 2, Math.min(w, h) / 2 - m, Math.min(w, h) * 0.34, 12); break;
    case 'hexagon': polygon(ctx, w / 2, h / 2, Math.min(w, h) / 2 - m, 6, 0); break;
    case 'pentagon': polygon(ctx, w / 2, h / 2 + h * 0.04, Math.min(w, h) / 2 - m, 5); break;
    case 'heart': heartPath(ctx, m, m, w - lw, h - lw); break;
    case 'arrowRight': case 'arrowLeft': case 'arrowUp': case 'arrowDown': arrowPath(ctx, w, h, kind); break;
    case 'line': ctx.beginPath(); ctx.rect(0, h / 2 - Math.max(2, h * 0.06), w, Math.max(4, h * 0.12)); break;
    case 'plus': ctx.beginPath(); ctx.rect(w * 0.38, h * 0.08, w * 0.24, h * 0.84); ctx.rect(w * 0.08, h * 0.38, w * 0.84, h * 0.24); rule = 'nonzero'; break;
    case 'cross': ctx.translate(w / 2, h / 2); ctx.rotate(Math.PI / 4); ctx.beginPath(); ctx.rect(-w * 0.12, -h * 0.45, w * 0.24, h * 0.9); ctx.rect(-w * 0.45, -h * 0.12, w * 0.9, h * 0.24); ctx.rotate(-Math.PI / 4); ctx.translate(-w / 2, -h / 2); rule = 'nonzero'; break;
    case 'check': ctx.beginPath(); ctx.moveTo(w * 0.08, h * 0.55); ctx.lineTo(w * 0.22, h * 0.4); ctx.lineTo(w * 0.42, h * 0.62); ctx.lineTo(w * 0.8, h * 0.15); ctx.lineTo(w * 0.94, h * 0.3); ctx.lineTo(w * 0.42, h * 0.88); ctx.closePath(); break;
    case 'speech': roundedRect(ctx, m, m, w - lw, h * 0.75, Math.min(w, h) * 0.2); ctx.moveTo(w * 0.25, h * 0.74); ctx.lineTo(w * 0.18, h - m); ctx.lineTo(w * 0.42, h * 0.74); break;
    case 'thought': ctx.beginPath(); ctx.ellipse(w / 2, h * 0.4, w / 2 - m, h * 0.38, 0, 0, TAU); ctx.moveTo(w * 0.25 + h * 0.08, h * 0.85); ctx.arc(w * 0.25, h * 0.85, h * 0.08, 0, TAU); ctx.moveTo(w * 0.15 + h * 0.05, h * 0.96); ctx.arc(w * 0.15, h * 0.96, h * 0.04, 0, TAU); break;
    case 'banner': ctx.beginPath(); ctx.moveTo(0, h * 0.15); ctx.lineTo(w, h * 0.15); ctx.lineTo(w * 0.92, h / 2); ctx.lineTo(w, h * 0.85); ctx.lineTo(0, h * 0.85); ctx.lineTo(w * 0.08, h / 2); ctx.closePath(); break;
    case 'frame': ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.rect(w * 0.04, w * 0.04, w * 0.92, h - w * 0.08); break;
    default: rule = moreShapePath(ctx, kind, w, h, m); if (!rule) { ctx.beginPath(); ctx.rect(0, 0, w, h); }
  }
  if (fill && fill !== 'none') { ctx.fillStyle = fill; ctx.fill(rule ?? 'evenodd'); }
  if (stroke && lw > 0) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.stroke(); }
  ctx.restore();
}

/** A sticker: a small animation, at clip time `t`. */
export function drawSticker(ctx, sticker, w, h, t, d, { emojiFont = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif' } = {}) {
  const kind = sticker?.kind ?? 'like';
  const color = sticker?.color ?? '#e5484d';
  const appear = ease(t / 0.4);
  const s = Math.min(w, h);
  ctx.save();
  const emoji = STICKER_EMOJI[kind] || moreStickerEmoji(kind);
  if (emoji) {
    const bounce = 1 + Math.sin(t * 6) * 0.05;
    ctx.translate(w / 2, h / 2);
    ctx.scale(appear * bounce, appear * bounce);
    ctx.font = `${s * 0.8}px ${emojiFont}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, 0, s * 0.05);
    ctx.restore();
    return;
  }
  if (drawMoreSticker(ctx, sticker, w, h, t, drawShape)) { ctx.restore(); return; }
  switch (kind) {
    case 'subscribe': case 'sale': case 'new': {
      const label = sticker?.label || { subscribe: 'SUBSCRIBE', sale: 'SALE', new: 'NEW' }[kind];
      const pressed = kind === 'subscribe' && t > 1.2 && t < 1.5;
      const bw = w * (0.6 + 0.4 * appear);
      ctx.translate(w / 2, h / 2);
      ctx.scale(pressed ? 0.94 : 1, pressed ? 0.94 : 1);
      roundedRect(ctx, -bw / 2, -h / 2, bw, h, h * 0.22);
      ctx.fillStyle = kind === 'subscribe' && t > 1.4 ? '#6b7280' : color;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${h * 0.42}px "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.globalAlpha = appear;
      ctx.fillText(kind === 'subscribe' && t > 1.4 ? (sticker?.done || 'SUBSCRIBED') : label, 0, 2);
      if (kind === 'subscribe' && t > 0.6 && t < 1.6) {
        const k = Math.min(1, (t - 0.6) / 0.6);
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 2;
        const cx = bw * 0.6 * (1 - k) + bw * 0.1;
        const cy = h * 0.9 * (1 - k) + h * 0.1;
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy + h * 0.55); ctx.lineTo(cx + h * 0.15, cy + h * 0.42); ctx.lineTo(cx + h * 0.34, cy + h * 0.4); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      break;
    }
    case 'like': case 'bell': case 'pin': case 'rec': case 'fire': {
      const pulse = 1 + Math.max(0, Math.sin(t * 5)) * 0.12;
      ctx.translate(w / 2, h / 2);
      ctx.scale(appear * pulse, appear * pulse);
      ctx.fillStyle = color;
      if (kind === 'like') { heartPath(ctx, -s * 0.4, -s * 0.38, s * 0.8, s * 0.76); ctx.fill(); }
      if (kind === 'rec') { ctx.globalAlpha = 0.4 + 0.6 * (Math.sin(t * 6) > 0 ? 1 : 0); ctx.beginPath(); ctx.arc(0, 0, s * 0.3, 0, TAU); ctx.fill(); }
      if (kind === 'pin') { ctx.beginPath(); ctx.arc(0, -s * 0.12, s * 0.26, Math.PI * 0.85, Math.PI * 0.15); ctx.lineTo(0, s * 0.42); ctx.closePath(); ctx.fill(); ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, -s * 0.12, s * 0.1, 0, TAU); ctx.fill(); }
      if (kind === 'bell') { ctx.rotate(Math.sin(t * 14) * 0.25 * Math.max(0, 1 - (t % 2))); ctx.beginPath(); ctx.moveTo(-s * 0.3, s * 0.2); ctx.quadraticCurveTo(-s * 0.28, -s * 0.38, 0, -s * 0.38); ctx.quadraticCurveTo(s * 0.28, -s * 0.38, s * 0.3, s * 0.2); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.arc(0, s * 0.28, s * 0.08, 0, TAU); ctx.fill(); }
      if (kind === 'fire') { for (let i = 0; i < 3; i += 1) { ctx.fillStyle = ['#ff3d00', '#ff9100', '#ffea00'][i]; const k = 1 - i * 0.28; const f = Math.sin(t * 9 + i) * 0.04; ctx.beginPath(); ctx.moveTo(0, -s * 0.42 * k); ctx.quadraticCurveTo(s * (0.34 + f) * k, -s * 0.05, s * 0.2 * k, s * 0.3 * k + s * 0.08); ctx.quadraticCurveTo(0, s * 0.45 * k, -s * 0.2 * k, s * 0.3 * k + s * 0.08); ctx.quadraticCurveTo(-s * (0.34 - f) * k, -s * 0.05, 0, -s * 0.42 * k); ctx.fill(); } }
      break;
    }
    case 'arrowBounce': {
      ctx.translate(0, Math.sin(t * 6) * h * 0.08);
      ctx.fillStyle = color;
      ctx.globalAlpha = appear;
      arrowPath(ctx, w, h * 0.7, 'arrowDown');
      ctx.fill();
      break;
    }
    case 'starBurst': {
      ctx.translate(w / 2, h / 2);
      ctx.rotate(t * 0.8);
      ctx.scale(appear, appear);
      ctx.fillStyle = color;
      starPath(ctx, 0, 0, s * 0.48, s * 0.3, 12);
      ctx.fill();
      break;
    }
    case 'circleDraw': case 'underline': {
      const k = ease(t / 0.8);
      ctx.strokeStyle = color;
      ctx.lineWidth = s * 0.06;
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (kind === 'circleDraw') ctx.ellipse(w / 2, h / 2, w * 0.44, h * 0.4, -0.2, -Math.PI / 2, -Math.PI / 2 + TAU * k);
      else { ctx.moveTo(w * 0.05, h * 0.6); for (let x = 0; x <= k; x += 0.02) ctx.lineTo(w * (0.05 + 0.9 * x), h * (0.6 + Math.sin(x * 9) * 0.08)); }
      ctx.stroke();
      break;
    }
    case 'loading': {
      ctx.translate(w / 2, h / 2);
      ctx.rotate(t * 5);
      ctx.strokeStyle = color;
      ctx.lineWidth = s * 0.08;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.36, 0, Math.PI * 1.4);
      ctx.stroke();
      break;
    }
    case 'countdown': {
      const n = Math.max(1, Math.ceil(d - t));
      const f = 1 - ((d - t) % 1);
      ctx.translate(w / 2, h / 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = s * 0.05;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.42, -Math.PI / 2, -Math.PI / 2 + TAU * f);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${s * 0.5}px "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(n), 0, s * 0.03);
      break;
    }
    case 'progress': {
      roundedRect(ctx, 0, 0, w, h, h / 2);
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.fill();
      roundedRect(ctx, 0, 0, Math.max(h, w * Math.min(1, t / Math.max(0.1, d))), h, h / 2);
      ctx.fillStyle = color;
      ctx.fill();
      break;
    }
    case 'sparkle': case 'confetti': case 'hearts': {
      const rand = seeded(kind.length * 977);
      const count = kind === 'confetti' ? 70 : 26;
      const colors = ['#f43f5e', '#22c55e', '#3b82f6', '#facc15', '#a855f7', '#ffffff'];
      for (let i = 0; i < count; i += 1) {
        const x0 = rand() * w;
        const speed = 0.15 + rand() * 0.35;
        const phase = rand();
        const life = (t * speed + phase) % 1;
        const size = s * (0.012 + rand() * 0.025);
        ctx.save();
        if (kind === 'confetti') {
          ctx.translate(x0 + Math.sin(t * 2 + i) * w * 0.02, life * (h + 40) - 20);
          ctx.rotate(t * 3 + i);
          ctx.fillStyle = colors[i % colors.length];
          ctx.fillRect(-size, -size / 2, size * 2, size);
        } else if (kind === 'hearts') {
          ctx.globalAlpha = 1 - life;
          ctx.fillStyle = color;
          heartPath(ctx, x0, h - life * h * 0.9, size * 3, size * 3);
          ctx.fill();
        } else {
          ctx.globalAlpha = Math.sin(life * Math.PI);
          ctx.fillStyle = i % 3 ? '#fff6c4' : color;
          starPath(ctx, x0, rand() * h, size * 2, size * 0.6, 4);
          ctx.fill();
        }
        ctx.restore();
      }
      break;
    }
    default: break;
  }
  ctx.restore();
}

const lerpColor = (a, b, k) => {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const c = [16, 8, 0].map((s) => Math.round(((pa >> s) & 255) * (1 - k) + ((pb >> s) & 255) * k));
  return `rgb(${c.join(',')})`;
};

/** A generated background or overlay over the whole box at clip time `t`. */
export function drawGenerator(ctx, gen, w, h, t) {
  // A generator's own pace (presets-backgrounds.js: slow and fast versions, custom backgrounds).
  if (Number.isFinite(gen?.speed)) t *= gen.speed;
  const colors = gen?.colors?.length ? gen.colors : ['#000000'];
  const [c0, c1 = c0, c2 = c1] = colors;
  const rand = seeded(1234);
  ctx.save();
  switch (gen?.kind) {
    case 'solid': ctx.fillStyle = c0; ctx.fillRect(0, 0, w, h); break;
    case 'linear': case 'radial': {
      let g;
      if (gen.kind === 'radial') g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
      else {
        const a = ((gen.angle ?? 135) * Math.PI) / 180;
        const r = Math.hypot(w, h) / 2;
        g = ctx.createLinearGradient(w / 2 - Math.cos(a) * r, h / 2 - Math.sin(a) * r, w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r);
      }
      g.addColorStop(0, c0);
      g.addColorStop(1, c1);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      break;
    }
    case 'flow': {
      const k = (Math.sin(t * 0.6) + 1) / 2;
      const a = t * 0.3;
      const r = Math.hypot(w, h) / 2;
      const g = ctx.createLinearGradient(w / 2 - Math.cos(a) * r, h / 2 - Math.sin(a) * r, w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r);
      g.addColorStop(0, lerpColor(c0, c1, k));
      g.addColorStop(0.5, lerpColor(c1, c2, k));
      g.addColorStop(1, lerpColor(c2, c0, k));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      break;
    }
    case 'aurora': case 'waves': {
      ctx.fillStyle = c0;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 4; i += 1) {
        ctx.beginPath();
        const base = h * (0.35 + i * 0.12);
        ctx.moveTo(0, h);
        for (let x = 0; x <= w; x += w / 48) ctx.lineTo(x, base + Math.sin(x / w * 6 + t * (0.6 + i * 0.2) + i) * h * 0.08);
        ctx.lineTo(w, h);
        ctx.closePath();
        const g = ctx.createLinearGradient(0, base - h * 0.2, 0, h);
        g.addColorStop(0, i % 2 ? `${c2}88` : `${c1}88`);
        g.addColorStop(1, `${c0}00`);
        ctx.fillStyle = g;
        ctx.fill();
      }
      break;
    }
    case 'bokeh': case 'bubbles': case 'particles': case 'stars': case 'snow': case 'rain': case 'dust': {
      if (!['snow', 'rain', 'dust'].includes(gen.kind)) { ctx.fillStyle = c0; ctx.fillRect(0, 0, w, h); }
      const count = { bokeh: 34, bubbles: 40, particles: 90, stars: 220, snow: 140, rain: 160, dust: 40 }[gen.kind];
      for (let i = 0; i < count; i += 1) {
        const x0 = rand() * w;
        const y0 = rand() * h;
        const sp = 0.3 + rand();
        const r = Math.min(w, h) * ({ bokeh: 0.02 + rand() * 0.06, bubbles: 0.006 + rand() * 0.03, particles: 0.002 + rand() * 0.004, stars: 0.0008 + rand() * 0.002, snow: 0.002 + rand() * 0.004, rain: 0.001, dust: 0.0008 + rand() * 0.002 }[gen.kind]);
        let x = x0;
        let y = y0;
        if (gen.kind === 'bokeh') { x = x0 + Math.sin(t * 0.3 * sp + i) * w * 0.03; y = y0 + Math.cos(t * 0.25 * sp + i) * h * 0.03; ctx.globalAlpha = 0.18 + 0.2 * Math.sin(t + i); ctx.fillStyle = i % 2 ? c1 : c2; }
        if (gen.kind === 'bubbles') { y = (y0 - t * h * 0.08 * sp + h * 10) % (h + r * 2); x = x0 + Math.sin(t + i) * r * 2; ctx.globalAlpha = 0.5; ctx.strokeStyle = c1; ctx.lineWidth = Math.max(1, r * 0.15); }
        if (gen.kind === 'particles') { x = (x0 + t * w * 0.02 * sp) % w; y = (y0 + Math.sin(t * sp + i) * h * 0.02); ctx.globalAlpha = 0.6 + 0.4 * Math.sin(t * 2 + i); ctx.fillStyle = c1; }
        if (gen.kind === 'stars') { const z = ((t * 0.15 * sp + rand()) % 1); x = w / 2 + (x0 - w / 2) * (0.3 + z * 1.6); y = h / 2 + (y0 - h / 2) * (0.3 + z * 1.6); ctx.globalAlpha = z; ctx.fillStyle = c1; }
        if (gen.kind === 'snow') { y = (y0 + t * h * 0.06 * sp) % h; x = x0 + Math.sin(t * sp + i) * w * 0.01; ctx.globalAlpha = 0.85; ctx.fillStyle = c0; }
        if (gen.kind === 'rain') { y = (y0 + t * h * 1.2 * sp) % h; ctx.globalAlpha = 0.5; ctx.strokeStyle = c0; ctx.lineWidth = Math.max(1, w / 900); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - w * 0.004, y + h * 0.04); ctx.stroke(); continue; }
        if (gen.kind === 'dust') { if (rand() > 0.35 + 0.3 * Math.sin(t * 7 + i)) continue; ctx.globalAlpha = 0.5; ctx.fillStyle = c0; x = (x0 + Math.floor(t * 12) * 97) % w; y = (y0 + Math.floor(t * 12) * 53) % h; }
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        if (gen.kind === 'bubbles') ctx.stroke(); else ctx.fill();
      }
      break;
    }
    case 'stripes': {
      ctx.fillStyle = c1;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = c0;
      const size = Math.min(w, h) / 8;
      const off = (t * size) % (size * 2);
      ctx.translate(w / 2, h / 2);
      ctx.rotate(-Math.PI / 4);
      for (let x = -Math.hypot(w, h); x < Math.hypot(w, h); x += size * 2) ctx.fillRect(x + off, -Math.hypot(w, h), size, Math.hypot(w, h) * 2);
      break;
    }
    case 'grid': {
      ctx.fillStyle = c0;
      ctx.fillRect(0, 0, w, h);
      const horizon = h * 0.45;
      const sky = ctx.createLinearGradient(0, 0, 0, horizon);
      sky.addColorStop(0, c0);
      sky.addColorStop(1, c1);
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, horizon);
      ctx.fillStyle = '#ffd319';
      ctx.beginPath();
      ctx.arc(w / 2, horizon, Math.min(w, h) * 0.18, Math.PI, 0);
      ctx.fill();
      ctx.strokeStyle = c2;
      ctx.lineWidth = Math.max(1, h / 300);
      for (let i = -12; i <= 12; i += 1) { ctx.beginPath(); ctx.moveTo(w / 2 + i * w * 0.02, horizon); ctx.lineTo(w / 2 + i * w * 0.2, h); ctx.stroke(); }
      for (let i = 0; i < 14; i += 1) { const k = ((i + (t * 0.8) % 1) / 14) ** 2; const y = horizon + k * (h - horizon); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
      break;
    }
    case 'confetti': {
      ctx.fillStyle = '#111827';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 120; i += 1) {
        const x = rand() * w;
        const y = (rand() * h + t * h * 0.15 * (0.4 + rand())) % h;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(t * 2 + i);
        ctx.fillStyle = colors[1 + (i % (colors.length - 1))];
        ctx.fillRect(-w * 0.006, -w * 0.003, w * 0.012, w * 0.006);
        ctx.restore();
      }
      break;
    }
    case 'rays': {
      const g = ctx.createRadialGradient(w / 2, h * 1.1, 0, w / 2, h * 1.1, Math.hypot(w, h));
      g.addColorStop(0, c1);
      g.addColorStop(1, c0);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.translate(w / 2, h * 1.1);
      ctx.rotate(t * 0.1);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      for (let i = 0; i < 18; i += 1) { ctx.rotate(TAU / 18); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-w * 0.08, -Math.hypot(w, h)); ctx.lineTo(w * 0.08, -Math.hypot(w, h)); ctx.closePath(); ctx.fill(); }
      break;
    }
    case 'noise': {
      const cell = Math.max(2, Math.round(Math.min(w, h) / 160));
      const r2 = seeded(Math.floor(t * 24) + 7);
      for (let y = 0; y < h; y += cell) for (let x = 0; x < w; x += cell) { const v = Math.floor(r2() * 255); ctx.fillStyle = `rgb(${v},${v},${v})`; ctx.fillRect(x, y, cell, cell); }
      break;
    }
    case 'vignette': {
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.hypot(w, h) / 2);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, c0);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      break;
    }
    case 'letterbox': ctx.fillStyle = c0; ctx.fillRect(0, 0, w, h * 0.12); ctx.fillRect(0, h * 0.88, w, h * 0.12); break;
    case 'border': ctx.strokeStyle = c0; ctx.lineWidth = Math.min(w, h) * 0.03; ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth); break;
    case 'lightLeak': {
      ctx.globalCompositeOperation = 'screen';
      const x = w * (0.2 + 0.6 * (Math.sin(t * 0.5) + 1) / 2);
      const g = ctx.createRadialGradient(x, h * 0.2, 0, x, h * 0.2, w * 0.7);
      g.addColorStop(0, `${c0}aa`);
      g.addColorStop(0.5, `${c1}44`);
      g.addColorStop(1, `${c1}00`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      break;
    }
    case 'camcorder': {
      const m = Math.min(w, h) * 0.06;
      const l = Math.min(w, h) * 0.08;
      ctx.strokeStyle = c0;
      ctx.lineWidth = Math.max(2, Math.min(w, h) / 200);
      for (const [x, y, dx, dy] of [[m, m, 1, 1], [w - m, m, -1, 1], [m, h - m, 1, -1], [w - m, h - m, -1, -1]]) { ctx.beginPath(); ctx.moveTo(x, y + dy * l); ctx.lineTo(x, y); ctx.lineTo(x + dx * l, y); ctx.stroke(); }
      if (Math.floor(t * 2) % 2 === 0) { ctx.fillStyle = c1; ctx.beginPath(); ctx.arc(m * 1.8, m * 1.8, m * 0.25, 0, TAU); ctx.fill(); }
      ctx.fillStyle = c0;
      ctx.font = `600 ${m * 0.5}px monospace`;
      ctx.fillText('REC', m * 2.3, m * 1.95);
      const secs = Math.floor(t);
      ctx.fillText(`00:${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`, w - m * 5, h - m * 1.6);
      break;
    }
    default: if (!drawExtraGenerator(ctx, gen, w, h, t)) { ctx.fillStyle = c0; ctx.fillRect(0, 0, w, h); }
  }
  ctx.restore();
}
