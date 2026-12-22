// Design helpers with no screen of their own: photo grids (frames that fill the page), Tidy up (the
// selection in even rows), styles (a palette and a font pair over the whole design), bulk create (one
// page per row of a table, {{name}} replaced by the row's value), the texts of a design for a
// translation, and comments on pages and elements.
import { walk, isGradient, uid, clone, bounds, moveBy, textsOf } from './model.js';

// ───────────────────────── photo grids

/** Cells of each grid as fractions of the page: [x, y, w, h]. */
export const PHOTO_GRIDS = {
  two: [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]],
  twoRows: [[0, 0, 1, 0.5], [0, 0.5, 1, 0.5]],
  three: [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]],
  threeRows: [[0, 0, 1, 1 / 3], [0, 1 / 3, 1, 1 / 3], [0, 2 / 3, 1, 1 / 3]],
  four: [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]],
  oneTwo: [[0, 0, 0.6, 1], [0.6, 0, 0.4, 0.5], [0.6, 0.5, 0.4, 0.5]],
  twoOne: [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 1, 0.5]],
  oneThree: [[0, 0, 1, 0.6], [0, 0.6, 1 / 3, 0.4], [1 / 3, 0.6, 1 / 3, 0.4], [2 / 3, 0.6, 1 / 3, 0.4]],
  six: [[0, 0, 1 / 3, 0.5], [1 / 3, 0, 1 / 3, 0.5], [2 / 3, 0, 1 / 3, 0.5], [0, 0.5, 1 / 3, 0.5], [1 / 3, 0.5, 1 / 3, 0.5], [2 / 3, 0.5, 1 / 3, 0.5]],
  nine: [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => [c / 3, r / 3, 1 / 3, 1 / 3])),
  threeOne: [[0, 0, 1 / 3, 0.6], [1 / 3, 0, 1 / 3, 0.6], [2 / 3, 0, 1 / 3, 0.6], [0, 0.6, 1, 0.4]],
  sideTwo: [[0, 0, 0.4, 0.5], [0, 0.5, 0.4, 0.5], [0.4, 0, 0.6, 1]],
};

/** The boxes of grid `id` in `area` ({ x, y, w, h }) with `gap` between the cells (none at the edges). */
export function gridBoxes(id, area, gap = 0) {
  const cells = PHOTO_GRIDS[id] ?? PHOTO_GRIDS.two;
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  return cells.map(([fx, fy, fw, fh]) => {
    const left = near(fx, 0) ? 0 : gap / 2;
    const right = near(fx + fw, 1) ? 0 : gap / 2;
    const top = near(fy, 0) ? 0 : gap / 2;
    const bottom = near(fy + fh, 1) ? 0 : gap / 2;
    return { x: area.x + fx * area.w + left, y: area.y + fy * area.h + top, w: Math.max(1, fw * area.w - left - right), h: Math.max(1, fh * area.h - top - bottom) };
  });
}

const GRID_TONES = ['blue', 'orange', 'green', 'pink', 'purple', 'teal', 'amber', 'red', 'cyan'];
/** A small picture of a grid (the Elements panel's tiles): every cell in a colour of its own. */
export function gridPreview(id, w = 36, h = 30) {
  return `<svg viewBox="-1 -1 ${w + 2} ${h + 2}" width="${w}" height="${h}" aria-hidden="true">${gridBoxes(id, { x: 0, y: 0, w, h }, 4).map((b, i) => `<rect style="--t:var(--tone-${GRID_TONES[i % GRID_TONES.length]})" x="${b.x.toFixed(1)}" y="${b.y.toFixed(1)}" width="${b.w.toFixed(1)}" height="${b.h.toFixed(1)}" rx="1.5"/>`).join('')}</svg>`;
}

// ───────────────────────── tidy up

const median = (values) => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/**
 * Tidy up: the elements in rows (those whose middles share a band), each row's elements side by side
 * with one even gap and centred on the row's middle line, the rows one under another with one even
 * gap, all from the left edge of the selection. → [{ el, dx, dy }] (moves; nothing changes here).
 */
export function tidyLayout(elements) {
  const items = elements.map((el) => ({ el, b: bounds(el) }));
  if (items.length < 2) return [];
  items.sort((a, b) => a.b.y + a.b.h / 2 - (b.b.y + b.b.h / 2));
  const rows = [];
  for (const it of items) {
    const mid = it.b.y + it.b.h / 2;
    const row = rows.find((r) => mid >= r.top && mid <= r.bottom);
    if (row) { row.items.push(it); row.top = Math.min(row.top, it.b.y); row.bottom = Math.max(row.bottom, it.b.y + it.b.h); } else rows.push({ items: [it], top: it.b.y, bottom: it.b.y + it.b.h });
  }
  rows.sort((a, b) => a.top - b.top);
  const gapsX = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.b.x - b.b.x);
    for (let k = 1; k < row.items.length; k++) gapsX.push(row.items[k].b.x - (row.items[k - 1].b.x + row.items[k - 1].b.w));
  }
  const gapsY = [];
  for (let k = 1; k < rows.length; k++) gapsY.push(rows[k].top - rows[k - 1].bottom);
  const fallback = Math.max(8, median(items.map((it) => Math.min(it.b.w, it.b.h))) * 0.12);
  const gx = Math.max(0, median(gapsX.filter((g) => g >= 0)) ?? fallback);
  const gy = Math.max(0, median(gapsY.filter((g) => g >= 0)) ?? (gapsX.length ? gx : fallback));
  const left = Math.min(...items.map((it) => it.b.x));
  let top = rows[0].top;
  const moves = [];
  for (const row of rows) {
    const height = Math.max(...row.items.map((it) => it.b.h));
    let x = left;
    for (const it of row.items) {
      const y = top + (height - it.b.h) / 2;
      moves.push({ el: it.el, dx: x - it.b.x, dy: y - it.b.y });
      x += it.b.w + gx;
    }
    top += height + gy;
  }
  return moves;
}

/** Applies tidyLayout's moves; → how many elements moved. */
export function tidyUp(elements) {
  let n = 0;
  for (const { el, dx, dy } of tidyLayout(elements)) {
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) continue;
    moveBy(el, dx, dy);
    n += 1;
  }
  return n;
}

// ───────────────────────── styles

/** Styles: five colours (light background, dark text, three accents) and a heading/body font pair. */
export const STYLE_PRESETS = [
  { id: 'classic', colors: ['#ffffff', '#1f2430', '#4f46e5', '#0ea5e9', '#f59e0b'], heading: "'Arial Black'", body: 'Arial' },
  { id: 'ocean', colors: ['#f0f7fb', '#0b2540', '#0e7490', '#38bdf8', '#f97316'], heading: 'Georgia', body: 'Verdana' },
  { id: 'forest', colors: ['#f6f8f1', '#1d2b1f', '#2f6b3a', '#8bbf5a', '#d9a441'], heading: "'Trebuchet MS'", body: 'Tahoma' },
  { id: 'sunset', colors: ['#fff7ed', '#3b1d12', '#ea580c', '#f43f5e', '#facc15'], heading: 'Impact', body: "'Trebuchet MS'" },
  { id: 'berry', colors: ['#fdf2f8', '#3b0a2a', '#be185d', '#7c3aed', '#f472b6'], heading: 'Georgia', body: "'Segoe UI'" },
  { id: 'mono', colors: ['#fafafa', '#111111', '#3f3f46', '#71717a', '#e11d48'], heading: 'Helvetica', body: 'Helvetica' },
  { id: 'night', colors: ['#0f172a', '#f8fafc', '#38bdf8', '#a78bfa', '#facc15'], heading: "'Segoe UI'", body: "'Segoe UI'" },
  { id: 'pastel', colors: ['#fefcf6', '#3d3a4b', '#a5b4fc', '#f9a8d4', '#86efac'], heading: "'Comic Sans MS'", body: 'Verdana' },
  { id: 'elegant', colors: ['#f8f5ef', '#2b2522', '#8c6d46', '#3f4e4f', '#c9a96e'], heading: "'Times New Roman'", body: 'Georgia' },
  { id: 'korean', colors: ['#ffffff', '#202124', '#c8102e', '#003478', '#f2a900'], heading: "'Nanum Myeongjo', 'Noto Serif KR', Batang, serif", body: "'Nanum Gothic', 'Noto Sans KR', 'Malgun Gothic', sans-serif" },
  { id: 'coral', colors: ['#fff5f2', '#2d1b16', '#ff6f61', '#2a9d8f', '#e9c46a'], heading: "'Trebuchet MS'", body: 'Verdana' },
  { id: 'mint', colors: ['#f2fbf8', '#12352c', '#2ec4a6', '#0f766e', '#fbbf24'], heading: "'Segoe UI'", body: "'Segoe UI'" },
  { id: 'lavender', colors: ['#f7f5ff', '#2e2650', '#8b7cf6', '#c084fc', '#f9a8d4'], heading: 'Georgia', body: 'Verdana' },
  { id: 'autumn', colors: ['#fbf6ee', '#3a2414', '#c2410c', '#a16207', '#65a30d'], heading: "'Times New Roman'", body: 'Georgia' },
  { id: 'winter', colors: ['#f4f8fc', '#0f2a44', '#2563eb', '#60a5fa', '#94a3b8'], heading: 'Helvetica', body: 'Helvetica' },
  { id: 'spring', colors: ['#fbfdf4', '#24361a', '#84cc16', '#f472b6', '#facc15'], heading: "'Comic Sans MS'", body: 'Verdana' },
  { id: 'summer', colors: ['#fffbeb', '#1c2a3a', '#0ea5e9', '#f97316', '#22c55e'], heading: 'Impact', body: 'Arial' },
  { id: 'retro', colors: ['#f6efe0', '#2b2118', '#d9480f', '#2f9e44', '#1c7ed6'], heading: "'Courier New'", body: "'Courier New'" },
  { id: 'neon', colors: ['#0b0b16', '#f5f5ff', '#22d3ee', '#f472b6', '#a3e635'], heading: "'Arial Black'", body: "'Segoe UI'" },
  { id: 'earth', colors: ['#f5f1ea', '#2f2a24', '#7c5c3b', '#6b8f71', '#c9a227'], heading: 'Georgia', body: 'Tahoma' },
  { id: 'royal', colors: ['#f8f7fc', '#1b1640', '#3730a3', '#b45309', '#7e22ce'], heading: "'Times New Roman'", body: 'Georgia' },
  { id: 'candy', colors: ['#fff7fb', '#3b1030', '#ec4899', '#38bdf8', '#fde047'], heading: "'Comic Sans MS'", body: "'Trebuchet MS'" },
  { id: 'corporate', colors: ['#ffffff', '#111827', '#1d4ed8', '#0891b2', '#64748b'], heading: "'Segoe UI'", body: 'Arial' },
  { id: 'tech', colors: ['#0d1117', '#e6edf3', '#58a6ff', '#3fb950', '#d29922'], heading: "'Courier New'", body: "'Segoe UI'" },
  { id: 'coffee', colors: ['#f7f1ea', '#2a1c14', '#6f4e37', '#b08968', '#ddb892'], heading: 'Georgia', body: 'Verdana' },
  { id: 'wine', colors: ['#fbf5f6', '#2a0f17', '#7f1d1d', '#9d174d', '#d4a373'], heading: "'Times New Roman'", body: 'Georgia' },
  { id: 'sea', colors: ['#effaff', '#06283d', '#1363df', '#47b5ff', '#ffb400'], heading: "'Trebuchet MS'", body: 'Tahoma' },
  { id: 'sand', colors: ['#fbf7ef', '#3d3427', '#d4a373', '#a98467', '#6c584c'], heading: 'Verdana', body: 'Verdana' },
  { id: 'hanji', colors: ['#f8f4ea', '#2b2b2b', '#a23e48', '#2f5d50', '#c9a227'], heading: "'Nanum Myeongjo', 'Noto Serif KR', Batang, serif", body: "'Nanum Myeongjo', 'Noto Serif KR', Batang, serif" },
  { id: 'dusk', colors: ['#1e1b2e', '#f3eefe', '#f472b6', '#fb923c', '#818cf8'], heading: 'Georgia', body: "'Segoe UI'" },
];

const hexRgb = (hex) => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16) / 255);
};
const luminance = (hex) => { const [r, g, b] = hexRgb(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const saturation = (hex) => { const c = hexRgb(hex); const max = Math.max(...c); const min = Math.min(...c); return max === 0 ? 0 : (max - min) / max; };

const mix = (a, b, k) => { const x = hexRgb(a); const y = hexRgb(b); return `#${x.map((v, i) => Math.round((v + (y[i] - v) * k) * 255).toString(16).padStart(2, '0')).join('')}`; };
/** A style's colours by role: its five, then the one for cards (the background, a little towards the text). */
export const styleRoles = (preset) => [...preset.colors, mix(preset.colors[0], preset.colors[1], 0.08)];

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
/** Every colour of the design through `swap` (old → new), wherever it is. */
function eachColor(design, swap) {
  const swapFill = (fill) => (isGradient(fill) ? { ...fill, stops: fill.stops.map(([o, c]) => [o, swap(c)]) } : swap(fill));
  for (const page of design.pages) {
    const bg = page.background;
    bg.color = swap(bg.color);
    if (bg.gradient) bg.gradient = swapFill(bg.gradient);
    if (bg.patternColor) bg.patternColor = swap(bg.patternColor);
    walk(page.elements, (el) => {
      for (const key of ['color', 'stroke', 'fg', 'bg', 'headerFill', 'headerColor', 'fill', 'altFill']) if (key in el) el[key] = key === 'fill' ? swapFill(el[key]) : swap(el[key]);
      if (el.effect?.color) el.effect = { ...el.effect, color: swap(el.effect.color) };
      if (el.colors) el.colors = el.colors.map(swap);
    });
  }
}

/**
 * Which colour of the style each colour of the design becomes. The colour the pages stand on becomes
 * the style's background, whether it is light or dark now; the other end of the scale its text colour;
 * the rest, in order of use, its accents (greys stay). The colours a style gave before go to the same
 * roles of the new one, so styles can be tried one after another.
 */
export function styleColorMap(design, preset) {
  const uses = new Map();
  eachColor(design, (c) => { if (typeof c === 'string' && HEX.test(c)) uses.set(c.toLowerCase(), (uses.get(c.toLowerCase()) ?? 0) + 1); return c; });
  const grounds = new Map();
  for (const { background: bg } of design.pages) for (const c of bg.gradient ? bg.gradient.stops.map((s) => s[1]) : [bg.color]) if (typeof c === 'string' && HEX.test(c)) grounds.set(c.toLowerCase(), (grounds.get(c.toLowerCase()) ?? 0) + 1);
  const end = (c) => { const lum = luminance(c); return lum >= 0.85 ? 'light' : lum <= 0.2 ? 'dark' : ''; };
  const main = [...grounds].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '#ffffff';
  const groundEnd = end(main) || 'light';
  const grounded = [...grounds.keys()].some((c) => end(c) === groundEnd);
  const target = styleRoles(preset);
  const before = STYLE_PRESETS.find((p) => p.id === design.style);
  const known = before ? styleRoles(before) : [];
  const map = new Map();
  let accent = 0;
  for (const [c] of [...uses].sort((a, b) => b[1] - a[1])) {
    const base = c.slice(0, 7);
    let role = known.indexOf(base);
    if (role < 0) {
      if (end(base) === groundEnd) role = !grounded || grounds.has(c) ? 0 : 5;
      else if (end(base)) role = 1;
      else if (saturation(base) < 0.12) continue;
      else role = 2 + (accent++ % 3);
    }
    map.set(c, `${target[role]}${c.slice(7)}`);
  }
  return map;
}

/** Recolours the whole design at once by `map` (colour → colour); → how many values changed. */
export function mapColors(design, map) {
  let n = 0;
  eachColor(design, (c) => {
    const to = typeof c === 'string' ? map.get(c.toLowerCase()) : null;
    if (!to || to === c) return c;
    n += 1;
    return to;
  });
  return n;
}

const relative = (hex) => { const [r, g, b] = hexRgb(hex).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** The contrast of two colours, 1 (none) to 21. */
export const contrast = (a, b) => { const x = relative(a); const y = relative(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/** The colour a fill has as a whole (a gradient's middle); null when it cannot be told. */
function solid(fill) {
  if (isGradient(fill)) { const list = fill.stops.map((s) => s[1]).filter((c) => HEX.test(c)); return list.length ? list.slice(1).reduce((a, c, i) => mix(a, c, 1 / (i + 2)), list[0].slice(0, 7)) : null; }
  return typeof fill === 'string' && (/^#[0-9a-f]{6}$/i.test(fill) || /^#[0-9a-f]{6}ff$/i.test(fill)) ? fill.slice(0, 7) : null;
}

/**
 * Text, icons and lines that no longer show on what is behind them (white words on a pale accent, a
 * line in the page's colour) take the style's text or background colour. → how many changed.
 */
export function readableColors(design, preset) {
  let n = 0;
  const ensure = (el, key, behind, least = 3) => {
    const now = solid(el[key]);
    if (!now || !behind || contrast(now, behind) >= least) return;
    const best = preset.colors.slice(0, 2).sort((a, b) => contrast(b, behind) - contrast(a, behind))[0];
    if (contrast(best, behind) > contrast(now, behind)) { el[key] = best; n += 1; }
  };
  for (const page of design.pages) {
    const bg = page.background;
    const ground = bg.image ? null : solid(bg.gradient ?? bg.color);
    const under = [];
    const paint = (list, place) => {
      for (const el of list) {
        const b = place(bounds(el));
        const cx = b.x + b.w / 2;
        const cy = b.y + b.h / 2;
        const top = under.findLast((u) => cx >= u.x && cx <= u.x + u.w && cy >= u.y && cy <= u.y + u.h);
        const behind = top ? top.color : ground;
        const cover = (color) => { if ((el.opacity ?? 1) >= 0.6) under.push({ ...b, color }); };
        if (el.type === 'group') { const sx = b.w / (el.gw || 1); const sy = b.h / (el.gh || 1); paint(el.children, (c) => ({ x: b.x + c.x * sx, y: b.y + c.y * sy, w: c.w * sx, h: c.h * sy })); }
        else if (el.type === 'text') ensure(el, 'color', el.effect?.kind === 'background' ? solid(el.effect.color) : behind);
        else if (el.type === 'shape') { const fill = solid(el.fill); if (el.text) ensure(el, 'color', fill ?? behind); if (fill) cover(fill); }
        else if (el.type === 'table') { ensure(el, 'headerColor', solid(el.headerFill)); ensure(el, 'color', solid(el.fill) ?? behind); cover(solid(el.fill) ?? behind); }
        else if (el.type === 'chart') ensure(el, 'color', solid(el.bg) ?? behind);
        else if (el.type === 'icon' || el.type === 'draw') ensure(el, 'color', behind, 1.5);
        else if (el.type === 'line') ensure(el, 'stroke', behind, 1.25);
        else if (['image', 'frame', 'video', 'qr'].includes(el.type)) cover(null);
      }
    };
    paint(page.elements, (b) => b);
  }
  return n;
}

/** The font pair: the large text of each page (the headings) gets the heading font, the rest the body font. */
export function applyFonts(design, preset) {
  let n = 0;
  for (const page of design.pages) {
    const sizes = [];
    walk(page.elements, (el) => { if (el.type === 'text') sizes.push(el.size || 0); });
    const max = Math.max(0, ...sizes);
    walk(page.elements, (el) => {
      if (!['text', 'shape', 'table', 'chart'].includes(el.type)) return;
      const heading = el.type === 'text' && (max >= 36 || max >= Math.min(...sizes) * 1.25) && el.size >= max * 0.6;
      const font = heading ? preset.heading : preset.body;
      if (el.font !== font) { el.font = font; n += 1; }
    });
  }
  return n;
}

/** A style over the whole design: { colors, fonts } say which parts. → how many values changed. */
export function applyStyle(design, preset, { colors = true, fonts = true } = {}) {
  let n = 0;
  if (colors) {
    n += mapColors(design, styleColorMap(design, preset)) + readableColors(design, preset);
    design.style = preset.id;
  }
  if (fonts) n += applyFonts(design, preset);
  return n;
}

/** A small picture of a style: its five colours and an "Aa" in its heading font. */
export function stylePreview(preset) {
  const [bg, ink, ...accents] = preset.colors;
  return `<svg viewBox="0 0 64 30" width="64" height="30" aria-hidden="true"><rect x="0.5" y="0.5" width="63" height="29" rx="4" fill="${bg}" stroke="rgba(0,0,0,.12)"/><text x="5" y="20" font-size="13" font-weight="700" font-family="${preset.heading.replace(/"/g, '')}" fill="${ink}">Aa</text>${accents.map((c, k) => `<circle cx="${33 + k * 10}" cy="15" r="4.2" fill="${c}"/>`).join('')}</svg>`;
}

// ───────────────────────── bulk create

/** A CSV (or tab-separated) text → rows of cells; quotes "…" may hold separators, line breaks and "". */
export function parseCsv(text) {
  const src = String(text ?? '').replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/\t/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? '\t' : (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** A table's first row as the names, the rest as records: { names, records: [{ name: value }] }. */
export function csvRecords(text) {
  const [head = [], ...rows] = parseCsv(text);
  const names = head.map((h) => h.trim());
  return { names, records: rows.map((r) => Object.fromEntries(names.map((name, k) => [name, (r[k] ?? '').trim()]))) };
}

const FIELD = /\{\{\s*([^{}]+?)\s*\}\}/g;
const HAS_FIELD = /\{\{\s*[^{}]+?\s*\}\}/;

/** The {{names}} the texts of a page use, in the order they first appear. */
export function fieldsOf(page) {
  const out = [];
  walk(page.elements, (el) => {
    const texts = [typeof el.text === 'string' ? el.text : '', ...(el.type === 'table' ? el.rows.flat() : []), el.title ?? '', el.link ?? ''];
    for (const s of texts) for (const m of String(s).matchAll(FIELD)) if (!out.includes(m[1])) out.push(m[1]);
  });
  return out;
}

const fill = (s, record) => String(s).replace(FIELD, (all, name) => (name in record ? record[name] : all));

/** A copy of `page` (new ids) with every {{name}} replaced by the record's value; a picture element named {{name}} (alt text) takes the URL. */
export function fillPage(page, record) {
  const copy = clone(page);
  copy.id = uid('p');
  delete copy.comments;
  walk(copy.elements, (el) => {
    el.id = uid('e');
    if (el.type !== 'qr' && typeof el.text === 'string') el.text = fill(el.text, record);
    if (el.type === 'qr' && typeof el.text === 'string' && HAS_FIELD.test(el.text)) { el.text = fill(el.text, record); el.qr = { size: 0, modules: '' }; }
    if (el.type === 'table') el.rows = el.rows.map((row) => row.map((c) => fill(c, record)));
    if (el.type === 'chart' && el.title) el.title = fill(el.title, record);
    if (el.link) el.link = fill(el.link, record);
    if (['image', 'frame'].includes(el.type) && typeof el.alt === 'string') {
      const m = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/.exec(el.alt);
      const url = m && record[m[1]];
      if (url && /^(https?:|data:image\/)/i.test(url)) { el.src = url; el.natW = 0; el.natH = 0; el.crop = { x: 0, y: 0, w: 1, h: 1 }; el.alt = ''; }
    }
  });
  copy.name = fill(copy.name ?? '', record);
  return copy;
}

// ───────────────────────── translation

/** Every piece of text in the design that a translation changes: [{ text, set(value) }]. */
export function translationSlots(design) {
  return textsOf(design)
    .filter(({ text }) => typeof text === 'string' && /\p{L}/u.test(text) && !HAS_FIELD.test(text))
    .map(({ el, text, cell }) => ({ text, set: (value) => { if (cell) el.rows[cell[0]][cell[1]] = value; else el.text = value; } }));
}

/** The model's answer (a JSON array of strings, maybe in a code fence) → the strings, or null. */
export function readTranslation(answer, count) {
  const s = String(answer ?? '');
  const start = s.indexOf('[');
  const end = s.lastIndexOf(']');
  if (start < 0 || end <= start) return null;
  try {
    const list = JSON.parse(s.slice(start, end + 1));
    return Array.isArray(list) && list.length === count && list.every((x) => typeof x === 'string') ? list : null;
  } catch { return null; }
}

// ───────────────────────── comments

/** A comment on page `page` (on element `el`, or on the page when null). → the comment. */
export function addComment(page, { el = null, text, author = '' }) {
  page.comments ??= [];
  const c = { id: uid('c'), el, text: String(text).trim(), author, at: Date.now(), done: false };
  page.comments.push(c);
  return c;
}

/** All the comments of a design, page by page: [{ page, c }]. Open ones first when `openFirst`. */
export function commentsOf(design, { openFirst = false } = {}) {
  const out = [];
  design.pages.forEach((p, page) => (p.comments ?? []).forEach((c) => out.push({ page, c })));
  return openFirst ? [...out.filter((x) => !x.c.done), ...out.filter((x) => x.c.done)] : out;
}

/** The comment with `id` → { page, list, index, c } or null. */
export function findComment(design, id) {
  for (let page = 0; page < design.pages.length; page++) {
    const list = design.pages[page].comments ?? [];
    const index = list.findIndex((c) => c.id === id);
    if (index >= 0) return { page, list, index, c: list[index] };
  }
  return null;
}
