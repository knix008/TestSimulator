// package tables: table style catalogue + per-cell look (fill, text colour / bold, borders) — DOM-free.
// The parts follow OOXML table styles (wholeTbl, band1H/2H, band1V/2V, firstRow, lastRow, firstCol,
// lastCol, nwCell, neCell, swCell, seCell) applied in PowerPoint's order; explicit cell fields win.
import { TABLE_STYLES } from './styleData.js';
import { resolveColor } from '../core/model.js';
import { ownerMap, expandRect } from './grid.js';
import { literal, parseRange } from './formula.js';

export { TABLE_STYLES };
export const STYLE_FAMILIES = ['none', 'themed', 'light', 'medium', 'dark', 'showcase'];
const BY_ID = new Map(TABLE_STYLES.map((s) => [s.id.toUpperCase(), s]));
export const styleById = (id) => (id ? BY_ID.get(String(id).toUpperCase()) || null : null);
export const styleName = (s, lang = 'en') => (s ? (lang === 'ko' ? s.ko : s.en) : '');

// ── colours ──
const hex = (c) => { const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c || ''); if (!m) return null; const n = parseInt(m[1], 16); return { r: n >> 16, g: (n >> 8) & 255, b: n & 255, a: m[2] ? parseInt(m[2], 16) / 255 : 1 }; };
const lum = (c) => { const p = hex(c); return p ? (0.299 * p.r + 0.587 * p.g + 0.114 * p.b) / 255 : 0; };
const toCss = ({ r, g, b, a }) => (a >= 0.999 ? `#${[r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('')}` : `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${+a.toFixed(3)})`);
function rgb2hsl({ r, g, b }) { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2; if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; } return { h, s, l }; }
function hsl2rgb({ h, s, l }) { if (!s) return { r: l * 255, g: l * 255, b: l * 255 }; const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }; return { r: f(h + 1 / 3) * 255, g: f(h) * 255, b: f(h - 1 / 3) * 255 }; }

/** Scheme colours of the theme: dk1 / lt1 are the darker / lighter of text and background. */
export function schemeOf(theme) {
  const c = theme?.colors || {};
  const text = resolveColor(c.text || '#000000', theme), bg = resolveColor(c.bg || '#ffffff', theme);
  const [dk1, lt1] = lum(text) <= lum(bg) ? [text, bg] : [bg, text];
  const mixc = (a, b, t) => { const p = hex(a), q = hex(b); return p && q ? toCss({ r: p.r + (q.r - p.r) * t, g: p.g + (q.g - p.g) * t, b: p.b + (q.b - p.b) * t, a: 1 }) : a; };
  return { dk1, lt1, tx1: dk1, bg1: lt1, dk2: c.title && lum(c.title) < 0.5 ? c.title : mixc(dk1, '#44546a', 0.6), lt2: mixc(lt1, dk1, 0.1), tx2: c.title || dk1, bg2: mixc(lt1, dk1, 0.1),
    accent1: c.accent1, accent2: c.accent2, accent3: c.accent3, accent4: c.accent4, accent5: c.accent5, accent6: c.accent6, hlink: c.link || c.accent1, folHlink: c.link || c.accent1 };
}
/** 'accent1/tint:20000/alpha:40000' → CSS colour. */
export function specColor(spec, scheme) {
  if (!spec || spec === 'none') return null;
  const [base, ...mods] = String(spec).split('/');
  const p = hex(base.startsWith('#') ? base : scheme[base] || '#000000');
  if (!p) return null;
  let { r, g, b, a } = p;
  for (const m of mods) {
    const [k, vs] = m.split(':');
    const v = Number(vs) / 100000;
    if (k === 'tint') { r = r * v + 255 * (1 - v); g = g * v + 255 * (1 - v); b = b * v + 255 * (1 - v); }
    else if (k === 'shade') { r *= v; g *= v; b *= v; }
    else if (k === 'alpha') a = v;
    else if (k === 'lumMod' || k === 'lumOff') { const hsl = rgb2hsl({ r, g, b }); hsl.l = k === 'lumMod' ? hsl.l * v : Math.min(1, hsl.l + v); ({ r, g, b } = hsl2rgb(hsl)); }
  }
  return toCss({ r, g, b, a });
}

/** The legacy look (tables made before the style gallery: style.styleId null) as a style definition. */
function legacyStyle(st) {
  const acc = st.accent?.startsWith('#') ? st.accent.slice(0, 7) : (st.accent || 'theme:accent1').replace('theme:', '');
  const bw = st.borderWidth ?? 1, bc = (st.borderColor || '#bfc5cc').slice(0, 7);
  const line = bw > 0 ? { w: bw, c: bc.startsWith('#') ? bc : bc.replace('theme:', '') } : 'none';
  const all = { l: line, r: line, t: line, b: line, h: line, v: line };
  return { id: 'legacy', parts: {
    wholeTbl: { bd: all, f: 'none' },
    band1H: { f: `${acc}/alpha:12157` },
    firstCol: { f: `${acc}/alpha:20000` },
    firstRow: { f: acc, tx: { b: 1, c: '#FFFFFF' } },
  } };
}

/**
 * Per-anchor look of a table: looks[r][c] = { fill, color, b, i, borders: { t, b, l, r, d1, d2 } } for anchor
 * cells (null for covered cells). Border = { w px, color, dash, dbl } or null (none). bg = table background.
 */
export function tableLook(el, theme) {
  const st = el.style || {};
  const scheme = schemeOf(theme);
  const def = st.styleId ? styleById(st.styleId) : legacyStyle(st);
  const parts = def?.parts || {};
  const nR = el.rows.length, nC = el.cols.length;
  const own = ownerMap(el);
  const hR = st.header ? Math.max(0, Math.min(nR, st.headerRows ?? 1)) : 0;
  const fR = st.totalRow ? Math.max(0, Math.min(nR - hR, st.footerRows ?? 1)) : 0;
  const hC = st.firstCol ? Math.max(0, Math.min(nC, st.headerCols ?? 1)) : 0;
  const lC = st.lastCol ? 1 : 0;
  // regions: [part, r0, c0, r1, c1]
  const regions = [];
  const add = (p, r0, c0, r1, c1) => { if (parts[p] && r0 <= r1 && c0 <= c1) regions.push([p, r0, c0, r1, c1]); };
  add('wholeTbl', 0, 0, nR - 1, nC - 1);
  if (st.bandedCols) for (let c = hC, k = 0; c < nC - lC; c++, k++) add(k % 2 ? 'band2V' : 'band1V', 0, c, nR - 1, c);
  if (st.banded) for (let r = hR, k = 0; r < nR - fR; r++, k++) add(k % 2 ? 'band2H' : 'band1H', r, 0, r, nC - 1);
  if (lC) add('lastCol', 0, nC - 1, nR - 1, nC - 1);
  if (hC) add('firstCol', 0, 0, nR - 1, hC - 1);
  if (fR) add('lastRow', nR - fR, 0, nR - 1, nC - 1);
  if (hR) add('firstRow', 0, 0, hR - 1, nC - 1);
  if (fR && lC) add('seCell', nR - 1, nC - 1, nR - 1, nC - 1);
  if (fR && hC) add('swCell', nR - 1, 0, nR - 1, 0);
  if (hR && lC) add('neCell', 0, nC - 1, 0, nC - 1);
  if (hR && hC) add('nwCell', 0, 0, 0, 0);
  const bandFill = st.banded && st.bandColor ? st.bandColor : null;   // Keynote: alternating row colour
  const border = (b) => (b === 'none' || !b ? null : { w: b.w, color: specColor(b.c, scheme) || '#000000', dash: 'solid', dbl: b.cmpd === 'dbl' });
  const looks = Array.from({ length: nR }, () => Array(nC).fill(null));
  for (let r = 0; r < nR; r++) for (let c = 0; c < nC; c++) {
    if (own[r][c][0] !== r || own[r][c][1] !== c) continue;
    const cell = el.rows[r].cells[c];
    const r1 = r + (cell.rowSpan || 1) - 1, c1 = c + (cell.colSpan || 1) - 1;
    const lk = { fill: null, color: null, b: false, i: false, borders: { t: null, b: null, l: null, r: null, d1: null, d2: null }, src: {} };
    let fillSpec;
    for (const [p, R0, C0, R1, C1] of regions) {
      if (r > R1 || r1 < R0 || c > C1 || c1 < C0) continue;   // the cell must touch the region
      if (!(r >= R0 && r <= R1 && c >= C0 && c <= C1)) continue;   // … by its anchor
      const part = parts[p];
      if (part.tx) { if (part.tx.b) lk.b = true; if (part.tx.i) lk.i = true; if (part.tx.c) lk.color = specColor(part.tx.c, scheme); }
      if (part.f !== undefined) fillSpec = part.f;
      if (p === 'band1H' && bandFill) fillSpec = '__band';
      const bd = part.bd;
      if (bd) {
        const set = (key, side) => { if (bd[key] !== undefined) { lk.borders[side] = border(bd[key]); lk.src[side] = 'style'; } };
        set(r === R0 ? 't' : 'h', 't');
        set(r1 >= R1 ? 'b' : 'h', 'b');
        set(c === C0 ? 'l' : 'v', 'l');
        set(c1 >= C1 ? 'r' : 'v', 'r');
        if (bd.d1 !== undefined) lk.borders.d1 = border(bd.d1);
        if (bd.d2 !== undefined) lk.borders.d2 = border(bd.d2);
      }
    }
    lk.fill = fillSpec === '__band' ? resolveColor(bandFill, theme) : specColor(fillSpec, scheme);
    // explicit cell fields
    if (cell.fill && cell.fill.type && cell.fill.type !== 'none') lk.fill = { explicit: cell.fill };
    else if (cell.fill?.type === 'none') lk.fill = null;
    for (const s of ['t', 'b', 'l', 'r', 'd1', 'd2']) {
      const x = cell.borders?.[s];
      if (!x) continue;
      lk.borders[s] = x.width > 0 ? { w: x.width, color: resolveColor(x.color || '#000000', theme), dash: x.dash || 'solid', dbl: x.compound === 'dbl' } : null;
      lk.src[s] = 'cell';
    }
    looks[r][c] = lk;
  }
  // shared edges: both cells show the same line (explicit beats style, then the heavier line)
  const heavier = (a, b) => ((a?.w || 0) >= (b?.w || 0) ? a : b);
  const pickEdge = (A, sa, B, sb) => {
    const ea = A.src[sa] === 'cell', eb = B.src[sb] === 'cell';
    const v = ea && !eb ? A.borders[sa] : eb && !ea ? B.borders[sb] : heavier(A.borders[sa], B.borders[sb]);
    A.borders[sa] = v; B.borders[sb] = v;
    if (ea || eb) { A.src[sa] = 'cell'; B.src[sb] = 'cell'; }
  };
  for (let r = 0; r < nR; r++) for (let c = 0; c < nC; c++) {
    const A = looks[r][c];
    if (!A) continue;
    const cell = el.rows[r].cells[c];
    const r1 = r + (cell.rowSpan || 1) - 1, c1 = c + (cell.colSpan || 1) - 1;
    if (r1 + 1 < nR) { const [br, bc] = own[r1 + 1][c]; const B = looks[br][bc]; if (B && bc === c && (el.rows[br].cells[bc].colSpan || 1) === (cell.colSpan || 1)) pickEdge(A, 'b', B, 't'); }
    if (c1 + 1 < nC) { const [br, bc] = own[r][c1 + 1]; const B = looks[br][bc]; if (B && br === r && (el.rows[br].cells[bc].rowSpan || 1) === (cell.rowSpan || 1)) pickEdge(A, 'r', B, 'l'); }
  }
  // Keynote conditional highlighting
  if (st.rules?.length) applyRules(el, looks, theme);
  const bg = def?.bg ? specColor(def.bg, scheme) : null;
  return { looks, bg, def };
}

// ── conditional highlighting (Keynote) ──
// rule = { range: 'B2:D9' | '' (whole table), op: 'gt'|'gte'|'lt'|'lte'|'eq'|'neq'|'between'|'contains'|'notContains'|'begins'|'ends'|'blank'|'notBlank',
//          value, value2, fill: colour|null, color: colour|null, bold: bool, italic: bool }
export const RULE_OPS = ['gt', 'gte', 'lt', 'lte', 'eq', 'neq', 'between', 'contains', 'notContains', 'begins', 'ends', 'blank', 'notBlank'];
export function ruleMatches(rule, text) {
  const raw = String(text ?? '');
  const v = literal(raw);
  const a = literal(rule.value ?? ''), b = literal(rule.value2 ?? '');
  const numeric = typeof v === 'number' && typeof a === 'number';
  const s = raw.toLowerCase(), q = String(rule.value ?? '').toLowerCase();
  switch (rule.op) {
    case 'gt': return numeric && v > a;
    case 'gte': return numeric && v >= a;
    case 'lt': return numeric && v < a;
    case 'lte': return numeric && v <= a;
    case 'eq': return numeric ? v === a : s === q;
    case 'neq': return numeric ? v !== a : s !== q;
    case 'between': return typeof v === 'number' && typeof a === 'number' && typeof b === 'number' && v >= Math.min(a, b) && v <= Math.max(a, b);
    case 'contains': return !!q && s.includes(q);
    case 'notContains': return !s.includes(q);
    case 'begins': return !!q && s.startsWith(q);
    case 'ends': return !!q && s.endsWith(q);
    case 'blank': return raw.trim() === '';
    case 'notBlank': return raw.trim() !== '';
    default: return false;
  }
}
function applyRules(el, looks, theme) {
  for (const rule of el.style.rules) {
    let rg = rule.range ? parseRange(rule.range) : null;
    if (!rg) rg = { r0: 0, c0: 0, r1: el.rows.length - 1, c1: el.cols.length - 1 };
    rg = expandRect(el, { r0: Math.max(0, rg.r0), c0: Math.max(0, rg.c0), r1: Math.min(el.rows.length - 1, rg.r1), c1: Math.min(el.cols.length - 1, rg.c1) });
    for (let r = rg.r0; r <= rg.r1; r++) for (let c = rg.c0; c <= rg.c1; c++) {
      const lk = looks[r]?.[c];
      if (!lk) continue;
      const cell = el.rows[r].cells[c];
      const text = cell.value !== undefined && cell.value !== null && typeof cell.value !== 'object' ? String(cell.value) : (cell.text?.paragraphs || []).map((p) => p.runs.map((x) => x.text).join('')).join('\n');
      if (!ruleMatches(rule, text)) continue;
      if (rule.fill) lk.fill = resolveColor(rule.fill, theme);
      if (rule.color) { lk.color = resolveColor(rule.color, theme); lk.forceColor = true; }
      if (rule.bold) { lk.b = true; lk.forceBold = true; }
      if (rule.italic) lk.i = true;
      lk.ruled = true;
    }
  }
}

/** Gallery entries grouped like PowerPoint's (Best Match for Document = the theme's accents). */
export function galleryGroups() {
  const fam = (f) => TABLE_STYLES.filter((s) => s.family === f);
  return [
    { id: 'none', items: fam('none') },
    { id: 'themed', items: fam('themed') },
    { id: 'light', items: fam('light') },
    { id: 'medium', items: fam('medium') },
    { id: 'dark', items: fam('dark') },
    { id: 'showcase', items: fam('showcase') },
  ];
}

/** A small SVG picture of a style (3 × 5 grid) for the gallery — the theme's colours, every option shown as set. */
export function styleThumbSvg(styleId, theme, opts = {}) {
  const el = { cols: [14, 14, 14, 14, 14], rows: Array.from({ length: 5 }, () => ({ h: 7, cells: Array.from({ length: 5 }, () => ({ rowSpan: 1, colSpan: 1, merged: false, fill: null })) })),
    style: { styleId, header: opts.header ?? true, banded: opts.banded ?? true, firstCol: !!opts.firstCol, lastCol: !!opts.lastCol, totalRow: !!opts.totalRow, bandedCols: !!opts.bandedCols, headerRows: 1, headerCols: 1, footerRows: 1, rules: [] } };
  const { looks, bg } = tableLook(el, theme);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 72 37" width="72" height="37">`;
  if (bg) s += `<rect x="0" y="0" width="70" height="35" fill="${bg}"/>`;
  for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
    const lk = looks[r][c];
    const x = c * 14, y = r * 7;
    if (lk.fill && typeof lk.fill === 'string') s += `<rect x="${x}" y="${y}" width="14" height="7" fill="${lk.fill}"/>`;
    s += `<rect x="${x + 3}" y="${y + 3}" width="8" height="1.2" fill="${lk.color || '#000'}" opacity="${lk.b ? 0.95 : 0.55}"/>`;
    const L = (x1, y1, x2, y2, b) => (b ? `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${b.color}" stroke-width="${Math.min(1.6, Math.max(0.5, b.w * 0.5))}"/>` : '');
    s += L(x, y, x + 14, y, lk.borders.t) + L(x, y + 7, x + 14, y + 7, lk.borders.b) + L(x, y, x, y + 7, lk.borders.l) + L(x + 14, y, x + 14, y + 7, lk.borders.r);
  }
  return `${s}</svg>`;
}
