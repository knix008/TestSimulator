// The model's raw outputs → detections on the picture, for every task and both output layouts
// (models.js). Follows Ultralytics: confidence filter, class-aware NMS (classic layout only),
// at most `maxDet` results, boxes mapped back through the letterbox and clipped to the picture.
import { toSource } from './preprocess.js';

export const DEFAULT_OPTIONS = { conf: 0.25, iou: 0.7, maxDet: 300, agnostic: false, classes: null, maskThreshold: 0.5 };

const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/** Intersection over union of two corner boxes. */
export function iou(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  const union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
  return union > 0 ? inter / union : 0;
}

/** Covariance of a rotated box (Ultralytics _get_covariance_matrix). */
function covariance(w, h, angle) {
  const a = (w * w) / 12;
  const b = (h * h) / 12;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [a * cos * cos + b * sin * sin, a * sin * sin + b * cos * cos, (a - b) * cos * sin];
}

/** Probabilistic IoU of two rotated boxes [cx, cy, w, h, angle] (Ultralytics probiou, used for OBB NMS). */
export function probiou(p, q, eps = 1e-7) {
  const [a1, b1, c1] = covariance(p[2], p[3], p[4]);
  const [a2, b2, c2] = covariance(q[2], q[3], q[4]);
  const dx = p[0] - q[0];
  const dy = p[1] - q[1];
  const den = (a1 + a2) * (b1 + b2) - (c1 + c2) ** 2 + eps;
  const t1 = (((a1 + a2) * dy * dy + (b1 + b2) * dx * dx) / den) * 0.25;
  const t2 = (((c1 + c2) * -dx * dy) / den) * 0.5;
  const det1 = Math.max(0, a1 * b1 - c1 * c1);
  const det2 = Math.max(0, a2 * b2 - c2 * c2);
  const t3 = Math.log(((a1 + a2) * (b1 + b2) - (c1 + c2) ** 2) / (4 * Math.sqrt(det1 * det2) + eps) + eps) * 0.5;
  const bd = Math.min(Math.max(t1 + t2 + t3, eps), 100);
  const hd = Math.sqrt(1 - Math.exp(-bd) + eps);
  return 1 - hd;
}

/**
 * Greedy NMS over candidates sorted by score. `overlap(a, b)` measures two candidates; candidates of
 * different classes never suppress each other unless `agnostic`.
 */
export function nms(cands, threshold, maxDet, agnostic, overlap) {
  const sorted = cands.slice().sort((a, b) => b.score - a.score).slice(0, 30000);
  const keep = [];
  const removed = new Uint8Array(sorted.length);
  for (let i = 0; i < sorted.length && keep.length < maxDet; i += 1) {
    if (removed[i]) continue;
    const a = sorted[i];
    keep.push(a);
    for (let j = i + 1; j < sorted.length; j += 1) {
      if (removed[j]) continue;
      const b = sorted[j];
      if (!agnostic && a.cls !== b.cls) continue;
      if (overlap(a, b) > threshold) removed[j] = 1;
    }
  }
  return keep;
}

/** Wide boxes stay wide: w ≥ h, the angle in [0, π) (Ultralytics regularize_rboxes). */
export function regularizeRbox(cx, cy, w, h, angle) {
  // Python's modulo (never negative), as the reference uses.
  const pmod = (a, m) => ((a % m) + m) % m;
  const swap = pmod(angle, Math.PI) >= Math.PI / 2;
  return [cx, cy, swap ? h : w, swap ? w : h, pmod(angle, Math.PI / 2)];
}

/** The four corners of a rotated box. */
export function rboxCorners(cx, cy, w, h, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const vx = [(w / 2) * cos, (w / 2) * sin];
  const vy = [(-h / 2) * sin, (h / 2) * cos];
  return [
    [cx + vx[0] + vy[0], cy + vx[1] + vy[1]],
    [cx + vx[0] - vy[0], cy + vx[1] - vy[1]],
    [cx - vx[0] - vy[0], cy - vx[1] - vy[1]],
    [cx - vx[0] + vy[0], cy - vx[1] + vy[1]],
  ];
}

const clip = (v, max) => Math.max(0, Math.min(max, v));

function mapBox(g, x1, y1, x2, y2) {
  const [a, b] = toSource(g, x1, y1);
  const [c, d] = toSource(g, x2, y2);
  return [clip(a, g.srcW), clip(b, g.srcH), clip(c, g.srcW), clip(d, g.srcH)];
}

function softmaxIfNeeded(values) {
  let sum = 0;
  let inRange = true;
  for (const v of values) { sum += v; if (v < 0 || v > 1) inRange = false; }
  if (inRange && Math.abs(sum - 1) < 0.02) return Float32Array.from(values);
  const max = Math.max(...values);
  const e = values.map((v) => Math.exp(v - max));
  const s = e.reduce((a, b) => a + b, 0);
  return Float32Array.from(e, (v) => v / s);
}

/** Classification: probabilities and the five best classes. */
export function decodeClassify(output, model, { topK = 5 } = {}) {
  const probs = softmaxIfNeeded(Array.from(output.data.subarray(0, output.dims[1] ?? output.data.length)));
  const order = Array.from(probs.keys()).sort((a, b) => probs[b] - probs[a]).slice(0, topK);
  return { task: 'classify', probs, top: order.map((cls) => ({ cls, name: model.names[cls] ?? `class${cls}`, score: probs[cls] })), detections: [] };
}

/**
 * Rows of candidates from the output, in the model's input coordinates.
 * Each: { cls, score, box:[x1,y1,x2,y2] | rbox:[cx,cy,w,h,a], extra: index into the row data }.
 */
function candidates(output, model, opt) {
  const { task, layout, nc } = model;
  // null: every class; a list (empty after "Deselect all"): only those.
  const allowed = Array.isArray(opt.classes) ? new Set(opt.classes) : null;
  const d = output.data;
  const out = [];
  if (layout === 'end2end') {
    const rows = output.dims[1];
    const width = output.dims[2];
    for (let i = 0; i < rows; i += 1) {
      const o = i * width;
      const score = d[o + 4];
      if (!(score > opt.conf)) continue;
      const cls = Math.round(d[o + 5]);
      if (allowed && !allowed.has(cls)) continue;
      if (task === 'obb') out.push({ cls, score, rbox: [d[o], d[o + 1], d[o + 2], d[o + 3], d[o + 6]], row: o, width });
      else out.push({ cls, score, box: [d[o], d[o + 1], d[o + 2], d[o + 3]], row: o, width, extraAt: o + 6 });
    }
    return out;
  }
  // classic: channels × anchors
  const channels = output.dims[1];
  const anchors = output.dims[2];
  const classCount = task === 'pose' ? Math.max(1, channels - 4 - model.kptShape[0] * model.kptShape[1]) : task === 'segment' ? channels - 4 - model.maskChannels : task === 'obb' ? channels - 5 : channels - 4;
  const ncUsed = Math.min(nc || classCount, classCount);
  for (let a = 0; a < anchors; a += 1) {
    let best = -1;
    let score = -Infinity;
    for (let c = 0; c < ncUsed; c += 1) {
      const v = d[(4 + c) * anchors + a];
      if (v > score) { score = v; best = c; }
    }
    if (!(score > opt.conf)) continue;
    if (allowed && !allowed.has(best)) continue;
    const cx = d[a];
    const cy = d[anchors + a];
    const w = d[2 * anchors + a];
    const h = d[3 * anchors + a];
    if (task === 'obb') out.push({ cls: best, score, rbox: [cx, cy, w, h, d[(4 + classCount) * anchors + a]], anchor: a, anchors, extraAt: 4 + classCount });
    else out.push({ cls: best, score, box: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], anchor: a, anchors, extraAt: 4 + classCount });
  }
  return out;
}

/** The extra values of one candidate (mask coefficients, keypoints), in either layout. */
function extras(output, cand, count) {
  const v = new Float32Array(count);
  if (cand.row != null) for (let i = 0; i < count; i += 1) v[i] = output.data[cand.extraAt + i];
  else for (let i = 0; i < count; i += 1) v[i] = output.data[(cand.extraAt + i) * cand.anchors + cand.anchor];
  return v;
}

/**
 * The mask of one detection on the prototype grid, made the way Ultralytics' process_mask does:
 * logits = coefficients · prototypes; the cells outside the box (crop_mask, on the grid) set to 0; later
 * upsampled bilinearly and kept where > 0. The logits of the box's cells (one cell of zeros around them)
 * are kept for that; `data` (0–255, sigmoid) is for drawing.
 */
function decodeMask(protos, coefs, box, model) {
  const [, nm, mh, mw] = protos.dims;
  const [ih, iw] = model.imgsz;
  const sx = mw / iw;
  const sy = mh / ih;
  const [bx1, by1, bx2, by2] = [box[0] * sx, box[1] * sy, box[2] * sx, box[3] * sy];
  // crop_mask keeps cell c where bx1 <= c < bx2; one cell more on every side reads as 0.
  const x0 = Math.max(0, Math.ceil(bx1) - 1);
  const y0 = Math.max(0, Math.ceil(by1) - 1);
  const x1 = Math.min(mw, Math.ceil(bx2) + 1);
  const y1 = Math.min(mh, Math.ceil(by2) + 1);
  const w = Math.max(0, x1 - x0);
  const h = Math.max(0, y1 - y0);
  const logits = new Float32Array(w * h);
  const data = new Uint8ClampedArray(w * h);
  const plane = mh * mw;
  const p = protos.data;
  for (let y = 0; y < h; y += 1) {
    const gy = y0 + y;
    if (gy < by1 || gy >= by2) continue;
    for (let x = 0; x < w; x += 1) {
      const gx = x0 + x;
      if (gx < bx1 || gx >= bx2) continue;
      const idx = gy * mw + gx;
      let s = 0;
      for (let k = 0; k < nm; k += 1) s += coefs[k] * p[k * plane + idx];
      logits[y * w + x] = s;
      data[y * w + x] = Math.round(sigmoid(s) * 255);
    }
  }
  return { x0, y0, w, h, gridW: mw, gridH: mh, scaleX: sx, scaleY: sy, inputBox: box.slice(), data, logits };
}

/**
 * Mask value (0–1) at a point of the model input: the logits upsampled bilinearly (align_corners=False,
 * clamped at the grid's edges) like Ultralytics, then the sigmoid; > 0.5 is the object.
 */
export function maskValueAtInput(mask, ix, iy) {
  const gx = (ix + 0.5) * mask.scaleX - 0.5;
  const gy = (iy + 0.5) * mask.scaleY - 0.5;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const at = (x, y) => {
    const lx = Math.min(mask.gridW - 1, Math.max(0, x)) - mask.x0;
    const ly = Math.min(mask.gridH - 1, Math.max(0, y)) - mask.y0;
    return lx < 0 || ly < 0 || lx >= mask.w || ly >= mask.h ? 0 : mask.logits[ly * mask.w + lx];
  };
  const v = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  return v === 0 ? 0 : sigmoid(v);
}

/** Pixels of the mask in the model input (what Ultralytics counts in Results.masks.data). */
export function maskAreaInput(mask, threshold = 0.5) {
  let n = 0;
  // The kept cells (with their ring of zeros) in input pixels: nothing outside can be above 0.
  const left = Math.max(0, Math.floor(mask.x0 / mask.scaleX));
  const top = Math.max(0, Math.floor(mask.y0 / mask.scaleY));
  const right = Math.ceil((mask.x0 + mask.w) / mask.scaleX);
  const bottom = Math.ceil((mask.y0 + mask.h) / mask.scaleY);
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) if (maskValueAtInput(mask, x, y) > threshold) n += 1;
  }
  return n;
}

/** The mask on the picture: one byte per pixel (1 = object), for statistics and exports. */
export function maskBitmap(mask, geometry, threshold = 0.5) {
  const { srcW, srcH, r, left, top } = geometry;
  const out = new Uint8Array(srcW * srcH);
  for (let y = 0; y < srcH; y += 1) {
    for (let x = 0; x < srcW; x += 1) if (maskValueAtInput(mask, x * r + left + r / 2 - 0.5, y * r + top + r / 2 - 0.5) > threshold) out[y * srcW + x] = 1;
  }
  return out;
}

/**
 * Decodes the outputs of one run.
 * @param outputs  [{ data: Float32Array, dims: number[] }] in the model's output order
 * @param model    describeModel() result
 * @param geometry prepareInput() geometry
 * @returns {{ task, detections: object[], top?: object[], probs?: Float32Array }}
 */
export function decode(outputs, model, geometry, options = {}) {
  const opt = { ...DEFAULT_OPTIONS, ...options };
  if (model.task === 'classify') return decodeClassify(outputs[0], model);
  const out0 = outputs[0];
  let cands = candidates(out0, model, opt);
  if (model.layout === 'classic') {
    cands = model.task === 'obb'
      ? nms(cands, opt.iou, opt.maxDet, opt.agnostic, (a, b) => probiou(a.rbox, b.rbox))
      : nms(cands, opt.iou, opt.maxDet, opt.agnostic, (a, b) => iou(a.box, b.box));
  } else {
    cands.sort((a, b) => b.score - a.score);
    cands = cands.slice(0, opt.maxDet);
  }
  const names = model.names;
  const detections = cands.map((c) => {
    const det = { cls: c.cls, name: names[c.cls] ?? `class${c.cls}`, score: c.score };
    if (model.task === 'obb') {
      const [cx, cy, w, h, angle] = c.rbox;
      const [sx, sy] = toSource(geometry, cx, cy);
      const rb = { cx: sx, cy: sy, w: w / geometry.r, h: h / geometry.r, angle };
      det.obb = rb;
      det.points = rboxCorners(rb.cx, rb.cy, rb.w, rb.h, rb.angle);
      const xs = det.points.map((p) => p[0]);
      const ys = det.points.map((p) => p[1]);
      det.box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      return det;
    }
    det.box = mapBox(geometry, ...c.box);
    if (model.task === 'pose') {
      const [k, nd] = model.kptShape;
      const v = extras(out0, c, k * nd);
      det.keypoints = [];
      for (let i = 0; i < k; i += 1) {
        const [x, y] = toSource(geometry, v[i * nd], v[i * nd + 1]);
        det.keypoints.push([x, y, nd > 2 ? v[i * nd + 2] : 1]);
      }
    } else if (model.task === 'segment' && outputs[1]) {
      const coefs = extras(out0, c, model.maskChannels);
      det.mask = decodeMask(outputs[1], coefs, c.box, model);
    }
    return det;
  });
  return { task: model.task, detections };
}
