// Colours and paints: parsing and writing colours (hex, rgb, hsl, hsb), paint kinds (solid, linear /
// radial / angular / diamond gradients, images), their CSS for code export, and contrast.

export const PAINT_TYPES = ['solid', 'linear', 'radial', 'angular', 'diamond', 'image'];
export const SCALE_MODES = ['fill', 'fit', 'crop', 'tile'];
export const IMAGE_FILTERS = ['exposure', 'contrast', 'saturation', 'temperature', 'tint', 'highlights', 'shadows'];

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const hex2 = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0').toUpperCase();

/** { r, g, b, a } (0–255, alpha 0–1) from #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(), hsl(), a name; null when unreadable. */
export function parseColor(text) {
  if (text && typeof text === 'object' && 'r' in text) return { r: text.r, g: text.g, b: text.b, a: text.a ?? 1 };
  let s = String(text ?? '').trim().toLowerCase();
  if (!s) return null;
  if (NAMED[s]) s = NAMED[s];
  if (/^#?[0-9a-f]{3,8}$/.test(s)) {
    let h = s.replace('#', '');
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
  }
  let m = /^rgba?\(\s*([\d.]+)%?[\s,]+([\d.]+)%?[\s,]+([\d.]+)%?(?:[\s,/]+([\d.]+)(%)?)?\s*\)$/.exec(s);
  if (m) return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1) };
  m = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:[\s,/]+([\d.]+)(%)?)?\s*\)$/.exec(s);
  if (m) { const c = hslToRgb(Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100); return { ...c, a: m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1) }; }
  return null;
}

const NAMED = { white: '#ffffff', black: '#000000', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', gray: '#808080', grey: '#808080', orange: '#ffa500', purple: '#800080', pink: '#ffc0cb', transparent: '#00000000', none: '#00000000' };

/** "#RRGGBB" (and alpha as a separate number), or "#RRGGBBAA" with `withAlpha`. */
export function toHex(color, withAlpha = false) {
  const c = parseColor(color);
  if (!c) return '#000000';
  return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${withAlpha && c.a < 1 ? hex2(c.a * 255) : ''}`;
}

/** A valid "#RRGGBB" from user text, or null. */
export function normalizeHex(text) {
  const c = parseColor(String(text ?? '').trim().startsWith('#') || /^[0-9a-f]{3,8}$/i.test(String(text ?? '').trim()) ? `#${String(text).trim().replace(/^#/, '')}` : text);
  return c ? toHex(c) : null;
}

export function rgbaString(color, opacity = 1) {
  const c = parseColor(color) ?? { r: 0, g: 0, b: 0, a: 1 };
  const a = Math.round(clamp((c.a ?? 1) * opacity) * 1000) / 1000;
  return a >= 1 ? `rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)})` : `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${a})`;
}

export function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}

export function rgbToHsl({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s, l };
}

/** Hue (0–360), saturation and brightness (0–1): the colour picker's square and slider. */
export function rgbToHsb({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: ((h * 60) + 360) % 360, s: max ? d / max : 0, b: max };
}

export function hsbToRgb(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return { r: f(5) * 255, g: f(3) * 255, b: f(1) * 255 };
}

/** WCAG relative luminance and contrast ratio. */
export function luminance(color) {
  const c = parseColor(color) ?? { r: 0, g: 0, b: 0 };
  const ch = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}
export function contrastRatio(a, b) {
  const la = luminance(a); const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function mixColors(a, b, t = 0.5) {
  const x = parseColor(a) ?? { r: 0, g: 0, b: 0, a: 1 };
  const y = parseColor(b) ?? { r: 0, g: 0, b: 0, a: 1 };
  return toHex({ r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t, a: 1 });
}

// ───────────────────────── paints

export const visiblePaints = (list) => (list ?? []).filter((p) => p && p.visible !== false);

/** The colour shown for a paint in a swatch (first stop for gradients). */
export function paintSwatchColor(paint) {
  if (!paint) return 'transparent';
  if (paint.type === 'solid') return rgbaString(paint.color, paint.opacity ?? 1);
  if (paint.stops?.length) return rgbaString(paint.stops[0].color, paint.opacity ?? 1);
  return '#CCCCCC';
}

/** CSS background for a swatch (gradients drawn as CSS gradients). */
export function paintCss(paint, { imageUrl = null } = {}) {
  if (!paint) return 'transparent';
  const stops = () => (paint.stops ?? []).map((s) => `${rgbaString(s.color, (s.opacity ?? 1) * (paint.opacity ?? 1))} ${Math.round(s.position * 1000) / 10}%`).join(', ');
  switch (paint.type) {
    case 'solid': return rgbaString(paint.color, paint.opacity ?? 1);
    case 'linear': return `linear-gradient(${Math.round(paint.angle ?? 90)}deg, ${stops()})`;
    case 'radial': return `radial-gradient(${paint.shape === 'circle' ? 'circle' : 'ellipse'} at ${pct(paint.cx ?? 0.5)} ${pct(paint.cy ?? 0.5)}, ${stops()})`;
    case 'angular': return `conic-gradient(from ${Math.round(paint.angle ?? 0)}deg at ${pct(paint.cx ?? 0.5)} ${pct(paint.cy ?? 0.5)}, ${stops()})`;
    case 'diamond': return `radial-gradient(closest-side at ${pct(paint.cx ?? 0.5)} ${pct(paint.cy ?? 0.5)}, ${stops()})`;
    case 'image': return imageUrl ? `url("${imageUrl}") center / ${paint.scaleMode === 'fit' ? 'contain' : paint.scaleMode === 'tile' ? 'auto' : 'cover'} ${paint.scaleMode === 'tile' ? 'repeat' : 'no-repeat'}` : '#CCCCCC';
    default: return 'transparent';
  }
}
const pct = (v) => `${Math.round(v * 1000) / 10}%`;

/** Endpoints of a linear gradient in a unit box for an angle in CSS degrees (0 = upwards, 90 = to the right). */
export function linearEnds(angle = 90) {
  const r = ((angle - 90) * Math.PI) / 180;
  const dx = Math.cos(r) / 2; const dy = Math.sin(r) / 2;
  return { x1: 0.5 - dx, y1: 0.5 - dy, x2: 0.5 + dx, y2: 0.5 + dy };
}

/** A default gradient of a kind from a colour (white → colour). */
export function defaultGradient(type, color = '#000000') {
  return { type, angle: type === 'linear' ? 180 : 0, cx: 0.5, cy: 0.5, opacity: 1, visible: true, stops: [{ position: 0, color: toHex(color), opacity: 1 }, { position: 1, color: toHex(color), opacity: 0 }] };
}

/** Converts a paint to another kind, keeping its colour. */
export function convertPaint(paint, type) {
  if (paint.type === type) return paint;
  const color = paint.type === 'solid' ? paint.color : paint.stops?.[0]?.color ?? '#000000';
  if (type === 'solid') return { type: 'solid', color, opacity: paint.opacity ?? 1, visible: paint.visible !== false };
  if (type === 'image') return { type: 'image', imageId: null, scaleMode: 'fill', opacity: paint.opacity ?? 1, visible: true, scale: 1, rotation: 0, filters: {} };
  if (paint.stops) return { ...paint, type };
  return { ...defaultGradient(type, color), opacity: paint.opacity ?? 1 };
}

/** The colour of a gradient between its stops at position t (0–1). */
export function colorAt(stops, t) {
  const list = [...(stops ?? [])].sort((a, b) => a.position - b.position);
  if (!list.length) return { color: '#000000', opacity: 1 };
  if (t <= list[0].position) return { color: list[0].color, opacity: list[0].opacity ?? 1 };
  for (let i = 1; i < list.length; i++) {
    if (t <= list[i].position) {
      const a = list[i - 1]; const b = list[i];
      const k = (t - a.position) / Math.max(1e-9, b.position - a.position);
      return { color: mixColors(a.color, b.color, k), opacity: (a.opacity ?? 1) + ((b.opacity ?? 1) - (a.opacity ?? 1)) * k };
    }
  }
  return { color: list.at(-1).color, opacity: list.at(-1).opacity ?? 1 };
}

/** Colours used in a document (for the colour picker's "document colours"). */
export function documentColors(doc, limit = 24) {
  const counts = new Map();
  const add = (c) => { if (c) counts.set(toHex(c), (counts.get(toHex(c)) ?? 0) + 1); };
  const visit = (n) => {
    for (const p of [...(n.fills ?? []), ...(n.strokes ?? [])]) { if (p.type === 'solid') add(p.color); else for (const s of p.stops ?? []) add(s.color); }
    for (const c of n.children ?? []) visit(c);
  };
  for (const page of doc.pages ?? []) for (const n of page.children) visit(n);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([c]) => c);
}
