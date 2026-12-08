// The database's Automations panel: each automation as a card — when (a record is added, or a property
// changes, perhaps to one value), and if (view filters), then (set a value, add or edit a record elsewhere,
// notify people, send a webhook). Changes go straight into the automation (dbauto.js) as they are made.

import { getLanguage } from '../i18n.js';
import { canEditPage } from '../domain/wiki.js';
import { FILTER_OPS, filterKind, isComputed, propOf, relationTargets } from '../domain/database.js';
import { addAutomation, AUTO_ACTIONS, removeAutomation, updateAutomation } from '../domain/dbauto.js';
import { avatar, esc, icon, L } from './bits.js';

const english = () => getLanguage() === 'en';
const optionName = (option) => (english() ? option.name : (option.ko || option.name));

const ACTION_NAME = {
  set: ['이 항목의 값 바꾸기', 'Edit a property of this record'],
  add: ['다른 데이터베이스에 항목 더하기', 'Add a record to a database'],
  edit: ['연결된 항목의 값 바꾸기', 'Edit linked records'],
  notify: ['알림 보내기', 'Send a notification'],
  webhook: ['웹훅 보내기', 'Send a webhook'],
};
const ACTION_GLYPH = { set: 'pencil', add: 'plus', edit: 'columns', notify: 'bell', webhook: 'link' };
const OP_NAME = {
  contains: ['포함', 'contains'], notContains: ['포함 안 함', 'does not contain'], is: ['같음', 'is'], isNot: ['같지 않음', 'is not'],
  empty: ['비어 있음', 'is empty'], notEmpty: ['비어 있지 않음', 'is not empty'], eq: ['=', '='], ne: ['≠', '≠'], gt: ['>', '>'], lt: ['<', '<'],
  gte: ['≥', '≥'], lte: ['≤', '≤'], has: ['가짐', 'has'], hasNot: ['갖지 않음', 'does not have'], before: ['이전', 'before'], after: ['이후', 'after'],
  pastWeek: ['지난 7일', 'past week'], nextWeek: ['다음 7일', 'next week'], checked: ['체크됨', 'is checked'], unchecked: ['체크 안 됨', 'is not checked'],
};
const say = (pair) => L(pair[0], pair[1]);

function when(stamp) {
  if (!stamp) return '';
  const date = new Date(stamp);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(english() ? 'en-US' : 'ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * A field for a value of `prop`: option names for choices, people (and "me"), yes/no, a date or "today", or text
 * (which may name {title}). `any`: the first choice means "any value" (a trigger) instead of nothing.
 */
function valueField(ctx, prop, value, attrs, { any = false, clear = true } = {}) {
  if (!prop) return '';
  const first = any ? `<option value="">${esc(L('아무 값', 'Any value'))}</option>` : `<option value="">${esc(L('고르세요', 'Choose'))}</option>`;
  const extra = !any && clear ? `<option value="@clear"${value === '@clear' ? ' selected' : ''}>${esc(L('비우기', 'Clear'))}</option>` : '';
  const pick = (list) => `<select ${attrs}>${first}${list.map(([id, name]) => `<option value="${esc(id)}"${String(id) === String(value) ? ' selected' : ''}>${esc(name)}</option>`).join('')}${extra}</select>`;
  if (prop.options) return pick(prop.options.map((option) => [option.id, optionName(option)]));
  if (prop.type === 'checkbox') return pick([['true', L('체크됨', 'Checked')], ['false', L('체크 안 됨', 'Not checked')]]);
  if (['person', 'creator', 'updater'].includes(prop.type)) {
    return pick([...(any ? [] : [['@me', L('바꾼 사람 (나)', 'The person who changed it')]]), ...(ctx.ws.users || []).filter((user) => user.active !== false && user.name).map((user) => [user.id, user.name])]);
  }
  if (prop.type === 'relation') return any ? '' : pick([['@this', L('이 항목', 'This record')]]);
  if (['date', 'created', 'updated'].includes(prop.type)) {
    return `<input ${attrs} value="${esc(value ?? '')}" list="db-auto-dates" placeholder="${esc(any ? L('아무 날짜', 'Any date') : L('YYYY-MM-DD 또는 @today', 'YYYY-MM-DD or @today'))}">`;
  }
  return `<input ${attrs} value="${esc(value ?? '')}" placeholder="${esc(any ? L('아무 값', 'Any value') : L('값 ({title} = 이 항목 제목)', 'Value ({title} = this record’s title)'))}">`;
}

function propPick(page, chosen, attrs, filter, empty) {
  return `<select ${attrs}>${empty !== undefined ? `<option value="">${esc(empty)}</option>` : ''}${page.db.props.filter(filter).map((prop) => `<option value="${esc(prop.id)}"${prop.id === chosen ? ' selected' : ''}>${esc(prop.name)}</option>`).join('')}</select>`;
}

function actionFields(ctx, page, item, action, index) {
  const at = (key) => `data-db-auto-field="actions.${index}.${key}" data-page="${esc(page.id)}" data-auto="${esc(item.id)}"`;
  if (action.type === 'set') {
    const prop = propOf(page.db, action.prop);
    return `${propPick(page, action.prop, at('prop'), (entry) => !isComputed(entry.type), L('속성', 'Property'))}${prop ? `<span class="db-auto-to">→</span>${valueField(ctx, prop, action.value, at('value'))}` : ''}`;
  }
  if (action.type === 'add') {
    const targets = relationTargets(ctx.ws, (other) => canEditPage(other, ctx.user?.id));
    const links = page.db.props.filter((prop) => prop.type === 'relation' && prop.relation.pageId === action.pageId);
    return `<select ${at('pageId')}><option value="">${esc(L('데이터베이스', 'Database'))}</option>${targets.map((other) => `<option value="${esc(other.id)}"${other.id === action.pageId ? ' selected' : ''}>${esc(other.title || L('제목 없음', 'Untitled'))}</option>`).join('')}</select>
      <input ${at('title')} value="${esc(action.title)}" placeholder="${esc(L('새 항목 제목 ({title} 가능)', 'New record title ({title} works)'))}">
      ${links.length ? `<select ${at('link')}><option value="">${esc(L('연결하지 않음', 'Do not link'))}</option>${links.map((prop) => `<option value="${esc(prop.id)}"${prop.id === action.link ? ' selected' : ''}>${esc(L(`"${prop.name}"에 연결`, `Link in "${prop.name}"`))}</option>`).join('')}</select>` : ''}`;
  }
  if (action.type === 'edit') {
    const relation = propOf(page.db, action.relation);
    const target = relation && (ctx.ws.articles || []).find((other) => other.id === relation.relation.pageId && other.db);
    const prop = target && propOf(target.db, action.prop);
    return `${propPick(page, action.relation, at('relation'), (entry) => entry.type === 'relation', L('관계 속성', 'Relation'))}
      ${target ? propPick(target, action.prop, at('prop'), (entry) => !isComputed(entry.type), L('바꿀 속성', 'Property to change')) : ''}
      ${prop ? `<span class="db-auto-to">→</span>${valueField(ctx, prop, action.value, at('value'))}` : ''}`;
  }
  if (action.type === 'notify') {
    const people = action.people.map((id) => (ctx.ws.users || []).find((user) => user.id === id)).filter(Boolean)
      .map((user) => `<span class="db-tag"><span class="db-person">${avatar(user)}<span>${esc(user.name)}</span></span><button type="button" class="db-x" data-action="db-auto-person-remove" data-page="${esc(page.id)}" data-auto="${esc(item.id)}" data-index="${index}" data-value="${esc(user.id)}" aria-label="${esc(L('빼기', 'Remove'))}">×</button></span>`).join('');
    const choices = (ctx.ws.users || []).filter((user) => user.active !== false && user.name && !action.people.includes(user.id));
    return `<span class="db-multi">${people}<select ${at('people+')}><option value="">${esc(L('+ 사람', '+ Person'))}</option>${choices.map((user) => `<option value="${esc(user.id)}">${esc(user.name)}</option>`).join('')}</select></span>
      ${propPick(page, action.personProp, at('personProp'), (entry) => ['person', 'creator', 'updater'].includes(entry.type), L('사람 속성 없음', 'No person property'))}
      <label class="check"><input type="checkbox" ${at('creator')} ${action.creator ? 'checked' : ''}><span>${esc(L('만든 사람', 'Creator'))}</span></label>
      <input class="db-auto-wide" ${at('text')} value="${esc(action.text)}" placeholder="${esc(L('알림 내용 ({title} 가능)', 'Message ({title} works)'))}">`;
  }
  if (action.type === 'webhook') {
    return `<input class="db-auto-wide" type="url" ${at('url')} value="${esc(action.url)}" placeholder="https://example.com/hook">
      <small class="muted">${esc(L('항목을 JSON으로 POST 합니다. 공개 주소만 됩니다.', 'Posts the record as JSON. Public addresses only.'))}</small>`;
  }
  return '';
}

function automationCard(ctx, page, item) {
  const pid = esc(page.id);
  const aid = esc(item.id);
  const at = (key) => `data-db-auto-field="${key}" data-page="${pid}" data-auto="${aid}"`;
  const triggerProp = propOf(page.db, item.trigger.prop);
  const trigger = `<div class="db-auto-row"><b class="db-auto-word">${esc(L('언제', 'When'))}</b>
    <select ${at('trigger.type')}><option value="added"${item.trigger.type === 'added' ? ' selected' : ''}>${esc(L('항목이 추가될 때', 'A record is added'))}</option><option value="edited"${item.trigger.type === 'edited' ? ' selected' : ''}>${esc(L('속성이 바뀔 때', 'A property is edited'))}</option></select>
    ${item.trigger.type === 'edited' ? `${propPick(page, item.trigger.prop, at('trigger.prop'), () => true, L('아무 속성', 'Any property'))}${triggerProp ? `<span class="db-auto-to">${esc(L('→', '→'))}</span>${valueField(ctx, triggerProp, item.trigger.to, at('trigger.to'), { any: true })}` : ''}` : ''}</div>`;
  const conditions = item.when.map((filter, index) => {
    const prop = propOf(page.db, filter.prop);
    const ops = FILTER_OPS[filterKind(prop?.type)] || FILTER_OPS.text;
    const needs = !['empty', 'notEmpty', 'checked', 'unchecked', 'pastWeek', 'nextWeek'].includes(filter.op);
    let value = '';
    if (needs && prop) value = prop.options || ['person', 'checkbox'].includes(prop.type) ? valueField(ctx, prop, filter.value, at(`when.${index}.value`), { any: true }) : `<input ${at(`when.${index}.value`)} value="${esc(filter.value)}">`;
    return `<div class="db-auto-row"><b class="db-auto-word">${esc(index ? L('그리고', 'and') : L('조건', 'If'))}</b>${propPick(page, filter.prop, at(`when.${index}.prop`), () => true)}<select ${at(`when.${index}.op`)}>${ops.map((op) => `<option value="${op}"${op === filter.op ? ' selected' : ''}>${esc(say(OP_NAME[op]))}</option>`).join('')}</select>${value}<button type="button" class="icon-button" data-action="db-auto-when-remove" data-page="${pid}" data-auto="${aid}" data-index="${index}" title="${esc(L('빼기', 'Remove'))}" aria-label="${esc(L('빼기', 'Remove'))}">${icon('close')}</button></div>`;
  }).join('');
  const actions = item.actions.map((action, index) => `<div class="db-auto-row db-auto-action"><b class="db-auto-word">${esc(index ? L('그리고', 'and') : L('하기', 'Do'))}</b>
    <select data-db-auto-field="actions.${index}.type" data-page="${pid}" data-auto="${aid}">${AUTO_ACTIONS.map((type) => `<option value="${type}"${type === action.type ? ' selected' : ''}>${esc(say(ACTION_NAME[type]))}</option>`).join('')}</select>
    ${actionFields(ctx, page, item, action, index)}
    <button type="button" class="icon-button" data-action="db-auto-action-remove" data-page="${pid}" data-auto="${aid}" data-index="${index}" title="${esc(L('빼기', 'Remove'))}" aria-label="${esc(L('빼기', 'Remove'))}">${icon('close')}</button></div>`).join('');
  const log = item.log.length ? `<details class="db-auto-log"><summary>${esc(L(`최근 실행 ${item.log.length}건`, item.log.length === 1 ? 'The last run' : `The last ${item.log.length} runs`))}</summary>${item.log.map((entry) => `<div class="db-auto-log-row"><small>${esc(when(entry.at))}</small><span>${esc(entry.title || L('제목 없음', 'Untitled'))}</span>${entry.note ? `<small class="db-auto-note">${esc(entry.note)}</small>` : ''}</div>`).join('')}</details>` : '';
  return `<div class="db-auto-card${item.on ? '' : ' off'}" data-auto-card="${aid}">
    <div class="db-auto-head">${icon('bolt')}<input class="db-auto-name" ${at('name')} value="${esc(item.name)}" aria-label="${esc(L('자동화 이름', 'Automation name'))}">
      <label class="check db-auto-on"><input type="checkbox" ${at('on')} ${item.on ? 'checked' : ''}><span>${esc(item.on ? L('켜짐', 'On') : L('꺼짐', 'Off'))}</span></label>
      <small class="muted">${esc(item.runs ? L(`${item.runs}번 실행 · ${when(item.lastRun)}`, `Ran ${item.runs} time${item.runs === 1 ? '' : 's'} · ${when(item.lastRun)}`) : L('아직 실행 안 됨', 'Not run yet'))}</small>
      <button type="button" class="icon-button" data-action="db-auto-remove" data-page="${pid}" data-auto="${aid}" title="${esc(L('자동화 지우기', 'Delete automation'))}" aria-label="${esc(L('자동화 지우기', 'Delete automation'))}">${icon('trash')}</button></div>
    ${trigger}${conditions}
    <div class="db-auto-row db-auto-add"><button type="button" class="small-button" data-action="db-auto-when-add" data-page="${pid}" data-auto="${aid}">${icon('filter')}<span>${L('조건 더하기', 'Add a condition')}</span></button></div>
    ${actions}
    <div class="db-auto-row db-auto-add"><button type="button" class="small-button" data-action="db-auto-action-add" data-page="${pid}" data-auto="${aid}">${icon('plus')}<span>${L('동작 더하기', 'Add an action')}</span></button></div>
    ${log}
  </div>`;
}

/** The Automations panel of a database (its editors only). */
export function automationPanel(ctx, page) {
  const list = page.db.automations || [];
  const cards = list.map((item) => automationCard(ctx, page, item)).join('');
  return `<div class="db-panel db-autos">
    <datalist id="db-auto-dates"><option value="@today"><option value="@clear"></datalist>
    ${cards || `<p class="muted">${esc(L('자동화가 없습니다. 항목이 추가되거나 속성이 바뀔 때 값을 채우고, 알림을 보내고, 다른 데이터베이스에 항목을 만들 수 있습니다.', 'No automations yet. When a record is added or a property changes, they can fill in values, notify people, or add records elsewhere.'))}</p>`}
    <button type="button" class="small-button" data-action="db-auto-add" data-page="${esc(page.id)}">${icon('bolt')}<span>${L('새 자동화', 'New automation')}</span></button>
    <p class="muted small">${esc(L('자동화는 이 데이터베이스를 고칠 수 있는 사람이 바꿀 때 실행됩니다. 자동화가 한 일은 다른 자동화를 부르지 않습니다.', 'Automations run on changes by people who may edit this database. What an automation does starts no other automation.'))}</p>
  </div>`;
}

function automationOf(page, id) {
  return (page.db.automations || []).find((item) => item.id === id) || null;
}

function save(api, page, item, patch) {
  api.mutate(() => updateAutomation(api.ws(), page.id, item.id, patch, api.actor()));
}

/** Clicks in the panel (db-auto-*); true when handled. */
export function handleAutomationAction(el, api, page) {
  const name = el.dataset.action || '';
  const me = api.actor();
  if (name === 'db-auto-add') {
    api.mutate(() => addAutomation(api.ws(), page.id, { name: L(`자동화 ${(page.db.automations || []).length + 1}`, `Automation ${(page.db.automations || []).length + 1}`), trigger: { type: 'added' }, actions: [{ type: 'set', prop: '' }] }, me));
    return true;
  }
  const item = automationOf(page, el.dataset.auto);
  if (!item) return true;
  const index = Number(el.dataset.index);
  if (name === 'db-auto-remove') { api.mutate(() => removeAutomation(api.ws(), page.id, item.id, me)); return true; }
  if (name === 'db-auto-when-add') { save(api, page, item, { when: [...item.when, { prop: page.db.props[0].id, op: 'contains', value: '' }] }); return true; }
  if (name === 'db-auto-when-remove') { save(api, page, item, { when: item.when.filter((_, at) => at !== index) }); return true; }
  if (name === 'db-auto-action-add') { save(api, page, item, { actions: [...item.actions, { type: 'notify', creator: true }] }); return true; }
  if (name === 'db-auto-action-remove') { save(api, page, item, { actions: item.actions.filter((_, at) => at !== index) }); return true; }
  if (name === 'db-auto-person-remove') {
    const actions = structuredClone(item.actions);
    if (actions[index]) actions[index].people = actions[index].people.filter((id) => id !== el.dataset.value);
    save(api, page, item, { actions });
    return true;
  }
  return true;
}

/** A field changed in the panel (data-db-auto-field); true when handled. */
export function handleAutomationChange(el, api, pageOf) {
  const path = el.dataset.dbAutoField;
  if (!path) return false;
  const page = pageOf(api, el.dataset.page);
  const item = page && automationOf(page, el.dataset.auto);
  if (!item) return true;
  const value = el.type === 'checkbox' ? el.checked : el.value;
  const [group, at, key] = path.split('.');
  if (group === 'name' || group === 'on') { save(api, page, item, { [group]: value }); return true; }
  if (group === 'trigger') {
    const trigger = { ...item.trigger, [at]: value };
    if (at !== 'to') trigger.to = '';
    if (at === 'type') trigger.prop = '';
    save(api, page, item, { trigger });
    return true;
  }
  if (group === 'when') {
    const list = structuredClone(item.when);
    if (!list[at]) return true;
    list[at][key] = value;
    if (key === 'prop') {
      list[at].op = (FILTER_OPS[filterKind(propOf(page.db, value)?.type)] || FILTER_OPS.text)[0];
      list[at].value = '';
    }
    save(api, page, item, { when: list });
    return true;
  }
  if (group === 'actions') {
    const actions = structuredClone(item.actions);
    const action = actions[at];
    if (!action) return true;
    if (key === 'type') actions[at] = { type: value, ...(value === 'notify' ? { creator: true } : {}) };
    else if (key === 'people+') { if (value) action.people = [...new Set([...(action.people || []), value])]; }
    else {
      action[key] = value;
      // A new target or property starts with no value.
      if (['prop', 'relation', 'pageId'].includes(key)) { action.value = ''; if (key !== 'prop') action.prop = ''; if (key === 'pageId') action.link = ''; }
    }
    save(api, page, item, { actions });
    return true;
  }
  return true;
}
