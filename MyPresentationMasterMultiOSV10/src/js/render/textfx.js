// Text effects and shape effects: shadow (outer / inner / perspective), glow, soft edges,
// reflection, bevel & 3-D format (SVG lighting filters), 3-D rotation (CSS perspective
// transforms), text fill / outline, art text Transform (per-glyph warped SVG text), text
// direction, tab stops. Used by render.js / text.js for every mode (editor, thumbnails, show,
// image / PDF export and print), so everything here is inline CSS / inline SVG.
// The preset tables (shape styles, art text styles, shadow / glow / reflection / bevel /
// 3-D rotation / transform galleries) live here too. DOM-free except measureText().
import { resolveColor, resolveFont } from '../core/model.js';
import { escapeHtml } from '../core/util.js';
import { fillCss, svgPaint } from './fill.js';
import { shapeGeometry } from './shapes.js';
import { parsePath, mapCmds, flattenCmds, ringArea } from './pathBool.js';

const PT = 96 / 72;
const num = (v, d = 2) => Number((+v || 0).toFixed(d));

// ── colour helpers ──
function hexA(c, a = 1) {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c || '');
  if (!m) return c || '#000000';
  const base = m[2] ? parseInt(m[2], 16) / 255 : 1;
  return `rgba(${parseInt(m[1].slice(0, 2), 16)},${parseInt(m[1].slice(2, 4), 16)},${parseInt(m[1].slice(4, 6), 16)},${num(base * a, 3)})`;
}
function splitAlpha(c) {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c || '');
  if (!m) return { color: c || '#000000', opacity: 1 };
  return { color: `#${m[1]}`, opacity: m[2] ? parseInt(m[2], 16) / 255 : 1 };
}
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

// ── presets ──
const SH = '#00000073';
export const SHADOW_PRESETS = {
  outer: [
    { id: 'outerBR', dx: 4, dy: 4, blur: 6 }, { id: 'outerB', dx: 0, dy: 5, blur: 6 }, { id: 'outerBL', dx: -4, dy: 4, blur: 6 },
    { id: 'outerR', dx: 5, dy: 0, blur: 6 }, { id: 'outerC', dx: 0, dy: 0, blur: 12 }, { id: 'outerL', dx: -5, dy: 0, blur: 6 },
    { id: 'outerTR', dx: 4, dy: -4, blur: 6 }, { id: 'outerT', dx: 0, dy: -5, blur: 6 }, { id: 'outerTL', dx: -4, dy: -4, blur: 6 },
  ].map((p) => ({ ...p, kind: 'outer', color: SH })),
  inner: [
    { id: 'innerTL', dx: 4, dy: 4, blur: 6 }, { id: 'innerT', dx: 0, dy: 5, blur: 6 }, { id: 'innerTR', dx: -4, dy: 4, blur: 6 },
    { id: 'innerL', dx: 5, dy: 0, blur: 6 }, { id: 'innerC', dx: 0, dy: 0, blur: 14 }, { id: 'innerR', dx: -5, dy: 0, blur: 6 },
    { id: 'innerBL', dx: 4, dy: -4, blur: 6 }, { id: 'innerB', dx: 0, dy: -5, blur: 6 }, { id: 'innerBR', dx: -4, dy: -4, blur: 6 },
  ].map((p) => ({ ...p, kind: 'inner', color: '#00000080' })),
  perspective: [
    { id: 'perspUL', dx: 0, dy: 0, blur: 8, skew: 40, scale: 0.4, up: true }, { id: 'perspUR', dx: 0, dy: 0, blur: 8, skew: -40, scale: 0.4, up: true },
    { id: 'perspBelow', dx: 0, dy: 6, blur: 6, skew: 0, scale: -0.25 }, { id: 'perspLL', dx: 0, dy: 0, blur: 8, skew: 40, scale: -0.35 }, { id: 'perspLR', dx: 0, dy: 0, blur: 8, skew: -40, scale: -0.35 },
  ].map((p) => ({ ...p, kind: 'perspective', color: '#00000059' })),
};
export const GLOW_SIZES = [5, 8, 11, 18].map((pt) => Math.round(pt * PT));
export const GLOW_COLORS = ['theme:accent1', 'theme:accent2', 'theme:accent3', 'theme:accent4', 'theme:accent5', 'theme:accent6'];
export const REFLECTION_PRESETS = [
  { id: 'tightTouch', size: 33, gap: 0, opacity: 0.5 }, { id: 'halfTouch', size: 50, gap: 0, opacity: 0.5 }, { id: 'fullTouch', size: 100, gap: 0, opacity: 0.5 },
  { id: 'tight4', size: 33, gap: 5, opacity: 0.5 }, { id: 'half4', size: 50, gap: 5, opacity: 0.5 }, { id: 'full4', size: 100, gap: 5, opacity: 0.5 },
  { id: 'tight8', size: 33, gap: 11, opacity: 0.5 }, { id: 'half8', size: 50, gap: 11, opacity: 0.5 }, { id: 'full8', size: 100, gap: 11, opacity: 0.5 },
];
export const SOFT_EDGE_SIZES = [1, 2.5, 5, 10, 25, 50].map((pt) => Math.round(pt * PT * 10) / 10);
// bevel profiles: transfer table applied to the blurred alpha (height map shape)
export const BEVELS = {
  circle: { table: '0 0.55 0.8 0.93 1', w: 8, h: 8 }, relaxedInset: { table: '0 0.25 0.6 0.9 1', w: 8, h: 8 }, cross: { table: '0 1 0.4 1', w: 8, h: 8 },
  coolSlant: { table: '0 0.6 1 1', w: 8, h: 8 }, angle: { table: '0 1', w: 8, h: 8 }, softRound: { table: '0 0.7 0.9 1 1', w: 8, h: 8 },
  convex: { table: '0 0.9 1 1', w: 8, h: 8 }, slope: { table: '0 0.5 1', w: 8, h: 8 }, divot: { table: '0 1 0.2 1', w: 8, h: 8 },
  riblet: { table: '0 1 0 1 0 1', w: 8, h: 8 }, hardEdge: { table: '0 1 1 1 1', w: 8, h: 8 }, artDeco: { table: '0 0.5 0.5 1 1', w: 8, h: 8 },
};
export const MATERIALS = {
  matte: { spec: 0.15, exp: 8, diff: 1 }, warmMatte: { spec: 0.2, exp: 8, diff: 1, tint: '#fff3e0' }, plastic: { spec: 0.9, exp: 22, diff: 1 }, metal: { spec: 1.3, exp: 9, diff: 0.85, tint: '#e8eef5' },
  darkEdge: { spec: 0.5, exp: 14, diff: 0.7 }, softEdge: { spec: 0.4, exp: 10, diff: 1.1 }, flat: { spec: 0, exp: 1, diff: 1, flat: true }, wireframe: { spec: 0, exp: 1, diff: 1, wire: true },
  powder: { spec: 0.3, exp: 6, diff: 1.05 }, translucentPowder: { spec: 0.4, exp: 6, diff: 1.05, alpha: 0.75 }, clear: { spec: 1, exp: 30, diff: 1, alpha: 0.55 }, softmetal: { spec: 1, exp: 14, diff: 0.9, tint: '#eef2f7' },
};
export const LIGHTINGS = {
  threePt: { az: 225, el: 45, color: '#ffffff', k: 1 }, balanced: { az: 225, el: 55, color: '#ffffff', k: 0.85 }, soft: { az: 225, el: 65, color: '#ffffff', k: 0.6 },
  harsh: { az: 225, el: 30, color: '#ffffff', k: 1.4 }, flood: { az: 270, el: 70, color: '#ffffff', k: 1.1 }, contrasting: { az: 200, el: 35, color: '#ffffff', k: 1.3 },
  morning: { az: 210, el: 40, color: '#fff1d6', k: 1 }, sunrise: { az: 200, el: 25, color: '#ffd6a5', k: 1.1 }, sunset: { az: 160, el: 25, color: '#ffb48a', k: 1.1 },
  chilly: { az: 225, el: 45, color: '#d6e8ff', k: 1 }, freezing: { az: 225, el: 45, color: '#bcd9ff', k: 1.1 }, flat: { az: 225, el: 90, color: '#ffffff', k: 0.4 },
  twoPt: { az: 240, el: 40, color: '#ffffff', k: 1 }, glow: { az: 225, el: 60, color: '#fff8e1', k: 0.9 }, brightRoom: { az: 225, el: 70, color: '#ffffff', k: 0.8 },
};
// 3-D rotation presets: OOXML camera preset → x (lon), y (lat), z (rev), persp (fov)
export const ROT3D_PRESETS = [
  // parallel
  { id: 'isometricLeftDown', cat: 'parallel', x: 45, y: 35, z: 0, persp: 0 }, { id: 'isometricRightUp', cat: 'parallel', x: 315, y: 35, z: 0, persp: 0 },
  { id: 'isometricTopUp', cat: 'parallel', x: 314.7, y: 324.6, z: 60.2, persp: 0 }, { id: 'isometricTopDown', cat: 'parallel', x: 45.3, y: 324.6, z: 299.8, persp: 0 },
  { id: 'isometricBottomUp', cat: 'parallel', x: 314.7, y: 35.4, z: 299.8, persp: 0 }, { id: 'isometricBottomDown', cat: 'parallel', x: 45.3, y: 35.4, z: 60.2, persp: 0 },
  { id: 'isometricOffAxis1Left', cat: 'parallel', x: 64, y: 18, z: 0, persp: 0 }, { id: 'isometricOffAxis1Right', cat: 'parallel', x: 334, y: 18, z: 0, persp: 0 },
  { id: 'isometricOffAxis2Left', cat: 'parallel', x: 26, y: 18, z: 0, persp: 0 }, { id: 'isometricOffAxis2Right', cat: 'parallel', x: 296, y: 18, z: 0, persp: 0 },
  { id: 'isometricOffAxis3Left', cat: 'parallel', x: 64, y: 342, z: 0, persp: 0 }, { id: 'isometricOffAxis3Right', cat: 'parallel', x: 334, y: 342, z: 0, persp: 0 },
  { id: 'obliqueTopLeft', cat: 'oblique', x: 0, y: 0, z: 0, persp: 0, oblique: [-1, -1] }, { id: 'obliqueTopRight', cat: 'oblique', x: 0, y: 0, z: 0, persp: 0, oblique: [1, -1] },
  { id: 'obliqueBottomLeft', cat: 'oblique', x: 0, y: 0, z: 0, persp: 0, oblique: [-1, 1] }, { id: 'obliqueBottomRight', cat: 'oblique', x: 0, y: 0, z: 0, persp: 0, oblique: [1, 1] },
  // perspective
  { id: 'perspectiveFront', cat: 'perspective', x: 0, y: 0, z: 0, persp: 45 }, { id: 'perspectiveLeft', cat: 'perspective', x: 20, y: 0, z: 0, persp: 45 },
  { id: 'perspectiveRight', cat: 'perspective', x: 340, y: 0, z: 0, persp: 45 }, { id: 'perspectiveAbove', cat: 'perspective', x: 0, y: 340, z: 0, persp: 45 },
  { id: 'perspectiveBelow', cat: 'perspective', x: 0, y: 20, z: 0, persp: 45 }, { id: 'perspectiveAboveLeftFacing', cat: 'perspective', x: 15, y: 335, z: 5, persp: 45 },
  { id: 'perspectiveAboveRightFacing', cat: 'perspective', x: 345, y: 335, z: 355, persp: 45 }, { id: 'perspectiveContrastingLeftFacing', cat: 'perspective', x: 43.9, y: 10.4, z: 356.4, persp: 45 },
  { id: 'perspectiveContrastingRightFacing', cat: 'perspective', x: 316.1, y: 10.4, z: 3.6, persp: 45 }, { id: 'perspectiveHeroicLeftFacing', cat: 'perspective', x: 34.5, y: 8.1, z: 357.6, persp: 80 },
  { id: 'perspectiveHeroicRightFacing', cat: 'perspective', x: 325.5, y: 8.1, z: 2.4, persp: 80 }, { id: 'perspectiveRelaxed', cat: 'perspective', x: 0, y: 309.6, z: 0, persp: 45 },
  { id: 'perspectiveRelaxedModerately', cat: 'perspective', x: 0, y: 324.8, z: 0, persp: 45 },
];
export const WARPS = ['textPlain', 'textArchUp', 'textArchDown', 'textCircle', 'textButton', 'textWave1', 'textWave2', 'textDoubleWave1', 'textInflate', 'textDeflate',
  'textInflateTop', 'textInflateBottom', 'textDeflateTop', 'textDeflateBottom', 'textSlantUp', 'textSlantDown', 'textChevron', 'textChevronInverted', 'textTriangle', 'textTriangleInverted',
  'textCanUp', 'textCanDown', 'textCurveUp', 'textCurveDown', 'textFadeRight', 'textFadeLeft', 'textFadeUp', 'textFadeDown', 'textCascadeUp', 'textCascadeDown', 'textRingInside', 'textRingOutside', 'textStop'];

// Shape Styles: 7 colours × 6 intensities (the shape style gallery)
const STYLE_COLORS = ['theme:text', 'theme:accent1', 'theme:accent2', 'theme:accent3', 'theme:accent4', 'theme:accent5', 'theme:accent6'];
export const SHAPE_STYLES = [];
for (const [row, kind] of ['outline', 'fill', 'light', 'subtle', 'moderate', 'intense'].entries()) {
  for (const c of STYLE_COLORS) {
    const s = { id: `${kind}-${c.slice(6)}`, row, kind, color: c };
    if (kind === 'outline') Object.assign(s, { fill: { type: 'solid', color: 'theme:bg' }, line: { color: c, width: 2 }, text: c === 'theme:text' ? 'theme:text' : c });
    if (kind === 'fill') Object.assign(s, { fill: { type: 'solid', color: c }, line: { color: c, width: 1 }, text: 'theme:bg' });
    if (kind === 'light') Object.assign(s, { fill: { type: 'solid', color: `${c}` }, light: true, line: { color: c, width: 1.5 }, text: c });
    if (kind === 'subtle') Object.assign(s, { grad: 'subtle', line: { color: c, width: 1 }, text: 'theme:text' });
    if (kind === 'moderate') Object.assign(s, { grad: 'moderate', line: null, text: 'theme:bg', shadow: { kind: 'outer', color: '#00000059', blur: 6, dx: 0, dy: 3 } });
    if (kind === 'intense') Object.assign(s, { grad: 'intense', line: null, text: 'theme:bg', shadow: { kind: 'outer', color: '#00000073', blur: 8, dx: 0, dy: 4 }, format3d: { bevel: { kind: 'circle', w: 6, h: 6 }, material: 'plastic', lighting: 'threePt' } });
    SHAPE_STYLES.push(s);
  }
}
/** Apply a shape style preset to an element (mutates). theme: to tint the light variant. */
export function applyShapeStyle(e, s, theme) {
  const base = resolveColor(s.color, theme) || '#3b82f6';
  if (e.fill !== undefined) {
    if (s.grad) {
      const k = { subtle: [0.85, 0.55], moderate: [0.25, -0.15], intense: [0.1, -0.35] }[s.grad];
      e.fill = { type: 'gradient', kind: 'linear', angle: 180, stops: [{ pos: 0, color: shade(base, k[0]) }, { pos: 1, color: shade(base, k[1]) }] };
    } else if (s.light) e.fill = { type: 'solid', color: shade(base, 0.8) };
    else e.fill = JSON.parse(JSON.stringify(s.fill));
  }
  if (e.line !== undefined) e.line = s.line ? { ...(e.line || {}), color: s.line.color, width: s.line.width, dash: e.line?.dash || 'solid' } : { ...(e.line || { color: base }), width: 0 };
  e.shadow = s.shadow ? { ...s.shadow } : null;
  e.format3d = s.format3d ? JSON.parse(JSON.stringify(s.format3d)) : null;
  if (e.text) for (const p of e.text.paragraphs) for (const r of p.runs) r.color = s.text;
}
/** Lighten (k > 0) or darken (k < 0) a hex colour. */
export function shade(hex, k) {
  const m = /^#([0-9a-f]{6})/i.exec(hex || '');
  if (!m) return hex;
  const c = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  const out = c.map((v) => Math.round(k >= 0 ? v + (255 - v) * k : v * (1 + k)));
  return `#${out.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('')}`;
}

// Art text styles: run props (+ text-level reflection / bevel)
export const ART_TEXT_STYLES = [
  { id: 'w1', run: { color: 'theme:text' } },
  { id: 'w2', run: { color: 'theme:accent1', shadow: { kind: 'outer', color: '#00000066', blur: 4, dx: 3, dy: 3 } } },
  { id: 'w3', run: { color: 'theme:accent2', outline: { width: 1.5, color: '#ffffff' }, shadow: { kind: 'outer', color: '#00000080', blur: 2, dx: 2, dy: 2 } } },
  { id: 'w4', run: { color: '#ffffff', outline: { width: 2, color: 'theme:accent1' } } },
  { id: 'w5', run: { color: 'theme:accent4', glow: { color: 'theme:accent4', size: 8 } } },
  { id: 'w6', run: { fill: { type: 'gradient', kind: 'linear', angle: 180, stops: [{ pos: 0, color: '#ffd54f' }, { pos: 1, color: '#e65100' }] }, outline: { width: 1, color: '#7a2e00' } } },
  { id: 'w7', run: { fill: { type: 'gradient', kind: 'linear', angle: 180, stops: [{ pos: 0, color: '#e3f2fd' }, { pos: 0.5, color: '#64b5f6' }, { pos: 1, color: '#0d47a1' }] } }, text: { reflection: { opacity: 0.45, gap: 0, size: 50 } } },
  { id: 'w8', run: { color: 'theme:accent1' }, text: { format3d: { bevel: { kind: 'circle', w: 4, h: 4 }, material: 'plastic', lighting: 'threePt' } } },
  { id: 'w9', run: { color: '#ffffff', glow: { color: 'theme:accent1', size: 11 } } },
  { id: 'w10', run: { color: 'theme:accent6', shadow: { kind: 'inner', color: '#00000099', blur: 3, dx: 2, dy: 2 } } },
  { id: 'w11', run: { fill: { type: 'gradient', kind: 'linear', angle: 180, stops: [{ pos: 0, color: '#f5f5f5' }, { pos: 0.45, color: '#9e9e9e' }, { pos: 0.55, color: '#616161' }, { pos: 1, color: '#e0e0e0' }] }, outline: { width: 1, color: '#424242' } } },
  { id: 'w12', run: { color: 'theme:accent2', glow: { color: '#ffffff', size: 6 }, shadow: { kind: 'outer', color: '#00000066', blur: 8, dx: 0, dy: 4 } } },
  { id: 'w13', run: { color: 'transparent', outline: { width: 2, color: 'theme:accent1' } } },
  { id: 'w14', run: { fill: { type: 'gradient', kind: 'linear', angle: 90, stops: [{ pos: 0, color: '#ff4081' }, { pos: 0.5, color: '#7c4dff' }, { pos: 1, color: '#00b0ff' }] } } },
  { id: 'w15', run: { color: 'theme:accent3', outline: { width: 1, color: '#ffffff' } }, text: { reflection: { opacity: 0.4, gap: 2, size: 33 } } },
  { id: 'w16', run: { color: 'theme:accent5', shadow: { kind: 'perspective', color: '#00000059', blur: 6, dx: 0, dy: 0, skew: 40, scale: 0.4 } } },
  { id: 'w17', run: { color: '#fff59d', outline: { width: 1.5, color: '#f57f17' }, glow: { color: '#ffeb3b', size: 8 } } },
  { id: 'w18', run: { color: 'theme:accent1' }, text: { format3d: { bevel: { kind: 'angle', w: 3, h: 3 }, depth: { size: 6, color: '#1e3a8a' }, material: 'metal', lighting: 'balanced' }, rot3d: { preset: 'perspectiveRelaxedModerately', x: 0, y: 324.8, z: 0, persp: 45 } } },
  { id: 'w19', run: { fill: { type: 'gradient', kind: 'linear', angle: 180, stops: [{ pos: 0, color: '#b2ebf2' }, { pos: 1, color: '#006064' }] }, shadow: { kind: 'outer', color: '#00000080', blur: 3, dx: 3, dy: 3 } } },
  { id: 'w20', run: { color: '#212121', glow: { color: '#ffffff', size: 4 }, outline: { width: 0.75, color: '#ffffff' } } },
];
const ART_TEXT_RUN_KEYS = ['color', 'fill', 'outline', 'shadow', 'glow'];
/** Apply an art text style to a text body (all runs). */
export function applyArtText(tb, s) {
  for (const p of tb.paragraphs) for (const r of p.runs) {
    for (const k of ART_TEXT_RUN_KEYS) delete r[k];
    Object.assign(r, JSON.parse(JSON.stringify(s.run)));
    if (r.color === 'transparent') { r.color = '#ffffff00'; }
  }
  tb.reflection = s.text?.reflection ? { ...s.text.reflection } : null;
  tb.format3d = s.text?.format3d ? JSON.parse(JSON.stringify(s.text.format3d)) : null;
  tb.rot3d = s.text?.rot3d ? { ...s.text.rot3d } : null;
}
export function artTextRunProps(s) { const o = {}; for (const k of ART_TEXT_RUN_KEYS) o[k] = null; Object.assign(o, JSON.parse(JSON.stringify(s.run))); if (o.color === 'transparent') o.color = '#ffffff00'; return o; }

// ── element effects ──
function shadowFilterCss(sh, theme) {
  const c = hexA(resolveColor(sh.color || '#00000066', theme));
  return `drop-shadow(${num(sh.dx ?? 4)}px ${num(sh.dy ?? 6)}px ${num(Math.max(0, sh.blur ?? 10) / 2)}px ${c})`;
}
function glowCss(g, theme) {
  const c = hexA(resolveColor(g.color || 'theme:accent1', theme), 0.75);
  const s = Math.max(1, g.size || 8);
  return `drop-shadow(0 0 ${num(s / 2)}px ${c}) drop-shadow(0 0 ${num(s / 3)}px ${c})`;
}
function innerShadowFilter(id, sh, theme) {
  const { color, opacity } = splitAlpha(resolveColor(sh.color || '#00000080', theme));
  return `<filter id="${id}" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">`
    + '<feComponentTransfer in="SourceAlpha" result="inv"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>'
    + `<feGaussianBlur in="inv" stdDeviation="${num(Math.max(0.5, (sh.blur ?? 6) / 2))}" result="b"/><feOffset in="b" dx="${num(sh.dx ?? 0)}" dy="${num(sh.dy ?? 0)}" result="o"/>`
    + `<feFlood flood-color="${color}" flood-opacity="${num(opacity, 3)}"/><feComposite in2="o" operator="in" result="c"/><feComposite in="c" in2="SourceAlpha" operator="in" result="sh"/>`
    + '<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="sh"/></feMerge></filter>';
}
function softEdgeFilter(id, r) {
  return `<filter id="${id}" x="-5%" y="-5%" width="110%" height="110%"><feMorphology in="SourceAlpha" operator="erode" radius="${num(r / 2)}" result="e"/>`
    + `<feGaussianBlur in="e" stdDeviation="${num(r / 2)}" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter>`;
}
function bevelFilter(id, f3) {
  const bv = f3.bevel ? { ...BEVELS[f3.bevel.kind] || BEVELS.circle, ...f3.bevel } : null;
  const mat = MATERIALS[f3.material] || MATERIALS.plastic;
  const li = LIGHTINGS[f3.lighting] || LIGHTINGS.threePt;
  const az = ((li.az + (f3.lightAngle || 0)) % 360 + 360) % 360;
  const w = Math.max(1, bv?.w ?? 6), hgt = Math.max(0.5, bv?.h ?? 6);
  if (mat.flat || !bv) return '';
  const table = (BEVELS[bv.kind] || BEVELS.circle).table;
  // diffuse light scaled so a flat face keeps its colour (slopes toward the light brighten, away
  // darken); specular highlights only on the bevelled rim
  const el = Math.max(20, li.el);
  const k1 = 1 / Math.max(0.2, Math.sin((el * Math.PI) / 180) * (mat.diff || 1));
  let s = `<filter id="${id}" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">`
    + `<feGaussianBlur in="SourceAlpha" stdDeviation="${num(w / 2)}" result="blur"/>`
    + `<feComponentTransfer in="blur" result="hm"><feFuncA type="table" tableValues="${table}"/></feComponentTransfer>`
    + `<feDiffuseLighting in="hm" surfaceScale="${num(hgt / 2)}" diffuseConstant="${num(mat.diff || 1)}" lighting-color="${mat.tint || '#ffffff'}" result="diff"><feDistantLight azimuth="${az}" elevation="${el}"/></feDiffuseLighting>`
    + `<feComposite in="SourceGraphic" in2="diff" operator="arithmetic" k1="${num(k1, 3)}" k2="0" k3="0" k4="0" result="lit"/>`
    + `<feSpecularLighting in="hm" surfaceScale="${num(hgt / 2 * li.k)}" specularConstant="${num(mat.spec * li.k)}" specularExponent="${mat.exp}" lighting-color="${li.color}" result="spec"><feDistantLight azimuth="${az}" elevation="${li.el}"/></feSpecularLighting>`
    + `<feMorphology in="SourceAlpha" operator="erode" radius="${num(w)}" result="inner"/>`
    + '<feComposite in="SourceAlpha" in2="inner" operator="out" result="rimHard"/>'
    + `<feGaussianBlur in="rimHard" stdDeviation="${num(Math.max(0.5, w / 4))}" result="rim"/>`
    + '<feComposite in="spec" in2="rim" operator="in" result="specIn"/>'
    + '<feComposite in="lit" in2="specIn" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="out"/>';
  if (mat.alpha) s += `<feComponentTransfer in="out" result="out2"><feFuncA type="linear" slope="${mat.alpha}"/></feComponentTransfer><feComposite in="out2" in2="SourceAlpha" operator="in"/>`;
  else s += '<feComposite in="out" in2="SourceAlpha" operator="in"/>';
  return `${s}</filter>`;
}
function wireFilter(id) {
  return `<filter id="${id}"><feMorphology in="SourceAlpha" operator="erode" radius="1.2" result="e"/><feComposite in="SourceGraphic" in2="e" operator="out"/></filter>`;
}
function contourFilter(id, ct, theme) {
  const { color, opacity } = splitAlpha(resolveColor(ct.color || '#000000', theme));
  return `<filter id="${id}" x="-10%" y="-10%" width="120%" height="120%"><feMorphology in="SourceAlpha" operator="dilate" radius="${num(Math.max(0.5, ct.size || 1))}" result="d"/>`
    + `<feFlood flood-color="${color}" flood-opacity="${num(opacity, 3)}"/><feComposite in2="d" operator="in" result="c"/><feMerge><feMergeNode in="c"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
}
function colorizeFilter(id, c, blur) {
  const { color, opacity } = splitAlpha(c);
  return `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feFlood flood-color="${color}" flood-opacity="${num(opacity, 3)}"/><feComposite in2="SourceAlpha" operator="in"/><feGaussianBlur stdDeviation="${num(Math.max(0, blur) / 2)}"/></filter>`;
}
/** CSS 3-D transform for a rot3d value (size: the box, for the perspective distance). */
export function rot3dCss(r, w = 200, h = 200) {
  if (!r) return '';
  const preset = r.preset ? ROT3D_PRESETS.find((p) => p.id === r.preset) : null;
  if (preset?.oblique) {
    const [sx, sy] = preset.oblique;
    return `transform:skew(${sx * -12}deg,${sy * -12}deg)`;
  }
  const x = r.x || 0, y = r.y || 0, z = r.z || 0;
  if (!x && !y && !z && !r.persp) return '';
  const d = r.persp > 0 ? (Math.max(w, h) / 2) / Math.tan(((Math.min(170, r.persp)) * Math.PI) / 360) : 0;
  return `transform:${d ? `perspective(${num(d * 2.2, 0)}px) ` : ''}rotateY(${num(-x)}deg) rotateX(${num(y)}deg) rotateZ(${num(z)}deg);transform-origin:50% 50%`;
}
/** The extrusion direction (unit-ish 2-D vector) for a 3-D format seen through a rotation. */
function depthDir(rot) {
  let ax = 0, ay = 0;
  if (rot) {
    const preset = rot.preset ? ROT3D_PRESETS.find((p) => p.id === rot.preset) : null;
    if (preset?.oblique) { ax = -preset.oblique[0]; ay = -preset.oblique[1]; }
    else { ax = Math.sin(((rot.x || 0) * Math.PI) / 180); ay = -Math.sin(((rot.y || 0) * Math.PI) / 180); }
  }
  // seen face-on there would be nothing to see: a small default keeps the depth visible
  if (Math.hypot(ax, ay) < 0.05) { ax = 0.5; ay = 0.5; }
  const l = Math.hypot(ax, ay);
  return [ax / l, ay / l];
}
function lightVec(f3) {
  const li = LIGHTINGS[f3?.lighting] || LIGHTINGS.threePt;
  const az = (((li.az + (f3?.lightAngle || 0)) % 360) * Math.PI) / 180;
  return [Math.cos(az), Math.sin(az)];   // toward the light (y down)
}
/** Depth of objects without an outline geometry (text, pictures …): layered copies shaded near → far. */
function depthCss(f3, rot, theme) {
  const dp = f3?.depth;
  if (!dp || !(dp.size > 0)) return '';
  const [ax, ay] = depthDir(rot);
  const n = Math.max(2, Math.min(16, Math.round(dp.size / 1.5)));
  const step = dp.size / n;
  const base = resolveColor(dp.color || '#7f7f7f', theme);
  const [lx, ly] = lightVec(f3);
  // the sides face away from the extrusion direction's opposite: lit when that faces the light
  const lit = Math.max(-1, Math.min(1, -(ax * lx + ay * ly)));
  // each later drop-shadow lies further back: near layers lighter, far layers darker
  return Array.from({ length: n }, (_, i) => `drop-shadow(${num(ax * step)}px ${num(ay * step)}px 0 ${hexA(shade(base, 0.25 * lit - (0.45 * i) / n))})`).join(' ');
}

/**
 * Solid extrusion of a shape / freeform: the back face plus one side face per outline edge,
 * each shaded by its normal against the light (Lambert), drawn behind the front face.
 */
export function extrudeSvg(e, theme) {
  const f3 = e.format3d, dp = f3?.depth;
  if (!dp || !(dp.size > 0) || !(e.type === 'shape' || e.type === 'freeform')) return '';
  let cmds;
  try {
    if (e.type === 'shape') cmds = parsePath(shapeGeometry(e.shape || 'rect', e.w, e.h, e.adj).d);
    else cmds = mapCmds(parsePath(e.path), (x, y) => [(x * e.w) / 1000, (y * e.h) / 1000]);
  } catch { return ''; }
  const rings = flattenCmds(cmds, 4).filter((r) => r.closed || e.type === 'shape').map((r) => r.pts);
  if (!rings.length) return '';
  const [ax, ay] = depthDir(e.rot3d);
  const dx = ax * dp.size, dy = ay * dp.size;
  const [lx, ly] = lightVec(f3);
  const base = resolveColor(dp.color || '#7f7f7f', theme);
  const faces = [];
  for (const r of rings) {
    const sgn = ringArea(r) > 0 ? 1 : -1;
    for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length];
      const ex = q[0] - p[0], ey = q[1] - p[1], len = Math.hypot(ex, ey);
      if (len < 0.01) continue;
      const nx = (sgn * ey) / len, ny = (sgn * -ex) / len;   // outward normal
      if (nx * ax + ny * ay <= 0) continue;                   // faces away from the viewer
      // key light plus a weaker fill light from the side (as a three-point rig), so faces differ
      const lambert = 0.75 * (nx * lx + ny * ly) + 0.35 * (nx * -ly + ny * lx);
      const depthKey = (p[0] + q[0]) * ax + (p[1] + q[1]) * ay;
      faces.push({ d: `M${num(p[0])},${num(p[1])}L${num(q[0])},${num(q[1])}L${num(q[0] + dx)},${num(q[1] + dy)}L${num(p[0] + dx)},${num(p[1] + dy)}Z`, c: shade(base, 0.35 * lambert - 0.05), key: depthKey });
    }
  }
  faces.sort((a, b) => b.key - a.key);   // far sides first
  const back = rings.map((r) => `M${r.map((pt) => `${num(pt[0] + dx)},${num(pt[1] + dy)}`).join('L')}Z`).join('');
  const { color: bc } = splitAlpha(shade(base, -0.35));
  return `<svg class="el-extrude" width="${num(e.w)}" height="${num(e.h)}" viewBox="0 0 ${num(e.w)} ${num(e.h)}" style="position:absolute;left:0;top:0;overflow:visible;pointer-events:none">`
    + `<path d="${back}" fill="${bc}" fill-rule="evenodd"/>${faces.map((f) => { const { color } = splitAlpha(f.c); return `<path d="${f.d}" fill="${color}" stroke="${color}" stroke-width="0.6" stroke-linejoin="round"/>`; }).join('')}</svg>`;
}

/**
 * Effects of an element: { wrap: CSS for the effect wrapper, geo: CSS filter for the geometry
 * (fill / outline / picture), defs: SVG <filter>s, persp: CSS of the perspective-shadow copy }.
 * null when the element has no effects.
 */
export function elementFx(e, theme, id) {
  const sh = e.shadow, gl = e.glow, se = e.softEdge, rf = e.reflection, f3 = e.format3d, r3 = e.rot3d;
  if (!sh && !gl && !(se > 0) && !rf && !f3 && !r3) return null;
  const defs = [];
  const geo = [];
  const wrapF = [];
  let wrap = '', persp = '';
  if (se > 0) { const fid = `fx-se-${hash(String(se))}`; defs.push(softEdgeFilter(fid, se)); geo.push(`url(#${fid})`); }
  if (f3) {
    const mat = MATERIALS[f3.material] || MATERIALS.plastic;
    if (mat.wire) { const fid = 'fx-wire'; defs.push(wireFilter(fid)); geo.push(`url(#${fid})`); }
    const bf = bevelFilter(`fx-bv-${hash(JSON.stringify([f3.bevel, f3.material, f3.lighting, f3.lightAngle]))}`, f3);
    if (bf) { const fid = /id="([^"]+)"/.exec(bf)[1]; defs.push(bf); geo.push(`url(#${fid})`); }
    if (f3.contour?.size > 0) { const fid = `fx-ct-${hash(JSON.stringify(f3.contour) + resolveColor(f3.contour.color, theme))}`; defs.push(contourFilter(fid, f3.contour, theme)); geo.push(`url(#${fid})`); }
    // shapes and freeforms get solid side faces (extrudeSvg); other objects layered copies
    const dc = e.type === 'shape' || e.type === 'freeform' ? '' : depthCss(f3, r3, theme);
    if (dc) geo.push(dc);
  }
  if (sh) {
    if (sh.kind === 'inner') { const fid = `fx-is-${hash(JSON.stringify(sh) + resolveColor(sh.color, theme))}`; defs.push(innerShadowFilter(fid, sh, theme)); geo.push(`url(#${fid})`); }
    else if (sh.kind === 'perspective') {
      const fid = `fx-ps-${hash(String(resolveColor(sh.color, theme)) + sh.blur)}`;
      defs.push(colorizeFilter(fid, resolveColor(sh.color || '#00000059', theme), sh.blur ?? 8));
      const sc = sh.scale ?? 0.4;
      // the shadow falls back from the bottom edge (scale > 0: up behind, < 0: forward on the floor)
      const t = `translate(${num(sh.dx || 0)}px,${num(sh.dy || 0)}px) skewX(${num(-(sh.skew || 0))}deg) scaleY(${num(sc < 0 ? -Math.abs(sc) : Math.abs(sc))})`;
      persp = `transform-origin:50% 100%;transform:${t};filter:url(#${fid});z-index:-1;`;
    } else wrapF.push(shadowFilterCss(sh, theme));
  }
  if (gl) wrapF.unshift(glowCss(gl, theme));
  if (wrapF.length) wrap += `filter:${wrapF.join(' ')};`;
  if (rf) wrap += reflectCss(rf);
  if (r3) { const t = rot3dCss(r3, e.w, e.h); if (t) wrap += `${t};`; }
  return { wrap, geo: geo.join(' '), defs: defs.join(''), persp };
}
export function reflectCss(rf) {
  const size = Math.max(5, Math.min(100, rf.size ?? 40));
  return `-webkit-box-reflect:below ${num(rf.gap ?? 2)}px linear-gradient(transparent ${Math.round(100 - size)}%, rgba(255,255,255,${num(rf.opacity ?? 0.35, 3)}));`;
}

/** Wrap an element's inner HTML with its effects (render.js elementHtml). */
export function wrapEffects(e, ctx, inner) {
  const fx = elementFx(e, ctx.theme, '');
  if (!fx) return inner;
  let html = inner;
  if (fx.geo) {
    let done = false;
    html = html.replace(/(class="el-(?:svg|bg|img)[^"]*"[^>]*?style=")/, (m) => { done = true; return `${m}filter:${fx.geo};`; });
    if (!done) html = `<div class="el-geo" style="position:absolute;inset:0;filter:${fx.geo}">${html}</div>`;
  }
  const defs = fx.defs ? `<svg width="0" height="0" style="position:absolute;width:0;height:0" aria-hidden="true"><defs>${fx.defs}</defs></svg>` : '';
  const extrude = extrudeSvg(e, ctx.theme);
  const persp = fx.persp ? `<div class="el-pshadow" style="position:absolute;inset:0;pointer-events:none;${fx.persp}">${inner.replace(/\bid="[^"]*"/g, '')}</div>` : '';
  return `<div class="el-fx" style="position:absolute;inset:0;${fx.wrap}">${defs}${extrude}${html}${persp}</div>`;
}

// ── run (character) effects: CSS for a text span ──
export function runFxCss(r, base, theme, mediaUrl) {
  const s = [];
  const u = r.u ?? base.u, st = r.s ?? base.s;
  const deco = [u && 'underline', st && 'line-through'].filter(Boolean);
  if (deco.length) {
    s.push(`text-decoration-line:${deco.join(' ')}`);
    const style = u === 'dbl' || st === 'dbl' ? 'double' : u === 'wavy' ? 'wavy' : u === 'dotted' ? 'dotted' : u === 'dash' ? 'dashed' : '';
    if (style) s.push(`text-decoration-style:${style}`);
    if (u === 'heavy') s.push('text-decoration-thickness:0.12em');
    if (r.uColor) s.push(`text-decoration-color:${resolveColor(r.uColor, theme)}`);
  }
  if (r.smallCaps) s.push('font-variant:small-caps');
  if (r.baselineOffset) s.push(`vertical-align:${num(r.baselineOffset / 100, 3)}em`);
  const shadows = [];
  const filters = [];
  const fill = r.fill && r.fill.type && r.fill.type !== 'solid' ? r.fill : null;
  const sh = r.shadow === true ? { kind: 'outer', color: '#00000073', blur: 4, dx: 0, dy: 2 } : r.shadow || null;
  if (r.glow) {
    const c = hexA(resolveColor(r.glow.color || 'theme:accent1', theme), 0.8);
    const g = Math.max(1, r.glow.size || 8);
    shadows.push(`0 0 ${num(g)}px ${c}`, `0 0 ${num(g * 0.5)}px ${c}`, `0 0 ${num(g * 0.25)}px ${c}`);
  }
  if (sh) {
    const c = hexA(resolveColor(sh.color || '#00000066', theme));
    if (sh.kind === 'inner' && !fill) {
      const col = resolveColor(r.color || base.color || 'theme:text', theme);
      s.push(`background-color:${col}`, '-webkit-background-clip:text', 'background-clip:text', 'color:transparent', '-webkit-text-fill-color:transparent');
      shadows.push(`${num(sh.dx ?? 2)}px ${num(sh.dy ?? 2)}px ${num(sh.blur ?? 3)}px ${c}`);
    } else if (sh.kind === 'perspective') shadows.push(`${num((sh.skew || 0) > 0 ? -6 : 6)}px ${num(sh.scale < 0 ? 8 : -4)}px ${num(sh.blur ?? 6)}px ${c}`);
    else if (fill) filters.push(`drop-shadow(${num(sh.dx ?? 2)}px ${num(sh.dy ?? 2)}px ${num((sh.blur ?? 4) / 2)}px ${c})`);
    else shadows.push(`${num(sh.dx ?? 2)}px ${num(sh.dy ?? 2)}px ${num(sh.blur ?? 4)}px ${c}`);
  }
  if (fill) {
    const bg = fillCss(fill, theme, mediaUrl);
    s.push(`background:${bg}`, '-webkit-background-clip:text', 'background-clip:text', 'color:transparent', '-webkit-text-fill-color:transparent');
    if (fill.type === 'image') s.push('background-size:cover');
  }
  if (shadows.length) s.push(`text-shadow:${shadows.join(',')}`);
  if (filters.length) s.push(`filter:${filters.join(' ')}`);
  if (r.outline) {
    const w = r.outline.width || 1;
    s.push(`-webkit-text-stroke:${num(w)}px ${resolveColor(r.outline.color || '#000', theme)}`, 'paint-order:stroke fill');
  }
  return s;
}

// ── text body: direction, columns, 3-D / reflection, art text warp ──
const DIR_CSS = {
  vert: 'writing-mode:vertical-rl;text-orientation:sideways;',
  vert270: 'writing-mode:vertical-rl;text-orientation:sideways;',
  wordArtVert: 'writing-mode:vertical-rl;text-orientation:upright;',
  eaVert: 'writing-mode:vertical-rl;text-orientation:mixed;',
};
/** Extra CSS / defs for a text block: { outer, defs, transform } (transform: to merge with the flip). */
export function textBlockFx(tb, theme, rect) {
  let outer = DIR_CSS[tb.dir] || '';
  const transforms = [];
  if (tb.dir === 'vert270') transforms.push('rotate(180deg)');
  const defs = [];
  const geo = [];
  if (tb.format3d) {
    const bf = bevelFilter(`fx-tbv-${hash(JSON.stringify(tb.format3d))}`, tb.format3d);
    if (bf) { defs.push(bf); geo.push(`url(#${/id="([^"]+)"/.exec(bf)[1]})`); }
    const dc = depthCss(tb.format3d, tb.rot3d, theme);
    if (dc) geo.push(dc);
  }
  if (geo.length) outer += `filter:${geo.join(' ')};`;
  if (tb.reflection) outer += reflectCss(tb.reflection);
  if (tb.rot3d) { const t = /transform:([^;]+)/.exec(rot3dCss(tb.rot3d, rect.w, rect.h)); if (t) transforms.push(t[1]); }
  return { outer, transform: transforms.join(' '), defs: defs.length ? `<svg width="0" height="0" style="position:absolute;width:0;height:0" aria-hidden="true"><defs>${defs.join('')}</defs></svg>` : '' };
}

// ── measuring (canvas 2D; a rough estimate where there is no DOM) ──
let _ctx = null;
function measureCtx() {
  if (_ctx !== null) return _ctx;
  try {
    if (typeof OffscreenCanvas !== 'undefined') _ctx = new OffscreenCanvas(4, 4).getContext('2d');
    else if (typeof document !== 'undefined') _ctx = document.createElement('canvas').getContext('2d');
    else _ctx = false;
  } catch { _ctx = false; }
  return _ctx;
}
export function fontCss(r, base, theme) {
  const size = (r.size || base.size || 18) * PT;
  const fam = (resolveFont(r.font || base.font, theme) || 'sans-serif').replace(/"/g, "'");
  return `${(r.i ?? base.i) ? 'italic ' : ''}${(r.b ?? base.b) ? '700 ' : ''}${num(size)}px ${fam}`;
}
export function measureText(text, font) {
  const c = measureCtx();
  if (!c) { const m = /([\d.]+)px/.exec(font); return text.length * (m ? Number(m[1]) : 24) * 0.55; }
  c.font = font;
  return c.measureText(text).width;
}

/**
 * Tab layout for one paragraph: widths (px at 100 % fit) of the spacer each '\t' becomes.
 * segments: [{ text, font }] in order (tabs are separate segments with text '\t').
 * startX: where the line starts (px from the text's left edge).
 */
export function layoutTabs(segments, startX, stops = [], defTab = 96, measure = measureText) {
  const out = [];
  out.stops = [];
  let x = startX;
  // CSS letter-spacing adds after every character
  const width = (seg, text = seg.text) => measure(text, seg.font) + (seg.spacing || 0) * [...text].length;
  const sorted = [...(stops || [])].sort((a, b) => a.pos - b.pos);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.text !== '	') { x += width(seg); continue; }
    // the text after this tab, up to the next tab
    let after = 0, beforeDec = null;
    for (let j = i + 1; j < segments.length && segments[j].text !== '	'; j++) {
      const t = segments[j].text;
      if (beforeDec === null) { const k = t.search(/[.,]/); if (k >= 0) beforeDec = after + width(segments[j], t.slice(0, k)); }
      after += width(segments[j]);
    }
    if (beforeDec === null) beforeDec = after;
    const lead = (s) => (s.align === 'r' ? after : s.align === 'ctr' ? after / 2 : s.align === 'dec' ? beforeDec : 0);
    const stop = sorted.find((s) => s.pos - lead(s) > x + 0.5);
    let w, st;
    if (stop) { w = stop.pos - lead(stop) - x; st = stop; }
    else {
      const d = defTab > 4 ? defTab : 96;
      w = (Math.floor(x / d) + 1) * d - x;
      st = { pos: x + w, align: 'l' };
    }
    w = Math.max(1, w);
    out.push(w);
    out.stops.push(st);
    x += w;
  }
  return out;
}

/**
 * Exact tab stops in a laid-out text block: measures where the text after each tab spacer
 * really lands (Range rectangles, the runs' own fonts) and corrects the spacer so left / center
 * / right edges and decimal separators sit exactly on their stops. root: an element holding
 * .el-text-inner blocks (a slide, a text box). Safe to call repeatedly.
 */
export function alignTabStops(root) {
  for (const inner of root.querySelectorAll('.el-text-inner')) {
    const spacers = inner.querySelectorAll('.tp-tab[data-stop]');
    if (!spacers.length) continue;
    const ir = inner.getBoundingClientRect();
    if (!ir.width || !inner.offsetWidth) continue;
    const scale = ir.width / inner.offsetWidth;   // CSS zoom of the slide
    const fit = parseFloat(getComputedStyle(inner).getPropertyValue('--fit')) || 1;
    const doc = inner.ownerDocument;
    for (const sp of spacers) {
      const para = sp.closest('.tp');
      if (!/^(left|start|justify)$/.test(getComputedStyle(para).textAlign)) continue;
      const stopX = parseFloat(sp.dataset.stop) * fit;   // from the text's left edge (layout px)
      const align = sp.dataset.al || 'l';
      // the text after this spacer up to the next one (or the paragraph end)
      const rg = doc.createRange();
      rg.setStartAfter(sp);
      const next = [...para.querySelectorAll('.tp-tab')].find((x) => sp.compareDocumentPosition(x) & 4);   // following
      if (next) rg.setEndBefore(next); else rg.setEnd(para, para.childNodes.length);
      let anchor;
      const rects = [...rg.getClientRects()].filter((r) => r.width > 0);
      if (!rects.length && align !== 'l') continue;
      if (align === 'l') anchor = sp.getBoundingClientRect().right;
      else if (align === 'r') anchor = Math.max(...rects.map((r) => r.right));
      else if (align === 'ctr') anchor = (Math.min(...rects.map((r) => r.left)) + Math.max(...rects.map((r) => r.right))) / 2;
      else {
        // decimal: the left edge of the first '.' or ',' (else the end of the number)
        anchor = Math.max(...rects.map((r) => r.right));
        const walker = doc.createTreeWalker(rg.commonAncestorContainer.nodeType === 1 ? rg.commonAncestorContainer : rg.commonAncestorContainer.parentNode, 4);
        let n;
        while ((n = walker.nextNode())) {
          if (!rg.intersectsNode(n) || n.parentElement?.closest('.tp-tab')) continue;
          const s0 = n === rg.startContainer ? rg.startOffset : 0;
          const k = n.nodeValue.slice(s0).search(/[.,]/);
          if (k < 0) continue;
          const d = doc.createRange(); d.setStart(n, s0 + k); d.setEnd(n, s0 + k + 1);
          anchor = d.getBoundingClientRect().left;
          break;
        }
      }
      const want = ir.left + stopX * scale;
      const delta = (want - anchor) / scale;
      if (Math.abs(delta) > 0.25) sp.style.width = `${Math.max(1, sp.offsetWidth + delta)}px`;
    }
  }
}

// ── Art text Transform (warp) ──
const clamp01 = (v) => Math.max(0, Math.min(1, v));
/** Warp map: (u, v) in 0..1 (across, down) → box px. a: amount 0..1. ctx: { line, lines }. */
export function warpPoint(kind, u, v, W, H, a = 0.5, info = {}) {
  const A = 0.08 + 0.32 * clamp01(a);
  const s = Math.sin(Math.PI * u);
  const cx = W / 2, cy = H / 2;
  switch (kind) {
    case 'textArchUp': case 'textArchDown': case 'textCircle': {
      const circle = kind === 'textCircle';
      const S = circle ? Math.PI * 2 * 0.98 : Math.PI * (0.55 + 0.9 * clamp01(a));
      const band = circle ? 0.38 : 0.45;
      if (kind === 'textArchDown') {
        const th = Math.PI / 2 + S / 2 - u * S, r = 1 - band + v * band;
        return [cx + cx * r * Math.cos(th), cy + cy * r * Math.sin(th)];
      }
      const th = (circle ? Math.PI / 2 + Math.PI * 0.01 : 1.5 * Math.PI - S / 2) + u * S, r = 1 - v * band;
      return [cx + cx * r * Math.cos(th), cy + cy * r * Math.sin(th)];
    }
    case 'textButton': {
      const n = info.lines || 1, li = info.line ?? 0;
      if (n >= 3 && li > 0 && li < n - 1) return [W * (0.08 + 0.84 * u), H * (0.38 + 0.24 * ((li - 0.5 + v * n - li) / Math.max(1, n - 2)))];
      if (li === n - 1 && n > 1) { const th = Math.PI / 2 + Math.PI * 0.4 - u * Math.PI * 0.8, r = 0.68 + (v * n - li) * 0.3; return [cx + cx * r * Math.cos(th), cy + cy * r * Math.sin(th)]; }
      const th = 1.5 * Math.PI - Math.PI * 0.4 + u * Math.PI * 0.8, r = 1 - Math.min(1, v * n) * 0.3;
      return [cx + cx * r * Math.cos(th), cy + cy * r * Math.sin(th)];
    }
    case 'textWave1': return [u * W, A * H * (1 - Math.sin(2 * Math.PI * u)) + v * H * (1 - 2 * A)];
    case 'textWave2': return [u * W, A * H * (1 + Math.sin(2 * Math.PI * u)) + v * H * (1 - 2 * A)];
    case 'textDoubleWave1': return [u * W, A * H * (1 - Math.sin(4 * Math.PI * u)) + v * H * (1 - 2 * A)];
    case 'textInflate': { const h = H * (1 - 2 * A) + H * 2 * A * s; return [u * W, cy + (v - 0.5) * h]; }
    case 'textDeflate': { const h = H - H * 2 * A * s; return [u * W, cy + (v - 0.5) * h]; }
    case 'textInflateBottom': { const h = H * (1 - 2 * A) + H * 2 * A * s; return [u * W, v * h]; }
    case 'textInflateTop': { const h = H * (1 - 2 * A) + H * 2 * A * s; return [u * W, H - (1 - v) * h]; }
    case 'textDeflateBottom': { const h = H - H * 2 * A * s; return [u * W, v * h]; }
    case 'textDeflateTop': { const h = H - H * 2 * A * s; return [u * W, H - (1 - v) * h]; }
    case 'textSlantUp': return [u * W, 2 * A * H * (1 - u) + v * H * (1 - 2 * A)];
    case 'textSlantDown': return [u * W, 2 * A * H * u + v * H * (1 - 2 * A)];
    case 'textChevron': return [u * W, 2 * A * H * Math.abs(2 * u - 1) + v * H * (1 - 2 * A)];
    case 'textChevronInverted': return [u * W, 2 * A * H * (1 - Math.abs(2 * u - 1)) + v * H * (1 - 2 * A)];
    case 'textTriangle': { const h = H * (1 - 1.6 * A * 2 * Math.abs(2 * u - 1) / 2); return [u * W, H - (1 - v) * Math.max(H * 0.15, h)]; }
    case 'textTriangleInverted': { const h = H * (1 - 1.6 * A * 2 * Math.abs(2 * u - 1) / 2); return [u * W, v * Math.max(H * 0.15, h)]; }
    case 'textCanUp': return [u * W, 2 * A * H * s + v * H * (1 - 2 * A)];
    case 'textCanDown': return [u * W, 2 * A * H * (1 - s) + v * H * (1 - 2 * A)];
    case 'textCurveUp': { const off = 2 * A * H * Math.cos((Math.PI / 2) * u); const h = H * (1 - 2 * A) * (0.7 + 0.3 * u); return [u * W, off + v * h]; }
    case 'textCurveDown': { const off = 2 * A * H * Math.sin((Math.PI / 2) * u); const h = H * (1 - 2 * A) * (1 - 0.3 * u); return [u * W, off + v * h]; }
    case 'textFadeRight': { const h = H * (1 - 1.6 * A * u); return [u * W, cy + (v - 0.5) * h]; }
    case 'textFadeLeft': { const h = H * (1 - 1.6 * A * (1 - u)); return [u * W, cy + (v - 0.5) * h]; }
    case 'textFadeUp': { const w = W * (1 - 1.6 * A * (1 - v)); return [cx + (u - 0.5) * w, v * H]; }
    case 'textFadeDown': { const w = W * (1 - 1.6 * A * v); return [cx + (u - 0.5) * w, v * H]; }
    case 'textCascadeUp': { const h = H * (1 - 1.6 * A * (1 - u)); return [u * W, H - (1 - v) * h]; }
    case 'textCascadeDown': { const h = H * (1 - 1.6 * A * u); return [u * W, v * h]; }
    case 'textRingInside': case 'textRingOutside': {
      const th = Math.PI * u;
      const depth = 0.55 + 0.45 * Math.sin(th);
      const yC = cy + (kind === 'textRingOutside' ? 1 : -1) * H * 0.22 * Math.sin(th);
      const h = H * 0.55 * depth;
      return [cx - cx * Math.cos(th), yC + (v - 0.5) * h];
    }
    case 'textStop': { const k = clamp01(Math.min(u, 1 - u) / 0.22); const h = H * (1 - 2 * A) + H * 2 * A * k; return [u * W, cy + (v - 0.5) * h]; }
    default: return [u * W, v * H];
  }
}
/** Small preview of a warp (the gallery): three guide curves in a w × h box. */
export function warpPreviewSvg(kind, w = 56, h = 40, color = 'currentColor') {
  const pad = 4, W = w - pad * 2, H = h - pad * 2;
  const curves = [0, 0.5, 1].map((v, i) => {
    let d = '';
    for (let k = 0; k <= 24; k++) { const [x, y] = warpPoint(kind, k / 24, v, W, H, 0.5, { line: Math.min(2, Math.round(v * 2)), lines: 3 }); d += `${k ? 'L' : 'M'}${num(x + pad, 1)},${num(y + pad, 1)}`; }
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${i === 1 ? 1 : 1.6}"${i === 1 ? ' stroke-dasharray="2 2" opacity=".6"' : ''}/>`;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${curves}</svg>`;
}

/**
 * The text of a text body drawn with an art text warp: an SVG of the box size with one <text>
 * per glyph under an affine map (the warp's local frame), so glyphs bend with the path.
 * Returns '' when the text is empty.
 */
export function warpSvg(tb, theme, W, H, { mediaUrl, idPrefix = 'wp' } = {}) {
  const kind = tb.warp?.kind || 'textPlain';
  const amount = tb.warp?.amount ?? 0.5;
  // lines of glyphs
  const lines = [];
  for (const p of tb.paragraphs || []) {
    let cur = [];
    for (const r of p.runs) {
      for (const ch of [...(r.text || '')]) {
        if (ch === '\n') { lines.push(cur); cur = []; continue; }
        cur.push({ ch, r });
      }
    }
    lines.push(cur);
  }
  while (lines.length > 1 && !lines.at(-1).length) lines.pop();
  if (!lines.some((l) => l.length)) return '';
  const base = {};
  let T = 0;
  const L = lines.map((g) => {
    let x = 0, size = 0;
    for (const it of g) {
      it.font = fontCss(it.r, base, theme);
      it.w = measureText(it.ch, it.font);
      it.x = x; x += it.w;
      size = Math.max(size, (it.r.size || 18) * PT);
    }
    size = size || 18 * PT;
    const line = { g, w: Math.max(1, x), top: T, h: size * 1.15, asc: size * 0.9 };
    T += line.h;
    return line;
  });
  const n = L.length;
  const glyphs = [];
  const eps = 0.002;
  L.forEach((line, li) => {
    for (const it of line.g) {
      if (!it.ch.trim()) continue;
      const uc = (it.x + it.w / 2) / line.w;
      const vc = (line.top + line.asc * 0.55) / T;
      const info = { line: li, lines: n };
      const P = warpPoint(kind, uc, vc, W, H, amount, info);
      const Pu = warpPoint(kind, Math.min(1, uc + eps), vc, W, H, amount, info), Pu0 = warpPoint(kind, Math.max(0, uc - eps), vc, W, H, amount, info);
      const Pv = warpPoint(kind, uc, Math.min(1, vc + eps), W, H, amount, info), Pv0 = warpPoint(kind, uc, Math.max(0, vc - eps), W, H, amount, info);
      const du = Math.min(1, uc + eps) - Math.max(0, uc - eps), dv = Math.min(1, vc + eps) - Math.max(0, vc - eps);
      // d(point)/d(local px): local x is across the line, local y down the block
      const a = (Pu[0] - Pu0[0]) / du / line.w, b = (Pu[1] - Pu0[1]) / du / line.w;
      const c = (Pv[0] - Pv0[0]) / dv / T, d = (Pv[1] - Pv0[1]) / dv / T;
      // glyph origin (left, baseline) relative to the evaluated centre point
      const ox = -it.w / 2, oy = line.asc * 0.45;
      const e = P[0] + a * ox + c * oy, f = P[1] + b * ox + d * oy;
      glyphs.push({ it, m: [a, b, c, d, e, f] });
    }
  });
  if (!glyphs.length) return '';
  const r0 = glyphs[0].it.r;
  const glyphXml = (g, extra = '') => {
    const r = g.it.r;
    const fam = escapeHtml((resolveFont(r.font, theme) || 'sans-serif').replace(/"/g, "'"));
    return `<text transform="matrix(${g.m.map((v) => num(v, 4)).join(' ')})" font-family="${fam}" font-size="${num((r.size || 18) * PT)}"${r.b ? ' font-weight="700"' : ''}${r.i ? ' font-style="italic"' : ''}${extra}>${escapeHtml(g.it.ch)}</text>`;
  };
  const defs = [];
  let body = '';
  const fill = r0.fill && r0.fill.type && r0.fill.type !== 'solid' ? r0.fill : null;
  if (fill) {
    const { defs: pd, paint } = svgPaint(fill, theme, `${idPrefix}-tf`, mediaUrl);
    defs.push(pd, `<clipPath id="${idPrefix}-clip">${glyphs.map((g) => glyphXml(g)).join('')}</clipPath>`);
    body += `<rect x="${-W * 0.25}" y="${-H * 0.25}" width="${W * 1.5}" height="${H * 1.5}" fill="${paint}" clip-path="url(#${idPrefix}-clip)"/>`;
  } else {
    body += glyphs.map((g) => {
      const { color, opacity } = splitAlpha(resolveColor(g.it.r.color || 'theme:text', theme));
      return glyphXml(g, ` fill="${color}"${opacity < 1 ? ` fill-opacity="${num(opacity, 3)}"` : ''}`);
    }).join('');
  }
  if (r0.outline?.width > 0) {
    const oc = resolveColor(r0.outline.color || '#000000', theme);
    body += glyphs.map((g) => glyphXml(g, ` fill="none" stroke="${oc}" stroke-width="${num(r0.outline.width)}" stroke-linejoin="round"`)).join('');
  }
  const fl = [];
  if (r0.glow) { const c = hexA(resolveColor(r0.glow.color || 'theme:accent1', theme), 0.8); fl.push(`drop-shadow(0 0 ${num((r0.glow.size || 8) / 2)}px ${c})`, `drop-shadow(0 0 ${num((r0.glow.size || 8) / 3)}px ${c})`); }
  const sh = r0.shadow === true ? { color: '#00000073', blur: 4, dx: 0, dy: 2 } : r0.shadow;
  if (sh) fl.push(shadowFilterCss(sh, theme));
  return `<svg class="el-warp" width="${num(W)}" height="${num(H)}" viewBox="0 0 ${num(W)} ${num(H)}" style="position:absolute;left:0;top:0;overflow:visible;pointer-events:none${fl.length ? `;filter:${fl.join(' ')}` : ''}">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${body}</svg>`;
}

// ── Change Case (length-preserving; prev = the text before, for sentence / word starts) ──
/** Map a string's case; `starts[i]` (optional) says char i begins a paragraph. Length-preserving. */
export function changeCaseText(str, mode, prev = '') {
  const one = (c, up) => { const x = up ? c.toUpperCase() : c.toLowerCase(); return x.length === 1 ? x : c; };
  let out = '';
  let ctx = prev;
  for (const c of str) {
    let x;
    if (mode === 'lower') x = one(c, false);
    else if (mode === 'upper') x = one(c, true);
    else if (mode === 'toggle') x = c === c.toUpperCase() ? one(c, false) : one(c, true);
    else if (mode === 'capitalize') x = /[\p{L}\p{N}'’]$/u.test(ctx) ? one(c, false) : one(c, true);
    else { // sentence
      const start = !ctx.trim() || /[.!?]\s+$/.test(ctx) || /\n\s*$/.test(ctx);
      x = start && /\p{L}/u.test(c) ? one(c, true) : one(c, false);
    }
    out += x;
    ctx = (ctx + c).slice(-8);
  }
  return out;
}
