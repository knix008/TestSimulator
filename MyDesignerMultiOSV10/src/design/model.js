// The design model on the page side: the same JSON the Rust core reads and writes
// (crates/designcore/src/model.rs). Lengths are CSS pixels (96 per inch); a page's elements are in
// page coordinates; a group's children are in the group's own coordinates (its box when it was made:
// gw × gh), so a group can move, turn and stretch as one.

export const UNITS = { px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72 };
export const toUnit = (px, unit) => px / (UNITS[unit] ?? 1);
export const fromUnit = (value, unit) => value * (UNITS[unit] ?? 1);
/** A length for people: "1080 px", "210 mm", "8.5 in". */
export function formatLength(px, unit) {
  const v = toUnit(px, unit);
  const digits = unit === 'px' || unit === 'pt' ? 0 : unit === 'in' ? 2 : 1;
  return `${Number(v.toFixed(digits))}`;
}

let counter = 0;
/** A new id, unique in the page's lifetime ("e" for elements, "p" for pages). */
export const uid = (prefix = 'e') => `${prefix}${Date.now().toString(36).slice(-4)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const clone = (value) => (globalThis.structuredClone ? structuredClone(value) : JSON.parse(JSON.stringify(value)));

const COMMON = { x: 0, y: 0, w: 100, h: 100, rot: 0, opacity: 1, locked: false, hidden: false, name: '', flipX: false, flipY: false };

/** The properties every element of a type has, besides the common ones. */
export const TYPE_DEFAULTS = {
  text: { text: '', font: '', size: 32, color: '#1f2430', bold: false, italic: false, underline: false, strike: false, align: 'left', lineHeight: 1.3, letterSpacing: 0, case: 'none', list: 'none', effect: { kind: 'none' }, curve: 0 },
  shape: { shape: 'rect', fill: '#8b5cf6', stroke: '', strokeWidth: 0, dash: 'solid', radius: 0, text: '', font: '', size: 32, color: '#ffffff', bold: false, italic: false, align: 'center', valign: 'middle' },
  line: { x1: 0, y1: 0, x2: 200, y2: 0, stroke: '#1f2430', strokeWidth: 4, dash: 'solid', startCap: 'none', endCap: 'none', curve: 'straight' },
  image: { src: '', natW: 0, natH: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, radius: 0, mask: 'none', filter: 'none', adjust: {}, stroke: '', strokeWidth: 0 },
  frame: { src: '', natW: 0, natH: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, radius: 0, mask: 'rect', filter: 'none', adjust: {}, stroke: '', strokeWidth: 0 },
  draw: { d: '', vw: 100, vh: 100, color: '#1f2430', brush: 'pen', size: 6, mode: 'fill' },
  icon: { icon: 'star', color: '#1f2430', strokeWidth: 2 },
  emoji: { char: '😀' },
  table: { rows: [['', ''], ['', '']], colW: [0.5, 0.5], font: '', size: 20, color: '#222222', header: true, headerFill: '#4f46e5', headerColor: '#ffffff', fill: '#ffffff', altFill: '#f3f5f9', stroke: '#c9ced8', strokeWidth: 1, align: 'left', pad: 10 },
  chart: { chart: 'column', labels: ['A', 'B', 'C'], series: [{ name: '', values: [3, 5, 2] }], colors: ['#4f46e5', '#0ea5e9', '#22c55e', '#f59e0b', '#ef4444', '#a855f7'], title: '', legend: true, values: false, grid: true, font: '', size: 16, color: '#333333', bg: '' },
  video: { src: '', poster: '', natW: 0, natH: 0, autoplay: true, loop: true, muted: false, radius: 0, stroke: '', strokeWidth: 0 },
  qr: { text: 'https://example.com', fg: '#000000', bg: '#ffffff', ecc: 1, qr: { size: 0, modules: '' } },
  group: { children: [], gw: 100, gh: 100 },
};

export const ELEMENT_TYPES = Object.keys(TYPE_DEFAULTS);

/** A new element of `type` with `props` over the defaults. */
export function makeElement(type, props = {}) {
  return { id: uid('e'), type, ...COMMON, ...clone(TYPE_DEFAULTS[type] ?? {}), anim: { kind: 'none', duration: 0.6, delay: 0 }, ...clone(props) };
}

/** Fills what an element read from a file lacks (the core fills the common keys already). */
export function fixElement(el) {
  const base = TYPE_DEFAULTS[el.type] ?? {};
  for (const [key, value] of Object.entries({ ...COMMON, ...base })) if (el[key] === undefined || el[key] === null) el[key] = clone(value);
  el.anim ??= { kind: 'none', duration: 0.6, delay: 0 };
  if (el.type === 'group') for (const child of el.children) fixElement(child);
  if (el.type === 'line') syncLineBox(el);
  return el;
}

export function fixDesign(design) {
  design.pages ??= [];
  design.palette ??= [];
  for (const page of design.pages) {
    page.id ||= uid('p');
    page.background ??= { color: '#ffffff' };
    page.elements ??= [];
    page.notes ??= '';
    page.transition ??= 'none';
    page.duration ??= 5;
    for (const el of page.elements) fixElement(el);
  }
  return design;
}

/** A page of the design with no elements. */
export const makePage = (color = '#ffffff') => ({ id: uid('p'), name: '', background: { color }, elements: [], notes: '', transition: 'none', duration: 5 });

/** Calls fn(el, parentList, index, group) for every element, groups' children too (depth first). */
export function walk(elements, fn, group = null) {
  elements.forEach((el, i) => {
    fn(el, elements, i, group);
    if (el.type === 'group') walk(el.children, fn, el);
  });
}

/** The element with `id` on a page (at the top level or in a group): { el, list, index, group } or null. */
export function findElement(page, id) {
  let found = null;
  walk(page?.elements ?? [], (el, list, index, group) => { if (!found && el.id === id) found = { el, list, index, group }; });
  return found;
}

// ───────────────────────── geometry

const rad = (deg) => (deg * Math.PI) / 180;

/** A point turned by `deg` about (cx, cy). */
export function rotatePoint(x, y, cx, cy, deg) {
  if (!deg) return { x, y };
  const a = rad(deg);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return { x: cx + (x - cx) * cos - (y - cy) * sin, y: cy + (x - cx) * sin + (y - cy) * cos };
}

/** The four corners of an element as drawn (turned). */
export function corners(el) {
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  return [[el.x, el.y], [el.x + el.w, el.y], [el.x + el.w, el.y + el.h], [el.x, el.y + el.h]].map(([x, y]) => rotatePoint(x, y, cx, cy, el.rot || 0));
}

/** The upright box that holds the element as drawn. */
export function bounds(el) {
  if (el.type === 'line') {
    const pad = (el.strokeWidth || 1) / 2;
    return { x: Math.min(el.x1, el.x2) - pad, y: Math.min(el.y1, el.y2) - pad, w: Math.abs(el.x2 - el.x1) + pad * 2, h: Math.abs(el.y2 - el.y1) + pad * 2 };
  }
  const pts = corners(el);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** The box holding several elements. */
export function unionBounds(elements) {
  if (!elements.length) return null;
  const boxes = elements.map(bounds);
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/** A line's x, y, w, h follow its end points. */
export function syncLineBox(el) {
  el.x = Math.min(el.x1, el.x2);
  el.y = Math.min(el.y1, el.y2);
  el.w = Math.abs(el.x2 - el.x1);
  el.h = Math.abs(el.y2 - el.y1);
  el.rot = 0;
}

export function moveBy(el, dx, dy) {
  el.x += dx;
  el.y += dy;
  if (el.type === 'line') { el.x1 += dx; el.x2 += dx; el.y1 += dy; el.y2 += dy; }
}

/** Puts an element in the box { x, y, w, h } (a line's points follow, scaled within it). */
export function setBox(el, box) {
  if (el.type === 'line') {
    const sx = el.w ? box.w / el.w : 1;
    const sy = el.h ? box.h / el.h : 1;
    el.x1 = box.x + (el.x1 - el.x) * sx;
    el.x2 = box.x + (el.x2 - el.x) * sx;
    el.y1 = box.y + (el.y1 - el.y) * sy;
    el.y2 = box.y + (el.y2 - el.y) * sy;
    syncLineBox(el);
    return;
  }
  Object.assign(el, { x: box.x, y: box.y, w: Math.max(1, box.w), h: Math.max(1, box.h) });
}

/** Whether the point (page coordinates) is on the element as drawn. */
export function hitTest(el, px, py, slack = 0) {
  if (el.type === 'line') {
    const { x1, y1, x2, y2 } = el;
    const len2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
    const t = len2 ? Math.max(0, Math.min(1, ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / len2)) : 0;
    const d = Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
    return d <= Math.max(6, el.strokeWidth / 2) + slack;
  }
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  const p = rotatePoint(px, py, cx, cy, -(el.rot || 0));
  return p.x >= el.x - slack && p.x <= el.x + el.w + slack && p.y >= el.y - slack && p.y <= el.y + el.h + slack;
}

/** Whether two upright boxes overlap. */
export const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

// ───────────────────────── groups

/** Elements put together: a group whose children keep their places (in its coordinates). */
export function groupOf(elements) {
  const box = unionBounds(elements);
  const children = elements.map((el) => {
    const c = clone(el);
    moveBy(c, -box.x, -box.y);
    return c;
  });
  return makeElement('group', { x: box.x, y: box.y, w: Math.max(1, box.w), h: Math.max(1, box.h), children, gw: Math.max(1, box.w), gh: Math.max(1, box.h) });
}

/** A group's children back on the page, with the group's move, turn and stretch applied. */
export function ungroup(group) {
  const sx = group.w / (group.gw || group.w || 1);
  const sy = group.h / (group.gh || group.h || 1);
  const gcx = group.x + group.w / 2;
  const gcy = group.y + group.h / 2;
  const place = (lx, ly) => rotatePoint(group.x + lx * sx, group.y + ly * sy, gcx, gcy, group.rot || 0);
  return group.children.map((child) => {
    const c = clone(child);
    c.opacity = (c.opacity ?? 1) * (group.opacity ?? 1);
    if (c.type === 'line') {
      const a = place(c.x1, c.y1);
      const b = place(c.x2, c.y2);
      Object.assign(c, { x1: a.x, y1: a.y, x2: b.x, y2: b.y, strokeWidth: c.strokeWidth * Math.sqrt(sx * sy) });
      syncLineBox(c);
      return c;
    }
    const center = place(c.x + c.w / 2, c.y + c.h / 2);
    const w = c.w * sx;
    const h = c.h * sy;
    Object.assign(c, { x: center.x - w / 2, y: center.y - h / 2, w, h, rot: ((c.rot || 0) + (group.rot || 0)) % 360 });
    if ((c.type === 'text' || c.type === 'shape') && sx === sy) c.size *= sx;
    return c;
  });
}

// ───────────────────────── fills

/** A colour, or a gradient { type: linear | radial, angle, stops: [[offset, colour]] }. */
export const isGradient = (fill) => Boolean(fill && typeof fill === 'object' && Array.isArray(fill.stops));
/** One colour standing for a fill (the first stop of a gradient). */
export const fillColor = (fill) => (isGradient(fill) ? fill.stops[0]?.[1] ?? '#000000' : fill || '');

/** Every colour a design uses, most used first (the Design panel's "colours in this design"). */
export const colorsOf = (design) => colorUsesOf(design).map(([c]) => c);

/** Every colour of the design with how many places use it, most used first: [[colour, n]]. */
export function colorUsesOf(design) {
  const counts = new Map();
  const add = (c) => { if (typeof c === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c)) counts.set(c.toLowerCase(), (counts.get(c.toLowerCase()) ?? 0) + 1); };
  const addFill = (f) => (isGradient(f) ? f.stops.forEach((s) => add(s[1])) : add(f));
  for (const page of design.pages) {
    addFill(page.background?.color);
    if (page.background?.gradient) addFill(page.background.gradient);
    walk(page.elements, (el) => {
      addFill(el.fill);
      add(el.color);
      add(el.stroke);
      add(el.fg);
      add(el.headerFill);
      (el.colors ?? []).forEach(add);
    });
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

/** Replaces one colour by another everywhere in the design (the Design panel's colour swap). */
export function replaceColor(design, from, to) {
  const f = from.toLowerCase();
  const swap = (c) => (typeof c === 'string' && c.toLowerCase() === f ? to : c);
  const swapFill = (fill) => (isGradient(fill) ? { ...fill, stops: fill.stops.map(([o, c]) => [o, swap(c)]) } : swap(fill));
  let n = 0;
  const count = (a, b) => { if (a !== b) n += 1; return b; };
  for (const page of design.pages) {
    page.background.color = count(page.background.color, swap(page.background.color));
    if (page.background.gradient) page.background.gradient = swapFill(page.background.gradient);
    walk(page.elements, (el) => {
      for (const key of ['color', 'stroke', 'fg', 'bg', 'headerFill', 'headerColor', 'fill', 'altFill']) if (key in el) el[key] = count(el[key], key === 'fill' ? swapFill(el[key]) : swap(el[key]));
      if (el.colors) el.colors = el.colors.map((c) => count(c, swap(c)));
    });
  }
  return n;
}

/** All the text of a design (for find and the statistics). */
export function textsOf(design) {
  const out = [];
  design.pages.forEach((page, p) => walk(page.elements, (el) => {
    if (typeof el.text === 'string' && el.type !== 'qr') out.push({ page: p, el, text: el.text });
    if (el.type === 'table') el.rows.forEach((row, r) => row.forEach((cell, c) => out.push({ page: p, el, text: cell, cell: [r, c] })));
  }));
  return out;
}
