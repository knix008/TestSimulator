// The screen of a database page: view tabs (table, board, calendar, gallery, list, timeline), a tool row
// (search, filter, sort, properties, view settings), the view itself, and dialogs for a record (opened as a
// page) and for a property. Actions come back through handleDatabase*, called by app.js with its helpers.

import { getLanguage } from '../i18n.js';
import { canEditPage, canReadPage } from '../domain/wiki.js';
import {
  addProp, addRecord, addView, displayValue, duplicateRecord, ensureDatabase, FILTER_OPS, filterKind, formatNumber, moveToGroup, OPTION_COLORS,
  PROP_TYPES, propOf, recordTitle, relationTargets, removeProp, removeRecord, removeView, ROLLUP_FNS, updateProp, updateRecord,
  updateView, valueOf, VIEW_TYPES, viewGroups, viewRecords,
} from '../domain/database.js';
import {
  CHART_KINDS, CHART_MEASURES, dependencyClashes, disablePair, enableDependencies, enableSubItems, findView, formProps, linkedView, linkHost,
  nestRecords, removeTemplate, saveTemplate, submitForm, updateTemplate,
} from '../domain/database.js';
import { chartData, databaseCsv, importCsv } from '../domain/dbtools.js';
import { automationPanel, handleAutomationAction, handleAutomationChange } from './dbauto.js';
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
export const VIEW_NAME = { table: ['표', 'Table'], board: ['보드', 'Board'], calendar: ['달력', 'Calendar'], gallery: ['갤러리', 'Gallery'], list: ['목록', 'List'], timeline: ['타임라인', 'Timeline'], chart: ['차트', 'Chart'], form: ['양식', 'Form'] };
const VIEW_GLYPH = { table: 'table', board: 'board', calendar: 'calendar', gallery: 'image', list: 'list', timeline: 'roadmap', chart: 'chart', form: 'send' };
const CHART_NAME = { column: ['세로 막대', 'Columns'], bar: ['가로 막대', 'Bars'], line: ['꺾은선', 'Line'], pie: ['원', 'Pie'], donut: ['도넛', 'Donut'] };
const MEASURE_NAME = { count: ['항목 수', 'Count'], sum: ['합계', 'Sum'], average: ['평균', 'Average'], min: ['최소', 'Min'], max: ['최대', 'Max'] };
const HEX = { gray: '#8b95a5', brown: '#a0785a', orange: '#f08c00', yellow: '#e2b203', green: '#22a06b', blue: '#4c8ef7', purple: '#8f7ee7', pink: '#e86aa6', red: '#e5484d' };
const PALETTE = ['#4c8ef7', '#22a06b', '#f08c00', '#8f7ee7', '#e5484d', '#e2b203', '#e86aa6', '#0ea5a4', '#a0785a', '#8b95a5'];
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
  // A linked view (this page's own view of a database kept elsewhere) is the only tab.
  if (view.linked) return `<div class="db-tabs" role="tablist"><span class="db-tab on">${icon(VIEW_GLYPH[view.type])}<span>${esc(view.name)}</span></span><small class="muted db-linked-note">${esc(L('이 페이지만의 보기', "This page's own view"))}</small></div>`;
  const tabs = page.db.views.map((item) => `<button type="button" class="db-tab${item.id === view.id ? ' on' : ''}" data-action="db-view" data-page="${esc(page.id)}" data-id="${esc(item.id)}">${icon(VIEW_GLYPH[item.type])}<span>${esc(item.name)}</span></button>`).join('');
  const add = canEdit ? `<select class="db-add-view" data-db-add-view="${esc(page.id)}" title="${esc(L('보기 더하기', 'Add a view'))}" aria-label="${esc(L('보기 더하기', 'Add a view'))}"><option value="">${esc(L('+ 보기', '+ View'))}</option>${VIEW_TYPES.map((type) => `<option value="${type}">${esc(say(VIEW_NAME[type]))}</option>`).join('')}</select>` : '';
  return `<div class="db-tabs" role="tablist">${tabs}${add}</div>`;
}

/** Where a view's search and open panel are kept: the page, or the linked view (one database, two places). */
const placeOf = (page, view) => (view.linked ? view.id : page.id);

function toolRow(ctx, page, view, canEdit, canEditView = canEdit) {
  const place = placeOf(page, view);
  const panel = ctx.ui.dbPanel?.page === page.id && (ctx.ui.dbPanel.place || page.id) === place ? ctx.ui.dbPanel.kind : '';
  const linked = view.linked ? ` data-view="${esc(view.id)}"` : '';
  const tool = (kind, glyph, label, count = 0) => `<button type="button" class="small-button${panel === kind ? ' primary' : ''}${count ? ' has' : ''}" data-action="db-panel" data-page="${esc(page.id)}" data-id="${kind}"${linked}>${icon(glyph)}<span>${label}${count ? ` ${count}` : ''}</span></button>`;
  const search = `<label class="db-search">${icon('search')}<input type="search" data-db-search="${esc(place)}" value="${esc(ctx.ui.dbSearch?.[place] || '')}" placeholder="${esc(L('찾기', 'Search'))}" aria-label="${esc(L('찾기', 'Search'))}"></label>`;
  const form = view.type === 'form';
  const tools = [
    form ? '' : tool('filter', 'filter', L('필터', 'Filter'), view.filters.length),
    form ? '' : tool('sort', 'listNumber', L('정렬', 'Sort'), view.sorts.length),
    tool('props', 'eye', L('속성', 'Properties')),
    canEditView ? tool('view', 'settings', L('보기 설정', 'View settings')) : '',
    canEdit && !view.linked ? tool('templates', 'copy', L('템플릿', 'Templates'), page.db.templates.length) : '',
    canEdit && !view.linked ? tool('automations', 'bolt', L('자동화', 'Automations'), (page.db.automations || []).filter((item) => item.on).length) : '',
    `<button type="button" class="icon-button" data-action="db-csv-export" data-page="${esc(page.id)}"${linked} title="${esc(L('CSV로 내보내기 (이 보기의 항목)', "Export as CSV (this view's records)"))}" aria-label="${esc(L('CSV로 내보내기', 'Export as CSV'))}">${icon('download')}</button>`,
    canEdit ? `<button type="button" class="icon-button" data-action="db-csv-import" data-page="${esc(page.id)}" title="${esc(L('CSV 가져오기 (행마다 새 항목)', 'Import a CSV (a record per row)'))}" aria-label="${esc(L('CSV 가져오기', 'Import a CSV'))}">${icon('upload')}</button>` : '',
  ].join('');
  // New: from the default template (if any); the drop-down beside it picks another template or a blank one.
  const templates = page.db.templates;
  const pick = templates.length ? `<select class="db-new-from" data-db-new-from="${esc(page.id)}" title="${esc(L('템플릿으로 새 항목', 'New from a template'))}" aria-label="${esc(L('템플릿으로 새 항목', 'New from a template'))}"><option value=""></option><option value="__blank__">${esc(L('빈 항목', 'Blank'))}</option>${templates.map((item) => `<option value="${esc(item.id)}">${esc(`${item.icon ? `${item.icon} ` : ''}${item.name}`)}${item.id === page.db.defaultTemplate ? esc(L(' (기본)', ' (default)')) : ''}</option>`).join('')}</select>` : '';
  const add = canEdit && !form ? `<span class="db-new">${`<button type="button" class="button primary" data-action="db-new-record" data-page="${esc(page.id)}">${icon('plus')}<span>${L('새 항목', 'New')}</span></button>`}${pick}</span>` : '';
  return `<div class="db-tools">${form ? '' : search}${tools}<span class="grow"></span>${add}</div>${panel ? toolPanel(ctx, page, view, panel, canEdit, canEditView) : ''}`;
}

function propSelect(page, chosen, attrs, filter = () => true, empty = '') {
  return `<select ${attrs}>${empty ? `<option value="">${esc(empty)}</option>` : ''}${page.db.props.filter(filter).map((prop) => `<option value="${esc(prop.id)}"${prop.id === chosen ? ' selected' : ''}>${esc(prop.name)}</option>`).join('')}</select>`;
}

function toolPanel(ctx, page, view, kind, canEditSource, canEditView = canEditSource) {
  const canEdit = canEditView;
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
    const rows = page.db.props.map((prop, index) => `<div class="db-prop-row"><label class="check"><input type="checkbox" data-db-show="${esc(prop.id)}" data-page="${pid}" data-view="${vid}" ${index === 0 || !view.hidden.includes(prop.id) ? 'checked' : ''}${index === 0 || !canEdit ? ' disabled' : ''}>${icon(TYPE_GLYPH[prop.type])}<span>${esc(prop.name)}</span><small>${esc(say(TYPE_NAME[prop.type]))}</small></label>${canEditSource ? `<button type="button" class="icon-button" data-action="db-edit-prop" data-page="${pid}" data-id="${esc(prop.id)}" title="${esc(L('속성 고치기', 'Edit property'))}">${icon('pencil')}</button>` : ''}</div>`).join('');
    // Sub-items and dependencies: switched on here (each adds a pair of linked properties).
    const feature = (key, label, hint) => `<label class="check db-feature" title="${esc(hint)}"><input type="checkbox" data-db-feature="${key}" data-page="${pid}" ${page.db[key] ? 'checked' : ''}><span>${esc(label)}</span></label>`;
    const features = canEditSource && !view.linked ? `<div class="db-features">${feature('subItems', L('하위 항목', 'Sub-items'), L('항목 아래에 항목을 둡니다 (상위 항목·하위 항목 속성)', 'Records under records (Parent item and Sub-items properties)'))}${feature('deps', L('의존 관계', 'Dependencies'), L('항목이 다른 항목을 기다립니다 (선행 항목·후행 항목 속성)', 'Records wait on others (Blocked by and Blocking properties)'))}</div>` : '';
    return `<div class="db-panel">${rows}${canEditSource ? `<button type="button" class="small-button" data-action="db-add-prop" data-page="${pid}">${icon('plus')}<span>${L('속성 더하기', 'Add a property')}</span></button>` : ''}${features}</div>`;
  }
  if (kind === 'automations') return automationPanel(ctx, page);
  if (kind === 'templates') {
    const rows = page.db.templates.map((item) => `<div class="db-tpl-row">
      <span class="db-tpl-icon">${item.icon ? esc(item.icon) : icon('file')}</span>
      <input data-db-template-name="${esc(item.id)}" data-page="${pid}" value="${esc(item.name)}" aria-label="${esc(L('템플릿 이름', 'Template name'))}">
      <label class="check"><input type="radio" name="db-default-${pid}" data-db-template-default="${esc(item.id)}" data-page="${pid}" ${item.id === page.db.defaultTemplate ? 'checked' : ''}><span>${esc(L('기본', 'Default'))}</span></label>
      <button type="button" class="small-button" data-action="db-new-record" data-page="${pid}" data-template="${esc(item.id)}">${icon('plus')}<span>${L('새 항목', 'New')}</span></button>
      <button type="button" class="icon-button" data-action="db-template-remove" data-page="${pid}" data-id="${esc(item.id)}" title="${esc(L('템플릿 지우기', 'Delete template'))}" aria-label="${esc(L('템플릿 지우기', 'Delete template'))}">${icon('trash')}</button>
    </div>`).join('');
    const blank = `<label class="check db-tpl-blank"><input type="radio" name="db-default-${pid}" data-db-template-default="" data-page="${pid}" ${page.db.defaultTemplate ? '' : 'checked'}><span>${esc(L('기본은 빈 항목', 'New records start blank'))}</span></label>`;
    return `<div class="db-panel db-templates">${rows || `<p class="muted">${esc(L('템플릿이 없습니다.', 'No templates yet.'))}</p>`}${rows ? blank : ''}<p class="muted small">${esc(L('항목을 열어 "템플릿으로 저장"을 고르면 그 항목의 값, 아이콘, 본문이 템플릿이 됩니다. 기본 템플릿은 "새 항목"이 씁니다.', 'Open a record and choose "Save as template": its values, icon and body become a template. "New" uses the default template.'))}</p></div>`;
  }
  // View settings: name, kind, grouping and dates, and removing it.
  const dateProps = (prop) => ['date', 'created', 'updated'].includes(prop.type);
  const groupable = (prop) => ['select', 'status', 'multi', 'person', 'checkbox', 'creator'].includes(prop.type);
  return `<div class="db-panel db-view-panel">
    <label>${esc(L('이름', 'Name'))}<input data-db-view-field="name" data-page="${pid}" data-view="${vid}" value="${esc(view.name)}"></label>
    <label>${esc(L('보기', 'Layout'))}<select data-db-view-field="type" data-page="${pid}" data-view="${vid}">${VIEW_TYPES.filter((type) => !view.linked || type !== 'form').map((type) => `<option value="${type}"${type === view.type ? ' selected' : ''}>${esc(say(VIEW_NAME[type]))}</option>`).join('')}</select></label>
    ${view.type === 'board' ? `<label>${esc(L('묶기', 'Group by'))}${propSelect(page, view.groupBy, `data-db-view-field="groupBy" data-page="${pid}" data-view="${vid}"`, groupable, L('묶지 않음', 'No grouping'))}</label>` : ''}
    ${['calendar', 'timeline'].includes(view.type) ? `<label>${esc(L(view.type === 'timeline' ? '시작 날짜' : '날짜', view.type === 'timeline' ? 'Start date' : 'Date'))}${propSelect(page, view.dateProp, `data-db-view-field="dateProp" data-page="${pid}" data-view="${vid}"`, dateProps, L('고르세요', 'Choose'))}</label>` : ''}
    ${view.type === 'timeline' ? `<label>${esc(L('끝 날짜', 'End date'))}${propSelect(page, view.endProp, `data-db-view-field="endProp" data-page="${pid}" data-view="${vid}"`, dateProps, L('시작과 같음', 'Same as start'))}</label>` : ''}
    ${view.type === 'gallery' ? `<label>${esc(L('카드 그림', 'Card preview'))}<select data-db-view-field="cover" data-page="${pid}" data-view="${vid}"><option value="body"${view.cover !== 'none' ? ' selected' : ''}>${esc(L('본문의 첫 그림', "The body's first picture"))}</option><option value="none"${view.cover === 'none' ? ' selected' : ''}>${esc(L('없음', 'None'))}</option></select></label>` : ''}
    ${view.type === 'chart' ? chartSettings(page, view, pid, vid) : ''}
    ${view.type === 'form' ? `<label class="check"><input type="checkbox" data-db-view-field="form.open" data-page="${pid}" data-view="${vid}" ${view.form.open ? 'checked' : ''}><span>${esc(L('읽기만 하는 사람도 보낼 수 있음', 'People who may only read can send it'))}</span></label>
    <label class="db-wide">${esc(L('안내 글', 'Introduction'))}<textarea rows="2" data-db-view-field="form.intro" data-page="${pid}" data-view="${vid}">${esc(view.form.intro)}</textarea></label>
    <p class="muted small db-wide">${esc(L('양식이 묻는 것은 "속성"에서 보이게 한 속성입니다 (관계와 계산되는 속성은 빼고).', 'The form asks for the properties shown under Properties (not relations or computed ones).'))}</p>` : ''}
    ${!view.linked && page.db.views.length > 1 ? `<button type="button" class="small-button danger" data-action="db-view-remove" data-page="${pid}" data-id="${vid}">${icon('trash')}<span>${L('이 보기 지우기', 'Delete this view')}</span></button>` : ''}
  </div>`;
}

/** A chart's settings: its shape, what goes along the axis, and what each bar counts or adds up. */
function chartSettings(page, view, pid, vid) {
  const field = (key) => `data-db-view-field="chart.${key}" data-page="${pid}" data-view="${vid}"`;
  const axis = (prop) => !['relation', 'rollup', 'number'].includes(prop.type);
  const numeric = (prop) => ['number', 'formula', 'rollup'].includes(prop.type);
  return `<label>${esc(L('모양', 'Shape'))}<select ${field('kind')}>${CHART_KINDS.map((kind) => `<option value="${kind}"${kind === view.chart.kind ? ' selected' : ''}>${esc(say(CHART_NAME[kind]))}</option>`).join('')}</select></label>
    <label>${esc(L('축 (묶을 속성)', 'Axis (group by)'))}${propSelect(page, view.chart.x, field('x'), axis, L('모두 하나로', 'All together'))}</label>
    <label>${esc(L('값', 'Value'))}<select ${field('measure')}>${CHART_MEASURES.map((measure) => `<option value="${measure}"${measure === view.chart.measure ? ' selected' : ''}>${esc(say(MEASURE_NAME[measure]))}</option>`).join('')}</select></label>
    ${view.chart.measure === 'count' ? '' : `<label>${esc(L('숫자 속성', 'Number property'))}${propSelect(page, view.chart.y, field('y'), numeric, L('고르세요', 'Choose'))}</label>`}
    <label>${esc(L('순서', 'Order'))}<select ${field('sort')}><option value="axis"${view.chart.sort !== 'value' ? ' selected' : ''}>${esc(L('축의 순서', 'Axis order'))}</option><option value="value"${view.chart.sort === 'value' ? ' selected' : ''}>${esc(L('큰 값부터', 'Largest first'))}</option></select></label>`;
}

function rowTools(page, record, canEdit) {
  const attrs = `data-page="${esc(page.id)}" data-id="${esc(record.id)}"`;
  return `<button type="button" class="icon-button" data-action="db-open-record" ${attrs} title="${esc(L('페이지로 열기', 'Open as a page'))}" aria-label="${esc(L('페이지로 열기', 'Open as a page'))}">${icon('file')}</button>${canEdit ? `<button type="button" class="icon-button" data-action="db-dup-record" ${attrs} title="${esc(L('복제', 'Duplicate'))}" aria-label="${esc(L('복제', 'Duplicate'))}">${icon('copy')}</button><button type="button" class="icon-button" data-action="db-del-record" ${attrs} title="${esc(L('지우기', 'Delete'))}" aria-label="${esc(L('지우기', 'Delete'))}">${icon('trash')}</button>` : ''}`;
}

function tableView(ctx, page, view, records, canEdit) {
  const props = shownProps(page, view);
  const head = props.map((prop) => `<th>${canEdit ? `<button type="button" class="db-th" data-action="db-edit-prop" data-page="${esc(page.id)}" data-id="${esc(prop.id)}" title="${esc(say(TYPE_NAME[prop.type]))}">${icon(TYPE_GLYPH[prop.type])}<span>${esc(prop.name)}</span></button>` : `<span class="db-th">${icon(TYPE_GLYPH[prop.type])}<span>${esc(prop.name)}</span></span>`}</th>`).join('');
  const add = canEdit ? `<th class="db-add-col"><button type="button" class="icon-button" data-action="db-add-prop" data-page="${esc(page.id)}" title="${esc(L('속성 더하기', 'Add a property'))}" aria-label="${esc(L('속성 더하기', 'Add a property'))}">${icon('plus')}</button></th>` : '';
  const nested = Boolean(page.db.subItems) && !(view.sorts || []).length;
  const folded = new Set(Object.entries(ctx.ui.dbFold || {}).filter(([, on]) => on).map(([id]) => id));
  const lines = nested ? nestRecords(page, records, folded) : records.map((record) => ({ record, depth: 0, kids: 0 }));
  const lead = (line) => {
    if (!nested) return '';
    const fold = line.kids
      ? `<button type="button" class="db-fold" data-action="db-fold" data-page="${esc(page.id)}" data-id="${esc(line.record.id)}" aria-expanded="${folded.has(line.record.id) ? 'false' : 'true'}" title="${esc(L(`하위 항목 ${line.kids}개`, `${line.kids} sub-items`))}">${icon(folded.has(line.record.id) ? 'chevronRight' : 'chevronDown')}</button>`
      : '<span class="db-fold-gap"></span>';
    const sub = canEdit ? `<button type="button" class="db-add-sub" data-action="db-add-sub" data-page="${esc(page.id)}" data-id="${esc(line.record.id)}" title="${esc(L('하위 항목 추가', 'Add a sub-item'))}" aria-label="${esc(L('하위 항목 추가', 'Add a sub-item'))}">${icon('plus')}</button>` : '';
    return `<span class="db-nest" style="--depth:${line.depth}">${fold}${sub}</span>`;
  };
  const rows = lines.map((line) => { const { record } = line; return `<tr data-db-row="${esc(record.id)}"${line.depth ? ' class="db-sub"' : ''}><td class="db-row-tools">${rowTools(page, record, canEdit)}</td>${props.map((prop) => `<td class="t-${prop.type}">${prop.type === 'title' ? lead(line) : ''}${record.icon && prop.type === 'title' ? `<span class="db-icon">${esc(record.icon)}</span>` : ''}${cellEditor(ctx, page, record, prop, canEdit)}</td>`).join('')}${canEdit ? '<td></td>' : ''}</tr>`; }).join('');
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
  const clashes = dependencyClashes(ctx.ws, page, view);
  const waits = (record) => (page.db.deps ? (record.values[page.db.deps.blockedBy] || []).length : 0);
  const lines = records.map((record) => {
    const from = String(valueOf(ctx.ws, page, record, startProp) || '').slice(0, 10);
    if (!from) return '';
    const to = String((endProp && valueOf(ctx.ws, page, record, endProp)) || from).slice(0, 10);
    const a = Math.round((Date.parse(`${from}T00:00:00Z`) - first) / DAY);
    const b = Math.round((Date.parse(`${(to < from ? from : to)}T00:00:00Z`) - first) / DAY);
    if (b < 0 || a >= days) return '';
    const left = Math.max(0, a);
    const right = Math.min(days - 1, b);
    return `<div class="db-tl-row"><span class="db-tl-name">${esc(recordTitle(page, record) || L('제목 없음', 'Untitled'))}</span><div class="db-tl-track" style="--days:${days}"><button type="button" class="db-tl-bar${clashes.has(record.id) ? ' clash' : ''}" data-action="db-open-record" data-page="${esc(page.id)}" data-id="${esc(record.id)}" style="grid-column:${left + 1} / ${right + 2}" title="${esc(`${from} – ${to}${clashes.has(record.id) ? L(` · 선행 항목이 끝나기 전에 시작: ${clashes.get(record.id).map((id) => recordTitle(page, page.db.records.find((item) => item.id === id))).join(', ')}`, ` · starts before what it waits on ends: ${clashes.get(record.id).map((id) => recordTitle(page, page.db.records.find((item) => item.id === id))).join(', ')}`) : ''}`)}">${waits(record) ? `<span class="db-tl-wait">${icon(clashes.has(record.id) ? 'alert' : 'link')}${waits(record)}</span>` : ''}${esc(recordTitle(page, record) || '')}</button></div></div>`;
  }).join('');
  const label = english() ? new Date(first).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : `${month.slice(0, 4)}년 ${Number(month.slice(5))}월`;
  return `${monthNav(ctx, page, month, label)}<div class="db-timeline"><div class="db-tl-row head"><span class="db-tl-name"></span><div class="db-tl-track" style="--days:${days}">${scale}</div></div>${lines || `<p class="muted db-hint">${esc(L('이달에 날짜가 있는 항목이 없습니다.', 'No records have dates in this month.'))}</p>`}</div>`;
}

/** The chart: columns, bars, a line, or a pie or donut, drawn as SVG from chartData. */
function chartView(ctx, page, view, records) {
  const { groups, x, y } = chartData(ctx.ws, page, view, records, english());
  if (view.chart.measure !== 'count' && !y) return `<p class="muted db-hint">${esc(L('보기 설정에서 더할 숫자 속성을 고르세요.', 'Pick the number property to add up in View settings.'))}</p>`;
  if (!groups.length) return `<p class="muted db-hint">${esc(L('보여 줄 항목이 없습니다.', 'There are no records to show.'))}</p>`;
  const color = (group, index) => HEX[group.color] || PALETTE[index % PALETTE.length];
  const fmt = (value) => (y ? formatNumber(value, y.format || 'plain') : String(value));
  const max = Math.max(...groups.map((group) => group.value), 0) || 1;
  const kind = view.chart.kind;
  const title = `${esc(say(MEASURE_NAME[view.chart.measure]))}${y ? ` · ${esc(y.name)}` : ''}${x ? ` / ${esc(x.name)}` : ''}`;
  let svg = '';
  if (kind === 'pie' || kind === 'donut') {
    const total = groups.reduce((sum, group) => sum + Math.max(0, group.value), 0) || 1;
    let angle = -Math.PI / 2;
    const cx = 150; const cy = 150; const r = 120; const inner = kind === 'donut' ? 66 : 0;
    const arcs = groups.map((group, index) => {
      const part = Math.max(0, group.value) / total;
      if (!part) return '';
      const a0 = angle; const a1 = angle + part * Math.PI * 2; angle = a1;
      const big = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a, rad) => `${(cx + rad * Math.cos(a)).toFixed(2)} ${(cy + rad * Math.sin(a)).toFixed(2)}`;
      if (part >= 0.9999) return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color(group, index)}"/>${inner ? `<circle cx="${cx}" cy="${cy}" r="${inner}" fill="var(--surface)"/>` : ''}`;
      const d = inner
        ? `M${p(a0, r)} A${r} ${r} 0 ${big} 1 ${p(a1, r)} L${p(a1, inner)} A${inner} ${inner} 0 ${big} 0 ${p(a0, inner)} Z`
        : `M${cx} ${cy} L${p(a0, r)} A${r} ${r} 0 ${big} 1 ${p(a1, r)} Z`;
      return `<path d="${d}" fill="${color(group, index)}"><title>${esc(group.label)}: ${esc(fmt(group.value))}</title></path>`;
    }).join('');
    const legend = groups.map((group, index) => `<li><span class="db-swatch" style="background:${color(group, index)}"></span><span>${esc(group.label)}</span><b>${esc(fmt(group.value))}</b><small>${Math.round((Math.max(0, group.value) / total) * 100)}%</small></li>`).join('');
    svg = `<div class="db-chart-pie"><svg viewBox="0 0 300 300" role="img" aria-label="${title}">${arcs}${inner ? `<text x="150" y="146" text-anchor="middle" class="db-chart-total">${esc(fmt(Math.round(total * 100) / 100))}</text><text x="150" y="168" text-anchor="middle" class="db-chart-sub">${esc(L('합계', 'Total'))}</text>` : ''}</svg><ul class="db-legend">${legend}</ul></div>`;
  } else if (kind === 'bar') {
    const rowH = 30; const labelW = 150; const width = 640; const h = groups.length * rowH + 10;
    const bars = groups.map((group, index) => {
      const w = Math.max(0, (group.value / max) * (width - labelW - 70));
      const top = 6 + index * rowH;
      return `<text x="${labelW - 8}" y="${top + 17}" text-anchor="end" class="db-chart-label">${esc(group.label.length > 18 ? `${group.label.slice(0, 17)}…` : group.label)}</text><rect x="${labelW}" y="${top + 3}" width="${w.toFixed(1)}" height="${rowH - 10}" rx="4" fill="${color(group, index)}"><title>${esc(group.label)}: ${esc(fmt(group.value))}</title></rect><text x="${(labelW + w + 6).toFixed(1)}" y="${top + 17}" class="db-chart-value">${esc(fmt(group.value))}</text>`;
    }).join('');
    svg = `<svg viewBox="0 0 ${width} ${h}" class="db-chart-svg" role="img" aria-label="${title}">${bars}</svg>`;
  } else {
    const width = 640; const height = 260; const left = 44; const bottom = 40; const top = 16;
    const plotW = width - left - 12; const plotH = height - bottom - top;
    const step = plotW / groups.length;
    const yAt = (value) => top + plotH - (Math.max(0, value) / max) * plotH;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((part) => { const value = max * part; const yy = yAt(value); return `<line x1="${left}" x2="${width - 12}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" class="db-chart-grid"/><text x="${left - 6}" y="${(yy + 4).toFixed(1)}" text-anchor="end" class="db-chart-axis">${esc(fmt(Math.round(value * 100) / 100))}</text>`; }).join('');
    const label = (group, index) => { const cx = left + step * index + step / 2; const room = Math.max(4, Math.floor(step / 7.5)); const text = group.label.length > room ? `${group.label.slice(0, room - 1)}…` : group.label; return `<text x="${cx.toFixed(1)}" y="${height - bottom + 16}" text-anchor="middle" class="db-chart-label">${esc(text)}</text>`; };
    let marks = '';
    if (kind === 'line') {
      const points = groups.map((group, index) => [left + step * index + step / 2, yAt(group.value)]);
      marks = `<polyline points="${points.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ')}" fill="none" stroke="${PALETTE[0]}" stroke-width="2.5" stroke-linejoin="round"/>${points.map(([a, b], index) => `<circle cx="${a.toFixed(1)}" cy="${b.toFixed(1)}" r="4" fill="${PALETTE[0]}"><title>${esc(groups[index].label)}: ${esc(fmt(groups[index].value))}</title></circle><text x="${a.toFixed(1)}" y="${(b - 9).toFixed(1)}" text-anchor="middle" class="db-chart-value">${esc(fmt(groups[index].value))}</text>`).join('')}`;
    } else {
      const barW = Math.min(56, step * 0.64);
      marks = groups.map((group, index) => { const cx = left + step * index + step / 2; const yy = yAt(group.value); return `<rect x="${(cx - barW / 2).toFixed(1)}" y="${yy.toFixed(1)}" width="${barW.toFixed(1)}" height="${(top + plotH - yy).toFixed(1)}" rx="4" fill="${color(group, index)}"><title>${esc(group.label)}: ${esc(fmt(group.value))}</title></rect><text x="${cx.toFixed(1)}" y="${(yy - 5).toFixed(1)}" text-anchor="middle" class="db-chart-value">${esc(fmt(group.value))}</text>`; }).join('');
    }
    svg = `<svg viewBox="0 0 ${width} ${height}" class="db-chart-svg" role="img" aria-label="${title}">${ticks}<line x1="${left}" x2="${width - 12}" y1="${top + plotH}" y2="${top + plotH}" class="db-chart-base"/>${marks}${groups.map(label).join('')}</svg>`;
  }
  return `<figure class="db-chart"><figcaption>${title}</figcaption>${svg}</figure>`;
}

/** One question of a form, by the property's type. */
function formField(ctx, prop) {
  const attrs = `data-db-form-field="${esc(prop.id)}" aria-label="${esc(prop.name)}"`;
  let control;
  switch (prop.type) {
    case 'number': control = `<input type="number" step="any" ${attrs}>`; break;
    case 'checkbox': control = `<input type="checkbox" ${attrs}>`; break;
    case 'date': control = `<input type="date" ${attrs}>`; break;
    case 'select': case 'status': control = `<select ${attrs}><option value=""></option>${prop.options.map((option) => `<option value="${esc(option.id)}">${esc(optionName(option))}</option>`).join('')}</select>`; break;
    case 'multi': control = `<select multiple size="${Math.min(5, Math.max(2, prop.options.length))}" ${attrs}>${prop.options.map((option) => `<option value="${esc(option.id)}">${esc(optionName(option))}</option>`).join('')}</select>`; break;
    case 'person': control = `<select ${attrs}><option value=""></option>${(ctx.ws.users || []).filter((user) => user.active !== false && user.name).map((user) => `<option value="${esc(user.id)}">${esc(user.name)}</option>`).join('')}</select>`; break;
    case 'text': control = `<textarea rows="3" ${attrs}></textarea>`; break;
    default: control = `<input type="${{ url: 'url', email: 'email', phone: 'tel' }[prop.type] || 'text'}" ${attrs}>`;
  }
  return `<label class="db-form-q${prop.type === 'checkbox' ? ' check' : ''}"><span>${icon(TYPE_GLYPH[prop.type])}${esc(prop.name)}</span>${control}</label>`;
}

/** The form: one question per shown property; sending it adds a record. */
function formView(ctx, page, view, records, canEdit) {
  if (!canEdit && !view.form.open) return `<p class="muted db-hint">${esc(L('이 양식은 닫혀 있습니다. 페이지를 고칠 수 있는 사람만 보낼 수 있습니다.', 'This form is closed: only people who may edit the page can send it.'))}</p>`;
  const questions = formProps(page, view).map((prop) => formField(ctx, prop)).join('');
  const state = canEdit ? `<p class="db-form-state muted small">${icon(view.form.open ? 'globe' : 'lock')}<span>${esc(view.form.open ? L('이 페이지를 읽을 수 있는 사람은 누구나 보낼 수 있습니다.', 'Anyone who can read this page can send it.') : L('편집할 수 있는 사람만 보낼 수 있습니다. 보기 설정에서 열 수 있습니다.', 'Only editors can send it; open it in View settings.'))}</span></p>` : '';
  return `<div class="db-form" data-db-form-page="${esc(page.id)}" data-db-form-view="${esc(view.id)}">
    <h3>${esc(view.name)}</h3>${view.form.intro ? `<p class="db-form-intro">${esc(view.form.intro)}</p>` : ''}${state}
    ${questions}
    <div class="db-form-foot"><button type="button" class="button primary" data-action="db-form-submit" data-page="${esc(page.id)}" data-view="${esc(view.id)}">${icon('send')}<span>${L('보내기', 'Send')}</span></button><small class="muted">${esc(L(`지금까지 ${page.db.records.length}개`, `${page.db.records.length} so far`))}</small></div>
  </div>`;
}

/**
 * A database shown inside another page: [[database:ID]] on its own line becomes that database's views,
 * changeable there by whoever may edit the database. A synced block's missing original gets a note.
 */
export function embedDatabases(ctx, html, host = null) {
  return String(html)
    .replace(/<p>\[\[database:([A-Za-z0-9_-]+)(?:#([A-Za-z0-9_-]+))?\]\]<\/p>/g, (_match, id, link) => {
      const page = (ctx.ws.articles || []).find((item) => item.id === id && item.kind === 'table' && !item.trashed);
      if (!page || !canReadPage(ctx.ws, page, ctx.user?.id)) return `<p class="muted macro-missing">${esc(L('데이터베이스를 찾을 수 없거나 볼 수 없습니다.', 'The database is gone or not shared with you.'))}</p>`;
      const canEdit = !page.archived && canEditPage(page, ctx.user?.id);
      // A linked view changes with the page that shows it; an old plain line shows the database's own views.
      const keeper = link ? (host || linkHost(ctx.ws, page.id, link)) : null;
      const options = link ? { view: linkedView(ctx.ws, page, link, keeper), canEditView: Boolean(keeper) && !keeper.archived && canEditPage(keeper, ctx.user?.id) } : {};
      return `<div class="db-embed"><div class="db-embed-head">${icon('database')}<button type="button" class="link-button" data-action="open-article" data-id="${esc(page.id)}">${esc(page.title)}</button></div>${databaseView(ctx, page, canEdit, options)}</div>`;
    })
    .replace(/<p>\[\[synced-missing:([A-Za-z0-9_-]+)\]\]<\/p>/g, () => `<p class="muted macro-missing">${esc(L('동기화 블록의 원본을 찾을 수 없거나 볼 수 없습니다.', "The synced block's original is gone or not shared with you."))}</p>`);
}

/** The whole database block of a table page. */
export function databaseView(ctx, page, canEdit, { view: shown = null, canEditView = canEdit } = {}) {
  ensureDatabase(page);
  const view = shown || currentView(ctx, page);
  const records = viewRecords(ctx.ws, page, view, { now: ctx.now ?? Date.now(), search: ctx.ui.dbSearch?.[placeOf(page, view)] || '' });
  const body = { board: boardView, calendar: calendarView, gallery: galleryView, list: listView, timeline: timelineView, chart: chartView, form: formView }[view.type] || tableView;
  const total = page.db.records.length;
  const count = records.length === total ? L(`항목 ${total}개`, `${total} records`) : L(`항목 ${records.length}개 / ${total}개`, `${records.length} of ${total} records`);
  return `<section class="db" data-db="${esc(page.id)}">${viewTabs(ctx, page, view, canEdit)}${toolRow(ctx, page, view, canEdit, canEditView)}<div class="db-body db-body-${view.type}">${body(ctx, page, view, records, canEdit)}</div><p class="db-count muted">${esc(count)}</p></section>`;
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
    const keep = `<select class="db-save-template" data-db-save-template="${esc(record.id)}" data-page="${esc(page.id)}" aria-label="${esc(L('템플릿으로 저장', 'Save as template'))}"><option value="">${esc(L('템플릿으로 저장…', 'Save as template…'))}</option><option value="__new__">${esc(L('새 템플릿', 'New template'))}</option>${page.db.templates.map((item) => `<option value="${esc(item.id)}">${esc(L(`덮어쓰기: ${item.name}`, `Replace: ${item.name}`))}</option>`).join('')}</select>`;
    const sub = page.db.subItems ? `<button type="button" class="small-button" data-action="db-add-sub" data-page="${esc(page.id)}" data-id="${esc(record.id)}">${icon('plus')}<span>${L('하위 항목 추가', 'Add a sub-item')}</span></button>` : '';
    const tools = canEdit ? `<div class="db-record-tools">${sub}${keep}${rowTools(page, record, true).replace(/data-action="db-open-record"[^>]*>[\s\S]*?<\/button>/, '')}</div>` : '';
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
  return findView(api.ws(), page, viewId) || page.db.views.find((item) => item.id === api.ui.dbView?.[pageId]) || page.db.views[0];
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
  if (name.startsWith('db-auto-')) return handleAutomationAction(el, api, page);
  if (name === 'db-view') { ui.dbView = { ...(ui.dbView || {}), [pageId]: el.dataset.id }; api.paint(); return true; }
  if (name === 'db-panel') {
    const place = el.dataset.view || pageId;
    const same = ui.dbPanel?.page === pageId && (ui.dbPanel.place || pageId) === place && ui.dbPanel.kind === el.dataset.id;
    ui.dbPanel = same ? null : { page: pageId, kind: el.dataset.id, place };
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
    // From the default template, or the one a template's own button names.
    const template = el.dataset.template !== undefined ? el.dataset.template : page.db.defaultTemplate;
    let made = null;
    if (api.mutate(() => { made = addRecord(api.ws(), pageId, values, me, { template }); }) && made && (view?.type !== 'table' || template)) {
      ui.modal = { kind: 'db-record', pageId, recordId: made.id, canEdit: true };
      api.paint();
    }
    return true;
  }
  if (name === 'db-fold') { ui.dbFold = { ...(ui.dbFold || {}), [el.dataset.id]: !ui.dbFold?.[el.dataset.id] }; api.paint(); return true; }
  if (name === 'db-add-sub') {
    const parent = page.db.subItems?.parent;
    if (!parent) return true;
    let made = null;
    if (api.mutate(() => { made = addRecord(api.ws(), pageId, { [parent]: [el.dataset.id] }, me, { after: el.dataset.id, template: page.db.defaultTemplate }); }) && made) {
      ui.dbFold = { ...(ui.dbFold || {}), [el.dataset.id]: false };
      ui.modal = { kind: 'db-record', pageId, recordId: made.id, canEdit: true };
      api.paint();
    }
    return true;
  }
  if (name === 'db-template-remove') { api.mutate(() => removeTemplate(api.ws(), pageId, el.dataset.id, me)); return true; }
  if (name === 'db-csv-export') {
    const view = el.dataset.view ? findView(api.ws(), page, el.dataset.view) : viewFor(api, pageId, ui.dbView?.[pageId]);
    const text = databaseCsv(api.ws(), page, view?.type === 'form' ? null : view, english());
    const safe = String(page.title || 'database').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'database';
    api.saveCsv(text, `${safe}.csv`);
    return true;
  }
  if (name === 'db-csv-import') {
    api.pickText().then((text) => {
      if (!text) return;
      let result = null;
      if (api.mutate(() => { result = importCsv(api.ws(), pageId, text, me); }) && result) {
        api.toast(L(`항목 ${result.added}개를 더했습니다.${result.made.length ? ` 새 속성: ${result.made.join(', ')}` : ''}`, `Added ${result.added} records.${result.made.length ? ` New properties: ${result.made.join(', ')}` : ''}`));
      }
    }).catch(() => api.toast(L('파일을 읽지 못했습니다.', 'The file could not be read.')));
    return true;
  }
  if (name === 'db-form-submit') {
    const box = el.closest('[data-db-form-view]');
    if (!box) return true;
    const values = {};
    for (const field of box.querySelectorAll('[data-db-form-field]')) {
      const id = field.dataset.dbFormField;
      if (field.type === 'checkbox') values[id] = field.checked;
      else if (field.multiple) values[id] = [...field.selectedOptions].map((option) => option.value);
      else if (field.tagName === 'SELECT' && propOf(page.db, id)?.type === 'person') values[id] = field.value ? [field.value] : [];
      else values[id] = field.value;
    }
    if (api.mutate(() => submitForm(api.ws(), pageId, box.dataset.dbFormView, values, me))) api.toast(L('보냈습니다. 고맙습니다.', 'Sent. Thank you.'));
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
  if (el.dataset.dbAutoField) return handleAutomationChange(el, api, pageOf);
  if (el.dataset.dbAddView !== undefined) {
    const pageId = el.dataset.dbAddView;
    const type = el.value;
    if (!type) return true;
    let made = null;
    if (api.mutate(() => { made = addView(api.ws(), pageId, { type, name: say(VIEW_NAME[type]) }, me); }) && made) { ui.dbView = { ...(ui.dbView || {}), [pageId]: made.id }; api.paint(); }
    return true;
  }
  if (el.dataset.dbNewFrom !== undefined) {
    const choice = el.value;
    el.value = '';
    if (!choice) return true;
    const button = document.createElement('button');
    button.dataset.action = 'db-new-record';
    button.dataset.page = el.dataset.dbNewFrom;
    button.dataset.template = choice === '__blank__' ? '' : choice;
    handleDatabaseAction(button, api);
    return true;
  }
  if (el.dataset.dbSaveTemplate !== undefined) {
    const choice = el.value;
    if (!choice) return true;
    const pageId = el.dataset.page;
    const draft = ui.modal?.kind === 'db-record' ? ui.modal.draft : null;
    let kept = null;
    const ok = api.mutate(() => {
      // What is typed in the dialog goes into the record first, so the template keeps it.
      if (draft) {
        const page = pageOf(api, pageId);
        updateRecord(api.ws(), pageId, el.dataset.dbSaveTemplate, { values: draft.title !== undefined ? { [page.db.props[0].id]: draft.title } : {}, ...(draft.body !== undefined ? { body: draft.body } : {}), ...(draft.icon !== undefined ? { icon: draft.icon } : {}) }, me);
      }
      kept = saveTemplate(api.ws(), pageId, el.dataset.dbSaveTemplate, { templateId: choice === '__new__' ? '' : choice }, me);
    });
    if (ok && kept) { if (ui.modal) ui.modal.draft = null; api.toast(L(`템플릿 "${kept.name}"에 저장했습니다.`, `Saved as the template "${kept.name}".`)); api.repaintModal(); }
    return true;
  }
  if (el.dataset.dbTemplateName !== undefined) { api.mutate(() => updateTemplate(api.ws(), el.dataset.page, el.dataset.dbTemplateName, { name: el.value }, me)); return true; }
  if (el.dataset.dbTemplateDefault !== undefined) {
    const id = el.dataset.dbTemplateDefault;
    const page = pageOf(api, el.dataset.page);
    if (!page) return true;
    api.mutate(() => {
      if (id) updateTemplate(api.ws(), page.id, id, { isDefault: true }, me);
      else if (page.db.defaultTemplate) updateTemplate(api.ws(), page.id, page.db.defaultTemplate, { isDefault: false }, me);
    });
    return true;
  }
  if (el.dataset.dbFeature) {
    const pageId = el.dataset.page;
    const key = el.dataset.dbFeature;
    api.mutate(() => {
      if (!el.checked) disablePair(api.ws(), pageId, key, me);
      else if (key === 'subItems') enableSubItems(api.ws(), pageId, english(), me);
      else enableDependencies(api.ws(), pageId, english(), me);
    });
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
    const value = el.type === 'checkbox' ? el.checked : el.value;
    // chart.kind, form.open…: one field of a group.
    const [group, key] = field.split('.');
    const patch = key ? { [group]: { ...(view[group] || {}), [key]: value } } : { [field]: value };
    // Switching to a board or calendar picks a sensible grouping or date, as a new view would.
    if (field === 'type') {
      const page = pageOf(api, el.dataset.page);
      if (el.value === 'board' && !view.groupBy) patch.groupBy = page.db.props.find((prop) => ['status', 'select'].includes(prop.type))?.id || '';
      if (['calendar', 'timeline'].includes(el.value) && !view.dateProp) patch.dateProp = page.db.props.find((prop) => ['date', 'created'].includes(prop.type))?.id || '';
      if (el.value === 'chart' && !view.chart?.x) patch.chart = { ...(view.chart || {}), x: page.db.props.find((prop) => ['status', 'select'].includes(prop.type))?.id || '' };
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
