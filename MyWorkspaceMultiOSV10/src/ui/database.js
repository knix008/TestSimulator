// The screen of a database page: view tabs (table, board, calendar, gallery, list, timeline), a tool row
// (search, filter, sort, properties, view settings), the view itself, and dialogs for a record (opened as a
// page) and for a property. Actions come back through handleDatabase*, called by app.js with its helpers.

import { getLanguage } from '../i18n.js';
import { canEditPage, canReadPage } from '../domain/wiki.js';
import {
  addProp, addRecord, addView, displayValue, duplicateRecord, ensureDatabase, FILTER_OPS, filterKind, moveToGroup, OPTION_COLORS,
  PROP_TYPES, propOf, recordTitle, relationTargets, removeProp, removeRecord, removeView, ROLLUP_FNS, updateProp, updateRecord,
  updateView, valueOf, VIEW_TYPES, viewGroups, viewRecords,
} from '../domain/database.js';
import { FORMULA_FUNCTIONS } from '../domain/formula.js';
import { renderMarkdown } from '../domain/markdown.js';
import { weekOrder, weekStartOf } from '../domain/week.js';
import { avatar, esc, icon, L } from './bits.js';

const DAY = 86_400_000;
const english = () => getLanguage() === 'en';

export const TYPE_NAME = {
  title: ['제목', 'Title'], text: ['글', 'Text'], number: ['숫자', 'Number'], select: ['선택', 'Select'], multi: ['다중 선택', 'Multi-select'],
  status: ['상태', 'Status'], date: ['날짜', 'Date'], person: ['사람', 'Person'], checkbox: ['체크박스', 'Checkbox'], url: ['링크', 'URL'],
  email: ['메일', 'Email'], phone: ['전화', 'Phone'], relation: ['관계', 'Relation'], rollup: ['롤업', 'Rollup'], formula: ['수식', 'Formula'],
  created: ['만든 때', 'Created time'], creator: ['만든 사람', 'Created by'], updated: ['고친 때', 'Edited time'], updater: ['고친 사람', 'Edited by'],
};
export const TYPE_GLYPH = {
  title: 'tag', text: 'paragraph', number: 'listNumber', select: 'chevronDown', multi: 'list', status: 'workflow', date: 'calendar',
  person: 'user', checkbox: 'check', url: 'link', email: 'globe', phone: 'phone', relation: 'columns', rollup: 'chart', formula: 'code',
  created: 'clock', creator: 'user', updated: 'clock', updater: 'user',
};
export const VIEW_NAME = { table: ['표', 'Table'], board: ['보드', 'Board'], calendar: ['달력', 'Calendar'], gallery: ['갤러리', 'Gallery'], list: ['목록', 'List'], timeline: ['타임라인', 'Timeline'] };
const VIEW_GLYPH = { table: 'table', board: 'board', calendar: 'calendar', gallery: 'image', list: 'list', timeline: 'roadmap' };
const OP_NAME = {
  contains: ['포함', 'contains'], notContains: ['포함 안 함', 'does not contain'], is: ['같음', 'is'], isNot: ['같지 않음', 'is not'],
  empty: ['비어 있음', 'is empty'], notEmpty: ['비어 있지 않음', 'is not empty'], eq: ['=', '='], ne: ['≠', '≠'], gt: ['>', '>'], lt: ['<', '<'],
  gte: ['≥', '≥'], lte: ['≤', '≤'], has: ['가짐', 'has'], hasNot: ['갖지 않음', 'does not have'], before: ['이전', 'before'], after: ['이후', 'after'],
  pastWeek: ['지난 7일', 'past week'], nextWeek: ['다음 7일', 'next week'], checked: ['체크됨', 'is checked'], unchecked: ['체크 안 됨', 'is not checked'],
};
const ROLLUP_NAME = {
  show: ['값 보이기', 'Show values'], count: ['개수', 'Count all'], countValues: ['값 개수', 'Count values'], countEmpty: ['빈 개수', 'Count empty'],
  countNotEmpty: ['채운 개수', 'Count not empty'], percentChecked: ['체크 비율(%)', 'Percent checked'], sum: ['합계', 'Sum'], average: ['평균', 'Average'],
  min: ['최소', 'Min'], max: ['최대', 'Max'], earliest: ['가장 이른 날', 'Earliest date'], latest: ['가장 늦은 날', 'Latest date'],
};
const COLOR_NAME = { gray: ['회색', 'Gray'], brown: ['갈색', 'Brown'], orange: ['주황', 'Orange'], yellow: ['노랑', 'Yellow'], green: ['초록', 'Green'], blue: ['파랑', 'Blue'], purple: ['보라', 'Purple'], pink: ['분홍', 'Pink'], red: ['빨강', 'Red'] };
const NUMBER_FORMATS = { plain: ['숫자', 'Number'], comma: ['천 단위 쉼표', 'With commas'], percent: ['백분율', 'Percent'], won: ['원', 'Won'], dollar: ['달러', 'Dollar'] };

const say = (pair) => L(pair[0], pair[1]);
const optionName = (option) => (english() ? option.name : (option.ko || option.name));

/** The view the person looks at on this page (kept per page in ui.dbView). */
export function currentView(ctx, page) {
  const db = ensureDatabase(page);
  return db.views.find((view) => view.id === ctx.ui.dbView?.[page.id]) || db.views[0];
}

const shownProps = (page, view) => page.db.props.filter((prop, index) => index === 0 || !(view.hidden || []).includes(prop.id));

// ── Values: read-only and editable ──

function chip(text, color = 'gray', extra = '') {
  return `<span class="db-chip c-${esc(color)}"${extra}>${esc(text)}</span>`;
}

/** A value as it reads: chips for choices, faces for people, a box for a checkbox, a link for an address. */
export function valueHtml(ctx, page, record, prop) {
  const value = valueOf(ctx.ws, page, record, prop);
  if (value && typeof value === 'object' && !Array.isArray(value) && value.error) return `<span class="db-error" title="${esc(value.error)}">#ERR</span>`;
  if (['select', 'status'].includes(prop.type)) { const option = prop.options.find((item) => item.id === value); return option ? chip(optionName(option), option.color) : ''; }
  if (prop.type === 'multi') return (value || []).map((id) => prop.options.find((item) => item.id === id)).filter(Boolean).map((option) => chip(optionName(option), option.color)).join('');
  if (['person', 'creator', 'updater'].includes(prop.type)) return (value || []).map((id) => (ctx.ws.users || []).find((user) => user.id === id)).filter(Boolean).map((user) => `<span class="db-person">${avatar(user)}<span>${esc(user.name)}</span></span>`).join('');
  if (prop.type === 'checkbox') return `<span class="db-check${value ? ' on' : ''}">${value ? icon('check') : ''}</span>`;
  if (prop.type === 'relation') {
    const target = (ctx.ws.articles || []).find((item) => item.id === prop.relation.pageId);
    return (value || []).map((id) => target?.db?.records.find((item) => item.id === id)).filter(Boolean)
      .map((item) => `<button type="button" class="db-chip c-gray db-rel" data-action="db-open-record" data-page="${esc(target.id)}" data-id="${esc(item.id)}">${icon('file')}<span>${esc(recordTitle(target, item) || L('제목 없음', 'Untitled'))}</span></button>`).join('');
  }
  const text = displayValue(ctx.ws, page, record, prop, english());
  if (prop.type === 'url' && text) return `<a href="${esc(/^https?:\/\//i.test(text) ? text : `https://${text}`)}" target="_blank" rel="noopener">${esc(text)}</a>`;
  if (prop.type === 'email' && text) return `<a href="mailto:${esc(text)}">${esc(text)}</a>`;
  if (prop.type === 'rollup' && Array.isArray(value)) return value.map((item) => chip(String(item))).join('');
  return esc(text);
}

const cellAttrs = (page, record, prop) => `data-db-page="${esc(page.id)}" data-db-rec="${esc(record.id)}" data-db-prop="${esc(prop.id)}"`;
const COMPUTED = new Set(['formula', 'rollup', 'created', 'creator', 'updated', 'updater']);

/** One value, ready to change in place when the person may edit the page. */
export function cellEditor(ctx, page, record, prop, canEdit) {
  if (!canEdit || COMPUTED.has(prop.type)) return `<span class="db-val">${valueHtml(ctx, page, record, prop)}</span>`;
  const attrs = cellAttrs(page, record, prop);
  const value = valueOf(ctx.ws, page, record, prop);
  const label = esc(prop.name);
  switch (prop.type) {
    case 'number': return `<input class="db-in num" type="number" step="any" ${attrs} value="${esc(value)}" aria-label="${label}">`;
    case 'checkbox': return `<input class="db-box" type="checkbox" ${attrs} ${value ? 'checked' : ''} aria-label="${label}">`;
    case 'date': return `<input class="db-in" type="date" ${attrs} value="${esc(value)}" aria-label="${label}">`;
    case 'select': case 'status': {
      const option = prop.options.find((item) => item.id === value);
      return `<span class="db-pick">${option ? chip(optionName(option), option.color) : ''}<select class="db-sel" ${attrs} aria-label="${label}"><option value="">${esc(option ? L('바꾸기…', 'Change…') : L('고르기…', 'Choose…'))}</option>${prop.options.map((item) => `<option value="${esc(item.id)}"${item.id === value ? ' selected' : ''}>${esc(optionName(item))}</option>`).join('')}<option value="__new__">${esc(L('+ 새 옵션…', '+ New option…'))}</option>${option ? `<option value="__clear__">${esc(L('지우기', 'Clear'))}</option>` : ''}</select></span>`;
    }
    case 'multi': case 'person': case 'relation': {
      const list = value || [];
      let choices = [];
      let named = [];
      if (prop.type === 'multi') {
        named = list.map((id) => prop.options.find((item) => item.id === id)).filter(Boolean).map((option) => ({ id: option.id, html: chip(optionName(option), option.color) }));
        choices = prop.options.filter((item) => !list.includes(item.id)).map((item) => [item.id, optionName(item)]);
      } else if (prop.type === 'person') {
        named = list.map((id) => (ctx.ws.users || []).find((user) => user.id === id)).filter(Boolean).map((user) => ({ id: user.id, html: `<span class="db-person">${avatar(user)}<span>${esc(user.name)}</span></span>` }));
        choices = (ctx.ws.users || []).filter((user) => user.active !== false && user.name && !list.includes(user.id)).map((user) => [user.id, user.name]);
      } else {
        const target = (ctx.ws.articles || []).find((item) => item.id === prop.relation.pageId);
        const records = target?.db?.records || [];
        named = list.map((id) => records.find((item) => item.id === id)).filter(Boolean).map((item) => ({ id: item.id, html: chip(recordTitle(target, item) || L('제목 없음', 'Untitled')) }));
        choices = records.filter((item) => !list.includes(item.id) && item.id !== record.id).map((item) => [item.id, recordTitle(target, item) || L('제목 없음', 'Untitled')]);
      }
      const chips = named.map((item) => `<span class="db-tag">${item.html}<button type="button" class="db-x" data-action="db-chip-remove" ${attrs} data-value="${esc(item.id)}" title="${esc(L('빼기', 'Remove'))}" aria-label="${esc(L('빼기', 'Remove'))}">×</button></span>`).join('');
      const extra = prop.type === 'multi' ? `<option value="__new__">${esc(L('+ 새 옵션…', '+ New option…'))}</option>` : '';
      return `<span class="db-multi">${chips}<select class="db-sel db-add" ${attrs} data-db-add="1" aria-label="${label}"><option value="">+</option>${choices.map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join('')}${extra}</select></span>`;
    }
    default: {
      const kind = { url: 'url', email: 'email', phone: 'tel' }[prop.type] || 'text';
      return `<input class="db-in${prop.type === 'title' ? ' title' : ''}" type="${kind}" ${attrs} value="${esc(value)}" aria-label="${label}"${prop.type === 'title' ? ` placeholder="${esc(L('제목 없음', 'Untitled'))}"` : ''}>`;
    }
  }
}

// ── Views ──

function viewTabs(ctx, page, view, canEdit) {
  const tabs = page.db.views.map((item) => `<button type="button" class="db-tab${item.id === view.id ? ' on' : ''}" data-action="db-view" data-page="${esc(page.id)}" data-id="${esc(item.id)}">${icon(VIEW_GLYPH[item.type])}<span>${esc(item.name)}</span></button>`).join('');
  const add = canEdit ? `<select class="db-add-view" data-db-add-view="${esc(page.id)}" title="${esc(L('보기 더하기', 'Add a view'))}" aria-label="${esc(L('보기 더하기', 'Add a view'))}"><option value="">${esc(L('+ 보기', '+ View'))}</option>${VIEW_TYPES.map((type) => `<option value="${type}">${esc(say(VIEW_NAME[type]))}</option>`).join('')}</select>` : '';
  return `<div class="db-tabs" role="tablist">${tabs}${add}</div>`;
}

function toolRow(ctx, page, view, canEdit) {
  const panel = ctx.ui.dbPanel?.page === page.id ? ctx.ui.dbPanel.kind : '';
  const tool = (kind, glyph, label, count = 0) => `<button type="button" class="small-button${panel === kind ? ' primary' : ''}${count ? ' has' : ''}" data-action="db-panel" data-page="${esc(page.id)}" data-id="${kind}">${icon(glyph)}<span>${label}${count ? ` ${count}` : ''}</span></button>`;
  const search = `<label class="db-search">${icon('search')}<input type="search" data-db-search="${esc(page.id)}" value="${esc(ctx.ui.dbSearch?.[page.id] || '')}" placeholder="${esc(L('찾기', 'Search'))}" aria-label="${esc(L('찾기', 'Search'))}"></label>`;
  const tools = [
    tool('filter', 'filter', L('필터', 'Filter'), view.filters.length),
    tool('sort', 'listNumber', L('정렬', 'Sort'), view.sorts.length),
    tool('props', 'eye', L('속성', 'Properties')),
    canEdit ? tool('view', 'settings', L('보기 설정', 'View settings')) : '',
  ].join('');
  const add = canEdit ? `<button type="button" class="button primary" data-action="db-new-record" data-page="${esc(page.id)}">${icon('plus')}<span>${L('새 항목', 'New')}</span></button>` : '';
  return `<div class="db-tools">${search}${tools}<span class="grow"></span>${add}</div>${panel ? toolPanel(ctx, page, view, panel, canEdit) : ''}`;
}

function propSelect(page, chosen, attrs, filter = () => true, empty = '') {
  return `<select ${attrs}>${empty ? `<option value="">${esc(empty)}</option>` : ''}${page.db.props.filter(filter).map((prop) => `<option value="${esc(prop.id)}"${prop.id === chosen ? ' selected' : ''}>${esc(prop.name)}</option>`).join('')}</select>`;
}

function toolPanel(ctx, page, view, kind, canEdit) {
  const pid = esc(page.id);
  const vid = esc(view.id);
  const lock = canEdit ? '' : ' disabled';
  if (kind === 'filter') {
    const rows = view.filters.map((filter, index) => {
      const prop = propOf(page.db, filter.prop);
      const ops = FILTER_OPS[filterKind(prop?.type)] || FILTER_OPS.text;
      const needs = !['empty', 'notEmpty', 'checked', 'unchecked', 'pastWeek', 'nextWeek'].includes(filter.op);
      let value = '';
      if (needs) {
        if (prop?.options) value = `<select data-db-filter="value" data-index="${index}"${lock}><option value=""></option>${prop.options.map((option) => `<option value="${esc(option.id)}"${option.id === filter.value ? ' selected' : ''}>${esc(optionName(option))}</option>`).join('')}</select>`;
        else if (prop?.type === 'person') value = `<select data-db-filter="value" data-index="${index}"${lock}><option value=""></option>${(ctx.ws.users || []).filter((user) => user.name).map((user) => `<option value="${esc(user.id)}"${user.id === filter.value ? ' selected' : ''}>${esc(user.name)}</option>`).join('')}</select>`;
        else value = `<input data-db-filter="value" data-index="${index}" type="${filterKind(prop?.type) === 'date' ? 'date' : filterKind(prop?.type) === 'number' ? 'number' : 'text'}" value="${esc(filter.value)}"${lock}>`;
      }
      return `<div class="db-rule">${propSelect(page, filter.prop, `data-db-filter="prop" data-index="${index}"${lock}`)}<select data-db-filter="op" data-index="${index}"${lock}>${ops.map((op) => `<option value="${op}"${op === filter.op ? ' selected' : ''}>${esc(say(OP_NAME[op]))}</option>`).join('')}</select>${value}${canEdit ? `<button type="button" class="icon-button" data-action="db-filter-remove" data-page="${pid}" data-view="${vid}" data-index="${index}" title="${esc(L('빼기', 'Remove'))}">${icon('close')}</button>` : ''}</div>`;
    }).join('');
    return `<div class="db-panel" data-db-panel-page="${pid}" data-db-panel-view="${vid}">${rows || `<p class="muted">${esc(L('모든 항목을 보여 줍니다. 조건은 모두 맞아야 합니다.', 'Every record shows. All conditions must hold.'))}</p>`}${canEdit ? `<button type="button" class="small-button" data-action="db-filter-add" data-page="${pid}" data-view="${vid}">${icon('plus')}<span>${L('조건 더하기', 'Add a condition')}</span></button>` : ''}</div>`;
  }
  if (kind === 'sort') {
    const rows = view.sorts.map((sort, index) => `<div class="db-rule">${propSelect(page, sort.prop, `data-db-sort="prop" data-index="${index}"${lock}`)}<select data-db-sort="dir" data-index="${index}"${lock}><option value="asc"${sort.dir === 'asc' ? ' selected' : ''}>${esc(L('오름차순', 'Ascending'))}</option><option value="desc"${sort.dir === 'desc' ? ' selected' : ''}>${esc(L('내림차순', 'Descending'))}</option></select>${canEdit ? `<button type="button" class="icon-button" data-action="db-sort-remove" data-page="${pid}" data-view="${vid}" data-index="${index}" title="${esc(L('빼기', 'Remove'))}">${icon('close')}</button>` : ''}</div>`).join('');
    return `<div class="db-panel" data-db-panel-page="${pid}" data-db-panel-view="${vid}">${rows || `<p class="muted">${esc(L('만든 순서대로 보여 줍니다.', 'Records show in the order they were made.'))}</p>`}${canEdit ? `<button type="button" class="small-button" data-action="db-sort-add" data-page="${pid}" data-view="${vid}">${icon('plus')}<span>${L('정렬 더하기', 'Add a sort')}</span></button>` : ''}</div>`;
  }
  if (kind === 'props') {
    const rows = page.db.props.map((prop, index) => `<div class="db-prop-row"><label class="check"><input type="checkbox" data-db-show="${esc(prop.id)}" data-page="${pid}" data-view="${vid}" ${index === 0 || !view.hidden.includes(prop.id) ? 'checked' : ''}${index === 0 || !canEdit ? ' disabled' : ''}>${icon(TYPE_GLYPH[prop.type])}<span>${esc(prop.name)}</span><small>${esc(say(TYPE_NAME[prop.type]))}</small></label>${canEdit ? `<button type="button" class="icon-button" data-action="db-edit-prop" data-page="${pid}" data-id="${esc(prop.id)}" title="${esc(L('속성 고치기', 'Edit property'))}">${icon('pencil')}</button>` : ''}</div>`).join('');
    return `<div class="db-panel">${rows}${canEdit ? `<button type="button" class="small-button" data-action="db-add-prop" data-page="${pid}">${icon('plus')}<span>${L('속성 더하기', 'Add a property')}</span></button>` : ''}</div>`;
  }
  // View settings: name, kind, grouping and dates, and removing it.
  const dateProps = (prop) => ['date', 'created', 'updated'].includes(prop.type);
  const groupable = (prop) => ['select', 'status', 'multi', 'person', 'checkbox', 'creator'].includes(prop.type);
  return `<div class="db-panel db-view-panel">
    <label>${esc(L('이름', 'Name'))}<input data-db-view-field="name" data-page="${pid}" data-view="${vid}" value="${esc(view.name)}"></label>
    <label>${esc(L('보기', 'Layout'))}<select data-db-view-field="type" data-page="${pid}" data-view="${vid}">${VIEW_TYPES.map((type) => `<option value="${type}"${type === view.type ? ' selected' : ''}>${esc(say(VIEW_NAME[type]))}</option>`).join('')}</select></label>
    ${view.type === 'board' ? `<label>${esc(L('묶기', 'Group by'))}${propSelect(page, view.groupBy, `data-db-view-field="groupBy" data-page="${pid}" data-view="${vid}"`, groupable, L('묶지 않음', 'No grouping'))}</label>` : ''}
    ${['calendar', 'timeline'].includes(view.type) ? `<label>${esc(L(view.type === 'timeline' ? '시작 날짜' : '날짜', view.type === 'timeline' ? 'Start date' : 'Date'))}${propSelect(page, view.dateProp, `data-db-view-field="dateProp" data-page="${pid}" data-view="${vid}"`, dateProps, L('고르세요', 'Choose'))}</label>` : ''}
    ${view.type === 'timeline' ? `<label>${esc(L('끝 날짜', 'End date'))}${propSelect(page, view.endProp, `data-db-view-field="endProp" data-page="${pid}" data-view="${vid}"`, dateProps, L('시작과 같음', 'Same as start'))}</label>` : ''}
    ${view.type === 'gallery' ? `<label>${esc(L('카드 그림', 'Card preview'))}<select data-db-view-field="cover" data-page="${pid}" data-view="${vid}"><option value="body"${view.cover !== 'none' ? ' selected' : ''}>${esc(L('본문의 첫 그림', "The body's first picture"))}</option><option value="none"${view.cover === 'none' ? ' selected' : ''}>${esc(L('없음', 'None'))}</option></select></label>` : ''}
    ${page.db.views.length > 1 ? `<button type="button" class="small-button danger" data-action="db-view-remove" data-page="${pid}" data-id="${vid}">${icon('trash')}<span>${L('이 보기 지우기', 'Delete this view')}</span></button>` : ''}
  </div>`;
}

function rowTools(page, record, canEdit) {
  const attrs = `data-page="${esc(page.id)}" data-id="${esc(record.id)}"`;
  return `<button type="button" class="icon-button" data-action="db-open-record" ${attrs} title="${esc(L('페이지로 열기', 'Open as a page'))}" aria-label="${esc(L('페이지로 열기', 'Open as a page'))}">${icon('file')}</button>${canEdit ? `<button type="button" class="icon-button" data-action="db-dup-record" ${attrs} title="${esc(L('복제', 'Duplicate'))}" aria-label="${esc(L('복제', 'Duplicate'))}">${icon('copy')}</button><button type="button" class="icon-button" data-action="db-del-record" ${attrs} title="${esc(L('지우기', 'Delete'))}" aria-label="${esc(L('지우기', 'Delete'))}">${icon('trash')}</button>` : ''}`;
}

function tableView(ctx, page, view, records, canEdit) {
  const props = shownProps(page, view);
  const head = props.map((prop) => `<th>${canEdit ? `<button type="button" class="db-th" data-action="db-edit-prop" data-page="${esc(page.id)}" data-id="${esc(prop.id)}" title="${esc(say(TYPE_NAME[prop.type]))}">${icon(TYPE_GLYPH[prop.type])}<span>${esc(prop.name)}</span></button>` : `<span class="db-th">${icon(TYPE_GLYPH[prop.type])}<span>${esc(prop.name)}</span></span>`}</th>`).join('');
  const add = canEdit ? `<th class="db-add-col"><button type="button" class="icon-button" data-action="db-add-prop" data-page="${esc(page.id)}" title="${esc(L('속성 더하기', 'Add a property'))}" aria-label="${esc(L('속성 더하기', 'Add a property'))}">${icon('plus')}</button></th>` : '';
  const rows = records.map((record) => `<tr data-db-row="${esc(record.id)}"><td class="db-row-tools">${rowTools(page, record, canEdit)}</td>${props.map((prop) => `<td class="t-${prop.type}">${record.icon && prop.type === 'title' ? `<span class="db-icon">${esc(record.icon)}</span>` : ''}${cellEditor(ctx, page, record, prop, canEdit)}</td>`).join('')}${canEdit ? '<td></td>' : ''}</tr>`).join('');
  return `<div class="db-table-wrap"><table class="db-table"><thead><tr><th class="db-row-tools"></th>${head}${add}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function cardBody(ctx, page, view, record) {
  const props = shownProps(page, view).slice(1).map((prop) => ({ prop, html: valueHtml(ctx, page, record, prop) })).filter((item) => item.html);
  const title = recordTitle(page, record) || L('제목 없음', 'Untitled');
  return `<b class="db-card-title">${record.icon ? `<span class="db-icon">${esc(record.icon)}</span>` : ''}${esc(title)}</b>${props.map((item) => `<span class="db-card-prop" title="${esc(item.prop.name)}">${item.html}</span>`).join('')}`;
}

function boardView(ctx, page, view, records, canEdit) {
  if (!propOf(page.db, view.groupBy)) return `<p class="muted db-hint">${esc(L('보기 설정에서 묶을 속성(선택, 상태, 사람…)을 고르세요.', 'Pick a property to group by (select, status, person…) in View settings.'))}</p>`;
  const groups = viewGroups(ctx.ws, page, view, records, english());
  return `<div class="db-board">${groups.map((group) => `<section class="db-col" data-db-group="${esc(group.id)}" data-db-page="${esc(page.id)}" data-db-view="${esc(view.id)}"><header>${chip(group.name, group.color)}<small>${group.records.length}</small></header><div class="db-cards">${group.records.map((record) => `<article class="db-card" ${canEdit ? 'draggable="true"' : ''} data-db-card="${esc(record.id)}" data-db-from="${esc(group.id)}" data-action="db-open-record" data-page="${esc(page.id)}" data-id="${esc(record.id)}">${cardBody(ctx, page, view, record)}</article>`).join('')}</div>${canEdit ? `<button type="button" class="db-col-add" data-action="db-new-record" data-page="${esc(page.id)}" data-group="${esc(group.id)}">${icon('plus')}<span>${L('새 항목', 'New')}</span></button>` : ''}</section>`).join('')}</div>`;
}

function monthOf(ctx, page) {
  const chosen = ctx.ui.dbMonth?.[page.id];
  return /^\d{4}-\d{2}$/.test(chosen || '') ? chosen : new Date(ctx.now ?? Date.now()).toISOString().slice(0, 7);
}

function monthNav(ctx, page, month, label) {
  const attrs = `data-page="${esc(page.id)}"`;
  return `<div class="db-month"><button type="button" class="icon-button" data-action="db-month" ${attrs} data-id="-1" title="${esc(L('이전', 'Previous'))}" aria-label="${esc(L('이전', 'Previous'))}">${icon('chevronLeft')}</button><b>${esc(label)}</b><button type="button" class="icon-button" data-action="db-month" ${attrs} data-id="1" title="${esc(L('다음', 'Next'))}" aria-label="${esc(L('다음', 'Next'))}">${icon('chevronRight')}</button><button type="button" class="small-button" data-action="db-month" ${attrs} data-id="0">${L('오늘', 'Today')}</button></div>`;
}

const WEEKDAY = { sun: ['일', 'Sun'], mon: ['월', 'Mon'], tue: ['화', 'Tue'], wed: ['수', 'Wed'], thu: ['목', 'Thu'], fri: ['금', 'Fri'], sat: ['토', 'Sat'] };

function calendarView(ctx, page, view, records, canEdit) {
  const dateProp = propOf(page.db, view.dateProp);
  if (!dateProp) return `<p class="muted db-hint">${esc(L('달력에는 날짜 속성이 필요합니다. 날짜 속성을 더하고 보기 설정에서 고르세요.', 'A calendar needs a date property: add one and pick it in View settings.'))}</p>`;
  const month = monthOf(ctx, page);
  const first = Date.parse(`${month}-01T00:00:00Z`);
  const start = weekStartOf(first, ctx.settings?.weekStart);
  const today = new Date(ctx.now ?? Date.now()).toISOString().slice(0, 10);
  const byDay = new Map();
  for (const record of records) {
    const day = String(valueOf(ctx.ws, page, record, dateProp) || '').slice(0, 10);
    if (!day) continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(record);
  }
  const head = weekOrder(ctx.settings?.weekStart).map((key) => `<div class="db-wd">${esc(say(WEEKDAY[key]))}</div>`).join('');
  const cells = Array.from({ length: 42 }, (_, i) => {
    const day = new Date(start + i * DAY).toISOString().slice(0, 10);
    const items = byDay.get(day) || [];
    const add = canEdit && dateProp.type === 'date' ? `<button type="button" class="db-day-add" data-action="db-new-record" data-page="${esc(page.id)}" data-date="${day}" title="${esc(L('이날 새 항목', 'New on this day'))}" aria-label="${esc(L('이날 새 항목', 'New on this day'))}">+</button>` : '';
    return `<div class="db-day${day.slice(0, 7) === month ? '' : ' out'}${day === today ? ' today' : ''}"><span class="db-day-n">${Number(day.slice(8))}</span>${add}${items.map((record) => `<button type="button" class="db-event" data-action="db-open-record" data-page="${esc(page.id)}" data-id="${esc(record.id)}">${record.icon ? `${esc(record.icon)} ` : ''}${esc(recordTitle(page, record) || L('제목 없음', 'Untitled'))}</button>`).join('')}</div>`;
  }).join('');
  const label = english() ? new Date(first).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : `${month.slice(0, 4)}년 ${Number(month.slice(5))}월`;
  return `${monthNav(ctx, page, month, label)}<div class="db-cal">${head}${cells}</div>`;
}

function firstPicture(record) {
  const match = /!\[[^\]]*\]\(([^)\s]+)/.exec(record.body || '');
  const src = match?.[1] || '';
  return /^(data:image\/|https?:\/\/)/i.test(src) ? src : '';
}

function galleryView(ctx, page, view, records) {
  return `<div class="db-gallery">${records.map((record) => {
    const picture = view.cover === 'none' ? '' : firstPicture(record);
    const cover = picture ? `<img src="${esc(picture)}" alt="">` : `<span class="db-cover-icon">${record.icon ? esc(record.icon) : icon('file')}</span>`;
    return `<article class="db-tile" data-action="db-open-record" data-page="${esc(page.id)}" data-id="${esc(record.id)}"><div class="db-cover">${cover}</div><div class="db-tile-body">${cardBody(ctx, page, view, record)}</div></article>`;
  }).join('')}</div>`;
}

function listView(ctx, page, view, records) {
  return `<div class="db-list">${records.map((record) => {
    const props = shownProps(page, view).slice(1).map((prop) => valueHtml(ctx, page, record, prop)).filter(Boolean).join('');
    return `<button type="button" class="db-list-row" data-action="db-open-record" data-page="${esc(page.id)}" data-id="${esc(record.id)}"><span class="db-list-title">${record.icon ? `<span class="db-icon">${esc(record.icon)}</span>` : icon('file')}<b>${esc(recordTitle(page, record) || L('제목 없음', 'Untitled'))}</b></span><span class="db-list-props">${props}</span></button>`;
  }).join('')}</div>`;
}

function timelineView(ctx, page, view, records) {
  const startProp = propOf(page.db, view.dateProp);
  if (!startProp) return `<p class="muted db-hint">${esc(L('타임라인에는 날짜 속성이 필요합니다. 보기 설정에서 시작 날짜를 고르세요.', 'A timeline needs a date property: pick the start date in View settings.'))}</p>`;
  const endProp = propOf(page.db, view.endProp);
  const month = monthOf(ctx, page);
  const first = Date.parse(`${month}-01T00:00:00Z`);
  const next = new Date(first); next.setUTCMonth(next.getUTCMonth() + 1);
  const days = Math.round((next.getTime() - first) / DAY);
  const today = new Date(ctx.now ?? Date.now()).toISOString().slice(0, 10);
  const scale = Array.from({ length: days }, (_, i) => {
    const day = new Date(first + i * DAY).toISOString().slice(0, 10);
    return `<span class="db-tl-day${day === today ? ' today' : ''}">${i + 1}</span>`;
  }).join('');
  const lines = records.map((record) => {
    const from = String(valueOf(ctx.ws, page, record, startProp) || '').slice(0, 10);
    if (!from) return '';
    const to = String((endProp && valueOf(ctx.ws, page, record, endProp)) || from).slice(0, 10);
    const a = Math.round((Date.parse(`${from}T00:00:00Z`) - first) / DAY);
    const b = Math.round((Date.parse(`${(to < from ? from : to)}T00:00:00Z`) - first) / DAY);
    if (b < 0 || a >= days) return '';
    const left = Math.max(0, a);
    const right = Math.min(days - 1, b);
    return `<div class="db-tl-row"><span class="db-tl-name">${esc(recordTitle(page, record) || L('제목 없음', 'Untitled'))}</span><div class="db-tl-track" style="--days:${days}"><button type="button" class="db-tl-bar" data-action="db-open-record" data-page="${esc(page.id)}" data-id="${esc(record.id)}" style="grid-column:${left + 1} / ${right + 2}" title="${esc(`${from} – ${to}`)}">${esc(recordTitle(page, record) || '')}</button></div></div>`;
  }).join('');
  const label = english() ? new Date(first).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : `${month.slice(0, 4)}년 ${Number(month.slice(5))}월`;
  return `${monthNav(ctx, page, month, label)}<div class="db-timeline"><div class="db-tl-row head"><span class="db-tl-name"></span><div class="db-tl-track" style="--days:${days}">${scale}</div></div>${lines || `<p class="muted db-hint">${esc(L('이달에 날짜가 있는 항목이 없습니다.', 'No records have dates in this month.'))}</p>`}</div>`;
}

/**
 * A database shown inside another page: [[database:ID]] on its own line becomes that database's views,
 * changeable there by whoever may edit the database. A synced block's missing original gets a note.
 */
export function embedDatabases(ctx, html) {
  return String(html)
    .replace(/<p>\[\[database:([A-Za-z0-9_-]+)\]\]<\/p>/g, (_match, id) => {
      const page = (ctx.ws.articles || []).find((item) => item.id === id && item.kind === 'table' && !item.trashed);
      if (!page || !canReadPage(ctx.ws, page, ctx.user?.id)) return `<p class="muted macro-missing">${esc(L('데이터베이스를 찾을 수 없거나 볼 수 없습니다.', 'The database is gone or not shared with you.'))}</p>`;
      const canEdit = !page.archived && canEditPage(page, ctx.user?.id);
      return `<div class="db-embed"><div class="db-embed-head">${icon('database')}<button type="button" class="link-button" data-action="open-article" data-id="${esc(page.id)}">${esc(page.title)}</button></div>${databaseView(ctx, page, canEdit)}</div>`;
    })
    .replace(/<p>\[\[synced-missing:([A-Za-z0-9_-]+)\]\]<\/p>/g, () => `<p class="muted macro-missing">${esc(L('동기화 블록의 원본을 찾을 수 없거나 볼 수 없습니다.', "The synced block's original is gone or not shared with you."))}</p>`);
}

/** The whole database block of a table page. */
export function databaseView(ctx, page, canEdit) {
  ensureDatabase(page);
  const view = currentView(ctx, page);
  const records = viewRecords(ctx.ws, page, view, { now: ctx.now ?? Date.now(), search: ctx.ui.dbSearch?.[page.id] || '' });
  const body = { board: boardView, calendar: calendarView, gallery: galleryView, list: listView, timeline: timelineView }[view.type] || tableView;
  const total = page.db.records.length;
  const count = records.length === total ? L(`항목 ${total}개`, `${total} records`) : L(`항목 ${records.length}개 / ${total}개`, `${records.length} of ${total} records`);
  return `<section class="db" data-db="${esc(page.id)}">${viewTabs(ctx, page, view, canEdit)}${toolRow(ctx, page, view, canEdit)}<div class="db-body db-body-${view.type}">${body(ctx, page, view, records, canEdit)}</div><p class="db-count muted">${esc(count)}</p></section>`;
}

// ── Dialogs: a record opened as a page, and a property ──

export function databaseModal(ctx) {
  const modal = ctx.ui.modal;
  const page = (ctx.ws.articles || []).find((item) => item.id === modal.pageId && item.kind === 'table');
  if (!page) return '';
  ensureDatabase(page);
  const canEdit = Boolean(modal.canEdit);
  if (modal.kind === 'db-record') {
    const record = page.db.records.find((item) => item.id === modal.recordId);
    if (!record) return '';
    const title = page.db.props[0];
    const props = page.db.props.slice(1).map((prop) => `<div class="db-field"><span class="db-field-name">${icon(TYPE_GLYPH[prop.type])}<span>${esc(prop.name)}</span></span><span class="db-field-value">${cellEditor(ctx, page, record, prop, canEdit) || ''}</span></div>`).join('');
    const draft = modal.draft || {};
    const body = canEdit
      ? `<textarea name="body" rows="10" class="db-body-text" data-db-draft="body" placeholder="${esc(L('이 항목의 본문 (Markdown)', 'The body of this record (Markdown)'))}">${esc(draft.body ?? record.body)}</textarea>`
      : `<div class="md doc-body">${record.body ? renderMarkdown(record.body) : `<p class="muted">${esc(L('본문이 없습니다.', 'No body.'))}</p>`}</div>`;
    const head = `<div class="db-record-head">${canEdit ? `<input name="icon" class="db-record-icon" data-db-draft="icon" maxlength="4" value="${esc(draft.icon ?? record.icon)}" placeholder="${esc(L('아이콘', 'Icon'))}" title="${esc(L('이모지 아이콘', 'Emoji icon'))}">` : (record.icon ? `<span class="db-record-icon">${esc(record.icon)}</span>` : '')}${canEdit ? `<input name="title" class="db-record-title" data-db-draft="title" value="${esc(draft.title ?? valueOf(ctx.ws, page, record, title))}" placeholder="${esc(L('제목 없음', 'Untitled'))}">` : `<h2>${esc(recordTitle(page, record) || L('제목 없음', 'Untitled'))}</h2>`}</div>`;
    const tools = canEdit ? `<div class="db-record-tools">${rowTools(page, record, true).replace(/data-action="db-open-record"[^>]*>[\s\S]*?<\/button>/, '')}</div>` : '';
    const form = `<div class="modal-back"><form class="modal db-record-modal">${head}${tools}<div class="modal-body"><div class="db-fields">${props}</div>${body}</div><div class="modal-foot"><button type="button" class="button" data-action="modal-cancel">${icon('close')}<span>${L('닫기', 'Close')}</span></button>${canEdit ? `<button type="submit" class="button primary">${icon('save')}<span>${L('저장', 'Save')}</span></button>` : ''}</div></form></div>`;
    return form;
  }
  if (modal.kind === 'db-option') {
    const prop = propOf(page.db, modal.propId);
    if (!prop) return '';
    return `<div class="modal-back"><form class="modal"><h2>${icon('tag')}<span>${esc(L(`새 옵션: ${prop.name}`, `New option: ${prop.name}`))}</span></h2><div class="modal-body">
      <label class="form-row"><span>${L('이름', 'Name')}</span><input name="name" required autofocus></label>
      <label class="form-row"><span>${L('색', 'Colour')}</span><select name="color">${OPTION_COLORS.map((color, index) => `<option value="${color}"${index === prop.options.length % OPTION_COLORS.length ? ' selected' : ''}>${esc(say(COLOR_NAME[color]))}</option>`).join('')}</select></label>
    </div><div class="modal-foot"><button type="button" class="button" data-action="modal-cancel">${icon('close')}<span>${L('취소', 'Cancel')}</span></button><button type="submit" class="button primary">${icon('check')}<span>${L('더하기', 'Add')}</span></button></div></form></div>`;
  }
  if (modal.kind === 'db-prop') {
    const prop = modal.propId ? propOf(page.db, modal.propId) : null;
    const type = modal.type || prop?.type || 'text';
    const types = PROP_TYPES.filter((item) => item !== 'title' || prop?.type === 'title');
    const row = (label, control) => `<label class="form-row"><span>${label}</span>${control}</label>`;
    const parts = [
      row(L('이름', 'Name'), `<input name="name" required value="${esc(prop?.name || modal.name || '')}" placeholder="${esc(L('예: 마감일', 'e.g. Due date'))}">`),
      row(L('종류', 'Type'), `<select name="type" data-db-prop-type ${prop?.type === 'title' ? 'disabled' : ''}>${types.map((item) => `<option value="${item}"${item === type ? ' selected' : ''}>${esc(say(TYPE_NAME[item]))}</option>`).join('')}</select>`),
    ];
    if (['select', 'multi', 'status'].includes(type)) {
      const lines = (prop?.options || []).map((option) => `${option.name}${option.ko && option.ko !== option.name ? ` | ${option.ko}` : ''} | ${option.color}`).join('\n');
      parts.push(row(L('옵션', 'Options'), `<textarea name="options" rows="5" placeholder="${esc(L('한 줄에 하나: 이름 | 색', 'One a line: name | colour'))}">${esc(lines)}</textarea>`));
      parts.push(`<p class="muted small">${esc(L(`색: ${OPTION_COLORS.map((c) => say(COLOR_NAME[c])).join(', ')} (${OPTION_COLORS.join(', ')})`, `Colours: ${OPTION_COLORS.join(', ')}`))}</p>`);
    }
    if (type === 'number') parts.push(row(L('표시', 'Format'), `<select name="format">${Object.entries(NUMBER_FORMATS).map(([id, pair]) => `<option value="${id}"${(prop?.format || 'plain') === id ? ' selected' : ''}>${esc(say(pair))}</option>`).join('')}</select>`));
    if (type === 'formula') {
      parts.push(row(L('수식', 'Formula'), `<textarea name="formula" rows="3" class="mono" placeholder='prop("Price") * prop("Count")'>${esc(prop?.formula || '')}</textarea>`));
      parts.push(`<p class="muted small">${esc(L('다른 속성은 prop("이름")으로 읽습니다. 함수: ', 'Read another property with prop("Name"). Functions: '))}${esc(FORMULA_FUNCTIONS.join(', '))}</p>`);
    }
    if (type === 'relation') {
      const targets = relationTargets(ctx.ws, (other) => canReadPage(ctx.ws, other, ctx.user?.id));
      parts.push(row(L('잇는 데이터베이스', 'Related database'), `<select name="relation">${targets.map((other) => `<option value="${esc(other.id)}"${other.id === (prop?.relation?.pageId || page.id) ? ' selected' : ''}>${esc(other.title)}${other.id === page.id ? esc(L(' (이 페이지)', ' (this page)')) : ''}</option>`).join('')}</select>`));
      if (!prop?.relation?.pageId) parts.push(`<label class="check"><input type="checkbox" name="twoWay" checked><span>${esc(L('양방향: 상대 데이터베이스에도 이 관계를 보이기', 'Two-way: show the relation in the other database too'))}</span></label>`);
    }
    if (type === 'rollup') {
      const relations = page.db.props.filter((item) => item.type === 'relation');
      const chosen = propOf(page.db, prop?.rollup?.relation) || relations[0];
      const target = chosen && (ctx.ws.articles || []).find((item) => item.id === chosen.relation.pageId);
      if (target) ensureDatabase(target);
      parts.push(row(L('관계', 'Relation'), relations.length ? `<select name="rollupRelation">${relations.map((item) => `<option value="${esc(item.id)}"${item.id === chosen?.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select>` : `<span class="muted">${esc(L('먼저 관계 속성을 더하세요.', 'Add a relation property first.'))}</span>`));
      if (target) parts.push(row(L('모을 속성', 'Property'), `<select name="rollupTarget">${target.db.props.map((item) => `<option value="${esc(item.id)}"${item.id === prop?.rollup?.target ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select>`));
      parts.push(row(L('계산', 'Calculate'), `<select name="rollupFn">${ROLLUP_FNS.map((fn) => `<option value="${fn}"${fn === (prop?.rollup?.fn || 'count') ? ' selected' : ''}>${esc(say(ROLLUP_NAME[fn]))}</option>`).join('')}</select>`));
    }
    const remove = prop && prop.type !== 'title' ? `<button type="button" class="button danger" data-action="db-prop-remove" data-page="${esc(page.id)}" data-id="${esc(prop.id)}">${icon('trash')}<span>${L('속성 지우기', 'Delete property')}</span></button>` : '';
    return `<div class="modal-back"><form class="modal"><h2>${icon(TYPE_GLYPH[type])}<span>${esc(prop ? L('속성 고치기', 'Edit property') : L('속성 더하기', 'Add a property'))}</span></h2><div class="modal-body">${parts.join('')}</div><div class="modal-foot">${remove}<span class="grow"></span><button type="button" class="button" data-action="modal-cancel">${icon('close')}<span>${L('취소', 'Cancel')}</span></button><button type="submit" class="button primary">${icon('check')}<span>${prop ? L('저장', 'Save') : L('더하기', 'Add')}</span></button></div></form></div>`;
  }
  return '';
}

// ── Actions (app.js passes its helpers: ws(), ui, actor(), mutate(fn), paint(), toast(text), canEdit(page)) ──

const pageOf = (api, id) => (api.ws().articles || []).find((item) => item.id === id && item.kind === 'table');

function viewFor(api, pageId, viewId) {
  const page = pageOf(api, pageId);
  if (!page) return null;
  ensureDatabase(page);
  return page.db.views.find((item) => item.id === viewId) || page.db.views.find((item) => item.id === api.ui.dbView?.[pageId]) || page.db.views[0];
}

/** Clicks: returns true when the action was the database's. */
export function handleDatabaseAction(el, api) {
  const name = el.dataset.action || '';
  if (!name.startsWith('db-')) return false;
  const { ui } = api;
  const pageId = el.dataset.page || el.dataset.dbPage || '';
  const page = pageOf(api, pageId);
  if (!page) return true;
  ensureDatabase(page);
  const me = api.actor();
  if (name === 'db-view') { ui.dbView = { ...(ui.dbView || {}), [pageId]: el.dataset.id }; api.paint(); return true; }
  if (name === 'db-panel') {
    const same = ui.dbPanel?.page === pageId && ui.dbPanel.kind === el.dataset.id;
    ui.dbPanel = same ? null : { page: pageId, kind: el.dataset.id };
    api.paint();
    return true;
  }
  if (name === 'db-month') {
    const step = Number(el.dataset.id);
    const base = ui.dbMonth?.[pageId] || new Date().toISOString().slice(0, 7);
    let month = new Date().toISOString().slice(0, 7);
    if (step) { const d = new Date(`${base}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + step); month = d.toISOString().slice(0, 7); }
    ui.dbMonth = { ...(ui.dbMonth || {}), [pageId]: month };
    api.paint();
    return true;
  }
  if (name === 'db-open-record') {
    ui.modal = { kind: 'db-record', pageId, recordId: el.dataset.id, canEdit: api.canEdit(page) };
    api.paint();
    return true;
  }
  if (name === 'db-new-record') {
    const view = viewFor(api, pageId, ui.dbView?.[pageId]);
    const values = {};
    // From a board column or a calendar day: the new record takes that column's value or that date.
    const group = propOf(page.db, view?.groupBy);
    if (el.dataset.group !== undefined && group && el.dataset.group) values[group.id] = group.type === 'checkbox' ? el.dataset.group === 'true' : ['multi', 'person'].includes(group.type) ? [el.dataset.group] : el.dataset.group;
    const day = propOf(page.db, view?.dateProp);
    if (el.dataset.date && day?.type === 'date') values[day.id] = el.dataset.date;
    let made = null;
    if (api.mutate(() => { made = addRecord(api.ws(), pageId, values, me); }) && made && view?.type !== 'table') {
      ui.modal = { kind: 'db-record', pageId, recordId: made.id, canEdit: true };
      api.paint();
    }
    return true;
  }
  if (name === 'db-dup-record') { api.mutate(() => duplicateRecord(api.ws(), pageId, el.dataset.id, me)); return true; }
  if (name === 'db-del-record') {
    if (ui.modal?.kind === 'db-record') ui.modal = null;
    api.mutate(() => removeRecord(api.ws(), pageId, el.dataset.id, me));
    return true;
  }
  if (name === 'db-chip-remove') {
    const record = page.db.records.find((item) => item.id === el.dataset.dbRec);
    const prop = propOf(page.db, el.dataset.dbProp);
    if (record && prop) api.mutate(() => updateRecord(api.ws(), pageId, record.id, { values: { [prop.id]: (valueOf(api.ws(), page, record, prop) || []).filter((id) => id !== el.dataset.value) } }, me));
    return true;
  }
  if (name === 'db-add-prop') { ui.modal = { kind: 'db-prop', pageId, propId: '', type: 'text', canEdit: true }; api.paint(); return true; }
  if (name === 'db-edit-prop') { ui.modal = { kind: 'db-prop', pageId, propId: el.dataset.id, canEdit: true }; api.paint(); return true; }
  if (name === 'db-prop-remove') {
    ui.modal = null;
    api.mutate(() => removeProp(api.ws(), pageId, el.dataset.id, me));
    return true;
  }
  const viewId = el.dataset.view || el.dataset.id;
  if (name === 'db-view-remove') {
    ui.dbPanel = null;
    if (api.mutate(() => removeView(api.ws(), pageId, viewId, me))) { ui.dbView = { ...(ui.dbView || {}), [pageId]: '' }; api.paint(); }
    return true;
  }
  const view = viewFor(api, pageId, el.dataset.view);
  if (!view) return true;
  if (name === 'db-filter-add') { api.mutate(() => updateView(api.ws(), pageId, view.id, { filters: [...view.filters, { prop: page.db.props[0].id, op: 'contains', value: '' }] }, me)); return true; }
  if (name === 'db-filter-remove') { api.mutate(() => updateView(api.ws(), pageId, view.id, { filters: view.filters.filter((_, i) => i !== Number(el.dataset.index)) }, me)); return true; }
  if (name === 'db-sort-add') { api.mutate(() => updateView(api.ws(), pageId, view.id, { sorts: [...view.sorts, { prop: page.db.props[0].id, dir: 'asc' }] }, me)); return true; }
  if (name === 'db-sort-remove') { api.mutate(() => updateView(api.ws(), pageId, view.id, { sorts: view.sorts.filter((_, i) => i !== Number(el.dataset.index)) }, me)); return true; }
  return true;
}

/** Changes in the database block (cells, panels, view settings); returns true when handled. */
export function handleDatabaseChange(el, api) {
  const me = api.actor();
  const { ui } = api;
  if (el.dataset.dbAddView !== undefined) {
    const pageId = el.dataset.dbAddView;
    const type = el.value;
    if (!type) return true;
    let made = null;
    if (api.mutate(() => { made = addView(api.ws(), pageId, { type, name: say(VIEW_NAME[type]) }, me); }) && made) { ui.dbView = { ...(ui.dbView || {}), [pageId]: made.id }; api.paint(); }
    return true;
  }
  if (el.dataset.dbPropType !== undefined) {
    // The property dialog redraws for the chosen type, keeping the name typed so far.
    const name = el.form?.querySelector('[name="name"]')?.value || '';
    ui.modal = { ...ui.modal, type: el.value, name };
    api.repaintModal();
    return true;
  }
  if (el.dataset.dbProp && el.dataset.dbRec) {
    const page = pageOf(api, el.dataset.dbPage);
    if (!page) return true;
    const prop = propOf(page.db, el.dataset.dbProp);
    const record = page.db.records.find((item) => item.id === el.dataset.dbRec);
    if (!prop || !record) return true;
    let value;
    if (prop.type === 'checkbox') value = el.checked;
    else if (el.dataset.dbAdd) {
      if (!el.value) return true;
      let add = el.value;
      if (add === '__new__') { ui.modal = { kind: 'db-option', pageId: page.id, recordId: record.id, propId: prop.id, back: ui.modal?.kind === 'db-record' ? ui.modal : null, canEdit: true }; api.paint(); return true; }
      value = [...(valueOf(api.ws(), page, record, prop) || []), add];
    } else if (['select', 'status'].includes(prop.type)) {
      if (el.value === '__new__') { ui.modal = { kind: 'db-option', pageId: page.id, recordId: record.id, propId: prop.id, back: ui.modal?.kind === 'db-record' ? ui.modal : null, canEdit: true }; api.paint(); return true; }
      value = el.value === '__clear__' ? '' : el.value;
      if (!value && el.value !== '__clear__') return true;
    } else value = el.value;
    api.mutate(() => updateRecord(api.ws(), page.id, record.id, { values: { [prop.id]: value } }, me));
    return true;
  }
  const panel = el.closest?.('[data-db-panel-page]');
  if (panel && (el.dataset.dbFilter || el.dataset.dbSort)) {
    const pageId = panel.dataset.dbPanelPage;
    const view = viewFor(api, pageId, panel.dataset.dbPanelView);
    if (!view) return true;
    const index = Number(el.dataset.index);
    if (el.dataset.dbFilter) {
      const filters = view.filters.map((item) => ({ ...item }));
      if (!filters[index]) return true;
      filters[index][el.dataset.dbFilter] = el.value;
      // A new property starts with its first condition and no value.
      if (el.dataset.dbFilter === 'prop') {
        const page = pageOf(api, pageId);
        filters[index].op = (FILTER_OPS[filterKind(propOf(page.db, el.value)?.type)] || FILTER_OPS.text)[0];
        filters[index].value = '';
      }
      api.mutate(() => updateView(api.ws(), pageId, view.id, { filters }, me));
    } else {
      const sorts = view.sorts.map((item) => ({ ...item }));
      if (!sorts[index]) return true;
      sorts[index][el.dataset.dbSort] = el.value;
      api.mutate(() => updateView(api.ws(), pageId, view.id, { sorts }, me));
    }
    return true;
  }
  if (el.dataset.dbShow) {
    const view = viewFor(api, el.dataset.page, el.dataset.view);
    if (!view) return true;
    const hidden = el.checked ? view.hidden.filter((id) => id !== el.dataset.dbShow) : [...view.hidden, el.dataset.dbShow];
    api.mutate(() => updateView(api.ws(), el.dataset.page, view.id, { hidden }, me));
    return true;
  }
  if (el.dataset.dbViewField) {
    const view = viewFor(api, el.dataset.page, el.dataset.view);
    if (!view) return true;
    const field = el.dataset.dbViewField;
    const patch = { [field]: el.value };
    // Switching to a board or calendar picks a sensible grouping or date, as a new view would.
    if (field === 'type') {
      const page = pageOf(api, el.dataset.page);
      if (el.value === 'board' && !view.groupBy) patch.groupBy = page.db.props.find((prop) => ['status', 'select'].includes(prop.type))?.id || '';
      if (['calendar', 'timeline'].includes(el.value) && !view.dateProp) patch.dateProp = page.db.props.find((prop) => ['date', 'created'].includes(prop.type))?.id || '';
    }
    api.mutate(() => updateView(api.ws(), el.dataset.page, view.id, patch, me));
    return true;
  }
  return false;
}

/** Saves the record or property dialog; returns true when it was one of them. */
export function submitDatabaseModal(form, api) {
  const modal = api.ui.modal;
  if (!modal || !String(modal.kind).startsWith('db-')) return false;
  const data = new FormData(form);
  const me = api.actor();
  if (modal.kind === 'db-record') {
    const page = pageOf(api, modal.pageId);
    if (!page || !modal.canEdit) { api.ui.modal = null; api.paint(); return true; }
    const title = page.db.props[0];
    if (api.mutate(() => updateRecord(api.ws(), modal.pageId, modal.recordId, { values: { [title.id]: String(data.get('title') ?? '') }, body: String(data.get('body') ?? ''), icon: String(data.get('icon') ?? '') }, me))) {
      api.ui.modal = null;
      api.paint();
    }
    return true;
  }
  if (modal.kind === 'db-option') {
    const page = pageOf(api, modal.pageId);
    const prop = page && propOf(page.db, modal.propId);
    const record = page?.db.records.find((item) => item.id === modal.recordId);
    const name = String(data.get('name') || '').trim();
    if (!prop || !record || !name) return true;
    const color = String(data.get('color') || '');
    const ok = api.mutate(() => {
      const value = prop.type === 'multi' ? [...(valueOf(api.ws(), page, record, prop) || []), name] : name;
      updateRecord(api.ws(), page.id, record.id, { values: { [prop.id]: value } }, me);
      const options = prop.options.map((item) => (item.name === name && OPTION_COLORS.includes(color) ? { ...item, color } : item));
      updateProp(api.ws(), page.id, prop.id, { options }, me);
    });
    if (ok) { api.ui.modal = modal.back || null; api.paint(); }
    return true;
  }
  if (modal.kind === 'db-prop') {
    const page = pageOf(api, modal.pageId);
    if (!page) return true;
    const prop = modal.propId ? propOf(page.db, modal.propId) : null;
    const type = String(data.get('type') || prop?.type || 'text');
    const input = { name: String(data.get('name') || '').trim(), type };
    if (data.has('options')) {
      input.options = String(data.get('options') || '').split('\n').map((line) => line.split('|').map((part) => part.trim())).filter((parts) => parts[0])
        .map((parts, index) => {
          const old = prop?.options?.find((item) => item.name === parts[0]);
          const color = OPTION_COLORS.includes(parts.at(-1)) ? parts.at(-1) : (old?.color || OPTION_COLORS[index % OPTION_COLORS.length]);
          const ko = parts.length === 3 ? parts[1] : (parts.length === 2 && !OPTION_COLORS.includes(parts[1]) ? parts[1] : old?.ko);
          return { id: old?.id || `op-${Date.now().toString(36)}-${index}`, name: parts[0], ...(ko ? { ko } : {}), color };
        });
    }
    if (data.has('format')) input.format = String(data.get('format'));
    if (data.has('formula')) input.formula = String(data.get('formula'));
    if (data.has('relation')) input.relation = { pageId: String(data.get('relation')), twoWay: data.get('twoWay') === 'on' };
    if (type === 'relation' && !input.relation) input.relation = { pageId: page.id };
    if (data.has('rollupFn')) input.rollup = { relation: String(data.get('rollupRelation') || ''), target: String(data.get('rollupTarget') || ''), fn: String(data.get('rollupFn')) };
    if (input.relation) input.twoWay = input.relation.twoWay;
    const ok = api.mutate(() => {
      if (!prop) { addProp(api.ws(), page.id, input, me); return; }
      const patch = {};
      if (input.name !== prop.name) patch.name = input.name;
      if (type !== prop.type) Object.assign(patch, { type, formula: input.formula, relation: input.relation, rollup: input.rollup });
      else {
        if (input.formula !== undefined) patch.formula = input.formula;
        if (input.rollup) patch.rollup = input.rollup;
        if (input.relation && input.relation.pageId !== prop.relation?.pageId) patch.relation = input.relation;
      }
      if (input.options) patch.options = input.options;
      if (input.format) patch.format = input.format;
      updateProp(api.ws(), page.id, prop.id, patch, me);
    });
    if (ok) { api.ui.modal = null; api.paint(); }
    return true;
  }
  return false;
}

/** Board cards: dragged to another column, the record takes that column's value. */
export function dropOnGroup(cardEl, groupEl, api) {
  const pageId = groupEl.dataset.dbPage;
  const from = cardEl.dataset.dbFrom;
  const to = groupEl.dataset.dbGroup;
  if (from === to) return;
  api.mutate(() => moveToGroup(api.ws(), pageId, cardEl.dataset.dbCard, groupEl.dataset.dbView, from, to, api.actor()));
}

/** Typing: the search box filters as it goes; a record dialog keeps what is typed. Returns true when handled. */
export function handleDatabaseInput(el, api) {
  if (el.dataset.dbSearch !== undefined) {
    const pageId = el.dataset.dbSearch;
    api.ui.dbSearch = { ...(api.ui.dbSearch || {}), [pageId]: el.value };
    api.paint();
    api.refocus(`[data-db-search="${pageId}"]`);
    return true;
  }
  if (el.dataset.dbDraft && api.ui.modal?.kind === 'db-record') {
    api.ui.modal.draft = { ...(api.ui.modal.draft || {}), [el.dataset.dbDraft]: el.value };
    return true;
  }
  return false;
}
