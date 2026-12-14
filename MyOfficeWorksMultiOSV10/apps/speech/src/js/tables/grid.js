// package tables: table model operations (DOM-free, unit-tested in Node).
// A table element: { cols: [px], rows: [{ h, cells: [Cell] }], style } — every row has cols.length cells;
// a merged area is owned by its top-left cell (rowSpan / colSpan), the covered cells have merged: true.
// Rect = { r0, c0, r1, c1 } (inclusive grid positions). See Architecture.md "Extension: tables".
import { textBody, paragraph, TABLE_STYLE_DEFAULTS } from '../core/model.js';

export const DEFAULT_STYLE_ID = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}';   // Medium Style 2 - Accent 1 (the OOXML default)
export const STYLE_DEFAULTS = TABLE_STYLE_DEFAULTS;

const clone = (v) => JSON.parse(JSON.stringify(v));

export function blankCell(proto) {
  const tb = proto?.text ? clone(proto.text) : textBody([paragraph('')], { vAlign: 'middle', inset: { l: 8, t: 4, r: 8, b: 4 } });
  const p0 = tb.paragraphs?.[0] || paragraph('');
  const run0 = { ...(p0.runs?.[0] || {}), text: '' };
  tb.paragraphs = [{ ...p0, runs: [run0] }];
  return { text: tb, fill: null, rowSpan: 1, colSpan: 1, merged: false };
}

/** Defaults and repairs: ragged rows, spans past the edge, missing style fields. */
export function normalizeTable(el) {
  el.cols ||= [];
  el.rows ||= [];
  el.style = { ...STYLE_DEFAULTS, ...(el.style || {}) };
  if (!Array.isArray(el.style.rules)) el.style.rules = [];
  const nc = Math.max(el.cols.length, ...el.rows.map((r) => r.cells?.length || 0), 0);
  while (el.cols.length < nc) el.cols.push(el.cols.at(-1) || 100);
  for (const r of el.rows) {
    r.cells ||= [];
    while (r.cells.length < nc) r.cells.push(blankCell(r.cells.at(-1)));
    if (r.cells.length > nc) r.cells.length = nc;
    for (const c of r.cells) { c.rowSpan = Math.max(1, c.rowSpan || 1); c.colSpan = Math.max(1, c.colSpan || 1); c.merged = !!c.merged; c.fill ??= null; }
  }
  fixSpans(el);
  return el;
}

/** Recomputes `merged` from the anchors' spans (spans clipped at the table's edge). */
export function fixSpans(el) {
  const nr = el.rows.length, nc = el.cols.length;
  const own = Array.from({ length: nr }, () => Array(nc).fill(null));
  for (let r = 0; r < nr; r++) {
    for (let c = 0; c < nc; c++) {
      const cell = el.rows[r].cells[c];
      if (own[r][c]) { cell.merged = true; cell.rowSpan = 1; cell.colSpan = 1; continue; }
      if (cell.merged && !own[r][c]) cell.merged = false;
      cell.rowSpan = Math.min(cell.rowSpan || 1, nr - r);
      cell.colSpan = Math.min(cell.colSpan || 1, nc - c);
      // a span must not swallow another anchor's area
      for (let rr = r; rr < r + cell.rowSpan; rr++) for (let cc = c; cc < c + cell.colSpan; cc++) if (own[rr][cc]) { cell.rowSpan = Math.max(1, rr - r); }
      for (let rr = r; rr < r + cell.rowSpan; rr++) for (let cc = c; cc < c + cell.colSpan; cc++) own[rr][cc] = [r, c];
    }
  }
  return own;
}

/** owner[r][c] = [anchorRow, anchorCol] of every grid position. */
export function ownerMap(el) {
  const nr = el.rows.length, nc = el.cols.length;
  const own = Array.from({ length: nr }, () => Array(nc).fill(null));
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    const cell = el.rows[r].cells[c];
    if (!cell || own[r][c] || cell.merged) continue;
    const rs = Math.min(cell.rowSpan || 1, nr - r), cs = Math.min(cell.colSpan || 1, nc - c);
    for (let rr = r; rr < r + rs; rr++) for (let cc = c; cc < c + cs; cc++) if (!own[rr][cc]) own[rr][cc] = [r, c];
  }
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) if (!own[r][c]) own[r][c] = [r, c];
  return own;
}

export const rectOf = (a, b = a) => ({ r0: Math.min(a.r, b.r), c0: Math.min(a.c, b.c), r1: Math.max(a.r, b.r), c1: Math.max(a.c, b.c) });
export const fullRect = (el) => ({ r0: 0, c0: 0, r1: el.rows.length - 1, c1: el.cols.length - 1 });
export const sameRect = (a, b) => !!a && !!b && a.r0 === b.r0 && a.c0 === b.c0 && a.r1 === b.r1 && a.c1 === b.c1;

/** Grows a rect until no merged area crosses its edge (what is selected when a drag touches a merged cell). */
export function expandRect(el, rect) {
  const own = ownerMap(el);
  let { r0, c0, r1, c1 } = rect;
  let changed = true;
  while (changed) {
    changed = false;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const [ar, ac] = own[r][c];
      const a = el.rows[ar].cells[ac];
      const er = ar + (a.rowSpan || 1) - 1, ec = ac + (a.colSpan || 1) - 1;
      if (ar < r0) { r0 = ar; changed = true; }
      if (ac < c0) { c0 = ac; changed = true; }
      if (er > r1) { r1 = er; changed = true; }
      if (ec > c1) { c1 = ec; changed = true; }
    }
  }
  return { r0, c0, r1, c1 };
}

/** Anchor cells inside a rect: [{ r, c, cell, r1, c1 }] (r1/c1 = last grid row/col of its area). */
export function anchorsIn(el, rect = fullRect(el)) {
  const out = [];
  const own = ownerMap(el);
  const seen = new Set();
  for (let r = rect.r0; r <= rect.r1; r++) for (let c = rect.c0; c <= rect.c1; c++) {
    const [ar, ac] = own[r][c];
    const k = `${ar},${ac}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const cell = el.rows[ar].cells[ac];
    out.push({ r: ar, c: ac, cell, r1: ar + (cell.rowSpan || 1) - 1, c1: ac + (cell.colSpan || 1) - 1 });
  }
  return out;
}

export const cellText = (cell) => (cell?.text?.paragraphs || []).map((p) => (p.runs || []).map((r) => r.text || '').join('')).join('\n');
export function setCellText(cell, text) {
  const tb = cell.text || blankCell().text;
  const p0 = tb.paragraphs?.[0] || paragraph('');
  const r0 = p0.runs?.[0] || {};
  tb.paragraphs = String(text ?? '').split('\n').map((line) => ({ ...p0, runs: [{ ...r0, text: line }] }));
  cell.text = tb;
}

// ── rows / columns ──
export function insertRows(el, at, n = 1, protoRow = Math.min(Math.max(at - 1, 0), el.rows.length - 1)) {
  const nc = el.cols.length;
  const src = el.rows[protoRow] || el.rows[0];
  const h = src?.h || 40;
  for (let k = 0; k < n; k++) {
    const own = ownerMap(el);
    const row = { h, cells: Array.from({ length: nc }, (_, c) => blankCell(src?.cells?.[c])) };
    // inserting inside a vertical merge: the merge grows
    if (at > 0 && at < el.rows.length) {
      for (let c = 0; c < nc; c++) {
        const [ar, ac] = own[at][c];
        if (ar < at && own[at - 1][c][0] === ar && own[at - 1][c][1] === ac) {
          row.cells[c].merged = true;
          if (ac === c) el.rows[ar].cells[ac].rowSpan = (el.rows[ar].cells[ac].rowSpan || 1) + 1;
        }
      }
    }
    el.rows.splice(at, 0, row);
    el.h = (el.h || 0) + h;
  }
  fixSpans(el);
}
export function insertCols(el, at, n = 1, protoCol = Math.min(Math.max(at - 1, 0), el.cols.length - 1)) {
  const w = el.cols[protoCol] || 100;
  for (let k = 0; k < n; k++) {
    const own = ownerMap(el);
    const nc = el.cols.length;
    el.cols.splice(at, 0, w);
    el.rows.forEach((row, r) => {
      const cell = blankCell(row.cells[Math.min(protoCol, nc - 1)]);
      // inserting inside a horizontal merge: the merge grows
      if (at > 0 && at < nc) {
        const [ar, ac] = own[r][at];
        const left = own[r][at - 1];
        if (left[0] === ar && left[1] === ac) {
          cell.merged = true;
          if (ar === r) el.rows[ar].cells[ac].colSpan = (el.rows[ar].cells[ac].colSpan || 1) + 1;
        }
      }
      row.cells.splice(at, 0, cell);
    });
    el.w = (el.w || 0) + w;
  }
  fixSpans(el);
}
export function deleteRows(el, r0, r1) {
  if (r1 - r0 + 1 >= el.rows.length) return false;
  const own = ownerMap(el);
  // anchors inside the range that span below it hand their area to the first row after it
  for (let c = 0; c < el.cols.length; c++) {
    for (let r = r0; r <= r1; r++) {
      const [ar, ac] = own[r][c];
      if (ar !== r || ac !== c) continue;
      const a = el.rows[ar].cells[ac];
      const end = ar + a.rowSpan - 1;
      if (end > r1) { const nxt = el.rows[r1 + 1].cells[c]; Object.assign(nxt, { ...clone(a), rowSpan: end - r1, merged: false }); }
    }
  }
  // anchors above the range lose the deleted rows from their span
  for (let r = 0; r < r0; r++) for (const cell of el.rows[r].cells) {
    if (cell.merged) continue;
    const end = r + cell.rowSpan - 1;
    if (end >= r0) cell.rowSpan -= Math.min(end, r1) - r0 + 1;
  }
  for (let r = r1; r >= r0; r--) { el.h = (el.h || 0) - el.rows[r].h; el.rows.splice(r, 1); }
  fixSpans(el);
  return true;
}
export function deleteCols(el, c0, c1) {
  if (c1 - c0 + 1 >= el.cols.length) return false;
  const own = ownerMap(el);
  for (let r = 0; r < el.rows.length; r++) {
    for (let c = c0; c <= c1; c++) {
      const [ar, ac] = own[r][c];
      if (ar !== r || ac !== c) continue;
      const a = el.rows[ar].cells[ac];
      const end = ac + a.colSpan - 1;
      if (end > c1) { const nxt = el.rows[r].cells[c1 + 1]; Object.assign(nxt, { ...clone(a), colSpan: end - c1, merged: false }); }
    }
  }
  for (const row of el.rows) for (let c = 0; c < c0; c++) {
    const cell = row.cells[c];
    if (cell.merged) continue;
    const end = c + cell.colSpan - 1;
    if (end >= c0) cell.colSpan -= Math.min(end, c1) - c0 + 1;
  }
  for (let c = c1; c >= c0; c--) { el.w = (el.w || 0) - el.cols[c]; el.cols.splice(c, 1); for (const row of el.rows) row.cells.splice(c, 1); }
  fixSpans(el);
  return true;
}

// ── merge / split ──
export function canMerge(el, rect) {
  const x = expandRect(el, rect);
  return anchorsIn(el, x).length > 1;
}
/** Merges a rectangular area: the top-left cell keeps everything, the other cells' text is appended. */
export function mergeCells(el, rect) {
  const x = expandRect(el, rect);
  const list = anchorsIn(el, x);
  if (list.length < 2) return null;
  const a = el.rows[x.r0].cells[x.c0];
  const extra = [];
  for (const it of list) {
    if (it.r === x.r0 && it.c === x.c0) continue;
    if (cellText(it.cell).trim()) extra.push(...clone(it.cell.text.paragraphs));
    const b = blankCell(it.cell);
    Object.assign(it.cell, { text: b.text, rowSpan: 1, colSpan: 1, merged: true });
    delete it.cell.formula; delete it.cell.raw;
  }
  if (extra.length) {
    if (!cellText(a).trim()) a.text.paragraphs = extra;
    else a.text.paragraphs.push(...extra);
  }
  a.rowSpan = x.r1 - x.r0 + 1;
  a.colSpan = x.c1 - x.c0 + 1;
  fixSpans(el);
  return x;
}
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Splits grid column c into k columns (widths by `ratios`), spans crossing it grow. */
export function subdivideCol(el, c, k, ratios = null) {
  if (k < 2) return;
  const own = ownerMap(el);
  const w = el.cols[c];
  const rs = ratios || Array(k).fill(1 / k);
  el.cols.splice(c, 1, ...rs.map((f) => w * f));
  el.rows.forEach((row, r) => {
    const [ar, ac] = own[r][c];
    const add = Array.from({ length: k - 1 }, () => ({ ...blankCell(row.cells[c]), merged: true }));
    row.cells.splice(c + 1, 0, ...add);
    if (ar === r) el.rows[ar].cells[ac].colSpan = (el.rows[ar].cells[ac].colSpan || 1) + k - 1;
  });
  fixSpans(el);
}
export function subdivideRow(el, r, k, ratios = null) {
  if (k < 2) return;
  const own = ownerMap(el);
  const hh = el.rows[r].h;
  const rs = ratios || Array(k).fill(1 / k);
  const add = [];
  for (let i = 1; i < k; i++) add.push({ h: hh * rs[i], cells: el.rows[r].cells.map((c) => ({ ...blankCell(c), merged: true })) });
  el.rows[r].h = hh * rs[0];
  for (let c = 0; c < el.cols.length; c++) {
    const [ar, ac] = own[r][c];
    if (ac === c) el.rows[ar].cells[ac].rowSpan = (el.rows[ar].cells[ac].rowSpan || 1) + k - 1;
  }
  el.rows.splice(r + 1, 0, ...add);
  fixSpans(el);
}

/** Split Cells (rows × columns) for every selected cell. */
export function splitCells(el, rect, nRows = 1, nCols = 2) {
  nRows = Math.max(1, Math.round(nRows)); nCols = Math.max(1, Math.round(nCols));
  // right-to-left, bottom-to-top so earlier grid positions stay valid
  const list = anchorsIn(el, expandRect(el, rect)).sort((a, b) => b.r - a.r || b.c - a.c);
  for (const it of list) splitOne(el, it.r, it.c, nRows, nCols);
  return true;
}
function splitOne(el, r, c, nRows, nCols) {
  let a = el.rows[r].cells[c];
  let cs = a.colSpan || 1, rs = a.rowSpan || 1;
  if (cs % nCols) { const k = nCols / gcd(cs, nCols); for (let cc = c + cs - 1; cc >= c; cc--) subdivideCol(el, cc, k); cs *= k; }
  if (rs % nRows) { const k = nRows / gcd(rs, nRows); for (let rr = r + rs - 1; rr >= r; rr--) subdivideRow(el, rr, k); rs *= k; }
  a = el.rows[r].cells[c];
  const pw = cs / nCols, ph = rs / nRows;
  for (let i = 0; i < nRows; i++) for (let j = 0; j < nCols; j++) {
    const rr = r + i * ph, cc = c + j * pw;
    const cell = el.rows[rr].cells[cc];
    if (!(i === 0 && j === 0)) { const b = blankCell(a); Object.assign(cell, { text: b.text, fill: a.fill ? clone(a.fill) : null }); }
    cell.merged = false; cell.rowSpan = ph; cell.colSpan = pw;
    for (let y = rr; y < rr + ph; y++) for (let x = cc; x < cc + pw; x++) if (y !== rr || x !== cc) { const m = el.rows[y].cells[x]; m.merged = true; m.rowSpan = 1; m.colSpan = 1; }
  }
  fixSpans(el);
}

// ── sizes ──
export function distributeCols(el, c0 = 0, c1 = el.cols.length - 1) {
  const tot = el.cols.slice(c0, c1 + 1).reduce((s, w) => s + w, 0);
  for (let c = c0; c <= c1; c++) el.cols[c] = tot / (c1 - c0 + 1);
}
export function distributeRows(el, r0 = 0, r1 = el.rows.length - 1) {
  const tot = el.rows.slice(r0, r1 + 1).reduce((s, r) => s + r.h, 0);
  for (let r = r0; r <= r1; r++) el.rows[r].h = tot / (r1 - r0 + 1);
}
export function syncSize(el) {
  el.w = el.cols.reduce((s, w) => s + w, 0);
  el.h = el.rows.reduce((s, r) => s + r.h, 0);
}
/** Column boundary b (1..n-1 between columns, n = right edge) moved by dx px; the right neighbour gives the room. */
export function moveColBoundary(el, b, dx, { min = 8 } = {}) {
  if (b <= 0 || b > el.cols.length) return;
  if (b === el.cols.length) { el.cols[b - 1] = Math.max(min, el.cols[b - 1] + dx); return; }
  const tot = el.cols[b - 1] + el.cols[b];
  const left = Math.min(Math.max(min, el.cols[b - 1] + dx), tot - min);
  el.cols[b - 1] = left; el.cols[b] = tot - left;
}
export function moveRowBoundary(el, b, dy, { min = 8 } = {}) {
  if (b <= 0 || b > el.rows.length) return;
  el.rows[b - 1].h = Math.max(min, el.rows[b - 1].h + dy);
}

// ── borders ──
const SIDE_KEYS = ['t', 'b', 'l', 'r', 'd1', 'd2'];
export const BORDER_KINDS = ['all', 'outside', 'inside', 'top', 'bottom', 'left', 'right', 'insideH', 'insideV', 'none', 'diagDown', 'diagUp'];
const pen0 = (pen) => (pen ? { color: pen.color || '#000000', width: Math.max(0, pen.width ?? 1), dash: pen.dash || 'solid' } : { color: '#000000', width: 0, dash: 'solid' });

/** Sets one side of a cell (and the touching side of its neighbours). pen null/width 0 = no border. */
export function setSide(el, r, c, side, pen, own = ownerMap(el)) {
  const cell = el.rows[r].cells[c];
  cell.borders ||= {};
  cell.borders[side] = pen0(pen);
  if (side === 'd1' || side === 'd2') return;
  const rs = cell.rowSpan || 1, cs = cell.colSpan || 1;
  const nb = new Set();
  if (side === 't' && r > 0) for (let x = c; x < c + cs; x++) nb.add(own[r - 1][x].join());
  if (side === 'b' && r + rs < el.rows.length) for (let x = c; x < c + cs; x++) nb.add(own[r + rs][x].join());
  if (side === 'l' && c > 0) for (let y = r; y < r + rs; y++) nb.add(own[y][c - 1].join());
  if (side === 'r' && c + cs < el.cols.length) for (let y = r; y < r + rs; y++) nb.add(own[y][c + cs].join());
  const opp = { t: 'b', b: 't', l: 'r', r: 'l' }[side];
  for (const k of nb) { const [nr, nc] = k.split(',').map(Number); const n = el.rows[nr].cells[nc]; n.borders ||= {}; n.borders[opp] = pen0(pen); }
}

/** Borders menu: applies `kind` to the cells of `rect` with `pen` ({ color, width px, dash }). */
export function applyBorders(el, rect, kind, pen) {
  const own = ownerMap(el);
  const x = expandRect(el, rect);
  const list = anchorsIn(el, x);
  const none = kind === 'none';
  for (const it of list) {
    const top = it.r === x.r0, bottom = it.r1 === x.r1, left = it.c === x.c0, right = it.c1 === x.c1;
    const want = [];
    if (kind === 'all' || none) want.push('t', 'b', 'l', 'r');
    if (kind === 'outside') { if (top) want.push('t'); if (bottom) want.push('b'); if (left) want.push('l'); if (right) want.push('r'); }
    if (kind === 'inside' || kind === 'insideH') { if (!top) want.push('t'); if (!bottom) want.push('b'); }
    if (kind === 'inside' || kind === 'insideV') { if (!left) want.push('l'); if (!right) want.push('r'); }
    if (kind === 'top' && top) want.push('t');
    if (kind === 'bottom' && bottom) want.push('b');
    if (kind === 'left' && left) want.push('l');
    if (kind === 'right' && right) want.push('r');
    if (kind === 'diagDown') want.push('d1');
    if (kind === 'diagUp') want.push('d2');
    if (none) want.push('d1', 'd2');
    for (const s of want) setSide(el, it.r, it.c, s, none ? null : pen, own);
  }
}
/** Explicit border of a side, or undefined (style). */
export const sideOf = (cell, s) => cell?.borders?.[s];
export const hasBorder = (b) => !!b && b.width > 0;
export { SIDE_KEYS };

// ── cell formatting helpers ──
export const MARGIN_PRESETS = { normal: { l: 9.6, r: 9.6, t: 4.8, b: 4.8 }, none: { l: 0, r: 0, t: 0, b: 0 }, narrow: { l: 4.8, r: 4.8, t: 4.8, b: 4.8 }, wide: { l: 19.2, r: 19.2, t: 19.2, b: 19.2 } };
export function marginPresetOf(inset) {
  if (!inset) return 'normal';
  for (const [k, v] of Object.entries(MARGIN_PRESETS)) if (['l', 'r', 't', 'b'].every((s) => Math.abs((inset[s] ?? 0) - v[s]) < 0.3)) return k;
  return 'custom';
}
export function forCells(el, rect, fn) { for (const it of anchorsIn(el, expandRect(el, rect))) fn(it.cell, it.r, it.c); }

// ── sort ──
const num = (s) => { const t = String(s).replace(/[,\s$€£¥₩%]/g, ''); return t !== '' && !Number.isNaN(Number(t)) ? Number(t) : null; };
/** Sorts the body rows (not header / footer rows) by column c. Rows inside a vertical merge stay put. */
export function sortRows(el, c, asc = true) {
  const st = el.style || {};
  const h0 = st.header ? Math.max(0, st.headerRows ?? 1) : 0;
  const f0 = st.totalRow ? Math.max(0, st.footerRows ?? 1) : 0;
  const lo = h0, hi = el.rows.length - f0 - 1;
  if (hi <= lo) return false;
  const body = el.rows.slice(lo, hi + 1);
  const own = ownerMap(el);
  for (let r = lo; r <= hi; r++) for (let k = 0; k < el.cols.length; k++) if (own[r][k][0] !== r || (el.rows[r].cells[k].rowSpan || 1) > 1) return false;   // vertical merges
  const key = (r) => { const t = r.cells[c]?.raw ?? cellText(r.cells[c]); return t; };
  body.sort((a, b) => {
    const ka = key(a), kb = key(b);
    const na = num(a.cells[c]?.value ?? ka), nb = num(b.cells[c]?.value ?? kb);
    let d;
    if (na !== null && nb !== null) d = na - nb;
    else if (na !== null) d = -1; else if (nb !== null) d = 1;
    else d = String(ka).localeCompare(String(kb));
    return asc ? d : -d;
  });
  el.rows.splice(lo, body.length, ...body);
  return true;
}

// ── clipboard ──
export function parseTSV(text) {
  const s = String(text || '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const rows = [];
  let row = [], cur = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"' && cur === '') q = true;
    else if (ch === '\t') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  row.push(cur); rows.push(row);
  return rows.map((r) => r.map((text) => ({ text })));
}
export const looksTabular = (text) => /\t/.test(text || '') && String(text).trim().split(/\r?\n/).length >= 1;

const decode = (s) => s.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&').replace(/[ \t\r\n]+/g, (m) => (m.includes('\n') && !/^ +$/.test(m) ? ' ' : ' ')).trim();
const cssColor = (s) => { if (!s) return null; s = s.trim(); if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase(); if (/^#[0-9a-f]{3}$/i.test(s)) return `#${[...s.slice(1)].map((x) => x + x).join('')}`.toLowerCase(); const m = /rgba?\((\d+)\D+(\d+)\D+(\d+)/i.exec(s); if (m) return `#${[m[1], m[2], m[3]].map((x) => (+x).toString(16).padStart(2, '0')).join('')}`; const named = { white: '#ffffff', black: '#000000', red: '#ff0000', yellow: '#ffff00', blue: '#0000ff', green: '#008000', gray: '#808080', grey: '#808080' }; return named[s.toLowerCase()] || null; };
/** The first <table> of an HTML fragment (spreadsheets, word processors, web pages) → rows of { text, b, i, color, fill, colSpan, rowSpan, align }. */
export function parseHtmlTable(html) {
  const m = /<table[\s\S]*?<\/table>/i.exec(String(html || ''));
  if (!m) return null;
  const body = m[0];
  // spreadsheet apps put the cell look in <style> classes: .xl65 { background:#FFFF00; font-weight:700 }
  const classes = {};
  for (const sm of String(html).matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) classes[sm[1]] = sm[2];
  const rows = [];
  for (const tr of body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const row = [];
    for (const td of tr[1].matchAll(/<t([dh])([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
      const attrs = td[2];
      const style = `${(/class="?([\w-]+)/i.exec(attrs) ? classes[/class="?([\w-]+)/i.exec(attrs)[1]] || '' : '')};${/style="([^"]*)"/i.exec(attrs)?.[1] || ''}`;
      const inner = td[3];
      const prop = (name) => { const r = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(style); return r ? r[1].trim() : null; };
      const cell = { text: decode(inner) };
      const bold = td[1].toLowerCase() === 'h' || /<(b|strong)\b/i.test(inner) || /^(bold|[6-9]00)$/i.test(prop('font-weight') || '');
      if (bold) cell.b = true;
      if (/<(i|em)\b/i.test(inner) || /italic/i.test(prop('font-style') || '')) cell.i = true;
      const fc = cssColor(prop('color') || /<font[^>]*color="?([^"\s>]+)/i.exec(inner)?.[1]);
      if (fc && fc !== '#000000' && fc !== '#000') cell.color = fc;
      const bg = cssColor(prop('background') || prop('background-color') || /bgcolor="?([^"\s>]+)/i.exec(attrs)?.[1]);
      if (bg && bg !== '#ffffff') cell.fill = bg;
      const al = (prop('text-align') || /align="?(\w+)/i.exec(attrs)?.[1] || '').toLowerCase();
      if (['left', 'center', 'right', 'justify'].includes(al)) cell.align = al;
      const cs = +(/colspan="?(\d+)/i.exec(attrs)?.[1] || 1), rs = +(/rowspan="?(\d+)/i.exec(attrs)?.[1] || 1);
      if (cs > 1) cell.colSpan = cs;
      if (rs > 1) cell.rowSpan = rs;
      row.push(cell);
    }
    rows.push(row);
  }
  // spread spans onto a rectangular grid
  const grid = [];
  rows.forEach((row, r) => {
    grid[r] ||= [];
    let c = 0;
    for (const cell of row) {
      while (grid[r][c]) c++;
      grid[r][c] = cell;
      for (let y = 0; y < (cell.rowSpan || 1); y++) for (let x = 0; x < (cell.colSpan || 1); x++) if (y || x) { grid[r + y] ||= []; grid[r + y][c + x] = { text: '', merged: true }; }
      c += cell.colSpan || 1;
    }
  });
  const nc = Math.max(0, ...grid.map((r) => r.length));
  return grid.map((r) => Array.from({ length: nc }, (_, c) => r[c] || { text: '' }));
}

/** Writes a matrix of { text, b, i, color, fill, align, colSpan, rowSpan } into the table from (r, c); grows the table when needed. */
export function fillCells(el, r, c, matrix, { grow = true } = {}) {
  const nr = matrix.length, nc = Math.max(0, ...matrix.map((x) => x.length));
  if (grow) {
    if (r + nr > el.rows.length) insertRows(el, el.rows.length, r + nr - el.rows.length, el.rows.length - 1);
    if (c + nc > el.cols.length) insertCols(el, el.cols.length, c + nc - el.cols.length, el.cols.length - 1);
  }
  for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) {
    const rr = r + i, cc = c + j;
    const v = matrix[i][j];
    if (!v || rr >= el.rows.length || cc >= el.cols.length) continue;
    const cell = el.rows[rr].cells[cc];
    if (v.merged) continue;
    setCellText(cell, v.text ?? '');
    delete cell.formula; delete cell.raw;
    if (/^=/.test(v.text || '')) cell.raw = v.text;
    for (const p of cell.text.paragraphs) {
      if (v.align) p.align = v.align;
      for (const run of p.runs) { if (v.b) run.b = true; if (v.i) run.i = true; if (v.color) run.color = v.color; }
    }
    if (v.fill) cell.fill = { type: 'solid', color: v.fill };
    if (v.colSpan > 1 || v.rowSpan > 1) { cell.colSpan = v.colSpan || 1; cell.rowSpan = v.rowSpan || 1; }
  }
  fixSpans(el);
  return { r0: r, c0: c, r1: Math.min(el.rows.length, r + nr) - 1, c1: Math.min(el.cols.length, c + nc) - 1 };
}

export function toTSV(el, rect = fullRect(el)) {
  const own = ownerMap(el);
  const q = (s) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const out = [];
  for (let r = rect.r0; r <= rect.r1; r++) {
    const line = [];
    for (let c = rect.c0; c <= rect.c1; c++) { const [ar, ac] = own[r][c]; line.push(ar === r && ac === c ? q(cellText(el.rows[r].cells[c])) : ''); }
    out.push(line.join('\t'));
  }
  return out.join('\n');
}
export function toHtml(el, rect = fullRect(el)) {
  const own = ownerMap(el);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
  let h = '<table border="1" style="border-collapse:collapse">';
  for (let r = rect.r0; r <= rect.r1; r++) {
    h += '<tr>';
    for (let c = rect.c0; c <= rect.c1; c++) {
      const [ar, ac] = own[r][c];
      if (ar !== r || ac !== c) continue;
      const cell = el.rows[r].cells[c];
      const rs = Math.min(cell.rowSpan || 1, rect.r1 - r + 1), cs = Math.min(cell.colSpan || 1, rect.c1 - c + 1);
      const fill = cell.fill?.type === 'solid' ? ` style="background:${cell.fill.color.slice(0, 7)}"` : '';
      h += `<td${rs > 1 ? ` rowspan="${rs}"` : ''}${cs > 1 ? ` colspan="${cs}"` : ''}${fill}>${esc(cellText(cell))}</td>`;
    }
    h += '</tr>';
  }
  return `${h}</table>`;
}

/** A new table element's fields from a matrix (paste as a new table). */
export function tableFromMatrix(matrix, { w = 600, rowH = 40 } = {}) {
  const nr = Math.max(1, matrix.length), nc = Math.max(1, ...matrix.map((r) => r.length));
  const el = { cols: Array(nc).fill(w / nc), rows: Array.from({ length: nr }, () => ({ h: rowH, cells: Array.from({ length: nc }, () => blankCell()) })), style: { ...STYLE_DEFAULTS, styleId: DEFAULT_STYLE_ID } };
  fillCells(el, 0, 0, matrix, { grow: false });
  syncSize(el);
  return el;
}
