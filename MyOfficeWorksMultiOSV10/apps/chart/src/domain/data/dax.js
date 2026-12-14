// Formula measures and calculated columns of the data model: the model's expression language (table and column
// references Table[Column] / 'Table name'[Column], measure references [Measure], filter context, row context).
//
// Functions: SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, COUNTBLANK, COUNTROWS, DISTINCTCOUNT, SUMX, AVERAGEX, MINX,
// MAXX, COUNTX, CONCATENATEX, CALCULATE, CALCULATETABLE, FILTER, ALL, ALLEXCEPT, VALUES, DISTINCT, RELATED,
// RELATEDTABLE, SELECTEDVALUE, HASONEVALUE, ISFILTERED, DIVIDE, IF, IFERROR, SWITCH, AND, OR, NOT, BLANK, ISBLANK,
// ISNUMBER, ISTEXT, ABS,
// ROUND, INT, SQRT, POWER, MOD, CONCATENATE, LEFT, RIGHT, UPPER, LOWER, LEN, YEAR, MONTH, DAY, TRUE, FALSE; VAR …
// RETURN; operators + - * / ^ & = == <> < > <= >= && || IN { … }.
//
// Filters run from a table on the one side of a relationship to the tables on its many side (a filter on Products
// reaches Sales when Sales[ProductId] → Products[Id]). CALCULATE inside a row (SUMX over a table, a calculated
// column) makes the row a filter. Pure, no DOM.

/** An error of a model formula: its message key ('dax.<key>') and an argument. */
export class DaxError extends Error {}
const fail = (key, arg = '') => { throw new DaxError(arg ? `${key}:${arg}` : key); };
const U = (s) => String(s ?? '').toUpperCase();
const blank = (v) => v == null || v === '';
const numOf = (v) => (blank(v) ? 0 : typeof v === 'boolean' ? Number(v) : typeof v === 'number' ? v : Number.isFinite(Number(v)) ? Number(v) : fail('notNumber', String(v)));
const same = (a, b) => (blank(a) && blank(b)) || (typeof a === 'number' || typeof b === 'number' ? Number(a) === Number(b) && !blank(a) && !blank(b) : U(a) === U(b));

// ───────────────────────── parsing

const FUNCTIONS = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'COUNTBLANK', 'COUNTROWS', 'DISTINCTCOUNT', 'SUMX', 'AVERAGEX', 'MINX', 'MAXX', 'COUNTX', 'CONCATENATEX',
  'CALCULATE', 'CALCULATETABLE', 'FILTER', 'ALL', 'ALLEXCEPT', 'VALUES', 'DISTINCT', 'RELATED', 'RELATEDTABLE', 'SELECTEDVALUE', 'HASONEVALUE', 'ISFILTERED', 'DIVIDE', 'IF', 'SWITCH',
  'AND', 'OR', 'NOT', 'BLANK', 'ISBLANK', 'ISNUMBER', 'ISTEXT', 'IFERROR', 'ABS', 'ROUND', 'INT', 'SQRT', 'POWER', 'MOD', 'CONCATENATE', 'LEFT', 'RIGHT', 'UPPER', 'LOWER', 'LEN', 'YEAR', 'MONTH', 'DAY', 'TRUE', 'FALSE']);

function tokenize(text) {
  const out = [];
  let i = 0;
  const s = String(text ?? '');
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (s.startsWith('//', i) || s.startsWith('--', i)) { const j = s.indexOf('\n', i); i = j < 0 ? s.length : j; continue; }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(s[i + 1] ?? ''))) { const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i)); out.push({ t: 'num', v: Number(m[0]) }); i += m[0].length; continue; }
    if (ch === '"') { let j = i + 1; let v = ''; for (; j < s.length; j++) { if (s[j] === '"') { if (s[j + 1] === '"') { v += '"'; j++; continue; } break; } v += s[j]; } if (j >= s.length) fail('unterminated'); out.push({ t: 'str', v }); i = j + 1; continue; }
    if (ch === "'") { const j = s.indexOf("'", i + 1); if (j < 0) fail('unterminated'); out.push({ t: 'table', v: s.slice(i + 1, j) }); i = j + 1; continue; }
    if (ch === '[') { const j = s.indexOf(']', i + 1); if (j < 0) fail('unterminated'); out.push({ t: 'bracket', v: s.slice(i + 1, j).trim() }); i = j + 1; continue; }
    if (/[A-Za-z_À-￿]/.test(ch)) { const m = /^[A-Za-z_À-￿][\wÀ-￿.]*/.exec(s.slice(i)); out.push({ t: 'id', v: m[0] }); i += m[0].length; continue; }
    const two = s.slice(i, i + 2);
    if (['<=', '>=', '<>', '&&', '||', '=='].includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/^&=<>(),{}'.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue; }
    fail('unexpected', ch);
  }
  return out;
}

/** A model formula as a tree (throws DaxError). */
export function parseDax(text) {
  const toks = tokenize(text);
  let i = 0;
  const peek = () => toks[i];
  const isOp = (v) => toks[i]?.t === 'op' && toks[i].v === v;
  const isId = (v) => toks[i]?.t === 'id' && U(toks[i].v) === v;
  const expect = (v) => { if (!isOp(v)) fail('expected', v); i++; };
  const bin = (next, ops) => () => { let l = next(); while (toks[i]?.t === 'op' && ops.includes(toks[i].v)) { const op = toks[i++].v; l = { k: 'bin', op: op === '==' ? '=' : op, l, r: next() }; } return l; };
  const primary = () => {
    const tk = peek();
    if (!tk) fail('expectedValue');
    if (tk.t === 'num') { i++; return { k: 'lit', v: tk.v }; }
    if (tk.t === 'str') { i++; return { k: 'lit', v: tk.v }; }
    if (isOp('(')) { i++; const e = expr(); expect(')'); return e; }
    if (isOp('-')) { i++; return { k: 'neg', x: power() }; }
    if (isOp('+')) { i++; return power(); }
    if (isOp('{')) { i++; const items = []; if (!isOp('}')) for (;;) { items.push(expr()); if (isOp(',')) { i++; continue; } break; } expect('}'); return { k: 'list', items }; }
    if (tk.t === 'bracket') { i++; return { k: 'ref', name: tk.v }; }
    if (tk.t === 'table') { i++; if (peek()?.t === 'bracket') { const col = toks[i++].v; return { k: 'col', table: tk.v, column: col }; } return { k: 'table', name: tk.v }; }
    if (tk.t === 'id') {
      i++;
      const name = tk.v;
      if (isOp('(')) {
        i++;
        const args = [];
        if (!isOp(')')) for (;;) { args.push(expr()); if (isOp(',')) { i++; continue; } break; }
        expect(')');
        if (!FUNCTIONS.has(U(name))) fail('noFunction', name);
        return { k: 'call', fn: U(name), args };
      }
      if (peek()?.t === 'bracket') { const col = toks[i++].v; return { k: 'col', table: name, column: col }; }
      if (U(name) === 'TRUE' || U(name) === 'FALSE') return { k: 'lit', v: U(name) === 'TRUE' };
      return { k: 'name', name };
    }
    fail('unexpected', tk.v);
    return null;
  };
  const power = bin(primary, ['^']);
  const mul = bin(power, ['*', '/']);
  const add = bin(mul, ['+', '-']);
  const concat = bin(add, ['&']);
  const compare = () => {
    let l = concat();
    while (toks[i]?.t === 'op' && ['=', '==', '<>', '<', '>', '<=', '>='].includes(toks[i].v)) { const op = toks[i++].v; l = { k: 'bin', op: op === '==' ? '=' : op, l, r: concat() }; }
    if (isId('IN')) { i++; l = { k: 'in', x: l, list: primary() }; }
    return l;
  };
  const and = bin(compare, ['&&']);
  const or = bin(and, ['||']);
  function expr() {
    if (isId('VAR')) {
      const vars = [];
      while (isId('VAR')) { i++; const n = toks[i++]; if (n?.t !== 'id') fail('expectedName'); expect('='); vars.push([n.v, expr()]); }
      if (!isId('RETURN')) fail('expected', 'RETURN');
      i++;
      return { k: 'var', vars, body: expr() };
    }
    return or();
  }
  const tree = expr();
  if (i < toks.length) fail('unexpected', toks[i].v);
  return tree;
}

// ───────────────────────── the model

/**
 * A model over tables: `tableOf(name)` → { names, rows } (row arrays) or null; `model` = { relationships: [{ from:
 * { table, column }, to: { table, column } }], measures: [{ name, expression } | { name, table, column, agg }],
 * columns: [{ table, name, expression }] } (calculated columns).
 */
export function createModel(model, tableOf) {
  const rels = (model?.relationships ?? []).filter((r) => r?.from?.table && r?.to?.table);
  const measureList = model?.measures ?? [];
  const calcCols = model?.columns ?? [];
  const tables = new Map();
  const parsed = new Map();
  const treeOf = (text) => { if (!parsed.has(text)) parsed.set(text, parseDax(text)); return parsed.get(text); };

  /** A table with its calculated columns: { name, names, rows, col(name) }. */
  function table(name) {
    const key = U(name);
    if (tables.has(key)) return tables.get(key);
    const raw = tableOf(name);
    if (!raw) fail('noTable', name);
    const tab = { name: raw.name ?? name, names: [...raw.names], rows: raw.rows.map((r) => [...r]) };
    tab.col = (n) => tab.names.findIndex((x) => U(x) === U(n));
    tables.set(key, tab);
    for (const cc of calcCols.filter((c) => U(c.table) === key)) {
      tab.names.push(cc.name);
      const tree = treeOf(cc.expression);
      tab.rows.forEach((row, ri) => { row.push(null); row[tab.names.length - 1] = scalarOf(evalNode(tree, { filters: new Map(), row: { table: tab, index: ri }, vars: new Map() })); });
    }
    return tab;
  }
  const colIndex = (tab, column) => { const k = tab.col(column); if (k < 0) fail('noColumn', `${tab.name}[${column}]`); return k; };

  /** The relationship path from table a to table b (many → one), or null. */
  const paths = new Map();
  function pathTo(a, b) {
    const key = `${U(a)}>${U(b)}`;
    if (paths.has(key)) return paths.get(key);
    let found = U(a) === U(b) ? [] : null;
    const queue = [[a, []]]; const seen = new Set([U(a)]);
    while (queue.length && !found) {
      const [at, via] = queue.shift();
      for (const rel of rels) {
        if (U(rel.from.table) !== U(at) || seen.has(U(rel.to.table))) continue;
        seen.add(U(rel.to.table));
        const next = [...via, rel];
        if (U(rel.to.table) === U(b)) { found = next; break; }
        queue.push([rel.to.table, next]);
      }
    }
    paths.set(key, found);
    return found;
  }
  /** The row of table b a row of table a relates to (following the path), or -1. */
  function relatedIndex(tab, index, path) {
    let cur = tab; let ri = index;
    for (const rel of path) {
      const to = table(rel.to.table);
      const key = cur.rows[ri]?.[colIndex(cur, rel.from.column)];
      const k = colIndex(to, rel.to.column);
      ri = blank(key) ? -1 : to.rows.findIndex((r) => same(r[k], key));
      if (ri < 0) return -1;
      cur = to;
    }
    return ri;
  }

  // Filter context: table → { cols: Map(column → predicate), rows: Set | null }.
  const cloneFilters = (f) => new Map([...f].map(([k, v]) => [k, { cols: new Map(v.cols), rows: v.rows }]));
  const entry = (f, tab) => { const k = U(tab); if (!f.has(k)) f.set(k, { cols: new Map(), rows: null }); return f.get(k); };
  /** The rows of a table the filter context lets through (indices). */
  function visible(tabName, ctx) {
    const tab = table(tabName);
    let out = tab.rows.map((_, i) => i);
    for (const [tk, fe] of ctx.filters) {
      if (!fe.cols.size && !fe.rows) continue;
      if (tk === U(tab.name)) {
        if (fe.rows) out = out.filter((i) => fe.rows.has(i));
        for (const [ck, pred] of fe.cols) { const k = colIndex(tab, ck); out = out.filter((i) => pred(tab.rows[i][k])); }
        continue;
      }
      const path = pathTo(tab.name, tk);
      if (!path) continue;
      const other = new Set(visible(tk, { ...ctx, filters: new Map([[tk, fe]]) }));
      out = out.filter((i) => { const j = relatedIndex(tab, i, path); return j >= 0 && other.has(j); });
    }
    return out;
  }
  /** A row as a filter (context transition): that row only, on its table. */
  function withRow(ctx) {
    if (!ctx.row && !ctx.item) return ctx;
    const filters = cloneFilters(ctx.filters);
    if (ctx.row) entry(filters, ctx.row.table.name).rows = new Set([ctx.row.index]);
    // A value of a one-column list (VALUES(T[C]) iterated): that column equal to it.
    if (ctx.item) { const v = ctx.item.value; entry(filters, ctx.item.table).cols.set(U(ctx.item.column), (x) => same(x, v)); }
    return { filters, row: null, item: null, vars: ctx.vars };
  }

  // Values: scalars, or tables { table, rows: [indices] } / one-column lists { values }.
  const scalarOf = (v) => (v && typeof v === 'object' && !(v instanceof Date) ? (v.values ? (v.values.length === 1 ? v.values[0] : v.values.length ? fail('manyValues') : null) : fail('tableNotScalar')) : v);
  function columnValues(node, ctx) {
    const tab = table(node.table);
    const k = colIndex(tab, node.column);
    return visible(tab.name, ctx).map((i) => tab.rows[i][k]);
  }
  function tableArg(node, ctx) {
    if (node.k === 'table' || node.k === 'name') { const tab = table(node.name); return { table: tab, rows: visible(tab.name, ctx) }; }
    const v = evalNode(node, ctx);
    if (v?.table) return v;
    fail('expectedTable');
    return null;
  }
  function iterate(node, ctx, fn) {
    const t = listArg(node.args[0], ctx);
    if (t.column) return t.values.map((v) => fn(evalNode(node.args[1], { ...ctx, row: null, item: { ...t.column, value: v } })));
    return t.rows.map((ri) => fn(evalNode(node.args[1], { ...ctx, item: null, row: { table: t.table, index: ri } })));
  }
  /** A table, or a one-column list (VALUES / ALL of a column) to go over. */
  function listArg(node, ctx) {
    if (node.k === 'call' && ['VALUES', 'DISTINCT', 'ALL'].includes(node.fn) && node.args[0]?.k === 'col') { const v = evalNode(node, ctx); return { values: v.values, column: { table: v.column.table, column: v.column.column } }; }
    return tableArg(node, ctx);
  }
  const nums = (vals) => vals.filter((v) => !blank(v) && Number.isFinite(Number(v)) && typeof v !== 'boolean').map(Number);

  /** CALCULATE's filter arguments, put into a copy of the context. */
  function applyFilters(args, ctx) {
    const next = withRow(ctx);
    const filters = cloneFilters(next.filters);
    for (const a of args) {
      if (a.k === 'call' && (a.fn === 'ALL' || a.fn === 'ALLEXCEPT')) {
        const target = a.args[0];
        if (target?.k === 'col') entry(filters, table(target.table).name).cols.delete(U(target.column));
        else if (target) {
          const name = table(target.name).name;
          const keep = a.fn === 'ALLEXCEPT' ? a.args.slice(1).map((c) => U(c.column)) : [];
          const e = entry(filters, name);
          for (const ck of [...e.cols.keys()]) if (!keep.includes(ck)) e.cols.delete(ck);
          e.rows = null;
          // Filters on the tables it relates to no longer reach it either.
          for (const [tk, fe] of filters) if (tk !== U(name) && pathTo(name, tk) && a.fn === 'ALL') { fe.cols = new Map(); fe.rows = null; }
        } else filters.clear();
        continue;
      }
      if (a.k === 'call' && (a.fn === 'FILTER' || a.fn === 'VALUES' || a.fn === 'DISTINCT')) {
        const t = evalNode(a, { ...next, filters });
        if (t.table) { const e = entry(filters, t.table.name); e.rows = new Set(t.rows); }
        else if (t.column) { const set = t.values; entry(filters, t.column.table).cols.set(U(t.column.column), (v) => set.some((x) => same(x, v))); }
        continue;
      }
      // A condition on one column: Table[Column] = value (or <, >, IN …, && / || of the same column).
      const cols = columnsIn(a);
      if (cols.length !== 1) fail('filterOneColumn');
      const { table: tn, column } = cols[0];
      const tab = table(tn);
      const outer = { ...next, filters };
      entry(filters, tab.name).cols.set(U(column), (v) => truthy(evalNode(a, { ...outer, filters: new Map(), cell: { table: U(tab.name), column: U(column), value: v } })));
    }
    return { filters, row: null, vars: next.vars };
  }
  function columnsIn(node, out = []) {
    if (!node || typeof node !== 'object') return out;
    if (node.k === 'col' && !out.some((c) => U(c.table) === U(node.table) && U(c.column) === U(node.column))) out.push({ table: node.table, column: node.column });
    for (const v of Object.values(node)) if (Array.isArray(v)) v.forEach((x) => columnsIn(x, out)); else if (v && typeof v === 'object') columnsIn(v, out);
    return out;
  }
  const truthy = (v) => (typeof v === 'boolean' ? v : !blank(v) && v !== 0);

  function measure(name, ctx) {
    const def = measureList.find((m) => U(m.name) === U(name));
    if (!def) return undefined;
    const inner = withRow(ctx);
    if (def.expression) return scalarOf(evalNode(treeOf(def.expression), inner));
    // A simple measure: an aggregate of one column.
    const vals = columnValues({ table: def.table, column: def.column }, inner);
    return aggregate(String(def.agg ?? 'sum').toLowerCase(), vals);
  }
  function aggregate(agg, vals) {
    const xs = nums(vals);
    switch (agg) {
      case 'count': return vals.filter((v) => !blank(v)).length;
      case 'countdistinct': case 'distinct count': return new Set(vals.filter((v) => !blank(v)).map((v) => U(v))).size;
      case 'average': return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
      case 'max': return xs.length ? Math.max(...xs) : null;
      case 'min': return xs.length ? Math.min(...xs) : null;
      default: return xs.reduce((a, b) => a + b, 0);
    }
  }

  function evalNode(node, ctx) {
    switch (node.k) {
      case 'lit': return node.v;
      case 'neg': return -numOf(scalarOf(evalNode(node.x, ctx)));
      case 'list': return { values: node.items.map((x) => scalarOf(evalNode(x, ctx))) };
      case 'var': { const vars = new Map(ctx.vars); let c = { ...ctx, vars }; for (const [n, e] of node.vars) { vars.set(U(n), evalNode(e, c)); c = { ...c, vars }; } return evalNode(node.body, c); }
      case 'name': {
        if (ctx.vars?.has(U(node.name))) return ctx.vars.get(U(node.name));
        return { table: table(node.name), rows: visible(node.name, ctx) };
      }
      case 'table': return { table: table(node.name), rows: visible(node.name, ctx) };
      case 'ref': {
        const m = measure(node.name, ctx);
        if (m !== undefined) return m;
        // [Column] of the row's own table.
        if (ctx.row) { const k = ctx.row.table.col(node.name); if (k >= 0) return ctx.row.table.rows[ctx.row.index][k]; }
        if (ctx.cell) return ctx.cell.value;
        return fail('noMeasure', node.name);
      }
      case 'col': {
        if (ctx.cell && ctx.cell.table === U(table(node.table).name) && ctx.cell.column === U(node.column)) return ctx.cell.value;
        if (ctx.item && U(ctx.item.table) === U(table(node.table).name) && U(ctx.item.column) === U(node.column)) return ctx.item.value;
        if (ctx.row && U(ctx.row.table.name) === U(table(node.table).name)) return ctx.row.table.rows[ctx.row.index][colIndex(ctx.row.table, node.column)];
        // A column on its own: its values in the filter context (one value → that value).
        return { values: columnValues(node, ctx), column: { table: table(node.table).name, column: node.column } };
      }
      case 'in': { const x = scalarOf(evalNode(node.x, ctx)); const list = evalNode(node.list, ctx); return (list.values ?? []).some((v) => same(v, x)); }
      case 'bin': return binary(node.op, evalNode(node.l, ctx), node.op === '&&' || node.op === '||' ? () => evalNode(node.r, ctx) : evalNode(node.r, ctx));
      case 'call': return call(node, ctx);
      default: return fail('badExpression');
    }
  }
  function binary(op, a, b) {
    if (op === '&&') return truthy(scalarOf(a)) && truthy(scalarOf(b()));
    if (op === '||') return truthy(scalarOf(a)) || truthy(scalarOf(b()));
    const x = scalarOf(a); const y = scalarOf(b);
    switch (op) {
      case '+': return numOf(x) + numOf(y);
      case '-': return numOf(x) - numOf(y);
      case '*': return numOf(x) * numOf(y);
      case '/': return numOf(y) === 0 ? fail('divZero') : numOf(x) / numOf(y);
      case '^': return numOf(x) ** numOf(y);
      case '&': return `${blank(x) ? '' : x}${blank(y) ? '' : y}`;
      case '=': return same(x, y);
      case '<>': return !same(x, y);
      default: {
        const both = typeof x === 'string' && typeof y === 'string' && !Number.isFinite(Number(x));
        const l = both ? U(x) : numOf(x); const r = both ? U(y) : numOf(y);
        return op === '<' ? l < r : op === '>' ? l > r : op === '<=' ? l <= r : l >= r;
      }
    }
  }
  const scalar = (n, ctx) => scalarOf(evalNode(n, ctx));
  function call(node, ctx) {
    const a = node.args;
    // An aggregate reads the column in the filter context (a row does not filter it: that needs CALCULATE).
    const colVals = (n) => { if (n?.k !== 'col') fail('expectedColumn'); return columnValues(n, ctx); };
    switch (node.fn) {
      case 'SUM': return aggregate('sum', colVals(a[0]));
      case 'AVERAGE': return aggregate('average', colVals(a[0]));
      case 'MIN': return a.length > 1 ? Math.min(numOf(scalar(a[0], ctx)), numOf(scalar(a[1], ctx))) : aggregate('min', colVals(a[0]));
      case 'MAX': return a.length > 1 ? Math.max(numOf(scalar(a[0], ctx)), numOf(scalar(a[1], ctx))) : aggregate('max', colVals(a[0]));
      case 'COUNT': return nums(colVals(a[0])).length;
      case 'COUNTA': return colVals(a[0]).filter((v) => !blank(v)).length;
      case 'COUNTBLANK': return colVals(a[0]).filter((v) => blank(v)).length;
      case 'DISTINCTCOUNT': return aggregate('countdistinct', colVals(a[0]));
      case 'COUNTROWS': { const t = listArg(a[0], ctx); return t.column ? t.values.length : t.rows.length; }
      case 'SUMX': return iterate(node, ctx, (v) => numOf(scalarOf(v))).reduce((s, x) => s + x, 0);
      case 'AVERAGEX': { const xs = iterate(node, ctx, (v) => scalarOf(v)).filter((v) => !blank(v)).map(numOf); return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null; }
      case 'MINX': { const xs = iterate(node, ctx, (v) => scalarOf(v)).filter((v) => !blank(v)).map(numOf); return xs.length ? Math.min(...xs) : null; }
      case 'MAXX': { const xs = iterate(node, ctx, (v) => scalarOf(v)).filter((v) => !blank(v)).map(numOf); return xs.length ? Math.max(...xs) : null; }
      case 'COUNTX': return iterate(node, ctx, (v) => scalarOf(v)).filter((v) => !blank(v)).length;
      case 'CONCATENATEX': { const sep = a[2] ? String(scalar(a[2], ctx) ?? '') : ''; return iterate(node, ctx, (v) => scalarOf(v)).filter((v) => !blank(v)).join(sep); }
      case 'CALCULATE': return scalarOf(evalNode(a[0], applyFilters(a.slice(1), ctx)));
      case 'CALCULATETABLE': return tableArg(a[0], applyFilters(a.slice(1), ctx));
      case 'FILTER': { const t = tableArg(a[0], ctx); return { table: t.table, rows: t.rows.filter((ri) => truthy(scalar(a[1], { ...ctx, row: { table: t.table, index: ri } }))) }; }
      case 'ALL': {
        if (a[0]?.k === 'col') { const tab = table(a[0].table); const k = colIndex(tab, a[0].column); const vals = []; for (const r of tab.rows) if (!vals.some((v) => same(v, r[k]))) vals.push(r[k]); return { values: vals, column: { table: tab.name, column: a[0].column } }; }
        const tab = table(a[0].name); return { table: tab, rows: tab.rows.map((_, i) => i) };
      }
      case 'ALLEXCEPT': { const tab = table(a[0].name); return { table: tab, rows: tab.rows.map((_, i) => i) }; }
      case 'VALUES': case 'DISTINCT': {
        if (a[0]?.k === 'col') { const vals = []; for (const v of columnValues(a[0], ctx)) if (!vals.some((x) => same(x, v))) vals.push(v); return { values: vals, column: { table: table(a[0].table).name, column: a[0].column } }; }
        return tableArg(a[0], ctx);
      }
      case 'RELATED': {
        if (!ctx.row || a[0]?.k !== 'col') fail('relatedNeedsRow');
        const path = pathTo(ctx.row.table.name, a[0].table);
        if (!path) fail('noRelationship', `${ctx.row.table.name} → ${a[0].table}`);
        const j = relatedIndex(ctx.row.table, ctx.row.index, path);
        const to = table(a[0].table);
        return j < 0 ? null : to.rows[j][colIndex(to, a[0].column)];
      }
      case 'RELATEDTABLE': return tableArg(a[0], withRow(ctx));
      case 'SELECTEDVALUE': { const vals = []; for (const v of colVals(a[0])) if (!vals.some((x) => same(x, v))) vals.push(v); return vals.length === 1 ? vals[0] : a[1] ? scalar(a[1], ctx) : null; }
      case 'HASONEVALUE': { const vals = []; for (const v of colVals(a[0])) if (!vals.some((x) => same(x, v))) vals.push(v); return vals.length === 1; }
      case 'ISFILTERED': { const n = a[0]; if (n?.k === 'col') return Boolean(ctx.filters.get(U(table(n.table).name))?.cols.has(U(n.column))); const fe = ctx.filters.get(U(table(n.name).name)); return Boolean(fe && (fe.cols.size || fe.rows)); }
      case 'DIVIDE': { const x = numOf(scalar(a[0], ctx)); const y = numOf(scalar(a[1], ctx)); return y === 0 ? (a[2] ? scalar(a[2], ctx) : null) : x / y; }
      case 'IF': return truthy(scalar(a[0], ctx)) ? scalar(a[1], ctx) : a[2] ? scalar(a[2], ctx) : null;
      case 'SWITCH': { const x = scalar(a[0], ctx); for (let k = 1; k + 1 < a.length; k += 2) if (a[0].k === 'lit' && a[0].v === true ? truthy(scalar(a[k], ctx)) : same(scalar(a[k], ctx), x)) return scalar(a[k + 1], ctx); return a.length % 2 === 0 ? scalar(a[a.length - 1], ctx) : null; }
      case 'AND': return truthy(scalar(a[0], ctx)) && truthy(scalar(a[1], ctx));
      case 'OR': return truthy(scalar(a[0], ctx)) || truthy(scalar(a[1], ctx));
      case 'NOT': return !truthy(scalar(a[0], ctx));
      case 'BLANK': return null;
      case 'ISBLANK': return blank(scalar(a[0], ctx));
      case 'ISNUMBER': { const v = scalar(a[0], ctx); return typeof v === 'number'; }
      case 'ISTEXT': { const v = scalar(a[0], ctx); return typeof v === 'string' && v !== ''; }
      case 'IFERROR': try { return scalar(a[0], ctx); } catch (e) { if (!(e instanceof DaxError)) throw e; return scalar(a[1], ctx); }
      case 'TRUE': return true;
      case 'FALSE': return false;
      case 'ABS': return Math.abs(numOf(scalar(a[0], ctx)));
      case 'ROUND': { const d = a[1] ? numOf(scalar(a[1], ctx)) : 0; const f = 10 ** d; return Math.round(numOf(scalar(a[0], ctx)) * f) / f; }
      case 'INT': return Math.floor(numOf(scalar(a[0], ctx)));
      case 'SQRT': return Math.sqrt(numOf(scalar(a[0], ctx)));
      case 'POWER': return numOf(scalar(a[0], ctx)) ** numOf(scalar(a[1], ctx));
      case 'MOD': { const x = numOf(scalar(a[0], ctx)); const y = numOf(scalar(a[1], ctx)); return x - y * Math.floor(x / y); }
      case 'CONCATENATE': return a.map((x) => scalar(x, ctx) ?? '').join('');
      case 'LEFT': return String(scalar(a[0], ctx) ?? '').slice(0, a[1] ? numOf(scalar(a[1], ctx)) : 1);
      case 'RIGHT': { const s = String(scalar(a[0], ctx) ?? ''); const n = a[1] ? numOf(scalar(a[1], ctx)) : 1; return n ? s.slice(-n) : ''; }
      case 'UPPER': return String(scalar(a[0], ctx) ?? '').toUpperCase();
      case 'LOWER': return String(scalar(a[0], ctx) ?? '').toLowerCase();
      case 'LEN': return String(scalar(a[0], ctx) ?? '').length;
      case 'YEAR': case 'MONTH': case 'DAY': {
        const v = scalar(a[0], ctx);
        const d = typeof v === 'number' ? new Date(Date.UTC(1899, 11, 30) + Math.round(v * 86400000)) : new Date(String(v));
        if (Number.isNaN(d.getTime())) fail('notDate', String(v));
        return node.fn === 'YEAR' ? d.getUTCFullYear() : node.fn === 'MONTH' ? d.getUTCMonth() + 1 : d.getUTCDate();
      }
      default: return fail('noFunction', node.fn);
    }
  }

  return {
    table,
    /**
     * A measure's value where the given members filter the model: `filters` = [[table, column, value], …]
     * (several values of one column: any of them).
     */
    measureValue(name, filters = []) {
      const f = new Map();
      const byCol = new Map();
      for (const [t, c, v] of filters) { const key = `${U(t)}|${U(c)}`; if (!byCol.has(key)) byCol.set(key, { t, c, vals: [] }); byCol.get(key).vals.push(v); }
      for (const { t, c, vals } of byCol.values()) { if (vals.some((v) => /^all$/i.test(String(v)))) continue; entry(f, table(t).name).cols.set(U(c), (x) => vals.some((v) => same(x, v))); }
      const v = measure(name, { filters: f, row: null, vars: new Map() });
      if (v === undefined) fail('noMeasure', name);
      return v;
    },
    /** A formula on its own (no measure name), in a filter context as above. */
    evaluate(text, filters = []) {
      const f = new Map();
      for (const [t, c, v] of filters) entry(f, table(t).name).cols.set(U(c), (x) => same(x, v));
      return scalarOf(evalNode(treeOf(text), { filters: f, row: null, vars: new Map() }));
    },
    hasMeasure: (name) => measureList.some((m) => U(m.name) === U(name)),
  };
}

/** Checks a formula: null when it reads, else the error's message key. */
export function checkDax(text) {
  try { parseDax(text); return null; } catch (e) { return e instanceof DaxError ? e.message : String(e?.message ?? e); }
}
