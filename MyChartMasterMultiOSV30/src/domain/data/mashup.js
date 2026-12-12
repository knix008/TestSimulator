// Queries in the shape other spreadsheet programs keep them (MS-QDEFF): the "data mashup" — a binary package in a
// custom XML part that holds every query as a formula of the query language (a `section` of `shared` names, each a
// `let … in …` of steps). Writing turns this program's queries (a source and steps, see query.js) into that
// language; reading parses it back, step by step, into queries this program runs. A step it has no counterpart for
// stops the conversion there: the query keeps the steps before it and the original formula, which is written back
// unchanged, so another program still runs the whole query. No DOM.
import { cellText } from './table.js';
import { parseDelimited, parseJsonRows, parseXmlRows } from './query.js';
import { readZip, writeZip, zipText } from './zip.js';

export const MASHUP_NS = 'http://schemas.microsoft.com/DataMashup';

// ───────────────────────── this program's queries → the query language

/** A name as an identifier: plain when it can be, #"…" otherwise. */
export function mName(name) {
  const s = String(name ?? '');
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(s) && !KEYWORDS.has(s) ? s : `#"${s.replace(/"/g, '""')}"`;
}
const KEYWORDS = new Set(['and', 'as', 'each', 'else', 'error', 'false', 'if', 'in', 'is', 'let', 'meta', 'not', 'null', 'or', 'otherwise', 'section', 'shared', 'then', 'true', 'try', 'type']);
const str = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
const lit = (v) => (v == null || v === '' ? (v === '' ? '""' : 'null') : typeof v === 'number' ? (Number.isFinite(v) ? String(v) : 'null') : typeof v === 'boolean' ? String(v) : str(v));
const list = (xs, f = str) => `{${xs.map(f).join(', ')}}`;
/** A typed-in filter value: a number when it reads as one. */
const valueLit = (v) => { const s = String(v ?? '').trim(); return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? String(Number(s)) : str(v ?? ''); };
const TYPE_M = { any: 'type any', number: 'type number', whole: 'Int64.Type', text: 'type text', date: 'type date', boolean: 'type logical' };
const AGG_M = { sum: 'List.Sum', average: 'List.Average', min: 'List.Min', max: 'List.Max' };
const JOIN_M = { left: 'JoinKind.LeftOuter', inner: 'JoinKind.Inner', full: 'JoinKind.FullOuter', right: 'JoinKind.RightOuter', leftAnti: 'JoinKind.LeftAnti' };
const FILTER_M = { eq: '=', ne: '<>', gt: '>', ge: '>=', lt: '<', le: '<=' };
const field = (c) => { const s = String(c); return /^[A-Za-z_][A-Za-z0-9_]*( [A-Za-z0-9_]+)*$/.test(s) && !KEYWORDS.has(s) ? `[${s}]` : `[#"${s.replace(/"/g, '""')}"]`; };

/** The rows of an inline source (text the query holds) as a table literal. */
function inlineRows(src) {
  if (src.kind === 'json') return parseJsonRows(src.text ?? '[]');
  if (src.kind === 'xml') return parseXmlRows(src.text ?? '<r/>');
  return parseDelimited(src.text ?? '', src.delimiter ?? null).map((r) => r.map((v) => { const s = v.trim(); return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? Number(s) : v; }));
}

/**
 * One query as a `let` expression. `sourceName(query)` gives the workbook name a sheet range is read through (the
 * writer adds it as a defined name). Returns the formula text.
 */
export function queryToM(q, { sourceName = () => null } = {}) {
  if (q.m && q.unsupported) return q.m;
  const lines = [];
  let prev = 'Source';
  const add = (name, expr) => { const id = mName(name); lines.push(`    ${id} = ${expr}`); prev = id; };
  const src = q.source ?? {};
  switch (src.kind) {
    case 'web': {
      const url = str(src.url ?? '');
      const ext = /\.([a-z]+)(?:[?#].*)?$/i.exec(src.url ?? '')?.[1]?.toLowerCase();
      if (ext === 'csv' || ext === 'txt') add('Source', `Csv.Document(Web.Contents(${url}))`);
      else if (ext === 'json') add('Source', `Table.FromRecords(Json.Document(Web.Contents(${url})))`);
      else if (ext === 'xml') add('Source', `Xml.Tables(Web.Contents(${url}))`);
      else add('Source', `Web.Page(Web.Contents(${url})){${Number(src.table) || 0}}[Data]`);
      // Web pages and records come with their column names; text comes as rows.
      if ((ext === 'csv' || ext === 'txt') && src.headers !== false) add('Promoted Headers', `Table.PromoteHeaders(${prev}, [PromoteAllScalars=true])`);
      break;
    }
    case 'sheet': {
      add('Source', `Excel.CurrentWorkbook(){[Name=${str(sourceName(q) ?? src.sheet ?? '')}]}[Content]`);
      if (src.headers !== false) add('Promoted Headers', `Table.PromoteHeaders(${prev}, [PromoteAllScalars=true])`);
      break;
    }
    case 'query': add('Source', mName(src.query)); break;
    default: {
      const rows = inlineRows(src);
      add('Source', `Table.FromRows({${rows.map((r) => list(r, lit)).join(', ')}})`);
      if (src.headers !== false) add('Promoted Headers', `Table.PromoteHeaders(${prev}, [PromoteAllScalars=true])`);
    }
  }
  const names = new Map();
  const stepName = (base) => { const n = (names.get(base) ?? 0) + 1; names.set(base, n); return n > 1 ? `${base}${n}` : base; };
  for (const s of q.steps ?? []) {
    const p = prev;
    const cols = (s.columns ?? []).map(String);
    switch (s.op) {
      case 'promoteHeaders': add(stepName('Promoted Headers'), `Table.PromoteHeaders(${p}, [PromoteAllScalars=true])`); break;
      case 'demoteHeaders': add(stepName('Demoted Headers'), `Table.DemoteHeaders(${p})`); break;
      case 'removeColumns': add(stepName('Removed Columns'), `Table.RemoveColumns(${p}, ${list(cols)})`); break;
      case 'keepColumns': add(stepName('Removed Other Columns'), `Table.SelectColumns(${p}, ${list(cols)})`); break;
      case 'reorderColumns': add(stepName('Reordered Columns'), `Table.ReorderColumns(${p}, ${list(cols)})`); break;
      case 'renameColumn': add(stepName('Renamed Columns'), `Table.RenameColumns(${p}, {{${str(s.column)}, ${str(s.name)}}})`); break;
      case 'changeType': add(stepName('Changed Type'), `Table.TransformColumnTypes(${p}, {{${str(s.column)}, ${TYPE_M[s.type] ?? 'type any'}}})`); break;
      case 'filterRows': {
        const f = field(s.column); const v = valueLit(s.value); const t = s.test ?? 'eq';
        const cond = FILTER_M[t] ? `${f} ${FILTER_M[t]} ${v}`
          : t === 'contains' ? `Text.Contains(Text.From(${f}), ${str(s.value)})` : t === 'notContains' ? `not Text.Contains(Text.From(${f}), ${str(s.value)})`
            : t === 'begins' ? `Text.StartsWith(Text.From(${f}), ${str(s.value)})` : t === 'ends' ? `Text.EndsWith(Text.From(${f}), ${str(s.value)})`
              : t === 'blank' ? `(${f} = null or ${f} = "")` : `(${f} <> null and ${f} <> "")`;
        add(stepName('Filtered Rows'), `Table.SelectRows(${p}, each ${cond})`);
        break;
      }
      case 'sortRows': {
        const keys = s.keys ?? [{ column: s.column, desc: s.desc }];
        add(stepName('Sorted Rows'), `Table.Sort(${p}, {${keys.map((k) => `{${str(k.column)}, Order.${k.desc ? 'Descending' : 'Ascending'}}`).join(', ')}})`);
        break;
      }
      case 'removeDuplicates': add(stepName('Removed Duplicates'), cols.length ? `Table.Distinct(${p}, ${list(cols)})` : `Table.Distinct(${p})`); break;
      case 'removeBlankRows': add(stepName('Removed Blank Rows'), `Table.SelectRows(${p}, each not List.IsEmpty(List.RemoveMatchingItems(Record.FieldValues(_), {"", null})))`); break;
      case 'replaceValues': add(stepName('Replaced Value'), `Table.ReplaceValue(${p}, ${lit(s.from ?? '')}, ${lit(s.to ?? '')}, Replacer.${s.whole ? 'ReplaceValue' : 'ReplaceText'}, ${s.column ? list([s.column]) : `Table.ColumnNames(${p})`})`); break;
      case 'splitColumn': add(stepName('Split Column by Delimiter'), `Table.SplitColumn(${p}, ${str(s.column)}, Splitter.SplitTextByDelimiter(${str(s.delimiter ?? ',')}, QuoteStyle.None))`); break;
      case 'mergeColumns': add(stepName('Merged Columns'), `Table.CombineColumns(Table.TransformColumnTypes(${p}, List.Transform(${list(cols)}, each {_, type text})), ${list(cols)}, Combiner.CombineTextByDelimiter(${str(s.separator ?? ' ')}, QuoteStyle.None), ${str(s.name || cols.join('.'))})`); break;
      case 'addColumn': add(stepName('Added Custom'), `Table.AddColumn(${p}, ${str(s.name || 'Custom')}, each ${String(s.formula ?? 'null').trim().replace(/^=/, '') || 'null'})`); break;
      case 'addIndex': add(stepName('Added Index'), `Table.AddIndexColumn(${p}, ${str(s.name || 'Index')}, ${Number(s.from ?? 1)}, ${Number(s.step ?? 1)}, Int64.Type)`); break;
      case 'groupBy': {
        const aggs = (s.aggs ?? []).map((a) => {
          const nm = str(a.name || `${a.agg} ${a.column ?? ''}`.trim());
          const c = a.column != null ? field(a.column) : '';
          const body = a.agg === 'count' ? (a.column ? `List.Count(List.RemoveNulls(${c}))` : 'Table.RowCount(_)')
            : a.agg === 'countDistinct' ? `List.Count(List.Distinct(${c}))` : a.agg === 'all' ? `Text.Combine(List.Transform(${c}, Text.From), ", ")` : `${AGG_M[a.agg] ?? 'List.Sum'}(${c})`;
          return `{${nm}, each ${body}}`;
        });
        add(stepName('Grouped Rows'), `Table.Group(${p}, ${list((s.keys ?? []).map(String))}, {${aggs.join(', ')}})`);
        break;
      }
      case 'mergeQueries': {
        const other = mName(s.query); const tag = str(s.query);
        add(stepName('Merged Queries'), `Table.NestedJoin(${p}, {${str(s.left)}}, ${other}, {${str(s.right)}}, ${tag}, ${JOIN_M[s.kind ?? 'left'] ?? 'JoinKind.LeftOuter'})`);
        if ((s.kind ?? 'left') !== 'leftAnti') {
          const others = `List.RemoveItems(Table.ColumnNames(${other}), {${str(s.right)}})`;
          add(stepName('Expanded'), `Table.ExpandTableColumn(${prev}, ${tag}, ${others}, List.Transform(${others}, each ${str(`${s.query}.`)} & _))`);
        } else add(stepName('Removed Join'), `Table.RemoveColumns(${prev}, {${tag}})`);
        break;
      }
      case 'appendQueries': add(stepName('Appended Query'), `Table.Combine({${[p, ...(s.queries ?? [s.query]).map(mName)].join(', ')}})`); break;
      case 'unpivot': add(stepName('Unpivoted Columns'), s.others ? `Table.UnpivotOtherColumns(${p}, ${list(cols)}, ${str(s.attribute || 'Attribute')}, ${str(s.value || 'Value')})` : `Table.Unpivot(${p}, ${list(cols)}, ${str(s.attribute || 'Attribute')}, ${str(s.value || 'Value')})`); break;
      case 'pivot': add(stepName('Pivoted Column'), `Table.Pivot(Table.TransformColumnTypes(${p}, {{${str(s.column)}, type text}}), List.Distinct(Table.Column(Table.TransformColumnTypes(${p}, {{${str(s.column)}, type text}}), ${str(s.column)})), ${str(s.column)}, ${str(s.values)}${s.agg === 'count' ? ', List.Count' : AGG_M[s.agg ?? 'sum'] ? `, ${AGG_M[s.agg ?? 'sum']}` : ''})`); break;
      case 'transpose': add(stepName('Transposed Table'), `Table.PromoteHeaders(Table.Transpose(Table.DemoteHeaders(${p})), [PromoteAllScalars=true])`); break;
      case 'fillDown': add(stepName('Filled Down'), `Table.FillDown(${p}, ${list((s.columns ?? [s.column]).map(String))})`); break;
      case 'fillUp': add(stepName('Filled Up'), `Table.FillUp(${p}, ${list((s.columns ?? [s.column]).map(String))})`); break;
      case 'keepTop': add(stepName('Kept First Rows'), `Table.FirstN(${p}, ${Number(s.count ?? 10)})`); break;
      case 'keepBottom': add(stepName('Kept Last Rows'), `Table.LastN(${p}, ${Number(s.count ?? 10)})`); break;
      case 'removeTop': add(stepName('Removed Top Rows'), `Table.Skip(${p}, ${Number(s.count ?? 1)})`); break;
      case 'trim': case 'upper': case 'lower': {
        const fn = { trim: 'Text.Trim', upper: 'Text.Upper', lower: 'Text.Lower' }[s.op];
        const each = `each if _ is text then ${fn}(_) else _`;
        add(stepName({ trim: 'Trimmed Text', upper: 'Uppercased Text', lower: 'Lowercased Text' }[s.op]), s.column ? `Table.TransformColumns(${p}, {{${str(s.column)}, ${each}}})` : `Table.TransformColumns(${p}, List.Transform(Table.ColumnNames(${p}), (n) => {n, ${each}}))`);
        break;
      }
      default: break;
    }
  }
  return `let\n${lines.join(',\n')}\nin\n    ${prev}`;
}

/** Every query as one section document (Section1.m). */
export function sectionText(queries, options = {}) {
  return `section Section1;\n${(queries ?? []).map((q) => `\nshared ${mName(q.name)} = ${queryToM(q, options)};`).join('\n')}\n`;
}

// ───────────────────────── the query language → this program's queries

/** Tokens of the query language: { k: 'str' | 'num' | 'id' | 'qid' | 'p', v, at, end }. */
function tokenize(src) {
  const out = []; let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (src.startsWith('/*', i)) { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue; }
    const at = i;
    if (ch === '"' || src.startsWith('#"', i)) {
      const quoted = ch === '#'; i += quoted ? 2 : 1; let s = '';
      while (i < src.length) { if (src[i] === '"') { if (src[i + 1] === '"') { s += '"'; i += 2; continue; } i++; break; } s += src[i++]; }
      out.push({ k: quoted ? 'qid' : 'str', v: s, at, end: i }); continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(0x[0-9a-f]+|(\d+\.?\d*|\.\d+)(e[-+]?\d+)?)/i.exec(src.slice(i));
      i += m[0].length; out.push({ k: 'num', v: Number(m[0]), at, end: i }); continue;
    }
    if (/[\p{L}_#]/u.test(ch)) {
      const m = /^#?[\p{L}_][\p{L}\p{N}_]*(\.[\p{L}_][\p{L}\p{N}_]*)*/u.exec(src.slice(i));
      if (m) { i += m[0].length; out.push({ k: 'id', v: m[0], at, end: i }); continue; }
    }
    const two = src.slice(i, i + 2);
    if (['<>', '<=', '>=', '=>', '..', '??'].includes(two)) { i += 2; out.push({ k: 'p', v: two, at, end: i }); continue; }
    if (src.startsWith('...', i)) { i += 3; out.push({ k: 'p', v: '...', at, end: i }); continue; }
    i++; out.push({ k: 'p', v: ch, at, end: i });
  }
  return out;
}

/** A small parser of the language: enough structure to read calls, lists, records, literals and `each`. */
function parser(src) {
  const toks = tokenize(src); let p = 0;
  const peek = (o = 0) => toks[p + o];
  const isP = (v, o = 0) => peek(o)?.k === 'p' && peek(o).v === v;
  const isId = (v, o = 0) => peek(o)?.k === 'id' && peek(o).v === v;
  const fail = (what) => { throw new Error(`m:${what}@${peek()?.at ?? src.length}`); };
  const eat = (v) => { if (!isP(v) && !isId(v)) fail(`expected ${v}`); return toks[p++]; };
  const textOf = (a, b) => src.slice(toks[a].at, toks[b - 1].end);
  // [Name] (a field of the row or of a record): no '=' or ',' before the closing bracket. Returns its name or null.
  const fieldAhead = () => {
    if (!isP('[')) return null;
    let k = 1;
    for (; peek(k) && !isP(']', k); k++) if (isP('=', k) || isP(',', k) || isP('[', k)) return null;
    if (!peek(k) || k === 1) return null;
    const raw = src.slice(toks[p].end, toks[p + k].at).trim();
    const q = /^#"((?:[^"]|"")*)"$/.exec(raw);
    p += k + 1;
    if (isP('?')) p++;
    return q ? q[1].replace(/""/g, '"') : raw;
  };
  const BIN = [['or'], ['and'], ['=', '<>', '<', '>', '<=', '>='], ['as', 'is'], ['&'], ['+', '-'], ['*', '/'], ['meta'], ['??']];
  function expr() {
    const start = p;
    if (isId('each')) { p++; const body = expr(); return { t: 'each', body, text: textOf(start, p) }; }
    if (isId('let')) {
      p++; const vars = [];
      while (!isId('in')) { const n = name(); eat('='); const s0 = p; const e = expr(); vars.push({ name: n, expr: e, text: textOf(s0, p) }); if (isP(',')) p++; else break; }
      eat('in'); const body = expr(); return { t: 'let', vars, body, text: textOf(start, p) };
    }
    if (isId('if')) { p++; expr(); eat('then'); expr(); eat('else'); expr(); return { t: 'raw', text: textOf(start, p) }; }
    if (isId('try')) { p++; expr(); if (isId('otherwise')) { p++; expr(); } return { t: 'raw', text: textOf(start, p) }; }
    if (isId('error')) { p++; expr(); return { t: 'raw', text: textOf(start, p) }; }
    // A function: (a, b) => body
    if (isP('(')) {
      let d = 0; let k = 0;
      for (; peek(k); k++) { if (isP('(', k)) d++; else if (isP(')', k)) { d--; if (!d) break; } }
      if (isP('=>', k + 1) || (isId('as', k + 1))) {
        p += k + 1; if (isId('as')) { p++; typeExpr(); }
        eat('=>'); expr(); return { t: 'raw', text: textOf(start, p) };
      }
    }
    return binary(0);
  }
  function binary(level) {
    if (level >= BIN.length) return unary();
    const start = p;
    let left = binary(level + 1);
    while (peek() && BIN[level].includes(peek().v) && (peek().k === 'p' || peek().k === 'id')) {
      const op = toks[p++].v;
      const right = op === 'as' || op === 'is' ? typeExpr() : binary(level + 1);
      left = { t: 'bin', op, a: left, b: right, text: textOf(start, p) };
    }
    return left;
  }
  function unary() {
    const start = p;
    if (isId('not') || isP('-') || isP('+')) { const op = toks[p++].v; const a = unary(); return { t: 'un', op, a, text: textOf(start, p) }; }
    return postfix(primary());
  }
  function typeExpr() {
    const start = p;
    if (isId('nullable')) p++;
    if (isP('{') || isP('[') || isP('(')) primary(); else if (isId('table') || isId('function') || isId('record') || isId('list')) { p++; if (isP('[') || isP('{') || isP('(')) primary(); } else primary();
    return { t: 'type', text: textOf(start, p) };
  }
  function primary() {
    const start = p; const tk = peek();
    if (!tk) fail('end');
    if (tk.k === 'str') { p++; return { t: 'str', v: tk.v, text: textOf(start, p) }; }
    if (tk.k === 'num') { p++; return { t: 'num', v: tk.v, text: textOf(start, p) }; }
    if (tk.k === 'qid') { p++; return { t: 'id', v: tk.v, text: textOf(start, p) }; }
    if (tk.k === 'id') {
      if (tk.v === 'true' || tk.v === 'false') { p++; return { t: 'bool', v: tk.v === 'true', text: tk.v }; }
      if (tk.v === 'null') { p++; return { t: 'null', text: 'null' }; }
      if (tk.v === 'type') { p++; const ty = typeExpr(); return { t: 'type', text: `type ${ty.text}` }; }
      p++; return { t: 'id', v: tk.v, text: textOf(start, p) };
    }
    if (isP('(')) { p++; const e = expr(); eat(')'); return { ...e, paren: true, text: textOf(start, p) }; }
    if (isP('{')) {
      p++; const items = [];
      while (!isP('}')) { const e = expr(); if (isP('..')) { p++; expr(); } items.push(e); if (isP(',')) p++; else break; }
      eat('}'); return { t: 'list', items, text: textOf(start, p) };
    }
    if (isP('[')) {
      const f = fieldAhead();
      if (f != null) return { t: 'field', of: null, name: f, text: textOf(start, p) };
      p++; const fields = [];
      while (!isP(']')) { const n = name(); eat('='); fields.push({ name: n, expr: expr() }); if (isP(',')) p++; else break; }
      eat(']'); return { t: 'record', fields, text: textOf(start, p) };
    }
    if (isP('@')) { p++; return primary(); }
    return fail(`token ${tk.v}`);
  }
  function postfix(e) {
    for (;;) {
      if (isP('(')) {
        p++; const args = [];
        while (!isP(')')) { args.push(expr()); if (isP(',')) p++; else break; }
        eat(')'); e = { t: 'call', fn: e, args, text: `${e.text}(${args.map((a) => a.text).join(', ')})` };
      } else if (isP('{')) {
        const s0 = p; p++; const key = expr(); eat('}'); if (isP('?')) p++;
        e = { t: 'item', of: e, key, text: e.text + textOf(s0, p) };
      } else if (isP('[')) {
        const s0 = p; const f = fieldAhead();
        if (f == null) return e;
        e = { t: 'field', of: e, name: f, text: e.text + textOf(s0, p) };
      } else return e;
    }
  }
  function name() { const tk = peek(); if (tk?.k === 'id' || tk?.k === 'qid') { p++; return tk.v; } return fail('name'); }
  function section() {
    const out = [];
    if (isId('section')) { p++; name(); eat(';'); }
    while (peek()) {
      if (isP('[')) { let d = 0; do { if (isP('[')) d++; if (isP(']')) d--; p++; } while (d && peek()); }
      if (isId('shared')) p++;
      const n = name(); eat('='); const s0 = p; const e = expr(); const text = textOf(s0, p); eat(';');
      out.push({ name: n, expr: e, text });
    }
    return out;
  }
  return { expr, section, done: () => p >= toks.length };
}

/** The `shared` names of a section document: [{ name, text, expr }]. */
export function parseSection(text) { return parser(String(text ?? '')).section(); }
/** One expression's structure (tests). */
export function parseM(text) { const ps = parser(String(text ?? '')); const e = ps.expr(); return e; }

const fnName = (e) => (e?.t === 'call' && e.fn.t === 'id' ? e.fn.v : null);
const strOf = (e) => (e?.t === 'str' ? e.v : null);
const numOf = (e) => (e?.t === 'num' ? e.v : e?.t === 'un' && e.op === '-' && e.a.t === 'num' ? -e.a.v : null);
const strList = (e) => (e?.t === 'list' && e.items.every((x) => x.t === 'str') ? e.items.map((x) => x.v) : null);
const valueOf = (e) => (e?.t === 'str' || e?.t === 'num' || e?.t === 'bool' ? e.v : e?.t === 'null' ? null : numOf(e));
const TYPE_BACK = { 'type number': 'number', 'Number.Type': 'number', 'type text': 'text', 'Text.Type': 'text', 'Int64.Type': 'whole', 'Int32.Type': 'whole', 'type date': 'date', 'Date.Type': 'date', 'type datetime': 'date', 'type logical': 'boolean', 'Logical.Type': 'boolean', 'type any': 'any', 'Currency.Type': 'number', 'Percentage.Type': 'number' };
const AGG_BACK = { 'List.Sum': 'sum', 'List.Average': 'average', 'List.Min': 'min', 'List.Max': 'max', 'List.Count': 'count' };
const JOIN_BACK = { 'JoinKind.LeftOuter': 'left', 'JoinKind.Inner': 'inner', 'JoinKind.FullOuter': 'full', 'JoinKind.RightOuter': 'right', 'JoinKind.LeftAnti': 'leftAnti' };
const FILTER_BACK = { '=': 'eq', '<>': 'ne', '>': 'gt', '>=': 'ge', '<': 'lt', '<=': 'le' };
const fieldName = (e) => (e?.t === 'field' && !e.of ? e.name : null);
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** The source of a query from its first step, or null. `rangeOf(name)` → { sheet, range } of a workbook name. */
function sourceOf(e, rangeOf) {
  const f = fnName(e);
  const web = (x) => (fnName(x) === 'Web.Contents' ? strOf(x.args[0]) : null);
  if (e?.t === 'id') return { source: { kind: 'query', query: e.v }, headers: true };
  if (e?.t === 'item' || e?.t === 'field') {
    // Web.Page(Web.Contents(url)){n}[Data]; Excel.CurrentWorkbook(){[Name="X"]}[Content]
    const inner = e.t === 'field' ? e.of : e;
    if (inner.t === 'item' && fnName(inner.of) === 'Web.Page') { const url = web(inner.of.args[0]); if (url != null) return { source: { kind: 'web', url, table: numOf(inner.key) ?? 0 }, headers: true }; }
    if (inner.t === 'item' && fnName(inner.of) === 'Excel.CurrentWorkbook' && inner.key.t === 'record') {
      const nm = strOf(inner.key.fields.find((x) => x.name === 'Name')?.expr);
      const at = nm != null ? rangeOf(nm) : null;
      if (at) return { source: { kind: 'sheet', sheet: at.sheet, range: at.range, headers: at.headers ?? false }, headers: at.headers ?? false };
    }
    return null;
  }
  if (f === 'Csv.Document') { const url = web(e.args[0]); if (url != null) return { source: { kind: 'web', url, headers: false }, headers: false }; const s = strOf(e.args[0]); if (s != null) return { source: { kind: 'csv', text: s, headers: false }, headers: false }; }
  if (f === 'Table.FromRecords' && fnName(e.args[0]) === 'Json.Document') { const url = web(e.args[0].args[0]); if (url != null) return { source: { kind: 'web', url }, headers: true }; const s = strOf(e.args[0].args[0]); if (s != null) return { source: { kind: 'json', text: s }, headers: true }; }
  if (f === 'Json.Document') { const url = web(e.args[0]); if (url != null) return { source: { kind: 'web', url }, headers: true }; const s = strOf(e.args[0]); if (s != null) return { source: { kind: 'json', text: s }, headers: true }; }
  if (f === 'Xml.Tables') { const url = web(e.args[0]); if (url != null) return { source: { kind: 'web', url }, headers: true }; }
  if (f === 'Web.Contents') { const url = web(e); if (url != null) return { source: { kind: 'web', url }, headers: true }; }
  if (f === 'Table.FromRows' || f === '#table') {
    const rowsE = f === '#table' ? e.args[1] : e.args[0];
    const colsE = f === '#table' ? e.args[0] : e.args[1];
    if (rowsE?.t !== 'list' || !rowsE.items.every((r) => r.t === 'list')) return null;
    const rows = rowsE.items.map((r) => r.items.map(valueOf));
    const cols = strList(colsE);
    if (cols) return { source: { kind: 'csv', text: [cols, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') }, headers: true };
    return { source: { kind: 'csv', text: rows.map((r) => r.map(csvCell).join(',')).join('\n'), headers: false }, headers: false };
  }
  return null;
}

/** One step's call → this program's steps (a list), or null when there is no counterpart. */
function stepsOf(e, prevName, next) {
  const f = fnName(e);
  if (!f) return null;
  const a = e.args;
  const onPrev = (x) => x?.t === 'id' && x.v === prevName;
  if (f === 'Table.PromoteHeaders' && fnName(a[0]) === 'Table.Transpose' && fnName(a[0].args[0]) === 'Table.DemoteHeaders' && onPrev(a[0].args[0].args[0])) return [{ op: 'transpose' }];
  // Pivot and merge columns make their columns text first (as this program writes them).
  if ((f === 'Table.Pivot' || f === 'Table.CombineColumns') && fnName(a[0]) === 'Table.TransformColumnTypes' && onPrev(a[0].args[0])) return stepsOf({ ...e, args: [a[0].args[0], ...a.slice(1)] }, prevName, next);
  if (f === 'Table.Combine') {
    if (a[0]?.t !== 'list') return null;
    const [first, ...rest] = a[0].items;
    if (!onPrev(first) || !rest.length || !rest.every((x) => x.t === 'id')) return null;
    return [{ op: 'appendQueries', queries: rest.map((x) => x.v) }];
  }
  if (!onPrev(a[0])) return null;
  switch (f) {
    case 'Table.PromoteHeaders': return [{ op: 'promoteHeaders' }];
    // Kept in memory once: the same table.
    case 'Table.Buffer': return [];
    case 'Table.DemoteHeaders': return [{ op: 'demoteHeaders' }];
    case 'Table.RemoveColumns': { const c = strList(a[1]) ?? (strOf(a[1]) != null ? [strOf(a[1])] : null); return c ? [{ op: 'removeColumns', columns: c }] : null; }
    case 'Table.SelectColumns': { const c = strList(a[1]); return c ? [{ op: 'keepColumns', columns: c }] : null; }
    case 'Table.ReorderColumns': { const c = strList(a[1]); return c ? [{ op: 'reorderColumns', columns: c }] : null; }
    case 'Table.RenameColumns': {
      const pairs = a[1]?.t === 'list' && a[1].items.every((x) => x.t === 'list') ? a[1].items : a[1]?.t === 'list' ? [a[1]] : null;
      if (!pairs || !pairs.every((x) => strList(x)?.length === 2)) return null;
      return pairs.map((x) => ({ op: 'renameColumn', column: x.items[0].v, name: x.items[1].v }));
    }
    case 'Table.TransformColumnTypes': {
      const pairs = a[1]?.t === 'list' && a[1].items.every((x) => x.t === 'list') ? a[1].items : a[1]?.t === 'list' ? [a[1]] : null;
      if (!pairs) return null;
      const out = [];
      for (const x of pairs) { const c = strOf(x.items[0]); const ty = TYPE_BACK[x.items[1]?.text?.replace(/\s+/g, ' ').trim()]; if (c == null || !ty) return null; out.push({ op: 'changeType', column: c, type: ty }); }
      return out;
    }
    case 'Table.SelectRows': {
      if (a[1]?.t !== 'each') return null;
      if (/^each\s+not\s+List\.IsEmpty\(\s*List\.RemoveMatchingItems\(\s*Record\.FieldValues\(\s*_\s*\)/.test(a[1].text)) return [{ op: 'removeBlankRows' }];
      // Conditions joined by `and` are filters one after another (a blank test of one column is one filter).
      const out = [];
      const walk = (x) => { const one = filterOf(x); if (one) { out.push(one); return true; } return x.t === 'bin' && x.op === 'and' && walk(x.a) && walk(x.b); };
      return walk(a[1].body) ? out : null;
    }
    case 'Table.Sort': {
      const items = a[1]?.t === 'list' ? (a[1].items.every((x) => x.t === 'list') ? a[1].items : [a[1]]) : strOf(a[1]) != null ? [{ t: 'list', items: [a[1]] }] : null;
      if (!items) return null;
      const keys = items.map((x) => ({ column: strOf(x.items[0]), desc: /Descending/.test(x.items[1]?.text ?? '') || numOf(x.items[1]) === 1 }));
      if (keys.some((k) => k.column == null)) return null;
      return [{ op: 'sortRows', keys }];
    }
    case 'Table.Distinct': { if (a.length < 2) return [{ op: 'removeDuplicates', columns: [] }]; const c = strList(a[1]) ?? (strOf(a[1]) != null ? [strOf(a[1])] : null); return c ? [{ op: 'removeDuplicates', columns: c }] : null; }
    case 'Table.ReplaceValue': {
      const whole = /ReplaceValue/.test(a[3]?.text ?? ''); const cols = strList(a[4]);
      const all = fnName(a[4]) === 'Table.ColumnNames';
      if (!cols && !all) return null;
      const base = { op: 'replaceValues', from: cellText(valueOf(a[1]) ?? ''), to: valueOf(a[2]) ?? '', whole };
      return all ? [{ ...base, column: null }] : cols.map((c) => ({ ...base, column: c }));
    }
    case 'Table.SplitColumn': {
      const c = strOf(a[1]); if (c == null || fnName(a[2]) !== 'Splitter.SplitTextByDelimiter') return null;
      return [{ op: 'splitColumn', column: c, delimiter: strOf(a[2].args[0]) ?? ',' }];
    }
    case 'Table.CombineColumns': {
      const c = strList(a[1]); if (!c || fnName(a[2]) !== 'Combiner.CombineTextByDelimiter') return null;
      return [{ op: 'mergeColumns', columns: c, separator: strOf(a[2].args[0]) ?? ' ', name: strOf(a[3]) ?? c.join('.') }];
    }
    case 'Table.AddColumn': { const nm = strOf(a[1]); if (nm == null || a[2]?.t !== 'each') return null; return [{ op: 'addColumn', name: nm, formula: a[2].body.text }]; }
    case 'Table.AddIndexColumn': { const nm = strOf(a[1]); if (nm == null) return null; return [{ op: 'addIndex', name: nm, from: numOf(a[2]) ?? 0, step: numOf(a[3]) ?? 1 }]; }
    case 'Table.Group': {
      const keys = strList(a[1]) ?? (strOf(a[1]) != null ? [strOf(a[1])] : null);
      const specs = a[2]?.t === 'list' ? (a[2].items.every((x) => x.t === 'list') ? a[2].items : [a[2]]) : null;
      if (!keys || !specs) return null;
      const aggs = [];
      for (const sp of specs) {
        const nm = strOf(sp.items[0]); const body = sp.items[1]?.t === 'each' ? sp.items[1].body : null;
        if (nm == null || !body) return null;
        const g = groupAgg(body);
        if (!g) return null;
        aggs.push({ name: nm, ...g });
      }
      return [{ op: 'groupBy', keys, aggs }];
    }
    case 'Table.NestedJoin': {
      const left = strList(a[1]) ?? [strOf(a[1])]; const right = strList(a[3]) ?? [strOf(a[3])];
      const other = a[2]?.t === 'id' ? a[2].v : null; const tag = strOf(a[4]);
      const kind = JOIN_BACK[a[5]?.text ?? 'JoinKind.Inner'] ?? (a.length < 6 ? 'inner' : null);
      if (!other || !kind || left.length !== 1 || right.length !== 1 || left[0] == null || right[0] == null) return null;
      // The joined column opened (all but the key) or dropped (anti join) right after.
      const n = next?.expr;
      if (kind === 'leftAnti' && fnName(n) === 'Table.RemoveColumns') return [{ op: 'mergeQueries', query: other, left: left[0], right: right[0], kind, consumes: 1 }];
      if (fnName(n) === 'Table.ExpandTableColumn' && strOf(n.args[1]) === tag) return [{ op: 'mergeQueries', query: other, left: left[0], right: right[0], kind, consumes: 1 }];
      return null;
    }
    case 'Table.Unpivot': { const c = strList(a[1]); return c ? [{ op: 'unpivot', columns: c, attribute: strOf(a[2]) ?? 'Attribute', value: strOf(a[3]) ?? 'Value' }] : null; }
    case 'Table.UnpivotOtherColumns': { const c = strList(a[1]); return c ? [{ op: 'unpivot', others: true, columns: c, attribute: strOf(a[2]) ?? 'Attribute', value: strOf(a[3]) ?? 'Value' }] : null; }
    case 'Table.Pivot': { const c = strOf(a[2]); const v = strOf(a[3]); if (c == null || v == null) return null; return [{ op: 'pivot', column: c, values: v, agg: a[4] ? AGG_BACK[a[4].text] ?? null : 'all' }].filter((x) => x.agg); }
    case 'Table.FillDown': case 'Table.FillUp': { const c = strList(a[1]); return c ? [{ op: f === 'Table.FillDown' ? 'fillDown' : 'fillUp', columns: c }] : null; }
    case 'Table.FirstN': { const n = numOf(a[1]); return n == null ? null : [{ op: 'keepTop', count: n }]; }
    case 'Table.LastN': { const n = numOf(a[1]); return n == null ? null : [{ op: 'keepBottom', count: n }]; }
    case 'Table.Skip': { const n = numOf(a[1]); return n == null ? null : [{ op: 'removeTop', count: n }]; }
    case 'Table.TransformColumns': {
      const op = (x) => (/Text\.Trim\b/.test(x) ? 'trim' : /Text\.Upper\b/.test(x) ? 'upper' : /Text\.Lower\b/.test(x) ? 'lower' : null);
      if (fnName(a[1]) === 'List.Transform' && fnName(a[1].args[0]) === 'Table.ColumnNames') { const o = op(a[1].text); return o ? [{ op: o, column: null }] : null; }
      const pairs = a[1]?.t === 'list' ? (a[1].items.every((x) => x.t === 'list') ? a[1].items : [a[1]]) : null;
      if (!pairs) return null;
      const out = [];
      for (const x of pairs) { const c = strOf(x.items[0]); const o = op(x.items[1]?.text ?? ''); if (c == null || !o || !/^(each\s+(if\s+_\s+is\s+text\s+then\s+)?)?Text\.(Trim|Upper|Lower)(\(_\))?(\s+else\s+_)?$/.test(x.items[1].text.trim())) return null; out.push({ op: o, column: c }); }
      return out;
    }
    default: return null;
  }
}
function filterOf(c) {
  const fmt = (x) => (x.t === 'str' ? x.v : x.t === 'num' ? String(x.v) : numOf(x) != null ? String(numOf(x)) : null);
  if (c.t === 'bin' && FILTER_BACK[c.op]) {
    const col = fieldName(c.a); const v = fmt(c.b);
    if (col != null && v != null) return { op: 'filterRows', column: col, test: FILTER_BACK[c.op], value: v };
    return null;
  }
  const textFn = (x) => { const f = fnName(x); if (!['Text.Contains', 'Text.StartsWith', 'Text.EndsWith'].includes(f)) return null; const arg = fnName(x.args[0]) === 'Text.From' ? x.args[0].args[0] : x.args[0]; const col = fieldName(arg); const v = strOf(x.args[1]); return col != null && v != null ? { f, col, v } : null; };
  const neg = c.t === 'un' && c.op === 'not';
  const t = textFn(neg ? c.a : c);
  if (t) return { op: 'filterRows', column: t.col, test: neg ? (t.f === 'Text.Contains' ? 'notContains' : null) : { 'Text.Contains': 'contains', 'Text.StartsWith': 'begins', 'Text.EndsWith': 'ends' }[t.f], value: t.v };
  // ([c] = null or [c] = "") / ([c] <> null and [c] <> "")
  const m = /^\(?\s*\[(.+?)\]\s*(=|<>)\s*null\s*(or|and)\s*\[\1\]\s*(=|<>)\s*""\s*\)?$/s.exec(c.text ?? '');
  if (m) return { op: 'filterRows', column: m[1], test: m[2] === '=' ? 'blank' : 'notBlank', value: '' };
  return null;
}
function groupAgg(body) {
  if (fnName(body) === 'Table.RowCount' && body.args[0]?.t === 'id' && body.args[0].v === '_') return { agg: 'count', column: null };
  const f = fnName(body);
  if (AGG_BACK[f] && f !== 'List.Count') { const c = fieldName(body.args[0]); return c != null ? { agg: AGG_BACK[f], column: c } : null; }
  if (f === 'List.Count') {
    const inner = body.args[0];
    if (fnName(inner) === 'List.Distinct') { const c = fieldName(inner.args[0]); return c != null ? { agg: 'countDistinct', column: c } : null; }
    if (fnName(inner) === 'List.RemoveNulls') { const c = fieldName(inner.args[0]); return c != null ? { agg: 'count', column: c } : null; }
    const c = fieldName(inner); return c != null ? { agg: 'count', column: c } : null;
  }
  if (f === 'Text.Combine' && fnName(body.args[0]) === 'List.Transform') { const c = fieldName(body.args[0].args[0]); return c != null ? { agg: 'all', column: c } : null; }
  return null;
}

/**
 * The section document's queries as this program's ({ id, name, source, steps, load: null, m, unsupported? }).
 * `rangeOf(name)` gives a workbook name's { sheet, range }. A query whose steps all convert runs here; otherwise
 * `unsupported` names the first step that does not, the steps before it are kept, and `m` is written back as it was.
 */
export function queriesFromSection(text, { rangeOf = () => null, id = (i) => `qm${i}` } = {}) {
  const out = [];
  parseSection(text).forEach((sh, i) => {
    const q = { id: id(i), name: sh.name, source: { kind: 'csv', text: '' }, steps: [], load: null, m: sh.text };
    const lets = sh.expr.t === 'let' ? sh.expr.vars : [{ name: 'Source', expr: sh.expr, text: sh.text }];
    const result = sh.expr.t === 'let' ? sh.expr.body : { t: 'id', v: 'Source' };
    const src = sourceOf(lets[0].expr, rangeOf);
    if (!src) { q.unsupported = lets[0].text.slice(0, 80); out.push(q); return; }
    q.source = src.source;
    let prev = lets[0].name;
    for (let k = 1; k < lets.length; k++) {
      const v = lets[k];
      let steps = stepsOf(v.expr, prev, lets[k + 1]);
      // The first step after a text source: its column names.
      if (steps?.length === 1 && steps[0].op === 'promoteHeaders' && k === 1 && q.source.headers === false && q.source.kind !== 'web') { delete q.source.headers; steps = []; }
      else if (steps?.length === 1 && steps[0].op === 'promoteHeaders' && k === 1 && q.source.kind === 'web' && q.source.headers === false) { delete q.source.headers; steps = []; }
      if (!steps) { q.unsupported = `${v.name}: ${fnName(v.expr) ?? v.text.slice(0, 60)}`; break; }
      const consumes = steps.find((s) => s.consumes)?.consumes ?? 0;
      for (const s of steps) delete s.consumes;
      q.steps.push(...steps);
      k += consumes;
      prev = lets[k].name;
    }
    if (!q.unsupported && !(result.t === 'id' && result.v === prev)) q.unsupported = `in ${result.text ?? ''}`.slice(0, 80);
    if (!q.unsupported) delete q.m;
    out.push(q);
  });
  return out;
}

// ───────────────────────── the binary package

const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0, true); return b; };
const concat = (parts) => { const n = parts.reduce((s, p) => s + p.length, 0); const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const utf8 = (s) => new TextEncoder().encode(s);
const BOM = new Uint8Array([0xef, 0xbb, 0xbf]);
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** A query's path in the package metadata (spaces and the like escaped as in a URL). */
const itemPath = (name) => `Section1/${encodeURIComponent(name).replace(/%2F/gi, '/')}`;

/** A random GUID (lower case). */
export function uuid() {
  const b = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(b); else b.forEach((_, i) => { b[i] = Math.floor(Math.random() * 256); });
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The package bytes (version, the parts zip, permissions, metadata, bindings) for a section document. */
export async function buildMashup(section, queries = []) {
  const parts = await writeZip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="text/xml" /><Default Extension="m" ContentType="application/x-ms-m" /></Types>' },
    { name: 'Config/Package.xml', data: '<?xml version="1.0" encoding="utf-8"?><Package xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"><Version>2.21.0.0</Version><MinVersion>2.21.0.0</MinVersion><Culture>en-US</Culture></Package>' },
    { name: 'Formulas/Section1.m', data: section },
  ]);
  const permissions = concat([BOM, utf8('<?xml version="1.0" encoding="utf-8"?><PermissionList xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"><CanEvaluateFuturePackages>false</CanEvaluateFuturePackages><FirewallEnabled>true</FirewallEnabled></PermissionList>')]);
  const entry = (type, value) => `<Entry Type="${type}" Value="${xmlEsc(value)}" />`;
  const items = queries.map((q) => `<Item><ItemLocation><ItemType>Formula</ItemType><ItemPath>${xmlEsc(itemPath(q.name))}</ItemPath></ItemLocation><StableEntries>${entry('IsPrivate', 'l0')}${entry('FillEnabled', 'l0')}${entry('FillObjectType', 'sConnectionOnly')}${entry('FillToDataModelEnabled', 'l0')}${entry('ResultType', 'sTable')}${entry('BufferNextRefresh', 'l1')}${entry('QueryID', `s${uuid()}`)}</StableEntries></Item>`).join('');
  const metaXml = concat([BOM, utf8(`<?xml version="1.0" encoding="utf-8"?><LocalPackageMetadataFile xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"><Items><Item><ItemLocation><ItemType>AllFormulas</ItemType><ItemPath /></ItemLocation><StableEntries /></Item>${items}</Items></LocalPackageMetadataFile>`)]);
  // No metadata content: an empty archive (its end record alone).
  const metaContent = new Uint8Array(22); new DataView(metaContent.buffer).setUint32(0, 0x06054b50, true);
  const metadata = concat([u32(0), u32(metaXml.length), metaXml, u32(metaContent.length), metaContent]);
  return concat([u32(0), u32(parts.length), parts, u32(permissions.length), permissions, u32(metadata.length), metadata, u32(0)]);
}

/** The section document of package bytes, or null. */
export async function readMashup(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 8 || dv.getUint32(0, true) !== 0) return null;
  const n = dv.getUint32(4, true);
  if (8 + n > bytes.length) return null;
  const files = await readZip(bytes.subarray(8, 8 + n));
  const name = [...files.keys()].find((k) => /^Formulas\/.+\.m$/i.test(k));
  return name ? zipText(files, name).replace(/^﻿/, '') : null;
}

/** The custom XML part that holds the package (UTF-16 with its byte order mark, as other programs write it). */
export function mashupPart(bytes) {
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const text = `<?xml version="1.0" encoding="utf-16"?><DataMashup xmlns="${MASHUP_NS}">${btoa(bin)}</DataMashup>`;
  const out = new Uint8Array(2 + text.length * 2);
  out[0] = 0xff; out[1] = 0xfe;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); out[2 + i * 2] = c & 0xff; out[3 + i * 2] = c >> 8; }
  return out;
}

/** The package bytes in a custom XML part's bytes (UTF-16 or UTF-8), or null when the part is something else. */
export function mashupFromPart(bytes) {
  let text;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes.subarray(2));
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(bytes.subarray(2));
  else text = new TextDecoder().decode(bytes).replace(/^﻿/, '');
  const m = /<DataMashup\b[^>]*>([\s\S]*?)<\/DataMashup>/.exec(text);
  if (!m) return null;
  const bin = atob(m[1].replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
