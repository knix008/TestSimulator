// What a YOLO model is and how its outputs are laid out, from its ONNX description (onnxmeta.js).
// Ultralytics exports say so in their metadata; for others the output shapes decide.
//
// Two output layouts exist across YOLOv8 … YOLO26:
//   "classic"  (v8, v9, 11, 12; v10/26 exported without end2end): [1, 4 + nc (+ extra), anchors],
//              boxes as centre/size, one score per class, NMS needed afterwards.
//   "end2end"  (v10, 26): [1, maxDet, 6 (+ extra)], boxes as corners, score, class — already filtered.
// Extra values per row: 32 mask coefficients (segment), K×3 keypoints (pose), the angle (obb).

export const TASKS = ['detect', 'segment', 'pose', 'classify', 'obb'];

/** The YOLO versions the catalog and the decoder know. */
export const FAMILIES = ['yolov8', 'yolov9', 'yolov10', 'yolo11', 'yolo12', 'yolo26'];

/** Python-literal dict of the metadata ("{0: 'person', 1: 'bicycle'}") → array of names. */
export function parseNames(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.map(String);
  const text = String(value).trim();
  const out = [];
  // Keys are integers, values quoted with ' or " (a name may contain the other quote, or an escaped one).
  const re = /(\d+)\s*:\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g;
  let m;
  while ((m = re.exec(text))) out[Number(m[1])] = (m[2] ?? m[3]).replace(/\\(.)/g, '$1');
  if (!out.length && text.startsWith('[')) {
    try { return JSON.parse(text.replace(/'/g, '"')).map(String); } catch { /* not a list */ }
  }
  for (let i = 0; i < out.length; i += 1) if (out[i] === undefined) out[i] = `class${i}`;
  return out;
}

/** "[640, 640]" / "640" → [h, w]. */
export function parseImgsz(value, fallback = [640, 640]) {
  if (value == null || value === '') return fallback;
  const nums = String(value).match(/\d+/g)?.map(Number) ?? [];
  if (nums.length === 1) return [nums[0], nums[0]];
  if (nums.length >= 2) return [nums[0], nums[1]];
  return fallback;
}

export function parseKptShape(value) {
  const nums = String(value ?? '').match(/\d+/g)?.map(Number) ?? [];
  return nums.length >= 2 ? [nums[0], nums[1]] : null;
}

/** Family and scale from a file name or the metadata description ("Ultralytics YOLO26n-seg model …"). */
export function familyOf(...texts) {
  for (const raw of texts) {
    const s = String(raw ?? '').toLowerCase();
    const m = s.match(/yolo\s*v?(\d+)([nsmlxbcte])?/);
    if (!m) continue;
    const n = Number(m[1]);
    const family = n === 8 ? 'yolov8' : n === 9 ? 'yolov9' : n === 10 ? 'yolov10' : n === 11 ? 'yolo11' : n === 12 ? 'yolo12' : n === 26 ? 'yolo26' : `yolo${n}`;
    return { family, scale: m[2] ?? '' };
  }
  return { family: '', scale: '' };
}

const dim = (d) => (typeof d === 'number' && d > 0 ? d : null);

/**
 * The model's description for the decoder: task, class names, input size, output layout.
 * `info` comes from readOnnxInfo; `fileName` helps when there is no metadata.
 */
export function describeModel(info, fileName = '') {
  const md = info.metadata ?? {};
  const input = info.graph.inputs[0] ?? { name: 'images', shape: [1, 3, 640, 640] };
  const outputs = info.graph.outputs;
  const out0 = outputs[0]?.shape ?? [];
  const inH = dim(input.shape[2]);
  const inW = dim(input.shape[3]);
  let [h, w] = parseImgsz(md.imgsz, [inH ?? 640, inW ?? 640]);
  if (inH && inW) { h = inH; w = inW; }
  const kpt = parseKptShape(md.kpt_shape);
  let names = parseNames(md.names);
  let task = TASKS.includes(md.task) ? md.task : '';
  let end2end = md.end2end != null ? String(md.end2end).toLowerCase() === 'true' : null;
  const hasProtos = outputs.length > 1 && (outputs[1].shape?.length === 4);

  // The layout from the shapes (and the guesses the metadata did not settle).
  let layout = 'classic';
  if (out0.length === 2) layout = 'classify';
  else if (out0.length === 3) {
    const a = dim(out0[1]);
    const b = dim(out0[2]);
    if (end2end === true) layout = 'end2end';
    else if (end2end === false) layout = 'classic';
    // [1, 300, 6+]: rows are detections. [1, 84, 8400]: rows are channels (more anchors than channels).
    else layout = a != null && b != null && a <= 1000 && b < a ? 'end2end' : 'classic';
  }
  const channels = layout === 'end2end' ? dim(out0[2]) : layout === 'classic' ? dim(out0[1]) : dim(out0[1]);

  if (!task) {
    if (layout === 'classify') task = 'classify';
    else if (hasProtos) task = 'segment';
    else if (kpt) task = 'pose';
    else if (layout === 'end2end' && channels === 7 && names.length !== 1) task = 'obb';
    else if (/-obb/i.test(fileName)) task = 'obb';
    else if (/-pose/i.test(fileName)) task = 'pose';
    else task = 'detect';
  }
  if (task === 'end2end') task = 'detect';
  if (end2end == null) end2end = layout === 'end2end';

  // How many classes the output carries (metadata names win when both exist).
  let nc = names.length;
  const extra = task === 'segment' ? (outputs[1]?.shape?.[1] ?? 32) : task === 'pose' ? (kpt ? kpt[0] * kpt[1] : 51) : task === 'obb' ? 1 : 0;
  if (!nc && channels) {
    if (layout === 'classify') nc = channels;
    else if (layout === 'classic') nc = Math.max(1, channels - 4 - extra);
    else nc = 80;
  }
  if (!names.length) names = Array.from({ length: nc }, (_, i) => `class${i}`);
  const { family, scale } = familyOf(md.description, fileName);
  return {
    task,
    layout: layout === 'classify' ? 'classify' : end2end ? 'end2end' : 'classic',
    names,
    nc,
    imgsz: [h, w],
    inputName: input.name,
    inputType: input.type || 'float32',
    outputNames: outputs.map((o) => o.name),
    outputShapes: outputs.map((o) => o.shape),
    kptShape: task === 'pose' ? kpt ?? [17, 3] : null,
    maskChannels: task === 'segment' ? (outputs[1]?.shape?.[1] ?? 32) : 0,
    stride: Number(md.stride) || 32,
    family,
    scale,
    version: md.version ?? '',
    author: md.author ?? '',
    license: md.license ?? '',
    description: md.description ?? '',
    date: md.date ?? '',
    dynamic: !inH || !inW,
  };
}

/** COCO's 17 keypoints joined like Ultralytics draws them (1-based pairs). */
export const POSE_SKELETON = [
  [16, 14], [14, 12], [17, 15], [15, 13], [12, 13], [6, 12], [7, 13], [6, 7], [6, 8], [7, 9],
  [8, 10], [9, 11], [2, 3], [1, 2], [1, 3], [2, 4], [3, 5], [4, 6], [5, 7],
];
