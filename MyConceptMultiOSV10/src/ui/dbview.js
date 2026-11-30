// Database views: a database (full page, inline block or linked view) drawn as a table, board, list,
// gallery, calendar, timeline or chart, with Notion's view tabs, toolbar (filter, sort, group, search,
// settings, New ▾), filter/sort pills, cell editing, drag & drop and keyboard navigation.
// RowProperties draws the property list under a row page's title.
//
// Views read everything from the workspace on each render; every edit goes through ws.change(), and the
// app calls update() afterwards (a view being typed into redraws once the typing ends).
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { escapeHtml, pointerDrag } from './dom.js';
import { openPopover } from './popover.js';
import {
  COMPUTED_TYPES, DATE_WITHIN, VIEW_TYPES, calcFunctions, calculate, chartData, conditionNeedsValue, createDatabase, createProperty, createView,
  defaultsFromFilter, filterConditions, getValue, groupRows, option, orderedProps, parseValue, queryRows, rowSpan, setRelation, setValue, valueForGroup, viewProps,
} from '../domain/database.js';
import { addDays, addMonths, daysBetween, formatDate, isoDate, monthGrid, monthName, monthTitle, today, weekStartOf, weekdayNames } from '../domain/dates.js';
import { cloneBlocks, createBlock, findBlock } from '../domain/blocks.js';
import { coverCss, databaseCsv, guessColumnTypes, parseCsv, rowFromCsv } from '../domain/markdown.js';
import { blocksText } from '../domain/blocks.js';
import {
  L, addProperty, cellHtml, copyTextOf, editCell, isEmptyValue, optionPill, pageIcon, propertyEditor, rectOf, typeIcon, typeLabel, typePicker, writeValue,
} from './dbcells.js';
import { CHART_KINDS, chartPng, chartSvg } from './dbchart.js';
import {
  addDependency, addSubItem, dependencyEdges, dependencyProps, disableDependencies, disableSubItems, enableDependencies, enableSubItems, nestRows, removeDependency,
  shiftDependents, subItemProps,
} from '../domain/dbactions.js';
import { formAction, formEvent, formViewHtml } from './dbform.js';
import { automationsPopover, installAutomations, runButton, setRepeat } from './dbautomation.js';

const esc = escapeHtml;
const untitled = () => t('common.untitled');
const clone = (value) => JSON.parse(JSON.stringify(value ?? null));

/** The view each database (or linked block) showed last, and the month a calendar shows. */
const lastView = new Map();
const calendarMonth = new Map();
const calendarWeek = new Map();
const loadLimits = new Map();
/** Rows whose sub-items are shown (per view). */
const expandedRows = new Map();

/** Opens a database (or linked block) on a view next time it draws: links to views (#view=<id>). */
export function rememberView(dbOrBlockId, viewId, { block = false } = {}) { lastView.set(`${block ? 'b' : 'd'}:${dbOrBlockId}`, viewId); }
/** The link of a view: myconcept://page/<database>#view=<view>. */
export const viewLink = (dbId, viewId) => `myconcept://page/${dbId}#view=${viewId}`;
if (typeof window !== 'undefined') window.__myconceptRememberView = rememberView;

/** Tables longer than this draw only the rows in sight (spacers keep the scroll height). */
const VIRTUAL_AT = 150;
const ROW_H = 35;
/** Timeline: pixels per day for each zoom. */
const DAY_W = { day: 40, week: 18, month: 6, quarter: 2.2, year: 0.8 };
const LANE_H = 36;
/** View changes a locked database still allows (looking around, not changing the views). */
const LOCK_FREE = new Set(['db.op.collapseGroup', 'db.op.moveRow', 'db.op.formAnswer']);

const GROUPABLE = new Set(['title', 'select', 'status', 'multi_select', 'checkbox', 'person', 'date', 'created_time', 'last_edited_time', 'text', 'number', 'relation', 'url', 'email', 'phone', 'formula', 'rollup', 'unique_id', 'created_by', 'last_edited_by']);
const shiftIso = (iso, days) => (iso ? isoDate(addDays(iso.slice(0, 10), days)) + iso.slice(10) : iso);

// ───────────────────────── creating databases

/** Properties a new database starts with, suited to its first view. */
function startingProps(language, viewType) {
  const ko = language === 'ko';
  const props = [];
  if (viewType === 'board' || viewType === 'chart') props.push(createProperty('status', ko ? '상태' : 'Status', { language }));
  if (viewType === 'calendar' || viewType === 'timeline') props.push(createProperty('date', ko ? '날짜' : 'Date', { language }));
  if (viewType === 'gallery' || viewType === 'list') props.push(createProperty('multi_select', ko ? '태그' : 'Tags', { language }));
  props.push(createProperty('text', ko ? '설명' : 'Notes', { language }));
  return props;
}

function seedRows(ws, dbId, viewType) {
  const db = ws.page(dbId);
  const dateProp = orderedProps(db).find((p) => p.type === 'date');
  for (let i = 0; i < 3; i++) {
    const props = {};
    if (dateProp) props[dateProp.id] = viewType === 'timeline' ? { start: isoDate(addDays(new Date(), i * 3)), end: isoDate(addDays(new Date(), i * 3 + 4)) } : { start: isoDate(addDays(new Date(), i * 2)) };
    ws.createPage({ parent: { type: 'database', id: dbId }, props });
  }
}

export function createInlineDatabase(app, pageId, afterBlockId, viewType = 'table') {
  const ws = app.ws;
  return ws.change('db.op.newDatabase', () => {
    const db = ws.createPage({ parent: { type: 'page', id: pageId }, title: '', database: createDatabase({ language: app.lang(), viewType, inline: true, properties: startingProps(app.lang(), viewType) }), blockType: 'database', afterBlockId });
    seedRows(ws, db.id, viewType);
    return db;
  });
}

export function createFullPageDatabase(app, parent, viewType = 'table', afterBlockId = null) {
  const ws = app.ws;
  return ws.change('db.op.newDatabase', () => {
    const db = ws.createPage({ parent, title: '', database: createDatabase({ language: app.lang(), viewType, inline: false, properties: startingProps(app.lang(), viewType) }), afterBlockId, blockType: 'page' });
    seedRows(ws, db.id, viewType);
    return db;
  });
}

export function createLinkedView(app, pageId, afterBlockId, dbId = null) {
  const ws = app.ws;
  const db = dbId ? ws.page(dbId) : null;
  const view = db?.database ? createView('table', db, { language: app.lang() }) : null;
  const block = createBlock('linkedDb', '', { pageId: db?.database ? dbId : null, views: view ? [view] : [], viewId: view?.id ?? null });
  ws.editBlocks(pageId, 'db.op.linkedView', (page) => {
    const at = afterBlockId ? findBlock(page.blocks, afterBlockId) : null;
    if (!at) page.blocks.push(block);
    else if (at.block.type === 'text' && !String(at.block.text ?? '').replace(/<[^>]+>/g, '').trim() && !at.block.children?.length) at.list.splice(at.index, 1, block);
    else at.list.splice(at.index + 1, 0, block);
  });
  return block;
}

// ───────────────────────── the view

export class DatabaseView {
  constructor(app, host, { dbId, blockRef = null, full = false } = {}) {
    this.app = app;
    this.host = host;
    this.dbId = dbId;
    this.blockRef = blockRef;
    this.full = full;
    this.search = '';
    this.searchOpen = false;
    this.sel = null;
    this.dirty = false;
    this.justDragged = false;
    host.classList.add('db-host');
    this.handlers = {
      click: (e) => this.onClick(e),
      dblclick: (e) => this.onDblClick(e),
      pointerdown: (e) => this.onPointerDown(e),
      keydown: (e) => this.onKeyDown(e),
      paste: (e) => this.onPaste(e),
      contextmenu: (e) => this.onContextMenu(e),
      focusout: (e) => {
        if (e.target.matches?.('[data-db-title]')) this.commitTitle(e.target);
        setTimeout(() => { if (this.dirty && !this.isTyping()) this.render(); }, 0);
      },
      input: (e) => this.onInput(e),
      change: (e) => this.onChange(e),
    };
    for (const [type, fn] of Object.entries(this.handlers)) host.addEventListener(type, fn);
    this.onScroll = (e) => { if (e.target?.classList?.contains('db-table-scroll') && this.virtual) this.renderVirtual(); };
    host.addEventListener('scroll', this.onScroll, true);
    installAutomations(app);
    this.render();
  }

  destroy() {
    for (const [type, fn] of Object.entries(this.handlers)) this.host.removeEventListener(type, fn);
    this.host.removeEventListener('scroll', this.onScroll, true);
    this.host.innerHTML = '';
    this.host.classList.remove('db-host');
  }

  get ws() { return this.app.ws; }
  /** The database page (for a linked view: the source database). */
  get db() {
    const id = this.blockRef ? this.block()?.props.pageId ?? this.dbId : this.dbId;
    return this.ws.page(id);
  }
  block() {
    if (!this.blockRef) return null;
    const page = this.ws.page(this.blockRef.pageId);
    return page ? findBlock(page.blocks, this.blockRef.blockId)?.block ?? null : null;
  }
  views() { return this.blockRef ? this.block()?.props.views ?? [] : this.db?.database.views ?? []; }
  memoryKey() { return this.blockRef ? `b:${this.blockRef.blockId}` : `d:${this.dbId}`; }
  view() {
    const views = this.views();
    const id = lastView.get(this.memoryKey()) ?? (this.blockRef ? this.block()?.props.viewId : null);
    return views.find((v) => v.id === id) ?? views[0] ?? null;
  }
  locked() { return Boolean(this.db?.database?.locked); }

  /** Changes the views (database views, or the linked block's own views). fn(views) */
  mutateViews(label, fn, merge = null) {
    if (this.locked() && !LOCK_FREE.has(label)) { this.app.notify('warn', t('db.lockedViews')); return undefined; }
    if (this.blockRef) {
      return this.ws.editBlocks(this.blockRef.pageId, label, (page) => {
        const block = findBlock(page.blocks, this.blockRef.blockId)?.block;
        if (block) return fn((block.props.views ??= []), block.props);
        return undefined;
      }, { merge });
    }
    return this.ws.change(label, () => { const db = this.ws.touch(this.db.id); return fn(db.database.views, db.database); }, { merge });
  }

  mutateView(label, fn, merge = null) {
    const id = this.view()?.id;
    return this.mutateViews(label, (views) => { const view = views.find((v) => v.id === id); return view ? fn(view, views) : undefined; }, merge);
  }

  commitTitle(el) {
    const text = el.textContent.replace(/\s+/g, ' ').trim();
    if (this.db && text !== (this.db.title ?? '')) this.ws.updatePage(this.db.id, { title: text }, { label: 'db.op.renameDatabase' });
  }

  isTyping() {
    const a = document.activeElement;
    return Boolean(a && this.host.contains(a) && a.matches('input, textarea, [contenteditable="true"]'));
  }

  update() {
    if (this.isTyping()) { this.dirty = true; return; }
    this.render();
  }

  /** Rows a view loads at first (Load limit; by default all — long tables draw only the rows in sight). */
  limit(view) { return loadLimits.get(view.id) ?? view.limit ?? Infinity; }

  expanded(view) { if (!expandedRows.has(view.id)) expandedRows.set(view.id, new Set()); return expandedRows.get(view.id); }

  // ───────────────────────── rendering

  render() {
    this.dirty = false;
    const db = this.db;
    if (this.blockRef && !db?.database) { this.host.innerHTML = this.sourcePickerHtml(); return; }
    if (!db?.database || this.ws.isDeleted(db.id)) { this.host.innerHTML = `<div class="db-missing">${icon('warning')}<span>${esc(t('db.missing'))}</span></div>`; return; }
    const view = this.view();
    if (!view) { this.host.innerHTML = `<div class="db-missing">${esc(t('db.noViews'))}</div>`; return; }
    const scroll = this.saveScroll();
    const hadFocus = document.activeElement?.matches?.('.db-view') && this.host.contains(document.activeElement);
    const searchFocus = document.activeElement?.matches?.('.db-search-input') && this.host.contains(document.activeElement) ? document.activeElement.selectionStart : null;
    this.host.innerHTML = `<div class="db-view ${this.full ? 'full' : 'inline'} db-layout-${esc(view.type)}${this.locked() ? ' locked' : ''}" tabindex="-1">
      ${this.headerHtml(view)}<div class="db-pills-host">${this.pillsHtml(view)}</div><div class="db-body">${this.bodyHtml(view)}</div></div>`;
    this.restoreScroll(scroll);
    if (searchFocus != null) { const input = this.host.querySelector('.db-search-input'); input?.focus(); input?.setSelectionRange(searchFocus, searchFocus); }
    this.markSelection();
    if (hadFocus) this.host.querySelector('.db-view')?.focus({ preventScroll: true });
    if (this.pendingEdit) {
      const { rowId, propId } = this.pendingEdit;
      this.pendingEdit = null;
      const cell = this.host.querySelector(`[data-row="${CSS.escape(rowId)}"][data-prop="${CSS.escape(propId)}"]`) ?? this.host.querySelector(`[data-card="${CSS.escape(rowId)}"]`);
      if (cell) { cell.scrollIntoView({ block: 'nearest' }); this.startEdit(rowId, propId, cell); } else this.openRow(rowId);
    }
  }

  renderBody() {
    const view = this.view();
    const body = this.host.querySelector('.db-body');
    if (!body || !view) return this.render();
    const scroll = this.saveScroll();
    body.innerHTML = this.bodyHtml(view);
    this.restoreScroll(scroll);
    this.markSelection();
    return undefined;
  }

  saveScroll() {
    const out = {};
    for (const el of this.host.querySelectorAll('[data-scroll-key]')) out[el.dataset.scrollKey] = [el.scrollLeft, el.scrollTop];
    return out;
  }

  restoreScroll(saved) {
    for (const el of this.host.querySelectorAll('[data-scroll-key]')) {
      const s = saved[el.dataset.scrollKey];
      if (s) [el.scrollLeft, el.scrollTop] = s;
      else if (el.dataset.scrollKey === 'tl' && this.timeline?.todayX != null) el.scrollLeft = Math.max(0, this.timeline.todayX - 160);
    }
  }

  sourcePickerHtml() {
    const dbs = this.ws.databases();
    return `<div class="db-view inline db-source-picker"><div class="db-source-head">${icon('dbLinked')}<b>${esc(t('db.linkedChoose'))}</b></div>
      ${dbs.map((d) => `<button class="db-source-item" data-act="pick-source" data-id="${esc(d.id)}">${pageIcon(this.app, d, true)}<span>${esc(d.title || untitled())}</span><span class="db-muted">${esc(this.ws.path(d.id).slice(0, -1).map((p) => p.title || untitled()).join(' / '))}</span></button>`).join('') || `<div class="db-empty">${esc(t('db.noDatabases'))}</div>`}</div>`;
  }

  headerHtml(view) {
    const db = this.db;
    const locked = this.locked();
    let title = '';
    if (!this.full) {
      const linked = Boolean(this.blockRef);
      title = `<div class="db-title-row">
        <button class="db-title-icon" data-act="db-icon" title="${esc(t('db.changeIcon'))}">${pageIcon(this.app, db, false) || icon('dbFull')}</button>
        ${linked ? `<span class="db-title linked" data-act="open-source" title="${esc(t('db.openSource'))}">${esc(db.title || untitled())}</span><span class="db-linked-mark" title="${esc(t('db.linked'))}">${icon('propRelation', 'icon tiny')}</span><button class="icon-button tiny db-source-switch" data-act="source-switch" title="${esc(t('db.sourceSwitch'))}">${icon('viewSource', 'icon tiny')}</button>`
    : `<span class="db-title" contenteditable="${locked ? 'false' : 'true'}" data-db-title spellcheck="false" data-placeholder="${esc(untitled())}">${esc(db.title ?? '')}</span>`}
      </div>`;
    }
    const views = this.views();
    const tabs = views.map((v) => `<button class="db-tab ${v.id === view.id ? 'active' : ''}" data-view-tab="${esc(v.id)}" title="${esc(v.name)}">${icon(VIEW_TYPES[v.type]?.icon ?? 'dbTable', 'icon tiny')}<span>${esc(v.name)}</span></button>`).join('');
    const active = (on) => (on ? ' active' : '');
    const hasGroup = ['table', 'board', 'list', 'gallery'].includes(view.type);
    const isForm = view.type === 'form';
    const tool = (act, glyph, key, on = false, extra = '') => `<button class="db-tool${active(on)}" data-act="${act}" title="${esc(t(key))}" ${extra}>${icon(glyph, 'icon')}</button>`;
    const search = this.searchOpen || this.search
      ? `<span class="db-search">${icon('search', 'icon tiny')}<input type="text" class="db-search-input" value="${esc(this.search)}" placeholder="${esc(t('db.searchPlaceholder'))}" /><button class="db-search-x" data-act="search-clear" title="${esc(t('common.close'))}">${icon('close', 'icon tiny')}</button></span>`
      : tool('search', 'search', 'db.search');
    const templates = this.ws.rows(db.id, { templates: true });
    return `${title}<div class="db-toolbar">
      <div class="db-tabs" role="tablist">${tabs}${locked ? '' : `<button class="db-tab add" data-act="add-view" title="${esc(t('view.add'))}">${icon('plus', 'icon tiny')}</button>`}</div>
      <span class="grow"></span>
      <div class="db-tools">
        ${isForm ? '' : tool('filter', 'filter', 'filter.title', view.filter?.rules?.length > 0)}
        ${isForm ? '' : tool('sort', 'sort', 'sort.title', view.sorts?.length > 0)}
        ${hasGroup ? tool('group', 'group', 'group.title', Boolean(view.group?.prop)) : ''}
        ${isForm ? '' : search}
        ${tool('settings', 'gear', 'view.settings')}
        ${tool('db-menu', 'more', 'db.menu')}
        <span class="db-new"><button class="db-new-main" data-act="new-row" title="${esc(t('db.newRowTip'))}">${icon('plus', 'icon tiny')}<span>${esc(t('db.new'))}</span></button><button class="db-new-arrow" data-act="new-menu" title="${esc(t('db.templates'))}">${templates.length ? `<i class="db-new-count">${templates.length}</i>` : ''}${icon('chevronDown', 'icon tiny')}</button></span>
      </div></div>`;
  }

  pillsHtml(view) {
    const db = this.db;
    const rules = view.filter?.rules ?? [];
    const sorts = view.sorts ?? [];
    if (!rules.length && !sorts.length) return '';
    const sortPill = sorts.length ? `<button class="db-pill" data-act="sort">${icon(sorts[0].dir === 'desc' ? 'sortDesc' : 'sortAsc', 'icon tiny')}<span>${esc(sorts.length === 1 ? db.database.properties[sorts[0].prop]?.name ?? '' : t('sort.count', { count: sorts.length }))}</span>${icon('chevronDown', 'icon tiny')}</button><span class="db-pill-sep"></span>` : '';
    const rulePill = (rule) => {
      if (rule.rules) return `<button class="db-pill on" data-act="filter">${icon('filterGroupIcon', 'icon tiny')}<span>${esc(t('filter.groupCount', { count: rule.rules.length }))}</span>${icon('chevronDown', 'icon tiny')}</button>`;
      const prop = db.database.properties[rule.prop];
      if (!prop) return '';
      const text = this.ruleValueText(prop, rule);
      return `<button class="db-pill ${text || !conditionNeedsValue(rule.cond) ? 'on' : ''}" data-act="filter">${icon(typeIcon(prop.type), 'icon tiny')}<span>${esc(prop.name)}${text ? `: ${esc(text)}` : !conditionNeedsValue(rule.cond) ? `: ${esc(t(`filter.cond.${rule.cond}`))}` : ''}</span>${icon('chevronDown', 'icon tiny')}</button>`;
    };
    return `<div class="db-pills">${sortPill}${rules.map(rulePill).join('')}<button class="db-pill add" data-act="filter-add">${icon('plus', 'icon tiny')}<span>${esc(t('filter.add'))}</span></button>${view.filter?.op === 'or' && rules.length > 1 ? `<span class="db-muted small">${esc(t('filter.anyMatch'))}</span>` : ''}</div>`;
  }

  ruleValueText(prop, rule) {
    const v = rule.value;
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
    const list = Array.isArray(v) ? v : [v];
    switch (prop.type) {
      case 'select': case 'status': case 'multi_select': return list.map((id) => prop.options.find((o) => o.id === id)?.name ?? id).join(', ');
      case 'person': case 'created_by': case 'last_edited_by': return list.map((id) => this.ws.memberName(id)).join(', ');
      case 'relation': return list.map((id) => this.ws.title(id, untitled())).join(', ');
      case 'date': case 'created_time': case 'last_edited_time':
        if (rule.cond === 'within') return t(`filter.within.${v}`);
        return /^\d{4}-/.test(v) ? formatDate(v, { language: L(), style: 'short' }) : t(`filter.relative.${v}`);
      default: return `${rule.cond !== 'contains' && rule.cond !== 'is' ? `${t(`filter.cond.${rule.cond}`)} ` : ''}${v}`;
    }
  }

  rows(view) {
    return queryRows(this.ws, this.db, view, { search: this.search });
  }

  bodyHtml(view) {
    this.grid = { rows: [], props: [] };
    this.virtual = null;
    if (view.type === 'form') return formViewHtml(this, view);
    const rows = this.rows(view);
    switch (view.type) {
      case 'board': return this.boardHtml(view, rows);
      case 'list': return this.listHtml(view, rows);
      case 'gallery': return this.galleryHtml(view, rows);
      case 'calendar': return this.calendarHtml(view, rows);
      case 'timeline': return this.timelineHtml(view, rows);
      case 'chart': return this.chartHtml(view, rows);
      case 'form': return formViewHtml(this, view);
      default: return this.tableHtml(view, rows);
    }
  }

  emptyHtml(rows) {
    if (rows.length) return '';
    return `<div class="db-empty">${esc(this.search ? t('db.noMatch') : this.view().filter?.rules?.length ? t('db.noFilteredRows') : t('db.noRows'))}</div>`;
  }

  // ── table

  tableHtml(view, rows) {
    const db = this.db;
    const props = viewProps(db, view);
    const width = (p) => view.widths?.[p.id] ?? (p.type === 'title' ? 280 : p.type === 'checkbox' ? 90 : 180);
    const total = props.reduce((s, p) => s + width(p), 0) + 40 + 48;
    this.grid.props = props.map((p) => p.id);
    const head = `<div class="db-tr db-thead"><div class="db-gutter"></div>${props.map((p) => `<div class="db-th" data-prop="${esc(p.id)}" style="width:${width(p)}px" title="${esc(`${p.name} · ${typeLabel(p.type)}`)}">${icon(typeIcon(p.type), 'icon tiny')}<span>${esc(p.name)}</span><i class="db-resize" data-resize="${esc(p.id)}"></i></div>`).join('')}${this.locked() ? '' : `<button class="db-th-add" data-act="add-prop" title="${esc(t('prop.add'))}">${icon('plus', 'icon tiny')}</button>`}</div>`;
    const showIcon = view.showIcon !== false;
    const subMode = subItemProps(db) ? view.subItems ?? 'nested' : null;
    this.rowHtml = ({ row, depth = 0, hasChildren = false, open = false }, push = true) => {
      if (push) this.grid.rows.push(row.id);
      const caret = subMode === 'nested' ? `<button class="db-sub-caret${hasChildren ? ' has' : ''}" data-sub-toggle="${esc(row.id)}" style="margin-left:${depth * 18}px" title="${esc(t(hasChildren ? 'sub.toggle' : 'sub.addFirst'))}">${icon(open ? 'caretDown' : 'caretRight', 'icon tiny')}</button>` : '';
      return `<div class="db-tr${depth ? ' db-sub-row' : ''}" data-row="${esc(row.id)}"><div class="db-gutter"><button class="db-handle" data-row-handle="${esc(row.id)}" title="${esc(t('db.rowHandle'))}">${icon('dragHandle', 'icon tiny')}</button></div>${props.map((p) => `<div class="db-td db-type-${p.type}${view.wrap ? ' wrap' : ''}" data-row="${esc(row.id)}" data-prop="${esc(p.id)}" style="width:${width(p)}px">${p.type === 'title' ? caret : ''}${cellHtml(this.app, row, p, { showIcon, inTable: true })}${p.type === 'title' ? `<button class="db-open" data-open-row="${esc(row.id)}" title="${esc(t('db.openTip'))}">${icon('peekSide', 'icon tiny')}<span>${esc(t('db.open'))}</span></button>` : ''}</div>`).join('')}</div>`;
    };
    const subNew = (parentId, depth) => `<div class="db-tr db-sub-new"><div class="db-gutter"></div><button class="db-new-row" data-act="sub-add" data-parent="${esc(parentId)}" style="padding-left:${12 + depth * 18 + 22}px">${icon('subItemAdd', 'icon tiny')}<span>${esc(t('sub.new'))}</span></button></div>`;
    /** Rows (with sub-items nested under their parent and a "New sub-item" line under open ones). */
    const rowsHtml = (list) => {
      const entries = subMode ? nestRows(this.ws, db, list, subMode, this.expanded(view)) : list.map((row) => ({ row, depth: 0 }));
      let out = '';
      const openStack = [];
      for (const entry of entries) {
        while (openStack.length && openStack.at(-1).depth >= entry.depth) { const o = openStack.pop(); out += subNew(o.id, o.depth + 1); }
        out += this.rowHtml(entry);
        if (entry.open) openStack.push({ id: entry.row.id, depth: entry.depth });
      }
      while (openStack.length) { const o = openStack.pop(); out += subNew(o.id, o.depth + 1); }
      return out;
    };
    const newRow = (key = null, sub = null) => `<button class="db-new-row" data-act="new-row" ${key != null ? `data-group-key="${esc(key)}"` : ''} ${sub != null ? `data-sub-key="${esc(sub)}"` : ''}>${icon('plus', 'icon tiny')}<span>${esc(t('db.new'))}</span></button>`;
    const limit = this.limit(view);
    let body = '';
    let virtual = false;
    if (view.group?.prop && db.database.properties[view.group.prop]) {
      const groups = groupRows(this.ws, db, view, rows, { language: L(), groupBy: view.group.by });
      const hidden = new Set(view.group.hidden ?? []);
      const collapsed = new Set(view.group.collapsed ?? []);
      const subProp = db.database.properties[view.subGroup?.prop];
      const groupBody = (g) => {
        if (!subProp || subProp.id === view.group.prop) return `${rowsHtml(g.rows.slice(0, limit))}${g.rows.length > limit ? this.moreHtml(view) : ''}${this.locked() ? '' : newRow(g.key)}`;
        const subs = groupRows(this.ws, db, { group: { ...view.subGroup, hidden: [] } }, g.rows, { language: L(), propId: subProp.id, groupBy: view.subGroup.by }).filter((sg) => sg.rows.length);
        return subs.map((sg) => {
          const key = `${g.key}\u0001${sg.key}`;
          return `<div class="db-group db-subgroup" data-group="${esc(g.key)}" data-sub-group="${esc(sg.key)}"><div class="db-group-head sub"><button class="db-caret" data-group-toggle="${esc(key)}" title="${esc(t('group.toggle'))}">${icon(collapsed.has(key) ? 'caretRight' : 'caretDown', 'icon tiny')}</button>${this.groupLabel(sg, subProp)}<span class="db-count">${sg.rows.length}</span></div>
            ${collapsed.has(key) ? '' : `${rowsHtml(sg.rows.slice(0, limit))}${this.locked() ? '' : newRow(g.key, sg.key)}`}</div>`;
        }).join('') + (subs.length ? '' : this.locked() ? '' : newRow(g.key));
      };
      body = groups.filter((g) => !hidden.has(g.key) && (g.rows.length || g.key !== '__none') && !(view.group.hideEmpty && !g.rows.length)).map((g) => `<div class="db-group" data-group="${esc(g.key)}">
        <div class="db-group-head"><button class="db-caret" data-group-toggle="${esc(g.key)}" title="${esc(t('group.toggle'))}">${icon(collapsed.has(g.key) ? 'caretRight' : 'caretDown', 'icon tiny')}</button>${this.groupLabel(g)}<span class="db-count">${g.rows.length}</span></div>
        ${collapsed.has(g.key) ? '' : groupBody(g)}</div>`).join('') + this.hiddenGroupsHtml(groups, hidden);
    } else if (rows.length > VIRTUAL_AT && limit === Infinity) {
      // Long tables: only the rows in sight are in the page (keyboard moves scroll the next one in).
      virtual = true;
      const entries = subMode ? nestRows(this.ws, db, rows, subMode, this.expanded(view)) : rows.map((row) => ({ row, depth: 0 }));
      this.grid.rows = entries.map((e) => e.row.id);
      this.virtual = { entries, props, from: -1, to: -1 };
      body = `<div class="db-vwin">${this.virtualWindowHtml()}</div>${newRow()}`;
    } else {
      body = rowsHtml(rows.slice(0, limit)) + (rows.length > limit ? this.moreHtml(view) : '') + newRow();
    }
    const calc = view.calc ?? {};
    const foot = `<div class="db-tr db-tfoot"><div class="db-gutter"></div>${props.map((p) => {
      const fn = calc[p.id];
      const value = fn ? calculate(this.ws, p, rows, fn, L()) : '';
      return `<div class="db-calc ${fn ? 'on' : ''}" data-calc="${esc(p.id)}" style="width:${width(p)}px" title="${esc(t('calc.tip'))}">${fn ? `<span class="db-calc-name">${esc(t(`calc.${fn}`))}</span><b>${esc(value)}</b>` : `<span class="db-calc-hint">${esc(t('calc.calculate'))}${icon('chevronDown', 'icon tiny')}</span>`}</div>`;
    }).join('')}</div>`;
    return `<div class="db-scroll db-table-scroll${virtual ? ' virtual' : ''}" data-scroll-key="table"><div class="db-table${virtual ? ' virtual' : ''}" style="width:${total}px">${head}${body}${foot}</div></div>${rows.length ? '' : this.emptyHtml(rows)}`;
  }

  /** The rows of a long table that are in sight, between two spacers. */
  virtualWindowHtml(scrollTop = this.virtualTop ?? 0, height = this.virtualHeight ?? 600) {
    const v = this.virtual;
    const from = Math.max(0, Math.floor(scrollTop / ROW_H) - 15);
    const to = Math.min(v.entries.length, Math.ceil((scrollTop + height) / ROW_H) + 15);
    v.from = from;
    v.to = to;
    return `<div class="db-vspace" style="height:${from * ROW_H}px"></div>${v.entries.slice(from, to).map((e) => this.rowHtml(e, false)).join('')}<div class="db-vspace" style="height:${(v.entries.length - to) * ROW_H}px"></div>`;
  }

  /** Redraws the window of a long table after a scroll (when it moved far enough). */
  renderVirtual(force = false) {
    const scroller = this.host.querySelector('.db-table-scroll.virtual');
    const win = scroller?.querySelector('.db-vwin');
    if (!this.virtual || !win) return;
    // The rows start right under the sticky header row.
    const top = Math.max(0, scroller.scrollTop - (scroller.querySelector('.db-thead')?.offsetHeight ?? 35));
    this.virtualTop = top;
    this.virtualHeight = scroller.clientHeight;
    const from = Math.max(0, Math.floor(top / ROW_H) - 15);
    if (!force && Math.abs(from - this.virtual.from) < 8 && this.virtual.to >= Math.min(this.virtual.entries.length, Math.ceil((top + scroller.clientHeight) / ROW_H))) return;
    win.innerHTML = this.virtualWindowHtml(top, scroller.clientHeight);
    this.markSelection();
  }

  /** Scrolls row `index` of a long table into sight (drawing it). */
  scrollToRow(index) {
    const scroller = this.host.querySelector('.db-table-scroll.virtual');
    if (!scroller) return;
    const head = scroller.querySelector('.db-thead')?.offsetHeight ?? 34;
    const y = index * ROW_H;
    if (y < scroller.scrollTop) scroller.scrollTop = y;
    else if (y + ROW_H + head > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = y + ROW_H + head - scroller.clientHeight + 4;
    this.renderVirtual(true);
  }

  /** Hidden groups, listed under a table or list (Notion: "Hidden groups"). */
  hiddenGroupsHtml(groups, hidden) {
    const list = groups.filter((g) => hidden.has(g.key));
    if (!list.length) return '';
    return `<div class="db-hidden-groups"><span class="db-muted small">${esc(t('group.hidden'))}</span>${list.map((g) => `<button class="db-hidden-group" data-act="show-group" data-key="${esc(g.key)}" title="${esc(t('group.show'))}">${this.groupLabel(g)}<span class="db-count">${g.rows.length}</span>${icon('showProp', 'icon tiny')}</button>`).join('')}</div>`;
  }

  moreHtml(view) {
    return `<button class="db-load-more" data-act="load-more" data-view="${esc(view.id)}">${icon('chevronDown', 'icon tiny')}<span>${esc(t('db.loadMore'))}</span></button>`;
  }

  groupLabel(g, groupProp = null) {
    const prop = groupProp ?? this.db.database.properties[this.view().group?.prop];
    if (g.key === '__none') return `<span class="db-group-name db-muted">${esc(g.label)}</span>`;
    if (prop && ['select', 'status', 'multi_select'].includes(prop.type)) return optionPill(prop.options.find((o) => o.id === g.key), prop.type === 'status');
    if (prop?.type === 'person') { const m = this.ws.member(g.key); return `<span class="db-group-name"><i class="db-avatar" style="background:${esc(m?.color ?? '#999')}">${esc([...(m?.name ?? '?')][0])}</i>${esc(m?.name ?? '')}</span>`; }
    if (prop?.type === 'checkbox') return `<span class="db-group-name">${icon(g.key === 'true' ? 'propCheckbox' : 'blkTodo', 'icon tiny')}${esc(g.label)}</span>`;
    return `<span class="db-group-name">${esc(g.label)}</span>`;
  }

  // ── cards (board, list, gallery)

  cardPropsHtml(view, row) {
    return viewProps(this.db, view).filter((p) => p.type !== 'title' && !isEmptyValue(this.app, row, p)).map((p) => `<div class="db-card-prop db-type-${p.type}" title="${esc(p.name)}">${cellHtml(this.app, row, p)}</div>`).join('');
  }

  previewHtml(view, row) {
    const mode = view.card?.preview ?? 'none';
    if (mode === 'none') return '';
    if (mode === 'cover') return row.cover ? `<div class="db-card-cover" style="${esc(coverCss(this.ws, row.cover))}"></div>` : `<div class="db-card-cover empty">${row.icon ? `<span class="db-card-bigicon">${pageIcon(this.app, row)}</span>` : ''}</div>`;
    if (mode === 'files') {
      const fileProp = orderedProps(this.db).find((p) => p.type === 'files' && (row.props[p.id] ?? []).length);
      const file = fileProp ? row.props[fileProp.id][0] : null;
      const url = file ? this.app.fileUrl(file.src || file.url) : '';
      return `<div class="db-card-cover${url ? '' : ' empty'}"${url ? ` style="background-image:url('${esc(url)}')"` : ''}></div>`;
    }
    const text = blocksText(row.blocks).slice(0, 400);
    return `<div class="db-card-content">${esc(text).replace(/\n/g, '<br>')}</div>`;
  }

  cardHtml(view, row) {
    return `<div class="db-card" data-card="${esc(row.id)}">${this.previewHtml(view, row)}<div class="db-card-body"><div class="db-card-title">${view.showIcon !== false ? pageIcon(this.app, row, false) : ''}<span>${row.title ? esc(row.title) : `<span class="db-muted">${esc(untitled())}</span>`}</span></div>${this.cardPropsHtml(view, row)}</div></div>`;
  }

  boardHtml(view, rows) {
    const db = this.db;
    const prop = db.database.properties[view.group?.prop];
    if (!prop) return `<div class="db-empty">${icon('group')}<span>${esc(t('group.boardNeedsGroup'))}</span><button class="button small" data-act="group">${icon('group')}<span>${esc(t('group.choose'))}</span></button></div>`;
    const groups = groupRows(this.ws, db, view, rows, { language: L(), groupBy: view.group.by });
    const hidden = new Set(view.group.hidden ?? []);
    const collapsed = new Set(view.group.collapsed ?? []);
    const limit = this.limit(view);
    const shown = groups.filter((g) => !hidden.has(g.key) && !(view.group.hideEmpty && !g.rows.length) && !(g.key === '__none' && !g.rows.length));
    const hiddenGroups = groups.filter((g) => hidden.has(g.key));
    const hiddenCol = hiddenGroups.length ? `<div class="db-col hidden-groups"><div class="db-col-head"><span class="db-muted">${esc(t('group.hidden'))}</span></div>${hiddenGroups.map((g) => `<button class="db-hidden-group" data-act="show-group" data-key="${esc(g.key)}" title="${esc(t('group.show'))}">${this.groupLabel(g)}<span class="db-count">${g.rows.length}</span>${icon('showProp', 'icon tiny')}</button>`).join('')}</div>` : '';
    const addCol = this.locked() || prop.type === 'checkbox' || prop.type === 'date' ? '' : `<button class="db-col-add" data-act="add-group" title="${esc(t('group.add'))}">${icon('plus', 'icon tiny')}<span>${esc(t('group.add'))}</span></button>`;
    const head = (g) => `<div class="db-col-head" data-col-head="${esc(g.key)}">${this.groupLabel(g)}<span class="db-count">${g.rows.length}</span><span class="grow"></span>
          <button class="icon-button tiny" data-act="col-menu" data-key="${esc(g.key)}" title="${esc(t('group.menu'))}">${icon('more', 'icon tiny')}</button>
          <button class="icon-button tiny" data-act="new-row" data-group-key="${esc(g.key)}" title="${esc(t('db.new'))}">${icon('plus', 'icon tiny')}</button></div>`;
    const subProp = db.database.properties[view.subGroup?.prop];
    if (subProp && subProp.id !== prop.id) {
      // Swimlanes: one row of columns per value of the sub-group property.
      const lanes = groupRows(this.ws, db, { group: { ...view.subGroup, hidden: [] } }, rows, { language: L(), propId: subProp.id, groupBy: view.subGroup.by }).filter((l) => l.rows.length);
      const heads = `<div class="db-lane-heads">${shown.map((g) => `<div class="db-col db-col-headonly${collapsed.has(g.key) ? ' collapsed' : ''}" data-col="${esc(g.key)}">${head(g)}</div>`).join('')}${addCol}</div>`;
      const laneHtml = lanes.map((lane) => {
        const lkey = `lane\u0001${lane.key}`;
        const ids = new Set(lane.rows.map((r) => r.id));
        return `<div class="db-lane" data-lane="${esc(lane.key)}"><div class="db-lane-head"><button class="db-caret" data-group-toggle="${esc(lkey)}" title="${esc(t('group.toggle'))}">${icon(collapsed.has(lkey) ? 'caretRight' : 'caretDown', 'icon tiny')}</button>${this.groupLabel(lane, subProp)}<span class="db-count">${lane.rows.length}</span></div>
          ${collapsed.has(lkey) ? '' : `<div class="db-lane-cols">${shown.map((g) => `<div class="db-col db-lane-col${collapsed.has(g.key) ? ' collapsed' : ''}" data-col="${esc(g.key)}" data-lane="${esc(lane.key)}"><div class="db-col-cards">${collapsed.has(g.key) ? '' : g.rows.filter((r) => ids.has(r.id)).slice(0, limit).map((row) => this.cardHtml(view, row)).join('')}</div>
            ${collapsed.has(g.key) || this.locked() ? '' : `<button class="db-new-row" data-act="new-row" data-group-key="${esc(g.key)}" data-sub-key="${esc(lane.key)}">${icon('plus', 'icon tiny')}<span>${esc(t('db.new'))}</span></button>`}</div>`).join('')}</div>`}</div>`;
      }).join('');
      return `<div class="db-scroll db-board db-board-lanes" data-scroll-key="board"><div class="db-lanes">${heads}${laneHtml}</div>${hiddenCol}</div>`;
    }
    const cols = shown.map((g) => {
      if (collapsed.has(g.key)) return `<div class="db-col collapsed" data-col="${esc(g.key)}"><div class="db-col-head" data-col-head="${esc(g.key)}"><button class="db-caret" data-group-toggle="${esc(g.key)}" title="${esc(t('group.expand'))}">${icon('caretRight', 'icon tiny')}</button>${this.groupLabel(g)}<span class="db-count">${g.rows.length}</span></div></div>`;
      return `<div class="db-col" data-col="${esc(g.key)}">
        ${head(g)}
        <div class="db-col-cards">${g.rows.slice(0, limit).map((row) => this.cardHtml(view, row)).join('')}${g.rows.length > limit ? this.moreHtml(view) : ''}</div>
        <button class="db-new-row" data-act="new-row" data-group-key="${esc(g.key)}">${icon('plus', 'icon tiny')}<span>${esc(t('db.new'))}</span></button></div>`;
    }).join('');
    return `<div class="db-scroll db-board" data-scroll-key="board">${cols}${hiddenCol}${addCol}</div>`;
  }

  listHtml(view, rows) {
    const limit = this.limit(view);
    const db = this.db;
    const subMode = subItemProps(db) ? view.subItems ?? 'nested' : null;
    const item = ({ row, depth = 0, hasChildren = false, open = false }) => `<div class="db-list-row" data-card="${esc(row.id)}">${subMode === 'nested' ? `<button class="db-sub-caret${hasChildren ? ' has' : ''}" data-sub-toggle="${esc(row.id)}" style="margin-left:${depth * 18}px" title="${esc(t(hasChildren ? 'sub.toggle' : 'sub.addFirst'))}">${icon(open ? 'caretDown' : 'caretRight', 'icon tiny')}</button>` : ''}${view.showIcon !== false ? pageIcon(this.app, row, true) : ''}<span class="db-list-title">${row.title ? esc(row.title) : `<span class="db-muted">${esc(untitled())}</span>`}</span><span class="grow"></span><span class="db-list-props">${this.cardPropsHtml(view, row)}</span></div>`;
    const items = (list) => {
      const entries = subMode ? nestRows(this.ws, db, list, subMode, this.expanded(view)) : list.map((row) => ({ row }));
      return entries.map((e) => item(e) + (e.open && !e.hasChildren ? `<button class="db-new-row db-sub-new-list" data-act="sub-add" data-parent="${esc(e.row.id)}" style="padding-left:${(e.depth + 1) * 18 + 22}px">${icon('subItemAdd', 'icon tiny')}<span>${esc(t('sub.new'))}</span></button>` : '')).join('');
    };
    let body;
    if (view.group?.prop && db.database.properties[view.group.prop]) {
      const collapsed = new Set(view.group.collapsed ?? []);
      const hidden = new Set(view.group.hidden ?? []);
      const groups = groupRows(this.ws, db, view, rows, { language: L(), groupBy: view.group.by });
      body = groups.filter((g) => !hidden.has(g.key)).filter((g) => g.rows.length || !view.group.hideEmpty).filter((g) => g.rows.length || g.key !== '__none')
        .map((g) => `<div class="db-group" data-group="${esc(g.key)}"><div class="db-group-head"><button class="db-caret" data-group-toggle="${esc(g.key)}">${icon(collapsed.has(g.key) ? 'caretRight' : 'caretDown', 'icon tiny')}</button>${this.groupLabel(g)}<span class="db-count">${g.rows.length}</span></div>${collapsed.has(g.key) ? '' : items(g.rows.slice(0, limit))}</div>`).join('') + this.hiddenGroupsHtml(groups, hidden);
    } else body = items(rows.slice(0, limit)) + (rows.length > limit ? this.moreHtml(view) : '');
    return `<div class="db-list">${body}${this.emptyHtml(rows)}<button class="db-new-row" data-act="new-row">${icon('plus', 'icon tiny')}<span>${esc(t('db.new'))}</span></button></div>`;
  }

  galleryHtml(view, rows) {
    const limit = this.limit(view);
    const size = view.card?.size ?? 'medium';
    const grid = (list) => `<div class="db-gallery size-${esc(size)}${view.card?.fit ? ' fit' : ''}">${list.slice(0, limit).map((row) => this.cardHtml(view, row)).join('')}<button class="db-card db-card-new" data-act="new-row">${icon('plus')}<span>${esc(t('db.new'))}</span></button></div>`;
    if (view.group?.prop && this.db.database.properties[view.group.prop]) {
      const collapsed = new Set(view.group.collapsed ?? []);
      const hidden = new Set(view.group.hidden ?? []);
      const groups = groupRows(this.ws, this.db, view, rows, { language: L(), groupBy: view.group.by });
      return groups.filter((g) => !hidden.has(g.key)).filter((g) => g.rows.length || !view.group.hideEmpty).filter((g) => g.rows.length || g.key !== '__none')
        .map((g) => `<div class="db-group" data-group="${esc(g.key)}"><div class="db-group-head"><button class="db-caret" data-group-toggle="${esc(g.key)}">${icon(collapsed.has(g.key) ? 'caretRight' : 'caretDown', 'icon tiny')}</button>${this.groupLabel(g)}<span class="db-count">${g.rows.length}</span></div>${collapsed.has(g.key) ? '' : grid(g.rows)}</div>`).join('') + this.hiddenGroupsHtml(groups, hidden);
    }
    return grid(rows) + (rows.length > limit ? this.moreHtml(view) : '');
  }

  // ── calendar

  calendarHtml(view, rows) {
    const db = this.db;
    const prop = db.database.properties[view.dateProp];
    if (!prop) return `<div class="db-empty">${icon('propDate')}<span>${esc(t('view.needDate'))}</span><button class="button small" data-act="settings">${icon('gear')}<span>${esc(t('view.settings'))}</span></button></div>`;
    const mode = view.calendarMode === 'week' ? 'week' : 'month';
    const weekends = view.showWeekends !== false;
    const weekStart = this.app.settings?.weekStart ?? 0;
    const names = weekdayNames(L());
    let days;
    let title;
    if (mode === 'week') {
      const start = weekStartOf(calendarWeek.get(view.id) ?? today(), weekStart);
      days = Array.from({ length: 7 }, (_, i) => { const d = addDays(start, i); return { date: isoDate(d), day: d.getDate(), inMonth: true, weekday: d.getDay() }; });
      title = `${formatDate(days[0].date, { language: L(), style: 'full' })} – ${formatDate(days[6].date, { language: L(), style: 'monthDay' })}`;
    } else {
      const month = calendarMonth.get(view.id) ?? today().slice(0, 7);
      const [y, m] = month.split('-').map(Number);
      days = monthGrid(y, m - 1, weekStart);
      title = monthTitle(y, m - 1, L());
    }
    const isWeekend = (wd) => wd === 0 || wd === 6;
    if (!weekends) days = days.filter((d) => !isWeekend(d.weekday));
    const byDay = new Map();
    let undated = 0;
    for (const row of rows) {
      const span = rowSpan(this.ws, row, db, view);
      if (!span) { undated++; continue; }
      const length = Math.min(62, (daysBetween(span.start, span.end) ?? 0));
      for (let i = 0; i <= length; i++) {
        const day = isoDate(addDays(span.start, i));
        if (!byDay.has(day)) byDay.set(day, []);
        byDay.get(day).push({ row, first: i === 0, last: i === length });
      }
    }
    const t0 = today();
    const editable = prop.type === 'date';
    const max = mode === 'week' ? 14 : 4;
    const cells = days.map((d) => {
      const items = byDay.get(d.date) ?? [];
      return `<div class="db-cal-cell${d.inMonth ? '' : ' out'}${d.date === t0 ? ' today' : ''}${isWeekend(d.weekday) ? ' weekend' : ''}" data-day="${d.date}">
        <div class="db-cal-num">${d.day === 1 || mode === 'week' ? esc(monthName(Number(d.date.slice(5, 7)) - 1, L())) + ' ' : ''}<span>${d.day}</span>${editable && !this.locked() ? `<button class="db-cal-add" data-act="new-row" data-date="${d.date}" title="${esc(t('db.newOnDay'))}">${icon('plus', 'icon tiny')}</button>` : ''}</div>
        ${items.slice(0, max).map(({ row, first, last }) => `<div class="db-cal-item${first ? ' first' : ''}${last ? ' last' : ''}" data-card="${esc(row.id)}" ${editable ? 'data-drag-date' : ''} title="${esc(row.title || untitled())}">${pageIcon(this.app, row, false)}<span>${esc(row.title || untitled())}</span></div>`).join('')}
        ${items.length > max ? `<button class="db-cal-more" data-act="day-more" data-date="${d.date}">${esc(t('db.moreCount', { count: items.length - max }))}</button>` : ''}
      </div>`;
    }).join('');
    const order = Array.from({ length: 7 }, (_, i) => (i + weekStart) % 7).filter((wd) => weekends || !isWeekend(wd));
    const head = order.map((wd) => `<div class="db-cal-wd">${esc(names[wd])}</div>`).join('');
    const seg = (m, glyph, key) => `<button class="db-seg${mode === m ? ' active' : ''}" data-act="cal-mode" data-mode="${m}" title="${esc(t(key))}">${icon(glyph, 'icon tiny')}<span>${esc(t(key))}</span></button>`;
    return `<div class="db-cal${mode === 'week' ? ' week' : ''}">
      <div class="db-cal-bar"><b class="db-cal-title">${esc(title)}</b><span class="grow"></span>${undated ? `<span class="db-muted small">${esc(t('db.undated', { count: undated }))}</span>` : ''}
        <span class="db-segs">${seg('month', 'monthView', 'cal.month')}${seg('week', 'weekView', 'cal.week')}</span>
        <button class="icon-button${weekends ? ' active' : ''}" data-act="cal-weekends" title="${esc(t(weekends ? 'cal.hideWeekends' : 'cal.showWeekends'))}">${icon('weekendDays')}</button>
        <button class="icon-button" data-act="cal-prev" title="${esc(t(mode === 'week' ? 'cal.prevWeek' : 'db.prevMonth'))}">${icon('chevronLeft')}</button><button class="button small" data-act="cal-today" title="${esc(t('db.today'))}">${icon('today')}<span>${esc(t('db.today'))}</span></button><button class="icon-button" data-act="cal-next" title="${esc(t(mode === 'week' ? 'cal.nextWeek' : 'db.nextMonth'))}">${icon('chevronRight')}</button></div>
      <div class="db-cal-grid${weekends ? '' : ' no-weekends'}">${head}${cells}</div></div>`;
  }

  // ── timeline

  timelineHtml(view, rows) {
    const db = this.db;
    const prop = db.database.properties[view.dateProp];
    if (!prop) return `<div class="db-empty">${icon('propDate')}<span>${esc(t('view.needDate'))}</span><button class="button small" data-act="settings">${icon('gear')}<span>${esc(t('view.settings'))}</span></button></div>`;
    const scale = DAY_W[view.scale] ? view.scale : 'week';
    const dayW = DAY_W[scale];
    const wide = scale === 'quarter' || scale === 'year';
    const spans = rows.slice(0, this.limit(view)).map((row) => ({ row, span: rowSpan(this.ws, row, db, view) }));
    const t0 = today();
    let min = isoDate(addDays(t0, wide ? -90 : -21));
    let max = isoDate(addDays(t0, wide ? (scale === 'year' ? 730 : 365) : 60));
    for (const { span } of spans) if (span) { if (span.start < min) min = isoDate(addDays(span.start, wide ? -60 : -14)); if (span.end > max) max = isoDate(addDays(span.end, wide ? 90 : 21)); }
    const total = daysBetween(min, max) + 1;
    const width = Math.ceil(total * dayW);
    this.timeline = { min, dayW, todayX: daysBetween(min, t0) * dayW };
    let months = '';
    let daysHtml = '';
    for (let i = 0; i < total; i++) {
      const d = addDays(min, i);
      const iso = isoDate(d);
      if (wide) {
        if ((d.getMonth() === 0 && d.getDate() === 1) || i === 0) months += `<span class="db-tl-month" style="left:${i * dayW}px">${d.getFullYear()}</span>`;
        if (d.getDate() === 1 && (scale === 'quarter' || d.getMonth() % 3 === 0)) daysHtml += `<span class="db-tl-day" style="left:${i * dayW}px;width:${dayW * (scale === 'quarter' ? 30 : 91)}px">${esc(scale === 'quarter' ? monthName(d.getMonth(), L()) : `Q${Math.floor(d.getMonth() / 3) + 1}`)}</span>`;
        continue;
      }
      if (d.getDate() === 1 || i === 0) months += `<span class="db-tl-month" style="left:${i * dayW}px">${esc(monthTitle(d.getFullYear(), d.getMonth(), L()))}</span>`;
      const show = scale === 'day' || (scale === 'week' && d.getDay() === 1);
      if (show) daysHtml += `<span class="db-tl-day${iso === t0 ? ' today' : ''}" style="left:${i * dayW}px;width:${scale === 'day' ? dayW : dayW * 7}px">${d.getDate()}</span>`;
      if (d.getDay() === 0 || d.getDay() === 6) if (scale !== 'month') daysHtml += `<i class="db-tl-weekend" style="left:${i * dayW}px;width:${dayW}px"></i>`;
    }
    const editable = prop.type === 'date' && !this.locked();
    const deps = dependencyProps(db) && view.showDependencies !== false;
    const pos = new Map();
    const lanes = spans.map(({ row, span }, index) => {
      if (!span) return `<div class="db-tl-lane" data-lane="${esc(row.id)}">${editable ? `<span class="db-tl-hint">${esc(t('db.timelineSetDate'))}</span>` : ''}</div>`;
      const left = daysBetween(min, span.start) * dayW;
      const w = Math.max(dayW, (daysBetween(span.start, span.end) + 1) * dayW, wide ? 6 : 0);
      pos.set(row.id, { left, right: left + w, y: index * LANE_H + LANE_H / 2, span });
      return `<div class="db-tl-lane" data-lane="${esc(row.id)}"><div class="db-tl-bar" data-bar="${esc(row.id)}" style="left:${left}px;width:${w}px" title="${esc(`${row.title || untitled()} · ${formatDate(span.start, { language: L(), style: 'monthDay' })} → ${formatDate(span.end, { language: L(), style: 'monthDay' })}`)}">${editable ? '<i class="db-tl-edge start" data-bar-edge="start"></i>' : ''}${pageIcon(this.app, row, false)}<span>${esc(row.title || untitled())}</span>${editable ? '<i class="db-tl-edge end" data-bar-edge="end"></i>' : ''}</div>${deps && editable ? `<i class="db-tl-link" data-bar-link="${esc(row.id)}" style="left:${left + w + 3}px" title="${esc(t('dep.dragTip'))}"></i>` : ''}</div>`;
    }).join('');
    let arrows = '';
    if (deps) {
      const height = spans.length * LANE_H;
      const paths = dependencyEdges(this.ws, db, spans.map((s) => s.row)).map(({ from, to }) => {
        const a = pos.get(from);
        const b = pos.get(to);
        if (!a || !b) return '';
        const late = b.span.start <= a.span.end;
        const x1 = a.right;
        const x2 = b.left;
        const mid = x2 - 10 > x1 + 10 ? (x1 + x2) / 2 : null;
        const d = mid != null ? `M${x1},${a.y} H${mid} V${b.y} H${x2 - 2}` : `M${x1},${a.y} h10 V${(a.y + b.y) / 2} H${x2 - 12} V${b.y} H${x2 - 2}`;
        return `<path class="db-dep${late ? ' late' : ''}" data-dep="${esc(from)}|${esc(to)}" d="${d}" marker-end="url(#db-dep-arrow${late ? '-late' : ''})"><title>${esc(`${this.ws.title(from, untitled())} → ${this.ws.title(to, untitled())}`)} · ${esc(t('dep.clickRemove'))}</title></path>`;
      }).join('');
      arrows = `<svg class="db-tl-deps" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><marker id="db-dep-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" class="db-dep-head"/></marker><marker id="db-dep-arrow-late" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" class="db-dep-head late"/></marker></defs>${paths}</svg>`;
    }
    const showTable = view.showTable !== false;
    const list = spans.map(({ row }) => `<div class="db-tl-name" data-card="${esc(row.id)}">${pageIcon(this.app, row, true)}<span>${esc(row.title || untitled())}</span></div>`).join('');
    const scaleButtons = Object.keys(DAY_W).map((sc) => `<button class="db-seg${scale === sc ? ' active' : ''}" data-act="tl-scale" data-scale="${sc}">${esc(t(`view.scale.${sc}`))}</button>`).join('');
    return `<div class="db-tl">
      <div class="db-tl-bar-top"><button class="icon-button${showTable ? ' active' : ''}" data-act="tl-table" title="${esc(t(showTable ? 'tl.hideTable' : 'tl.showTable'))}">${icon('tableSide')}</button><span class="db-segs">${scaleButtons}</span><span class="grow"></span>${deps ? `<span class="db-muted small">${icon('dependency', 'icon tiny')}${esc(t('dep.on'))}</span>` : ''}<button class="button small" data-act="tl-today">${icon('today')}<span>${esc(t('db.today'))}</span></button></div>
      <div class="db-tl-wrap${showTable ? '' : ' no-table'}">${showTable ? `<div class="db-tl-list"><div class="db-tl-head-spacer">${esc(t('prop.titleName'))}</div>${list}<button class="db-new-row" data-act="new-row">${icon('plus', 'icon tiny')}<span>${esc(t('db.new'))}</span></button></div>` : ''}
      <div class="db-scroll db-tl-scroll" data-scroll-key="tl"><div class="db-tl-canvas" style="width:${width}px"><div class="db-tl-head"><div class="db-tl-months">${months}</div><div class="db-tl-days">${daysHtml}</div></div>
        <div class="db-tl-lanes">${lanes}${arrows}</div><i class="db-tl-today" style="left:${this.timeline.todayX + dayW / 2}px"></i></div></div></div>
      ${showTable ? '' : `<button class="db-new-row" data-act="new-row">${icon('plus', 'icon tiny')}<span>${esc(t('db.new'))}</span></button>`}</div>`;
  }

  // ── chart

  chartHtml(view, rows) {
    const data = chartData(this.ws, this.db, view, rows, L());
    this.chartRows = new Map(data.map((d) => [d.key, d.rows.map((r) => r.id)]));
    this.chartSeriesRows = new Map(data.flatMap((d) => (d.series ?? []).map((s) => [`${d.key}\u0001${s.key}`, s.rows.map((r) => r.id)])));
    const chart = view.chart ?? {};
    const yProp = this.db.database.properties[chart.yProp];
    const seriesProp = this.db.database.properties[chart.series];
    const caption = (chart.y === 'count' || !yProp ? t('chart.countOf', { name: this.db.database.properties[chart.x]?.name ?? '' }) : t(`chart.y.${chart.y}`, { name: yProp.name })) + (seriesProp ? ` · ${t('chart.byName', { name: seriesProp.name })}` : '');
    const glyph = { bar: 'chartBar', hbar: 'dbTimeline', line: 'chartLine', area: 'chartArea', pie: 'chartPie', donut: 'chartDonut' };
    const kinds = CHART_KINDS.map((k) => `<button class="db-seg${(chart.kind ?? 'bar') === k ? ' active' : ''}" data-act="chart-kind" data-kind="${k}" title="${esc(t(`chart.kind.${k}`))}">${icon(glyph[k], 'icon tiny')}</button>`).join('');
    const stackable = seriesProp && ['bar', 'hbar'].includes(chart.kind ?? 'bar');
    return `<div class="db-chart"><div class="db-chart-top"><b>${esc(caption)}</b><span class="grow"></span><span class="db-segs">${kinds}</span>
      ${stackable ? `<button class="icon-button" data-act="chart-stack" title="${esc(t(chart.stacked === false ? 'chart.stack' : 'chart.group'))}">${icon(chart.stacked === false ? 'chartGrouped' : 'chartStacked')}</button>` : ''}
      <button class="icon-button${chart.labels !== false ? ' active' : ''}" data-act="chart-labels" title="${esc(t('chart.labels'))}">${icon('chartLabels')}</button>
      <button class="icon-button" data-act="chart-png" title="${esc(t('chart.exportPng'))}">${icon('chartPng')}</button>
      <button class="icon-button" data-act="settings" title="${esc(t('chart.settings'))}">${icon('gear')}</button></div>
      ${chartSvg(data, { kind: chart.kind ?? 'bar', legend: chart.legend !== false, width: this.full ? 860 : 720, height: this.full ? 360 : 300, emptyText: t('chart.empty'), stacked: chart.stacked !== false, labels: chart.labels !== false, colorBy: chart.colorBy ?? 'option' })}</div>`;
  }

  // ───────────────────────── selection & editing

  markSelection() {
    for (const el of this.host.querySelectorAll('.db-td.selected')) el.classList.remove('selected');
    if (!this.sel) return;
    this.host.querySelector(`.db-td[data-row="${CSS.escape(this.sel.rowId)}"][data-prop="${CSS.escape(this.sel.propId)}"]`)?.classList.add('selected');
  }

  select(rowId, propId, focus = true) {
    this.sel = rowId ? { rowId, propId } : null;
    this.markSelection();
    if (focus && rowId) this.host.querySelector('.db-view')?.focus({ preventScroll: true });
  }

  cellEl(rowId, propId) {
    return this.host.querySelector(`.db-td[data-row="${CSS.escape(rowId)}"][data-prop="${CSS.escape(propId)}"]`);
  }

  startEdit(rowId, propId, anchor, initial = null) {
    const prop = this.db.database.properties[propId];
    if (!prop || (COMPUTED_TYPES.has(prop.type) && prop.type !== 'formula' && prop.type !== 'rollup')) return;
    if (prop.type === 'formula' || prop.type === 'rollup') { this.editProperty(propId, anchor); return; }
    this.editing = editCell(this.app, rowId, propId, anchor, { initial, onClose: () => { this.editing = null; if (this.sel) this.host.querySelector('.db-view')?.focus({ preventScroll: true }); } });
  }

  openRow(rowId, mode = null) {
    const view = this.view();
    const how = mode ?? view?.openIn ?? this.app.settings?.peekMode ?? 'side';
    if (how === 'full') this.app.openPage(rowId);
    else this.app.peek(rowId, { mode: how });
  }

  /** A new row (with the filter's values, the group's value and the default template). */
  newRow({ groupKey = null, subKey = null, parent = null, date = null, template = undefined, open = null } = {}) {
    const ws = this.ws;
    const db = this.db;
    const view = this.view();
    if (!db?.database) return null;
    // The view's own default template wins over the database's.
    const viewDefault = view?.defaultTemplate && ws.page(view.defaultTemplate) ? view.defaultTemplate : null;
    const tplId = template === undefined ? viewDefault ?? db.database.defaultTemplate : template;
    const tpl = tplId ? ws.page(tplId) : null;
    const defaults = defaultsFromFilter(db, view);
    const row = ws.change('db.op.newRow', () => {
      const page = ws.createPage({
        parent: { type: 'database', id: db.id }, title: tpl?.title ?? '', icon: tpl?.icon ?? null, cover: clone(tpl?.cover ?? null),
        blocks: tpl ? cloneBlocks(tpl.blocks) : [], props: { ...(tpl ? clone(tpl.props) : {}), ...defaults },
      });
      ws.touch(page.id);
      const groupProp = db.database.properties[view?.group?.prop];
      if (groupKey != null && groupProp && !COMPUTED_TYPES.has(groupProp.type)) {
        const value = valueForGroup(groupProp, groupKey, page.props[groupProp.id]);
        if (groupProp.type === 'relation') setRelation(ws, page, groupProp, value ?? []); else setValue(ws, page, groupProp, value);
      }
      const subProp = db.database.properties[view?.subGroup?.prop];
      if (subKey != null && subProp && !COMPUTED_TYPES.has(subProp.type)) {
        const value = valueForGroup(subProp, subKey, page.props[subProp.id]);
        if (subProp.type === 'relation') setRelation(ws, page, subProp, value ?? []); else setValue(ws, page, subProp, value);
      }
      const dateProp = db.database.properties[view?.dateProp];
      if (date && dateProp?.type === 'date') page.props[dateProp.id] = { start: date };
      const sp = parent ? subItemProps(db) : null;
      if (sp) setRelation(ws, page, sp.parent, [parent]);
      return page;
    });
    if (parent && view) this.expanded(view).add(parent);
    if (open === 'peek' || (open == null && !['table', 'list', 'board'].includes(view?.type))) this.openRow(row.id);
    else this.pendingEdit = { rowId: row.id, propId: 'title' };
    // The app redraws on the change; when it already did, start the edit now.
    if (this.pendingEdit && this.host.querySelector(`[data-row="${CSS.escape(row.id)}"], [data-card="${CSS.escape(row.id)}"]`)) this.render();
    return row;
  }

  async deleteRows(ids) {
    const names = ids.map((id) => this.ws.title(id, untitled()));
    if (!(await this.app.confirmDelete(names, 'row'))) return;
    this.ws.change('db.op.deleteRow', () => { for (const id of ids) this.ws.deletePage(id); });
    this.sel = null;
  }

  // ───────────────────────── events

  onClick(event) {
    if (this.justDragged) { this.justDragged = false; event.preventDefault(); return; }
    const el = event.target;
    const ext = el.closest('[data-ext]');
    if (ext) { event.stopPropagation(); this.app.openExternal(ext.dataset.ext); return; }
    const button = el.closest('[data-run-button]');
    if (button) { event.stopPropagation(); runButton(this.app, button.dataset.runButton, button.dataset.buttonProp); return; }
    const caret = el.closest('[data-sub-toggle]');
    if (caret) { event.stopPropagation(); this.toggleSubItems(caret.dataset.subToggle); return; }
    const dep = el.closest('[data-dep]');
    if (dep && !this.locked()) { const [from, to] = dep.dataset.dep.split('|'); removeDependency(this.ws, this.db.id, from, to); return; }
    const act = el.closest('[data-act]');
    if (act && this.host.contains(act)) { this.action(act.dataset.act, act, event); return; }
    const tab = el.closest('[data-view-tab]');
    if (tab) { this.switchView(tab.dataset.viewTab); return; }
    const open = el.closest('[data-open-row]');
    if (open) { event.stopPropagation(); this.openRow(open.dataset.openRow); return; }
    const openPage = el.closest('[data-open-page]');
    if (openPage) { this.app.peek(openPage.dataset.openPage); return; }
    const handle = el.closest('[data-row-handle]');
    if (handle) { this.rowMenu(handle.dataset.rowHandle, handle); return; }
    const toggle = el.closest('[data-group-toggle]');
    if (toggle) { this.toggleGroup(toggle.dataset.groupToggle); return; }
    const th = el.closest('.db-th');
    if (th && !el.closest('.db-resize')) { this.editProperty(th.dataset.prop, th); return; }
    const calc = el.closest('[data-calc]');
    if (calc) { this.calcMenu(calc.dataset.calc, calc); return; }
    const td = el.closest('.db-td');
    if (td) {
      const { row: rowId, prop: propId } = td.dataset;
      const prop = this.db.database.properties[propId];
      if (prop?.type === 'checkbox' && el.closest('[data-toggle-check]')) { this.select(rowId, propId); writeValue(this.app, rowId, propId, !getValue(this.ws, this.ws.page(rowId), prop)); return; }
      const already = this.sel?.rowId === rowId && this.sel?.propId === propId;
      this.select(rowId, propId);
      if (already || ['checkbox'].includes(prop?.type) || event.detail >= 2) this.startEdit(rowId, propId, td);
      return;
    }
    const chart = el.closest('[data-chart-key]');
    if (chart) { this.chartClick(chart.dataset.chartKey, chart); return; }
    const card = el.closest('[data-card]');
    if (card) { this.openRow(card.dataset.card); return; }
    if (!el.closest('.popover')) this.select(null);
  }

  onDblClick(event) {
    const tab = event.target.closest('[data-view-tab]');
    if (tab && !this.locked()) this.renameView(tab.dataset.viewTab);
  }

  onContextMenu(event) {
    const target = event.target;
    // Text fields (the title, cell editors, search): the shared text menu (src/ui/contextmenu.js).
    if (target.closest('input, textarea, [contenteditable="true"]')) return;
    event.preventDefault();
    const at = { x: event.clientX, y: event.clientY };
    const tab = target.closest('[data-view-tab]');
    if (tab) { this.tabMenu(tab.dataset.viewTab, at); return; }
    const th = target.closest('.db-th[data-prop]');
    if (th) { this.editProperty(th.dataset.prop, th); return; }
    const calc = target.closest('[data-calc]');
    if (calc) { this.calcMenu(calc.dataset.calc, calc); return; }
    const colHead = target.closest('[data-col-head]');
    if (colHead && colHead.dataset.colHead) { this.columnMenu(colHead.dataset.colHead, at); return; }
    const row = target.closest('[data-row], [data-card], [data-bar]');
    if (row) { this.rowMenu(row.dataset.row ?? row.dataset.card ?? row.dataset.bar, at); return; }
    const day = target.closest('[data-day]');
    const locked = this.locked();
    const db = this.db;
    if (!db) return;
    this.app.menu(at, [
      ...(day ? [{ label: t('db.newOnDay'), icon: 'calendarDay', disabled: locked, run: () => this.newRow({ date: day.dataset.day }) }] : [{ label: t('db.new'), icon: 'plus', disabled: locked, run: () => this.newRow() }]),
      { label: t('db.templates'), icon: 'pageTemplate', disabled: locked, run: () => this.newMenu(at) },
      { separator: true },
      { label: t('view.add'), icon: 'viewAdd', disabled: locked, run: () => this.addViewMenu(at) },
      { label: t('prop.add'), icon: 'addProperty', disabled: locked, run: () => this.addPropertyMenu(at) },
      { separator: true },
      { label: t('db.menu'), icon: 'menu', run: () => this.dbMenu(at) },
    ], { title: db.title || untitled(), icon: 'dbTable' });
  }

  toggleSubItems(rowId) {
    const set = this.expanded(this.view());
    if (set.has(rowId)) set.delete(rowId); else set.add(rowId);
    this.renderBody();
  }

  onChange(event) {
    formEvent(this, event.target, 'change');
  }

  onInput(event) {
    if (formEvent(this, event.target, 'input')) return;
    if (event.target.classList.contains('db-search-input')) {
      this.search = event.target.value;
      this.renderBody();
    }
  }

  async action(act, el, event) {
    const view = this.view();
    switch (act) {
      case 'pick-source': {
        const db = this.ws.page(el.dataset.id);
        const v = createView('table', db, { language: L() });
        this.ws.editBlocks(this.blockRef.pageId, 'db.op.linkedView', (page) => { const b = findBlock(page.blocks, this.blockRef.blockId)?.block; if (b) Object.assign(b.props, { pageId: db.id, views: [v], viewId: v.id }); });
        return;
      }
      case 'db-icon': {
        if (this.blockRef || this.locked()) return;
        const value = await this.app.pickEmoji(el);
        if (value != null) this.ws.updatePage(this.db.id, { icon: value || null });
        return;
      }
      case 'open-source': this.app.openPage(this.db.id); return;
      case 'add-view': this.addViewMenu(el); return;
      case 'filter': this.filterPopover(el); return;
      case 'filter-add': this.addFilterRule(el); return;
      case 'sort': this.sortPopover(el); return;
      case 'group': this.groupPopover(el); return;
      case 'search': this.searchOpen = true; this.render(); this.host.querySelector('.db-search-input')?.focus(); return;
      case 'search-clear': this.search = ''; this.searchOpen = false; this.render(); return;
      case 'settings': this.settingsPopover(this.host.querySelector('[data-act="settings"]') ?? el); return;
      case 'db-menu': this.dbMenu(el); return;
      case 'new-row': this.newRow({ groupKey: el.dataset.groupKey ?? null, subKey: el.dataset.subKey ?? null, date: el.dataset.date ?? null }); return;
      case 'sub-add': this.newRow({ parent: el.dataset.parent, open: 'edit' }); return;
      case 'source-switch': this.sourceMenu(el); return;
      case 'new-menu': this.newMenu(el); return;
      case 'add-prop': this.addPropertyMenu(el); return;
      case 'load-more': { const v = view; loadLimits.set(v.id, this.limit(v) + (this.full ? 100 : 50)); this.renderBody(); return; }
      case 'col-menu': this.columnMenu(el.dataset.key, el); return;
      case 'show-group': this.mutateView('db.op.editView', (v) => { v.group.hidden = (v.group.hidden ?? []).filter((k) => k !== el.dataset.key); }); return;
      case 'add-group': this.addGroupOption(el); return;
      case 'cal-prev': case 'cal-next': {
        if (view.calendarMode === 'week') {
          calendarWeek.set(view.id, isoDate(addDays(calendarWeek.get(view.id) ?? today(), act === 'cal-prev' ? -7 : 7)));
        } else {
          const month = calendarMonth.get(view.id) ?? today().slice(0, 7);
          calendarMonth.set(view.id, isoDate(addMonths(`${month}-01`, act === 'cal-prev' ? -1 : 1)).slice(0, 7));
        }
        this.renderBody();
        return;
      }
      case 'cal-today': calendarMonth.set(view.id, today().slice(0, 7)); calendarWeek.set(view.id, today()); this.renderBody(); return;
      case 'cal-mode': this.mutateView('db.op.editView', (v) => { v.calendarMode = el.dataset.mode; }); return;
      case 'cal-weekends': this.mutateView('db.op.editView', (v) => { v.showWeekends = v.showWeekends === false; }); return;
      case 'tl-table': this.mutateView('db.op.editView', (v) => { v.showTable = v.showTable === false; }); return;
      case 'chart-stack': this.mutateView('db.op.editView', (v) => { v.chart = { ...(v.chart ?? {}), stacked: v.chart?.stacked === false }; }); return;
      case 'chart-labels': this.mutateView('db.op.editView', (v) => { v.chart = { ...(v.chart ?? {}), labels: v.chart?.labels === false }; }); return;
      case 'chart-png': this.exportChartPng(); return;
      case 'day-more': this.dayList(el.dataset.date, el); return;
      case 'tl-scale': this.mutateView('db.op.editView', (v) => { v.scale = el.dataset.scale; }); return;
      case 'tl-today': { const s = this.host.querySelector('.db-tl-scroll'); if (s && this.timeline) s.scrollLeft = Math.max(0, this.timeline.todayX - s.clientWidth / 3); return; }
      case 'chart-kind': this.mutateView('db.op.editView', (v) => { v.chart = { ...(v.chart ?? {}), kind: el.dataset.kind }; }); return;
      default: if (!(await formAction(this, act, el))) void event;
    }
  }

  async exportChartPng() {
    const svg = this.host.querySelector('.db-chart-svg');
    if (!svg) return;
    try {
      const background = getComputedStyle(this.host).getPropertyValue('--bg').trim() || '#ffffff';
      const url = await chartPng(svg, { scale: 2, background });
      this.lastChartPng = url;
      await this.app.saveDataUrl(`${(this.db.title || untitled()).replace(/[\\/:*?"<>|]+/g, '_')} - ${(this.view().name || 'chart').replace(/[\\/:*?"<>|]+/g, '_')}.png`, url);
    } catch (error) { this.app.showError('chart.exportError', error); }
  }

  /** Linked view › Source: show another database in this block (its views start fresh). */
  sourceMenu(anchor) {
    if (!this.blockRef) return;
    const current = this.db?.id;
    this.app.menu(anchor, this.ws.databases().map((d) => ({
      label: d.title || untitled(), icon: 'dbFull', checked: d.id === current, run: () => {
        if (d.id === current) return;
        const v = createView('table', d, { language: L() });
        this.ws.editBlocks(this.blockRef.pageId, 'db.op.linkedView', (page) => { const b = findBlock(page.blocks, this.blockRef.blockId)?.block; if (b) Object.assign(b.props, { pageId: d.id, views: [v], viewId: v.id }); });
        lastView.delete(this.memoryKey());
      },
    })), { title: t('db.sourceSwitch'), icon: 'viewSource' });
  }

  copyViewLink(viewId) {
    const id = this.blockRef ? this.blockRef.pageId : this.db.id;
    const link = this.blockRef ? `myconcept://page/${id}#${this.blockRef.blockId}&view=${viewId}` : viewLink(id, viewId);
    this.app.copyText(link).then(() => this.app.notify('success', t('view.linkCopied')));
    return link;
  }

  switchView(id) {
    lastView.set(this.memoryKey(), id);
    this.sel = null;
    this.render();
  }

  // ── keyboard

  onKeyDown(event) {
    const target = event.target;
    if (target.matches?.('[data-db-title]')) {
      if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); target.blur(); }
      event.stopPropagation();
      return;
    }
    if (target.matches?.('.db-search-input')) {
      if (event.key === 'Escape') { event.preventDefault(); this.search = ''; this.searchOpen = false; this.render(); }
      event.stopPropagation();
      return;
    }
    if (!this.sel || this.editing) return;
    const { rowId, propId } = this.sel;
    const rows = this.grid?.rows ?? [];
    const props = this.grid?.props ?? [];
    let r = rows.indexOf(rowId);
    let c = props.indexOf(propId);
    if (r < 0 || c < 0) return;
    const move = (dr, dc) => {
      r = Math.max(0, Math.min(rows.length - 1, r + dr));
      c = Math.max(0, Math.min(props.length - 1, c + dc));
      if (this.virtual && !this.cellEl(rows[r], props[c])) this.scrollToRow(r);
      else if (this.virtual) { const el = this.cellEl(rows[r], props[c]); const sc = this.host.querySelector('.db-table-scroll'); const rb = el.getBoundingClientRect(); const sb = sc.getBoundingClientRect(); if (rb.bottom > sb.bottom - 4 || rb.top < sb.top + 36) this.scrollToRow(r); }
      this.select(rows[r], props[c]);
      this.cellEl(rows[r], props[c])?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    const handled = () => { event.preventDefault(); event.stopPropagation(); };
    const prop = this.db.database.properties[propId];
    const mod = event.ctrlKey || event.metaKey;
    if (event.key === 'ArrowDown') { handled(); move(1, 0); }
    else if (event.key === 'ArrowUp') { handled(); move(-1, 0); }
    else if (event.key === 'ArrowLeft') { handled(); move(0, -1); }
    else if (event.key === 'ArrowRight') { handled(); move(0, 1); }
    else if (event.key === 'Tab') { handled(); move(0, event.shiftKey ? -1 : 1); }
    else if (event.key === 'Enter') { handled(); if (mod) this.openRow(rowId); else this.startEdit(rowId, propId, this.cellEl(rowId, propId)); }
    else if (event.key === 'Escape') { handled(); this.select(null); }
    else if ((event.key === 'Home' || event.key === 'End') && mod) { handled(); move(event.key === 'Home' ? -rows.length : rows.length, 0); }
    else if ((event.key === 'Delete' || event.key === 'Backspace') && prop && !COMPUTED_TYPES.has(prop.type)) { handled(); writeValue(this.app, rowId, propId, prop.type === 'title' ? '' : prop.type === 'checkbox' ? false : null); }
    else if (mod && event.key.toLowerCase() === 'c') { handled(); this.app.copyText(copyTextOf(this.app, this.ws.page(rowId), prop)); this.app.notify('success', t('db.copied')); }
    else if (event.key === ' ' && prop?.type === 'checkbox') { handled(); writeValue(this.app, rowId, propId, !getValue(this.ws, this.ws.page(rowId), prop)); }
    else if (event.key.length === 1 && !mod && !event.altKey && prop && !COMPUTED_TYPES.has(prop.type) && !['checkbox', 'date', 'person', 'files', 'relation'].includes(prop.type)) {
      handled();
      this.startEdit(rowId, propId, this.cellEl(rowId, propId), event.key);
    }
  }

  onPaste(event) {
    if (!this.sel || this.editing || this.isTyping()) return;
    const text = event.clipboardData?.getData('text/plain');
    if (text == null) return;
    event.preventDefault();
    event.stopPropagation();
    const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((line) => line.split('\t'));
    const rows = this.grid.rows;
    const props = this.grid.props;
    const r0 = rows.indexOf(this.sel.rowId);
    const c0 = props.indexOf(this.sel.propId);
    const db = this.db;
    this.ws.change('db.op.paste', () => {
      lines.forEach((cells, i) => {
        let rowId = rows[r0 + i];
        if (!rowId) rowId = this.ws.createPage({ parent: { type: 'database', id: db.id } }).id;
        const row = this.ws.touch(rowId);
        cells.forEach((cell, j) => {
          const prop = db.database.properties[props[c0 + j]];
          if (!prop || COMPUTED_TYPES.has(prop.type) || prop.type === 'relation') return;
          this.ws.touch(db.id);
          const { value } = parseValue(this.ws, prop, cell, { language: L() });
          setValue(this.ws, row, prop, value);
        });
      });
    });
  }

  // ── drags

  onPointerDown(event) {
    if (event.button !== 0) return;
    const el = event.target;
    const resize = el.closest('[data-resize]');
    if (resize) { event.preventDefault(); this.dragColumn(event, resize.dataset.resize); return; }
    if (el.closest('button, input, select, textarea, [contenteditable="true"], .db-ext')) {
      const handle = el.closest('[data-row-handle]');
      if (handle && !this.view().sorts?.length) this.dragRow(event, handle.dataset.rowHandle);
      const tab = el.closest('[data-view-tab]');
      if (tab && !this.locked()) this.dragTab(event, tab);
      return;
    }
    const link = el.closest('[data-bar-link]');
    if (link) { event.preventDefault(); this.dragLink(event, link.dataset.barLink); return; }
    const bar = el.closest('[data-bar]');
    if (bar && !this.locked() && this.db.database.properties[this.view().dateProp]?.type === 'date') { event.preventDefault(); this.dragBar(event, bar, el.closest('[data-bar-edge]')?.dataset.barEdge ?? 'move'); return; }
    const lane = el.closest('[data-lane]');
    if (lane && !lane.querySelector('[data-bar]') && this.db.database.properties[this.view().dateProp]?.type === 'date') { this.setDateFromLane(event, lane); return; }
    const colHead = el.closest('[data-col-head]');
    if (colHead && this.view().type === 'board') { this.dragGroup(event, colHead.dataset.colHead); return; }
    const card = el.closest('[data-card]');
    if (card && ['board', 'calendar', 'gallery', 'list'].includes(this.view().type)) this.dragCard(event, card);
  }

  /** A floating copy of an element that follows the pointer during a drag. */
  ghost(el, event) {
    const rect = el.getBoundingClientRect();
    const ghost = el.cloneNode(true);
    ghost.classList.add('db-ghost');
    Object.assign(ghost.style, { width: `${rect.width}px`, left: `${rect.left}px`, top: `${rect.top}px` });
    document.body.append(ghost);
    const dx = event.clientX - rect.left;
    const dy = event.clientY - rect.top;
    return { el: ghost, move: (e) => { ghost.style.left = `${e.clientX - dx}px`; ghost.style.top = `${e.clientY - dy}px`; }, remove: () => ghost.remove() };
  }

  dragColumn(event, propId) {
    const th = this.host.querySelector(`.db-th[data-prop="${CSS.escape(propId)}"]`);
    const start = th.offsetWidth;
    let width = start;
    const cells = [...this.host.querySelectorAll(`[data-prop="${CSS.escape(propId)}"], [data-calc="${CSS.escape(propId)}"]`)];
    const table = this.host.querySelector('.db-table');
    const tableWidth = table.offsetWidth;
    pointerDrag(event, {
      cursor: 'col-resize',
      move: (dx) => {
        width = Math.max(70, Math.min(900, start + dx));
        for (const cell of cells) cell.style.width = `${width}px`;
        table.style.width = `${tableWidth + width - start}px`;
      },
      end: (e, moved) => {
        if (!moved) return;
        this.justDragged = true;
        setTimeout(() => { this.justDragged = false; }, 0);
        this.mutateView('db.op.resizeColumn', (v) => { v.widths = { ...(v.widths ?? {}), [propId]: Math.round(width) }; });
      },
    });
  }

  dragRow(event, rowId) {
    const rowEl = this.host.querySelector(`.db-tr[data-row="${CSS.escape(rowId)}"]`);
    if (!rowEl) return;
    let ghost = null;
    let target = null;
    const marker = (el, after) => {
      for (const m of this.host.querySelectorAll('.drop-before, .drop-after')) m.classList.remove('drop-before', 'drop-after');
      if (el) el.classList.add(after ? 'drop-after' : 'drop-before');
    };
    pointerDrag(event, {
      threshold: 4,
      move: (dx, dy, e) => {
        if (!ghost) { ghost = this.ghost(rowEl, event); rowEl.classList.add('dragging'); }
        ghost.move(e);
        const under = document.elementFromPoint(e.clientX, e.clientY)?.closest('.db-tr[data-row]');
        if (under && this.host.contains(under) && under !== rowEl) {
          const r = under.getBoundingClientRect();
          target = { id: under.dataset.row, after: e.clientY > r.top + r.height / 2, group: under.closest('[data-group]')?.dataset.group ?? null, lane: under.closest('[data-sub-group]')?.dataset.subGroup ?? null };
          marker(under, target.after);
        }
      },
      end: (e, moved) => {
        ghost?.remove();
        rowEl.classList.remove('dragging');
        marker(null);
        if (!moved) return;
        this.justDragged = true;
        setTimeout(() => { this.justDragged = false; }, 0);
        if (target) this.moveRow(rowId, target.id, target.after, target.group, rowEl.closest('[data-group]')?.dataset.group ?? null, target.lane, rowEl.closest('[data-sub-group]')?.dataset.subGroup ?? null);
      },
    });
  }

  /** Puts a row before/after another in the row order, and into another group when it changed. */
  moveRow(rowId, targetId, after, toGroup = null, fromGroup = null, toLane = null, fromLane = null) {
    const ws = this.ws;
    const db = this.db;
    const view = this.view();
    ws.change('db.op.moveRow', () => {
      const page = ws.touch(db.id);
      if (targetId && targetId !== rowId) {
        const order = ws.rows(db.id).map((r) => r.id).filter((id) => id !== rowId);
        const at = order.indexOf(targetId);
        order.splice(at < 0 ? order.length : at + (after ? 1 : 0), 0, rowId);
        const rest = (page.database.rowOrder ?? []).filter((id) => !order.includes(id));
        page.database.rowOrder = [...order, ...rest];
      }
      const prop = db.database.properties[view.group?.prop];
      if (prop && toGroup != null && toGroup !== fromGroup && !COMPUTED_TYPES.has(prop.type)) {
        const row = ws.touch(rowId);
        let current = row.props[prop.id];
        if (Array.isArray(current) && fromGroup) current = current.filter((x) => x !== fromGroup);
        const value = valueForGroup(prop, toGroup, current);
        if (prop.type === 'relation') setRelation(ws, row, prop, value ?? []); else setValue(ws, row, prop, value);
      }
      const lane = db.database.properties[view.subGroup?.prop];
      if (lane && toLane != null && toLane !== fromLane && !COMPUTED_TYPES.has(lane.type)) {
        const row = ws.touch(rowId);
        let current = row.props[lane.id];
        if (Array.isArray(current) && fromLane) current = current.filter((x) => x !== fromLane);
        const value = valueForGroup(lane, toLane, current);
        if (lane.type === 'relation') setRelation(ws, row, lane, value ?? []); else setValue(ws, row, lane, value);
      }
    });
  }

  dragCard(event, card) {
    const rowId = card.dataset.card;
    const type = this.view().type;
    let ghost = null;
    let drop = null;
    const clear = () => { for (const m of this.host.querySelectorAll('.drop-before, .drop-after, .drop-into')) m.classList.remove('drop-before', 'drop-after', 'drop-into'); };
    pointerDrag(event, {
      threshold: 5,
      move: (dx, dy, e) => {
        if (!ghost) { ghost = this.ghost(card, event); card.classList.add('dragging'); }
        ghost.move(e);
        clear();
        const under = document.elementFromPoint(e.clientX, e.clientY);
        drop = null;
        if (type === 'calendar') {
          const day = under?.closest('[data-day]');
          if (day && this.host.contains(day)) { day.classList.add('drop-into'); drop = { day: day.dataset.day }; }
          return;
        }
        const other = under?.closest('[data-card]');
        const col = under?.closest('[data-col]');
        if (other && other !== card && this.host.contains(other)) {
          const r = other.getBoundingClientRect();
          const after = type === 'gallery' ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
          other.classList.add(after ? 'drop-after' : 'drop-before');
          drop = { id: other.dataset.card, after, group: other.closest('[data-col], [data-group]')?.dataset.col ?? null, lane: other.closest('[data-lane]')?.dataset.lane ?? null };
        } else if (col && this.host.contains(col)) { col.classList.add('drop-into'); drop = { id: null, group: col.dataset.col, lane: col.dataset.lane ?? null }; }
      },
      end: (e, moved) => {
        ghost?.remove();
        card.classList.remove('dragging');
        clear();
        if (!moved) return;
        this.justDragged = true;
        setTimeout(() => { this.justDragged = false; }, 0);
        if (!drop) return;
        if (type === 'calendar') { this.moveToDay(rowId, card.closest('[data-day]')?.dataset.day, drop.day); return; }
        const from = card.closest('[data-col]')?.dataset.col ?? null;
        this.moveRow(rowId, drop.id, drop.after, type === 'board' ? drop.group : null, from, type === 'board' ? drop.lane : null, card.closest('[data-lane]')?.dataset.lane ?? null);
      },
    });
  }

  moveToDay(rowId, fromDay, toDay) {
    if (!fromDay || !toDay || fromDay === toDay) return;
    const prop = this.db.database.properties[this.view().dateProp];
    if (prop?.type !== 'date') return;
    const shift = daysBetween(fromDay, toDay);
    const value = getValue(this.ws, this.ws.page(rowId), prop);
    if (!value?.start) return;
    writeValue(this.app, rowId, prop.id, { start: shiftIso(value.start, shift), ...(value.end ? { end: shiftIso(value.end, shift) } : {}) });
  }

  dragGroup(event, key) {
    const head = this.host.querySelector(`[data-col-head="${CSS.escape(key)}"]`);
    const col = head?.closest('[data-col]') ?? head;
    if (!col) return;
    let ghost = null;
    let target = null;
    pointerDrag(event, {
      threshold: 6,
      move: (dx, dy, e) => {
        if (!ghost) { ghost = this.ghost(col, event); col.classList.add('dragging'); }
        ghost.move(e);
        for (const m of this.host.querySelectorAll('.drop-before, .drop-after')) m.classList.remove('drop-before', 'drop-after');
        const other = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-col]');
        if (other && other !== col && this.host.contains(other) && other.dataset.col) {
          const r = other.getBoundingClientRect();
          target = { key: other.dataset.col, after: e.clientX > r.left + r.width / 2 };
          other.classList.add(target.after ? 'drop-after' : 'drop-before');
        }
      },
      end: (e, moved) => {
        ghost?.remove();
        col.classList.remove('dragging');
        for (const m of this.host.querySelectorAll('.drop-before, .drop-after')) m.classList.remove('drop-before', 'drop-after');
        if (!moved) return;
        this.justDragged = true;
        setTimeout(() => { this.justDragged = false; }, 0);
        if (!target) return;
        const keys = [...new Set([...this.host.querySelectorAll('[data-col-head]')].map((c) => c.dataset.colHead).filter(Boolean))];
        const list = keys.filter((k) => k !== key);
        list.splice(list.indexOf(target.key) + (target.after ? 1 : 0), 0, key);
        this.mutateView('db.op.moveGroup', (v) => { v.group.order = list; });
      },
    });
  }

  dragTab(event, tab) {
    const id = tab.dataset.viewTab;
    let target = null;
    pointerDrag(event, {
      threshold: 6,
      move: (dx, dy, e) => {
        for (const m of this.host.querySelectorAll('.drop-before, .drop-after')) m.classList.remove('drop-before', 'drop-after');
        const other = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-view-tab]');
        if (other && other !== tab && this.host.contains(other)) {
          const r = other.getBoundingClientRect();
          target = { id: other.dataset.viewTab, after: e.clientX > r.left + r.width / 2 };
          other.classList.add(target.after ? 'drop-after' : 'drop-before');
        }
      },
      end: (e, moved) => {
        for (const m of this.host.querySelectorAll('.drop-before, .drop-after')) m.classList.remove('drop-before', 'drop-after');
        if (!moved) return;
        this.justDragged = true;
        setTimeout(() => { this.justDragged = false; }, 0);
        if (!target) return;
        this.mutateViews('db.op.moveView', (views) => {
          const from = views.findIndex((v) => v.id === id);
          const [view] = views.splice(from, 1);
          const at = views.findIndex((v) => v.id === target.id);
          views.splice(at + (target.after ? 1 : 0), 0, view);
        });
      },
    });
  }

  dragBar(event, bar, edge) {
    const rowId = bar.dataset.bar;
    const prop = this.db.database.properties[this.view().dateProp];
    const endProp = this.db.database.properties[this.view().endProp];
    const { dayW } = this.timeline;
    const left = bar.offsetLeft;
    const width = bar.offsetWidth;
    let days = 0;
    pointerDrag(event, {
      threshold: 3,
      cursor: edge === 'move' ? 'grabbing' : 'ew-resize',
      move: (dx) => {
        days = Math.round(dx / dayW);
        if (edge === 'move') bar.style.left = `${left + days * dayW}px`;
        else if (edge === 'start') { const d = Math.min(days, Math.round(width / dayW) - 1); bar.style.left = `${left + d * dayW}px`; bar.style.width = `${width - d * dayW}px`; }
        else bar.style.width = `${Math.max(dayW, width + days * dayW)}px`;
      },
      end: (e, moved) => {
        if (!moved) { this.openRow(rowId); return; }
        this.justDragged = true;
        setTimeout(() => { this.justDragged = false; }, 0);
        if (!days) return;
        const row = this.ws.page(rowId);
        const span = rowSpan(this.ws, row, this.db, this.view());
        if (!span) return;
        let start = span.start;
        let end = span.end;
        if (edge === 'move') { start = shiftIso(start, days); end = shiftIso(end, days); }
        else if (edge === 'start') { start = shiftIso(start, Math.min(days, daysBetween(span.start, span.end))); }
        else { end = shiftIso(end, Math.max(days, -daysBetween(span.start, span.end))); }
        this.ws.change('db.op.editCell', () => {
          const r = this.ws.touch(rowId);
          const value = r.props[prop.id] ?? {};
          const keep = (iso, old) => (old && old.length > 10 ? iso + old.slice(10) : iso);
          if (endProp?.type === 'date') {
            r.props[prop.id] = { ...value, start: keep(start, value.start) };
            r.props[endProp.id] = { ...(r.props[endProp.id] ?? {}), start: keep(end, r.props[endProp.id]?.start) };
          } else {
            r.props[prop.id] = { start: keep(start, value.start), ...(end !== start || value.end ? { end: keep(end, value.end) } : {}) };
          }
          // Pages this one blocks move later when they would now start before it ends.
          shiftDependents(this.ws, this.db, this.view(), rowId);
        });
      },
    });
  }

  /** Drag from a bar's dot to another bar: the first now blocks the second. */
  dragLink(event, fromId) {
    const lanes = this.host.querySelector('.db-tl-lanes');
    const svg = lanes?.querySelector('.db-tl-deps');
    if (!lanes) return;
    const box = lanes.getBoundingClientRect();
    const ns = 'http://www.w3.org/2000/svg';
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('class', 'db-dep-drag');
    const startX = event.clientX - box.left;
    const startY = event.clientY - box.top;
    line.setAttribute('x1', startX);
    line.setAttribute('y1', startY);
    (svg ?? lanes).append(line);
    let target = null;
    pointerDrag(event, {
      threshold: 2,
      cursor: 'crosshair',
      move: (dx, dy, e) => {
        line.setAttribute('x2', e.clientX - box.left);
        line.setAttribute('y2', e.clientY - box.top);
        for (const b of this.host.querySelectorAll('.db-tl-bar.drop-into')) b.classList.remove('drop-into');
        const bar = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-bar], [data-lane]');
        const id = bar?.dataset.bar ?? bar?.dataset.lane ?? null;
        target = id && id !== fromId ? id : null;
        if (target) this.host.querySelector(`[data-bar="${CSS.escape(target)}"]`)?.classList.add('drop-into');
      },
      end: (e, moved) => {
        line.remove();
        for (const b of this.host.querySelectorAll('.db-tl-bar.drop-into')) b.classList.remove('drop-into');
        if (!moved || !target) return;
        this.justDragged = true;
        setTimeout(() => { this.justDragged = false; }, 0);
        this.ws.change('db.op.dependency', () => {
          addDependency(this.ws, this.db.id, fromId, target);
          shiftDependents(this.ws, this.db, this.view(), fromId);
        });
      },
    });
  }

  setDateFromLane(event, lane) {
    const canvas = this.host.querySelector('.db-tl-canvas');
    const x = event.clientX - canvas.getBoundingClientRect().left;
    const day = isoDate(addDays(this.timeline.min, Math.floor(x / this.timeline.dayW)));
    const prop = this.db.database.properties[this.view().dateProp];
    writeValue(this.app, lane.dataset.lane, prop.id, { start: day, end: isoDate(addDays(day, 2)) });
  }

  // ───────────────────────── menus and popovers

  viewActions(propId) {
    return {
      filter: () => this.addFilterRule(this.host.querySelector('[data-act="filter"]'), propId),
      sortAsc: () => this.mutateView('db.op.sort', (v) => { v.sorts = [{ prop: propId, dir: 'asc' }, ...(v.sorts ?? []).filter((s) => s.prop !== propId)]; }),
      sortDesc: () => this.mutateView('db.op.sort', (v) => { v.sorts = [{ prop: propId, dir: 'desc' }, ...(v.sorts ?? []).filter((s) => s.prop !== propId)]; }),
      hide: () => this.mutateView('db.op.editView', (v) => { v.hidden = [...new Set([...(v.hidden ?? []), propId])]; }),
      wrap: () => this.mutateView('db.op.editView', (v) => { v.wrap = !v.wrap; }),
      wrapOn: Boolean(this.view()?.wrap),
      insertLeft: () => this.addPropertyMenu(this.host.querySelector(`.db-th[data-prop="${CSS.escape(propId)}"]`), { beforeId: propId }),
      insertRight: () => this.addPropertyMenu(this.host.querySelector(`.db-th[data-prop="${CSS.escape(propId)}"]`), { afterId: propId }),
    };
  }

  editProperty(propId, anchor) {
    const actions = this.view()?.type === 'table' ? this.viewActions(propId) : { filter: this.viewActions(propId).filter, sortAsc: this.viewActions(propId).sortAsc, sortDesc: this.viewActions(propId).sortDesc, hide: this.viewActions(propId).hide };
    return propertyEditor(this.app, this.db.id, propId, anchor instanceof Element ? rectOf(anchor) : anchor, { actions });
  }

  addPropertyMenu(anchor, where = {}) {
    if (this.locked()) return;
    const rect = anchor ? rectOf(anchor) : null;
    typePicker(rect, (type) => {
      const id = addProperty(this.app, this.db.id, type, where);
      // In views that hide new properties (cards), show it.
      this.mutateView('db.op.editView', (v) => { v.hidden = (v.hidden ?? []).filter((x) => x !== id); });
      requestAnimationFrame(() => {
        const th = this.host.querySelector(`.db-th[data-prop="${CSS.escape(id)}"]`);
        this.editProperty(id, th ?? rect);
      });
    }, { title: 'prop.add' });
  }

  calcMenu(propId, anchor) {
    const prop = this.db.database.properties[propId];
    if (!prop) return;
    const current = this.view().calc?.[propId] ?? 'none';
    openPopover({
      anchor: rectOf(anchor), placement: 'above', className: 'db-menu-popover', width: 220, navigable: true,
      html: `<div class="pop-head">${esc(t('calc.title'))}</div><div class="pop-scroll">${calcFunctions(prop.type).map((fn) => `<div class="pop-item" data-fn="${fn}">${icon(fn === 'none' ? 'close' : 'calcSum', 'icon tiny')}<span>${esc(t(`calc.${fn}`))}</span><span class="grow"></span>${fn === current ? icon('check', 'icon tiny') : ''}</div>`).join('')}</div>`,
      onClick: (target, e, p) => {
        p.close();
        this.mutateView('db.op.editView', (v) => { v.calc = { ...(v.calc ?? {}) }; if (target.dataset.fn === 'none') delete v.calc[propId]; else v.calc[propId] = target.dataset.fn; });
      },
    });
  }

  rowMenu(rowId, anchor) {
    const row = this.ws.page(rowId);
    if (!row) return;
    const sp = subItemProps(this.db);
    const extra = sp ? [{ label: t('sub.add'), icon: 'subItemAdd', run: () => this.newRow({ parent: rowId, open: 'edit' }) }] : [];
    const deps = dependencyProps(this.db);
    if (deps) {
      const blockedBy = new Set(row.props?.[deps.blockedBy.id] ?? []);
      const others = this.ws.rows(this.db.id).filter((r) => r.id !== rowId);
      extra.push({ label: t('dep.blockedBy'), icon: 'dependency', children: others.slice(0, 60).map((r) => ({ label: r.title || untitled(), icon: 'pageText', checked: blockedBy.has(r.id), run: () => (blockedBy.has(r.id) ? removeDependency(this.ws, this.db.id, r.id, rowId) : addDependency(this.ws, this.db.id, r.id, rowId)) })) });
    }
    this.app.menu(anchor, [
      ...extra,
      ...(extra.length ? [{ separator: true }] : []),
      { label: t('db.openSide'), icon: 'peekSide', run: () => this.openRow(rowId, 'side') },
      { label: t('db.openCenter'), icon: 'peekCenter', run: () => this.openRow(rowId, 'center') },
      { label: t('db.openFull'), icon: 'pageFull', run: () => this.app.openPage(rowId) },
      { label: t('db.openNewTab'), icon: 'openPage', run: () => this.app.openPage(rowId, { newTab: true }) },
      { separator: true },
      { label: t('db.duplicateRow'), icon: 'duplicatePage', run: () => this.ws.duplicatePage(rowId) },
      { label: t('db.deleteRow'), icon: 'trash', danger: true, run: () => this.deleteRows([rowId]) },
    ], { title: row.title || untitled(), icon: 'pageText' });
  }

  tabMenu(viewId, anchor) {
    const views = this.views();
    const view = views.find((v) => v.id === viewId);
    if (!view) return;
    const locked = this.locked();
    this.app.menu(anchor, [
      { label: t('view.rename'), icon: 'edit', disabled: locked, run: () => this.renameView(viewId) },
      { label: t('view.layout'), icon: VIEW_TYPES[view.type].icon, disabled: locked, children: Object.keys(VIEW_TYPES).map((type) => ({ label: VIEW_TYPES[type][L()], icon: VIEW_TYPES[type].icon, checked: type === view.type, run: () => this.changeLayout(viewId, type) })) },
      { label: t('view.duplicate'), icon: 'duplicate', disabled: locked, run: () => this.duplicateView(viewId) },
      { label: t('view.copyLink'), icon: 'viewLink', run: () => this.copyViewLink(viewId) },
      ...(this.blockRef ? [{ label: t('db.sourceSwitch'), icon: 'viewSource', run: () => this.sourceMenu(anchor) }] : []),
      { separator: true },
      { label: t('view.delete'), icon: 'trash', danger: true, disabled: locked || views.length < 2, run: () => this.deleteView(viewId) },
    ], { title: view.name, icon: VIEW_TYPES[view.type].icon });
  }

  async renameView(viewId) {
    const view = this.views().find((v) => v.id === viewId);
    const name = await this.app.prompt({ title: t('view.rename'), label: t('view.name'), value: view?.name ?? '', icon: 'edit' });
    if (name?.trim()) this.mutateViews('db.op.renameView', (views) => { const v = views.find((x) => x.id === viewId); if (v) v.name = name.trim(); });
  }

  changeLayout(viewId, type) {
    const db = this.db;
    this.mutateViews('db.op.editView', (views) => {
      const v = views.find((x) => x.id === viewId);
      if (!v) return;
      const fresh = createView(type, db, { language: L() });
      // Filters, sorts, widths and the name stay; the layout's own settings come from a fresh view.
      v.type = type;
      if (type === 'board' && !v.group?.prop) v.group = fresh.group;
      if ((type === 'calendar' || type === 'timeline') && !v.dateProp) v.dateProp = fresh.dateProp;
      if (type === 'timeline') v.scale ??= 'week';
      if (type === 'chart' && !v.chart) v.chart = fresh.chart;
      if (type === 'gallery' && (!v.card || v.card.preview === 'none')) v.card = fresh.card;
      if (type === 'form' && !v.form) v.form = fresh.form;
      if (type === 'calendar') { v.calendarMode ??= 'month'; v.showWeekends ??= true; }
      if (type === 'timeline') { v.showTable ??= true; v.showDependencies ??= true; }
      if ((type === 'table' || type === 'list') && !v.subItems) v.subItems = 'nested';
    });
  }

  duplicateView(viewId) {
    let copyId = null;
    this.mutateViews('db.op.addView', (views) => {
      const at = views.findIndex((v) => v.id === viewId);
      const copy = clone(views[at]);
      copy.id = createView('table').id;
      copy.name = `${copy.name} ${t('view.copySuffix')}`;
      views.splice(at + 1, 0, copy);
      copyId = copy.id;
    });
    if (copyId) this.switchView(copyId);
  }

  deleteView(viewId) {
    const views = this.views();
    if (views.length < 2) return;
    this.mutateViews('db.op.deleteView', (list) => { const at = list.findIndex((v) => v.id === viewId); if (at >= 0) list.splice(at, 1); });
    if (this.view()?.id === viewId || lastView.get(this.memoryKey()) === viewId) lastView.delete(this.memoryKey());
    this.render();
  }

  addViewMenu(anchor) {
    openPopover({
      anchor: rectOf(anchor), className: 'db-menu-popover', width: 240, navigable: true,
      html: `<div class="pop-head">${esc(t('view.add'))}</div>${Object.entries(VIEW_TYPES).map(([type, def]) => `<div class="pop-item" data-type="${type}">${icon(def.icon)}<span>${esc(def[L()])}</span></div>`).join('')}`,
      onClick: (target, e, p) => {
        p.close();
        const view = createView(target.dataset.type, this.db, { language: L() });
        this.mutateViews('db.op.addView', (views) => { views.push(view); });
        this.switchView(view.id);
      },
    });
  }

  columnMenu(key, anchor) {
    const view = this.view();
    const prop = this.db.database.properties[view.group?.prop];
    const option = prop?.options?.find((o) => o.id === key);
    const collapse = () => this.toggleGroup(key);
    const items = [
      { label: t('group.hide'), icon: 'hideProp', run: () => this.mutateView('db.op.editView', (v) => { v.group.hidden = [...new Set([...(v.group.hidden ?? []), key])]; }) },
      { label: t('group.collapse'), icon: 'caretRight', run: collapse },
    ];
    if (option && !this.locked()) {
      items.push({ separator: true }, { label: t('group.renameOption'), icon: 'edit', run: async () => {
        const name = await this.app.prompt({ title: t('group.renameOption'), label: prop.name, value: option.name, icon: 'edit' });
        if (name?.trim()) this.ws.change('db.op.editOption', () => { const db = this.ws.touch(this.db.id); const o = db.database.properties[prop.id].options.find((x) => x.id === key); if (o) o.name = name.trim(); });
      } });
    }
    this.app.menu(anchor, items, { title: option?.name ?? '', icon: 'group' });
  }

  toggleGroup(key) {
    this.mutateView('db.op.collapseGroup', (v) => {
      v.group ??= { prop: null };
      const set = new Set(v.group.collapsed ?? []);
      if (set.has(key)) set.delete(key); else set.add(key);
      v.group.collapsed = [...set];
    });
  }

  async addGroupOption(anchor) {
    const prop = this.db.database.properties[this.view().group?.prop];
    if (!prop?.options) return;
    const name = await this.app.prompt({ title: t('group.add'), label: prop.name, value: '', icon: 'plus' });
    if (!name?.trim()) return;
    void anchor;
    this.ws.change('db.op.addOption', () => { const db = this.ws.touch(this.db.id); db.database.properties[prop.id].options.push(option(name.trim(), null, prop.type === 'status' ? { group: 'todo' } : {})); });
  }

  dayList(day, anchor) {
    const view = this.view();
    const rows = this.rows(view).filter((row) => { const s = rowSpan(this.ws, row, this.db, view); return s && s.start <= day && s.end >= day; });
    this.rowListPopover(rows, anchor, formatDate(day, { language: L() }));
  }

  rowListPopover(rows, anchor, title) {
    openPopover({
      anchor: anchor instanceof Element ? rectOf(anchor) : anchor, className: 'db-menu-popover', width: 300, navigable: true,
      html: `<div class="pop-head">${esc(title)} · ${rows.length}</div><div class="pop-scroll">${rows.map((r) => `<div class="pop-item" data-row-id="${esc(r.id)}">${pageIcon(this.app, r, true)}<span>${esc(r.title || untitled())}</span></div>`).join('')}</div>`,
      onClick: (target, e, p) => { p.close(); this.openRow(target.dataset.rowId); },
    });
  }

  chartClick(key, el) {
    const ids = this.chartRows?.get(key) ?? [];
    if (ids.length === 1) { this.openRow(ids[0]); return; }
    const label = el.querySelector?.('title')?.textContent ?? '';
    this.rowListPopover(ids.map((id) => this.ws.page(id)).filter(Boolean), el, label);
  }

  newMenu(anchor) {
    const db = this.db;
    const templates = this.ws.rows(db.id, { templates: true });
    const view = this.view();
    const viewDef = view?.defaultTemplate && this.ws.page(view.defaultTemplate) ? view.defaultTemplate : null;
    const def = viewDef ?? db.database.defaultTemplate;
    const items = [{ label: t('db.newEmpty'), icon: 'pageEmpty', checked: !def, run: () => this.newRow({ template: null }) }];
    const repeats = db.database.repeats ?? {};
    const weekday = weekdayNames(L())[new Date().getDay()];
    for (const tpl of templates) {
      const rep = repeats[tpl.id];
      items.push({
        label: `${tpl.title || untitled()}${rep ? ` · ${t(`repeat.short.${rep.every}`)}` : ''}`, icon: rep ? 'repeatTemplate' : 'pageTemplate', checked: def === tpl.id,
        children: [
          { label: t('db.useTemplate'), icon: 'plus', run: () => this.newRow({ template: tpl.id }) },
          { label: t('db.editTemplate'), icon: 'edit', run: () => this.app.peek(tpl.id) },
          { label: def === tpl.id && !viewDef ? t('db.clearDefault') : t('db.setDefault'), icon: 'check', disabled: this.locked(), run: () => this.ws.change('db.op.editTemplate', () => { const p = this.ws.touch(db.id); p.database.defaultTemplate = p.database.defaultTemplate === tpl.id ? null : tpl.id; }) },
          { label: viewDef === tpl.id ? t('db.clearViewDefault') : t('db.setViewDefault', { name: view?.name ?? '' }), icon: 'dbTable', disabled: this.locked(), run: () => this.mutateView('db.op.editTemplate', (v) => { v.defaultTemplate = v.defaultTemplate === tpl.id ? null : tpl.id; }) },
          { label: t('repeat.title'), icon: 'repeatTemplate', disabled: this.locked(), children: [
            { label: t('repeat.off'), icon: 'close', checked: !rep, run: () => setRepeat(this.app, db.id, tpl.id, null) },
            { label: t('repeat.daily'), icon: 'calendar', checked: rep?.every === 'day', run: () => setRepeat(this.app, db.id, tpl.id, { every: 'day' }) },
            { label: t('repeat.weekly', { day: weekday }), icon: 'weekView', checked: rep?.every === 'week', run: () => setRepeat(this.app, db.id, tpl.id, { every: 'week', weekday: new Date().getDay() }) },
            { label: t('repeat.monthly', { day: Math.min(28, new Date().getDate()) }), icon: 'monthView', checked: rep?.every === 'month', run: () => setRepeat(this.app, db.id, tpl.id, { every: 'month', day: Math.min(28, new Date().getDate()) }) },
            { separator: true },
            { label: t('repeat.time', { time: rep?.time ?? '09:00' }), icon: 'clock', disabled: !rep, run: async () => {
              const value = await this.app.prompt({ title: t('repeat.title'), label: t('repeat.timeLabel'), value: rep?.time ?? '09:00', icon: 'clock' });
              if (value && /^\d{1,2}:\d{2}$/.test(value.trim())) setRepeat(this.app, db.id, tpl.id, { ...rep, time: value.trim().padStart(5, '0') });
            } },
          ] },
          { label: t('db.duplicateTemplate'), icon: 'duplicate', run: () => this.ws.duplicatePage(tpl.id) },
          { separator: true },
          { label: t('db.deleteTemplate'), icon: 'trash', danger: true, run: async () => { if (await this.app.confirmDelete([tpl.title || untitled()], 'template')) this.ws.destroyPage(tpl.id); } },
        ],
      });
    }
    items.push({ separator: true }, {
      label: t('db.newTemplate'), icon: 'pageTemplate', disabled: this.locked(), run: () => {
        const page = this.ws.createPage({ parent: { type: 'database', id: db.id }, title: '', isTemplate: true });
        this.app.peek(page.id);
      },
    });
    this.app.menu(anchor, items, { title: t('db.templates'), icon: 'templates' });
  }

  dbMenu(anchor) {
    const db = this.db;
    const locked = this.locked();
    const items = [];
    if (!this.full) items.push({ label: t('db.openFullPage'), icon: 'pageFull', run: () => this.app.openPage(db.id) });
    items.push(
      { label: t('db.duplicate'), icon: 'duplicatePage', run: () => this.ws.duplicatePage(db.id) },
      { label: t('view.copyLink'), icon: 'viewLink', run: () => this.copyViewLink(this.view().id) },
      { separator: true },
      { label: t('auto.title'), icon: 'automation', run: () => automationsPopover(this.app, db.id, anchor) },
      { label: subItemProps(db) ? t('sub.turnOff') : t('sub.turnOn'), icon: 'subItems', disabled: locked, run: () => (subItemProps(db) ? disableSubItems(this.ws, db.id) : enableSubItems(this.ws, db.id, L())) },
      { label: dependencyProps(db) ? t('dep.turnOff') : t('dep.turnOn'), icon: 'dependency', disabled: locked, run: () => (dependencyProps(db) ? disableDependencies(this.ws, db.id) : enableDependencies(this.ws, db.id, L())) },
      { separator: true },
      { label: t('db.exportCsv'), icon: 'csvFile', run: () => this.exportCsv() },
      { label: t('db.mergeCsv'), icon: 'importPage', disabled: locked, run: () => this.mergeCsv() },
      { separator: true },
      { label: locked ? t('db.unlock') : t('db.lock'), icon: locked ? 'lockOff' : 'lockOn', run: () => this.ws.change('db.op.lock', () => { const p = this.ws.touch(db.id); p.database.locked = !locked; }) },
    );
    if (this.blockRef) items.push({ separator: true }, { label: t('db.removeLinked'), icon: 'trash', danger: true, run: () => this.ws.editBlocks(this.blockRef.pageId, 'db.op.removeLinked', (page) => { const at = findBlock(page.blocks, this.blockRef.blockId); if (at) at.list.splice(at.index, 1); }) });
    else items.push({ separator: true }, { label: t('db.delete'), icon: 'trash', danger: true, run: async () => { if (await this.app.confirmDelete([db.title || untitled()], 'database')) this.ws.deletePage(db.id); } });
    this.app.menu(anchor, items, { title: db.title || untitled(), icon: 'dbFull' });
  }

  exportCsv() {
    const db = this.db;
    const view = this.view();
    const csv = databaseCsv(this.ws, db, this.rows(view), { language: L(), props: viewProps(db, view) });
    this.app.saveText(`${(db.title || untitled()).replace(/[\\/:*?"<>|]+/g, '_')}.csv`, csv, 'text/csv');
  }

  async mergeCsv() {
    const files = await this.app.chooseFiles({ accept: '.csv,text/csv', multiple: false });
    const file = files?.[0];
    if (!file) return;
    let text = '';
    try {
      const base64 = String(file.data).split(',')[1] ?? '';
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      text = new TextDecoder('utf-8').decode(bytes);
    } catch (error) { this.app.showError('db.csvError', error); return; }
    const table = parseCsv(text);
    if (table.length < 1) { this.app.notify('warn', t('db.csvEmpty')); return; }
    const [header, ...body] = table;
    const db = this.db;
    const types = guessColumnTypes(header, body);
    let added = 0;
    this.ws.change('db.op.mergeCsv', () => {
      const page = this.ws.touch(db.id);
      const props = header.map((name, i) => {
        const existing = orderedProps(page).find((p) => p.name.toLowerCase() === name.trim().toLowerCase()) ?? (i === 0 ? page.database.properties.title : null);
        if (existing) return existing;
        const prop = createProperty(types[i] === 'title' ? 'text' : types[i], name.trim() || `Column ${i + 1}`, { language: L() });
        page.database.properties[prop.id] = prop;
        page.database.propertyOrder.push(prop.id);
        return prop;
      });
      for (const cells of body) {
        const { title, props: values } = rowFromCsv(this.ws, props, cells, L());
        this.ws.createPage({ parent: { type: 'database', id: db.id }, title, props: values });
        added++;
      }
    });
    this.app.notify('success', t('db.csvMerged', { count: added }));
  }

  // ── filter

  addFilterRule(anchor, propId = null) {
    const db = this.db;
    const props = orderedProps(db);
    const prop = props.find((p) => p.id === propId) ?? props.find((p) => p.type !== 'title') ?? props[0];
    this.mutateView('db.op.filter', (v) => {
      v.filter ??= { op: 'and', rules: [] };
      v.filter.rules.push({ prop: prop.id, cond: filterConditions(prop.type)[0], value: null });
    });
    requestAnimationFrame(() => this.filterPopover(this.host.querySelector('[data-act="filter"]') ?? anchor));
  }

  ruleValueControl(prop, rule, index) {
    const attr = `data-rule-value="${index}"`;
    if (!prop || !conditionNeedsValue(rule.cond)) return '';
    const select = (options, value) => `<select ${attr}><option value="">${esc(t('filter.chooseValue'))}</option>${options.map(([v, label]) => `<option value="${esc(v)}" ${String(value ?? '') === String(v) ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
    const one = Array.isArray(rule.value) ? rule.value[0] : rule.value;
    switch (prop.type) {
      case 'select': case 'status': case 'multi_select': return select(prop.options.map((o) => [o.id, o.name]), one);
      case 'person': case 'created_by': case 'last_edited_by': return select(this.ws.data.members.map((m) => [m.id, m.name]), one);
      case 'relation': { const target = this.ws.page(prop.databaseId); return select(target ? this.ws.rows(target.id).slice(0, 300).map((r) => [r.id, r.title || untitled()]) : [], one); }
      case 'date': case 'created_time': case 'last_edited_time': {
        if (rule.cond === 'within') return select(DATE_WITHIN.map((w) => [w, t(`filter.within.${w}`)]), one);
        const relative = ['today', 'tomorrow', 'yesterday', 'one_week_ago', 'one_week_from_now', 'one_month_ago', 'one_month_from_now'];
        const exact = one && /^\d{4}-/.test(one);
        return `${select([...relative.map((r) => [r, t(`filter.relative.${r}`)]), ['exact', t('filter.relative.exact')]], exact ? 'exact' : one)}${exact || rule.exact ? `<input type="date" class="db-input" data-rule-date="${index}" value="${esc(exact ? one.slice(0, 10) : '')}" />` : ''}`;
      }
      case 'number': case 'unique_id': return `<input type="number" class="db-input" ${attr} data-focus-key="rv${index}" value="${esc(one ?? '')}" placeholder="${esc(t('filter.value'))}" />`;
      default: return `<input type="text" class="db-input" ${attr} data-focus-key="rv${index}" value="${esc(one ?? '')}" placeholder="${esc(t('filter.value'))}" />`;
    }
  }

  filterPopover(anchor) {
    const db = this.db;
    /** The rule (or group) at a path like "2" or "1.0.3" (indexes through nested groups). */
    const at = (filter, path) => {
      if (path === '') return filter;
      let node = filter;
      for (const i of String(path).split('.').map(Number)) node = node?.rules?.[i];
      return node;
    };
    const parentPath = (path) => String(path).split('.').slice(0, -1).join('.');
    const lastIndex = (path) => Number(String(path).split('.').at(-1));
    const props = orderedProps(db);
    const firstProp = () => props.find((x) => x.type !== 'title') ?? props[0];
    const newRule = () => { const prop = firstProp(); return { prop: prop.id, cond: filterConditions(prop.type)[0], value: null }; };
    const groupHtml = (group, prefix, depth) => {
      const rows = (group.rules ?? []).map((rule, i) => {
        const path = prefix === '' ? `${i}` : `${prefix}.${i}`;
        const opCell = `<span class="db-rule-op">${i === 0 ? esc(t('filter.where')) : i === 1 ? `<select data-filter-op="${esc(prefix)}">${['and', 'or'].map((op) => `<option value="${op}" ${group.op === op ? 'selected' : ''}>${esc(t(`filter.op.${op}`))}</option>`).join('')}</select>` : esc(t(`filter.op.${group.op}`))}</span>`;
        if (rule.rules) {
          return `<div class="db-rule nested">${opCell}<div class="db-filter-group depth-${depth + 1}">
            ${groupHtml(rule, path, depth + 1)}
            <div class="db-filter-group-actions"><button class="button small" data-pop="rule-add" data-path="${esc(path)}">${icon('plus')}<span>${esc(t('filter.addRule'))}</span></button>
              ${depth + 1 < 2 ? `<button class="button small" data-pop="group-add" data-path="${esc(path)}">${icon('filterGroupIcon')}<span>${esc(t('filter.addGroup'))}</span></button>` : ''}
              <span class="grow"></span><button class="icon-button tiny" data-pop="rule-del" data-path="${esc(path)}" title="${esc(t('filter.removeGroup'))}">${icon('trash', 'icon tiny')}</button></div></div></div>`;
        }
        const prop = db.database.properties[rule.prop];
        const conds = filterConditions(prop?.type ?? 'text');
        return `<div class="db-rule">${opCell}
          <select data-rule-prop="${esc(path)}">${props.map((p) => `<option value="${esc(p.id)}" data-icon="${typeIcon(p.type)}" ${p.id === rule.prop ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
          <select data-rule-cond="${esc(path)}">${conds.map((c) => `<option value="${c}" ${c === rule.cond ? 'selected' : ''}>${esc(t(`filter.cond.${c}`))}</option>`).join('')}</select>
          ${this.ruleValueControl(prop, rule, path)}
          ${depth < 2 ? `<button class="icon-button tiny" data-pop="rule-wrap" data-path="${esc(path)}" title="${esc(t('filter.toGroup'))}">${icon('filterGroupIcon', 'icon tiny')}</button>` : ''}
          <button class="icon-button tiny" data-pop="rule-del" data-path="${esc(path)}" title="${esc(t('filter.remove'))}">${icon('trash', 'icon tiny')}</button></div>`;
      }).join('');
      return rows || (depth ? `<div class="pop-empty">${esc(t('filter.emptyGroup'))}</div>` : '');
    };
    const html = () => {
      const filter = this.view().filter ?? { op: 'and', rules: [] };
      const body = groupHtml(filter, '', 0);
      return `<div class="db-form db-filter-edit"><div class="pop-head">${icon('filter', 'icon tiny')}${esc(t('filter.title'))}</div>${body || `<div class="pop-empty">${esc(t('filter.none'))}</div>`}
        <div class="pop-actions"><button class="button small" data-pop="rule-add" data-path="">${icon('plus')}<span>${esc(t('filter.addRule'))}</span></button><button class="button small" data-pop="group-add" data-path="">${icon('filterGroupIcon')}<span>${esc(t('filter.addGroup'))}</span></button>${filter.rules.length ? `<button class="button small danger" data-pop="rule-clear">${icon('filterClear')}<span>${esc(t('filter.clear'))}</span></button>` : ''}</div></div>`;
    };
    const edit = (fn, merge = null) => this.mutateView('db.op.filter', (v) => { v.filter ??= { op: 'and', rules: [] }; fn(v.filter); }, merge);
    const setRule = (path, fn, merge = null) => edit((filter) => { const rule = at(filter, path); if (rule && !rule.rules) fn(rule); }, merge);
    const pop = openPopover({
      anchor: rectOf(anchor), className: 'db-menu-popover db-filter-popover', width: 640, html: html(),
      onChange: (target, e, p) => {
        const d = target.dataset;
        if ('filterOp' in d) edit((filter) => { const g = at(filter, d.filterOp); if (g) g.op = target.value; });
        else if (d.ruleProp) setRule(d.ruleProp, (rule) => { rule.prop = target.value; rule.cond = filterConditions(db.database.properties[target.value]?.type ?? 'text')[0]; rule.value = null; });
        else if (d.ruleCond) setRule(d.ruleCond, (rule) => { const before = rule.cond; rule.cond = target.value; if ((before === 'within') !== (target.value === 'within')) rule.value = null; });
        else if (d.ruleValue && target.tagName === 'SELECT') setRule(d.ruleValue, (rule) => { if (target.value === 'exact') { rule.exact = true; rule.value = null; } else { rule.exact = false; rule.value = target.value || null; } });
        else if (d.ruleDate) setRule(d.ruleDate, (rule) => { rule.value = target.value || null; rule.exact = true; });
        else return;
        p.update(html());
      },
      onInput: (target) => {
        if (target.dataset.ruleValue && target.tagName === 'INPUT') setRule(target.dataset.ruleValue, (rule) => { rule.value = target.value === '' ? null : target.value; }, `filter:${target.dataset.ruleValue}`);
      },
      onClick: (target, e, p) => {
        const act = target.dataset.pop;
        const path = target.dataset.path ?? '';
        if (act === 'rule-del') edit((filter) => { const parent = at(filter, parentPath(path)); parent?.rules?.splice(lastIndex(path), 1); });
        else if (act === 'rule-add') edit((filter) => { const g = at(filter, path); if (g?.rules) g.rules.push(newRule()); });
        else if (act === 'group-add') edit((filter) => { const g = at(filter, path); if (g?.rules) g.rules.push({ op: 'and', rules: [newRule()] }); });
        else if (act === 'rule-wrap') edit((filter) => { const parent = at(filter, parentPath(path)); const i = lastIndex(path); const rule = parent?.rules?.[i]; if (rule) parent.rules.splice(i, 1, { op: 'and', rules: [rule] }); });
        else if (act === 'rule-clear') edit((filter) => { filter.op = 'and'; filter.rules = []; });
        else return;
        p.update(html());
      },
    });
    return pop;
  }

  // ── sort

  sortPopover(anchor) {
    const db = this.db;
    const html = () => {
      const sorts = this.view().sorts ?? [];
      const props = orderedProps(db);
      return `<div class="db-form db-sort-edit"><div class="pop-head">${icon('sort', 'icon tiny')}${esc(t('sort.title'))}</div>
        ${sorts.map((s, i) => `<div class="db-rule" data-sort-row="${i}"><span class="db-drag" data-sort-drag="${i}" title="${esc(t('sort.drag'))}">${icon('dragHandle', 'icon tiny')}</span>
          <select data-sort-prop="${i}">${props.map((p) => `<option value="${esc(p.id)}" data-icon="${typeIcon(p.type)}" ${p.id === s.prop ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
          <select data-sort-dir="${i}"><option value="asc" data-icon="sortAsc" ${s.dir !== 'desc' ? 'selected' : ''}>${esc(t('sort.asc'))}</option><option value="desc" data-icon="sortDesc" ${s.dir === 'desc' ? 'selected' : ''}>${esc(t('sort.desc'))}</option></select>
          <button class="icon-button tiny" data-pop="sort-del" data-i="${i}" title="${esc(t('sort.remove'))}">${icon('trash', 'icon tiny')}</button></div>`).join('') || `<div class="pop-empty">${esc(t('sort.none'))}</div>`}
        <div class="pop-actions"><button class="button small" data-pop="sort-add">${icon('plus')}<span>${esc(t('sort.add'))}</span></button>${sorts.length ? `<button class="button small danger" data-pop="sort-clear">${icon('trash')}<span>${esc(t('sort.clear'))}</span></button>` : ''}</div></div>`;
    };
    const pop = openPopover({
      anchor: rectOf(anchor), className: 'db-menu-popover', width: 440, html: html(),
      onChange: (target, e, p) => {
        if (target.dataset.sortProp) this.mutateView('db.op.sort', (v) => { v.sorts[Number(target.dataset.sortProp)].prop = target.value; });
        else if (target.dataset.sortDir) this.mutateView('db.op.sort', (v) => { v.sorts[Number(target.dataset.sortDir)].dir = target.value; });
        p.update(html());
      },
      onClick: (target, e, p) => {
        const act = target.dataset.pop;
        if (act === 'sort-del') this.mutateView('db.op.sort', (v) => { v.sorts.splice(Number(target.dataset.i), 1); });
        else if (act === 'sort-clear') this.mutateView('db.op.sort', (v) => { v.sorts = []; });
        else if (act === 'sort-add') {
          const used = new Set((this.view().sorts ?? []).map((s) => s.prop));
          const prop = orderedProps(db).find((x) => !used.has(x.id));
          if (prop) this.mutateView('db.op.sort', (v) => { v.sorts = [...(v.sorts ?? []), { prop: prop.id, dir: 'asc' }]; });
        } else return;
        p.update(html());
      },
    });
    // Drag a sort row up or down to change its priority.
    pop.el.addEventListener('pointerdown', (event) => {
      const drag = event.target.closest('[data-sort-drag]');
      if (!drag) return;
      const from = Number(drag.dataset.sortDrag);
      const rows = [...pop.el.querySelectorAll('[data-sort-row]')];
      let to = from;
      pointerDrag(event, {
        move: (dx, dy, e) => {
          to = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
          if (to < 0) to = rows.length - 1; else if (to > from) to -= 1;
          rows.forEach((r, i) => r.classList.toggle('drop-before', i === (to >= from ? to + 1 : to) && i !== from));
        },
        end: (e, moved) => {
          if (!moved || to === from) { pop.update(html()); return; }
          this.mutateView('db.op.sort', (v) => { const [s] = v.sorts.splice(from, 1); v.sorts.splice(to, 0, s); });
          pop.update(html());
        },
      });
    });
    return pop;
  }

  // ── group

  groupPopover(anchor) {
    const db = this.db;
    const html = () => {
      const view = this.view();
      const group = view.group ?? {};
      const props = orderedProps(db).filter((p) => GROUPABLE.has(p.type));
      const prop = db.database.properties[group.prop];
      const dateLike = (p) => p && ['date', 'created_time', 'last_edited_time'].includes(p.type);
      const subProp = db.database.properties[view.subGroup?.prop];
      const canSub = prop && (view.type === 'board' || view.type === 'table');
      const groups = prop ? groupRows(this.ws, db, { ...view, group: { ...group, hidden: [], hideEmpty: false } }, this.rows(view), { language: L(), groupBy: group.by }).filter((g) => g.key !== '__none' || g.rows.length) : [];
      const hidden = new Set(group.hidden ?? []);
      return `<div class="db-form"><div class="pop-head">${icon('group', 'icon tiny')}${esc(t('group.title'))}</div>
        <div class="pop-row"><span>${esc(t('group.by'))}</span><select data-group-prop>${view.type === 'board' ? '' : `<option value="">${esc(t('group.none'))}</option>`}${props.map((p) => `<option value="${esc(p.id)}" data-icon="${typeIcon(p.type)}" ${p.id === group.prop ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
        ${dateLike(prop) ? `<div class="pop-row"><span>${esc(t('group.dateBy'))}</span><select data-group-by>${['day', 'week', 'month', 'year'].map((b) => `<option value="${b}" ${(group.by ?? 'month') === b ? 'selected' : ''}>${esc(t(`group.unit.${b}`))}</option>`).join('')}</select></div>` : ''}
        ${prop ? `<div class="pop-row"><span>${icon('groupSortIcon', 'icon tiny')}${esc(t('group.sort'))}</span><select data-group-sort>${['manual', 'asc', 'desc'].map((x) => `<option value="${x}" ${(group.sort ?? 'manual') === x ? 'selected' : ''}>${esc(t(`group.sort.${x}`))}</option>`).join('')}</select></div>` : ''}
        ${canSub ? `<div class="pop-row"><span>${icon('subGroup', 'icon tiny')}${esc(t('group.subGroup'))}</span><select data-subgroup-prop><option value="">${esc(t('group.none'))}</option>${props.filter((p) => p.id !== prop.id).map((p) => `<option value="${esc(p.id)}" data-icon="${typeIcon(p.type)}" ${p.id === subProp?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>` : ''}
        ${canSub && dateLike(subProp) ? `<div class="pop-row"><span>${esc(t('group.dateBy'))}</span><select data-subgroup-by>${['day', 'week', 'month', 'year'].map((b) => `<option value="${b}" ${(view.subGroup.by ?? 'month') === b ? 'selected' : ''}>${esc(t(`group.unit.${b}`))}</option>`).join('')}</select></div>` : ''}
        ${prop ? `<label class="pop-toggle"><span>${icon('hideProp', 'icon tiny')}${esc(t('group.hideEmpty'))}</span><input type="checkbox" data-group-empty ${group.hideEmpty ? 'checked' : ''} /></label>` : ''}
        ${groups.length ? `<div class="pop-head">${esc(t('group.groups'))}</div><div class="db-group-vis">${groups.map((g) => `<div class="db-prop-vis" data-key="${esc(g.key)}">${this.groupLabel(g, prop)}<span class="grow"></span><span class="db-count">${g.rows.length}</span><button class="icon-button tiny" data-pop="grp-vis" data-key="${esc(g.key)}" title="${esc(hidden.has(g.key) ? t('group.show') : t('group.hide'))}">${icon(hidden.has(g.key) ? 'hideProp' : 'showProp', 'icon tiny')}</button></div>`).join('')}</div>` : ''}
        ${prop && (group.hidden ?? []).length ? `<div class="pop-item" data-pop="show-all">${icon('showProp', 'icon tiny')}<span>${esc(t('group.showAll'))}</span></div>` : ''}
        ${prop && group.order?.length ? `<div class="pop-item" data-pop="reset-order">${icon('refresh', 'icon tiny')}<span>${esc(t('group.resetOrder'))}</span></div>` : ''}</div>`;
    };
    openPopover({
      anchor: rectOf(anchor), className: 'db-menu-popover', width: 340, html: html(),
      onChange: (target, e, p) => {
        const d = target.dataset;
        if ('groupProp' in d) this.mutateView('db.op.group', (v) => { v.group = target.value ? { prop: target.value, hideEmpty: false, hidden: [], collapsed: [] } : (v.type === 'board' ? { prop: null } : null); if (v.subGroup?.prop === target.value || !target.value) v.subGroup = null; });
        else if ('groupBy' in d) this.mutateView('db.op.group', (v) => { v.group.by = target.value; });
        else if ('groupSort' in d) this.mutateView('db.op.group', (v) => { v.group.sort = target.value === 'manual' ? null : target.value; if (target.value !== 'manual') v.group.order = null; });
        else if ('subgroupProp' in d) this.mutateView('db.op.group', (v) => { v.subGroup = target.value ? { prop: target.value, by: 'month' } : null; });
        else if ('subgroupBy' in d) this.mutateView('db.op.group', (v) => { v.subGroup = { ...(v.subGroup ?? {}), by: target.value }; });
        else if ('groupEmpty' in d) this.mutateView('db.op.group', (v) => { v.group.hideEmpty = target.checked; });
        p.update(html());
      },
      onClick: (target, e, p) => {
        if (target.dataset.pop === 'show-all') this.mutateView('db.op.group', (v) => { v.group.hidden = []; });
        else if (target.dataset.pop === 'reset-order') this.mutateView('db.op.group', (v) => { v.group.order = null; });
        else if (target.dataset.pop === 'grp-vis') this.mutateView('db.op.group', (v) => { const h = new Set(v.group.hidden ?? []); if (h.has(target.dataset.key)) h.delete(target.dataset.key); else h.add(target.dataset.key); v.group.hidden = [...h]; });
        else return;
        p.update(html());
      },
    });
  }

  // ── view settings

  settingsPopover(anchor) {
    const db = this.db;
    const html = () => {
      const view = this.view();
      const props = viewProps(db, { ...view, hidden: [] });
      const hidden = new Set(view.hidden ?? []);
      const sel = (key, options, current, extra = '') => `<select data-view-set="${key}" ${extra}>${options.map(([v, label, glyph]) => `<option value="${esc(v)}" ${glyph ? `data-icon="${glyph}"` : ''} ${String(current ?? '') === String(v) ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
      const row = (glyph, label, control) => `<div class="pop-row"><span>${icon(glyph, 'icon tiny')}${esc(label)}</span>${control}</div>`;
      const toggle = (key, glyph, label, on) => `<label class="pop-toggle"><span>${icon(glyph, 'icon tiny')}${esc(label)}</span><input type="checkbox" data-view-toggle="${key}" ${on ? 'checked' : ''} /></label>`;
      const dateProps = orderedProps(db).filter((p) => ['date', 'created_time', 'last_edited_time'].includes(p.type));
      const layout = `<div class="db-layouts">${Object.entries(VIEW_TYPES).map(([type, def]) => `<button class="db-layout-btn${view.type === type ? ' active' : ''}" data-pop="layout" data-type="${type}" title="${esc(def[L()])}">${icon(def.icon)}<span>${esc(def[L()])}</span></button>`).join('')}</div>`;
      let specific = '';
      if (view.type === 'gallery' || view.type === 'board') {
        specific += row('dbGallery', t('view.cardPreview'), sel('preview', [['none', t('view.preview.none'), 'close'], ['cover', t('view.preview.cover'), 'coverAdd'], ['content', t('view.preview.content'), 'pageText'], ['files', t('view.preview.files'), 'propFiles']], view.card?.preview ?? 'none'));
        if (view.type === 'gallery') specific += row('cardSize', t('view.cardSize'), sel('size', ['small', 'medium', 'large'].map((s) => [s, t(`view.size.${s}`)]), view.card?.size ?? 'medium')) + toggle('fit', 'fitPage', t('view.fitImage'), view.card?.fit);
      }
      if (view.type === 'calendar') {
        specific += row('propDate', t('view.calendarBy'), sel('dateProp', dateProps.map((p) => [p.id, p.name, typeIcon(p.type)]), view.dateProp))
          + row('weekView', t('cal.showAs'), sel('calendarMode', [['month', t('cal.month'), 'monthView'], ['week', t('cal.week'), 'weekView']], view.calendarMode ?? 'month'))
          + toggle('showWeekends', 'weekendDays', t('cal.showWeekends'), view.showWeekends !== false);
      }
      if ((view.type === 'table' || view.type === 'list') && subItemProps(db)) specific += row('subItems', t('sub.mode'), sel('subItems', ['nested', 'flattened', 'hidden'].map((m) => [m, t(`sub.mode.${m}`)]), view.subItems ?? 'nested'));
      if (view.type === 'table' || view.type === 'list' || view.type === 'board') specific += subItemProps(db) ? '' : `<div class="pop-item" data-pop="sub-on">${icon('subItems', 'icon tiny')}<span>${esc(t('sub.turnOn'))}</span></div>`;
      if (view.type === 'timeline') {
        specific += row('propDate', t('view.timelineStart'), sel('dateProp', dateProps.map((p) => [p.id, p.name, typeIcon(p.type)]), view.dateProp))
          + row('propDate', t('view.timelineEnd'), sel('endProp', [['', t('view.sameAsStart')], ...dateProps.filter((p) => p.id !== view.dateProp).map((p) => [p.id, p.name, typeIcon(p.type)])], view.endProp ?? ''))
          + row('zoomIn', t('view.scale'), sel('scale', Object.keys(DAY_W).map((s) => [s, t(`view.scale.${s}`)]), view.scale ?? 'week'))
          + toggle('showTable', 'tableSide', t('tl.showTable'), view.showTable !== false)
          + (dependencyProps(db) ? toggle('showDependencies', 'dependency', t('dep.show'), view.showDependencies !== false) + row('dependencyShift', t('dep.shift'), sel('depShift', [['shift', t('dep.shift.shift')], ['none', t('dep.shift.none')]], dependencyProps(db).shift))
            : `<div class="pop-item" data-pop="dep-on">${icon('dependency', 'icon tiny')}<span>${esc(t('dep.turnOn'))}</span></div>`);
      }
      if (view.type === 'chart') {
        const chart = view.chart ?? {};
        const numbers = orderedProps(db).filter((p) => ['number', 'formula', 'rollup'].includes(p.type));
        const groupable = orderedProps(db).filter((p) => GROUPABLE.has(p.type) && p.id !== chart.x);
        specific += row('chartBar', t('chart.kindLabel'), sel('chartKind', CHART_KINDS.map((k) => [k, t(`chart.kind.${k}`)]), chart.kind ?? 'bar'))
          + row('dbChart', t('chart.x'), sel('chartX', orderedProps(db).filter((p) => p.type !== 'files').map((p) => [p.id, p.name, typeIcon(p.type)]), chart.x))
          + (['date', 'created_time', 'last_edited_time'].includes(db.database.properties[chart.x]?.type) ? row('calendar', t('group.dateBy'), sel('chartGroupBy', ['day', 'week', 'month', 'year'].map((b) => [b, t(`group.unit.${b}`)]), chart.groupBy ?? 'month')) : '')
          + row('calcSum', t('chart.yLabel'), sel('chartY', [['count', t('chart.y.count')], ...(numbers.length ? ['sum', 'average', 'min', 'max'].map((f) => [f, t(`chart.yFn.${f}`)]) : [])], chart.y ?? 'count'))
          + (chart.y && chart.y !== 'count' ? row('propNumber', t('chart.yProp'), sel('chartYProp', numbers.map((p) => [p.id, p.name, typeIcon(p.type)]), chart.yProp ?? numbers[0]?.id)) : '')
          + row('sort', t('chart.sort'), sel('chartSort', [['x', t('chart.sortX')], ['value', t('chart.sortValueDesc')], ['valueAsc', t('chart.sortValueAsc')]], chart.sort ?? 'x'))
          + (['pie', 'donut'].includes(chart.kind) ? '' : row('chartStacked', t('chart.series'), sel('chartSeries', [['', t('group.none')], ...groupable.map((p) => [p.id, p.name, typeIcon(p.type)])], chart.series ?? '')))
          + (chart.series && ['bar', 'hbar'].includes(chart.kind ?? 'bar') ? toggle('stacked', 'chartStacked', t('chart.stacked'), chart.stacked !== false) : '')
          + row('colorBy', t('chart.colorBy'), sel('chartColorBy', [['option', t('chart.color.option')], ['cycle', t('chart.color.cycle')], ['single', t('chart.color.single')]], chart.colorBy ?? 'option'))
          + toggle('labels', 'chartLabels', t('chart.labels'), chart.labels !== false)
          + toggle('legend', 'list', t('chart.legend'), chart.legend !== false)
          + `<div class="pop-item" data-pop="chart-png">${icon('chartPng', 'icon tiny')}<span>${esc(t('chart.exportPng'))}</span></div>`;
      }
      const propList = view.type === 'chart' || view.type === 'form' ? '' : `<div class="pop-head">${esc(t('view.properties'))}</div><div class="db-prop-list">${props.map((p, i) => `<div class="db-prop-vis" data-vis-row="${i}" data-id="${esc(p.id)}"><span class="db-drag" data-vis-drag="${i}" title="${esc(t('view.dragOrder'))}">${icon('dragHandle', 'icon tiny')}</span>${icon(typeIcon(p.type), 'icon tiny')}<span class="grow">${esc(p.name)}</span>${p.type === 'title' ? '' : `<button class="icon-button tiny" data-pop="vis" data-id="${esc(p.id)}" title="${esc(hidden.has(p.id) ? t('view.show') : t('view.hide'))}">${icon(hidden.has(p.id) ? 'hideProp' : 'showProp', 'icon tiny')}</button>`}</div>`).join('')}</div>
        <div class="pop-actions"><button class="button small" data-pop="show-all">${icon('showProp')}<span>${esc(t('view.showAll'))}</span></button><button class="button small" data-pop="hide-all">${icon('hideProp')}<span>${esc(t('view.hideAll'))}</span></button>${this.locked() ? '' : `<button class="button small" data-pop="new-prop">${icon('addProperty')}<span>${esc(t('prop.add'))}</span></button>`}</div>`;
      return `<div class="db-form db-view-settings">
        <div class="db-edit-row"><span class="db-prop-glyph">${icon(VIEW_TYPES[view.type].icon)}</span><input type="text" class="db-input" data-focus-key="vname" value="${esc(view.name)}" /></div>
        <div class="pop-head">${esc(t('view.layout'))}</div>${layout}
        ${specific}
        ${row('peekSide', t('view.openIn'), sel('openIn', [['', t('view.open.default')], ['side', t('view.open.side'), 'peekSide'], ['center', t('view.open.center'), 'peekCenter'], ['full', t('view.open.full'), 'pageFull']], view.openIn ?? ''))}
        ${row('dbList', t('view.loadLimit'), sel('limit', [['', t('view.limit.all')], ...[10, 25, 50, 100, 200, 500].map((n) => [n, String(n)])], view.limit ?? ''))}
        ${this.locked() ? '' : `<div class="pop-item" data-pop="view-dup">${icon('duplicate', 'icon tiny')}<span>${esc(t('view.duplicate'))}</span></div>`}
        <div class="pop-item" data-pop="view-link">${icon('viewLink', 'icon tiny')}<span>${esc(t('view.copyLink'))}</span></div>
        ${view.type === 'table' ? toggle('wrap', 'wrapText', t('view.wrapAll'), view.wrap) : ''}
        ${toggle('showIcon', 'emojiSmile', t('view.showIcon'), view.showIcon !== false)}
        ${propList}</div>`;
    };
    const set = (fn) => this.mutateView('db.op.editView', fn);
    const pop = openPopover({
      anchor: rectOf(anchor), className: 'db-menu-popover db-settings-popover', width: 340, html: html(),
      onChange: (target, e, p) => {
        const key = target.dataset.viewSet;
        const v = target.value;
        if (target.dataset.focusKey === 'vname') { if (v.trim()) set((view) => { view.name = v.trim(); }); return; }
        if (key === 'preview') set((view) => { view.card = { ...(view.card ?? {}), preview: v }; });
        else if (key === 'size') set((view) => { view.card = { ...(view.card ?? {}), size: v }; });
        else if (key === 'dateProp' || key === 'scale' || key === 'calendarMode' || key === 'subItems') set((view) => { view[key] = v; });
        else if (key === 'depShift') this.ws.change('db.op.dependencies', () => { const d = this.ws.touch(db.id); if (d.database.dependencies) d.database.dependencies.shift = v; });
        else if (key === 'endProp') set((view) => { view.endProp = v || null; });
        else if (key === 'openIn') set((view) => { view.openIn = v || null; });
        else if (key === 'limit') { set((view) => { view.limit = v ? Number(v) : null; }); loadLimits.delete(this.view().id); }
        else if (key?.startsWith('chart')) {
          const field = { chartKind: 'kind', chartX: 'x', chartY: 'y', chartYProp: 'yProp', chartSort: 'sort', chartGroupBy: 'groupBy', chartSeries: 'series', chartColorBy: 'colorBy' }[key];
          set((view) => {
            view.chart = { ...(view.chart ?? {}), [field]: field === 'series' ? v || null : v };
            if (field === 'y' && v !== 'count' && !view.chart.yProp) view.chart.yProp = orderedProps(db).find((pp) => ['number', 'formula', 'rollup'].includes(pp.type))?.id ?? null;
          });
        } else if (target.dataset.viewToggle) {
          const toggleKey = target.dataset.viewToggle;
          set((view) => {
            if (toggleKey === 'fit') view.card = { ...(view.card ?? {}), fit: target.checked };
            else if (toggleKey === 'legend' || toggleKey === 'stacked' || toggleKey === 'labels') view.chart = { ...(view.chart ?? {}), [toggleKey]: target.checked };
            else view[toggleKey] = target.checked;
          });
        }
        p.update(html());
      },
      onKey: (event) => { if (event.key === 'Enter' && event.target.dataset.focusKey === 'vname') { event.target.dispatchEvent(new Event('change', { bubbles: true })); return true; } return false; },
      onClick: (target, e, p) => {
        const act = target.dataset.pop;
        if (act === 'layout') this.changeLayout(this.view().id, target.dataset.type);
        else if (act === 'vis') set((view) => { const h = new Set(view.hidden ?? []); if (h.has(target.dataset.id)) h.delete(target.dataset.id); else h.add(target.dataset.id); view.hidden = [...h]; });
        else if (act === 'show-all') set((view) => { view.hidden = []; });
        else if (act === 'hide-all') set((view) => { view.hidden = orderedProps(db).filter((x) => x.type !== 'title').map((x) => x.id); });
        else if (act === 'new-prop') { p.close(); this.addPropertyMenu(anchor); return; }
        else if (act === 'sub-on') enableSubItems(this.ws, db.id, L());
        else if (act === 'dep-on') enableDependencies(this.ws, db.id, L());
        else if (act === 'chart-png') { p.close(); this.exportChartPng(); return; }
        else if (act === 'view-dup') { p.close(); this.duplicateView(this.view().id); return; }
        else if (act === 'view-link') { p.close(); this.copyViewLink(this.view().id); return; }
        else return;
        p.update(html());
      },
    });
    // Drag a property in the list to change its order in this view.
    pop.el.addEventListener('pointerdown', (event) => {
      const drag = event.target.closest('[data-vis-drag]');
      if (!drag) return;
      const rows = [...pop.el.querySelectorAll('[data-vis-row]')];
      const from = Number(drag.dataset.visDrag);
      let to = from;
      pointerDrag(event, {
        move: (dx, dy, e) => {
          to = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
          if (to < 0) to = rows.length;
          rows.forEach((r, i) => r.classList.toggle('drop-before', i === to && i !== from && i !== from + 1));
        },
        end: (e, moved) => {
          if (!moved) return;
          const ids = rows.map((r) => r.dataset.id);
          const [id] = ids.splice(from, 1);
          ids.splice(to > from ? to - 1 : to, 0, id);
          set((view) => { view.order = ids; });
          pop.update(html());
        },
      });
    });
    return pop;
  }
}

// ───────────────────────── the property list of a row page

export class RowProperties {
  constructor(app, host, rowId) {
    this.app = app;
    this.host = host;
    this.rowId = rowId;
    this.showEmpty = true;
    host.classList.add('db-rowprops-host');
    this.onClick = (event) => this.click(event);
    this.onContext = (event) => {
      const name = event.target.closest('[data-prop-name]');
      if (name) { event.preventDefault(); this.editProperty(name.dataset.propName, name); }
    };
    host.addEventListener('click', this.onClick);
    host.addEventListener('contextmenu', this.onContext);
    this.render();
  }

  get ws() { return this.app.ws; }

  destroy() {
    this.host.removeEventListener('click', this.onClick);
    this.host.removeEventListener('contextmenu', this.onContext);
    this.host.innerHTML = '';
  }

  update() { this.render(); }

  render() {
    const row = this.ws.page(this.rowId);
    const db = row?.parent?.type === 'database' ? this.ws.page(row.parent.id) : null;
    if (!row || !db?.database) { this.host.innerHTML = ''; return; }
    const locked = Boolean(db.database.locked);
    const props = orderedProps(db).filter((p) => p.type !== 'title');
    const empty = props.filter((p) => isEmptyValue(this.app, row, p));
    const shown = this.showEmpty ? props : props.filter((p) => !isEmptyValue(this.app, row, p));
    this.host.innerHTML = `<div class="db-rowprops">
      ${row.isTemplate ? `<div class="db-template-note">${icon('pageTemplate', 'icon tiny')}<span>${esc(t('db.templateNote', { name: db.title || untitled() }))}</span></div>` : ''}
      ${shown.map((p) => `<div class="rp-row"><div class="rp-name" data-prop-name="${esc(p.id)}" title="${esc(`${p.name} · ${typeLabel(p.type)}`)}">${icon(typeIcon(p.type), 'icon tiny')}<span>${esc(p.name)}</span></div>
        <div class="rp-value db-type-${p.type}${COMPUTED_TYPES.has(p.type) ? ' readonly' : ''}" data-prop-value="${esc(p.id)}">${isEmptyValue(this.app, row, p) ? `<span class="rp-empty">${esc(COMPUTED_TYPES.has(p.type) ? '' : t('cell.empty'))}</span>` : cellHtml(this.app, row, p)}</div></div>`).join('')}
      <div class="rp-actions">
        ${empty.length ? `<button class="rp-more" data-rp="toggle-empty">${icon(this.showEmpty ? 'hideProp' : 'showProp', 'icon tiny')}<span>${esc(this.showEmpty ? t('db.hideEmpty', { count: empty.length }) : t('db.showEmpty', { count: empty.length }))}</span></button>` : ''}
        ${locked ? '' : `<button class="rp-more" data-rp="add">${icon('plus', 'icon tiny')}<span>${esc(t('prop.add'))}</span></button>`}
        <button class="rp-more" data-rp="open-db" title="${esc(db.title || untitled())}">${pageIcon(this.app, db, true)}<span>${esc(db.title || untitled())}</span></button>
      </div></div>`;
  }

  editProperty(propId, anchor) {
    const row = this.ws.page(this.rowId);
    propertyEditor(this.app, row.parent.id, propId, rectOf(anchor));
  }

  click(event) {
    const el = event.target;
    const ext = el.closest('[data-ext]');
    if (ext) { event.stopPropagation(); this.app.openExternal(ext.dataset.ext); return; }
    const open = el.closest('[data-open-page]');
    if (open) { this.app.peek(open.dataset.openPage); return; }
    const button = el.closest('[data-run-button]');
    if (button) { runButton(this.app, button.dataset.runButton, button.dataset.buttonProp); return; }
    const row = this.ws.page(this.rowId);
    if (!row) return;
    const act = el.closest('[data-rp]')?.dataset.rp;
    if (act === 'toggle-empty') { this.showEmpty = !this.showEmpty; this.render(); return; }
    if (act === 'open-db') { this.app.openPage(row.parent.id); return; }
    if (act === 'add') {
      const anchor = rectOf(el.closest('[data-rp]'));
      typePicker(anchor, (type) => {
        const id = addProperty(this.app, row.parent.id, type);
        requestAnimationFrame(() => { const name = this.host.querySelector(`[data-prop-name="${CSS.escape(id)}"]`); propertyEditor(this.app, row.parent.id, id, name ? rectOf(name) : anchor); });
      }, { title: 'prop.add' });
      return;
    }
    const name = el.closest('[data-prop-name]');
    if (name) { this.editProperty(name.dataset.propName, name); return; }
    const value = el.closest('[data-prop-value]');
    if (value) {
      const db = this.ws.page(row.parent.id);
      const prop = db.database.properties[value.dataset.propValue];
      if (!prop) return;
      if (prop.type === 'checkbox') { writeValue(this.app, row.id, prop.id, !getValue(this.ws, row, prop)); return; }
      if (COMPUTED_TYPES.has(prop.type)) { if (prop.type === 'formula' || prop.type === 'rollup' || prop.type === 'unique_id') propertyEditor(this.app, db.id, prop.id, rectOf(value)); return; }
      editCell(this.app, row.id, prop.id, value);
    }
  }
}
