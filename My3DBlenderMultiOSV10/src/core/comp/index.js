// Every node of the compositor, as it works now. A node of a document from before this keeps its old way of working, under a name of its own.
import { blurNodes } from './blur.js';
import { colorNodes, curveTable } from './color.js';
import { footageNodes } from './footage.js';
import { glareNodes } from './glare.js';
import { growNodes } from './grow.js';
import { inputNodes } from './input.js';
import { lensNodes } from './lens.js';
import { matteNodes } from './matte.js';
import { outputNodes } from './output.js';
import { denoiseNodes } from './denoise.js';
import { filterNodes } from './filters.js';
import { spaceNodes } from './spaces.js';
import { transformNodes } from './transform.js';
import { utilityNodes } from './utility.js';

/** Nodes whose numbers mean something else now: older documents get them back as they were. */
const CHANGED = ['CMP_ALPHA_OVER', 'CMP_BRIGHT', 'CMP_HSV', 'CMP_MIX', 'CMP_COLOR_BALANCE', 'CMP_COLOR_CORRECTION', 'CMP_CURVES', 'CMP_BLUR', 'CMP_GLARE', 'CMP_TONEMAP', 'CMP_TRANSFORM', 'CMP_CROP', 'CMP_FLIP', 'CMP_LENS_DISTORT', 'CMP_DEFOCUS', 'CMP_KEYING', 'CMP_CHROMA_KEY',
  'CMP_COLOR_KEY', 'CMP_DIFFERENCE_KEY', 'CMP_DISTANCE_KEY', 'CMP_LUMA_KEY', 'CMP_CHANNEL_KEY', 'CMP_COLOR_SPILL', 'CMP_BOX_MASK', 'CMP_ELLIPSE_MASK', 'CMP_DILATE', 'CMP_DOUBLE_EDGE', 'CMP_FILTER', 'CMP_BILATERAL', 'CMP_DIRECTIONAL_BLUR', 'CMP_VECTOR_BLUR', 'CMP_BOKEH_BLUR',
  'CMP_PIXELATE', 'CMP_SUN_BEAMS', 'CMP_DESPECKLE', 'CMP_INPAINT', 'CMP_KUWAHARA', 'CMP_ANTIALIAS', 'CMP_DISPLACE', 'CMP_MAP_UV', 'CMP_CORNER_PIN', 'CMP_MAP_VALUE', 'CMP_Z_COMBINE', 'CMP_NORMALIZE', 'CMP_ID_MASK', 'CMP_SWITCH', 'CMP_SET_ALPHA',
  'CMP_MOVIE_CLIP', 'CMP_MASK', 'CMP_STABILIZE', 'CMP_MOVIE_DISTORTION', 'CMP_PLANE_TRACK_DEFORM', 'CMP_TRACK_POS', 'CMP_KEYING_SCREEN', 'CMP_DENOISE'];
/** Ones the compositor has nodes of its own for; a file may still hold them. */
const LEGACY = ['MIX_RGB', 'RGB_CURVES', 'VECTOR_CURVES'];
const LINE = [[0, 0], [1, 1]];
const lines = new WeakMap();
/** A curve as its table, kept for as long as its points are. */
function lined(points = LINE, from = 0) {
  if (!lines.has(points)) lines.set(points, curveTable(points, 'EXTRAPOLATED', -Infinity, Infinity, from));
  return lines.get(points);
}
/** What comes out otherwise for pictures than for a surface. */
const HERE = {
  COLOR_RAMP: (input, node, run) => { const r = run(); return { ...r, Color: [r.Color[0], r.Color[1], r.Color[2], r.Alpha] }; },
  BLACKBODY: (input, node, run) => ({ Color: run().Color.map((x) => Math.max(0, x)) }),
  TEX_GRADIENT: (input, node, run) => { const [a, b] = input('Vector'); const how = { LINEAR: () => a, QUADRATIC: () => Math.max(0, a) ** 2, DIAGONAL: () => (a + b) / 2 }[node.values?.gradient_type ?? 'LINEAR']; if (!how) return run(); const x = how(); return { Color: [x, x, x], Fac: x }; },
  FLOAT_CURVE: (input, node) => { const x = input('Value'); return { Value: x + (lined(node.values?.curves?.C)(x) - x) * input('Factor') }; },
  RGB_CURVES: (input, node) => { const k = node.values?.curves ?? {}; const at = (c, x) => lined(c)(x); return { Color: input('Color').map((x, i) => (i > 2 ? x : x + (at(k.C, at(k['RGB'[i]], x)) - x) * input('Fac'))) }; },
  VECTOR_CURVES: (input, node) => ({ Vector: input('Vector').map((x, i) => x + (lined(node.values?.curves?.['XYZ'[i]], -1)(x) - x) * input('Fac')) }),
};
/** Nodes of other trees that work on pictures too, pixel by pixel. */
const SHARED = ['BLACKBODY', 'CLAMP', 'COLOR_RAMP', 'COMBINE_XYZ', 'SEPARATE_XYZ', 'FLOAT_CURVE', 'MAP_RANGE', 'MIX', 'VECTOR_MATH', 'VECTOR_ROTATE', 'TEX_BRICK', 'TEX_CHECKER', 'TEX_GABOR', 'TEX_GRADIENT', 'TEX_MAGIC', 'TEX_NOISE', 'TEX_VORONOI', 'TEX_WAVE', 'TEX_WHITE_NOISE'];
export const oldType = (type) => `${type}_V1`;

export function installCompositor(types, tools) {
  const now = { ...colorNodes(tools), ...inputNodes(tools), ...outputNodes(tools), ...transformNodes(tools), ...filterNodes(tools), ...blurNodes(tools), ...lensNodes(tools), ...glareNodes(tools), ...matteNodes(tools), ...growNodes(tools), ...utilityNodes(tools), ...spaceNodes(tools), ...footageNodes(tools), ...denoiseNodes({ types }) };
  for (const type of [...SHARED, ...LEGACY]) {
    const spec = types[type];
    if (!spec) continue;
    const run = HERE[type];
    types[type] = { ...spec, kinds: [...new Set([...spec.kinds, 'COMPOSITOR'])], ...(LEGACY.includes(type) ? { unlisted: ['COMPOSITOR'] } : {}), ...(run ? { run: (input, node, ctx, graph) => (ctx?.render ? run(input, node, () => spec.run(input, node, ctx, graph)) : spec.run(input, node, ctx, graph)) } : {}) };
  }
  for (const type of CHANGED) {
    if (!now[type]) continue;
    const old = types[type];
    types[oldType(type)] = { ...old, en: `${old.en} (Older)`, ko: `${old.ko} (이전)`, hidden: true };
    now[type].props = { ...now[type].props, rev: 2 };
  }
  Object.assign(types, now);
}

const changed = new Set(CHANGED);
/** A node read from a document: one from before its type was changed goes on as the older type. */
export function upgradeCompositorNode(node, graph) {
  const v = node.values ?? {};
  if (changed.has(node.type) && v.rev === undefined) { node.type = oldType(node.type); return; }
  if ((node.type === 'CMP_SEPARATE' || node.type === 'CMP_COMBINE') && v.mode === undefined) node.type += '_RGBA';
  void graph;
}
