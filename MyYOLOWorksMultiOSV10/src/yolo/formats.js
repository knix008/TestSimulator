// Results written out: JSON (one record per picture, like Ultralytics' Results.to_json), CSV (one row per
// object), YOLO label text (normalised, ready to train on) and COCO JSON (a whole folder).
import { maskBitmap } from './postprocess.js';

const r = (v, n = 2) => Math.round(v * 10 ** n) / 10 ** n;

/** One picture's result as plain data. */
export function resultRecord(name, result, geometry, timing = null, model = null) {
  const rec = { image: name, width: geometry.srcW, height: geometry.srcH, task: result.task };
  if (model) rec.model = model;
  if (timing) rec.speed = { preprocess: r(timing.pre), inference: r(timing.infer), postprocess: r(timing.post) };
  if (result.task === 'classify') {
    rec.top5 = result.top.map((t) => ({ class: t.cls, name: t.name, confidence: r(t.score, 4) }));
    return rec;
  }
  rec.objects = result.detections.map((d) => {
    const o = { class: d.cls, name: d.name, confidence: r(d.score, 4), box: { x1: r(d.box[0]), y1: r(d.box[1]), x2: r(d.box[2]), y2: r(d.box[3]) } };
    if (d.trackId != null) o.track = d.trackId;
    if (d.obb) o.obb = { cx: r(d.obb.cx), cy: r(d.obb.cy), w: r(d.obb.w), h: r(d.obb.h), angle: r(d.obb.angle, 4), points: d.points.map(([x, y]) => [r(x), r(y)]) };
    if (d.keypoints) o.keypoints = d.keypoints.map(([x, y, v]) => [r(x), r(y), r(v, 3)]);
    if (d.mask) o.segment = maskPolygon(d.mask, geometry);
    return o;
  });
  return rec;
}

export const toJson = (records) => JSON.stringify(records.length === 1 ? records[0] : records, null, 2);

const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function toCsv(records) {
  const rows = [['image', 'task', 'index', 'class', 'name', 'confidence', 'x1', 'y1', 'x2', 'y2', 'track', 'angle']];
  for (const rec of records) {
    if (rec.task === 'classify') rec.top5.forEach((t, i) => rows.push([rec.image, rec.task, i, t.class, t.name, t.confidence, '', '', '', '', '', '']));
    else rec.objects.forEach((o, i) => rows.push([rec.image, rec.task, i, o.class, o.name, o.confidence, o.box.x1, o.box.y1, o.box.x2, o.box.y2, o.track ?? '', o.obb?.angle ?? '']));
  }
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\n')}\n`;
}

const n6 = (v) => (Math.round(v * 1e6) / 1e6).toString();

/** YOLO label text for one picture (normalised to its size); the format follows the task. */
export function toYoloLabels(rec) {
  const { width: W, height: H } = rec;
  if (rec.task === 'classify') return `${rec.top5[0]?.class ?? ''}\n`;
  return `${rec.objects.map((o) => {
    if (o.obb) return [o.class, ...o.obb.points.flatMap(([x, y]) => [n6(x / W), n6(y / H)])].join(' ');
    if (o.segment?.length >= 3) return [o.class, ...o.segment.flatMap(([x, y]) => [n6(x / W), n6(y / H)])].join(' ');
    const cx = (o.box.x1 + o.box.x2) / 2 / W;
    const cy = (o.box.y1 + o.box.y2) / 2 / H;
    const w = (o.box.x2 - o.box.x1) / W;
    const h = (o.box.y2 - o.box.y1) / H;
    const base = [o.class, n6(cx), n6(cy), n6(w), n6(h)];
    if (o.keypoints) for (const [x, y, v] of o.keypoints) base.push(n6(x / W), n6(y / H), n6(v));
    return base.join(' ');
  }).join('\n')}\n`;
}

/** COCO-style JSON for many pictures (detections and keypoints). */
export function toCoco(records, names) {
  const images = [];
  const annotations = [];
  records.forEach((rec, i) => {
    images.push({ id: i + 1, file_name: rec.image, width: rec.width, height: rec.height });
    for (const o of rec.objects ?? []) {
      const a = { id: annotations.length + 1, image_id: i + 1, category_id: o.class, bbox: [o.box.x1, o.box.y1, r(o.box.x2 - o.box.x1), r(o.box.y2 - o.box.y1)], score: o.confidence, area: r((o.box.x2 - o.box.x1) * (o.box.y2 - o.box.y1)), iscrowd: 0 };
      if (o.keypoints) { a.keypoints = o.keypoints.flat(); a.num_keypoints = o.keypoints.filter((k) => k[2] > 0.5).length; }
      if (o.segment) a.segmentation = [o.segment.flat()];
      annotations.push(a);
    }
  });
  return JSON.stringify({ info: { description: 'MyYOLOWorks results' }, images, annotations, categories: names.map((name, id) => ({ id, name })) }, null, 1);
}

/**
 * The outline of a mask as a polygon in picture coordinates (marching over a coarse grid, the largest
 * outline kept) — what the YOLO segment label format stores.
 */
export function maskPolygon(mask, geometry, maxSide = 160) {
  const k = Math.min(1, maxSide / Math.max(geometry.srcW, geometry.srcH));
  const w = Math.max(2, Math.round(geometry.srcW * k));
  const h = Math.max(2, Math.round(geometry.srcH * k));
  const g = { ...geometry, srcW: w, srcH: h, r: geometry.r / k };
  const bits = maskBitmap(mask, g);
  // Moore-neighbour tracing from the first set pixel.
  let start = -1;
  for (let i = 0; i < bits.length; i += 1) if (bits[i]) { start = i; break; }
  if (start < 0) return [];
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && bits[y * w + x] === 1;
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  let x = start % w;
  let y = Math.floor(start / w);
  const sx = x;
  const sy = y;
  let dir = 6;
  const pts = [];
  for (let guard = 0; guard < w * h * 4; guard += 1) {
    pts.push([(x + 0.5) / k, (y + 0.5) / k]);
    let found = false;
    for (let t = 0; t < 8; t += 1) {
      const d = (dir + 6 + t) % 8;
      const nx = x + dirs[d][0];
      const ny = y + dirs[d][1];
      if (at(nx, ny)) { x = nx; y = ny; dir = d; found = true; break; }
    }
    if (!found || (x === sx && y === sy)) break;
  }
  // Fewer points: every n-th.
  const step = Math.max(1, Math.floor(pts.length / 200));
  return pts.filter((_, i) => i % step === 0).map(([px, py]) => [r(px), r(py)]);
}
