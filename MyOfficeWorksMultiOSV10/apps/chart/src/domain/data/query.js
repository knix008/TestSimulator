// Get & Transform (queries) for the data editor: a source (text / CSV, JSON, XML, a web page's tables, another sheet's
// range, another query) and a list of steps that shape it — headers, columns, types, filters, sorting, duplicates,
// replacing, splitting, custom columns, grouping, merging and appending queries, unpivoting, pivoting, transposing,
// filling down, keeping rows and an index. A query is plain data, so it can be saved and refreshed. No DOM.
//   book.queries: [{ id, name, source: { kind, text?, url?, sheet?, range?, query? }, steps: [{ op, … }], load: { sheet } | null }]
import { cellText, columnLetter, parseNumber, parseDate } from './table.js';
import { evaluate, parseRange } from './formula.js';
import { parseXml, localName } from './xml.js';

export const STEP_OPS = ['promoteHeaders', 'demoteHeaders', 'removeColumns', 'keepColumns', 'renameColumn', 'reorderColumns', 'changeType', 'filterRows', 'sortRows', 'removeDuplicates', 'removeBlankRows', 'replaceValues',
  'splitColumn', 'mergeColumns', 'addColumn', 'addIndex', 'groupBy', 'mergeQueries', 'appendQueries', 'unpivot', 'pivot', 'transpose', 'fillDown', 'fillUp', 'keepTop', 'keepBottom', 'removeTop', 'trim', 'upper', 'lower'];
export const TYPES = ['any', 'number', 'whole', 'text', 'date', 'boolean'];
export const FILTER_OPS = ['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'contains', 'notContains', 'begins', 'ends', 'blank', 'notBlank'];
export const AGGS = ['sum', 'count', 'average', 'min', 'max', 'countDistinct', 'all'];

// ───────────────────────── sources

/** Splits delimited text (CSV / TSV / semicolons / pipes; the delimiter found when not given), quotes kept. */
export function parseDelimited(text, delimiter = null) {
  const src = String(text ?? '').replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const d = delimiter ?? [',', '\t', ';', '|'].map((x) => [x, first.split(x).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) { if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"' && cell === '') { q = true; continue; }
    if (ch === d) { row.push(cell); cell = ''; continue; }
    if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; continue; }
    cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((v) => v !== ''));
}
/** JSON → rows: an array of objects (keys become columns, nested objects flattened as a.b), or of arrays. */
export function parseJsonRows(text) {
  let data = typeof text === 'string' ? JSON.parse(text) : text;
  if (data && !Array.isArray(data)) { const arr = Object.values(data).find(Array.isArray); data = arr ?? [data]; }
  if (!Array.isArray(data) || !data.length) return [];
  if (Array.isArray(data[0])) return data.map((r) => r.map((v) => (v == null ? '' : v)));
  const flat = (o, prefix = '', out = {}) => { for (const [k, v] of Object.entries(o ?? {})) { const key = prefix ? `${prefix}.${k}` : k; if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, key, out); else out[key] = Array.isArray(v) ? v.join(', ') : v; } return out; };
  const objs = data.map((o) => (o && typeof o === 'object' ? flat(o) : { value: o }));
  const keys = [...new Set(objs.flatMap((o) => Object.keys(o)))];
  return [keys, ...objs.map((o) => keys.map((k) => o[k] ?? ''))];
}
/** XML → rows: the most repeated element's children (and attributes) become the columns. */
export function parseXmlRows(text) {
  const root = parseXml(text);
  const count = new Map();
  const walk = (n, depth) => { for (const c of n.children ?? []) if (c.name) { const k = `${depth}:${localName(c.name)}`; count.set(k, (count.get(k) ?? 0) + 1); walk(c, depth + 1); } };
  walk(root, 0);
  const best = [...count].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1] || Number(a[0].split(':')[0]) - Number(b[0].split(':')[0]))[0];
  if (!best) return [];
  const name = best[0].split(':')[1];
  const items = [];
  const find = (n) => { for (const c of n.children ?? []) if (c.name) { if (localName(c.name) === name) items.push(c); else find(c); } };
  find(root);
  const textOf = (n) => (n.text != null ? n.text : (n.children ?? []).map(textOf).join(''));
  const objs = items.map((it) => { const o = {}; for (const [k, v] of Object.entries(it.attrs ?? {})) o[`@${localName(k)}`] = v; for (const c of it.children ?? []) if (c.name) o[localName(c.name)] = textOf(c).trim(); if (!Object.keys(o).length) o[name] = textOf(it).trim(); return o; });
  const keys = [...new Set(objs.flatMap((o) => Object.keys(o)))];
  return [keys, ...objs.map((o) => keys.map((k) => o[k] ?? ''))];
}
/** The tables of an HTML page: [{ name, rows }]. */
export function htmlTables(html) {
  const root = parseXml(html, { html: true });
  const out = [];
  const textOf = (n) => (n.text != null ? n.text : (n.children ?? []).map(textOf).join(''));
  const walk = (n) => {
    for (const c of n.children ?? []) {
      if (!c.name) continue;
      if (c.name === 'table') {
        const rows = [];
        const rowsOf = (t) => { for (const x of t.children ?? []) { if (!x.name) continue; if (x.name === 'tr') rows.push((x.children ?? []).filter((d) => d.name === 'td' || d.name === 'th').map((d) => textOf(d).replace(/\s+/g, ' ').trim())); else if (['thead', 'tbody', 'tfoot'].includes(x.name)) rowsOf(x); } };
        rowsOf(c);
        if (rows.length) out.push({ name: `Table ${out.length + 1}`, rows });
      } else walk(c);
    }
  };
  walk(root);
  return out;
}

// ───────────────────────── a table being shaped

/** Rows (first row = names) → { names, rows }. */
const toTable = (rows, headers = true) => {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const pad = (r) => Array.from({ length: width }, (_, i) => r[i] ?? '');
  if (!headers) return { names: Array.from({ length: width }, (_, i) => `Column${i + 1}`), rows: rows.map(pad) };
  const [head = [], ...body] = rows;
  return { names: uniqueNames(pad(head).map((v, i) => cellText(v ?? null) || `Column${i + 1}`)), rows: body.map(pad) };
};
function uniqueNames(names) { const seen = new Map(); return names.map((n) => { const k = n.toLowerCase(); const c = seen.get(k) ?? 0; seen.set(k, c + 1); return c ? `${n}_${c}` : n; }); }
const col = (t, name) => { const i = t.names.findIndex((n) => n.toLowerCase() === String(name).toLowerCase()); if (i < 0) throw new Error(`column:${name}`); return i; };
const typed = (v, type) => {
  if (v == null || v === '') return type === 'text' ? '' : null;
  switch (type) {
    case 'number': { const n = typeof v === 'number' ? v : parseNumber(String(v)); return n ?? null; }
    case 'whole': { const n = typeof v === 'number' ? v : parseNumber(String(v)); return n == null ? null : Math.round(n); }
    case 'text': return cellText(v);
    case 'date': { if (typeof v === 'number') return v; const d = parseDate(String(v)); return d == null ? null : d / 86400000 + 25569; }
    case 'boolean': return typeof v === 'boolean' ? v : /^(true|1|yes|y|예|참)$/i.test(String(v).trim());
    default: return v;
  }
};
const numberOf = (v) => (typeof v === 'number' ? v : parseNumber(String(v ?? '')));
function test(v, op, value) {
  const s = cellText(v ?? null).toLowerCase(); const w = String(value ?? '').toLowerCase();
  const a = numberOf(v); const b = numberOf(value);
  const both = a != null && b != null && s !== '' && w !== '';
  switch (op) {
    case 'eq': return both ? a === b : s === w;
    case 'ne': return both ? a !== b : s !== w;
    case 'gt': return both ? a > b : s > w;
    case 'ge': return both ? a >= b : s >= w;
    case 'lt': return both ? a < b : s < w;
    case 'le': return both ? a <= b : s <= w;
    case 'contains': return s.includes(w);
    case 'notContains': return !s.includes(w);
    case 'begins': return s.startsWith(w);
    case 'ends': return s.endsWith(w);
    case 'blank': return s === '';
    case 'notBlank': return s !== '';
    default: return true;
  }
}
function aggregate(list, agg) {
  const xs = list.map(numberOf).filter((x) => x != null);
  switch (agg) {
    case 'count': return list.filter((v) => v != null && v !== '').length;
    case 'countDistinct': return new Set(list.map((v) => cellText(v ?? null))).size;
    case 'average': return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    case 'min': return xs.length ? Math.min(...xs) : null;
    case 'max': return xs.length ? Math.max(...xs) : null;
    case 'all': return list.map((v) => cellText(v ?? null)).join(', ');
    default: return xs.reduce((a, b) => a + b, 0);
  }
}
/** A custom column's formula over a row: [Name] reads that column ("=[Price]*[Qty]"); the rest is a sheet formula. */
function rowFormula(t, formula, row) {
  let src = String(formula ?? '').trim();
  if (!src.startsWith('=')) src = `=${src}`;
  const refs = [];
  src = src.replace(/\[([^\]]+)\]/g, (_, name) => { refs.push(col(t, name)); return `${columnLetter(refs.length - 1)}1`; });
  const vals = refs.map((i) => row[i]);
  const v = evaluate(src, { get: (r, c) => (r === 0 ? vals[c] ?? null : null), bounds: () => ({ rows: 1, cols: refs.length }) });
  return v && v.error ? v.error : v;
}

/** Applies one step to a table; `queries` (name → table) for merge / append. */
export function applyStep(t, step, queries = {}) {
  const rows = t.rows;
  switch (step.op) {
    case 'promoteHeaders': return rows.length ? { names: uniqueNames(rows[0].map((v, i) => cellText(v ?? null) || `Column${i + 1}`)), rows: rows.slice(1) } : t;
    case 'demoteHeaders': return { names: t.names.map((_, i) => `Column${i + 1}`), rows: [t.names, ...rows] };
    case 'removeColumns': { const drop = new Set(step.columns.map((n) => col(t, n))); return { names: t.names.filter((_, i) => !drop.has(i)), rows: rows.map((r) => r.filter((_, i) => !drop.has(i))) }; }
    case 'keepColumns': case 'reorderColumns': { const keep = step.columns.map((n) => col(t, n)); return { names: keep.map((i) => t.names[i]), rows: rows.map((r) => keep.map((i) => r[i])) }; }
    case 'renameColumn': { const i = col(t, step.column); const names = [...t.names]; names[i] = String(step.name); return { names: uniqueNames(names), rows }; }
    case 'changeType': { const i = col(t, step.column); return { names: t.names, rows: rows.map((r) => r.map((v, k) => (k === i ? typed(v, step.type) : v))), types: { ...(t.types ?? {}), [t.names[i]]: step.type } }; }
    case 'filterRows': { const i = col(t, step.column); return { ...t, rows: rows.filter((r) => test(r[i], step.test ?? 'eq', step.value)) }; }
    case 'sortRows': {
      const keys = (step.keys ?? [{ column: step.column, desc: step.desc }]).map((k) => ({ i: col(t, k.column), desc: Boolean(k.desc) }));
      const coll = new Intl.Collator(undefined, { numeric: true });
      return { ...t, rows: [...rows].sort((a, b) => { for (const k of keys) { const x = a[k.i]; const y = b[k.i]; const nx = numberOf(x); const ny = numberOf(y); const d = nx != null && ny != null ? nx - ny : coll.compare(cellText(x ?? null), cellText(y ?? null)); if (d) return k.desc ? -d : d; } return 0; }) };
    }
    case 'removeDuplicates': { const idx = step.columns?.length ? step.columns.map((n) => col(t, n)) : t.names.map((_, i) => i); const seen = new Set(); return { ...t, rows: rows.filter((r) => { const k = JSON.stringify(idx.map((i) => cellText(r[i] ?? null))); if (seen.has(k)) return false; seen.add(k); return true; }) }; }
    case 'removeBlankRows': return { ...t, rows: rows.filter((r) => r.some((v) => v != null && v !== '')) };
    case 'replaceValues': { const idx = step.column ? [col(t, step.column)] : t.names.map((_, i) => i); const from = String(step.from ?? ''); return { ...t, rows: rows.map((r) => r.map((v, k) => (idx.includes(k) ? (step.whole ? (cellText(v ?? null) === from ? step.to : v) : typeof v === 'string' ? v.split(from).join(step.to ?? '') : cellText(v ?? null) === from ? step.to : v) : v))) }; }
    case 'splitColumn': {
      const i = col(t, step.column);
      const parts = rows.map((r) => cellText(r[i] ?? null).split(step.delimiter ?? ','));
      const n = Math.max(1, ...parts.map((p) => p.length));
      const names = [...t.names.slice(0, i), ...Array.from({ length: n }, (_, k) => `${t.names[i]}.${k + 1}`), ...t.names.slice(i + 1)];
      return { names: uniqueNames(names), rows: rows.map((r, j) => [...r.slice(0, i), ...Array.from({ length: n }, (_, k) => (parts[j][k] ?? '').trim()), ...r.slice(i + 1)]) };
    }
    case 'mergeColumns': { const idx = step.columns.map((n) => col(t, n)); const name = step.name || idx.map((i) => t.names[i]).join('.'); const keep = t.names.map((_, i) => i).filter((i) => !idx.includes(i)); return { names: uniqueNames([...keep.map((i) => t.names[i]), name]), rows: rows.map((r) => [...keep.map((i) => r[i]), idx.map((i) => cellText(r[i] ?? null)).join(step.separator ?? ' ')]) }; }
    case 'addColumn': return { names: uniqueNames([...t.names, step.name || 'Custom']), rows: rows.map((r) => [...r, rowFormula(t, step.formula, r)]) };
    case 'addIndex': return { names: uniqueNames([...t.names, step.name || 'Index']), rows: rows.map((r, i) => [...r, (step.from ?? 1) + i * (step.step ?? 1)]) };
    case 'groupBy': {
      const keys = step.keys.map((n) => col(t, n));
      const aggs = (step.aggs ?? []).map((a) => ({ ...a, i: a.agg === 'count' && !a.column ? -1 : col(t, a.column) }));
      const groups = new Map();
      for (const r of rows) { const k = JSON.stringify(keys.map((i) => cellText(r[i] ?? null))); if (!groups.has(k)) groups.set(k, { key: keys.map((i) => r[i]), rows: [] }); groups.get(k).rows.push(r); }
      return { names: uniqueNames([...keys.map((i) => t.names[i]), ...aggs.map((a) => a.name || `${a.agg} ${a.column ?? ''}`.trim())]), rows: [...groups.values()].map((g) => [...g.key, ...aggs.map((a) => (a.i < 0 ? g.rows.length : aggregate(g.rows.map((r) => r[a.i]), a.agg)))]) };
    }
    case 'mergeQueries': {
      const other = queries[String(step.query).toLowerCase()];
      if (!other) throw new Error(`query:${step.query}`);
      const li = col(t, step.left); const ri = col(other, step.right);
      const kind = step.kind ?? 'left';
      const extra = other.names.map((n, i) => (i === ri ? null : i)).filter((i) => i != null);
      const index = new Map();
      other.rows.forEach((r, k) => { const key = cellText(r[ri] ?? null).toLowerCase(); if (!index.has(key)) index.set(key, []); index.get(key).push(k); });
      const out = []; const used = new Set();
      for (const r of rows) {
        const hits = index.get(cellText(r[li] ?? null).toLowerCase()) ?? [];
        if (hits.length) for (const k of hits) { used.add(k); out.push([...r, ...extra.map((i) => other.rows[k][i])]); }
        else if (kind === 'left' || kind === 'full' || kind === 'leftAnti') out.push([...r, ...extra.map(() => null)]);
      }
      if (kind === 'full' || kind === 'right') other.rows.forEach((r, k) => { if (!used.has(k)) { const row = t.names.map(() => null); row[li] = r[ri]; out.push([...row, ...extra.map((i) => r[i])]); } });
      const names = uniqueNames([...t.names, ...extra.map((i) => `${step.query}.${other.names[i]}`)]);
      if (kind === 'inner') return { names, rows: out.filter((r) => index.has(cellText(r[li] ?? null).toLowerCase())) };
      if (kind === 'leftAnti') return { names: t.names, rows: out.filter((r) => !index.has(cellText(r[li] ?? null).toLowerCase())).map((r) => r.slice(0, t.names.length)) };
      return { names, rows: out };
    }
    case 'appendQueries': {
      const others = (step.queries ?? [step.query]).map((q) => { const o = queries[String(q).toLowerCase()]; if (!o) throw new Error(`query:${q}`); return o; });
      const names = [...t.names]; for (const o of others) for (const n of o.names) if (!names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
      const align = (tb) => tb.rows.map((r) => names.map((n) => { const i = tb.names.findIndex((x) => x.toLowerCase() === n.toLowerCase()); return i >= 0 ? r[i] : null; }));
      return { names, rows: [...align(t), ...others.flatMap(align)] };
    }
    case 'unpivot': {
      // `others`: the columns listed stay, every other one is unpivoted.
      const listed = step.columns.map((n) => col(t, n));
      const idx = step.others ? t.names.map((_, i) => i).filter((i) => !listed.includes(i)) : listed;
      const keep = t.names.map((_, i) => i).filter((i) => !idx.includes(i));
      return { names: uniqueNames([...keep.map((i) => t.names[i]), step.attribute || 'Attribute', step.value || 'Value']), rows: rows.flatMap((r) => idx.filter((i) => r[i] != null && r[i] !== '').map((i) => [...keep.map((k) => r[k]), t.names[i], r[i]])) };
    }
    case 'pivot': {
      const pi = col(t, step.column); const vi = col(t, step.values);
      const keep = t.names.map((_, i) => i).filter((i) => i !== pi && i !== vi);
      const heads = [...new Set(rows.map((r) => cellText(r[pi] ?? null)))];
      const groups = new Map();
      for (const r of rows) { const k = JSON.stringify(keep.map((i) => cellText(r[i] ?? null))); if (!groups.has(k)) groups.set(k, { key: keep.map((i) => r[i]), cells: new Map() }); const g = groups.get(k); const h = cellText(r[pi] ?? null); if (!g.cells.has(h)) g.cells.set(h, []); g.cells.get(h).push(r[vi]); }
      return { names: uniqueNames([...keep.map((i) => t.names[i]), ...heads]), rows: [...groups.values()].map((g) => [...g.key, ...heads.map((h) => (g.cells.has(h) ? aggregate(g.cells.get(h), step.agg ?? 'sum') : null))]) };
    }
    case 'transpose': { const all = [t.names, ...rows]; const w = t.names.length; const tr = Array.from({ length: w }, (_, i) => all.map((r) => r[i])); return { names: uniqueNames(tr.length ? tr[0].map((v, i) => cellText(v ?? null) || `Column${i + 1}`) : []), rows: tr.slice(1) }; }
    case 'fillDown': case 'fillUp': {
      const idx = (step.columns ?? [step.column]).map((n) => col(t, n));
      const out = rows.map((r) => [...r]);
      const order = step.op === 'fillDown' ? out : [...out].reverse();
      const last = {};
      for (const r of order) for (const i of idx) { if (r[i] == null || r[i] === '') r[i] = last[i] ?? r[i]; else last[i] = r[i]; }
      return { ...t, rows: out };
    }
    case 'keepTop': return { ...t, rows: rows.slice(0, Math.max(0, step.count ?? 10)) };
    case 'keepBottom': return { ...t, rows: rows.slice(-Math.max(0, step.count ?? 10)) };
    case 'removeTop': return { ...t, rows: rows.slice(Math.max(0, step.count ?? 1)) };
    case 'trim': case 'upper': case 'lower': { const idx = step.column ? [col(t, step.column)] : t.names.map((_, i) => i); const fn = { trim: (s) => s.trim(), upper: (s) => s.toUpperCase(), lower: (s) => s.toLowerCase() }[step.op]; return { ...t, rows: rows.map((r) => r.map((v, k) => (idx.includes(k) && typeof v === 'string' ? fn(v) : v))) }; }
    default: throw new Error(`step:${step.op}`);
  }
}

/**
 * Runs a query: its source read (`read(source)` gives text for 'text' / 'json' / 'xml' / 'web' sources, `sheet(name, range)`
 * the rows of a range) and each step applied. Returns { names, rows } or { error, step }.
 */
export function runQuery(query, { read = () => null, sheet = () => null, queries = [] } = {}, upTo = Infinity, seen = new Set()) {
  try {
    if (seen.has(query.name)) return { error: 'cycle' };
    const nextSeen = new Set([...seen, query.name]);
    const src = query.source ?? {};
    let rows;
    let headers = true;
    switch (src.kind) {
      case 'text': case 'csv': rows = parseDelimited(src.text ?? read(src) ?? '', src.delimiter ?? null); break;
      case 'json': rows = parseJsonRows(src.text ?? read(src) ?? '[]'); break;
      case 'xml': rows = parseXmlRows(src.text ?? read(src) ?? '<r/>'); break;
      case 'web': {
        const body = read(src);
        if (body == null) return { error: 'loading' };
        const trimmed = String(body).trim();
        if (trimmed.startsWith('[') || trimmed.startsWith('{')) rows = parseJsonRows(trimmed);
        else if (trimmed.startsWith('<') && !/<table/i.test(trimmed) && /^<\?xml|^<[a-z]/i.test(trimmed) && !/<html/i.test(trimmed)) rows = parseXmlRows(trimmed);
        else if (/<table/i.test(trimmed)) { const tables = htmlTables(trimmed); rows = (tables[src.table ?? 0] ?? tables[0])?.rows ?? []; }
        else rows = parseDelimited(trimmed);
        break;
      }
      case 'sheet': rows = sheet(src.sheet, src.range) ?? []; break;
      case 'query': {
        const other = queries.find((q) => q.name.toLowerCase() === String(src.query).toLowerCase());
        if (!other) return { error: 'noQuery' };
        const r = runQuery(other, { read, sheet, queries }, Infinity, nextSeen);
        if (r.error) return r;
        rows = [r.names, ...r.rows];
        break;
      }
      default: return { error: 'noSource' };
    }
    if (src.headers === false) headers = false;
    let t = toTable(rows.map((r) => r.map((v) => (typeof v === 'string' && src.kind !== 'sheet' ? autoValue(v) : v))), headers);
    const others = {};
    const needs = (query.steps ?? []).flatMap((s) => (s.op === 'mergeQueries' ? [s.query] : s.op === 'appendQueries' ? (s.queries ?? [s.query]) : []));
    for (const name of needs) {
      const q = queries.find((x) => x.name.toLowerCase() === String(name).toLowerCase());
      if (!q) return { error: 'noQuery', name };
      const r = runQuery(q, { read, sheet, queries }, Infinity, nextSeen);
      if (r.error) return r;
      others[String(name).toLowerCase()] = r;
    }
    const steps = (query.steps ?? []).slice(0, upTo);
    for (let i = 0; i < steps.length; i++) {
      try { t = applyStep(t, steps[i], others); } catch (e) { return { error: String(e.message ?? e), step: i }; }
    }
    return { names: t.names, rows: t.rows };
  } catch (e) { return { error: String(e?.message ?? e) }; }
}
/** Text that reads as a number becomes one (sources other than sheets). */
const autoValue = (v) => { const s = v.trim(); if (s === '') return ''; if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return Number(s); if (/^(true|false)$/i.test(s)) return s.toLowerCase() === 'true'; return v; };
/** A range text of a sheet as rows (the caller reads the cells). */
export const rangeBox = (text) => { const b = parseRange(String(text ?? '').replace(/\$/g, '').trim()); return b ? { r0: b.r0, c0: b.c0, r1: b.r1, c1: b.c1 } : null; };
/** A new query's id. */
export const queryId = () => `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
