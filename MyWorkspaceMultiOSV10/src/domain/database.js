// Database pages: a page of kind 'table' holds records with typed properties, seen through several views.
//
//   page.db = {
//     props:   [{ id, name, type, options?, formula?, relation?, rollup? }]   the first is always the title
//     records: [{ id, values: { propId: value }, body, createdBy, created, updatedBy, updated }]
//     views:   [{ id, name, type, filters, sorts, groupBy, dateProp, hidden }]
//   }
//
// Values by type: title/text/url/email/phone → text; number → number or ''; checkbox → true/false;
// select → an option id or ''; multi → option ids; person → user ids; date → "YYYY-MM-DD" or '';
// relation → record ids in the related database. created/creator/updated/updater, formula and rollup are
// worked out, never stored. (`page.views` is the page's view counter, so the views live in page.db.)

import { canEditPage } from './wiki.js';
import { formulaProps, isEmpty, parseFormula, runFormula, truthy } from './formula.js';
import { nowIso, uid } from './util.js';

export const PROP_TYPES = ['title', 'text', 'number', 'select', 'multi', 'status', 'date', 'person', 'checkbox', 'url', 'email', 'phone', 'relation', 'rollup', 'formula', 'created', 'creator', 'updated', 'updater'];
export const VIEW_TYPES = ['table', 'board', 'calendar', 'gallery', 'list', 'timeline'];
export const ROLLUP_FNS = ['show', 'count', 'countValues', 'countEmpty', 'countNotEmpty', 'percentChecked', 'sum', 'average', 'min', 'max', 'earliest', 'latest'];
export const OPTION_COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
const COMPUTED = new Set(['created', 'creator', 'updated', 'updater', 'formula', 'rollup']);
const WITH_OPTIONS = new Set(['select', 'multi', 'status']);

/** Filter conditions each kind of property offers. */
export const FILTER_OPS = {
  text: ['contains', 'notContains', 'is', 'isNot', 'empty', 'notEmpty'],
  number: ['eq', 'ne', 'gt', 'lt', 'gte', 'lte', 'empty', 'notEmpty'],
  select: ['is', 'isNot', 'empty', 'notEmpty'],
  multi: ['has', 'hasNot', 'empty', 'notEmpty'],
  date: ['is', 'before', 'after', 'pastWeek', 'nextWeek', 'empty', 'notEmpty'],
  checkbox: ['checked', 'unchecked'],
};

export function filterKind(type) {
  if (['number', 'rollup', 'formula'].includes(type)) return type === 'number' ? 'number' : 'text';
  if (['select', 'status'].includes(type)) return 'select';
  if (['multi', 'person', 'relation'].includes(type)) return 'multi';
  if (['date', 'created', 'updated'].includes(type)) return 'date';
  if (type === 'checkbox') return 'checkbox';
  return 'text';
}

const STATUS_OPTIONS = () => [
  { id: uid('op'), name: 'Not started', ko: '시작 전', color: 'gray' },
  { id: uid('op'), name: 'In progress', ko: '진행 중', color: 'blue' },
  { id: uid('op'), name: 'Done', ko: '완료', color: 'green' },
];

function cleanProp(prop) {
  const type = PROP_TYPES.includes(prop?.type) ? prop.type : 'text';
  const clean = { id: String(prop?.id || uid('pp')), name: String(prop?.name || '').trim() || 'Property', type };
  if (WITH_OPTIONS.has(type)) {
    clean.options = (Array.isArray(prop.options) ? prop.options : []).filter((item) => item && item.id && item.name)
      .map((item) => ({ ...item, color: OPTION_COLORS.includes(item.color) ? item.color : 'gray' }));
  }
  if (type === 'formula') clean.formula = String(prop.formula || '');
  if (type === 'relation') clean.relation = { pageId: String(prop.relation?.pageId || ''), backProp: String(prop.relation?.backProp || '') };
  if (type === 'rollup') clean.rollup = { relation: String(prop.rollup?.relation || ''), target: String(prop.rollup?.target || ''), fn: ROLLUP_FNS.includes(prop.rollup?.fn) ? prop.rollup.fn : 'count' };
  if (type === 'number') clean.format = ['plain', 'comma', 'percent', 'won', 'dollar'].includes(prop.format) ? prop.format : 'plain';
  return clean;
}

function cleanView(view, props) {
  const has = (id) => props.some((prop) => prop.id === id);
  const type = VIEW_TYPES.includes(view?.type) ? view.type : 'table';
  return {
    id: String(view?.id || uid('dv')),
    name: String(view?.name || '').trim() || type,
    type,
    filters: (Array.isArray(view?.filters) ? view.filters : []).filter((item) => item && has(item.prop)).map((item) => ({ prop: item.prop, op: String(item.op || 'contains'), value: item.value ?? '' })),
    sorts: (Array.isArray(view?.sorts) ? view.sorts : []).filter((item) => item && has(item.prop)).map((item) => ({ prop: item.prop, dir: item.dir === 'desc' ? 'desc' : 'asc' })),
    groupBy: has(view?.groupBy) ? view.groupBy : '',
    dateProp: has(view?.dateProp) ? view.dateProp : '',
    endProp: has(view?.endProp) ? view.endProp : '',
    hidden: (Array.isArray(view?.hidden) ? view.hidden : []).filter(has),
    cover: view?.cover === 'none' ? 'none' : 'body',
  };
}

/** Makes sure a table page has a database; an older page's columns and rows become text properties and records. */
export function ensureDatabase(page) {
  if (!page || page.kind !== 'table') return null;
  if (!page.db || typeof page.db !== 'object') {
    const columns = Array.isArray(page.columns) ? page.columns : [];
    const props = columns.length
      ? columns.map((name, index) => cleanProp({ id: uid('pp'), name, type: index === 0 ? 'title' : 'text' }))
      : [cleanProp({ id: uid('pp'), name: 'Name', type: 'title' })];
    const records = (Array.isArray(page.rows) ? page.rows : []).map((row) => ({
      id: uid('rc'), values: Object.fromEntries(props.map((prop) => [prop.id, String(row?.[prop.name] ?? '')])), body: '', createdBy: page.authorId || '', created: page.updated || nowIso(), updatedBy: '', updated: '',
    }));
    page.db = { props, records, views: [] };
  }
  const db = page.db;
  // In place: the same property, record and view objects stay (this runs every time a workspace is read).
  const keep = (item, clean) => { for (const key of Object.keys(item)) if (!(key in clean)) delete item[key]; return Object.assign(item, clean); };
  db.props = (Array.isArray(db.props) ? db.props : []).filter((prop) => prop && typeof prop === 'object').map((prop) => keep(prop, cleanProp(prop)));
  if (!db.props.some((prop) => prop.type === 'title')) db.props.unshift(cleanProp({ name: 'Name', type: 'title' }));
  // One title, and it comes first.
  const title = db.props.find((prop) => prop.type === 'title');
  db.props = [title, ...db.props.filter((prop) => prop !== title).map((prop) => (prop.type === 'title' ? { ...prop, type: 'text' } : prop))];
  db.records = (Array.isArray(db.records) ? db.records : []).filter((item) => item && item.id);
  for (const record of db.records) {
    record.values = record.values && typeof record.values === 'object' && !Array.isArray(record.values) ? record.values : {};
    record.body = String(record.body || '');
    record.icon = String(record.icon || '');
    for (const key of ['createdBy', 'created', 'updatedBy', 'updated']) record[key] = String(record[key] || '');
  }
  db.views = (Array.isArray(db.views) ? db.views : []).filter((view) => view && typeof view === 'object').map((view) => keep(view, cleanView(view, db.props)));
  if (!db.views.length) db.views.push(cleanView({ name: 'Table', type: 'table' }, db.props));
  delete page.columns;
  delete page.rows;
  return db;
}

function mustTable(ws, pageId, actorId) {
  const page = (ws.articles || []).find((item) => item.id === pageId);
  if (!page || page.kind !== 'table') throw new Error('not-found');
  if (!canEditPage(page, actorId)) throw new Error('permission');
  ensureDatabase(page);
  return page;
}

function touched(page, actorId) {
  page.updated = nowIso();
  page.lastEditorId = actorId || page.lastEditorId || '';
}

export function propOf(db, propId) {
  return (db?.props || []).find((prop) => prop.id === propId) || null;
}

/** Finds a database page by id among the readable articles. */
function tablePage(ws, pageId) {
  const page = (ws.articles || []).find((item) => item.id === pageId && item.kind === 'table' && !item.trashed);
  if (page) ensureDatabase(page);
  return page || null;
}

// ── Properties ──

export function addProp(ws, pageId, input, actorId) {
  const page = mustTable(ws, pageId, actorId);
  const name = String(input?.name || '').trim();
  if (!name) throw new Error('name-required');
  if (page.db.props.some((prop) => prop.name === name)) throw new Error('duplicate-key');
  if (input.type === 'title') throw new Error('duplicate-key');
  const prop = cleanProp({ ...input, id: uid('pp'), name, options: input.type === 'status' && !input.options ? STATUS_OPTIONS() : input.options });
  if (prop.type === 'formula' && prop.formula) parseFormula(prop.formula);
  if (prop.type === 'relation') linkRelation(ws, page, prop, input.twoWay, actorId);
  page.db.props.push(prop);
  touched(page, actorId);
  return prop;
}

/** A two-way relation adds the matching property in the other database (when it is another one). */
function linkRelation(ws, page, prop, twoWay, actorId) {
  const target = tablePage(ws, prop.relation.pageId);
  if (!target) throw new Error('not-found');
  if (!twoWay || target.id === page.id || !canEditPage(target, actorId)) return;
  let name = page.title;
  for (let n = 2; target.db.props.some((item) => item.name === name); n += 1) name = `${page.title} ${n}`;
  const back = cleanProp({ id: uid('pp'), name, type: 'relation', relation: { pageId: page.id, backProp: prop.id } });
  target.db.props.push(back);
  prop.relation.backProp = back.id;
}

export function updateProp(ws, pageId, propId, patch, actorId) {
  const page = mustTable(ws, pageId, actorId);
  const prop = propOf(page.db, propId);
  if (!prop) throw new Error('not-found');
  if (patch.name !== undefined) {
    const name = String(patch.name).trim();
    if (!name) throw new Error('name-required');
    if (page.db.props.some((item) => item !== prop && item.name === name)) throw new Error('duplicate-key');
    // Formulas name properties: a rename carries into them.
    for (const other of page.db.props) {
      if (other.type === 'formula' && other.formula) other.formula = other.formula.split(`prop("${prop.name}")`).join(`prop("${name}")`);
    }
    prop.name = name;
  }
  if (patch.type !== undefined && patch.type !== prop.type) {
    if (prop.type === 'title' || patch.type === 'title') throw new Error('permission');
    const next = cleanProp({ ...prop, type: patch.type, options: prop.options, relation: patch.relation, rollup: patch.rollup, formula: patch.formula ?? prop.formula });
    if (next.type === 'status' && !next.options?.length) next.options = STATUS_OPTIONS();
    convertValues(page.db, prop, next);
    Object.keys(prop).forEach((key) => delete prop[key]);
    Object.assign(prop, next);
  }
  if (patch.formula !== undefined && prop.type === 'formula') {
    if (String(patch.formula).trim()) parseFormula(patch.formula);
    prop.formula = String(patch.formula);
  }
  if (patch.rollup && prop.type === 'rollup') prop.rollup = cleanProp({ type: 'rollup', rollup: { ...prop.rollup, ...patch.rollup } }).rollup;
  if (patch.relation && prop.type === 'relation') {
    prop.relation = { pageId: String(patch.relation.pageId || ''), backProp: '' };
    linkRelation(ws, page, prop, patch.relation.twoWay, actorId);
  }
  if (patch.format !== undefined && prop.type === 'number') prop.format = cleanProp({ type: 'number', format: patch.format }).format;
  if (Array.isArray(patch.options) && prop.options) prop.options = cleanProp({ type: prop.type, options: patch.options }).options;
  touched(page, actorId);
  return prop;
}

/** Keeps what it can of the values when a property changes type (text ↔ select names, numbers, dates…). */
function convertValues(db, from, to) {
  for (const record of db.records) {
    const old = record.values[from.id];
    const words = Array.isArray(old)
      ? old.map((id) => from.options?.find((item) => item.id === id)?.name || id)
      : (from.options ? [from.options.find((item) => item.id === old)?.name || ''] : [old === true ? 'true' : old === false ? '' : String(old ?? '')]);
    const names = words.flatMap((word) => String(word).split(',')).map((word) => word.trim()).filter(Boolean);
    let value = '';
    if (to.type === 'number') value = names.length && Number.isFinite(Number(names[0])) ? Number(names[0]) : '';
    else if (to.type === 'checkbox') value = truthy(names[0] || '');
    else if (WITH_OPTIONS.has(to.type)) {
      const ids = names.map((name) => optionFor(to, name).id);
      value = to.type === 'multi' ? ids : (ids[0] || '');
    } else if (to.type === 'date') value = /^\d{4}-\d{2}-\d{2}$/.test(names[0] || '') ? names[0] : '';
    else if (['person', 'relation'].includes(to.type)) value = [];
    else if (COMPUTED.has(to.type)) value = undefined;
    else value = names.join(', ');
    if (value === undefined) delete record.values[from.id];
    else record.values[from.id] = value;
  }
}

/** The option with that name, made (with the next colour) when there is none. */
function optionFor(prop, name) {
  const found = prop.options.find((item) => item.name === name || item.ko === name);
  if (found) return found;
  const option = { id: uid('op'), name, color: OPTION_COLORS[prop.options.length % OPTION_COLORS.length] };
  prop.options.push(option);
  return option;
}

export function removeProp(ws, pageId, propId, actorId) {
  const page = mustTable(ws, pageId, actorId);
  const prop = propOf(page.db, propId);
  if (!prop) throw new Error('not-found');
  if (prop.type === 'title') throw new Error('permission');
  page.db.props = page.db.props.filter((item) => item !== prop);
  for (const record of page.db.records) delete record.values[prop.id];
  for (const other of page.db.props) if (other.type === 'rollup' && other.rollup.relation === prop.id) other.rollup.relation = '';
  page.db.views = page.db.views.map((view) => cleanView(view, page.db.props));
  touched(page, actorId);
}

export function moveProp(ws, pageId, propId, toIndex, actorId) {
  const page = mustTable(ws, pageId, actorId);
  const from = page.db.props.findIndex((prop) => prop.id === propId);
  if (from < 1) throw new Error('not-found');
  const [prop] = page.db.props.splice(from, 1);
  page.db.props.splice(Math.max(1, Math.min(page.db.props.length, Number(toIndex) || 1)), 0, prop);
  touched(page, actorId);
}

// ── Records ──

/** Puts a value in the shape its property keeps; select/multi accept option names and make new options. */
function cleanValue(prop, value) {
  switch (prop.type) {
    case 'number': return value === '' || value === null || value === undefined || !Number.isFinite(Number(value)) ? '' : Number(value);
    case 'checkbox': return value === true || value === 'true' || value === 'on' || value === 1;
    case 'date': return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : '';
    case 'select': case 'status': {
      const word = String(value ?? '').trim();
      if (!word) return '';
      return (prop.options.find((item) => item.id === word) || optionFor(prop, word)).id;
    }
    case 'multi': {
      const list = Array.isArray(value) ? value : String(value ?? '').split(',');
      return [...new Set(list.map((item) => String(item).trim()).filter(Boolean).map((word) => (prop.options.find((item) => item.id === word) || optionFor(prop, word)).id))];
    }
    case 'person': case 'relation': return [...new Set((Array.isArray(value) ? value : String(value ?? '').split(',')).map((item) => String(item).trim()).filter(Boolean))];
    default: return String(value ?? '');
  }
}

export function addRecord(ws, pageId, values, actorId) {
  const page = mustTable(ws, pageId, actorId);
  const record = { id: uid('rc'), values: {}, body: '', icon: '', createdBy: actorId || '', created: nowIso(), updatedBy: actorId || '', updated: nowIso() };
  for (const prop of page.db.props) {
    if (COMPUTED.has(prop.type)) continue;
    const given = values?.[prop.id] ?? values?.[prop.name];
    if (given !== undefined) record.values[prop.id] = cleanValue(prop, given);
  }
  page.db.records.push(record);
  syncBack(ws, page, record, actorId);
  touched(page, actorId);
  return record;
}

export function updateRecord(ws, pageId, recordId, patch, actorId) {
  const page = mustTable(ws, pageId, actorId);
  const record = page.db.records.find((item) => item.id === recordId);
  if (!record) throw new Error('not-found');
  for (const [key, given] of Object.entries(patch?.values || {})) {
    const prop = propOf(page.db, key) || page.db.props.find((item) => item.name === key);
    if (!prop || COMPUTED.has(prop.type)) continue;
    record.values[prop.id] = cleanValue(prop, given);
  }
  if (patch?.body !== undefined) record.body = String(patch.body);
  if (patch?.icon !== undefined) record.icon = String(patch.icon).slice(0, 8);
  record.updatedBy = actorId || '';
  record.updated = nowIso();
  syncBack(ws, page, record, actorId);
  touched(page, actorId);
  return record;
}

/** Keeps two-way relations matched: the related records point back at this one (and only those). */
function syncBack(ws, page, record, actorId) {
  for (const prop of page.db.props) {
    if (prop.type !== 'relation' || !prop.relation.backProp) continue;
    const target = tablePage(ws, prop.relation.pageId);
    const back = target && propOf(target.db, prop.relation.backProp);
    if (!back || !canEditPage(target, actorId)) continue;
    const linked = new Set(record.values[prop.id] || []);
    for (const other of target.db.records) {
      const list = Array.isArray(other.values[back.id]) ? other.values[back.id] : [];
      const has = list.includes(record.id);
      if (linked.has(other.id) && !has) other.values[back.id] = [...list, record.id];
      if (!linked.has(other.id) && has) other.values[back.id] = list.filter((id) => id !== record.id);
    }
  }
}

export function removeRecord(ws, pageId, recordId, actorId) {
  const page = mustTable(ws, pageId, actorId);
  const record = page.db.records.find((item) => item.id === recordId);
  if (!record) throw new Error('not-found');
  page.db.records = page.db.records.filter((item) => item !== record);
  // Relations elsewhere forget it.
  for (const other of ws.articles || []) {
    if (other.kind !== 'table' || !other.db) continue;
    for (const prop of other.db.props) {
      if (prop.type !== 'relation' || prop.relation.pageId !== page.id) continue;
      for (const item of other.db.records) if (Array.isArray(item.values[prop.id])) item.values[prop.id] = item.values[prop.id].filter((id) => id !== record.id);
    }
  }
  touched(page, actorId);
}

export function duplicateRecord(ws, pageId, recordId, actorId) {
  const page = mustTable(ws, pageId, actorId);
  const source = page.db.records.find((item) => item.id === recordId);
  if (!source) throw new Error('not-found');
  const copy = { ...structuredClone(source), id: uid('rc'), createdBy: actorId || '', created: nowIso(), updatedBy: actorId || '', updated: nowIso() };
  page.db.records.splice(page.db.records.indexOf(source) + 1, 0, copy);
  touched(page, actorId);
  return copy;
}

// ── Views ──

export function addView(ws, pageId, input, actorId) {
  const page = mustTable(ws, pageId, actorId);
  const view = cleanView({ ...input, id: uid('dv') }, page.db.props);
  // A board groups by the first choice property; a calendar or timeline uses the first date.
  if (view.type === 'board' && !view.groupBy) view.groupBy = page.db.props.find((prop) => ['status', 'select'].includes(prop.type))?.id || '';
  if (['calendar', 'timeline'].includes(view.type) && !view.dateProp) view.dateProp = page.db.props.find((prop) => ['date', 'created'].includes(prop.type))?.id || '';
  page.db.views.push(view);
  touched(page, actorId);
  return view;
}

export function updateView(ws, pageId, viewId, patch, actorId) {
  const page = mustTable(ws, pageId, actorId);
  const index = page.db.views.findIndex((item) => item.id === viewId);
  if (index < 0) throw new Error('not-found');
  // The same object changes, so whoever holds the view sees the change.
  const view = page.db.views[index];
  const clean = cleanView({ ...view, ...patch, id: viewId }, page.db.props);
  for (const key of Object.keys(view)) if (!(key in clean)) delete view[key];
  Object.assign(view, clean);
  touched(page, actorId);
  return view;
}

export function removeView(ws, pageId, viewId, actorId) {
  const page = mustTable(ws, pageId, actorId);
  if (page.db.views.length <= 1) throw new Error('permission');
  page.db.views = page.db.views.filter((item) => item.id !== viewId);
  touched(page, actorId);
}

// ── Reading values ──

/** A record's value of one property, with computed ones worked out (formulas may read each other, not loop). */
export function valueOf(ws, page, record, prop, seen = new Set()) {
  if (!prop || !record) return '';
  switch (prop.type) {
    case 'created': return String(record.created || '').slice(0, 10);
    case 'updated': return String(record.updated || record.created || '').slice(0, 10);
    case 'creator': return record.createdBy ? [record.createdBy] : [];
    case 'updater': return record.updatedBy ? [record.updatedBy] : [];
    case 'formula': {
      if (seen.has(prop.id) || !prop.formula) return '';
      const next = new Set(seen).add(prop.id);
      const result = runFormula(prop.formula, (name) => {
        const other = page.db.props.find((item) => item.name === name);
        if (!other) throw new Error(`formula: no property "${name}"`);
        const value = valueOf(ws, page, record, other, next);
        return plainValue(ws, page, other, value);
      });
      return result.error ? { error: result.error } : result.value;
    }
    case 'rollup': {
      const relation = propOf(page.db, prop.rollup.relation);
      const target = relation && tablePage(ws, relation.relation.pageId);
      if (!target) return '';
      const linked = (record.values[relation.id] || []).map((id) => target.db.records.find((item) => item.id === id)).filter(Boolean);
      const targetProp = propOf(target.db, prop.rollup.target) || target.db.props[0];
      const values = linked.map((item) => valueOf(ws, target, item, targetProp, seen));
      return rollup(prop.rollup.fn, values, targetProp, ws, target);
    }
    default: {
      const value = record.values[prop.id];
      if (value === undefined) return ['multi', 'person', 'relation'].includes(prop.type) ? [] : prop.type === 'checkbox' ? false : '';
      return value;
    }
  }
}

/** What a formula sees: option names instead of ids, people's names, related records' titles. */
function plainValue(ws, page, prop, value) {
  if (value && typeof value === 'object' && !Array.isArray(value) && value.error) return '';
  if (['select', 'status'].includes(prop.type)) return prop.options.find((item) => item.id === value)?.name || '';
  if (prop.type === 'multi') return (value || []).map((id) => prop.options.find((item) => item.id === id)?.name || '').filter(Boolean);
  if (['person', 'creator', 'updater'].includes(prop.type)) return (value || []).map((id) => (ws.users || []).find((user) => user.id === id)?.name || '').filter(Boolean);
  if (prop.type === 'relation') {
    const target = tablePage(ws, prop.relation.pageId);
    return (value || []).map((id) => target?.db.records.find((item) => item.id === id)).filter(Boolean).map((item) => recordTitle(target, item));
  }
  return value;
}

function rollup(fn, values, prop, ws, target) {
  const filled = values.filter((value) => !isEmpty(value) && !(value && typeof value === 'object' && !Array.isArray(value)));
  const numbers = filled.map(Number).filter(Number.isFinite);
  const days = filled.map(String).filter((value) => /^\d{4}-\d{2}-\d{2}/.test(value)).sort();
  switch (fn) {
    case 'count': return values.length;
    case 'countValues': return filled.flat().length;
    case 'countEmpty': return values.length - filled.length;
    case 'countNotEmpty': return filled.length;
    case 'percentChecked': return values.length ? Math.round((values.filter((value) => value === true).length / values.length) * 100) : 0;
    case 'sum': return numbers.reduce((total, n) => total + n, 0);
    case 'average': return numbers.length ? Math.round((numbers.reduce((total, n) => total + n, 0) / numbers.length) * 100) / 100 : '';
    case 'min': return numbers.length ? Math.min(...numbers) : '';
    case 'max': return numbers.length ? Math.max(...numbers) : '';
    case 'earliest': return days[0] || '';
    case 'latest': return days.at(-1) || '';
    default: return values.flatMap((value) => {
      const plain = plainValue(ws, target, prop, value);
      return Array.isArray(plain) ? plain : (isEmpty(plain) ? [] : [plain]);
    });
  }
}

export function recordTitle(page, record) {
  const title = page?.db?.props?.[0];
  return String(record?.values?.[title?.id] || '').trim();
}

/** A value as text, for cells, cards, sorting by text and exports. */
export function displayValue(ws, page, record, prop, english = false) {
  const value = valueOf(ws, page, record, prop);
  if (value && typeof value === 'object' && !Array.isArray(value) && value.error) return '#ERR';
  if (prop.type === 'checkbox') return value ? '✓' : '';
  if (prop.type === 'number' && value !== '') return formatNumber(value, prop.format);
  const plain = plainValue(ws, page, prop, value);
  if (['select', 'status'].includes(prop.type) && english === false) {
    const option = prop.options.find((item) => item.id === value);
    return option?.ko || option?.name || '';
  }
  if (Array.isArray(plain)) return plain.join(', ');
  if (typeof plain === 'number') return String(Math.round(plain * 1e6) / 1e6);
  if (plain === true) return '✓';
  if (plain === false) return '';
  return String(plain ?? '');
}

export function formatNumber(value, format = 'plain') {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  if (format === 'comma') return n.toLocaleString('en-US');
  if (format === 'percent') return `${Math.round(n * 10000) / 100}%`;
  if (format === 'won') return `₩${n.toLocaleString('en-US')}`;
  if (format === 'dollar') return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return String(n);
}

// ── Views at work: filtering, sorting, grouping ──

const DAY = 86400000;

function matches(ws, page, record, filter, now) {
  const prop = propOf(page.db, filter.prop);
  if (!prop) return true;
  const raw = valueOf(ws, page, record, prop);
  const kind = filterKind(prop.type);
  const empty = isEmpty(raw) || raw === false;
  const want = filter.value;
  switch (filter.op) {
    case 'empty': return empty;
    case 'notEmpty': return !empty;
    case 'checked': return raw === true;
    case 'unchecked': return raw !== true;
  }
  if (kind === 'number') {
    if (raw === '' || want === '' || want === undefined) return true;
    const a = Number(raw); const b = Number(want);
    return { eq: a === b, ne: a !== b, gt: a > b, lt: a < b, gte: a >= b, lte: a <= b }[filter.op] ?? true;
  }
  if (kind === 'select') {
    if (!want) return true;
    return filter.op === 'isNot' ? raw !== want : raw === want;
  }
  if (kind === 'multi') {
    if (!want) return true;
    const has = (Array.isArray(raw) ? raw : []).includes(want);
    return filter.op === 'hasNot' ? !has : has;
  }
  if (kind === 'date') {
    const day = String(raw || '').slice(0, 10);
    const today = new Date(now).toISOString().slice(0, 10);
    if (filter.op === 'pastWeek') return Boolean(day) && day <= today && day >= new Date(now - 7 * DAY).toISOString().slice(0, 10);
    if (filter.op === 'nextWeek') return Boolean(day) && day >= today && day <= new Date(now + 7 * DAY).toISOString().slice(0, 10);
    if (!want) return true;
    if (filter.op === 'before') return Boolean(day) && day < want;
    if (filter.op === 'after') return Boolean(day) && day > want;
    return day === want;
  }
  const text = displayValue(ws, page, record, prop, true).toLowerCase();
  const word = String(want ?? '').toLowerCase();
  if (!word) return true;
  return { contains: text.includes(word), notContains: !text.includes(word), is: text === word, isNot: text !== word }[filter.op] ?? true;
}

function sortKey(ws, page, record, prop) {
  const value = valueOf(ws, page, record, prop);
  if (prop.type === 'number' || typeof value === 'number') return value === '' ? null : Number(value);
  if (prop.type === 'checkbox') return value ? 1 : 0;
  if (['select', 'status'].includes(prop.type)) { const at = prop.options.findIndex((item) => item.id === value); return at < 0 ? null : at; }
  const text = displayValue(ws, page, record, prop, true);
  return text === '' ? null : text.toLowerCase();
}

/** The records a view shows, filtered and sorted (records keep their own order when no sort is set). */
export function viewRecords(ws, page, view, { now = Date.now(), search = '' } = {}) {
  ensureDatabase(page);
  let records = page.db.records.filter((record) => (view?.filters || []).every((filter) => matches(ws, page, record, filter, now)));
  const word = String(search || '').trim().toLowerCase();
  if (word) records = records.filter((record) => page.db.props.some((prop) => displayValue(ws, page, record, prop, true).toLowerCase().includes(word) || displayValue(ws, page, record, prop, false).toLowerCase().includes(word)));
  const sorts = (view?.sorts || []).map((sort) => ({ ...sort, prop: propOf(page.db, sort.prop) })).filter((sort) => sort.prop);
  if (sorts.length) {
    const keyed = records.map((record, index) => ({ record, index, keys: sorts.map((sort) => sortKey(ws, page, record, sort.prop)) }));
    keyed.sort((a, b) => {
      for (let i = 0; i < sorts.length; i += 1) {
        const x = a.keys[i]; const y = b.keys[i];
        if (x === y) continue;
        if (x === null) return 1;
        if (y === null) return -1;
        const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
        if (order) return sorts[i].dir === 'desc' ? -order : order;
      }
      return a.index - b.index;
    });
    records = keyed.map((item) => item.record);
  }
  return records;
}

/** A board's columns: one per option (or person, or checked/unchecked), plus "No value" when some have none. */
export function viewGroups(ws, page, view, records, english = false) {
  const prop = propOf(page.db, view?.groupBy);
  if (!prop) return [{ id: '', name: english ? 'All' : '모두', color: 'gray', records }];
  let groups;
  if (prop.options) groups = prop.options.map((option) => ({ id: option.id, name: english ? option.name : (option.ko || option.name), color: option.color, records: [] }));
  else if (prop.type === 'checkbox') groups = [{ id: 'true', name: '✓', color: 'green', records: [] }, { id: 'false', name: '—', color: 'gray', records: [] }];
  else if (['person', 'creator', 'updater'].includes(prop.type)) {
    const ids = [...new Set(records.flatMap((record) => valueOf(ws, page, record, prop)))];
    groups = ids.map((id) => ({ id, name: (ws.users || []).find((user) => user.id === id)?.name || id, color: 'blue', records: [] }));
  } else {
    const names = [...new Set(records.map((record) => displayValue(ws, page, record, prop, english)).filter(Boolean))];
    groups = names.map((name) => ({ id: name, name, color: 'gray', records: [] }));
  }
  const none = { id: '', name: english ? 'No value' : '값 없음', color: 'gray', records: [] };
  for (const record of records) {
    const value = valueOf(ws, page, record, prop);
    const keys = prop.type === 'checkbox' ? [String(Boolean(value))]
      : Array.isArray(value) ? value
        : prop.options ? [value]
          : [displayValue(ws, page, record, prop, english)];
    const homes = keys.map((key) => groups.find((group) => group.id === key)).filter(Boolean);
    if (homes.length) homes.forEach((group) => group.records.push(record));
    else none.records.push(record);
  }
  return none.records.length ? [...groups, none] : groups;
}

/** Moving a card on a board: the record takes the column's value (a multi-select or person list swaps one for it). */
export function moveToGroup(ws, pageId, recordId, viewId, fromGroup, toGroup, actorId) {
  const page = mustTable(ws, pageId, actorId);
  const view = page.db.views.find((item) => item.id === viewId);
  const prop = propOf(page.db, view?.groupBy);
  const record = page.db.records.find((item) => item.id === recordId);
  if (!prop || !record) throw new Error('not-found');
  if (COMPUTED.has(prop.type)) throw new Error('permission');
  if (prop.type === 'checkbox') return updateRecord(ws, pageId, recordId, { values: { [prop.id]: toGroup === 'true' } }, actorId);
  if (Array.isArray(record.values[prop.id]) || ['multi', 'person', 'relation'].includes(prop.type)) {
    const list = (record.values[prop.id] || []).filter((id) => id !== fromGroup);
    return updateRecord(ws, pageId, recordId, { values: { [prop.id]: toGroup ? [...list, toGroup] : list } }, actorId);
  }
  return updateRecord(ws, pageId, recordId, { values: { [prop.id]: toGroup } }, actorId);
}

/** Other database pages a relation may point to (the person can read them through `readable`). */
export function relationTargets(ws, readable = () => true) {
  return (ws.articles || []).filter((page) => page.kind === 'table' && !page.trashed && readable(page));
}

/** The formulas that read a property by name (to warn before deleting it). */
export function formulasUsing(page, name) {
  return (page.db?.props || []).filter((prop) => prop.type === 'formula' && prop.formula && (() => { try { return formulaProps(parseFormula(prop.formula)).has(name); } catch { return false; } })());
}

/** The table as plain rows (for copies, exports and search). */
export function databaseRows(ws, page, english = false) {
  ensureDatabase(page);
  const props = page.db.props;
  return { columns: props.map((prop) => prop.name), rows: page.db.records.map((record) => props.map((prop) => displayValue(ws, page, record, prop, english))) };
}

/** A new database's first properties and views, named in the screen language: Name, Status, Tags, Date. */
export function startDatabase(ws, pageId, english, actorId) {
  const page = mustTable(ws, pageId, actorId);
  const name = (ko, en) => (english ? en : ko);
  page.db.props[0].name = name('이름', 'Name');
  addProp(ws, pageId, { name: name('상태', 'Status'), type: 'status' }, actorId);
  addProp(ws, pageId, { name: name('태그', 'Tags'), type: 'multi' }, actorId);
  addProp(ws, pageId, { name: name('날짜', 'Date'), type: 'date' }, actorId);
  page.db.views[0].name = name('표', 'Table');
  addView(ws, pageId, { name: name('보드', 'Board'), type: 'board' }, actorId);
  addView(ws, pageId, { name: name('달력', 'Calendar'), type: 'calendar' }, actorId);
  return page;
}
