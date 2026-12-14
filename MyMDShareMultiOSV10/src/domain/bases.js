// Bases: notes shown as a database. A .base file (YAML) holds a filter and one or more views; each view
// is a table, cards or a list of the notes the filter finds, with chosen columns, a sort and a grouping.
//
//   filter: "tag:#cooking"          # the search syntax of the search pane; empty = every note
//   views:
//     - name: "Table"
//       type: "table"               # table | cards | list
//       filter: "path:Recipes"      # more conditions for this view only
//       columns: ["file.name", "time", "servings", "tags"]
//       sort: "time"                # a column; "-time" sorts down
//       group: "status"             # a column to group rows by (optional)
//       limit: 0                    # 0 = all
//       summaries: { time: "average" }  # a row under the table: count, sum, average, min, max …
//   formulas:
//     per_person: "round(time / servings, 1)"   # a column formula.per_person (domain/formula.js)
//
// Columns are note properties (front matter keys), or file.name, file.folder, file.ext, file.size,
// file.mtime, file.ctime, file.tags, file.links, file.backlinks and file.tasks.
// A ```base``` code block holds the same YAML and shows its first view inside a note.
import { parseYaml } from './frontmatter.js';
import { searchFiles } from './search.js';
import { basename, dirname, extname, stem } from './paths.js';
import { evalFormula, parseFormula, SUMMARIES, summarize } from './formula.js';

export { SUMMARIES, summarize };

export const VIEW_TYPES = ['table', 'cards', 'list'];
export const FILE_COLUMNS = ['file.name', 'file.folder', 'file.ext', 'file.size', 'file.mtime', 'file.ctime', 'file.tags', 'file.links', 'file.backlinks', 'file.tasks'];
const DEFAULT_COLUMNS = ['file.name', 'file.tags', 'file.mtime'];

const str = (v) => (v == null ? '' : String(v));

function cleanView(v, k) {
  const view = v && typeof v === 'object' ? v : {};
  const columns = Array.isArray(view.columns) ? view.columns.map(str).filter(Boolean) : typeof view.columns === 'string' ? view.columns.split(',').map((c) => c.trim()).filter(Boolean) : [];
  return {
    name: str(view.name) || `View ${k + 1}`,
    type: VIEW_TYPES.includes(view.type) ? view.type : 'table',
    filter: str(view.filter),
    columns: columns.length ? [...new Set(columns)] : [...DEFAULT_COLUMNS],
    sort: str(view.sort),
    group: str(view.group),
    limit: Math.max(0, Number(view.limit) || 0),
    widths: view.widths && typeof view.widths === 'object' && !Array.isArray(view.widths) ? Object.fromEntries(Object.entries(view.widths).filter(([, w]) => Number(w) > 0).map(([c, w]) => [c, Math.round(Number(w))])) : {},
    summaries: view.summaries && typeof view.summaries === 'object' && !Array.isArray(view.summaries) ? Object.fromEntries(Object.entries(view.summaries).map(([c, s]) => [c, str(s)]).filter(([, s]) => SUMMARIES.includes(s))) : {},
  };
}

/** A .base file (or a ```base``` block) as { filter, views: [view] } with every field filled in. */
export function parseBase(text) {
  let data = {};
  try { data = parseYaml(String(text ?? '')) ?? {}; } catch { data = {}; }
  if (typeof data !== 'object' || Array.isArray(data)) data = {};
  const views = (Array.isArray(data.views) ? data.views : []).map(cleanView);
  const formulas = data.formulas && typeof data.formulas === 'object' && !Array.isArray(data.formulas) ? Object.fromEntries(Object.entries(data.formulas).map(([k, v]) => [k.trim(), str(v)]).filter(([k]) => /^[\p{L}_][\p{L}\p{N}_-]*$/u.test(k))) : {};
  return { filter: str(data.filter), formulas, views: views.length ? views : [cleanView({ name: '', type: 'table' }, 0)] };
}

const q = (s) => JSON.stringify(String(s));

/** The base as YAML (strings quoted; empty fields left out). */
export function stringifyBase(base) {
  const out = [`filter: ${q(base.filter ?? '')}`];
  const formulas = Object.entries(base.formulas ?? {});
  if (formulas.length) out.push('formulas:', ...formulas.map(([k, v]) => `  ${q(k)}: ${q(v)}`));
  out.push('views:');
  for (const v of base.views ?? []) {
    out.push(`  - name: ${q(v.name)}`, `    type: ${q(v.type)}`);
    if (v.filter) out.push(`    filter: ${q(v.filter)}`);
    out.push(`    columns: [${(v.columns ?? []).map(q).join(', ')}]`);
    if (v.sort) out.push(`    sort: ${q(v.sort)}`);
    if (v.group) out.push(`    group: ${q(v.group)}`);
    if (v.limit) out.push(`    limit: ${Number(v.limit)}`);
    const widths = Object.entries(v.widths ?? {});
    if (widths.length) out.push('    widths:', ...widths.map(([c, w]) => `      ${q(c)}: ${w}`));
    const sums = Object.entries(v.summaries ?? {});
    if (sums.length) out.push('    summaries:', ...sums.map(([c, s]) => `      ${q(c)}: ${q(s)}`));
  }
  return `${out.join('\n')}\n`;
}

const parsed = new Map();
function compiled(src) {
  if (!parsed.has(src)) {
    let tree;
    try { tree = parseFormula(src); } catch (error) { tree = { error: error.message }; }
    if (parsed.size > 500) parsed.clear();
    parsed.set(src, tree);
  }
  return parsed.get(src);
}

/** The mistake in a formula, or '' when it reads. */
export const formulaError = (src) => compiled(String(src ?? '')).error ?? '';

/** The value of formula `name` of a base for a file (null when it fails or loops). */
export function formulaValue(file, name, formulas = {}, seen = new Set()) {
  const src = formulas[name];
  if (src == null) return null;
  // A formula that uses itself (through others too) fails as a whole: the error ends the outer evaluation.
  if (seen.has(name)) throw new Error(`formula.${name} uses itself`);
  const tree = compiled(src);
  if (tree.error) return null;
  const inner = new Set(seen).add(name);
  const r = evalFormula(tree, { lookup: (key) => columnValue(file, key, formulas, inner), formula: (key) => formulaValue(file, key, formulas, inner) });
  return r.error ? null : (r.value ?? null);
}

/** The value of a column for a file ({ path, meta, size, mtime, ctime, backlinks }); formula.* columns need the base's formulas. */
export function columnValue(file, column, formulas = {}, seen = new Set()) {
  const fm = file.meta?.frontmatter ?? {};
  if (column.startsWith('formula.')) return formulaValue(file, column.slice(8), formulas?.formulas ?? formulas, seen);
  switch (column) {
    case 'file.name': return stem(file.path);
    case 'file.folder': return dirname(file.path);
    case 'file.ext': return extname(file.path);
    case 'file.size': return file.size ?? 0;
    case 'file.mtime': return file.mtime ? new Date(file.mtime) : null;
    case 'file.ctime': return file.ctime ? new Date(file.ctime) : null;
    case 'file.tags': return [...new Set((file.meta?.tags ?? []).map((t) => t.tag))];
    case 'file.links': return (file.meta?.links ?? []).length;
    case 'file.backlinks': return file.backlinks ?? 0;
    case 'file.tasks': { const tasks = file.meta?.tasks ?? []; return tasks.length ? `${tasks.filter((t) => t.done).length}/${tasks.length}` : ''; }
    default: return Object.hasOwn(fm, column) ? fm[column] : null;
  }
}

/** Every property name the files use (for the column picker), most used first. */
export function propertyNames(files) {
  const count = new Map();
  for (const f of files) for (const key of Object.keys(f.meta?.frontmatter ?? {})) count.set(key, (count.get(key) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
}

const sortKey = (v) => {
  if (v == null || v === '') return [2, ''];
  if (v instanceof Date) return [0, v.getTime()];
  if (typeof v === 'number') return [0, v];
  if (typeof v === 'boolean') return [0, v ? 1 : 0];
  if (Array.isArray(v)) return [1, v.join(', ').toLowerCase()];
  const s = String(v);
  if (/^-?\d+(\.\d+)?$/.test(s.trim())) return [0, Number(s)];
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return [0, Date.parse(s) || 0];
  return [1, s.toLowerCase()];
};

export function compareValues(a, b) {
  const [ka, va] = sortKey(a);
  const [kb, vb] = sortKey(b);
  if (ka !== kb) return ka - kb;
  if (typeof va === 'number' && typeof vb === 'number') return va - vb;
  return String(va).localeCompare(String(vb), undefined, { numeric: true });
}

/** The query of a view: the base's filter and the view's together. */
export const viewQuery = (base, view) => [base.filter, view.filter].map((s) => s.trim()).filter(Boolean).map((s) => (/\s/.test(s) && !/^\(.*\)$/.test(s) ? `(${s})` : s)).join(' ');

/**
 * The rows of a view: { groups: [{ key, rows }], total } where a row is { path, file }.
 * files: [{ path, text, meta, size, mtime, ctime, backlinks }] (notes).
 */
export function baseRows(base, view, files, extraFilter = '') {
  const query = [viewQuery(base, view), extraFilter.trim()].filter(Boolean).join(' ');
  let found = query ? searchFiles(query, files, { limit: 100000 }).map((r) => r.path) : files.map((f) => f.path);
  const byPath = new Map(files.map((f) => [f.path, f]));
  let rows = found.map((path) => ({ path, file: byPath.get(path) })).filter((r) => r.file);
  const sort = view.sort || 'file.name';
  const desc = sort.startsWith('-');
  const column = desc ? sort.slice(1) : sort;
  const formulas = base.formulas ?? {};
  const keyed = new Map(rows.map((r) => [r.path, columnValue(r.file, column, formulas)]));
  rows.sort((a, b) => (desc ? -1 : 1) * compareValues(keyed.get(a.path), keyed.get(b.path)) || a.path.localeCompare(b.path));
  const total = rows.length;
  if (view.limit) rows = rows.slice(0, view.limit);
  if (!view.group) return { groups: [{ key: null, rows }], total };
  const groups = new Map();
  for (const row of rows) {
    const value = columnValue(row.file, view.group, formulas);
    const key = Array.isArray(value) ? value.join(', ') : value instanceof Date ? value.toISOString().slice(0, 10) : str(value);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return { groups: [...groups].sort((a, b) => (a[0] === '') - (b[0] === '') || compareValues(a[0], b[0])).map(([key, list]) => ({ key, rows: list })), total };
}

/** A value as text for a cell. */
export function valueText(value) {
  if (value == null) return '';
  if (value instanceof Date) return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')} ${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;
  if (Array.isArray(value)) return value.map(str).join(', ');
  if (typeof value === 'boolean') return value ? '✓' : '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Text typed into a cell as a property value of the kind the old value had. */
export function parseCellValue(text, old) {
  const s = String(text).trim();
  if (s === '') return null;
  if (Array.isArray(old) || (old == null && s.includes(','))) return s.split(',').map((x) => x.trim()).filter(Boolean);
  if (typeof old === 'number' || (old == null && /^-?\d+(\.\d+)?$/.test(s))) return Number.isFinite(Number(s)) ? Number(s) : s;
  if (typeof old === 'boolean') return /^(true|yes|1|✓|y|예)$/i.test(s);
  return s;
}

/** Columns that are not file.* or formula.* can be edited (they are properties of the note). */
export const isEditableColumn = (column) => !column.startsWith('file.') && !column.startsWith('formula.');

/** The summary of a column over rows: its text, or '' when the view has none for it. */
export function summaryText(base, view, rows, column) {
  const kind = view.summaries?.[column];
  if (!kind) return '';
  const value = summarize(kind, rows.map((r) => columnValue(r.file, column, base.formulas ?? {})));
  return value == null ? '—' : String(value);
}

/** The first picture of a note: the `cover`/`image` property or the first picture embed. */
export function coverOf(file, resolve) {
  const fm = file.meta?.frontmatter ?? {};
  const prop = fm.cover ?? fm.image ?? fm.banner;
  const raw = typeof prop === 'string' ? prop.replace(/^!?\[\[|\]\]$/g, '').split('|')[0] : null;
  if (raw) return resolve(raw) ?? null;
  const m = /!\[\[([^\]|#\n]+\.(?:png|jpe?g|gif|svg|webp|avif|bmp))(?:[|#][^\]]*)?\]\]|!\[[^\]]*\]\(([^)\s]+\.(?:png|jpe?g|gif|svg|webp|avif|bmp))\)/i.exec(file.text ?? '');
  return m ? resolve(m[1] ?? decodeURI(m[2])) ?? null : null;
}

/** A label for a column: a property's name, or the file.* name. */
export const columnKey = (column) => (column.startsWith('file.') ? `bases.col.${column.slice(5)}` : null);

/** Without the formula. prefix, for a header. */
export const columnName = (column) => (column.startsWith('formula.') ? column.slice(8) : column);

/** A name for a new .base file next to the folder. */
export const baseFileName = (name) => `${basename(name).replace(/\.base$/i, '')}.base`;
