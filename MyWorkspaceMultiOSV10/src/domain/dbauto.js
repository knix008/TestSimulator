// Database automations: "when a record is added / a property changes (and these conditions hold), do this".
//
//   page.db.automations = [{
//     id, name, on, createdBy,
//     trigger: { type: 'added' | 'edited', prop: '' (any) | propId, to: '' (any value) | value },
//     when:    [{ prop, op, value }]          view filters the record must also pass (all of them)
//     actions: [
//       { type: 'set', prop, value }                         this record's property gets a value
//       { type: 'add', pageId, title, link }                 a record in another database (link: a relation
//                                                            property here that will point at it)
//       { type: 'edit', relation, prop, value }              the records this one links to through `relation`
//       { type: 'notify', people: [userIds], personProp, creator, text }   inbox notices
//       { type: 'webhook', url }                             the service posts the record as JSON
//     ],
//     runs, lastRun, log: [{ at, recordId, title, note }]   the last few runs, newest first
//   }]
//
// Values may be tokens: @me (the person who made the change), @today, @clear, @this (this record, for a
// relation), and text may name {title}. What an automation does starts no other automation, so two cannot
// feed each other. People who may only read the database (sending an open form) run none.

import { canEditPage } from './wiki.js';
import { inboxPush } from './notices.js';
import { addRecord, cleanValue, isComputed, propOf, recordMatches, recordTitle, updateRecord } from './database.js';
import { nowIso, uid } from './util.js';

export const AUTO_TRIGGERS = ['added', 'edited'];
export const AUTO_ACTIONS = ['set', 'add', 'edit', 'notify', 'webhook'];
const LOG_SIZE = 10;

/** Webhooks to send once the change is saved (the page cannot post them itself; the service does). */
const outbox = [];

/** The webhooks waiting to go out, emptied. */
export function takeWebhooks() {
  return outbox.splice(0, outbox.length);
}

let running = 0;

function cleanAction(action, props) {
  const has = (id, ok = () => true) => props.some((prop) => prop.id === id && ok(prop));
  const settable = (prop) => !isComputed(prop.type);
  const type = AUTO_ACTIONS.includes(action?.type) ? action.type : '';
  if (type === 'set') return { type, prop: has(action.prop, settable) ? action.prop : '', value: action.value ?? '' };
  if (type === 'add') return { type, pageId: String(action.pageId || ''), title: String(action.title || '').slice(0, 200), link: has(action.link, (prop) => prop.type === 'relation') ? action.link : '' };
  if (type === 'edit') return { type, relation: has(action.relation, (prop) => prop.type === 'relation') ? action.relation : '', prop: String(action.prop || ''), value: action.value ?? '' };
  if (type === 'notify') {
    return {
      type,
      people: [...new Set((Array.isArray(action.people) ? action.people : []).map(String).filter(Boolean))],
      personProp: has(action.personProp, (prop) => ['person', 'creator', 'updater'].includes(prop.type)) ? action.personProp : '',
      creator: Boolean(action.creator),
      text: String(action.text || '').slice(0, 300),
    };
  }
  if (type === 'webhook') return { type, url: /^https?:\/\//i.test(String(action.url || '').trim()) ? String(action.url).trim().slice(0, 500) : '' };
  return null;
}

/** An automation in the shape it is kept (unknown properties dropped, at most one of each trigger). */
export function cleanAutomation(item, props) {
  const has = (id) => props.some((prop) => prop.id === id);
  const trigger = item?.trigger || {};
  return {
    id: String(item?.id || uid('au')),
    name: String(item?.name || '').trim().slice(0, 80),
    on: item?.on !== false,
    createdBy: String(item?.createdBy || ''),
    trigger: {
      type: AUTO_TRIGGERS.includes(trigger.type) ? trigger.type : 'added',
      prop: has(trigger.prop) ? trigger.prop : '',
      to: trigger.to ?? '',
    },
    when: (Array.isArray(item?.when) ? item.when : []).filter((filter) => filter && has(filter.prop)).map((filter) => ({ prop: filter.prop, op: String(filter.op || 'is'), value: filter.value ?? '' })),
    actions: (Array.isArray(item?.actions) ? item.actions : []).map((action) => cleanAction(action, props)).filter(Boolean).slice(0, 10),
    runs: Math.max(0, Number(item?.runs) || 0),
    lastRun: String(item?.lastRun || ''),
    log: (Array.isArray(item?.log) ? item.log : []).slice(0, LOG_SIZE),
  };
}

function automationOf(page, automationId) {
  const item = (page.db.automations || []).find((entry) => entry.id === automationId);
  if (!item) throw new Error('not-found');
  return item;
}

function editable(ws, pageId, actorId) {
  const page = (ws.articles || []).find((item) => item.id === pageId && item.kind === 'table');
  if (!page) throw new Error('not-found');
  if (!canEditPage(page, actorId)) throw new Error('permission');
  if (page.locked) throw new Error('page-locked');
  page.db.automations = Array.isArray(page.db.automations) ? page.db.automations : [];
  return page;
}

export function addAutomation(ws, pageId, input, actorId) {
  const page = editable(ws, pageId, actorId);
  const item = cleanAutomation({ ...input, id: uid('au'), createdBy: actorId, runs: 0, lastRun: '', log: [] }, page.db.props);
  if (!item.name) item.name = `Automation ${page.db.automations.length + 1}`;
  page.db.automations.push(item);
  page.updated = nowIso();
  return item;
}

export function updateAutomation(ws, pageId, automationId, patch, actorId) {
  const page = editable(ws, pageId, actorId);
  const item = automationOf(page, automationId);
  const next = cleanAutomation({ ...item, ...patch, id: item.id, createdBy: item.createdBy, runs: item.runs, lastRun: item.lastRun, log: item.log }, page.db.props);
  Object.assign(item, next);
  page.updated = nowIso();
  return item;
}

export function removeAutomation(ws, pageId, automationId, actorId) {
  const page = editable(ws, pageId, actorId);
  automationOf(page, automationId);
  page.db.automations = page.db.automations.filter((entry) => entry.id !== automationId);
  page.updated = nowIso();
}

// ── Running ──

function same(a, b) {
  return JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
}

/** True when a changed value is the one the trigger waits for ('' means any value). */
function reached(prop, value, to) {
  if (to === '' || to === undefined || to === null) return true;
  if (!prop) return false;
  if (prop.type === 'checkbox') return Boolean(value) === (to === true || to === 'true');
  if (Array.isArray(value)) return value.includes(to);
  if (['select', 'status'].includes(prop.type)) return value === to || prop.options?.find((item) => item.id === value)?.name === to;
  return String(value ?? '').toLowerCase() === String(to).toLowerCase();
}

function fill(text, page, record) {
  return String(text || '').split('{title}').join(recordTitle(page, record));
}

/** A value for a property, tokens worked out. */
function valueFor(prop, value, actorId, record, page) {
  const today = nowIso().slice(0, 10);
  if (value === '@clear') return ['multi', 'person', 'relation'].includes(prop.type) ? [] : (prop.type === 'checkbox' ? false : '');
  if (value === '@today') return today;
  if (value === '@me') return prop.type === 'person' ? [actorId] : actorId;
  if (value === '@this') return prop.type === 'relation' ? [record.id] : recordTitle(page, record);
  if (typeof value === 'string' && prop.type !== 'checkbox' && !['person', 'relation', 'multi'].includes(prop.type)) return fill(value, page, record);
  return value;
}

function tableOf(ws, pageId) {
  return (ws.articles || []).find((item) => item.id === pageId && item.kind === 'table' && !item.trashed) || null;
}

function perform(ws, page, record, action, actorId) {
  if (action.type === 'set') {
    const prop = propOf(page.db, action.prop);
    if (!prop) return 'no-property';
    record.values[prop.id] = cleanValue(prop, valueFor(prop, action.value, actorId, record, page));
    return '';
  }
  if (action.type === 'add') {
    const target = tableOf(ws, action.pageId);
    if (!target) return 'not-found';
    if (!canEditPage(target, actorId) || target.locked) return 'permission';
    const title = fill(action.title, page, record) || recordTitle(page, record);
    const made = addRecord(ws, target.id, { [target.db.props[0].id]: title }, actorId);
    const link = propOf(page.db, action.link);
    if (link && link.relation?.pageId === target.id) {
      updateRecord(ws, page.id, record.id, { values: { [link.id]: [...(record.values[link.id] || []), made.id] } }, actorId);
    }
    return '';
  }
  if (action.type === 'edit') {
    const relation = propOf(page.db, action.relation);
    const target = relation && tableOf(ws, relation.relation?.pageId);
    if (!target) return 'not-found';
    if (!canEditPage(target, actorId) || target.locked) return 'permission';
    const prop = propOf(target.db, action.prop);
    if (!prop || isComputed(prop.type)) return 'no-property';
    for (const id of record.values[relation.id] || []) {
      const other = target.db.records.find((item) => item.id === id);
      if (other) updateRecord(ws, target.id, other.id, { values: { [prop.id]: valueFor(prop, action.value, actorId, record, page) } }, actorId);
    }
    return '';
  }
  if (action.type === 'notify') {
    const people = new Set(action.people);
    const named = propOf(page.db, action.personProp);
    if (named?.type === 'person') for (const id of record.values[named.id] || []) people.add(id);
    if (named?.type === 'creator' || action.creator) people.add(record.createdBy);
    if (named?.type === 'updater') people.add(record.updatedBy);
    people.delete('');
    // actorId '' so the person who made the change also hears of it when named; `by` says who it was.
    inboxPush(ws, [...people], {
      actorId: '', by: actorId, kind: 'automation', issueId: '', issueKey: page.title,
      pageId: page.id, spaceId: page.spaceId, recordId: record.id, summary: recordTitle(page, record),
      text: fill(action.text, page, record),
    });
    return people.size ? '' : 'nobody';
  }
  if (action.type === 'webhook') {
    if (!action.url) return 'no-url';
    const values = {};
    for (const prop of page.db.props) values[prop.name] = record.values[prop.id] ?? null;
    outbox.push({ url: action.url, payload: { database: page.title, databaseId: page.id, recordId: record.id, title: recordTitle(page, record), values, at: nowIso() } });
    return '';
  }
  return 'unknown';
}

/**
 * Runs the automations a change sets off. `changed`: the property ids whose value changed (edits only).
 * Returns how many ran. Nothing here sets off another automation.
 */
export function runAutomations(ws, page, record, event, changed, actorId) {
  const list = page?.db?.automations;
  if (running || !Array.isArray(list) || !list.length || !record) return 0;
  if (!canEditPage(page, actorId)) return 0;
  running += 1;
  let count = 0;
  try {
    for (const item of list) {
      if (!item.on || item.trigger.type !== event) continue;
      if (event === 'edited') {
        if (!changed.size) continue;
        if (item.trigger.prop) {
          if (!changed.has(item.trigger.prop)) continue;
          if (!reached(propOf(page.db, item.trigger.prop), record.values[item.trigger.prop], item.trigger.to)) continue;
        }
      }
      if (!item.when.every((filter) => recordMatches(ws, page, record, filter))) continue;
      const notes = item.actions.map((action) => perform(ws, page, record, action, actorId)).filter(Boolean);
      item.runs += 1;
      item.lastRun = nowIso();
      item.log.unshift({ at: item.lastRun, recordId: record.id, title: recordTitle(page, record), note: notes.join(',') });
      item.log.length = Math.min(item.log.length, LOG_SIZE);
      count += 1;
    }
  } finally {
    running -= 1;
  }
  return count;
}

/** The property ids whose stored value differs between two value maps. */
export function changedProps(before, after) {
  const ids = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  return new Set([...ids].filter((id) => !same(before?.[id], after?.[id])));
}
