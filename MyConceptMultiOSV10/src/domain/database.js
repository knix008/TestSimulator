// Databases: a page with `database` = { properties, propertyOrder, views, rowOrder, inline }.
// Rows are pages (workspace.rows). This file knows the property types, reads and writes values,
// and runs a view: filter → sort → group, plus the calculations under the columns.
import { addDays, daysBetween, formatDate, isoDate, parseDate, parseLooseDate, weekStartOf } from './dates.js';
import { runFormula, toText, valueKind } from './formula.js';
import { newId } from './ids.js';
import { plainText } from './richtext.js';
import { blocksText } from './blocks.js';

export const PROPERTY_TYPES = {
  title: { icon: 'propTitle', ko: '제목', en: 'Title' },
  text: { icon: 'propText', ko: '텍스트', en: 'Text' },
  number: { icon: 'propNumber', ko: '숫자', en: 'Number' },
  select: { icon: 'propSelect', ko: '선택', en: 'Select' },
  multi_select: { icon: 'propMulti', ko: '다중 선택', en: 'Multi-select' },
  status: { icon: 'propStatus', ko: '상태', en: 'Status' },
  date: { icon: 'propDate', ko: '날짜', en: 'Date' },
  person: { icon: 'propPerson', ko: '사람', en: 'Person' },
  files: { icon: 'propFiles', ko: '파일과 미디어', en: 'Files & media' },
  checkbox: { icon: 'propCheckbox', ko: '체크박스', en: 'Checkbox' },
  url: { icon: 'propUrl', ko: 'URL', en: 'URL' },
  email: { icon: 'propEmail', ko: '이메일', en: 'Email' },
  phone: { icon: 'propPhone', ko: '전화번호', en: 'Phone' },
  formula: { icon: 'propFormula', ko: '수식', en: 'Formula' },
  relation: { icon: 'propRelation', ko: '관계형', en: 'Relation' },
  rollup: { icon: 'propRollup', ko: '롤업', en: 'Rollup' },
  created_time: { icon: 'propCreatedTime', ko: '생성 일시', en: 'Created time' },
  created_by: { icon: 'propCreatedBy', ko: '생성자', en: 'Created by' },
  last_edited_time: { icon: 'propEditedTime', ko: '최종 편집 일시', en: 'Last edited time' },
  last_edited_by: { icon: 'propEditedBy', ko: '최종 편집자', en: 'Last edited by' },
  unique_id: { icon: 'propId', ko: 'ID', en: 'ID' },
  button: { icon: 'propButton', ko: '버튼', en: 'Button' },
};

/** Types the "New property" menu offers (title is the one every database has). */
export const ADDABLE_TYPES = Object.keys(PROPERTY_TYPES).filter((type) => type !== 'title');
/** Values the user does not type: computed or kept by the app. */
export const COMPUTED_TYPES = new Set(['formula', 'rollup', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'unique_id', 'button']);

export const VIEW_TYPES = {
  table: { icon: 'dbTable', ko: '표', en: 'Table' },
  board: { icon: 'dbBoard', ko: '보드', en: 'Board' },
  list: { icon: 'dbList', ko: '리스트', en: 'List' },
  gallery: { icon: 'dbGallery', ko: '갤러리', en: 'Gallery' },
  calendar: { icon: 'dbCalendar', ko: '캘린더', en: 'Calendar' },
  timeline: { icon: 'dbTimeline', ko: '타임라인', en: 'Timeline' },
  chart: { icon: 'dbChart', ko: '차트', en: 'Chart' },
  form: { icon: 'dbForm', ko: '폼', en: 'Form' },
};

export const OPTION_COLORS = ['default', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
export const NUMBER_FORMATS = ['number', 'comma', 'percent', 'won', 'dollar', 'euro', 'yen', 'pound', 'yuan', 'rupee'];
export const NUMBER_DISPLAYS = ['number', 'bar', 'ring'];
export const STATUS_GROUPS = ['todo', 'inProgress', 'complete'];
export const ROLLUP_FUNCTIONS = ['show_original', 'show_unique', 'count_all', 'count_values', 'count_unique', 'count_empty', 'count_not_empty', 'percent_empty', 'percent_not_empty', 'sum', 'average', 'median', 'min', 'max', 'range', 'earliest_date', 'latest_date', 'date_range', 'checked', 'unchecked', 'percent_checked', 'percent_unchecked'];

const randomColor = (taken = []) => {
  const free = OPTION_COLORS.filter((c) => c !== 'default' && !taken.includes(c));
  const list = free.length ? free : OPTION_COLORS.slice(1);
  return list[Math.floor(Math.random() * list.length)];
};

export const option = (name, color = null, extra = {}) => ({ id: newId(8), name: String(name), color: color ?? randomColor(), ...extra });

export function defaultStatusOptions(language = 'ko') {
  const ko = language === 'ko';
  return [
    option(ko ? '시작 전' : 'Not started', 'default', { group: 'todo' }),
    option(ko ? '진행 중' : 'In progress', 'blue', { group: 'inProgress' }),
    option(ko ? '완료' : 'Done', 'green', { group: 'complete' }),
  ];
}

/** A new property of `type` named `name`. */
export function createProperty(type, name, { language = 'ko', ...extra } = {}) {
  const prop = { id: type === 'title' ? 'title' : newId(8), name: String(name ?? PROPERTY_TYPES[type]?.[language] ?? type), type };
  if (type === 'select' || type === 'multi_select') prop.options = extra.options ?? [];
  if (type === 'status') prop.options = extra.options ?? defaultStatusOptions(language);
  if (type === 'number') { prop.format = extra.format ?? 'number'; prop.display = extra.display ?? 'number'; prop.precision = extra.precision ?? null; prop.max = extra.max ?? 100; }
  if (type === 'formula') prop.expression = extra.expression ?? '';
  if (type === 'relation') { prop.databaseId = extra.databaseId ?? null; prop.twoWay = Boolean(extra.twoWay); prop.relatedPropId = extra.relatedPropId ?? null; prop.limit = extra.limit ?? null; }
  if (type === 'rollup') { prop.relationProp = extra.relationProp ?? null; prop.targetProp = extra.targetProp ?? 'title'; prop.fn = extra.fn ?? 'show_original'; }
  if (type === 'date') prop.dateFormat = extra.dateFormat ?? 'full';
  if (type === 'unique_id') { prop.prefix = extra.prefix ?? ''; prop.next = 1; }
  return { ...prop, ...extra, id: prop.id, type };
}

export function createView(type = 'table', db = null, { language = 'ko', name = null } = {}) {
  const view = {
    id: newId(8), type, name: name ?? VIEW_TYPES[type]?.[language] ?? type,
    filter: { op: 'and', rules: [] }, sorts: [], group: null, hidden: [], order: null, widths: {}, wrap: false, calc: {},
    card: { preview: type === 'gallery' ? 'cover' : 'none', size: 'medium', fit: false }, openIn: null, showIcon: true,
  };
  const props = db ? orderedProps(db) : [];
  if (type === 'board') view.group = { prop: props.find((p) => p.type === 'status')?.id ?? props.find((p) => p.type === 'select')?.id ?? null, hideEmpty: false, hidden: [], collapsed: [] };
  if (type === 'calendar') view.dateProp = props.find((p) => p.type === 'date')?.id ?? props.find((p) => p.type === 'created_time')?.id ?? null;
  if (type === 'timeline') { view.dateProp = props.find((p) => p.type === 'date')?.id ?? null; view.endProp = null; view.scale = 'week'; }
  if (type === 'chart') view.chart = { kind: 'bar', x: props.find((p) => ['status', 'select', 'multi_select', 'checkbox', 'person'].includes(p.type))?.id ?? 'title', y: 'count', yProp: null, sort: 'x', stacked: true, legend: true };
  if (type === 'calendar') { view.calendarMode = 'month'; view.showWeekends = true; }
  if (type === 'timeline') { view.showTable = true; view.showDependencies = true; }
  if (type === 'table' || type === 'list') view.subItems = 'nested';
  if (type === 'chart') Object.assign(view.chart, { series: null, labels: false });
  if (type === 'form') view.form = createForm(db, language);
  if (type === 'list' || type === 'gallery' || type === 'board' || type === 'calendar') view.hidden = props.filter((p) => p.type !== 'title').slice(type === 'board' || type === 'gallery' ? 2 : 1).map((p) => p.id);
  return view;
}

/** A new database (the `database` field of a page). */
/** A form view's form: a question for the title and each editable property. */
export function createForm(db, language = 'ko') {
  const ko = language === 'ko';
  const props = db ? orderedProps(db).filter((p) => !COMPUTED_TYPES.has(p.type) && p.type !== 'relation') : [];
  return {
    title: db?.title || (ko ? '새 양식' : 'New form'),
    description: '',
    fields: props.map((p) => ({ prop: p.id, question: p.type === 'title' ? (ko ? '제목' : 'Title') : p.name, description: '', required: p.type === 'title' })),
    submitLabel: ko ? '제출' : 'Submit',
    thanks: ko ? '응답해 주셔서 감사합니다!' : 'Thanks for your answer!',
    anonymous: false,
  };
}

export function createDatabase({ language = 'ko', viewType = 'table', inline = false, properties = null } = {}) {
  const title = createProperty('title', language === 'ko' ? '이름' : 'Name', { language });
  const props = properties ?? [createProperty('text', language === 'ko' ? '설명' : 'Notes', { language })];
  const db = { properties: { title }, propertyOrder: ['title'], views: [], rowOrder: [], inline: Boolean(inline) };
  for (const prop of props) { db.properties[prop.id] = prop; db.propertyOrder.push(prop.id); }
  db.views.push(createView(viewType, { database: db }, { language }));
  return db;
}

/** Properties in their order (missing ones at the end). */
export function orderedProps(page) {
  const db = page.database ?? page;
  const ids = [...new Set([...(db.propertyOrder ?? []), ...Object.keys(db.properties ?? {})])];
  return ids.map((id) => db.properties[id]).filter(Boolean);
}

/** The properties a view shows, in its order (title first unless moved). */
export function viewProps(page, view) {
  const props = orderedProps(page);
  const order = view?.order?.length ? [...view.order, ...props.map((p) => p.id).filter((id) => !view.order.includes(id))] : props.map((p) => p.id);
  const hidden = new Set(view?.hidden ?? []);
  return order.map((id) => page.database.properties[id]).filter((p) => p && (p.type === 'title' || !hidden.has(p.id)));
}

export const findProp = (page, idOrName) => page?.database?.properties?.[idOrName] ?? orderedProps(page).find((p) => p.name === idOrName) ?? null;
export const optionOf = (prop, id) => prop?.options?.find((o) => o.id === id) ?? null;

// ───────────────────────── values

/** The raw value of a property on a row (computed properties are computed). */
export function getValue(ws, row, prop, depth = 0) {
  if (!row || !prop) return null;
  switch (prop.type) {
    case 'title': return row.title ?? '';
    case 'created_time': return row.createdAt ?? null;
    case 'last_edited_time': return row.updatedAt ?? null;
    case 'created_by': return row.createdBy ? [row.createdBy] : [];
    case 'last_edited_by': return row.updatedBy ? [row.updatedBy] : [];
    case 'formula': return formulaValue(ws, row, prop, depth);
    case 'rollup': return rollupValue(ws, row, prop, depth);
    default: return row.props?.[prop.id] ?? null;
  }
}

/** The database (page) a row belongs to. */
const dbOf = (ws, row) => (row?.parent?.type === 'database' ? ws.page(row.parent.id) : null);

/** A property value as formulas see it: option names, member names, page titles, Dates. */
export function formulaInput(ws, row, prop, depth = 0) {
  const value = getValue(ws, row, prop, depth);
  switch (prop.type) {
    case 'title': case 'url': case 'email': case 'phone': return value ?? '';
    case 'text': return plainText(value ?? '');
    case 'number': return value == null || value === '' ? null : Number(value);
    case 'checkbox': return Boolean(value);
    case 'select': case 'status': return optionOf(prop, value)?.name ?? '';
    case 'multi_select': return (value ?? []).map((id) => optionOf(prop, id)?.name).filter(Boolean);
    case 'date': return value?.start ? parseDate(value.start) : null;
    case 'person': case 'created_by': case 'last_edited_by': return (value ?? []).map((id) => ws.memberName(id));
    case 'relation': return (value ?? []).map((id) => ws.title(id, '')).filter((x) => x !== '' || true);
    case 'created_time': case 'last_edited_time': return value ? new Date(value) : null;
    case 'files': return (value ?? []).map((f) => f.name);
    case 'unique_id': return value == null ? null : `${prop.prefix ? `${prop.prefix}-` : ''}${value}`;
    default: return value;
  }
}

function formulaValue(ws, row, prop, depth) {
  if (depth > 6) return null;
  const db = dbOf(ws, row);
  const result = runFormula(prop.expression, {
    id: row.id,
    prop: (name) => {
      const target = db ? findProp(db, name) : null;
      return target ? formulaInput(ws, row, target, depth + 1) : null;
    },
  });
  return result.error ? { error: result.error } : result.value;
}

/** The values a rollup collects from related rows, then its function applied. */
function rollupValue(ws, row, prop, depth) {
  if (depth > 6) return null;
  const db = dbOf(ws, row);
  const relation = db?.database.properties[prop.relationProp];
  if (!relation || relation.type !== 'relation') return null;
  const target = ws.page(relation.databaseId);
  const targetProp = target ? findProp(target, prop.targetProp) : null;
  const related = (row.props?.[relation.id] ?? []).map((id) => ws.page(id)).filter((p) => p && !p.deletedAt);
  if (!targetProp) return prop.fn === 'count_all' ? related.length : null;
  const values = related.map((r) => formulaInput(ws, r, targetProp, depth + 1));
  return aggregate(prop.fn, values, targetProp.type);
}

const emptyish = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);

/** A rollup / calculation function over values (already in formula form). */
export function aggregate(fn, values, type = 'text') {
  const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v]));
  const present = values.filter((v) => !emptyish(v));
  const nums = flat.filter((v) => v != null && v !== '').map((v) => (v instanceof Date ? v.getTime() : typeof v === 'boolean' ? (v ? 1 : 0) : Number(v))).filter((n) => Number.isFinite(n));
  const dates = flat.filter((v) => v instanceof Date).sort((a, b) => a - b);
  const pct = (n, total) => (total ? Math.round((n / total) * 1000) / 10 : 0);
  switch (fn) {
    case 'show_original': return flat;
    case 'show_unique': return [...new Set(flat.map(toText))];
    case 'count_all': return values.length;
    case 'count_values': return flat.filter((v) => !emptyish(v)).length;
    case 'count_unique': return new Set(flat.filter((v) => !emptyish(v)).map(toText)).size;
    case 'count_empty': return values.length - present.length;
    case 'count_not_empty': return present.length;
    case 'percent_empty': return `${pct(values.length - present.length, values.length)}%`;
    case 'percent_not_empty': return `${pct(present.length, values.length)}%`;
    case 'sum': return round(nums.reduce((a, b) => a + b, 0));
    case 'average': return nums.length ? round(nums.reduce((a, b) => a + b, 0) / nums.length) : null;
    case 'median': { if (!nums.length) return null; const s = [...nums].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2); }
    case 'min': return nums.length ? Math.min(...nums) : null;
    case 'max': return nums.length ? Math.max(...nums) : null;
    case 'range': return nums.length ? round(Math.max(...nums) - Math.min(...nums)) : null;
    case 'earliest_date': return dates[0] ?? null;
    case 'latest_date': return dates.at(-1) ?? null;
    case 'date_range': return dates.length ? daysBetween(isoDate(dates[0]), isoDate(dates.at(-1))) : null;
    case 'checked': return flat.filter((v) => v === true).length;
    case 'unchecked': return flat.filter((v) => v !== true).length;
    case 'percent_checked': return `${pct(flat.filter((v) => v === true).length, flat.length)}%`;
    case 'percent_unchecked': return `${pct(flat.filter((v) => v !== true).length, flat.length)}%`;
    default: return null;
  }
}

const round = (n) => Math.round(n * 1e6) / 1e6;

/** Calculation functions a column offers, by property type. */
export function calcFunctions(type) {
  const common = ['none', 'count_all', 'count_values', 'count_unique', 'count_empty', 'count_not_empty', 'percent_empty', 'percent_not_empty'];
  if (type === 'number' || type === 'formula' || type === 'rollup' || type === 'unique_id') return [...common, 'sum', 'average', 'median', 'min', 'max', 'range'];
  if (type === 'checkbox') return ['none', 'count_all', 'checked', 'unchecked', 'percent_checked', 'percent_unchecked'];
  if (type === 'date' || type === 'created_time' || type === 'last_edited_time') return [...common, 'earliest_date', 'latest_date', 'date_range'];
  return common;
}

/** A column's calculation over the rows of a view, as text. */
export function calculate(ws, prop, rows, fn, language = 'ko') {
  if (!fn || fn === 'none') return '';
  const values = rows.map((row) => formulaInput(ws, row, prop));
  const result = aggregate(fn, values, prop.type);
  if (result instanceof Date) return formatDate(isoDate(result), { language });
  if (fn === 'date_range' && result != null) return language === 'ko' ? `${result}일` : `${result} days`;
  if (typeof result === 'number' && prop.type === 'number' && ['sum', 'average', 'median', 'min', 'max', 'range'].includes(fn)) return formatNumber(result, prop);
  return toText(result);
}

/** A number as its property formats it. */
export function formatNumber(value, prop = {}) {
  if (value == null || value === '' || Number.isNaN(Number(value))) return '';
  const n = Number(value);
  const precision = prop.precision == null ? undefined : Number(prop.precision);
  const fixed = (x, digits = precision) => (digits == null ? String(round(x)) : x.toFixed(digits));
  const grouped = (x, digits = precision) => x.toLocaleString('en-US', { minimumFractionDigits: digits ?? 0, maximumFractionDigits: digits ?? 6 });
  switch (prop.format) {
    case 'comma': return grouped(n);
    case 'percent': return `${fixed(n * 100, precision ?? (Number.isInteger(n * 100) ? 0 : 1))}%`;
    case 'won': return `₩${grouped(n, precision ?? 0)}`;
    case 'dollar': return `$${grouped(n, precision ?? 2)}`;
    case 'euro': return `€${grouped(n, precision ?? 2)}`;
    case 'yen': return `¥${grouped(n, precision ?? 0)}`;
    case 'pound': return `£${grouped(n, precision ?? 2)}`;
    case 'yuan': return `CN¥${grouped(n, precision ?? 2)}`;
    case 'rupee': return `₹${grouped(n, precision ?? 2)}`;
    default: return fixed(n);
  }
}

/** A property value as plain text (cells, CSV export, search). */
export function valueText(ws, row, prop, { language = 'ko' } = {}) {
  const value = getValue(ws, row, prop);
  if (value == null) return '';
  switch (prop.type) {
    case 'title': return String(value);
    case 'text': return plainText(value);
    case 'number': return formatNumber(value, prop);
    case 'select': case 'status': return optionOf(prop, value)?.name ?? '';
    case 'multi_select': return (value ?? []).map((id) => optionOf(prop, id)?.name).filter(Boolean).join(', ');
    case 'date': return value.start ? `${formatDate(value.start, { language, style: prop.dateFormat ?? 'full' })}${value.end ? ` → ${formatDate(value.end, { language, style: prop.dateFormat ?? 'full' })}` : ''}` : '';
    case 'person': case 'created_by': case 'last_edited_by': return (value ?? []).map((id) => ws.memberName(id)).filter(Boolean).join(', ');
    case 'files': return (value ?? []).map((f) => f.name).join(', ');
    case 'checkbox': return value ? '✓' : '';
    case 'relation': return (value ?? []).filter((id) => ws.page(id) && !ws.page(id).deletedAt).map((id) => ws.title(id, language === 'ko' ? '제목 없음' : 'Untitled')).join(', ');
    case 'created_time': case 'last_edited_time': return formatDate(value, { language, style: 'full' });
    case 'unique_id': return `${prop.prefix ? `${prop.prefix}-` : ''}${value}`;
    case 'formula': case 'rollup':
      if (value && typeof value === 'object' && value.error) return '⚠';
      if (value instanceof Date) return formatDate(isoDate(value), { language });
      if (typeof value === 'boolean') return value ? '✓' : '';
      if (typeof value === 'number' && prop.type === 'rollup' && ['sum', 'average', 'median', 'min', 'max', 'range'].includes(prop.fn)) {
        const db = dbOf(ws, row);
        const relation = db?.database.properties[prop.relationProp];
        const target = relation ? findProp(ws.page(relation.databaseId), prop.targetProp) : null;
        return target?.type === 'number' ? formatNumber(value, target) : toText(value);
      }
      return toText(value);
    default: return toText(value);
  }
}

/** Value from text (CSV import, paste into a cell). Options are created when missing (returned in `newOptions`). */
export function parseValue(ws, prop, text, { language = 'ko' } = {}) {
  const raw = String(text ?? '').trim();
  const newOptions = [];
  const optionFor = (name) => {
    let found = prop.options.find((o) => o.name.toLowerCase() === name.toLowerCase());
    if (!found) { found = option(name, null, prop.type === 'status' ? { group: 'todo' } : {}); newOptions.push(found); prop.options.push(found); }
    return found.id;
  };
  let value = null;
  switch (prop.type) {
    case 'title': value = raw; break;
    case 'text': value = raw ? raw.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]).replace(/\n/g, '<br>') : null; break;
    case 'number': { const n = Number(raw.replace(/[₩$€¥£,%\s]/g, '')); value = raw && Number.isFinite(n) ? (/%$/.test(raw) ? n / 100 : n) : null; break; }
    case 'checkbox': value = /^(true|yes|y|1|✓|✔|x|checked|예|네|o)$/i.test(raw); break;
    case 'select': case 'status': value = raw ? optionFor(raw) : null; break;
    case 'multi_select': value = raw ? raw.split(/\s*,\s*/).filter(Boolean).map(optionFor) : []; break;
    case 'date': {
      const [a, b] = raw.split(/\s*(?:→|->|~)\s*/);
      const start = parseLooseDate(a);
      value = start ? { start, ...(b && parseLooseDate(b) ? { end: parseLooseDate(b) } : {}) } : null;
      break;
    }
    case 'person': value = raw ? raw.split(/\s*,\s*/).map((name) => ws.data.members.find((m) => m.name === name)?.id).filter(Boolean) : []; break;
    case 'url': case 'email': case 'phone': value = raw || null; break;
    case 'files': value = raw ? raw.split(/\s*,\s*/).map((name) => ({ name, url: /^https?:/i.test(name) ? name : '' })) : []; break;
    default: value = raw || null;
  }
  return { value, newOptions };
}

export function setValue(ws, row, prop, value) {
  if (prop.type === 'title') row.title = String(value ?? '');
  else if (COMPUTED_TYPES.has(prop.type)) return;
  else if (value == null || (Array.isArray(value) && !value.length && prop.type !== 'relation')) delete row.props[prop.id];
  else row.props[prop.id] = value;
}

/**
 * Sets a relation on a row and, for a two-way relation, the matching side on the related rows.
 * Must run inside ws.change().
 */
export function setRelation(ws, row, prop, ids) {
  const before = new Set(row.props[prop.id] ?? []);
  const after = new Set(ids);
  ws.touch(row.id);
  row.props[prop.id] = [...after];
  if (!prop.twoWay || !prop.relatedPropId) return;
  for (const id of new Set([...before, ...after])) {
    if (before.has(id) === after.has(id)) continue;
    const other = ws.touch(id);
    if (!other) continue;
    const list = new Set(other.props[prop.relatedPropId] ?? []);
    if (after.has(id)) list.add(row.id); else list.delete(row.id);
    other.props[prop.relatedPropId] = [...list];
  }
}

// ───────────────────────── filter

/** Conditions a filter offers for a property type. */
export function filterConditions(type) {
  const empty = ['is_empty', 'is_not_empty'];
  switch (type) {
    case 'title': case 'text': case 'url': case 'email': case 'phone': return ['contains', 'not_contains', 'is', 'is_not', 'starts_with', 'ends_with', ...empty];
    case 'number': case 'unique_id': return ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', ...empty];
    case 'select': case 'status': return ['is', 'is_not', ...empty];
    case 'multi_select': case 'person': case 'created_by': case 'last_edited_by': case 'relation': return ['contains', 'not_contains', ...empty];
    case 'checkbox': return ['checked', 'unchecked'];
    case 'date': case 'created_time': case 'last_edited_time': return ['is', 'before', 'after', 'on_or_before', 'on_or_after', 'within', ...empty];
    case 'files': return empty;
    default: return ['contains', 'not_contains', 'is', 'is_not', 'eq', 'gt', 'lt', 'checked', 'unchecked', ...empty];
  }
}

export const DATE_WITHIN = ['past_week', 'past_month', 'past_year', 'next_week', 'next_month', 'next_year', 'this_week', 'today'];
export const conditionNeedsValue = (cond) => !['is_empty', 'is_not_empty', 'checked', 'unchecked'].includes(cond);

/** The day a relative date filter value means ("today", "tomorrow", … or a date). */
function filterDate(value) {
  const words = { today: 0, tomorrow: 1, yesterday: -1, one_week_ago: -7, one_week_from_now: 7, one_month_ago: -30, one_month_from_now: 30 };
  if (value in words) return isoDate(addDays(new Date(), words[value]));
  return parseLooseDate(value) ?? null;
}

function withinRange(day, within) {
  const t = isoDate(new Date());
  const d = (n) => isoDate(addDays(new Date(), n));
  switch (within) {
    case 'today': return day === t;
    case 'past_week': return day >= d(-7) && day <= t;
    case 'past_month': return day >= d(-30) && day <= t;
    case 'past_year': return day >= d(-365) && day <= t;
    case 'next_week': return day >= t && day <= d(7);
    case 'next_month': return day >= t && day <= d(30);
    case 'next_year': return day >= t && day <= d(365);
    case 'this_week': { const start = weekStartOf(t); return day >= start && day <= isoDate(addDays(start, 6)); }
    default: return true;
  }
}

/** Does a row pass one filter rule? */
export function matchRule(ws, row, page, rule) {
  if (rule.rules) return matchGroup(ws, row, page, rule);
  const prop = page.database.properties[rule.prop];
  if (!prop) return true;
  const cond = rule.cond;
  const raw = getValue(ws, row, prop);
  const type = prop.type === 'formula' ? formulaType(raw) : prop.type === 'rollup' ? (Array.isArray(raw) ? 'multi_select' : formulaType(raw)) : prop.type;
  const isEmpty = raw == null || raw === '' || (Array.isArray(raw) && !raw.length) || (type === 'text' && !plainText(raw).trim()) || (type === 'date' && !raw?.start);
  if (cond === 'is_empty') return isEmpty;
  if (cond === 'is_not_empty') return !isEmpty;
  const value = rule.value;
  if (type === 'checkbox') return cond === 'checked' ? Boolean(raw) : cond === 'unchecked' ? !raw : true;
  if (value == null || value === '' || (Array.isArray(value) && !value.length)) return true;
  switch (type) {
    case 'number': case 'unique_id': {
      const n = Number(raw);
      const v = Number(value);
      if (raw == null || raw === '') return cond === 'neq';
      return { eq: n === v, neq: n !== v, gt: n > v, lt: n < v, gte: n >= v, lte: n <= v }[cond] ?? true;
    }
    case 'select': case 'status': {
      const ids = Array.isArray(value) ? value : [value];
      return cond === 'is_not' ? !ids.includes(raw) : ids.includes(raw);
    }
    case 'multi_select': case 'person': case 'created_by': case 'last_edited_by': case 'relation': {
      const list = (Array.isArray(raw) ? raw : []).map(String);
      const ids = (Array.isArray(value) ? value : [value]).map(String);
      const has = type === 'multi_select' && prop.type === 'rollup' ? ids.some((x) => list.map((v) => v.toLowerCase()).includes(x.toLowerCase())) : ids.some((x) => list.includes(x));
      return cond === 'not_contains' ? !has : has;
    }
    case 'date': case 'created_time': case 'last_edited_time': {
      // A row without a date matches no date comparison.
      if (raw == null || (type === 'date' && !(raw instanceof Date) && !raw.start)) return false;
      const day = type === 'date' ? (raw instanceof Date ? isoDate(raw) : String(raw.start ?? '').slice(0, 10)) : isoDate(new Date(raw));
      if (cond === 'within') return withinRange(day, value);
      const target = filterDate(value);
      if (!target) return true;
      return { is: day === target, before: day < target, after: day > target, on_or_before: day <= target, on_or_after: day >= target }[cond] ?? true;
    }
    default: {
      const text = (type === 'text' ? plainText(raw) : prop.type === 'formula' || prop.type === 'rollup' ? toText(raw) : String(raw ?? '')).toLowerCase();
      const v = String(value).toLowerCase();
      return {
        contains: text.includes(v), not_contains: !text.includes(v), is: text === v, is_not: text !== v, starts_with: text.startsWith(v), ends_with: text.endsWith(v),
        eq: Number(text) === Number(v), neq: Number(text) !== Number(v), gt: Number(text) > Number(v), lt: Number(text) < Number(v),
      }[cond] ?? true;
    }
  }
}

const formulaType = (value) => ({ number: 'number', checkbox: 'checkbox', date: 'date', list: 'multi_select', text: 'text', empty: 'text' })[valueKind(value)] ?? 'text';

export function matchGroup(ws, row, page, group) {
  const rules = group?.rules ?? [];
  if (!rules.length) return true;
  return group.op === 'or' ? rules.some((rule) => matchRule(ws, row, page, rule)) : rules.every((rule) => matchRule(ws, row, page, rule));
}

// ───────────────────────── sort

/** A key that sorts values of a property sensibly (options by their order, dates by time …). */
export function sortKey(ws, row, prop) {
  const value = getValue(ws, row, prop);
  switch (prop.type) {
    case 'number': case 'unique_id': return value == null || value === '' ? null : Number(value);
    case 'checkbox': return value ? 1 : 0;
    case 'select': case 'status': { const i = prop.options.findIndex((o) => o.id === value); return i < 0 ? null : i; }
    case 'multi_select': { const first = (value ?? [])[0]; const i = prop.options.findIndex((o) => o.id === first); return i < 0 ? null : i; }
    case 'date': return value?.start ? parseDate(value.start)?.getTime() ?? null : null;
    case 'created_time': case 'last_edited_time': return value;
    case 'formula': case 'rollup': {
      if (value instanceof Date) return value.getTime();
      if (typeof value === 'number' || typeof value === 'boolean') return Number(value);
      const text = toText(value);
      return text === '' ? null : text.toLowerCase();
    }
    default: { const text = valueText(ws, row, prop).toLowerCase(); return text === '' ? null : text; }
  }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function compareKeys(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1; // empty values last, whatever the direction
  if (b == null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

export function sortRows(ws, page, rows, sorts) {
  const valid = (sorts ?? []).map((s) => ({ ...s, prop: page.database.properties[s.prop] })).filter((s) => s.prop);
  if (!valid.length) return rows;
  const keyed = rows.map((row) => ({ row, keys: valid.map((s) => sortKey(ws, row, s.prop)) }));
  keyed.sort((x, y) => {
    for (let i = 0; i < valid.length; i++) {
      const a = x.keys[i];
      const b = y.keys[i];
      if (a == null || b == null) { const c = compareKeys(a, b); if (c) return c; continue; }
      const c = compareKeys(a, b) * (valid[i].dir === 'desc' ? -1 : 1);
      if (c) return c;
    }
    return 0;
  });
  return keyed.map((k) => k.row);
}

// ───────────────────────── query

/** The rows a view shows: filtered, searched and sorted. */
export function queryRows(ws, page, view, { search = '' } = {}) {
  let rows = ws.rows(page.id);
  if (view?.filter) rows = rows.filter((row) => matchGroup(ws, row, page, view.filter));
  const query = search.trim().toLowerCase();
  if (query) {
    const props = orderedProps(page);
    // Property values and the text inside each row page (Notion searches both).
    rows = rows.filter((row) => props.some((prop) => valueText(ws, row, prop).toLowerCase().includes(query)) || blocksText(row.blocks).toLowerCase().includes(query));
  }
  return sortRows(ws, page, rows, view?.sorts);
}

/** Groups for a property: one per option (in order), per value, or per date bucket. Each: { key, label, color, rows }. */
export function groupRows(ws, page, view, rows, { language = 'ko', propId = view?.group?.prop, groupBy = view?.group?.by } = {}) {
  const prop = page.database.properties[propId];
  if (!prop) return [{ key: '__all', label: '', color: 'default', rows }];
  const ko = language === 'ko';
  const none = { key: '__none', label: ko ? `${prop.name} 없음` : `No ${prop.name}`, color: 'default', rows: [] };
  const groups = new Map();
  const add = (key, label, color, row, extra = {}) => {
    if (!groups.has(key)) groups.set(key, { key, label, color, rows: [], ...extra });
    if (row) groups.get(key).rows.push(row);
  };
  if (prop.type === 'select' || prop.type === 'status' || prop.type === 'multi_select') for (const o of prop.options) add(o.id, o.name, o.color, null, prop.type === 'status' ? { group: o.group } : {});
  if (prop.type === 'checkbox') { add('true', ko ? '체크됨' : 'Checked', 'green', null); add('false', ko ? '체크 안 됨' : 'Unchecked', 'default', null); }
  if (prop.type === 'person') for (const m of ws.data.members) add(m.id, m.name, 'default', null);
  for (const row of rows) {
    const value = getValue(ws, row, prop);
    switch (prop.type) {
      case 'select': case 'status': if (value && optionOf(prop, value)) add(value, '', '', row); else none.rows.push(row); break;
      case 'multi_select': case 'person': case 'relation': {
        const list = (value ?? []).filter((id) => (prop.type === 'multi_select' ? optionOf(prop, id) : prop.type === 'person' ? ws.member(id) : ws.page(id)));
        if (!list.length) none.rows.push(row);
        for (const id of list) add(id, prop.type === 'relation' ? ws.title(id) : '', 'default', row);
        break;
      }
      case 'checkbox': add(value ? 'true' : 'false', '', '', row); break;
      case 'date': case 'created_time': case 'last_edited_time': {
        const day = prop.type === 'date' ? value?.start?.slice(0, 10) : value ? isoDate(new Date(value)) : null;
        if (!day) { none.rows.push(row); break; }
        const by = groupBy ?? 'month';
        const key = by === 'day' ? day : by === 'week' ? weekStartOf(day, 1) : by === 'year' ? day.slice(0, 4) : day.slice(0, 7);
        const label = by === 'year' ? key : by === 'month' ? (ko ? `${key.slice(0, 4)}년 ${Number(key.slice(5, 7))}월` : new Date(`${key}-01T00:00`).toLocaleString('en-US', { month: 'long', year: 'numeric' })) : by === 'week' ? (ko ? `${formatDate(key, { language, style: 'full' })} 주` : `Week of ${formatDate(key, { language, style: 'full' })}`) : formatDate(key, { language });
        add(key, label, 'default', row);
        break;
      }
      default: {
        const text = valueText(ws, row, prop, { language });
        if (!text) none.rows.push(row); else add(`v:${text}`, text, 'default', row);
      }
    }
  }
  let list = [...groups.values()];
  if (['date', 'created_time', 'last_edited_time'].includes(prop.type)) list.sort((a, b) => (a.key < b.key ? 1 : -1) * (view?.group?.dir === 'asc' ? -1 : 1));
  else if (!['select', 'status', 'multi_select', 'checkbox', 'person'].includes(prop.type)) list.sort((a, b) => collator.compare(a.label, b.label));
  // Group sorting chosen in the view (A→Z / Z→A by name; manual = option order or dragged order).
  const groupSort = view?.group?.sort;
  if (groupSort === 'asc' || groupSort === 'desc') list.sort((a, b) => collator.compare(a.label || a.key, b.label || b.key) * (groupSort === 'desc' ? -1 : 1));
  // A custom group order (board columns dragged) wins.
  const order = view?.group?.order;
  if (order?.length) list.sort((a, b) => ((order.indexOf(a.key) + 1 || 1e6) - (order.indexOf(b.key) + 1 || 1e6)));
  list = [none, ...list];
  if (view?.group?.hideEmpty) list = list.filter((g) => g.rows.length);
  return list;
}

/** The value a row gets when it is dropped into (or created in) a group. */
export function valueForGroup(prop, key, current) {
  if (!prop) return undefined;
  if (key === '__none' || key === '__all') return prop.type === 'multi_select' || prop.type === 'person' || prop.type === 'relation' ? [] : null;
  switch (prop.type) {
    case 'select': case 'status': return key;
    case 'multi_select': case 'person': case 'relation': return [...new Set([...(current ?? []).filter((id) => id !== key), key])];
    case 'checkbox': return key === 'true';
    case 'date': return key.length === 10 ? { start: key } : key.length === 7 ? { start: `${key}-01` } : { start: `${key}-01-01` };
    default: return key.startsWith('v:') ? key.slice(2) : key;
  }
}

/** Values new rows get from a view's filter (a row created in a filtered view stays visible), as Notion does. */
export function defaultsFromFilter(page, view) {
  const out = {};
  for (const rule of view?.filter?.op === 'and' ? view.filter.rules ?? [] : []) {
    const prop = page.database.properties[rule.prop];
    if (!prop || rule.rules) continue;
    if ((prop.type === 'select' || prop.type === 'status') && rule.cond === 'is' && rule.value) out[prop.id] = Array.isArray(rule.value) ? rule.value[0] : rule.value;
    if ((prop.type === 'multi_select' || prop.type === 'person') && rule.cond === 'contains' && rule.value) out[prop.id] = Array.isArray(rule.value) ? rule.value : [rule.value];
    if (prop.type === 'checkbox' && rule.cond === 'checked') out[prop.id] = true;
    if ((prop.type === 'text' || prop.type === 'url') && rule.cond === 'is' && rule.value) out[prop.id] = String(rule.value);
  }
  return out;
}

/** Timeline / calendar: the start and end day of a row. */
export function rowSpan(ws, row, page, view) {
  const prop = page.database.properties[view?.dateProp];
  if (!prop) return null;
  const value = getValue(ws, row, prop);
  let start = null;
  let end = null;
  if (prop.type === 'date') { start = value?.start?.slice(0, 10) ?? null; end = value?.end?.slice(0, 10) ?? start; }
  else if (value) start = end = isoDate(new Date(value));
  const endProp = page.database.properties[view?.endProp];
  if (endProp && start) {
    const v = getValue(ws, row, endProp);
    const e = endProp.type === 'date' ? v?.start?.slice(0, 10) : v ? isoDate(new Date(v)) : null;
    if (e && e >= start) end = e;
  }
  return start ? { start, end: end ?? start } : null;
}

/** Chart data: [{ key, label, color, value, rows }] for a chart view. */
export function chartData(ws, page, view, rows, language = 'ko') {
  const chart = view.chart ?? {};
  const prop = page.database.properties[chart.x];
  if (!prop) return [];
  let groups;
  if (prop.type === 'title') groups = rows.map((row) => ({ key: row.id, label: ws.title(row.id, language === 'ko' ? '제목 없음' : 'Untitled'), color: 'default', rows: [row] }));
  else groups = groupRows(ws, page, { group: { by: chart.groupBy ?? 'month' } }, rows, { language, propId: prop.id }).filter((g) => g.rows.length);
  const yProp = page.database.properties[chart.yProp];
  const data = groups.map((g) => {
    let value = g.rows.length;
    if (chart.y !== 'count' && yProp) {
      const nums = g.rows.map((row) => Number(formulaInput(ws, row, yProp))).filter(Number.isFinite);
      value = chart.y === 'average' ? (nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0) : chart.y === 'max' ? (nums.length ? Math.max(...nums) : 0) : chart.y === 'min' ? (nums.length ? Math.min(...nums) : 0) : nums.reduce((a, b) => a + b, 0);
    }
    return { key: g.key, label: g.key === '__none' ? (language === 'ko' ? '없음' : 'None') : g.label, color: g.color, value: round(value), rows: g.rows };
  }).filter((d) => d.key !== '__none' || d.rows.length);
  // A second property splits every bar into series (stacked or side by side).
  const seriesProp = page.database.properties[chart.series];
  if (seriesProp && seriesProp.id !== prop.id) {
    const all = new Map();
    for (const d of data) {
      const parts = groupRows(ws, page, { group: { by: chart.groupBy ?? 'month' } }, d.rows, { language, propId: seriesProp.id }).filter((g) => g.rows.length);
      d.series = parts.map((g) => {
        let value = g.rows.length;
        if (chart.y !== 'count' && yProp) {
          const nums = g.rows.map((row) => Number(formulaInput(ws, row, yProp))).filter(Number.isFinite);
          value = chart.y === 'average' ? (nums.length ? nums.reduce((x, y) => x + y, 0) / nums.length : 0) : chart.y === 'max' ? (nums.length ? Math.max(...nums) : 0) : chart.y === 'min' ? (nums.length ? Math.min(...nums) : 0) : nums.reduce((x, y) => x + y, 0);
        }
        const label = g.key === '__none' ? (language === 'ko' ? '없음' : 'None') : g.label;
        if (!all.has(g.key)) all.set(g.key, { key: g.key, label, color: g.color });
        return { key: g.key, label, color: g.color, value: round(value), rows: g.rows };
      });
    }
    data.seriesKeys = [...all.values()];
  }
  if (chart.sort === 'value') data.sort((a, b) => b.value - a.value);
  if (chart.sort === 'valueAsc') data.sort((a, b) => a.value - b.value);
  return data;
}

/** Deletes a property; formulas and rollups that used it simply see an empty value. */
export function removeProperty(page, propId) {
  const db = page.database;
  if (!db.properties[propId] || db.properties[propId].type === 'title') return false;
  delete db.properties[propId];
  db.propertyOrder = db.propertyOrder.filter((id) => id !== propId);
  for (const view of db.views) {
    view.hidden = (view.hidden ?? []).filter((id) => id !== propId);
    if (view.order) view.order = view.order.filter((id) => id !== propId);
    view.sorts = (view.sorts ?? []).filter((s) => s.prop !== propId);
    const strip = (group) => ({ ...group, rules: (group.rules ?? []).filter((r) => r.rules || r.prop !== propId).map((r) => (r.rules ? strip(r) : r)) });
    view.filter = strip(view.filter ?? { op: 'and', rules: [] });
    if (view.group?.prop === propId) view.group = view.type === 'board' ? { ...view.group, prop: null } : null;
    if (view.calc) delete view.calc[propId];
    if (view.dateProp === propId) view.dateProp = null;
    if (view.endProp === propId) view.endProp = null;
  }
  return true;
}

/** Converts every row's value of a property to a new type (as text in between when needed). */
export function convertValues(ws, page, prop, newType, language = 'ko') {
  const rows = ws.rows(page.id, { includeDeleted: true });
  const texts = rows.map((row) => valueText(ws, row, prop, { language }));
  const next = createProperty(newType, prop.name, { language });
  next.id = prop.id;
  if ((newType === 'select' || newType === 'multi_select' || newType === 'status') && prop.options) next.options = newType === 'status' && !prop.options.some((o) => o.group) ? prop.options.map((o) => ({ ...o, group: 'todo' })) : prop.options.map((o) => ({ ...o }));
  page.database.properties[prop.id] = next;
  rows.forEach((row, i) => {
    ws.touch(row.id);
    delete row.props[prop.id];
    if (COMPUTED_TYPES.has(newType)) return;
    const { value } = parseValue(ws, next, texts[i], { language });
    if (value != null && !(Array.isArray(value) && !value.length)) row.props[prop.id] = value;
  });
  return next;
}
