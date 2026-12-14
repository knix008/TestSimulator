// package charts: the Edit Data spreadsheet — chart ⇄ grid layout (the same layout as the embedded
// workbook written to PPTX: A = categories, B… = series; bubble: Y + Size per series; treemap /
// sunburst: level columns before the leaf) and a small formula engine (=SUM(B2:B5)*2 …).

export const colName = (i) => { let n = i + 1, s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
export const addr = (r, c) => `${colName(c)}${r + 1}`;
function parseAddr(a) {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,6})$/i.exec(a.trim());
  if (!m) return null;
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
  return [+m[2] - 1, c - 1];
}

/** Grid layout of a chart: { cells: string[][], kind: 'plain'|'bubble'|'tree', levels } */
export function chartToSheet(chart) {
  const c = chart || {};
  const cats = Array.isArray(c.categories) ? c.categories : [];
  const series = Array.isArray(c.series) ? c.series : [];
  const n = Math.max(cats.length, ...series.map((s) => (s.values || []).length), 0);
  const bubble = c.kind === 'bubble';
  const tree = (c.kind === 'treemap' || c.kind === 'sunburst');
  const levels = tree ? (Array.isArray(c.catLevels) ? c.catLevels.length : 0) : 0;
  const head = [];
  for (let l = 0; l < levels; l++) head.push(`Level ${l + 1}`);
  head.push('');
  for (const s of series) { head.push(String(s.name ?? '')); if (bubble) head.push('Size'); }
  const cells = [head];
  const str = (v) => (v == null ? '' : String(v));
  for (let i = 0; i < n; i++) {
    const row = [];
    for (let l = 0; l < levels; l++) row.push(str(c.catLevels[l]?.[i]));
    row.push(str(cats[i]));
    for (const s of series) { row.push(str(s.values?.[i])); if (bubble) row.push(str(s.sizes?.[i])); }
    cells.push(row);
  }
  for (const [a, f] of Object.entries(c.formulas || {})) { const p = parseAddr(a); if (p && cells[p[0]] && p[1] < cells[p[0]].length) cells[p[0]][p[1]] = f; }
  return { cells, layout: bubble ? 'bubble' : tree ? 'tree' : 'plain', levels };
}

/** Evaluate a grid of raw inputs → values (numbers, strings, or '#ERR' / '#REF' / '#CIRC'). */
export function evalSheet(cells) {
  const memo = new Map(), busy = new Set();
  const raw = (r, c) => cells[r]?.[c] ?? '';
  const val = (r, c) => {
    const k = `${r},${c}`;
    if (memo.has(k)) return memo.get(k);
    if (busy.has(k)) return '#CIRC';
    const s = String(raw(r, c));
    let v;
    if (s.startsWith('=')) { busy.add(k); try { v = evalFormula(s.slice(1), val); } catch (e) { v = String(e.message || '#ERR').startsWith('#') ? e.message : '#ERR'; } busy.delete(k); }
    else if (s.trim() !== '' && Number.isFinite(+s)) v = +s;
    else v = s;
    memo.set(k, v);
    return v;
  };
  return cells.map((row, r) => row.map((_, c) => val(r, c)));
}

function evalFormula(src, val) {
  const toks = src.match(/\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[A-Za-z_]+(?=\()|"[^"]*"|[-+*/^(),%]|<=|>=|<>|[<>=&]/g) || [];
  let i = 0;
  const peek = () => toks[i], next = () => toks[i++];
  const num = (v) => { if (typeof v === 'string' && v.startsWith('#')) throw new Error(v); if (v === '' || v == null) return 0; const n = +v; if (!Number.isFinite(n)) throw new Error('#VALUE'); return n; };
  const range = (ref) => {
    const [a, b] = ref.split(':');
    const p = parseAddr(a), q = parseAddr(b || a);
    if (!p || !q) throw new Error('#REF');
    const out = [];
    for (let r = Math.min(p[0], q[0]); r <= Math.max(p[0], q[0]); r++) for (let c = Math.min(p[1], q[1]); c <= Math.max(p[1], q[1]); c++) out.push(val(r, c));
    return out;
  };
  const FN = {
    SUM: (a) => a.flat().reduce((s, x) => s + (typeof x === 'number' ? x : 0), 0),
    AVERAGE: (a) => { const n = a.flat().filter((x) => typeof x === 'number'); return n.length ? n.reduce((s, x) => s + x, 0) / n.length : 0; },
    MIN: (a) => Math.min(...a.flat().filter((x) => typeof x === 'number')),
    MAX: (a) => Math.max(...a.flat().filter((x) => typeof x === 'number')),
    COUNT: (a) => a.flat().filter((x) => typeof x === 'number').length,
    ROUND: (a) => { const d = num(a[1]?.[0] ?? 0); return Math.round(num(a[0][0]) * 10 ** d) / 10 ** d; },
    ABS: (a) => Math.abs(num(a[0][0])),
    SQRT: (a) => Math.sqrt(num(a[0][0])),
    PRODUCT: (a) => a.flat().filter((x) => typeof x === 'number').reduce((s, x) => s * x, 1),
  };
  function primary() {
    const t = next();
    if (t == null) throw new Error('#ERR');
    if (t === '(') { const v = expr(); if (next() !== ')') throw new Error('#ERR'); return v; }
    if (t === '-') return -num(primary());
    if (t === '+') return num(primary());
    if (/^\d/.test(t)) return +t;
    if (t.startsWith('"')) return t.slice(1, -1);
    if (/^[A-Za-z_]+$/.test(t) && peek() === '(') {
      const f = FN[t.toUpperCase()];
      if (!f) throw new Error('#NAME');
      next();
      const args = [];
      if (peek() !== ')') for (;;) { const tk = peek(); if (/:/.test(tk || '') ) { next(); args.push(range(tk)); } else args.push([expr()]); if (peek() === ',') { next(); continue; } break; }
      if (next() !== ')') throw new Error('#ERR');
      return f(args);
    }
    if (/^\$?[A-Z]/i.test(t)) { if (t.includes(':')) return FN.SUM([range(t)]); const p = parseAddr(t); if (!p) throw new Error('#REF'); return val(p[0], p[1]); }
    throw new Error('#ERR');
  }
  function postfix() { let v = primary(); while (peek() === '%') { next(); v = num(v) / 100; } return v; }
  function power() { let v = postfix(); while (peek() === '^') { next(); v = num(v) ** num(postfix()); } return v; }
  function term() { let v = power(); while (peek() === '*' || peek() === '/') { const op = next(); const b = num(power()); v = op === '*' ? num(v) * b : (b === 0 ? (() => { throw new Error('#DIV/0'); })() : num(v) / b); } return v; }
  function expr() { let v = term(); while (peek() === '+' || peek() === '-' || peek() === '&') { const op = next(); const b = term(); v = op === '&' ? `${v}${b}` : op === '+' ? num(v) + num(b) : num(v) - num(b); } return v; }
  const v = expr();
  if (i < toks.length) throw new Error('#ERR');
  return v;
}

/** Write a grid back into the chart (values computed, formulas kept in chart.formulas). */
export function sheetToChart(chart, cells, layout = 'plain', levels = 0) {
  const vals = evalSheet(cells);
  const head = cells[0] || [];
  const step = layout === 'bubble' ? 2 : 1;
  const first = levels + 1;
  const nS = Math.max(0, Math.ceil((head.length - first) / step));
  const rows = cells.slice(1);
  const old = Array.isArray(chart.series) ? chart.series : [];
  const numOr = (v) => (typeof v === 'number' && Number.isFinite(v) ? +v.toPrecision(15) : null);
  // trailing empty rows are dropped
  let n = rows.length;
  while (n > 0 && rows[n - 1].every((x) => String(x ?? '').trim() === '')) n--;
  chart.categories = rows.slice(0, n).map((_, i) => { const v = vals[i + 1][levels]; return typeof v === 'number' ? (chart.kind === 'scatter' || chart.kind === 'bubble' ? v : String(v)) : String(v ?? ''); });
  if (layout === 'tree') chart.catLevels = Array.from({ length: levels }, (_, l) => rows.slice(0, n).map((_, i) => String(vals[i + 1][l] ?? '')));
  chart.series = Array.from({ length: nS }, (_, si) => {
    const col = first + si * step;
    const s = { ...(old[si] || {}), name: String(vals[0][col] ?? `Series ${si + 1}`) };
    s.values = rows.slice(0, n).map((_, i) => numOr(vals[i + 1][col]));
    if (layout === 'bubble') s.sizes = rows.slice(0, n).map((_, i) => numOr(vals[i + 1][col + 1]));
    return s;
  });
  const f = {};
  cells.forEach((row, r) => row.forEach((x, c) => { if (typeof x === 'string' && x.startsWith('=')) f[addr(r, c)] = x; }));
  if (Object.keys(f).length) chart.formulas = f; else delete chart.formulas;
  return chart;
}

/** Switch Row/Column: series ⇄ categories. */
export function switchRowColumn(chart) {
  const cats = (chart.categories || []).map((c) => String(c ?? ''));
  const series = chart.series || [];
  const n = Math.max(cats.length, ...series.map((s) => (s.values || []).length), 0);
  const newSeries = [];
  for (let i = 0; i < n; i++) newSeries.push({ name: cats[i] ?? `${i + 1}`, values: series.map((s) => (s.values?.[i] ?? null)) });
  chart.categories = series.map((s, i) => String(s.name ?? `Series ${i + 1}`));
  chart.series = newSeries;
  delete chart.formulas;
  chart.hiddenCats = [];
  return chart;
}
