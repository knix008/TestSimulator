// Effect catalogue (DOM-free): every object animation (entrance / emphasis / exit /
// motion paths + showcase builds), every slide transition, their gallery
// categories and effect options, the motion-path presets and the path geometry helpers
// (parse / sample / reverse / transform). Labels: STRINGS `fx.<id>` (kind specific `fx.x.<id>` /
// `fx.e.<id>` when the exit / emphasis name differs), options: `opt.<value>`.
import { chartPartCounts } from '../charts/types.js';   // package charts

/** Effect option sets (Animation.direction / Transition.direction values). */
export const OPTION_SETS = {
  dir4: ['left', 'right', 'up', 'down'],
  dir8: ['left', 'right', 'up', 'down', 'upLeft', 'upRight', 'downLeft', 'downRight'],
  lr: ['left', 'right'],
  ud: ['up', 'down'],
  hv: ['horizontal', 'vertical'],
  io: ['in', 'out'],
  split: ['horizontalIn', 'horizontalOut', 'verticalIn', 'verticalOut'],
  diag: ['upLeft', 'upRight', 'downLeft', 'downRight'],
  spokes: ['1', '2', '3', '4', '8'],
  zoomKind: ['objectCenter', 'slideCenter'],
  basicZoom: ['in', 'inCenter', 'inSlightly', 'out', 'outBottom', 'outSlightly'],
  stretch: ['across', 'fromBottom', 'fromLeft', 'fromRight', 'fromTop'],
  cw: ['cw', 'ccw'],
  corner: ['upLeft', 'upRight', 'downLeft', 'downRight'],
  shape: ['circle', 'diamond', 'plus', 'boxIn', 'boxOut'],
  clock: ['clockwise', 'counterclockwise', 'wedge'],
  ripple: ['center', 'upLeft', 'upRight', 'downLeft', 'downRight'],
  zoomTr: ['in', 'out', 'zoomRotate'],
  shred: ['strips', 'particlesIn', 'particlesOut'],
  pageCurl: ['doubleLeft', 'doubleRight', 'singleLeft', 'singleRight'],
  flyThrough: ['in', 'inBounce', 'out', 'outBounce'],
  fade: ['smoothly', 'throughBlack'],
  cut: ['plain', 'throughBlack'],
  transform: ['objects', 'words', 'characters'],
  reveal: ['smoothlyLeft', 'smoothlyRight', 'blackLeft', 'blackRight'],
};

// [id, kinds (n entrance · x exit · e emphasis), category, option set, default option]
const BUILDS = [
  // Basic
  ['appear', 'n', 'basic'], ['disappear', 'x', 'basic'],
  ['blinds', 'nx', 'basic', 'hv', 'horizontal'], ['box', 'nx', 'basic', 'io', 'in'], ['checkerboard', 'nx', 'basic', 'hv', 'horizontal'],
  ['circle', 'nx', 'basic', 'io', 'in'], ['diamond', 'nx', 'basic', 'io', 'in'], ['dissolve', 'nx', 'basic'], ['fly', 'nx', 'basic', 'dir8', 'down'],
  ['peek', 'nx', 'basic', 'dir4', 'down'], ['plus', 'nx', 'basic', 'io', 'in'], ['randomBars', 'nx', 'basic', 'hv', 'horizontal'],
  ['split', 'nx', 'basic', 'split', 'verticalOut'], ['strips', 'nx', 'basic', 'diag', 'downRight'], ['wedge', 'nx', 'basic'],
  ['wheel', 'nx', 'basic', 'spokes', '1'], ['wipe', 'nx', 'basic', 'dir4', 'down'],
  ['replay', 'n', 'basic'], ['rewind', 'x', 'basic'],   // package draw: Ink Replay / Rewind (timestamps of the ink)
  // Subtle
  ['expand', 'nx', 'subtle'], ['fade', 'nx', 'subtle'], ['swivel', 'nx', 'subtle', 'hv', 'horizontal'], ['zoom', 'nx', 'subtle', 'zoomKind', 'objectCenter'],
  ['blur', 'nx', 'subtle'],
  // Moderate
  ['basicZoom', 'nx', 'moderate', 'basicZoom', 'in'], ['centerRevolve', 'nx', 'moderate'], ['compress', 'nx', 'moderate'],
  ['float', 'nx', 'moderate', 'ud', 'up'], ['growTurn', 'nx', 'moderate'], ['grow', 'n', 'moderate'], ['shrink', 'x', 'moderate'],
  ['rise', 'nx', 'moderate'], ['spinner', 'nx', 'moderate'], ['stretch', 'nx', 'moderate', 'stretch', 'across'], ['spin', 'nx', 'moderate', 'cw', 'cw'],
  // Exciting
  ['basicSwivel', 'nx', 'exciting', 'hv', 'horizontal'], ['boomerang', 'nx', 'exciting'], ['bounce', 'nx', 'exciting'], ['credits', 'nx', 'exciting'],
  ['curveUp', 'nx', 'exciting'], ['drop', 'nx', 'exciting'], ['flip', 'nx', 'exciting'], ['pinwheel', 'nx', 'exciting'], ['spiral', 'nx', 'exciting'],
  ['swish', 'nx', 'exciting'], ['thread', 'nx', 'exciting'], ['whip', 'nx', 'exciting'], ['pop', 'nx', 'exciting'], ['typewriter', 'n', 'exciting'],
  // showcase builds
  ['anvil', 'n', 'showcase'], ['blast', 'nx', 'showcase'], ['confetti', 'nx', 'showcase'], ['cube', 'nx', 'showcase', 'dir4', 'left'],
  ['drift', 'nx', 'showcase', 'dir4', 'left'], ['fadeScale', 'nx', 'showcase', 'io', 'in'], ['iris', 'nx', 'showcase', 'io', 'out'], ['keyboard', 'n', 'showcase'],
  ['lineDraw', 'nx', 'showcase'], ['moveIn', 'nx', 'showcase', 'dir4', 'left'], ['orbital', 'nx', 'showcase'], ['pivot', 'nx', 'showcase', 'corner', 'downLeft'],
  ['puff', 'nx', 'showcase'], ['push', 'nx', 'showcase', 'dir4', 'left'], ['scale', 'nx', 'showcase', 'io', 'in'], ['shimmer', 'nxe', 'showcase'],
  ['skid', 'nx', 'showcase', 'lr', 'left'], ['sparkle', 'nx', 'showcase'], ['swoosh', 'nx', 'showcase'], ['twirl', 'nxe', 'showcase'], ['vanish', 'x', 'showcase'],
  ['crumble', 'x', 'showcase'], ['fireworks', 'n', 'showcase'], ['comet', 'nx', 'showcase'], ['flame', 'x', 'showcase'], ['gridBuild', 'nx', 'showcase'],
  ['clothesline', 'nx', 'showcase', 'lr', 'left'],
  ['anagram', 'nx', 'showcase'],   // package designfile: Anagram build
];
// emphasis: [id, category, params] — params: amount (unit), color
const EMPHASIS = [
  ['fillColor', 'basic', 'color'], ['fontColor', 'basic', 'color'], ['grow', 'basic', 'size'], ['lineColor', 'basic', 'color'], ['spin', 'basic', 'angle'], ['transparency', 'basic', 'percent'],
  ['bold', 'subtle'], ['brushColor', 'subtle', 'color'], ['complementaryColor', 'subtle'], ['contrastingColor', 'subtle'], ['darken', 'subtle'], ['desaturate', 'subtle'],
  ['lighten', 'subtle'], ['objectColor', 'subtle', 'color'], ['pulse', 'subtle'], ['colorPulse', 'subtle', 'color'], ['teeter', 'subtle'], ['underline', 'subtle'],
  ['growWithColor', 'moderate', 'color'], ['shimmer', 'moderate'], ['jiggle', 'moderate'], ['color', 'moderate', 'angle'], ['flash', 'moderate'],
  ['blink', 'exciting'], ['boldReveal', 'exciting'], ['wave', 'exciting'],
  ['bounce', 'showcase'], ['flip', 'showcase'], ['pop', 'showcase'], ['twirl', 'showcase'],
];

/** Motion-path presets (≥ 20): id → generator(size) → SVG path relative to the start point. */
export const PATH_PRESETS = {
  line: { cat: 'lines', opts: 'dir4', def: 'down' }, arc: { cat: 'lines', opts: 'dir4', def: 'down' }, diagonal: { cat: 'lines', opts: 'diag', def: 'downRight' },
  turnDown: { cat: 'lines' }, turnUp: { cat: 'lines' }, sCurve: { cat: 'lines' }, sineWave: { cat: 'lines' }, zigzag: { cat: 'lines' }, stairsDown: { cat: 'lines' },
  bounceRight: { cat: 'lines' }, bounceLeft: { cat: 'lines' }, decayingWave: { cat: 'lines' }, spring: { cat: 'lines' }, curvyRight: { cat: 'lines' }, funnel: { cat: 'lines' },
  spiralPath: { cat: 'lines' },
  circle: { cat: 'basic' }, square: { cat: 'basic' }, triangle: { cat: 'basic' }, diamondPath: { cat: 'basic' }, pentagon: { cat: 'basic' }, hexagon: { cat: 'basic' },
  octagon: { cat: 'basic' }, star: { cat: 'basic' }, heart: { cat: 'basic' }, teardrop: { cat: 'basic' }, crescent: { cat: 'basic' },
  figure8: { cat: 'special' }, loop: { cat: 'special' }, peanut: { cat: 'special' },
  custom: { cat: 'custom' },
};
export const CUSTOM_PATH_TOOLS = ['pathLine', 'pathCurve', 'pathFreeform', 'pathScribble'];

export const ANIM_EFFECTS = {
  entrance: BUILDS.filter((b) => b[1].includes('n')).map((b) => b[0]),
  emphasis: EMPHASIS.map((e) => e[0]),
  exit: BUILDS.filter((b) => b[1].includes('x')).map((b) => b[0]),
  path: Object.keys(PATH_PRESETS),
};
export const BUILD_CATEGORIES = ['basic', 'subtle', 'moderate', 'exciting', 'showcase'];
export const PATH_CATEGORIES = ['basic', 'lines', 'special', 'custom'];

/** { category, opts: [values], def } of an effect of a kind. */
export function effectInfo(kind, id) {
  if (kind === 'path') { const p = PATH_PRESETS[id]; return p ? { category: p.cat, opts: p.opts ? OPTION_SETS[p.opts] : null, def: p.def || null } : null; }
  if (kind === 'emphasis') { const e = EMPHASIS.find((x) => x[0] === id); return e ? { category: e[1], opts: id === 'spin' ? OPTION_SETS.cw : null, def: id === 'spin' ? 'cw' : null, param: e[2] || null } : null; }
  const b = BUILDS.find((x) => x[0] === id && x[1].includes(kind === 'exit' ? 'x' : 'n'));
  return b ? { category: b[2], opts: b[3] ? OPTION_SETS[b[3]] : null, def: b[4] || null } : null;
}
export function effectsByCategory(kind) {
  const out = {};
  for (const id of ANIM_EFFECTS[kind] || []) { const c = effectInfo(kind, id)?.category || 'basic'; (out[c] ||= []).push(id); }
  return out;
}

// [id, category, option set, default, engine]   engine: css | gl | dyn (content only) | obj (object transitions)
const TRANS = [
  ['none', 'subtle', null, null, 'css'],
  ['transform', 'subtle', 'transform', 'objects', 'css'], ['fade', 'subtle', 'fade', 'smoothly', 'css'], ['fadeBlack', 'subtle', null, null, 'css'], ['push', 'subtle', 'dir4', 'up', 'css'],
  ['wipe', 'subtle', 'dir8', 'left', 'css'], ['split', 'subtle', 'split', 'verticalOut', 'css'], ['reveal', 'subtle', 'reveal', 'smoothlyLeft', 'css'],
  ['cut', 'subtle', 'cut', 'plain', 'css'], ['randomBars', 'subtle', 'hv', 'vertical', 'css'], ['shape', 'subtle', 'shape', 'circle', 'css'],
  ['uncover', 'subtle', 'dir8', 'left', 'css'], ['cover', 'subtle', 'dir8', 'left', 'css'], ['flash', 'subtle', null, null, 'css'],
  ['fallOver', 'exciting', 'lr', 'left', 'css'], ['drape', 'exciting', 'lr', 'left', 'css'], ['curtains', 'exciting', null, null, 'css'], ['wind', 'exciting', 'lr', 'right', 'gl'],
  ['prestige', 'exciting', null, null, 'css'], ['fracture', 'exciting', null, null, 'gl'], ['crush', 'exciting', null, null, 'gl'], ['peelOff', 'exciting', 'lr', 'left', 'gl'],
  ['pageCurl', 'exciting', 'pageCurl', 'doubleLeft', 'gl'], ['airplane', 'exciting', 'lr', 'right', 'gl'], ['origami', 'exciting', 'lr', 'right', 'gl'],
  ['dissolve', 'exciting', null, null, 'gl'], ['checker', 'exciting', 'hv', 'horizontal', 'css'], ['blinds', 'exciting', 'hv', 'vertical', 'css'],
  ['clock', 'exciting', 'clock', 'clockwise', 'css'], ['ripple', 'exciting', 'ripple', 'center', 'gl'], ['honeycomb', 'exciting', null, null, 'gl'],
  ['glitter', 'exciting', 'dir4', 'left', 'gl'], ['vortex', 'exciting', 'dir4', 'left', 'gl'], ['shred', 'exciting', 'shred', 'strips', 'gl'],
  ['switch', 'exciting', 'lr', 'right', 'css'], ['flip', 'exciting', 'lr', 'right', 'css'], ['gallery', 'exciting', 'lr', 'right', 'css'], ['cube', 'exciting', 'dir4', 'right', 'css'],
  ['doors', 'exciting', 'hv', 'vertical', 'css'], ['box', 'exciting', 'dir4', 'right', 'css'], ['comb', 'exciting', 'hv', 'horizontal', 'css'],
  ['zoom', 'exciting', 'zoomTr', 'in', 'css'], ['random', 'exciting', null, null, 'css'],
  ['pan', 'dynamic', 'dir4', 'up', 'dyn'], ['ferrisWheel', 'dynamic', 'lr', 'right', 'dyn'], ['conveyor', 'dynamic', 'lr', 'right', 'dyn'], ['rotate', 'dynamic', 'dir4', 'right', 'dyn'],
  ['window', 'dynamic', 'hv', 'vertical', 'dyn'], ['orbit', 'dynamic', 'dir4', 'right', 'dyn'], ['flyThrough', 'dynamic', 'flyThrough', 'in', 'dyn'],
  ['clothesline', 'showcase', 'lr', 'left', 'css'], ['confetti', 'showcase', null, null, 'gl'], ['doorway', 'showcase', null, null, 'css'], ['drop', 'showcase', null, null, 'css'],
  ['fall', 'showcase', null, null, 'css'], ['grid', 'showcase', null, null, 'gl'], ['mosaic', 'showcase', 'lr', 'left', 'gl'], ['objectCube', 'showcase', 'dir4', 'left', 'obj'],
  ['objectFlip', 'showcase', 'dir4', 'left', 'obj'], ['objectPop', 'showcase', null, null, 'obj'], ['objectPush', 'showcase', 'dir4', 'left', 'obj'],
  ['objectRevolve', 'showcase', 'lr', 'left', 'obj'], ['objectZoom', 'showcase', null, null, 'obj'], ['pageFlip', 'showcase', 'lr', 'left', 'css'],
  ['reflection', 'showcase', null, null, 'css'], ['revolvingDoor', 'showcase', 'dir4', 'left', 'css'], ['scale', 'showcase', null, null, 'css'], ['shimmer', 'showcase', null, null, 'gl'],
  ['sparkle', 'showcase', null, null, 'gl'], ['swap', 'showcase', 'lr', 'left', 'css'], ['swing', 'showcase', 'lr', 'left', 'css'], ['swoosh', 'showcase', null, null, 'css'],
  ['twirl', 'showcase', null, null, 'css'], ['twist', 'showcase', 'lr', 'left', 'gl'], ['colorPlanes', 'showcase', 'dir4', 'left', 'gl'], ['droplet', 'showcase', null, null, 'gl'],
  ['checkerboard', 'showcase', null, null, 'css'],
  // package designfile: Iris / Move In / Pivot / Fade and Move / Fade Through Color / Anagram
  ['iris', 'showcase', 'io', 'out', 'css'], ['moveIn', 'showcase', 'dir4', 'left', 'css'], ['pivot', 'showcase', 'corner', 'downLeft', 'css'],
  ['fadeMove', 'showcase', 'dir4', 'left', 'css'], ['fadeThroughColor', 'showcase', null, null, 'css'], ['anagram', 'showcase', null, null, 'css'],
];
export const TRANSITIONS = TRANS.map((x) => x[0]);
export const TRANSITION_CATEGORIES = ['subtle', 'exciting', 'dynamic', 'showcase'];
export function transitionInfo(id) {
  const x = TRANS.find((y) => y[0] === id);
  return x ? { category: x[1], opts: x[2] ? OPTION_SETS[x[2]] : null, def: x[3], engine: x[4] } : null;
}
export const RANDOM_POOL = TRANS.filter((x) => x[0] !== 'none' && x[0] !== 'random' && x[0] !== 'transform' && x[0] !== 'cut').map((x) => x[0]);

/** Built-in sounds (synthesised with Web Audio by sounds.js). */
export const SOUNDS = ['applause', 'arrow', 'bomb', 'breeze', 'camera', 'cashRegister', 'chime', 'click', 'coin', 'drumRoll', 'explosion', 'hammer',
  'laser', 'pop', 'push', 'suction', 'swoosh', 'typewriter', 'voltage', 'whoosh', 'wind', 'bell'];

/** Dynamic (animated) background styles (render/dynamicBg.js). */
export const DYNAMIC_BACKGROUNDS = ['gradientFlow', 'waves', 'waveLine', 'bokeh', 'aurora', 'particles', 'blobs', 'mountains', 'starfield', 'prism', 'ripples', 'rainbow', 'glow', 'gridLines'];

// ─────────────── path geometry ───────────────

/** Parse an SVG path into absolute segments [{ c: 'M'|'L'|'C'|'Q'|'Z', p: [x, y, …] }]. */
export function parsePath(d) {
  const toks = String(d || '').match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
  const out = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0;
  const num = () => Number(toks[i++]);
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') { out.push({ c: 'Z', p: [] }); x = sx; y = sy; if (i < toks.length && !/[a-zA-Z]/.test(toks[i])) cmd = 'L'; continue; }
    if (i >= toks.length || /[a-zA-Z]/.test(toks[i])) { if (!/[a-zA-Z]/.test(toks[i] || '')) break; continue; }
    if (C === 'M') { x = num() + (rel ? x : 0); y = num() + (rel ? y : 0); sx = x; sy = y; out.push({ c: 'M', p: [x, y] }); cmd = rel ? 'l' : 'L'; }
    else if (C === 'L') { x = num() + (rel ? x : 0); y = num() + (rel ? y : 0); out.push({ c: 'L', p: [x, y] }); }
    else if (C === 'H') { x = num() + (rel ? x : 0); out.push({ c: 'L', p: [x, y] }); }
    else if (C === 'V') { y = num() + (rel ? y : 0); out.push({ c: 'L', p: [x, y] }); }
    else if (C === 'C') { const a = [num(), num(), num(), num(), num(), num()]; if (rel) for (let k = 0; k < 6; k += 2) { a[k] += x; a[k + 1] += y; } out.push({ c: 'C', p: a }); x = a[4]; y = a[5]; }
    else if (C === 'Q') { const a = [num(), num(), num(), num()]; if (rel) { a[0] += x; a[1] += y; a[2] += x; a[3] += y; } out.push({ c: 'C', p: [x + (2 / 3) * (a[0] - x), y + (2 / 3) * (a[1] - y), a[2] + (2 / 3) * (a[0] - a[2]), a[3] + (2 / 3) * (a[1] - a[3]), a[2], a[3]] }); x = a[2]; y = a[3]; }
    else { i++; }
    if (!out.length || out[0].c !== 'M') out.unshift({ c: 'M', p: [0, 0] });
  }
  return out;
}
const f2 = (v) => String(Math.round(v * 100) / 100);
export function pathToString(segs) {
  return segs.map((s) => (s.c === 'Z' ? 'Z' : `${s.c}${s.p.map(f2).join(' ')}`)).join(' ');
}
/** Points along the path: [{ x, y, a (tangent deg) }] — n samples by arc length. */
export function samplePath(d, n = 60) {
  const segs = typeof d === 'string' ? parsePath(d) : d;
  const pts = [];
  let x = 0, y = 0, sx = 0, sy = 0;
  for (const s of segs) {
    if (s.c === 'M') { x = sx = s.p[0]; y = sy = s.p[1]; if (!pts.length) pts.push([x, y]); }
    else if (s.c === 'L') { pts.push([s.p[0], s.p[1]]); x = s.p[0]; y = s.p[1]; }
    else if (s.c === 'Z') { pts.push([sx, sy]); x = sx; y = sy; }
    else if (s.c === 'C') {
      for (let k = 1; k <= 16; k++) {
        const t = k / 16, u = 1 - t;
        pts.push([u * u * u * x + 3 * u * u * t * s.p[0] + 3 * u * t * t * s.p[2] + t * t * t * s.p[4], u * u * u * y + 3 * u * u * t * s.p[1] + 3 * u * t * t * s.p[3] + t * t * t * s.p[5]]);
      }
      x = s.p[4]; y = s.p[5];
    }
  }
  if (pts.length < 2) return [{ x: 0, y: 0, a: 0 }, { x: 0, y: 0, a: 0 }];
  const acc = [0];
  for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = acc.at(-1) || 1;
  const out = [];
  let j = 1;
  for (let k = 0; k < n; k++) {
    const want = (k / (n - 1)) * L;
    while (j < acc.length - 1 && acc[j] < want) j++;
    const seg = acc[j] - acc[j - 1] || 1, t = Math.min(1, Math.max(0, (want - acc[j - 1]) / seg));
    const [ax, ay] = pts[j - 1], [bx, by] = pts[j];
    out.push({ x: ax + (bx - ax) * t, y: ay + (by - ay) * t, a: (Math.atan2(by - ay, bx - ax) * 180) / Math.PI });
  }
  return out;
}
export function pathLength(d) { const s = samplePath(d, 200); let L = 0; for (let i = 1; i < s.length; i++) L += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y); return L; }
/** The same path run backwards. */
export function reversePath(d) {
  const segs = parsePath(d);
  // list of drawn pieces with their start points
  const pieces = [];
  let x = 0, y = 0, sx = 0, sy = 0, closed = false;
  for (const s of segs) {
    if (s.c === 'M') { x = sx = s.p[0]; y = sy = s.p[1]; }
    else if (s.c === 'L') { pieces.push({ c: 'L', from: [x, y], to: [s.p[0], s.p[1]] }); x = s.p[0]; y = s.p[1]; }
    else if (s.c === 'C') { pieces.push({ c: 'C', from: [x, y], c1: [s.p[0], s.p[1]], c2: [s.p[2], s.p[3]], to: [s.p[4], s.p[5]] }); x = s.p[4]; y = s.p[5]; }
    else if (s.c === 'Z') { if (x !== sx || y !== sy) pieces.push({ c: 'L', from: [x, y], to: [sx, sy] }); x = sx; y = sy; closed = true; }
  }
  if (!pieces.length) return d;
  const out = [{ c: 'M', p: [...pieces.at(-1).to] }];
  for (let i = pieces.length - 1; i >= 0; i--) {
    const q = pieces[i];
    if (q.c === 'L') out.push({ c: 'L', p: [...q.from] });
    else out.push({ c: 'C', p: [...q.c2, ...q.c1, ...q.from] });
  }
  if (closed) out.push({ c: 'Z', p: [] });
  return pathToString(out);
}
/** Map every point of the path (fn([x, y]) → [x, y]). */
export function mapPath(d, fn) {
  return pathToString(parsePath(d).map((s) => {
    const p = [];
    for (let k = 0; k < s.p.length; k += 2) { const [a, b] = fn([s.p[k], s.p[k + 1]]); p.push(a, b); }
    return { c: s.c, p };
  }));
}
/** Shift so the path starts at 0,0. */
export function normalizePathStart(d) {
  const s = parsePath(d);
  const [x0, y0] = s[0]?.p || [0, 0];
  return mapPath(d, ([x, y]) => [x - x0, y - y0]);
}
export function pathBounds(d) {
  const s = samplePath(d, 120);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of s) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
/** Editable points: the end point of every segment (+ curve handles). */
export function pathPoints(d) {
  const segs = parsePath(d);
  return segs.map((s, i) => ({ i, c: s.c, p: s.p.slice() })).filter((s) => s.c !== 'Z');
}

const poly = (pts, close) => `M${pts.map(([x, y]) => `${f2(x)} ${f2(y)}`).join(' L')}${close ? ' Z' : ''}`;
/** Catmull-Rom → cubic Bézier through the points. */
export function smoothPath(pts, close = false) {
  if (pts.length < 3) return poly(pts, close);
  const P = close ? [pts.at(-1), ...pts, pts[0], pts[1]] : [pts[0], ...pts, pts.at(-1)];
  let d = `M${f2(pts[0][0])} ${f2(pts[0][1])}`;
  const n = close ? pts.length : pts.length - 1;
  for (let i = 1; i <= n; i++) {
    const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${f2(c1[0])} ${f2(c1[1])} ${f2(c2[0])} ${f2(c2[1])} ${f2(p2[0])} ${f2(p2[1])}`;
  }
  return d + (close ? ' Z' : '');
}
const DIRV = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1], upLeft: [-0.7071, -0.7071], upRight: [0.7071, -0.7071], downLeft: [-0.7071, 0.7071], downRight: [0.7071, 0.7071] };
export const dirVector = (d) => DIRV[d] || [0, 1];
const ring = (n, r, start = -Math.PI / 2, cy = r) => Array.from({ length: n }, (_, i) => { const a = start + (i / n) * Math.PI * 2; return [Math.cos(a) * r, cy + Math.sin(a) * r]; });

/**
 * A preset motion path (relative to the start point, slide px).
 * @param id   PATH_PRESETS key   @param S size (px)   @param dir option value
 */
export function presetPath(id, S = 200, dir) { return normalizePathStart(rawPreset(id, S, dir)); }
function rawPreset(id, S, dir) {
  const r = S / 2;
  switch (id) {
    case 'line': { const [dx, dy] = dirVector(dir || 'down'); return poly([[0, 0], [dx * S * 1.5, dy * S * 1.5]]); }
    case 'diagonal': { const [dx, dy] = dirVector(dir || 'downRight'); return poly([[0, 0], [dx * S * 1.5, dy * S * 1.5]]); }
    case 'arc': {
      const [dx, dy] = dirVector(dir || 'down');
      const L = S * 1.5, bulge = S * 0.6;
      const nx = -dy, ny = dx;   // perpendicular
      return `M0 0 C${f2(nx * bulge)} ${f2(ny * bulge)} ${f2(dx * L + nx * bulge)} ${f2(dy * L + ny * bulge)} ${f2(dx * L)} ${f2(dy * L)}`;
    }
    case 'turnDown': return `M0 0 L${f2(S)} 0 C${f2(S * 1.5)} 0 ${f2(S * 1.5)} 0 ${f2(S * 1.5)} ${f2(S * 0.5)} L${f2(S * 1.5)} ${f2(S * 1.2)}`;
    case 'turnUp': return `M0 0 L${f2(S)} 0 C${f2(S * 1.5)} 0 ${f2(S * 1.5)} 0 ${f2(S * 1.5)} ${f2(-S * 0.5)} L${f2(S * 1.5)} ${f2(-S * 1.2)}`;
    case 'sCurve': return smoothPath([[0, 0], [S * 0.5, S * 0.3], [0, S * 0.75], [-S * 0.5, S * 1.1], [0, S * 1.5]]);
    case 'sineWave': return smoothPath(Array.from({ length: 9 }, (_, i) => [i * S * 0.25, Math.sin((i / 8) * Math.PI * 4) * S * 0.3]));
    case 'zigzag': return poly(Array.from({ length: 7 }, (_, i) => [i * S * 0.3, i % 2 ? -S * 0.3 : 0]));
    case 'stairsDown': return poly([[0, 0], [S * 0.4, 0], [S * 0.4, S * 0.4], [S * 0.8, S * 0.4], [S * 0.8, S * 0.8], [S * 1.2, S * 0.8], [S * 1.2, S * 1.2]]);
    case 'bounceRight': case 'bounceLeft': {
      const sg = id === 'bounceLeft' ? -1 : 1;
      const pts = [[0, 0]];
      let x = 0, h = S * 0.8;
      for (let k = 0; k < 4; k++) { pts.push([sg * (x + S * 0.2), -h * 0.6]); x += S * 0.4; pts.push([sg * x, S * 0.5]); h *= 0.55; }
      return smoothPath(pts);
    }
    case 'decayingWave': return smoothPath(Array.from({ length: 13 }, (_, i) => [i * S * 0.15, Math.sin((i / 12) * Math.PI * 6) * S * 0.45 * (1 - i / 13)]));
    case 'spring': return smoothPath(Array.from({ length: 25 }, (_, i) => { const a = (i / 24) * Math.PI * 8; return [Math.cos(a) * S * 0.3 - S * 0.3 + i * S * 0.06, Math.sin(a) * S * 0.3]; }));
    case 'curvyRight': return smoothPath([[0, 0], [S * 0.4, -S * 0.4], [S * 0.8, S * 0.1], [S * 1.1, -S * 0.5], [S * 1.5, 0]]);
    case 'funnel': return smoothPath(Array.from({ length: 25 }, (_, i) => { const a = (i / 24) * Math.PI * 6, k = 1 - i / 26; return [Math.sin(a) * S * 0.6 * k, (i / 24) * S * 1.4]; }));
    case 'spiralPath': return smoothPath(Array.from({ length: 33 }, (_, i) => { const a = (i / 32) * Math.PI * 6, k = 1 - i / 33; return [Math.sin(a) * S * 0.7 * k, -Math.cos(a) * S * 0.7 * k + S * 0.7]; }));
    case 'circle': return smoothPath(ring(12, r), true);
    case 'square': return poly([[0, 0], [S, 0], [S, S], [0, S]], true);
    case 'triangle': return poly([[0, 0], [S * 0.5, S * 0.87], [-S * 0.5, S * 0.87]], true);
    case 'diamondPath': return poly([[0, 0], [r, r], [0, S], [-r, r]], true);
    case 'pentagon': return poly(ring(5, r), true);
    case 'hexagon': return poly(ring(6, r), true);
    case 'octagon': return poly(ring(8, r, -Math.PI / 2 - Math.PI / 8), true);
    case 'star': return poly(Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + (i / 10) * Math.PI * 2, rr = i % 2 ? r * 0.42 : r; return [Math.cos(a) * rr, r + Math.sin(a) * rr]; }), true);
    case 'heart': return `M0 ${f2(S * 0.25)} C0 0 ${f2(-S * 0.5)} 0 ${f2(-S * 0.5)} ${f2(S * 0.3)} C${f2(-S * 0.5)} ${f2(S * 0.6)} 0 ${f2(S * 0.8)} 0 ${f2(S)} C0 ${f2(S * 0.8)} ${f2(S * 0.5)} ${f2(S * 0.6)} ${f2(S * 0.5)} ${f2(S * 0.3)} C${f2(S * 0.5)} 0 0 0 0 ${f2(S * 0.25)} Z`;
    case 'teardrop': return `M0 0 C${f2(S * 0.15)} ${f2(S * 0.3)} ${f2(S * 0.5)} ${f2(S * 0.5)} ${f2(S * 0.5)} ${f2(S * 0.75)} C${f2(S * 0.5)} ${f2(S * 1.05)} ${f2(-S * 0.5)} ${f2(S * 1.05)} ${f2(-S * 0.5)} ${f2(S * 0.75)} C${f2(-S * 0.5)} ${f2(S * 0.5)} ${f2(-S * 0.15)} ${f2(S * 0.3)} 0 0 Z`;
    case 'crescent': return `M0 0 C${f2(S * 0.7)} ${f2(S * 0.1)} ${f2(S * 0.7)} ${f2(S * 0.9)} 0 ${f2(S)} C${f2(S * 0.35)} ${f2(S * 0.7)} ${f2(S * 0.35)} ${f2(S * 0.3)} 0 0 Z`;
    case 'figure8': return smoothPath(Array.from({ length: 16 }, (_, i) => { const a = (i / 16) * Math.PI * 2; return [Math.sin(a) * S * 0.6, Math.sin(2 * a) * S * 0.25]; }), true);
    case 'loop': return smoothPath([[0, 0], [S * 0.6, -S * 0.1], [S * 0.9, -S * 0.5], [S * 0.6, -S * 0.8], [S * 0.3, -S * 0.5], [S * 0.6, -S * 0.1], [S * 1.4, 0]]);
    case 'peanut': return smoothPath(Array.from({ length: 16 }, (_, i) => { const a = (i / 16) * Math.PI * 2; const rr = r * (1 + 0.3 * Math.cos(2 * a)); return [Math.sin(a) * rr * 1.2, r - Math.cos(a) * rr * 0.8]; }), true);
    default: return poly([[0, 0], [S * 1.5, 0]]);
  }
}

// ─────────────── step model ───────────────

/** Number of separately animated units of an animation (text levels / chart parts), 1 = whole object. */
export function animUnits(a, el) {
  if (!el) return 1;
  if (el.type === 'chart' && a.chartBy && a.chartBy !== 'one') {
    const { nS, nC, pie } = chartPartCounts(el.chart);   // package charts: visible series / categories of every chart type
    let n = 1;
    if (a.chartBy === 'series') n = pie ? nC : nS;
    else if (a.chartBy === 'category') n = pie ? nC : nC;
    else n = pie ? nC : nS * nC;
    return Math.max(1, n + (a.chartBackground !== false ? 1 : 0));
  }
  const lvl = textLevelOf(a);
  if (lvl > 0 && el.text?.paragraphs?.length) return paragraphGroups(el.text.paragraphs, lvl).length || 1;
  return 1;
}
/** Group text: 0 = as one object, 1..5 = by Nth level paragraphs, -1 = all paragraphs at once. */
export function textLevelOf(a) { const l = a.textLevel ?? (a.byParagraph ? 1 : 0); return l === -1 ? 99 : l; }
/** Paragraph indices grouped "by Nth level": a group starts at each paragraph with level < N. */
export function paragraphGroups(paras, lvl) {
  const groups = [];
  paras.forEach((p, i) => {
    const empty = !(p.runs || []).some((r) => (r.text || '').trim());
    if (empty) { if (groups.length) groups.at(-1).push(i); return; }
    if ((p.level || 0) < lvl || !groups.length) groups.push([i]);
    else groups.at(-1).push(i);
  });
  return groups;
}

/**
 * The slide's build steps. Animations with a trigger are left out (triggers()).
 * Each item: { ...animation, unit, units, start } — text / chart units follow their parent
 * (by click when the parent starts on click, else after the previous).
 * @returns step[] — step 0 runs on entry, each later step on a click.
 */
export function buildSteps(slide, { noAnimation = false } = {}) {
  const steps = [[]];
  if (noAnimation) return steps;
  const find = elementFinder(slide);
  for (const a of slide.animations || []) {
    if (a.trigger) continue;
    for (const it of expandUnits(a, find(a.target))) {
      if (it.start === 'click') steps.push([it]);
      else steps.at(-1).push(it);
    }
  }
  return steps;
}
export function expandUnits(a, el) {
  const n = animUnits(a, el);
  const list = [];
  const order = Array.from({ length: n }, (_, i) => i);
  if (a.reverseOrder && n > 1) {
    const bg = el?.type === 'chart' && a.chartBackground !== false ? order.shift() : null;
    order.reverse();
    if (bg != null) order.unshift(bg);
  }
  // later units: all at once → with the first; "automatically after" n s → after; else per click / after
  const auto = a.textAutoAfter != null && a.textAutoAfter !== '';
  const later = a.textLevel === -1 ? 'with' : auto ? 'after' : (a.start === 'click' ? 'click' : 'after');
  order.forEach((u, k) => list.push({ ...a, unit: n > 1 ? u : null, units: n, start: k === 0 ? a.start : later, delay: k === 0 ? a.delay : (auto ? Number(a.textAutoAfter) || 0 : 0) }));
  return list;
}
/** Triggered sequences: key → steps (each click of the trigger runs the next step). */
export function triggerSequences(slide) {
  const map = new Map();
  const find = elementFinder(slide);
  for (const a of slide.animations || []) {
    if (!a.trigger) continue;
    const key = a.trigger.kind === 'bookmark' ? `bm:${a.trigger.element}:${a.trigger.bookmark}` : `click:${a.trigger.element}`;
    if (!map.has(key)) map.set(key, { trigger: a.trigger, steps: [] });
    const seq = map.get(key);
    for (const it of expandUnits(a, find(a.target))) {
      if (!seq.steps.length || it.start === 'click') seq.steps.push([it]);
      else seq.steps.at(-1).push(it);
    }
  }
  return map;
}
function elementFinder(slide) {
  const m = new Map();
  const walk = (list) => { for (const e of list || []) { m.set(e.id, e); if (e.type === 'group') walk(e.children); } };
  walk(slide?.elements);
  return (id) => m.get(id) || null;
}

/**
 * Timeline of one click step: [{ a, begin, end }] in seconds (With / After Previous, delays,
 * repeats). Used by the engine and by the Animation Pane's timeline bars.
 */
export function stepTimeline(list, durationOf = animDuration) {
  const out = [];
  let groupStart = 0, lastEnd = 0;
  for (const a of list) {
    const base = a.start === 'after' ? lastEnd : groupStart;
    if (a.start === 'after') groupStart = base;
    const begin = base + (a.delay || 0);
    const end = begin + durationOf(a);
    out.push({ a, begin, end });
    lastEnd = Math.max(lastEnd, end);
  }
  return out;
}
/** Seconds an animation item takes (text by word / letter stretches it; repeats multiply). */
export function animDuration(a, unitCount = 1) {
  const d = a.effect === 'appear' || a.effect === 'disappear' ? 0.01 : Math.max(0.05, a.duration ?? 0.5);
  const rep = typeof a.repeat === 'number' && a.repeat > 1 ? a.repeat : 1;
  const textSpread = unitCount > 1 ? (unitCount - 1) * d * ((a.textDelay ?? 10) / 100) : 0;
  return d * rep + textSpread;
}
