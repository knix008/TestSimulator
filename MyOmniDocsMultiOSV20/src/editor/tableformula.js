// Formulas in the tables of a text: =SUM(ABOVE), =A1*B2, =AVERAGE(B2:B5), =IF(C2>10,1,0). A cell's
// formula is an inline field `calc:<what it shows>|<number format>|<formula>` (the core writes it as a
// formula field of the file's own format). The cells are named as in a sheet: A1 is the first.
import { gridOf } from './tables.js';

export const FUNCTIONS = ['SUM', 'AVERAGE', 'PRODUCT', 'MIN', 'MAX', 'COUNT', 'ABS', 'INT', 'ROUND', 'MOD', 'SIGN', 'IF', 'AND', 'OR', 'NOT', 'TRUE', 'FALSE', 'DEFINED'];
export const SIDES = ['ABOVE', 'BELOW', 'LEFT', 'RIGHT'];
export const NUMBER_FORMATS = ['', '#,##0', '#,##0.00', '0', '0.0', '0.00', '0%', '0.00%', '₩#,##0', '$#,##0.00'];

// ───────────────────────── numbers

/** The number a text says (1,234.5 · ₩1,000 · 12% · (30) is −30), or null. */
export function numberIn(text) {
  const t = String(text ?? '').replace(/[\s\u00a0\u200b]/g, '');
  const m = /^(\()?([-−+])?([₩$€¥£]|KRW|USD|EUR)?([-−+])?(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?(%|원|달러)?(\))?$/i.exec(t);
  if (!m || (m[5] === undefined && m[6] === undefined)) return null;
  let v = Number((m[5] ?? '0').replace(/,/g, '') + (m[6] ?? ''));
  if (m[7] === '%') v /= 100;
  if (/[-−]/.test((m[2] ?? '') + (m[4] ?? '')) || (m[1] && m[8])) v = -v;
  return v;
}

/** A number written in a format: "#,##0.00", "0%", "₩#,##0;(₩#,##0)"; none: as short as it can be. */
export function formatNumber(value, format = '') {
  if (!Number.isFinite(value)) return '';
  if (!format) return String(Number(value.toPrecision(12)));
  const [plus, minus] = format.split(';');
  const pattern = value < 0 && minus ? minus : plus;
  const m = /[#0,]*[#0](?:\.[#0]+)?/.exec(pattern);
  if (!m) return pattern;
  const body = m[0];
  const percent = pattern.includes('%');
  const [int, dec = ''] = body.split('.');
  let v = Math.abs(percent ? value * 100 : value);
  const least = (dec.match(/0/g) ?? []).length;
  let [a, b = ''] = (v.toFixed(Math.min(20, dec.length))).split('.');
  while (b.length > least && b.endsWith('0')) b = b.slice(0, -1);
  a = a.padStart((int.match(/0/g) ?? []).length, '0');
  if (a === '0' && !int.includes('0') && b) a = '';
  if (int.includes(',')) a = a.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  v = Number(`${a.replace(/,/g, '') || 0}.${b || 0}`);
  const sign = value < 0 && !minus && v !== 0 ? '-' : '';
  return sign + (pattern.slice(0, m.index) + a + (b ? `.${b}` : '') + pattern.slice(m.index + body.length)).replace(/['"]/g, '');
}

// ───────────────────────── the cells of a table

/** "A", "B" … "AA" → 0, 1 … 26, and back. */
export const columnIndex = (letters) => [...letters.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
export const columnName = (index) => { let s = ''; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

/** The formula field of a cell, and what it says. */
export const calcFields = (root) => [...root.querySelectorAll('.field[data-field^="calc:"]')];
export function calcOf(field) {
  const [shown, format, ...rest] = field.dataset.field.slice(5).split('|');
  return { shown, format, formula: rest.join('|') };
}
export function setCalc(field, { shown, format = '', formula }) {
  const clean = (v) => String(v).replace(/\|/g, '');
  field.dataset.field = `calc:${clean(shown)}|${clean(format)}|${formula}`;
  field.textContent = shown || '\u200b';
}
export function calcField(doc = document) {
  const span = doc.createElement('span');
  span.className = 'field';
  span.contentEditable = 'false';
  return span;
}

const textOf = (cell) => cell.textContent.replace(/[\u200b]/g, '').trim();

class Stop extends Error {}

/** Works out the formulas of one table; cells that need one another are worked out first. */
export class Calculator {
  constructor(table) {
    this.table = table;
    this.grid = gridOf(table);
    this.place = new Map();
    this.grid.forEach((line, r) => line.forEach((cell, c) => { if (cell && !this.place.has(cell)) this.place.set(cell, { r, c }); }));
    this.busy = new Set();
    this.done = new Map();
  }

  /** A cell's number (null: it holds none). */
  value(cell) {
    if (!cell) return null;
    if (this.done.has(cell)) return this.done.get(cell);
    const field = calcFields(cell).find((f) => f.closest('td, th') === cell);
    let v = null;
    if (field) {
      if (this.busy.has(cell)) throw new Stop('cycle');
      this.busy.add(cell);
      try { v = this.evaluate(calcOf(field).formula, cell); } finally { this.busy.delete(cell); }
    } else v = numberIn(textOf(cell));
    this.done.set(cell, v);
    return v;
  }

  /** The numbers of some cells (what is no number is passed over). */
  numbers(cells) {
    return [...new Set(cells)].map((cell) => this.value(cell)).filter((v) => v !== null);
  }

  /** The cells on one side of a cell, its heading cells left out. */
  side(name, cell) {
    const { r, c } = this.place.get(cell);
    const out = [];
    if (name === 'ABOVE') for (let i = 0; i < r; i += 1) out.push(this.grid[i][c]);
    if (name === 'BELOW') for (let i = r + cell.rowSpan; i < this.grid.length; i += 1) out.push(this.grid[i][c]);
    if (name === 'LEFT') for (let i = 0; i < c; i += 1) out.push(this.grid[r][i]);
    if (name === 'RIGHT') for (let i = c + cell.colSpan; i < this.grid[r].length; i += 1) out.push(this.grid[r][i]);
    return out.filter((x) => x && x !== cell && (x.tagName !== 'TH' || cell.tagName === 'TH'));
  }

  at(r, c) {
    const cell = this.grid[r]?.[c];
    if (!cell) throw new Stop('ref');
    return cell;
  }

  /** "B2" or "B2:C5", "B:B" (a column), "2:2" (a row) → cells. */
  cells(a, b = a) {
    const end = (ref) => { const m = /^\$?([A-Z]{0,2})\$?(\d*)$/i.exec(ref); return { c: m[1] ? columnIndex(m[1]) : null, r: m[2] ? Number(m[2]) - 1 : null }; };
    const [p, q] = [end(a), end(b)];
    const rows = p.r === null ? [0, this.grid.length - 1] : [Math.min(p.r, q.r), Math.max(p.r, q.r)];
    const cols = p.c === null ? [0, Math.max(...this.grid.map((l) => l.length)) - 1] : [Math.min(p.c, q.c), Math.max(p.c, q.c)];
    if (rows.some(Number.isNaN) || rows[1] >= this.grid.length) throw new Stop('ref');
    const out = [];
    for (let r = rows[0]; r <= rows[1]; r += 1) for (let c = cols[0]; c <= cols[1]; c += 1) if (this.grid[r][c]) out.push(this.grid[r][c]); else if (a === b) throw new Stop('ref');
    return out;
  }

  evaluate(formula, cell) {
    const src = String(formula).trim().replace(/^=/, '');
    // (A column or a row alone stands only beside a colon: B:B, 2:4.)
    const tokens = [...src.matchAll(/\s*(?:(\$?[A-Z]{1,2}\$?\d+|\$?[A-Z]{1,2}(?=\s*:)|(?<=:\s*)\$?[A-Z]{1,2}(?![A-Z(])|\d+(?=\s*:)|(?<=:\s*)\d+)|(\d+(?:\.\d+)?|\.\d+)|([A-Z]+)|(<>|<=|>=|[-+*/^%(),;:<>=]))/giy)];
    if (tokens.reduce((n, t) => n + t[0].length, 0) !== src.trimEnd().length) throw new Stop('syntax');
    const list = tokens.map((t) => (t[1] ? { k: 'ref', v: t[1].replace(/\$/g, '').toUpperCase() } : t[2] !== undefined ? { k: 'num', v: Number(t[2]) } : t[3] ? { k: 'name', v: t[3].toUpperCase() } : { k: t[4] }));
    let i = 0;
    const peek = () => list[i]?.k;
    const take = (k) => { if (peek() !== k) throw new Stop('syntax'); i += 1; return list[i - 1].v; };
    const one = (cells) => { const v = this.numbers(cells); return v.length ? v.reduce((a, b) => a + b, 0) : 0; };
    const range = () => { const a = take('ref'); if (peek() === ':') { i += 1; return this.cells(a, take('ref')); } return this.cells(a); };
    const args = () => {
      const out = [];
      take('(');
      if (peek() === ')') { i += 1; return out; }
      for (;;) {
        const t = list[i];
        const next = list[i + 1]?.k;
        if (t?.k === 'name' && SIDES.includes(t.v)) { i += 1; out.push({ cells: this.side(t.v, cell) }); } else if (t?.k === 'ref' && [',', ';', ')', ':'].includes(next)) out.push({ cells: range() });
        else out.push({ value: compare() });
        if (peek() === ',' || peek() === ';') { i += 1; continue; }
        take(')');
        return out;
      }
    };
    const call = (name) => {
      if (name === 'TRUE') return 1;
      if (name === 'FALSE') return 0;
      if (SIDES.includes(name)) return one(this.side(name, cell));
      if (!FUNCTIONS.includes(name)) throw new Stop('name');
      if (name === 'DEFINED') { const from = i; try { args(); return 1; } catch { i = from; let depth = 0; do { if (peek() === '(') depth += 1; if (peek() === ')') depth -= 1; i += 1; } while (depth && i < list.length); return 0; } }
      const given = args();
      const all = given.flatMap((g) => (g.cells ? this.numbers(g.cells) : [g.value]));
      const each = given.map((g) => (g.cells ? one(g.cells) : g.value));
      switch (name) {
        case 'SUM': return all.reduce((a, b) => a + b, 0);
        case 'AVERAGE': if (!all.length) throw new Stop('div'); return all.reduce((a, b) => a + b, 0) / all.length;
        case 'PRODUCT': return all.length ? all.reduce((a, b) => a * b, 1) : 0;
        case 'MIN': return all.length ? Math.min(...all) : 0;
        case 'MAX': return all.length ? Math.max(...all) : 0;
        case 'COUNT': return all.length;
        case 'ABS': return Math.abs(each[0] ?? 0);
        case 'INT': return Math.trunc(each[0] ?? 0);
        case 'SIGN': return Math.sign(each[0] ?? 0);
        case 'ROUND': { const k = 10 ** Math.trunc(each[1] ?? 0); return (Math.sign(each[0]) * Math.round(Math.abs(each[0]) * k * (1 + Number.EPSILON))) / k; }
        case 'MOD': if (!each[1]) throw new Stop('div'); return each[0] - each[1] * Math.floor(each[0] / each[1]);
        case 'IF': return each[0] ? each[1] ?? 0 : each[2] ?? 0;
        case 'AND': return Number(each.every(Boolean));
        case 'OR': return Number(each.some(Boolean));
        default: return Number(!each[0]);
      }
    };
    const atom = () => {
      const k = peek();
      if (k === 'num') return take('num');
      if (k === 'ref') return one(range());
      if (k === 'name') return call(take('name'));
      if (k === '(') { i += 1; const v = compare(); take(')'); return v; }
      if (k === '-') { i += 1; return -power(); }
      if (k === '+') { i += 1; return power(); }
      throw new Stop('syntax');
    };
    const percent = () => { let v = atom(); while (peek() === '%') { i += 1; v /= 100; } return v; };
    const power = () => { const v = percent(); if (peek() === '^') { i += 1; return v ** power(); } return v; };
    const product = () => { let v = power(); while (peek() === '*' || peek() === '/') { const op = list[i].k; i += 1; const w = power(); if (op === '/' && !w) throw new Stop('div'); v = op === '*' ? v * w : v / w; } return v; };
    const sum = () => { let v = product(); while (peek() === '+' || peek() === '-') { const op = list[i].k; i += 1; const w = product(); v = op === '+' ? v + w : v - w; } return v; };
    const compare = () => { let v = sum(); while (['=', '<>', '<', '>', '<=', '>='].includes(peek())) { const op = list[i].k; i += 1; const w = sum(); v = Number({ '=': v === w, '<>': v !== w, '<': v < w, '>': v > w, '<=': v <= w, '>=': v >= w }[op]); } return v; };
    const v = compare();
    if (i < list.length) throw new Stop('syntax');
    return v;
  }

  /** What a formula in `cell` shows: { text, value } or { text, error: 'syntax' | 'ref' | 'div' | 'cycle' | 'name' }. */
  show(formula, format, cell) {
    try {
      const value = this.evaluate(formula, cell);
      if (!Number.isFinite(value)) throw new Stop('div');
      return { text: formatNumber(Math.abs(value) < 1e-12 ? 0 : value, format), value };
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      return { text: { div: '#DIV/0!', ref: '#REF!', name: '#NAME?', cycle: '#CYCLE!' }[error.message] ?? '#ERROR!', error: error.message };
    }
  }
}

/** Works every formula of `root` out again (keepErrors: one that fails goes on showing what it did). → how many show something else now. */
export function recalculate(root, { keepErrors = false } = {}) {
  const tables = new Map();
  let changed = 0;
  for (const field of calcFields(root)) {
    const cell = field.closest('td, th');
    const table = cell?.closest('table');
    if (!table) continue;
    if (!tables.has(table)) tables.set(table, new Calculator(table));
    const { shown, format, formula } = calcOf(field);
    const { text, error } = tables.get(table).show(formula, format, cell);
    if (text === shown || (error && keepErrors)) continue;
    setCalc(field, { shown: text, format, formula });
    changed += 1;
  }
  return changed;
}

/** The formula usual for an empty cell: what is above it, else what is to its left. */
export function usualFormula(cell) {
  const calc = new Calculator(cell.closest('table'));
  const count = (side) => { try { return calc.numbers(calc.side(side, cell)).length; } catch { return 0; } };
  return count('ABOVE') ? '=SUM(ABOVE)' : count('LEFT') ? '=SUM(LEFT)' : '=SUM(ABOVE)';
}
