// Validation metrics as Ultralytics computes them: predictions matched to the labels at ten IoU
// thresholds (0.50 … 0.95), average precision per class from the precision–recall curve (101-point
// interpolation), precision and recall where the mean F1 is highest, and a confusion matrix.
// Boxes are compared by IoU, rotated boxes by probabilistic IoU, keypoints by OKS, masks by mask IoU.
import { iou, probiou } from './postprocess.js';

export const IOU_THRESHOLDS = Array.from({ length: 10 }, (_, i) => 0.5 + i * 0.05);

/** COCO keypoint sigmas (17 points); other skeletons use 1/K each like Ultralytics. */
export const OKS_SIGMAS = [0.26, 0.25, 0.25, 0.35, 0.35, 0.79, 0.79, 0.72, 0.72, 0.62, 0.62, 1.07, 1.07, 0.87, 0.87, 0.89, 0.89].map((v) => v / 10);

/** Object keypoint similarity of predicted and true keypoints ([x, y, v]); `area` of the true box. */
export function oks(pred, gt, area, sigmas = gt.length === 17 ? OKS_SIGMAS : gt.map(() => 1 / gt.length)) {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < gt.length; i += 1) {
    if (!(gt[i][2] > 0)) continue;
    const dx = pred[i][0] - gt[i][0];
    const dy = pred[i][1] - gt[i][1];
    const e = (dx * dx + dy * dy) / ((2 * sigmas[i]) ** 2 * (area + 1e-9) * 2);
    sum += Math.exp(-e);
    count += 1;
  }
  return count ? sum / count : 0;
}

/** IoU of two masks given as byte maps of the same size. */
export function maskIou(a, b) {
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] > 0;
    const y = b[i] > 0;
    if (x && y) inter += 1;
    if (x || y) union += 1;
  }
  return union ? inter / union : 0;
}

/**
 * True positives of one image's predictions at each IoU threshold (Ultralytics match_predictions):
 * every label is matched at most once, best overlaps first, classes must agree.
 * @param overlap  [pred][gt] matrix of IoU / OKS
 */
export function matchPredictions(predCls, gtCls, overlap) {
  const tp = predCls.map(() => IOU_THRESHOLDS.map(() => false));
  IOU_THRESHOLDS.forEach((threshold, ti) => {
    const pairs = [];
    for (let p = 0; p < predCls.length; p += 1) {
      for (let g = 0; g < gtCls.length; g += 1) {
        if (predCls[p] === gtCls[g] && overlap[p][g] >= threshold) pairs.push([overlap[p][g], p, g]);
      }
    }
    pairs.sort((a, b) => b[0] - a[0]);
    const usedP = new Set();
    const usedG = new Set();
    for (const [, p, g] of pairs) {
      if (usedP.has(p) || usedG.has(g)) continue;
      usedP.add(p);
      usedG.add(g);
      tp[p][ti] = true;
    }
  });
  return tp;
}

/** Linear interpolation like numpy.interp (xs ascending). */
function interp(x, xs, ys, left = ys[0], right = ys[ys.length - 1]) {
  if (!xs.length) return 0;
  if (x < xs[0]) return left;
  if (x > xs[xs.length - 1]) return right;
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
  if (xs[hi] === xs[lo]) return ys[hi];
  // numpy picks the right-most equal x; between two points it is linear.
  if (x >= xs[hi]) return ys[hi];
  return ys[lo] + ((ys[hi] - ys[lo]) * (x - xs[lo])) / (xs[hi] - xs[lo]);
}

/** The precision envelope of a PR curve with its end points (Ultralytics compute_ap). */
function envelope(recall, precision) {
  const mrec = [0, ...recall, 1];
  const mpre = [1, ...precision, 0];
  for (let i = mpre.length - 2; i >= 0; i -= 1) mpre[i] = Math.max(mpre[i], mpre[i + 1]);
  return { mrec, mpre };
}

/** Area under a precision–recall curve: 101 points, trapezoids (COCO "interp", as Ultralytics). */
export function computeAp(recall, precision) {
  const { mrec, mpre } = envelope(recall, precision);
  let ap = 0;
  let prev = interp(0, mrec, mpre);
  for (let k = 1; k <= 100; k += 1) {
    const y = interp(k / 100, mrec, mpre);
    ap += ((prev + y) / 2) * 0.01;
    prev = y;
  }
  return ap;
}

/** y at confidence x for a curve given at decreasing confidences (numpy.interp(-x, -conf, y, left)). */
function interpDesc(x, confs, ys, left) {
  const xs = confs.map((c) => -c);
  return interp(-x, xs, ys, left, ys[ys.length - 1]);
}

/** Box filter over a curve, the ends padded (Ultralytics smooth, f = 0.05). */
const smooth = (values, fraction = 0.05) => {
  const nf = Math.floor(Math.round(values.length * fraction * 2) / 2) + 1;
  const p = Math.floor(nf / 2);
  const padded = [...Array(p).fill(values[0]), ...values, ...Array(p).fill(values[values.length - 1])];
  const out = [];
  for (let i = 0; i + nf <= padded.length; i += 1) {
    let s = 0;
    for (let k = 0; k < nf; k += 1) s += padded[i + k];
    out.push(s / nf);
  }
  return out;
};

/**
 * Average precision per class (Ultralytics ap_per_class).
 * @param stats { tp: boolean[][], conf: number[], predCls: number[], targetCls: number[] }
 * @returns { classes, ap: number[][] (class × threshold), p, r, f1 (per class at the best mean F1),
 *           curves: { x, precision[class][], recall[class][], f1[class][] }, map50, map, mp, mr }
 */
export function apPerClass({ tp, conf, predCls, targetCls }, nc) {
  const order = conf.map((_, i) => i).sort((a, b) => conf[b] - conf[a]);
  const classes = [...new Set(targetCls)].sort((a, b) => a - b);
  const x = Array.from({ length: 1000 }, (_, i) => i / 999);
  const ap = [];
  const pCurve = [];
  const rCurve = [];
  const prCurves = [];
  for (const c of classes) {
    const idx = order.filter((i) => predCls[i] === c);
    const nl = targetCls.filter((t) => t === c).length;
    const np = idx.length;
    if (!np || !nl) {
      ap.push(IOU_THRESHOLDS.map(() => 0));
      pCurve.push(x.map(() => 0));
      rCurve.push(x.map(() => 0));
      prCurves.push(x.map(() => 0));
      continue;
    }
    const confs = idx.map((i) => conf[i]);
    const recall = [];
    const precision = [];
    for (let t = 0; t < IOU_THRESHOLDS.length; t += 1) {
      let tpc = 0;
      let fpc = 0;
      const rr = [];
      const pp = [];
      for (const i of idx) {
        if (tp[i][t]) tpc += 1; else fpc += 1;
        rr.push(tpc / (nl + 1e-16));
        pp.push(tpc / (tpc + fpc));
      }
      recall.push(rr);
      precision.push(pp);
    }
    // Curves against confidence (at IoU 0.5): recall and precision interpolated over x = conf thresholds.
    rCurve.push(x.map((v) => interpDesc(v, confs, recall[0], 0)));
    pCurve.push(x.map((v) => interpDesc(v, confs, precision[0], 1)));
    ap.push(IOU_THRESHOLDS.map((_, t) => computeAp(recall[t], precision[t])));
    // Precision at recall x (the PR curve plot).
    const { mrec, mpre } = envelope(recall[0], precision[0]);
    prCurves.push(x.map((r) => interp(r, mrec, mpre)));
  }
  const f1Curve = pCurve.map((pc, k) => pc.map((p, i) => (2 * p * rCurve[k][i]) / (p + rCurve[k][i] + 1e-16)));
  const meanF1 = smooth(x.map((_, i) => f1Curve.reduce((s, c) => s + c[i], 0) / Math.max(1, f1Curve.length)));
  let best = 0;
  for (let i = 1; i < meanF1.length; i += 1) if (meanF1[i] > meanF1[best]) best = i;
  const p = pCurve.map((c) => c[best]);
  const r = rCurve.map((c) => c[best]);
  const f1 = f1Curve.map((c) => c[best]);
  const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
  return {
    classes, nc, ap, p, r, f1,
    bestConf: x[best],
    curves: { x, precision: pCurve, recall: rCurve, f1: f1Curve, pr: prCurves },
    mp: mean(p), mr: mean(r),
    map50: mean(ap.map((a) => a[0])),
    map75: mean(ap.map((a) => a[5])),
    map: mean(ap.map((a) => mean(a))),
  };
}

/**
 * Confusion matrix (Ultralytics ConfusionMatrix.process_batch): rows predicted, columns true,
 * the last row/column is background. Predictions below `conf` are ignored.
 */
export class ConfusionMatrix {
  constructor(nc, { conf = 0.25, iouThreshold = 0.45 } = {}) {
    this.nc = nc;
    this.conf = conf;
    this.iouThreshold = iouThreshold;
    this.matrix = Array.from({ length: nc + 1 }, () => new Array(nc + 1).fill(0));
  }

  /** One image: predictions [{cls, score}], labels [{cls}], overlap[pred][gt]. */
  add(preds, gts, overlap) {
    const keep = preds.map((p, i) => [p, i]).filter(([p]) => p.score > this.conf);
    if (!gts.length) { for (const [p] of keep) this.matrix[p.cls][this.nc] += 1; return; }
    if (!keep.length) { for (const g of gts) this.matrix[this.nc][g.cls] += 1; return; }
    const pairs = [];
    for (const [, pi] of keep) for (let g = 0; g < gts.length; g += 1) if (overlap[pi][g] > this.iouThreshold) pairs.push([overlap[pi][g], pi, g]);
    pairs.sort((a, b) => b[0] - a[0]);
    const usedP = new Set();
    const usedG = new Set();
    for (const [, pi, g] of pairs) {
      if (usedP.has(pi) || usedG.has(g)) continue;
      usedP.add(pi);
      usedG.add(g);
      this.matrix[preds[pi].cls][gts[g].cls] += 1;
    }
    for (let g = 0; g < gts.length; g += 1) if (!usedG.has(g)) this.matrix[this.nc][gts[g].cls] += 1;
    for (const [p, pi] of keep) if (!usedP.has(pi)) this.matrix[p.cls][this.nc] += 1;
  }

  /** Classification: one true class, one predicted. */
  addClass(pred, truth) { this.matrix[pred][truth] += 1; }
}

/** Overlap matrix between predictions and labels for a task. */
export function overlapMatrix(task, preds, gts) {
  return preds.map((p) => gts.map((g) => {
    if (task === 'obb') return probiou([p.obb.cx, p.obb.cy, p.obb.w, p.obb.h, p.obb.angle], [g.obb.cx, g.obb.cy, g.obb.w, g.obb.h, g.obb.angle]);
    return iou(p.box, g.box);
  }));
}

/**
 * Collects the statistics of a validation run image by image, then summarises them.
 * Detection-type tasks: box metrics (and OKS pose / mask metrics where given); classify: top-1 / top-5.
 */
export class Validator {
  constructor(task, names) {
    this.task = task;
    this.names = names;
    this.nc = names.length;
    this.box = { tp: [], conf: [], predCls: [], targetCls: [] };
    this.second = { tp: [], conf: [], predCls: [], targetCls: [] };
    this.confusion = new ConfusionMatrix(this.nc);
    this.images = 0;
    this.instances = 0;
    this.top1 = 0;
    this.top5 = 0;
    this.perImage = [];
  }

  /** One image. `extra` gives the [pred][gt] matrix of the second metric (OKS for pose, mask IoU for segment). */
  addImage(name, preds, gts, extra = null) {
    this.images += 1;
    this.instances += gts.length;
    const overlap = overlapMatrix(this.task, preds, gts);
    const predCls = preds.map((p) => p.cls);
    const gtCls = gts.map((g) => g.cls);
    const tp = matchPredictions(predCls, gtCls, overlap);
    this.box.tp.push(...tp);
    this.box.conf.push(...preds.map((p) => p.score));
    this.box.predCls.push(...predCls);
    this.box.targetCls.push(...gtCls);
    if (extra) {
      this.second.tp.push(...matchPredictions(predCls, gtCls, extra));
      this.second.conf.push(...preds.map((p) => p.score));
      this.second.predCls.push(...predCls);
      this.second.targetCls.push(...gtCls);
    }
    this.confusion.add(preds, gts, overlap);
    const tp50 = tp.filter((t) => t[0]).length;
    this.perImage.push({ name, preds: preds.length, labels: gts.length, tp50 });
  }

  /** Classification: the true class and the five best predicted classes. */
  addClassification(name, truth, top) {
    this.images += 1;
    this.instances += 1;
    if (top[0]?.cls === truth) this.top1 += 1;
    if (top.slice(0, 5).some((t) => t.cls === truth)) this.top5 += 1;
    if (top[0]) this.confusion.addClass(top[0].cls, truth);
    this.perImage.push({ name, truth, pred: top[0]?.cls ?? -1, ok: top[0]?.cls === truth });
  }

  summary() {
    if (this.task === 'classify') {
      return { task: 'classify', images: this.images, top1: this.images ? this.top1 / this.images : 0, top5: this.images ? this.top5 / this.images : 0, confusion: this.confusion.matrix, perImage: this.perImage };
    }
    const box = apPerClass(this.box, this.nc);
    const second = this.second.conf.length ? apPerClass(this.second, this.nc) : null;
    const perClass = box.classes.map((c, i) => ({
      cls: c,
      name: this.names[c] ?? `class${c}`,
      instances: this.box.targetCls.filter((t) => t === c).length,
      images: 0,
      p: box.p[i], r: box.r[i], map50: box.ap[i][0], map: box.ap[i].reduce((s, v) => s + v, 0) / box.ap[i].length,
      second: second ? { map50: second.ap[i]?.[0] ?? 0, map: (second.ap[i] ?? []).reduce((s, v) => s + v, 0) / 10 } : null,
    }));
    return { task: this.task, images: this.images, instances: this.instances, box, second, perClass, confusion: this.confusion.matrix, perImage: this.perImage };
  }
}
