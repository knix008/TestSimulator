// Database automations and button properties: the editors (trigger + actions), running a button, and
// the automation runner that watches the workspace (page added / property edited triggers, and the
// clock for scheduled automations and repeating templates).
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { escapeHtml } from './dom.js';
import { openPopover } from './popover.js';
import { COMPUTED_TYPES, orderedProps } from '../domain/database.js';
import {
  SCHEDULES, dueRepeats, instantiateTemplate, isDue, newAutomation, pruneRelations, runActions, triggerFires,
} from '../domain/dbactions.js';
import { weekdayNames } from '../domain/dates.js';
import { L, editSchema, rectOf, typeIcon } from './dbcells.js';

const esc = escapeHtml;
const untitled = () => t('common.untitled');
const clone = (value) => JSON.parse(JSON.stringify(value ?? null));

const WRITABLE = (p) => !COMPUTED_TYPES.has(p.type) && p.type !== 'files';

// ───────────────────────── value controls

/** A control for the value an action writes to `prop` (data-act-field="value"). */
function valueControl(app, prop, value, attrs) {
  if (!prop) return '';
  const sel = (options) => `<select ${attrs}>${options.map(([v, label]) => `<option value="${esc(v)}" ${String(value ?? '') === String(v) ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
  switch (prop.type) {
    case 'select': case 'status': case 'multi_select': return sel([['', t('auto.value.empty')], ...prop.options.map((o) => [o.id, o.name])]);
    case 'checkbox': return sel([['true', t('auto.value.checked')], ['false', t('auto.value.unchecked')], ['toggle', t('auto.value.toggle')]]);
    case 'date': return sel([['today', t('auto.value.today')], ['now', t('auto.value.now')], ['+1', t('auto.value.tomorrow')], ['+7', t('auto.value.nextWeek')], ['-1', t('auto.value.yesterday')], ['', t('auto.value.empty')]]);
    case 'person': return sel([['me', t('auto.value.me')], ...app.ws.data.members.map((m) => [m.id, m.name]), ['', t('auto.value.empty')]]);
    case 'relation': { const target = app.ws.page(prop.databaseId); return sel([['', t('auto.value.empty')], ...(target ? app.ws.rows(target.id).slice(0, 300).map((r) => [r.id, r.title || untitled()]) : [])]); }
    case 'number': return `<input type="text" class="db-input small" ${attrs} value="${esc(value && typeof value === 'object' ? `${value.add >= 0 ? '+' : ''}${value.add}` : value ?? '')}" placeholder="${esc(t('auto.value.numberHint'))}" />`;
    default: return `<input type="text" class="db-input small" ${attrs} value="${esc(value ?? '')}" placeholder="${esc(t('auto.value.text'))}" />`;
  }
}

/** The stored form of a value typed or chosen in a value control. */
function parseControl(prop, raw) {
  if (prop?.type === 'number') {
    const m = /^([+-])(\d+(?:\.\d+)?)$/.exec(String(raw).trim());
    if (m) return { add: Number(m[2]) * (m[1] === '-' ? -1 : 1) };
    return raw === '' ? '' : Number(raw);
  }
  if (prop?.type === 'multi_select' || prop?.type === 'relation') return raw ? [raw] : [];
  return raw;
}
const shownValue = (prop, value) => (Array.isArray(value) ? value[0] ?? '' : value);

// ───────────────────────── actions editor (shared by buttons and automations)

/**
 * HTML of an action list. context: 'button' (all actions), 'row' (automation on a page: no open /
 * confirm) or 'schedule' (no page: add page and notify only).
 */
function actionsHtml(app, db, actions, context) {
  const types = context === 'button' ? ['set', 'add', 'editRelated', 'notify', 'open', 'confirm'] : context === 'row' ? ['set', 'add', 'editRelated', 'notify'] : ['add', 'notify'];
  const props = orderedProps(db).filter(WRITABLE);
  const relations = orderedProps(db).filter((p) => p.type === 'relation');
  const dbs = app.ws.databases();
  const sel = (i, field, options, current) => `<select data-act-i="${i}" data-act-field="${field}">${options.map(([v, label]) => `<option value="${esc(v)}" ${String(current ?? '') === String(v) ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
  const rows = (actions ?? []).map((a, i) => {
    let body = '';
    switch (a.type) {
      case 'set': {
        const prop = db.database.properties[a.prop];
        body = sel(i, 'prop', [['', t('auto.chooseProp')], ...props.map((p) => [p.id, p.name])], a.prop) + (prop ? valueControl(app, prop, shownValue(prop, a.value), `data-act-i="${i}" data-act-field="value"`) : '');
        break;
      }
      case 'add': {
        const target = app.ws.page(a.dbId) ?? db;
        const back = orderedProps(target).filter((p) => p.type === 'relation' && p.databaseId === db.id);
        body = sel(i, 'dbId', dbs.map((d) => [d.id, d.title || untitled()]), a.dbId ?? db.id)
          + `<input type="text" class="db-input small" data-act-i="${i}" data-act-field="title" value="${esc(a.title ?? '')}" placeholder="${esc(t('auto.pageTitle'))}" />`
          + (context !== 'schedule' && back.length ? sel(i, 'relateProp', [['', t('auto.noRelate')], ...back.map((p) => [p.id, t('auto.relateVia', { name: p.name })])], a.relateProp ?? '') : '');
        break;
      }
      case 'editRelated': {
        const rel = db.database.properties[a.relationProp];
        const target = rel ? app.ws.page(rel.databaseId) : null;
        const tprop = target?.database.properties[a.prop];
        body = sel(i, 'relationProp', [['', t('auto.chooseRelation')], ...relations.map((p) => [p.id, p.name])], a.relationProp)
          + (target ? sel(i, 'prop', [['', t('auto.chooseProp')], ...orderedProps(target).filter(WRITABLE).map((p) => [p.id, p.name])], a.prop) : '')
          + (tprop ? valueControl(app, tprop, shownValue(tprop, a.value), `data-act-i="${i}" data-act-field="value"`) : '');
        break;
      }
      case 'notify': body = `<input type="text" class="db-input" data-act-i="${i}" data-act-field="text" value="${esc(a.text ?? '')}" placeholder="${esc(t('auto.notifyText'))}" />`; break;
      case 'open': body = sel(i, 'which', [['row', t('auto.open.row')], ['created', t('auto.open.created')]], a.which ?? 'row'); break;
      case 'confirm': body = `<input type="text" class="db-input" data-act-i="${i}" data-act-field="text" value="${esc(a.text ?? '')}" placeholder="${esc(t('auto.confirmText'))}" />`; break;
      default: break;
    }
    return `<div class="db-action-row" data-action-row="${i}"><span class="db-action-num">${i + 1}</span>${sel(i, 'type', types.map((x) => [x, t(`auto.action.${x}`)]), a.type)}<div class="db-action-body">${body}</div>
      <button class="icon-button tiny" data-pop="act-up" data-i="${i}" title="${esc(t('auto.moveUp'))}" ${i === 0 ? 'disabled' : ''}>${icon('moveUpRow', 'icon tiny')}</button>
      <button class="icon-button tiny" data-pop="act-del" data-i="${i}" title="${esc(t('auto.removeAction'))}">${icon('trash', 'icon tiny')}</button></div>`;
  }).join('');
  return `<div class="db-actions">${rows || `<div class="pop-empty">${esc(t('auto.noActions'))}</div>`}
    <div class="pop-actions"><button class="button small" data-pop="act-add">${icon('actionStep')}<span>${esc(t('auto.addAction'))}</span></button></div></div>`;
}

/** Applies an actions-editor change to a list (in place). Returns true when handled. */
function actionsChange(app, db, actions, target) {
  const i = Number(target.dataset.actI);
  const field = target.dataset.actField;
  const a = actions[i];
  if (!a || !field) return false;
  if (field === 'type') { actions[i] = { type: target.value, ...(target.value === 'add' ? { dbId: db.id, title: '' } : {}) }; return true; }
  if (field === 'prop') { a.prop = target.value || null; a.value = null; return true; }
  if (field === 'relationProp') { a.relationProp = target.value || null; a.prop = null; a.value = null; return true; }
  if (field === 'dbId') { a.dbId = target.value; a.relateProp = null; return true; }
  if (field === 'value') {
    const owner = a.type === 'editRelated' ? app.ws.page(db.database.properties[a.relationProp]?.databaseId) : db;
    a.value = parseControl(owner?.database.properties[a.prop], target.value);
    return true;
  }
  a[field] = target.value;
  return true;
}

function actionsClick(actions, target, context) {
  const i = Number(target.dataset.i);
  switch (target.dataset.pop) {
    case 'act-add': actions.push(context === 'schedule' ? { type: 'notify', text: '' } : { type: 'set', prop: null, value: null }); return true;
    case 'act-del': actions.splice(i, 1); return true;
    case 'act-up': if (i > 0) { const [a] = actions.splice(i, 1); actions.splice(i - 1, 0, a); } return true;
    default: return false;
  }
}

// ───────────────────────── button property

/** The button property's actions editor (from the property settings). */
export function buttonActionsPopover(app, dbId, propId, anchor) {
  const get = () => app.ws.page(dbId)?.database.properties[propId];
  const html = () => {
    const prop = get();
    if (!prop) return '';
    return `<div class="db-form db-auto-edit"><div class="pop-head">${icon('propButton', 'icon tiny')}${esc(t('button.actions'))}</div>
      <div class="pop-row"><span>${icon('edit', 'icon tiny')}${esc(t('button.label'))}</span><input type="text" class="db-input" data-btn-label value="${esc(prop.label ?? prop.name)}" /></div>
      ${actionsHtml(app, app.ws.page(dbId), prop.actions ?? [], 'button')}</div>`;
  };
  const edit = (fn) => editSchema(app, dbId, (db) => { const prop = db.properties[propId]; prop.actions ??= []; fn(prop); }, 'db.op.editProperty');
  return openPopover({
    anchor, nested: true, placement: 'right', className: 'db-menu-popover db-auto-popover', width: 560, html: html(),
    onChange: (target, e, p) => {
      if ('btnLabel' in target.dataset) { edit((prop) => { prop.label = target.value.trim() || prop.name; }); return; }
      edit((prop) => { actionsChange(app, app.ws.page(dbId), prop.actions, target); });
      p.update(html());
    },
    onClick: (target, e, p) => { if (!String(target.dataset.pop ?? '').startsWith('act-')) return; edit((prop) => { actionsClick(prop.actions, target, 'button'); }); p.update(html()); },
  });
}

/** Presses a button property on a row: confirmation, then the actions as one undo step, then open. */
export async function runButton(app, rowId, propId) {
  const ws = app.ws;
  const row = ws.page(rowId);
  const db = row ? ws.page(row.parent?.id) : null;
  const prop = db?.database?.properties[propId];
  if (!prop || prop.type !== 'button') return null;
  const actions = prop.actions ?? [];
  for (const a of actions.filter((x) => x.type === 'confirm')) {
    const choice = await app.ask({ icon: 'confirmStep', title: prop.label || prop.name, message: a.text || t('button.confirmDefault'), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'ok', label: t('button.continue'), primary: true }] });
    if (choice !== 'ok') return null;
  }
  const result = ws.change('db.op.button', () => runActions(ws, db, ws.page(rowId), actions, { source: prop.label || prop.name }));
  for (const a of result?.ui ?? []) if (a.type === 'open') { const id = a.which === 'created' ? result.created.at(-1) : rowId; if (id) app.peek(id); }
  return result;
}

// ───────────────────────── automations

const triggerText = (db, auto) => {
  const tr = auto.trigger ?? {};
  if (tr.type === 'added') return t('auto.trigger.addedText');
  if (tr.type === 'edited') {
    const prop = db.database.properties[tr.prop];
    const name = prop?.name ?? '?';
    if (!tr.value || tr.cond === 'any') return t('auto.trigger.editedText', { name });
    const value = prop?.options?.find((o) => o.id === tr.value)?.name ?? tr.value;
    return t('auto.trigger.editedToText', { name, value });
  }
  const time = tr.time ?? '09:00';
  if (tr.every === 'week') return t('auto.trigger.weekText', { day: weekdayNames(L())[Number(tr.weekday ?? 1)], time });
  if (tr.every === 'month') return t('auto.trigger.monthText', { day: tr.day ?? 1, time });
  return t('auto.trigger.dayText', { time });
};

/** Database ⋯ › Automations: the list, and the editor of one automation. */
export function automationsPopover(app, dbId, anchor) {
  const ws = app.ws;
  let editing = null;
  const db = () => ws.page(dbId);
  const list = () => db()?.database.automations ?? [];
  const locked = () => Boolean(db()?.database.locked);
  const listHtml = () => `<div class="db-form db-auto-list"><div class="pop-head">${icon('automation', 'icon tiny')}${esc(t('auto.title'))}</div>
    ${list().map((a) => `<div class="pop-item db-auto-item" data-pop="auto-open" data-id="${esc(a.id)}">${icon(a.trigger?.type === 'schedule' ? 'clock' : 'automation', 'icon tiny')}<span class="db-auto-name"><b>${esc(a.name)}</b><span class="db-muted small">${esc(triggerText(db(), a))} → ${esc(t('auto.actionCount', { count: (a.actions ?? []).length }))}</span></span><span class="grow"></span>
      <label class="db-switch" title="${esc(t('auto.enabled'))}"><input type="checkbox" data-auto-enable="${esc(a.id)}" ${a.enabled ? 'checked' : ''} ${locked() ? 'disabled' : ''} /><i></i></label></div>`).join('') || `<div class="pop-empty">${esc(t('auto.none'))}</div>`}
    ${locked() ? `<div class="pop-note">${icon('lockOn', 'icon tiny')}${esc(t('db.lockedNote'))}</div>` : `<div class="pop-actions"><button class="button small" data-pop="auto-new">${icon('automationAdd')}<span>${esc(t('auto.new'))}</span></button></div>`}</div>`;
  const editHtml = () => {
    const a = list().find((x) => x.id === editing);
    if (!a) { editing = null; return listHtml(); }
    const d = db();
    const tr = a.trigger ?? {};
    const sel = (key, options, current) => `<select data-trig="${key}">${options.map(([v, label]) => `<option value="${esc(v)}" ${String(current ?? '') === String(v) ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
    const row = (glyph, label, control) => `<div class="pop-row"><span>${icon(glyph, 'icon tiny')}${esc(label)}</span>${control}</div>`;
    let trigger = row('trigger', t('auto.when'), sel('type', ['added', 'edited', 'schedule'].map((x) => [x, t(`auto.trigger.${x}`)]), tr.type));
    if (tr.type === 'edited') {
      const prop = d.database.properties[tr.prop];
      trigger += row('propText', t('auto.property'), sel('prop', [['', t('auto.chooseProp')], ...orderedProps(d).filter((p) => p.type !== 'button').map((p) => [p.id, p.name])], tr.prop ?? ''));
      if (prop) trigger += row('filter', t('auto.condition'), sel('cond', [['any', t('auto.cond.any')], ['to', t('auto.cond.to')]], tr.cond ?? 'any'))
        + (tr.cond === 'to' && !COMPUTED_TYPES.has(prop.type) ? row('check', t('auto.toValue'), valueControl(app, prop, tr.value, 'data-trig="value"')) : '');
    } else if (tr.type === 'schedule') {
      trigger += row('repeatTemplate', t('auto.every'), sel('every', SCHEDULES.map((x) => [x, t(`auto.every.${x}`)]), tr.every ?? 'day'));
      if (tr.every === 'week') trigger += row('calendar', t('auto.weekday'), sel('weekday', weekdayNames(L()).map((n, i) => [i, n]), tr.weekday ?? 1));
      if (tr.every === 'month') trigger += row('calendar', t('auto.monthDay'), sel('day', Array.from({ length: 28 }, (_, i) => [i + 1, String(i + 1)]), tr.day ?? 1));
      trigger += row('clock', t('auto.time'), `<input type="time" class="db-input small" data-trig="time" value="${esc(tr.time ?? '09:00')}" />`);
    }
    return `<div class="db-form db-auto-edit">
      <div class="db-edit-row"><button class="icon-button" data-pop="auto-back" title="${esc(t('auto.back'))}">${icon('chevronLeft')}</button><input type="text" class="db-input" data-auto-name value="${esc(a.name)}" />
        <label class="db-switch" title="${esc(t('auto.enabled'))}"><input type="checkbox" data-auto-enable="${esc(a.id)}" ${a.enabled ? 'checked' : ''} /><i></i></label></div>
      <div class="pop-head">${icon('trigger', 'icon tiny')}${esc(t('auto.triggerHead'))}</div>${trigger}
      <div class="pop-head">${icon('actionStep', 'icon tiny')}${esc(t('auto.actionsHead'))}</div>${actionsHtml(app, d, a.actions, tr.type === 'schedule' ? 'schedule' : 'row')}
      ${a.lastRun ? `<div class="pop-note">${icon('clock', 'icon tiny')}${esc(t('auto.lastRun', { time: new Date(a.lastRun).toLocaleString(L() === 'ko' ? 'ko-KR' : 'en-US') }))}</div>` : ''}
      <div class="pop-actions"><button class="button small danger" data-pop="auto-delete">${icon('trash')}<span>${esc(t('auto.delete'))}</span></button></div></div>`;
  };
  const html = () => (editing ? editHtml() : listHtml());
  const edit = (id, fn, merge = null) => editSchema(app, dbId, (d) => { const a = (d.automations ?? []).find((x) => x.id === id); if (a) fn(a, d); }, 'db.op.automationEdit', merge);
  return openPopover({
    anchor: anchor instanceof Element ? rectOf(anchor) : anchor, className: 'db-menu-popover db-auto-popover', width: editing ? 600 : 460, html: html(),
    onChange: (target, e, p) => {
      if (target.dataset.autoEnable) { edit(target.dataset.autoEnable, (a) => { a.enabled = target.checked; if (a.enabled) a.trigger.created = Date.now(); }); p.update(html()); return; }
      if (!editing || locked()) return;
      if ('autoName' in target.dataset) { edit(editing, (a) => { a.name = target.value.trim() || a.name; }); return; }
      const key = target.dataset.trig;
      if (key) {
        edit(editing, (a) => {
          const tr = a.trigger;
          if (key === 'type') { tr.type = target.value; tr.created = Date.now(); if (target.value === 'schedule') a.actions = a.actions.filter((x) => x.type === 'add' || x.type === 'notify'); }
          else if (key === 'prop') { tr.prop = target.value || null; tr.value = null; }
          else if (key === 'value') tr.value = target.value || null;
          else if (key === 'weekday' || key === 'day') tr[key] = Number(target.value);
          else tr[key] = target.value;
          if (key === 'every' || key === 'time' || key === 'weekday' || key === 'day') tr.created = Date.now();
        });
      } else edit(editing, (a, d) => { actionsChange(app, { ...db(), database: d }, a.actions, target); });
      p.update(html());
    },
    onClick: async (target, e, p) => {
      const act = target.dataset.pop;
      if (target.closest('.db-switch')) return;
      if (act === 'auto-open') { editing = target.dataset.id; p.el.style.width = '600px'; p.update(html()); return; }
      if (act === 'auto-back') { editing = null; p.el.style.width = '460px'; p.update(html()); return; }
      if (locked()) return;
      if (act === 'auto-new') {
        const auto = newAutomation(L());
        editSchema(app, dbId, (d) => { d.automations = [...(d.automations ?? []), auto]; }, 'db.op.automationAdd');
        editing = auto.id;
        p.el.style.width = '600px';
        p.update(html());
        return;
      }
      if (act === 'auto-delete') {
        const a = list().find((x) => x.id === editing);
        if (!a || !(await app.confirmDelete([a.name], 'automation'))) return;
        editSchema(app, dbId, (d) => { d.automations = (d.automations ?? []).filter((x) => x.id !== editing); }, 'db.op.automationDelete');
        editing = null;
        p.update(html());
        return;
      }
      if (editing && String(act ?? '').startsWith('act-')) { edit(editing, (a) => { actionsClick(a.actions, target, a.trigger?.type === 'schedule' ? 'schedule' : 'row'); }); p.update(html()); }
    },
  });
}

// ───────────────────────── repeating templates

export function setRepeat(app, dbId, templateId, schedule) {
  editSchema(app, dbId, (d) => {
    d.repeats = { ...(d.repeats ?? {}) };
    if (!schedule) delete d.repeats[templateId];
    else d.repeats[templateId] = { time: '09:00', weekday: new Date().getDay(), day: new Date().getDate(), ...(d.repeats[templateId] ?? {}), ...schedule, created: Date.now(), lastRun: null };
  }, 'db.op.repeatTemplate');
}

// ───────────────────────── the runner

const runners = new WeakMap();
const snapshotOf = (page) => ({ title: page.title ?? '', props: clone(page.props ?? {}) });
const isRow = (page) => page && page.parent?.type === 'database' && !page.isTemplate;
const withTitle = (s) => (s ? { ...s.props, title: s.title } : null);

/** Starts watching a workspace (once): row snapshots for the triggers, and the cleanup of relations. */
export function installAutomations(app) {
  const ws = app?.ws;
  if (!ws || runners.has(ws)) return;
  const snap = new Map();
  for (const page of Object.values(ws.data.pages)) if (isRow(page)) snap.set(page.id, snapshotOf(page));
  const refresh = (ids) => { for (const id of ids ?? []) { const page = ws.page(id); if (isRow(page)) snap.set(id, snapshotOf(page)); else snap.delete(id); } };
  const listener = (event) => {
    if (event.type !== 'change') { if (event.type === 'undo' || event.type === 'redo') refresh(event.pages); return; }
    if (event.label === 'op.destroyPage' || event.label === 'op.emptyTrash') queueMicrotask(() => { if (pruneNeeded(ws)) ws.change('db.op.cleanRelations', () => pruneRelations(ws), { quiet: true }); });
    const own = event.label === 'db.op.automation' || event.label === 'db.op.cleanRelations';
    const jobs = [];
    for (const id of event.pages ?? []) {
      const page = ws.page(id);
      if (!isRow(page)) { snap.delete(id); continue; }
      const before = snap.get(id);
      const after = snapshotOf(page);
      snap.set(id, after);
      if (own || page.deletedAt) continue;
      const db = ws.page(page.parent.id);
      for (const auto of db?.database?.automations ?? []) {
        if (auto.trigger?.type === 'schedule') continue;
        if (triggerFires(auto, { before: withTitle(before), after: withTitle(after), isNew: !before })) jobs.push({ dbId: db.id, autoId: auto.id, rowId: id });
      }
    }
    if (jobs.length) queueMicrotask(() => runJobs(ws, jobs));
  };
  ws.on(listener);
  runners.set(ws, { snap, listener });
  setTimeout(() => tick(ws), 1500);
}

const pruneNeeded = (ws) => ws.databases().some((db) => orderedProps(db).some((p) => p.type === 'relation' && ws.rows(db.id, { includeDeleted: true }).some((r) => (r.props?.[p.id] ?? []).some((id) => !ws.page(id)))));

function runJobs(ws, jobs) {
  ws.change('db.op.automation', () => {
    for (const job of jobs) {
      const db = ws.page(job.dbId);
      const auto = db?.database?.automations?.find((a) => a.id === job.autoId);
      const row = ws.page(job.rowId);
      if (!auto || !row) continue;
      runActions(ws, db, row, auto.actions, { source: auto.name });
      ws.touch(db.id);
      auto.lastRun = Date.now();
    }
  });
}

/** One clock tick: scheduled automations and repeating templates that are due. Exported for tests. */
export function tick(ws, now = new Date()) {
  let ran = 0;
  for (const db of ws.databases()) {
    const autos = (db.database.automations ?? []).filter((a) => a.enabled && a.trigger?.type === 'schedule' && isDue(a.trigger, a.lastRun, now));
    const repeats = dueRepeats(db, now);
    if (autos.length) {
      ws.change('db.op.automation', () => {
        const page = ws.touch(db.id);
        for (const auto of autos) {
          runActions(ws, page, null, auto.actions.filter((a) => a.type === 'add' || a.type === 'notify'), { source: auto.name });
          page.database.automations.find((a) => a.id === auto.id).lastRun = now.getTime();
          ran++;
        }
      });
    }
    // Pages from repeating templates are ordinary new pages ("page added" automations see them).
    if (repeats.length) ws.change('db.op.repeatTemplate', () => {
      const page = ws.touch(db.id);
      for (const templateId of repeats) {
        if (!ws.page(templateId)) { delete page.database.repeats[templateId]; continue; }
        instantiateTemplate(ws, db.id, templateId);
        page.database.repeats[templateId].lastRun = now.getTime();
        ran++;
      }
    });
  }
  return ran;
}

// The clock: every 30 s for the open workspace (also when no database is on screen).
if (typeof window !== 'undefined') {
  setInterval(() => {
    const app = window.__myconcept?.app;
    if (!app?.ws) return;
    installAutomations(app);
    try { tick(app.ws); } catch (error) { console.warn('automation tick', error); }
  }, 30000);
  setTimeout(() => { const app = window.__myconcept?.app; if (app?.ws) installAutomations(app); }, 0);
}

export { typeIcon };
