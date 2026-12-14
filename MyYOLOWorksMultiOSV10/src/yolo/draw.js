// Draws results over a picture on a 2D canvas: boxes with labels, masks, keypoints and their skeleton,
// rotated boxes, track numbers and trails, the counting line and zone. Colours follow Ultralytics.
import { POSE_SKELETON } from './models.js';

export const PALETTE = ['#042AFF', '#0BDBEB', '#F3F3F3', '#00DFB7', '#111F68', '#FF6FDD', '#FF444F', '#CCED00', '#00F344', '#BD00FF', '#00B4FF', '#DD00BA', '#00FFFF', '#26C000', '#01FFB3', '#7D24FF', '#7B0068', '#FF1B6C', '#FC6D2F', '#A2FF0B'];
const POSE_PALETTE = ['#FF8000', '#FF9933', '#FFB266', '#E6E600', '#FF99FF', '#99CCFF', '#FF66FF', '#FF33FF', '#66B2FF', '#3399FF', '#FF9999', '#FF6666', '#FF3333', '#99FF99', '#66FF66', '#33FF33', '#00FF00', '#0000FF', '#FF0000', '#FFFFFF'];
const KPT_COLORS = [16, 16, 16, 16, 16, 0, 0, 0, 0, 0, 0, 9, 9, 9, 9, 9, 9];
const LIMB_COLORS = [9, 9, 9, 9, 7, 7, 7, 0, 0, 0, 0, 0, 16, 16, 16, 16, 16, 16, 16];

export const classColor = (cls) => PALETTE[((cls % PALETTE.length) + PALETTE.length) % PALETTE.length];

const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
/** Black or white text on a colour, whichever reads better. */
const textOn = (hex) => { const [r, g, b] = rgb(hex); return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#000' : '#fff'; };

export const DRAW_DEFAULTS = { highlight: -1, boxes: true, labels: true, scores: true, masks: true, keypoints: true, skeleton: true, tracks: true, trails: true, lineWidth: 0, fontSize: 0, maskOpacity: 0.45, kptThreshold: 0.5, hidden: null };

/** A label tag at (x, y): above the box when there is room, inside otherwise. */
function tag(ctx, text, x, y, color, size, maxX) {
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  const w = ctx.measureText(text).width + size * 0.6;
  const h = size * 1.35;
  const above = y - h >= 0;
  const ty = above ? y - h : y;
  const tx = Math.min(Math.max(0, x), Math.max(0, maxX - w));
  ctx.fillStyle = color;
  ctx.fillRect(tx, ty, w, h);
  ctx.fillStyle = textOn(color);
  ctx.textBaseline = 'middle';
  ctx.fillText(text, tx + size * 0.3, ty + h / 2 + 0.5);
}

/** The mask of one detection drawn in its colour (a small canvas stretched over the picture). */
function drawMask(ctx, mask, geometry, color, opacity) {
  if (!mask.w || !mask.h) return;
  const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(mask.w, mask.h) : Object.assign(document.createElement('canvas'), { width: mask.w, height: mask.h });
  const g = c.getContext('2d');
  const img = g.createImageData(mask.w, mask.h);
  const [r, gg, b] = rgb(color);
  for (let i = 0; i < mask.data.length; i += 1) {
    // Soft edge around the 0.5 threshold.
    const v = mask.data[i] / 255;
    const a = Math.max(0, Math.min(1, (v - 0.4) / 0.2));
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = gg;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = Math.round(a * 255 * opacity);
  }
  g.putImageData(img, 0, 0);
  // Grid cells → model input → picture.
  const cell = 1 / mask.scaleX;
  const x = (mask.x0 * cell - geometry.left) / geometry.r;
  const y = (mask.y0 / mask.scaleY - geometry.top) / geometry.r;
  const w = (mask.w * cell) / geometry.r;
  const h = (mask.h / mask.scaleY) / geometry.r;
  const [bx1, by1, bx2, by2] = mask.inputBox.map((v, i) => (i % 2 === 0 ? (v - geometry.left) / geometry.r : (v - geometry.top) / geometry.r));
  ctx.save();
  ctx.beginPath();
  ctx.rect(bx1, by1, bx2 - bx1, by2 - by1);
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(c, x, y, w, h);
  ctx.restore();
}

/**
 * Draws a result onto `ctx`, whose coordinates are the picture's pixels.
 * @param result   decode() result (detections with box / mask / keypoints / obb, trackId)
 * @param geometry prepareInput() geometry (masks need it)
 * @param extra    tracks, line, zone, counts
 */
export function drawResult(ctx, result, geometry, options = {}, extra = {}) {
  const o = { ...DRAW_DEFAULTS, ...options };
  const W = geometry.srcW;
  const H = geometry.srcH;
  const lw = o.lineWidth || Math.max(2, Math.round((W + H) / 2 * 0.003));
  const fs = o.fontSize || Math.max(12, Math.round(lw * 5.5));
  const dets = (result?.detections ?? []).filter((d) => !o.hidden || !o.hidden.has(d.cls));
  if (o.masks) for (const d of dets) if (d.mask) drawMask(ctx, d.mask, geometry, classColor(d.cls), o.maskOpacity);
  if (o.trails && extra.tracks) {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1, lw * 0.8);
    for (const t of extra.tracks) if (trailShown(t)) {
      ctx.strokeStyle = classColor(t.cls);
      // Older parts fade: the newest end is the object's way just now.
      const n = t.trail.length;
      for (let i = 1; i < n; i++) {
        ctx.globalAlpha = 0.15 + 0.7 * (i / (n - 1));
        ctx.beginPath();
        ctx.moveTo(t.trail[i - 1][0], t.trail[i - 1][1]);
        ctx.lineTo(t.trail[i][0], t.trail[i][1]);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  for (const d of dets) {
    const color = classColor(d.cls);
    ctx.lineWidth = lw;
    ctx.strokeStyle = color;
    if (o.boxes) {
      if (d.points) {
        ctx.beginPath();
        d.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.stroke();
      } else {
        const [x1, y1, x2, y2] = d.box;
        ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
      }
    }
    if (o.keypoints && d.keypoints) drawKeypoints(ctx, d.keypoints, lw, o);
    if (o.labels) {
      const parts = [];
      if (o.tracks && d.trackId != null) parts.push(`#${d.trackId}`);
      parts.push(d.name);
      if (o.scores) parts.push(d.score.toFixed(2));
      const [x1, y1] = d.points ? d.points.reduce((m, p) => (p[1] < m[1] ? p : m), d.points[0]) : d.box;
      tag(ctx, parts.join(' '), x1 - lw / 2, y1 - lw / 2, color, fs, W);
    }
  }
  // The detection picked in the results list: a white halo around it.
  const picked = o.highlight >= 0 ? result?.detections?.[o.highlight] : null;
  if (picked) {
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = lw * 3;
    ctx.lineWidth = lw * 2;
    if (picked.points) {
      ctx.beginPath();
      picked.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.stroke();
    } else if (picked.box) {
      const [x1, y1, x2, y2] = picked.box;
      ctx.strokeRect(x1 - lw, y1 - lw, x2 - x1 + lw * 2, y2 - y1 + lw * 2);
    }
    ctx.restore();
  }
  if (extra.zone?.length > 2) {
    ctx.fillStyle = 'rgba(255, 200, 0, 0.15)';
    ctx.strokeStyle = '#ffc800';
    ctx.lineWidth = lw;
    ctx.beginPath();
    extra.zone.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  if (extra.line) {
    const [x1, y1, x2, y2] = extra.line;
    ctx.strokeStyle = '#ff2d55';
    ctx.lineWidth = lw * 1.5;
    ctx.setLineDash([lw * 4, lw * 2]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);
    if (extra.counts) tag(ctx, `IN ${extra.counts.in}  OUT ${extra.counts.out}`, Math.min(x1, x2), Math.min(y1, y2), '#ff2d55', fs * 1.1, W);
  }
  return { lineWidth: lw, fontSize: fs };
}

/** A trail worth drawing: a track seen a few times (not one flicker of noise) that has moved more than
 *  its box shakes (half its smaller side); a still object or a noise box draws none. */
export function trailShown(t) {
  if (!t.trail || t.trail.length < 3 || (t.hits ?? 0) < 3) return false;
  const xs = t.trail.map((p) => p[0]);
  const ys = t.trail.map((p) => p[1]);
  const moved = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const [x1, y1, x2, y2] = t.box ?? [0, 0, 0, 0];
  return moved >= Math.min(x2 - x1, y2 - y1) * 0.5;
}

function drawKeypoints(ctx, kpts, lw, o) {
  const visible = (k) => k[2] >= o.kptThreshold && k[0] > 0 && k[1] > 0;
  if (o.skeleton && kpts.length === 17) {
    POSE_SKELETON.forEach(([a, b], i) => {
      const p = kpts[a - 1];
      const q = kpts[b - 1];
      if (!visible(p) || !visible(q)) return;
      ctx.strokeStyle = POSE_PALETTE[LIMB_COLORS[i]];
      ctx.lineWidth = Math.max(1, lw * 0.9);
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(q[0], q[1]);
      ctx.stroke();
    });
  }
  const r = Math.max(2, lw * 1.4);
  kpts.forEach((k, i) => {
    if (!visible(k)) return;
    ctx.fillStyle = kpts.length === 17 ? POSE_PALETTE[KPT_COLORS[i]] : PALETTE[i % PALETTE.length];
    ctx.beginPath();
    ctx.arc(k[0], k[1], r, 0, Math.PI * 2);
    ctx.fill();
  });
}

/** True labels (validation view): dashed outlines in the class colour. */
export function drawLabels(ctx, labels, W, H) {
  const lw = Math.max(2, Math.round((W + H) / 2 * 0.003));
  ctx.setLineDash([lw * 3, lw * 2]);
  ctx.lineWidth = lw;
  for (const l of labels) {
    ctx.strokeStyle = classColor(l.cls);
    const pts = l.points ?? l.polygon;
    if (pts) {
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.stroke();
    } else {
      const [x1, y1, x2, y2] = l.box;
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    }
  }
  ctx.setLineDash([]);
}
