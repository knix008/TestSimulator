// YOLO-format datasets: the data.yaml (class names, keypoint shape, where the images are) and the
// label files beside the images (images/… ↔ labels/….txt). Classification datasets are folders of
// class folders (train/<class>/*.jpg, val/<class>/*.jpg).
import { rboxCorners } from './postprocess.js';

export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'bmp', 'webp', 'gif', 'avif', 'tif', 'tiff'];
export const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'ogv', 'wmv', 'asf', 'flv', 'mpg', 'mpeg', 'm2v', 'ts', 'mts', 'm2ts', '3gp', '3g2', 'vob', 'mxf', 'divx', 'f4v'];
/** Video files a web page's own player plays (the others go through the desktop decoder). */
export const PLAYABLE_VIDEO = ['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv'];
export const isImageName = (name) => IMAGE_EXTENSIONS.includes(String(name).split('.').pop().toLowerCase());
export const isVideoName = (name) => VIDEO_EXTENSIONS.includes(String(name).split('.').pop().toLowerCase());

const stripComment = (line) => {
  let quote = '';
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
};

const scalar = (raw) => {
  const v = raw.trim();
  if (v === '' || v === '~' || v === 'null') return null;
  if (/^(['"]).*\1$/.test(v)) return v.slice(1, -1);
  if (/^-?\d+$/.test(v)) return Number(v);
  if (/^-?\d*\.\d+(e-?\d+)?$/i.test(v)) return Number(v);
  if (v === 'true' || v === 'false') return v === 'true';
  if (v.startsWith('[') && v.endsWith(']')) return v.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean).map(scalar);
  if (v.startsWith('{') && v.endsWith('}')) {
    const out = {};
    for (const part of v.slice(1, -1).split(',')) { const [k, ...rest] = part.split(':'); if (k?.trim()) out[scalar(k)] = scalar(rest.join(':')); }
    return out;
  }
  return v;
};

/**
 * The YAML of a dataset: enough of the language for data.yaml files (mappings, block and flow lists,
 * quoted strings, comments). Returns a plain object.
 */
export function parseYaml(text) {
  const lines = String(text).replace(/\r/g, '').split('\n').map(stripComment).filter((l) => l.trim() !== '');
  let i = 0;
  const indentOf = (l) => l.match(/^ */)[0].length;
  function block(indent) {
    if (i >= lines.length) return null;
    const first = lines[i].trim();
    if (first.startsWith('- ') || first === '-') {
      const list = [];
      while (i < lines.length && indentOf(lines[i]) === indent && lines[i].trim().startsWith('-')) {
        const item = lines[i].trim().slice(1).trim();
        i += 1;
        if (item) list.push(scalar(item));
        else list.push(block(i < lines.length ? indentOf(lines[i]) : indent + 2));
      }
      return list;
    }
    const map = {};
    while (i < lines.length && indentOf(lines[i]) === indent) {
      const line = lines[i].trim();
      const m = line.match(/^(['"]?)([^'":]+)\1\s*:(.*)$/);
      i += 1;
      if (!m) continue;
      const key = m[2].trim();
      const rest = m[3].trim();
      if (rest) map[key] = scalar(rest);
      else if (i < lines.length && indentOf(lines[i]) > indent) map[key] = block(indentOf(lines[i]));
      else if (i < lines.length && indentOf(lines[i]) === indent && lines[i].trim().startsWith('-')) map[key] = block(indent);
      else map[key] = null;
    }
    return map;
  }
  return block(lines.length ? indentOf(lines[0]) : 0) ?? {};
}

/** Class names from a data.yaml `names` (a mapping 0: a, 1: b … or a list). */
export function namesOf(names) {
  if (Array.isArray(names)) return names.map(String);
  if (names && typeof names === 'object') {
    const out = [];
    for (const [k, v] of Object.entries(names)) out[Number(k)] = String(v);
    for (let i = 0; i < out.length; i += 1) if (out[i] === undefined) out[i] = `class${i}`;
    return out;
  }
  return [];
}

/** The task a data.yaml describes (keypoints → pose; the rest is decided from the labels). */
export function describeDataYaml(text) {
  const y = parseYaml(text);
  return {
    path: y.path ?? '',
    train: y.train ?? '',
    val: y.val ?? '',
    test: y.test ?? '',
    names: namesOf(y.names),
    kptShape: Array.isArray(y.kpt_shape) ? y.kpt_shape.map(Number) : null,
    flipIdx: Array.isArray(y.flip_idx) ? y.flip_idx.map(Number) : null,
    splits: { train: y.train ?? '', val: y.val ?? '', test: y.test ?? '' },
    /** Classification folders named by an id (ImageNet wnids): folder → class name. */
    map: y.map && typeof y.map === 'object' && !Array.isArray(y.map) ? Object.fromEntries(Object.entries(y.map).map(([k, v]) => [String(k), String(v)])) : null,
    task: Array.isArray(y.kpt_shape) ? 'pose' : typeof y.task === 'string' ? y.task : '',
  };
}

/** The task of a dataset from one of its label files: 9 numbers a row → obb (when every row has 9), more → segment, 5 → detect. */
export function taskFromLabels(text, kptShape = null) {
  if (kptShape) return 'pose';
  const rows = String(text ?? '').split(/\r?\n/).map((r) => r.trim().split(/\s+/).filter(Boolean).length).filter((n) => n >= 5);
  if (!rows.length) return 'detect';
  if (rows.every((n) => n === 5)) return 'detect';
  if (rows.every((n) => n === 9)) return 'obb';
  return 'segment';
}

/** The label file of an image: …/images/… → …/labels/… with .txt. */
export function labelPathOf(imagePath) {
  const p = String(imagePath).replace(/\\/g, '/');
  const swapped = p.includes('/images/') ? p.replace(/\/images\/(?!.*\/images\/)/, '/labels/') : p.startsWith('images/') ? `labels/${p.slice(7)}` : p;
  return swapped.replace(/\.[^./]+$/, '.txt');
}

/**
 * One label file → objects in picture coordinates (w × h pixels).
 * task: detect (cls cx cy w h) · segment (cls polygon…) · pose (cls cx cy w h kpts…) · obb (cls 4 corners).
 */
export function parseLabels(text, task, width, height, names = [], kptShape = null) {
  const out = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const v = raw.trim().split(/\s+/).filter(Boolean).map(Number);
    if (v.length < 5 || v.some((n) => !Number.isFinite(n))) continue;
    const cls = Math.round(v[0]);
    const obj = { cls, name: names[cls] ?? `class${cls}` };
    if (task === 'obb' && v.length >= 9) {
      const pts = [];
      for (let k = 0; k < 4; k += 1) pts.push([v[1 + k * 2] * width, v[2 + k * 2] * height]);
      obj.points = pts;
      obj.obb = rboxFromCorners(pts);
      obj.box = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
    } else if (task === 'segment' && v.length > 5 && (v.length - 1) % 2 === 0 && v.length !== 5) {
      const pts = [];
      for (let k = 1; k + 1 < v.length; k += 2) pts.push([v[k] * width, v[k + 1] * height]);
      obj.polygon = pts;
      obj.box = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
    } else {
      const [cx, cy, w, h] = [v[1] * width, v[2] * height, v[3] * width, v[4] * height];
      obj.box = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
      if (task === 'pose') {
        const nd = kptShape?.[1] ?? 3;
        const k = kptShape?.[0] ?? Math.floor((v.length - 5) / nd);
        obj.keypoints = [];
        for (let i = 0; i < k; i += 1) {
          const at = 5 + i * nd;
          obj.keypoints.push([v[at] * width, v[at + 1] * height, nd > 2 ? v[at + 2] : 2]);
        }
      }
    }
    out.push(obj);
  }
  return out;
}

/** The minimum-area rotated box of four corners (cx, cy, w, h, angle), like cv2.minAreaRect on a rectangle. */
export function rboxFromCorners(pts) {
  const [p0, p1, p2] = pts;
  const w = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const h = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4;
  const cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  const angle = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
  return { cx, cy, w, h, angle };
}

/** A polygon filled into a byte map (w × h), for mask IoU. */
export function rasterizePolygon(poly, w, h, scale = 1) {
  const out = new Uint8Array(w * h);
  const pts = poly.map(([x, y]) => [x * scale, y * scale]);
  for (let y = 0; y < h; y += 1) {
    const yc = y + 0.5;
    const xs = [];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[j];
      if ((y1 > yc) !== (y2 > yc)) xs.push(x1 + ((yc - y1) * (x2 - x1)) / (y2 - y1));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5));
      const to = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = from; x <= to; x += 1) out[y * w + x] = 1;
    }
  }
  return out;
}

/**
 * The images of a split and their label files, from a list of relative paths in the dataset folder.
 * `split`: the data.yaml entry (a folder like images/val, or a .txt list is not supported here).
 */
export function splitFiles(paths, split) {
  const folder = String(split ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  const set = new Set(paths.map((p) => p.replace(/\\/g, '/')));
  return paths
    .map((p) => p.replace(/\\/g, '/'))
    .filter((p) => isImageName(p) && (!folder || p.startsWith(`${folder}/`)))
    .sort()
    .map((p) => ({ image: p, label: set.has(labelPathOf(p)) ? labelPathOf(p) : null }));
}

/** Classification datasets: <split>/<class>/<image> → the class list and the images with their class. */
export function classificationSplit(paths, split = 'val') {
  const files = paths.map((p) => p.replace(/\\/g, '/')).filter((p) => isImageName(p) && p.startsWith(`${split}/`));
  const classes = [...new Set(files.map((p) => p.split('/')[1]))].sort();
  return { classes, items: files.sort().map((p) => ({ image: p, className: p.split('/')[1] })) };
}

/** Where a predicted rotated box's corners are (for drawing labels of OBB datasets the same way). */
export const cornersOf = (o) => rboxCorners(o.cx, o.cy, o.w, o.h, o.angle);
