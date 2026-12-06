// Spreadsheet workbench: a sheet object holds cells (text, numbers with units, formulas starting with "="),
// evaluated in dependency order when the document is recomputed. Cells refer to cells (A1, $A$1), ranges in
// functions (sum(A1:B4)), aliases (width), other objects' properties (Box.Length) and other sheets (Sheet001.B3);
// other objects' expressions read cells back (Sheet.A1, Sheet.width). Circular references become an error on each
// cell involved (the build itself never fails). Pure helpers for the grid view (src/ui/sheet-view.js) are here too.
import { defineType, P, typeOf, coerce } from '../core/types.js';
import { parseExpression, evaluate, references, colIndex, colName, ExpressionError, renameReferences } from '../core/expr.js';
import { parseQuantity, unitOf, formatNumber } from '../core/units.js';
import { defineCommand, defineWorkbench } from './registry.js';

export const SHEET_TYPE = 'spreadsheet.sheet';
const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });

// ───────────────────────── cell addresses

const CELL_RE = /^\$?([A-Z]{1,3})\$?(\d{1,5})$/;
const MAX_COL = 18277; // ZZZ

/** 'A1' / '$A$1' / 'a1' → 'A1'; null when the text is not a cell address. */
export function asCell(text) {
  const m = CELL_RE.exec(String(text ?? '').trim().toUpperCase());
  if (!m || Number(m[2]) < 1) return null;
  return `${m[1]}${Number(m[2])}`;
}

/** 'B3' → { col: 1, row: 3 } (col 0-based, row 1-based). */
export function splitCell(cell) {
  const m = CELL_RE.exec(String(cell ?? '').toUpperCase());
  return m ? { col: colIndex(m[1]), row: Number(m[2]) } : null;
}

export const cellName = (col, row) => `${colName(col)}${row}`;

/** Every cell of a rectangle given by two corners, row by row. */
export function cellsInRange(a, b) {
  const p = splitCell(a); const q = splitCell(b ?? a);
  if (!p || !q) return [];
  const out = [];
  for (let r = Math.min(p.row, q.row); r <= Math.max(p.row, q.row); r++) for (let c = Math.min(p.col, q.col); c <= Math.max(p.col, q.col); c++) out.push(cellName(c, r));
  return out;
}

const isAliasName = (text) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(text) && !asCell(text) && !/^(pi|e|PI|E|inf|true|false)$/.test(text);

function aliasMap(cells) {
  const out = new Map();
  for (const [cell, c] of Object.entries(cells ?? {})) if (c?.alias) out.set(c.alias, cell);
  return out;
}

// ───────────────────────── literals and formulas

/** "$A$1" → "A1" outside string literals (the expression grammar has no "$"). */
export function stripDollars(text) {
  return String(text).replace(/("[^"]*")|\$/g, (m, s) => s ?? '');
}

const treeCache = new Map();
function formulaTree(content) {
  let t = treeCache.get(content);
  if (!t) {
    try { t = { tree: parseExpression(stripDollars(String(content).trim().slice(1))) }; } catch (error) { t = { error }; }
    if (treeCache.size > 5000) treeCache.clear();
    treeCache.set(content, t);
  }
  if (t.error) throw t.error;
  return t.tree;
}

/** "10 mm", "2.5in", "1 ft 3 in": numbers each followed by a unit. */
const QUANTITY_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?\s*[A-Za-zµ°′″"']+(?:\s*(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?\s*[A-Za-zµ°′″"']+)*$/;

/** The value of a cell that is not a formula: a number (units read into mm / deg), else the text. */
export function literalValue(content, style = null) {
  const s = String(content ?? '');
  if (s.startsWith("'")) return s.slice(1);
  const t = s.trim();
  if (t === '') return '';
  const n = Number(t);
  if (Number.isFinite(n) && /^[-+]?(\d|\.\d)/.test(t)) {
    // A bare number in a cell shown in a unit is read in that unit.
    const u = style?.unit ? unitOf(style.unit) : null;
    return u ? n * u.k : n;
  }
  if (QUANTITY_RE.test(t)) {
    const q = parseQuantity(t, 'any');
    if (Number.isFinite(q)) return q;
  }
  return s;
}

const isFormula = (content) => typeof content === 'string' && content.trim().startsWith('=');

// ───────────────────────── evaluation

class CellError extends ExpressionError {
  constructor(message, circular = false) { super(message); this.circular = circular; }
}
const CIRCULAR = 'circular reference';

function newSession(doc) { return { doc, sheets: new Map(), exprVisiting: new Set() }; }

function sheetState(session, obj) {
  let s = session.sheets.get(obj.name);
  if (!s) {
    s = { obj, values: {}, errors: {}, circular: new Set(), visiting: new Set(), done: new Set(), aliases: aliasMap(obj.props.Cells) };
    session.sheets.set(obj.name, s);
  }
  return s;
}

/** The value of a cell (undefined when empty); throws CellError when it is in error. */
function cellValue(session, s, cell) {
  if (!s.done.has(cell)) {
    if (s.visiting.has(cell)) throw new CellError(CIRCULAR, true);
    const c = s.obj.props.Cells?.[cell];
    const content = c?.content;
    if (content == null || content === '') { s.done.add(cell); return undefined; }
    s.visiting.add(cell);
    try {
      s.values[cell] = isFormula(content) ? formulaValue(session, s, content) : literalValue(content, c.style);
    } catch (error) {
      delete s.values[cell];
      if (error?.circular) { s.errors[cell] = CIRCULAR; s.circular.add(cell); } else s.errors[cell] = error?.message ?? String(error);
    } finally { s.visiting.delete(cell); s.done.add(cell); }
  }
  if (Object.hasOwn(s.errors, cell)) {
    throw new CellError(s.circular.has(cell) ? CIRCULAR : `error in ${s.obj.name}.${cell}`, s.circular.has(cell));
  }
  return s.values[cell];
}

const orZero = (v) => (v === undefined || v === '' ? 0 : v);

function formulaValue(session, s, content) {
  const tree = expandRanges(formulaTree(content), session, s);
  const v = evaluate(tree, (parts, o) => localRef(session, s, parts, o));
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'number' && !Number.isFinite(v)) throw new ExpressionError(Number.isNaN(v) ? 'not a number' : 'infinite');
  if (v && typeof v === 'object') { if (typeof v.value === 'number') return v.value; throw new ExpressionError('not a value'); }
  return v;
}

/** A reference inside a sheet: its own cells and aliases first, then anything in the document. */
function localRef(session, s, parts, o = {}) {
  if (!o.label && parts.length === 1 && typeof parts[0] === 'string') {
    const cell = CELL_RE.test(parts[0]) ? asCell(parts[0]) : s.aliases.get(parts[0]);
    if (cell) return orZero(cellValue(session, s, cell));
  }
  return globalRef(session, parts, o);
}

/** Further parts of a value (a cell's value has none). */
function indexValue(v, more, parts) {
  if (more.length) throw new ExpressionError(`${parts.join('.')}: a cell has no parts`);
  return v;
}

/** A reference path from the document level (an object first). Sheets and expression-bound properties are
 *  evaluated here, so loops through them are found; everything else is read by the document. */
function globalRef(session, parts, o = {}) {
  const { doc } = session;
  const [first, ...rest] = parts;
  const obj = o.label ? doc.getByLabel(first) : doc.get(first);
  if (obj?.type === SHEET_TYPE && typeof rest[0] === 'string') {
    const st = sheetState(session, obj);
    const cell = CELL_RE.test(rest[0]) ? asCell(rest[0]) : st.aliases.get(rest[0]);
    if (cell) return indexValue(orZero(cellValue(session, st, cell)), rest.slice(1), parts);
  }
  if (obj && rest.length && rest.every((p) => typeof p === 'string')) {
    const key = rest.join('.');
    const text = obj.expr?.[key];
    if (text) {
      const id = `${obj.name}.${key}`;
      if (session.exprVisiting.has(id)) throw new CellError(CIRCULAR, true);
      session.exprVisiting.add(id);
      try {
        const v = evaluate(text, (p, oo) => globalRef(session, p, oo));
        const d = typeOf(obj.type)?.propMap.get(key);
        return d && typeof v !== 'object' ? coerce(d, v) : v;
      } catch (error) {
        if (error?.circular) throw error;
        // Otherwise the stored value is read below.
      } finally { session.exprVisiting.delete(id); }
    }
  }
  return doc.resolvePath(parts, o);
}

/** Replaces the cell ranges of a formula's tree by lists of their (numeric) values. */
function expandRanges(node, session, s) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((n) => expandRanges(n, session, s));
  if (node.k === 'range') {
    const parts = node.from.parts;
    let st = s; let from;
    if (parts.length === 1) from = parts[0];
    else if (parts.length === 2) {
      const obj = node.from.label ? session.doc.getByLabel(parts[0]) : session.doc.get(parts[0]);
      if (obj?.type !== SHEET_TYPE) throw new ExpressionError(`${parts[0]} is not a spreadsheet`);
      st = sheetState(session, obj); from = parts[1];
    } else throw new ExpressionError('a range needs cells like A1:B3');
    const a = typeof from === 'string' && CELL_RE.test(from) ? asCell(from) : st.aliases.get(from);
    const b = CELL_RE.test(node.to) ? asCell(node.to) : st.aliases.get(node.to);
    if (!a || !b) throw new ExpressionError('a range needs cells like A1:B3');
    const items = [];
    for (const cell of cellsInRange(a, b)) {
      const v = cellValue(session, st, cell);
      if (typeof v === 'number') items.push({ k: 'num', v });
      else if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) items.push({ k: 'num', v: Number(v) });
    }
    return { k: 'list', items };
  }
  const out = {};
  for (const [k, v] of Object.entries(node)) out[k] = v && typeof v === 'object' ? expandRanges(v, session, s) : v;
  return out;
}

/** Evaluates every cell of a sheet: { values: { A1: number | string }, errors: { A1: message } }. */
export function evaluateSheet(doc, obj, session = newSession(doc)) {
  const s = sheetState(session, obj);
  for (const cell of Object.keys(obj.props.Cells ?? {})) { try { cellValue(session, s, cell); } catch { /* kept in errors */ } }
  const values = {}; const errors = {};
  for (const cell of Object.keys(obj.props.Cells ?? {})) {
    if (Object.hasOwn(s.errors, cell)) errors[cell] = s.errors[cell];
    else if (s.values[cell] !== undefined) values[cell] = s.values[cell];
  }
  return { values, errors };
}

// ───────────────────────── dependencies

const refCache = new Map();
/** Object names (or labels) a sheet's formulas read, without its own cells and aliases. */
function rawRefs(obj, doc) {
  const aliases = aliasMap(obj.props.Cells);
  const out = new Set();
  for (const c of Object.values(obj.props.Cells ?? {})) {
    if (!isFormula(c?.content)) continue;
    let refs = refCache.get(c.content);
    if (!refs) {
      try { refs = references(formulaTree(c.content)); } catch { refs = []; }
      if (refCache.size > 5000) refCache.clear();
      refCache.set(c.content, refs);
    }
    for (const r of refs) {
      if (r.name && (CELL_RE.test(r.name) || aliases.has(r.name))) continue;
      const target = r.name ? doc.get(r.name) : doc.getByLabel(r.label);
      if (target && target.name !== obj.name) out.add(target.name);
    }
  }
  return [...out];
}

/** True when `target` can be reached from `from` through links and expressions. */
function reaches(doc, from, target, seen = new Set()) {
  if (from === target) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  const o = doc.get(from);
  if (!o) return false;
  const next = o.type === SHEET_TYPE ? rawRefs(o, doc) : doc.dependencies(o);
  return next.some((n) => reaches(doc, n, target, seen));
}

/** Objects a sheet must be built after: those its cells read, except the ones that read this sheet back (a
 *  property bound to a cell while another cell reads that object: the cells evaluate such properties themselves). */
function sheetDeps(obj, doc) {
  return rawRefs(obj, doc).filter((n) => !reaches(doc, n, obj.name));
}

// ───────────────────────── the type

const pending = new Map();

defineType(SHEET_TYPE, {
  wb: 'spreadsheet', icon: 'sheetSpreadsheet', ko: '스프레드시트', en: 'Spreadsheet', base: 'Sheet', kind: 'sheet', placement: false,
  tipKo: '셀에 값과 수식을 넣고 다른 객체의 속성과 서로 연결하는 표', tipEn: 'A table of values and formulas that other objects\' properties can read and that can read them',
  props: [
    P('Cells', 'data', {}, L('셀', 'Cells', 'Spreadsheet', { hidden: true })),
    P('ColumnWidths', 'data', {}, L('열 너비', 'Column widths', 'Spreadsheet', { hidden: true })),
    P('RowHeights', 'data', {}, L('행 높이', 'Row heights', 'Spreadsheet', { hidden: true })),
  ],
  extraDeps: (obj, doc) => sheetDeps(obj, doc),
  // Another object was renamed: formulas that name it follow (=Box.Length → =Block.Length).
  onRename: (obj, from, to) => {
    for (const c of Object.values(obj.props.Cells ?? {})) {
      if (isFormula(c?.content)) c.content = `=${renameReferences(c.content.replace(/^=/, ''), from, to)}`;
    }
  },
  // The values themselves are the cache key: a cell reading another object's property sees it change even when
  // that object is not among the sheet's dependencies.
  cacheKey: (obj, doc) => {
    const r = evaluateSheet(doc, obj);
    pending.set(obj.name, r);
    return JSON.stringify(r);
  },
  build: (obj, ctx) => {
    const r = pending.get(obj.name) ?? evaluateSheet(ctx.doc, obj);
    pending.delete(obj.name);
    return { values: r.values, errors: r.errors };
  },
  resolve: (obj, parts, doc) => {
    if (!parts.length || typeof parts[0] !== 'string') return undefined;
    const cell = CELL_RE.test(parts[0]) ? asCell(parts[0]) : aliasMap(obj.props.Cells).get(parts[0]);
    if (!cell) return undefined;
    let r = doc.results.get(obj.name);
    if (!r?.values || doc.state.get(obj.name) !== 'ok') r = evaluateSheet(doc, obj);
    if (r.errors?.[cell]) throw new ExpressionError(`${obj.name}.${cell}: ${r.errors[cell]}`);
    const v = r.values?.[cell];
    if (v === undefined) return undefined;
    return indexValue(v, parts.slice(1), [obj.name, ...parts]);
  },
});

/** The value of a cell (or alias) of a built sheet. */
export function sheetValue(doc, name, cellOrAlias) {
  const obj = doc.get(name);
  if (!obj) return undefined;
  const cell = asCell(cellOrAlias) ?? aliasMap(obj.props.Cells).get(cellOrAlias);
  const r = doc.results.get(name)?.values ? doc.results.get(name) : evaluateSheet(doc, obj);
  return r.values?.[cell];
}

// ───────────────────────── editing helpers (each one document change; wrap several in a transaction)

const cloneCells = (obj) => JSON.parse(JSON.stringify(obj.props.Cells ?? {}));
const sheetObj = (doc, sheet) => {
  const obj = typeof sheet === 'string' ? doc.get(sheet) : sheet;
  if (!obj || obj.type !== SHEET_TYPE) throw Object.assign(new Error(`no spreadsheet ${sheet}`), { code: 'sheet.none' });
  return obj;
};
const cellOrThrow = (cell) => {
  const c = asCell(cell);
  if (!c) throw Object.assign(new Error(`not a cell: ${cell}`), { code: 'sheet.badCell' });
  return c;
};
const isEmptyCell = (c) => !c || ((c.content ?? '') === '' && !c.alias && !(c.style && Object.keys(c.style).length));

/** Sets the content of a cell ('' clears it; its alias and style stay). */
export function setCell(doc, sheet, cell, content) {
  setCells(doc, sheet, { [cellOrThrow(cell)]: content });
}

/** Sets several cells at once: { A1: content, B2: content }. */
export function setCells(doc, sheet, map) {
  const obj = sheetObj(doc, sheet);
  const cells = cloneCells(obj);
  for (const [cell, content] of Object.entries(map)) {
    const c = cellOrThrow(cell);
    const next = { ...(cells[c] ?? {}), content: content == null ? '' : String(content) };
    if (isEmptyCell(next)) delete cells[c]; else cells[c] = next;
  }
  doc.setProp(obj.name, 'Cells', cells);
}

/** Gives a cell an alias (a name formulas and other objects use: Sheet.width); '' removes it. */
export function setAlias(doc, sheet, cell, alias) {
  const obj = sheetObj(doc, sheet);
  const c = cellOrThrow(cell);
  const name = String(alias ?? '').trim();
  const cells = cloneCells(obj);
  if (name) {
    if (!isAliasName(name)) throw Object.assign(new Error(`not a valid alias: ${name}`), { code: 'sheet.badAlias' });
    const owner = aliasMap(cells).get(name);
    if (owner && owner !== c) throw Object.assign(new Error(`alias ${name} is used by ${owner}`), { code: 'sheet.aliasTaken' });
  }
  const next = { content: '', ...(cells[c] ?? {}) };
  if (name) next.alias = name; else delete next.alias;
  if (isEmptyCell(next)) delete cells[c]; else cells[c] = next;
  doc.setProp(obj.name, 'Cells', cells);
}

/** Changes the style of cells: patch { bold, italic, underline, align, color, background, unit } (null removes a key). */
export function setStyle(doc, sheet, cellList, patch) {
  const obj = sheetObj(doc, sheet);
  const cells = cloneCells(obj);
  for (const cell of [].concat(cellList)) {
    const c = cellOrThrow(cell);
    const next = { content: '', ...(cells[c] ?? {}) };
    const style = { ...(next.style ?? {}) };
    for (const [k, v] of Object.entries(patch ?? {})) { if (v == null || v === false || v === '') delete style[k]; else style[k] = v; }
    if (Object.keys(style).length) next.style = style; else delete next.style;
    if (isEmptyCell(next)) delete cells[c]; else cells[c] = next;
  }
  doc.setProp(obj.name, 'Cells', cells);
}

export function setColumnWidth(doc, sheet, col, width) {
  const obj = sheetObj(doc, sheet);
  const w = { ...(obj.props.ColumnWidths ?? {}) };
  const key = typeof col === 'number' ? colName(col) : String(col).toUpperCase();
  if (width == null) delete w[key]; else w[key] = Math.max(16, Math.round(width));
  doc.setProp(obj.name, 'ColumnWidths', w);
}

export function setRowHeight(doc, sheet, row, height) {
  const obj = sheetObj(doc, sheet);
  const h = { ...(obj.props.RowHeights ?? {}) };
  if (height == null) delete h[row]; else h[row] = Math.max(12, Math.round(height));
  doc.setProp(obj.name, 'RowHeights', h);
}

// ───────────────────────── inserting and removing rows / columns

const REF = '(\\$?)([A-Z]{1,3})(\\$?)(\\d{1,5})';
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Rewrites the cell references of a formula text outside string literals. `local`: bare references (A1) are of
 *  this sheet; `qualified`: names (this sheet's name / label) whose `Name.A1` references belong to it. */
function rewriteRefs(text, { local, qualified }, map) {
  const one = (d1, c, d2, r) => {
    const out = map({ col: colIndex(c), row: Number(r) });
    return out ? `${d1}${colName(out.col)}${d2}${out.row}` : null;
  };
  const pair = (m) => {
    // m: [d1, c, d2, r] (+ optional second)
    const a = { col: colIndex(m[1]), row: Number(m[3]) };
    if (!m[5]) { const o = one(m[0], m[1], m[2], m[3]); return o ?? '#REF'; }
    const b = { col: colIndex(m[5]), row: Number(m[7]) };
    const ra = map.range ? map.range(a, b) : null;
    if (ra === false) return '#REF';
    if (ra) return `${m[0]}${colName(ra[0].col)}${m[2]}${ra[0].row}:${m[4]}${colName(ra[1].col)}${m[6]}${ra[1].row}`;
    const oa = one(m[0], m[1], m[2], m[3]); const ob = one(m[4], m[5], m[6], m[7]);
    return oa && ob ? `${oa}:${ob}` : '#REF';
  };
  const parts = String(text).split(/("[^"]*"|<<[^>]*>>)/);
  for (let i = 0; i < parts.length; i += 2) {
    let s = parts[i];
    for (const q of qualified) {
      const re = new RegExp(`(?<![A-Za-z0-9_.])(${escapeRe(q)})\\.${REF}(?::${REF})?(?![A-Za-z0-9_(.])`, 'g');
      s = s.replace(re, (all, name, ...g) => `${name}.${pair(g.slice(0, 8))}`);
    }
    if (local) {
      const re = new RegExp(`(?<![A-Za-z0-9_.$])${REF}(?::${REF})?(?![A-Za-z0-9_(.])`, 'g');
      s = s.replace(re, (all, ...g) => pair(g.slice(0, 8)));
    }
    parts[i] = s;
  }
  return parts.join('');
}

/** Moves cells and rewrites references everywhere in the document (this sheet's formulas, other sheets' formulas
 *  and other objects' expressions that name this sheet). */
function remapSheet(doc, sheet, map) {
  const obj = sheetObj(doc, sheet);
  doc.transact('sheet.remap', () => {
    const cells = {};
    for (const [cell, c] of Object.entries(obj.props.Cells ?? {})) {
      const p = splitCell(cell);
      const to = p && map(p);
      if (!to) continue;
      cells[cellName(to.col, to.row)] = { ...c, content: isFormula(c.content) ? rewriteRefs(c.content, { local: true, qualified: [obj.name] }, map) : c.content };
    }
    const qualified = [obj.name];
    for (const o of doc.list()) {
      if (o.name === obj.name) continue;
      if (o.type === SHEET_TYPE) {
        let changed = false;
        const oc = JSON.parse(JSON.stringify(o.props.Cells ?? {}));
        for (const c of Object.values(oc)) {
          if (!isFormula(c.content)) continue;
          const t = rewriteRefs(c.content, { local: false, qualified }, map);
          if (t !== c.content) { c.content = t; changed = true; }
        }
        if (changed) doc.setProp(o.name, 'Cells', oc);
      }
      for (const [k, e] of Object.entries(o.expr ?? {})) {
        const t = rewriteRefs(e, { local: false, qualified }, map);
        if (t !== e) doc.setExpression(o.name, k, t);
      }
    }
    doc.setProp(obj.name, 'Cells', cells);
  });
}

const rowMapper = (at, count, insert) => {
  const map = ({ col, row }) => {
    if (insert) return { col, row: row >= at ? row + count : row };
    if (row >= at && row < at + count) return null;
    return { col, row: row >= at + count ? row - count : row };
  };
  map.range = (a, b) => {
    if (insert) return null;
    const lo = Math.min(a.row, b.row); const hi = Math.max(a.row, b.row);
    const keep = (r) => (r < at ? r : r >= at + count ? r - count : null);
    let nlo = keep(lo); let nhi = keep(hi);
    if (nlo == null) nlo = at;
    if (nhi == null) nhi = at - 1;
    if (nhi < nlo) return false;
    return [{ col: a.col, row: nlo }, { col: b.col, row: nhi }];
  };
  return map;
};

const colMapper = (at, count, insert) => {
  const map = ({ col, row }) => {
    if (insert) return { col: col >= at ? Math.min(MAX_COL, col + count) : col, row };
    if (col >= at && col < at + count) return null;
    return { col: col >= at + count ? col - count : col, row };
  };
  map.range = (a, b) => {
    if (insert) return null;
    const lo = Math.min(a.col, b.col); const hi = Math.max(a.col, b.col);
    const keep = (c) => (c < at ? c : c >= at + count ? c - count : null);
    let nlo = keep(lo); let nhi = keep(hi);
    if (nlo == null) nlo = at;
    if (nhi == null) nhi = at - 1;
    if (nhi < nlo) return false;
    return [{ col: nlo, row: a.row }, { col: nhi, row: b.row }];
  };
  return map;
};

const colArg = (c) => (typeof c === 'number' ? c : colIndex(String(c).toUpperCase()));

/** Inserts `count` empty rows before row `row` (1-based). */
export function insertRows(doc, sheet, row, count = 1) {
  remapSheet(doc, sheet, rowMapper(row, count, true));
  shiftSizes(doc, sheet, 'RowHeights', (r) => (r >= row ? r + count : r));
}
/** Removes `count` rows from row `row` (1-based); references to them become errors. */
export function removeRows(doc, sheet, row, count = 1) {
  remapSheet(doc, sheet, rowMapper(row, count, false));
  shiftSizes(doc, sheet, 'RowHeights', (r) => (r >= row && r < row + count ? null : r >= row + count ? r - count : r));
}
/** Inserts `count` empty columns before column `col` ('C' or a 0-based index). */
export function insertColumns(doc, sheet, col, count = 1) {
  const at = colArg(col);
  remapSheet(doc, sheet, colMapper(at, count, true));
  shiftSizes(doc, sheet, 'ColumnWidths', (c) => (c >= at ? c + count : c), true);
}
/** Removes `count` columns from column `col` ('C' or a 0-based index). */
export function removeColumns(doc, sheet, col, count = 1) {
  const at = colArg(col);
  remapSheet(doc, sheet, colMapper(at, count, false));
  shiftSizes(doc, sheet, 'ColumnWidths', (c) => (c >= at && c < at + count ? null : c >= at + count ? c - count : c), true);
}

function shiftSizes(doc, sheet, key, fn, columns = false) {
  const obj = sheetObj(doc, sheet);
  const out = {};
  for (const [k, v] of Object.entries(obj.props[key] ?? {})) {
    const i = columns ? colIndex(k) : Number(k);
    const j = fn(i);
    if (j != null) out[columns ? colName(j) : j] = v;
  }
  if (JSON.stringify(out) !== JSON.stringify(obj.props[key] ?? {})) doc.setProp(obj.name, key, out);
}

// ───────────────────────── CSV / TSV

/** Rows of fields from delimited text (quotes per RFC 4180). The delimiter is guessed when not given. */
export function parseDelimited(text, delimiter = null) {
  const s = String(text ?? '').replace(/^﻿/, '');
  const first = s.split(/\r?\n/, 1)[0] ?? '';
  const d = delimiter ?? (first.includes('\t') ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ','));
  const rows = []; let row = []; let field = ''; let quoted = false; let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i += 2; continue; } quoted = false; i++; continue; }
      field += c; i++; continue;
    }
    if (c === '"' && field === '') { quoted = true; i++; continue; }
    if (c === d) { row.push(field); field = ''; i++; continue; }
    if (c === '\r' && s[i + 1] === '\n') i++;
    if (c === '\n' || c === '\r') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** Delimited text from rows of fields. */
export function toDelimited(rows, delimiter = ',') {
  const q = (v) => {
    const t = v == null ? '' : String(v);
    return /[",\r\n;\t]/.test(t) || t.includes(delimiter) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return rows.map((r) => r.map(q).join(delimiter)).join('\r\n');
}

/** The used rectangle of a cells table: { cols, rows } (counts from A1), 0 when empty. */
export function usedSize(cells) {
  let cols = 0; let rows = 0;
  for (const [k, c] of Object.entries(cells ?? {})) {
    if ((c?.content ?? '') === '') continue;
    const p = splitCell(k);
    if (p) { cols = Math.max(cols, p.col + 1); rows = Math.max(rows, p.row); }
  }
  return { cols, rows };
}

/** CSV text of a sheet's cells: the computed values when `values` is given, else the cell contents. */
export function cellsToCsv(cells, { values = null, delimiter = ',', origin = 'A1', size = null } = {}) {
  const o = splitCell(origin) ?? { col: 0, row: 1 };
  const { cols, rows } = size ?? usedSize(cells);
  const out = [];
  for (let r = o.row; r <= rows; r++) {
    const line = [];
    for (let c = o.col; c < cols; c++) {
      const cell = cellName(c, r);
      if (values) { const v = values[cell]; line.push(v === undefined ? (cells?.[cell] && !isFormula(cells[cell].content) ? cells[cell].content : '') : typeof v === 'number' ? formatNumber(v, 12) : v); }
      else line.push(cells?.[cell]?.content ?? '');
    }
    out.push(line);
  }
  return toDelimited(out, delimiter);
}

/** Cells from CSV text, placed from `origin` (A1). */
export function csvToCells(text, { delimiter = null, origin = 'A1' } = {}) {
  const o = splitCell(origin) ?? { col: 0, row: 1 };
  const cells = {};
  parseDelimited(text, delimiter).forEach((row, r) => row.forEach((v, c) => { if (v !== '') cells[cellName(o.col + c, o.row + r)] = { content: v }; }));
  return cells;
}

/** The text a cell shows: numbers rounded (in the cell's unit when it has one), text as it is. */
export function cellDisplay(value, style = null, { decimals = 6 } = {}) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'number') {
    const u = style?.unit ? unitOf(style.unit) : null;
    if (u) return `${formatNumber(value / u.k, decimals)} ${style.unit}`;
    return formatNumber(value, decimals);
  }
  return String(value);
}

// ───────────────────────── the focused grid (the commands act on its current cells)

/** Set by the grid view: { name (sheet), cell (current), cells (selected) }. */
export const sheetFocus = { name: null, cell: null, cells: [] };
export function setSheetFocus(name, cell, cells) { sheetFocus.name = name; sheetFocus.cell = cell; sheetFocus.cells = cells?.length ? cells : (cell ? [cell] : []); }

// ───────────────────────── commands

const T = (app, ko, en) => (app.lang?.() === 'ko' ? ko : en);
const sheetsOf = (app) => (app.hasDoc() ? app.doc().ofType(SHEET_TYPE).map((o) => o.name) : []);
/** The sheet a command acts on: the selected one, else the focused grid's, else the only one. */
function targetSheet(app) {
  const sel = (app.selectedObjects?.() ?? []).filter((n) => app.doc().get(n)?.type === SHEET_TYPE);
  if (sel.length) return sel[0];
  if (sheetFocus.name && app.doc().get(sheetFocus.name)?.type === SHEET_TYPE) return sheetFocus.name;
  const all = sheetsOf(app);
  return all.length === 1 ? all[0] : null;
}
const focused = (app) => app.hasDoc() && sheetFocus.name && app.doc().get(sheetFocus.name)?.type === SHEET_TYPE && sheetFocus.cells.length > 0;
const nameOf = (made) => (typeof made === 'string' ? made : made?.name ?? null);

async function edit(app, label, fn) {
  try {
    app.transact(label, fn);
    await app.recompute();
  } catch (error) {
    app.notify('error', error?.message ?? String(error));
  }
}

defineCommand('sheet.create', {
  icon: 'sheetNew', ko: '스프레드시트 만들기', en: 'Create spreadsheet', tipKo: '새 스프레드시트를 만들고 엽니다.', tipEn: 'Creates a new spreadsheet and opens it.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const made = await app.create(SHEET_TYPE, { task: false });
    const n = nameOf(made);
    if (n) app.openSheet(n);
    return made;
  },
});

defineCommand('sheet.open', {
  icon: 'sheetOpen', ko: '스프레드시트 열기', en: 'Open spreadsheet', tipKo: '선택한 스프레드시트를 표로 엽니다.', tipEn: 'Opens the selected spreadsheet in a grid.',
  enabled: (app) => app.hasDoc() && Boolean(targetSheet(app)),
  run: (app) => { const n = targetSheet(app); if (n) app.openSheet(n); },
});

defineCommand('sheet.importCsv', {
  icon: 'sheetImportCsv', ko: 'CSV 가져오기', en: 'Import CSV', tipKo: 'CSV 파일을 새 스프레드시트로 가져옵니다.', tipEn: 'Imports a CSV file into a new spreadsheet.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const files = await app.openFiles({ accept: '.csv,.tsv,.txt', multiple: true });
    let last = null;
    for (const f of files ?? []) {
      const text = await f.text();
      const label = String(f.name ?? 'CSV').replace(/\.[^.]+$/, '');
      app.transact(T(app, 'CSV 가져오기', 'Import CSV'), () => { last = app.doc().addObject(SHEET_TYPE, { label, props: { Cells: csvToCells(text) } }).name; });
    }
    if (last) { await app.recompute(); app.openSheet(last); }
  },
});

defineCommand('sheet.exportCsv', {
  icon: 'sheetExportCsv', ko: 'CSV 내보내기', en: 'Export CSV', tipKo: '스프레드시트의 계산된 값을 CSV 파일로 저장합니다.', tipEn: 'Saves the computed values of the spreadsheet as a CSV file.',
  enabled: (app) => app.hasDoc() && Boolean(targetSheet(app)),
  run: async (app) => {
    const n = targetSheet(app);
    const doc = app.doc(); const obj = doc.get(n);
    const values = doc.results.get(n)?.values ?? evaluateSheet(doc, obj).values;
    await app.saveFile(`${obj.label || n}.csv`, cellsToCsv(obj.props.Cells, { values }), 'text/csv');
  },
});

defineCommand('sheet.setAlias', {
  icon: 'sheetAlias', ko: '별칭 지정', en: 'Set alias', tipKo: '현재 셀에 수식에서 쓸 이름을 붙입니다(예: Sheet.width).', tipEn: 'Names the current cell for use in expressions (e.g. Sheet.width).',
  enabled: focused,
  run: async (app) => {
    const { name, cell } = sheetFocus;
    const cur = app.doc().get(name)?.props.Cells?.[cell]?.alias ?? '';
    const alias = await app.prompt({ title: T(app, '별칭 지정', 'Set alias'), label: `${cell}`, value: cur });
    if (alias == null) return;
    await edit(app, T(app, '별칭 지정', 'Set alias'), () => setAlias(app.doc(), name, cell, alias));
  },
});

const styleOf = (app, key) => {
  if (!focused(app)) return undefined;
  return app.doc().get(sheetFocus.name)?.props.Cells?.[sheetFocus.cell]?.style?.[key];
};

for (const [id, key, icon, ko, en] of [
  ['sheet.bold', 'bold', 'sheetBold', '굵게', 'Bold'],
  ['sheet.italic', 'italic', 'sheetItalic', '기울임꼴', 'Italic'],
  ['sheet.underline', 'underline', 'sheetUnderline', '밑줄', 'Underline'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo: `선택한 셀을 ${ko}로 바꾸거나 되돌립니다.`, tipEn: `Toggles ${en.toLowerCase()} on the selected cells.`,
    enabled: focused, checked: (app) => Boolean(styleOf(app, key)),
    run: (app) => edit(app, T(app, ko, en), () => setStyle(app.doc(), sheetFocus.name, sheetFocus.cells, { [key]: !styleOf(app, key) })),
  });
}

for (const [id, align, icon, ko, en, tipEn] of [
  ['sheet.alignLeft', 'left', 'sheetAlignLeft', '왼쪽 맞춤', 'Align left', 'Aligns the selected cells to the left.'],
  ['sheet.alignCenter', 'center', 'sheetAlignCenter', '가운데 맞춤', 'Align center', 'Centers the selected cells.'],
  ['sheet.alignRight', 'right', 'sheetAlignRight', '오른쪽 맞춤', 'Align right', 'Aligns the selected cells to the right.'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo: `선택한 셀을 ${ko}합니다.`, tipEn,
    enabled: focused, checked: (app) => styleOf(app, 'align') === align,
    run: (app) => edit(app, T(app, ko, en), () => setStyle(app.doc(), sheetFocus.name, sheetFocus.cells, { align: styleOf(app, 'align') === align ? null : align })),
  });
}

defineCommand('sheet.units', {
  icon: 'sheetUnits', ko: '단위', en: 'Units', tipKo: '선택한 셀의 값을 보여 줄 단위(mm, cm, in, deg …)를 정합니다. 비우면 단위 없이 보입니다.', tipEn: 'Sets the unit the selected cells show their values in (mm, cm, in, deg …). Empty shows plain numbers.',
  enabled: focused,
  run: async (app) => {
    const unit = await app.prompt({ title: T(app, '단위', 'Units'), label: T(app, '단위 (mm, cm, m, in, ft, deg, rad …)', 'Unit (mm, cm, m, in, ft, deg, rad …)'), value: styleOf(app, 'unit') ?? '' });
    if (unit == null) return;
    const u = String(unit).trim();
    if (u && !unitOf(u)) { app.notify('error', T(app, `모르는 단위: ${u}`, `Unknown unit: ${u}`)); return; }
    await edit(app, T(app, '단위', 'Units'), () => setStyle(app.doc(), sheetFocus.name, sheetFocus.cells, { unit: u || null }));
  },
});

const selectedRows = () => { const ps = sheetFocus.cells.map(splitCell).filter(Boolean); const rs = ps.map((p) => p.row); return { at: Math.min(...rs), count: Math.max(...rs) - Math.min(...rs) + 1 }; };
const selectedCols = () => { const ps = sheetFocus.cells.map(splitCell).filter(Boolean); const cs = ps.map((p) => p.col); return { at: Math.min(...cs), count: Math.max(...cs) - Math.min(...cs) + 1 }; };

defineCommand('sheet.insertRows', {
  icon: 'sheetInsertRows', ko: '행 삽입', en: 'Insert rows', tipKo: '선택한 행 위에 같은 수의 빈 행을 넣습니다.', tipEn: 'Inserts as many empty rows above the selection.',
  enabled: focused,
  run: (app) => { const { at, count } = selectedRows(); return edit(app, T(app, '행 삽입', 'Insert rows'), () => insertRows(app.doc(), sheetFocus.name, at, count)); },
});
defineCommand('sheet.removeRows', {
  icon: 'sheetRemoveRows', ko: '행 삭제', en: 'Remove rows', tipKo: '선택한 행을 지웁니다(참조는 따라 옮겨집니다).', tipEn: 'Removes the selected rows (references follow).',
  enabled: focused,
  run: (app) => { const { at, count } = selectedRows(); return edit(app, T(app, '행 삭제', 'Remove rows'), () => removeRows(app.doc(), sheetFocus.name, at, count)); },
});
defineCommand('sheet.insertColumns', {
  icon: 'sheetInsertColumns', ko: '열 삽입', en: 'Insert columns', tipKo: '선택한 열 왼쪽에 같은 수의 빈 열을 넣습니다.', tipEn: 'Inserts as many empty columns left of the selection.',
  enabled: focused,
  run: (app) => { const { at, count } = selectedCols(); return edit(app, T(app, '열 삽입', 'Insert columns'), () => insertColumns(app.doc(), sheetFocus.name, at, count)); },
});
defineCommand('sheet.removeColumns', {
  icon: 'sheetRemoveColumns', ko: '열 삭제', en: 'Remove columns', tipKo: '선택한 열을 지웁니다(참조는 따라 옮겨집니다).', tipEn: 'Removes the selected columns (references follow).',
  enabled: focused,
  run: (app) => { const { at, count } = selectedCols(); return edit(app, T(app, '열 삭제', 'Remove columns'), () => removeColumns(app.doc(), sheetFocus.name, at, count)); },
});

defineWorkbench('spreadsheet', {
  icon: 'wbSpreadsheet', ko: '스프레드시트', en: 'Spreadsheet', order: 60,
  toolbars: [
    { id: 'sheet.file', ko: '스프레드시트', en: 'Spreadsheet', items: ['sheet.create', 'sheet.open', 'sheet.importCsv', 'sheet.exportCsv', 'sheet.importXlsx', 'sheet.exportXlsx'] },
    { id: 'sheet.format', ko: '셀 서식', en: 'Cell format', items: ['sheet.setAlias', '-', 'sheet.bold', 'sheet.italic', 'sheet.underline', '-', 'sheet.alignLeft', 'sheet.alignCenter', 'sheet.alignRight', 'sheet.alignTop', 'sheet.alignMiddle', 'sheet.alignBottom', '-', 'sheet.textColor', 'sheet.backgroundColor', 'sheet.borders', 'sheet.mergeCells', 'sheet.splitCells', '-', 'sheet.units'] },
    { id: 'sheet.rows', ko: '행과 열', en: 'Rows and columns', items: ['sheet.insertRows', 'sheet.removeRows', 'sheet.insertColumns', 'sheet.removeColumns', '-', 'sheet.fillDown', 'sheet.fillRight'] },
    { id: 'sheet.links', ko: '연결과 보기', en: 'Links and view', items: ['sheet.bindProperty', 'sheet.configurationTable', '-', 'sheet.zoomIn', 'sheet.zoomOut', 'sheet.zoomReset'] },
  ],
  menus: [{
    id: 'spreadsheet', ko: '스프레드시트', en: 'Spreadsheet', items: [
      'sheet.create', 'sheet.open', '-', 'sheet.importCsv', 'sheet.exportCsv', 'sheet.importXlsx', 'sheet.exportXlsx', '-', 'sheet.setAlias',
      { sub: { ko: '스타일', en: 'Style', icon: 'sheetStyle', items: ['sheet.bold', 'sheet.italic', 'sheet.underline', '-', 'sheet.textColor', 'sheet.backgroundColor', 'sheet.borders'] } },
      { sub: { ko: '맞춤', en: 'Alignment', icon: 'sheetAlign', items: ['sheet.alignLeft', 'sheet.alignCenter', 'sheet.alignRight', '-', 'sheet.alignTop', 'sheet.alignMiddle', 'sheet.alignBottom'] } },
      'sheet.mergeCells', 'sheet.splitCells', 'sheet.units', '-',
      { sub: { ko: '행과 열', en: 'Rows and columns', icon: 'sheetRows', items: ['sheet.insertRows', 'sheet.removeRows', 'sheet.insertColumns', 'sheet.removeColumns', '-', 'sheet.fillDown', 'sheet.fillRight'] } },
      'sheet.bindProperty', 'sheet.configurationTable', '-', 'sheet.zoomIn', 'sheet.zoomOut', 'sheet.zoomReset',
    ],
  }],
});

export const SPREADSHEET_LOADED = true;
