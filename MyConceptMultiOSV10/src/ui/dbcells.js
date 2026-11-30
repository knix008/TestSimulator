// Database cells: how each property value looks (table cells, cards, a row page's property list),
// the editors that change a value (in popovers next to the cell), and the property settings popover
// (name, type, options, number format, formula, relation, rollup …).
import { icon } from '../icons.js';
import { getLanguage, t } from '../i18n.js';
import { escapeHtml } from './dom.js';
import { openPopover } from './popover.js';
import {
  ADDABLE_TYPES, COMPUTED_TYPES, NUMBER_DISPLAYS, NUMBER_FORMATS, OPTION_COLORS, PROPERTY_TYPES, ROLLUP_FUNCTIONS, STATUS_GROUPS,
  convertValues, createProperty, formatNumber, getValue, option, optionOf, orderedProps, parseValue, removeProperty, setRelation, setValue, valueText,
} from '../domain/database.js';
import { FUNCTIONS, renameProp } from '../domain/formula.js';
import { addMonths, formatDate, hasTime, isoDate, monthGrid, monthTitle, parseDate, parseLooseDate, today, weekdayNames } from '../domain/dates.js';
import { plainText, sanitizeInline } from '../domain/richtext.js';
import { pointerDrag } from './dom.js';
import { buttonActionsPopover, runButton } from './dbautomation.js';

const esc = escapeHtml;
export const L = () => getLanguage();
export const typeLabel = (type) => PROPERTY_TYPES[type]?.[L()] ?? type;
export const typeIcon = (type) => PROPERTY_TYPES[type]?.icon ?? 'propText';
const untitled = () => t('common.untitled');

/** The rect of an element now (popovers keep a copy: views redraw under them). */
export const rectOf = (el) => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
};
/** A box that makes a popover open over the element (its top edge at the element's top). */
const over = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.top - 6, width: r.width, height: 0 });

export const optionPill = (o, status = false) => (o ? `<span class="opt opt-${esc(o.color || 'default')}${status ? ' opt-status' : ''}" title="${esc(o.name)}">${status ? '<i class="opt-dot"></i>' : ''}<span>${esc(o.name)}</span></span>` : '');

/** A status group's name: renamed in the property, or the default (To-do, In progress, Complete). */
export const statusGroupName = (prop, group) => prop?.groupNames?.[group] || t(`prop.statusGroup.${group}`);

const isImageSrc = (src) => /^(file:|https?:|data:)/.test(String(src ?? ''));

/** A page's icon (emoji or picture); a page glyph when it has none and `fallback`. */
export function pageIcon(app, page, fallback = false) {
  const value = page?.icon;
  if (value && isImageSrc(value)) return `<img class="db-page-icon" src="${esc(app.fileUrl(value))}" alt="" />`;
  if (value) return `<span class="db-page-icon emoji">${esc(value)}</span>`;
  return fallback ? `<span class="db-page-icon">${icon('pageText', 'icon')}</span>` : '';
}

function personChip(app, id) {
  const member = app.ws.member(id);
  if (!member) return '';
  return `<span class="db-person" title="${esc(member.name)}"><i class="db-avatar" style="background:${esc(member.color)}">${esc([...member.name][0] ?? '?')}</i><span>${esc(member.name)}</span></span>`;
}

function fileChip(app, file) {
  const src = file.src || file.url || '';
  const url = app.fileUrl(src);
  const image = /^image\//.test(file.type ?? '') || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(file.name ?? '');
  if (image && url) return `<span class="db-file thumb" title="${esc(file.name)}"><img src="${esc(url)}" alt="" /></span>`;
  return `<span class="db-file" title="${esc(file.name)}">${icon('blkFile', 'icon tiny')}<span>${esc(file.name || url)}</span></span>`;
}

function numberHtml(value, prop) {
  if (value == null || value === '') return '';
  const text = esc(formatNumber(value, prop));
  const max = Number(prop.max) || 100;
  const raw = prop.format === 'percent' ? Number(value) * 100 : Number(value);
  const pct = Math.max(0, Math.min(100, (raw / max) * 100));
  if (prop.display === 'bar') return `<span class="db-num-bar"><span class="db-bar"><i style="width:${pct.toFixed(1)}%"></i></span><span>${text}</span></span>`;
  if (prop.display === 'ring') {
    const c = 2 * Math.PI * 7;
    return `<span class="db-num-ring"><svg viewBox="0 0 18 18" width="18" height="18"><circle cx="9" cy="9" r="7" class="ring-bg"/><circle cx="9" cy="9" r="7" class="ring-fg" stroke-dasharray="${((pct / 100) * c).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 9 9)"/></svg><span>${text}</span></span>`;
  }
  return `<span class="db-num">${text}</span>`;
}

/** The look of a value (HTML). `inTable`: chips are not links (a click selects the cell). */
export function cellHtml(app, row, prop, { showIcon = true, inTable = false } = {}) {
  const ws = app.ws;
  const value = getValue(ws, row, prop);
  switch (prop.type) {
    case 'title':
      return `${showIcon ? pageIcon(app, row, false) : ''}<span class="db-title-text">${row.title ? esc(row.title) : `<span class="db-muted">${esc(untitled())}</span>`}</span>`;
    case 'text': return value ? `<span class="db-rich">${sanitizeInline(value)}</span>` : '';
    case 'number': return numberHtml(value, prop);
    case 'select': case 'status': return optionPill(optionOf(prop, value), prop.type === 'status');
    case 'multi_select': return (value ?? []).map((id) => optionPill(optionOf(prop, id))).join('');
    case 'date': return value?.start ? `<span class="db-date">${esc(valueText(ws, row, prop, { language: L() }))}</span>` : '';
    case 'person': case 'created_by': case 'last_edited_by': return (value ?? []).map((id) => personChip(app, id)).join('');
    case 'files': return (value ?? []).map((f) => fileChip(app, f)).join('');
    case 'checkbox': return `<span class="db-check ${value ? 'on' : ''}" role="checkbox" aria-checked="${Boolean(value)}" data-toggle-check>${value ? icon('check', 'icon tiny') : ''}</span>`;
    case 'url': case 'email': case 'phone':
      return value ? `<span class="db-link">${esc(value)}</span><button class="db-ext" data-ext="${esc(prop.type === 'email' ? `mailto:${value}` : prop.type === 'phone' ? `tel:${value}` : value)}" title="${esc(t('cell.openLink'))}">${icon(prop.type === 'email' ? 'propEmail' : prop.type === 'phone' ? 'propPhone' : 'openPage', 'icon tiny')}</button>` : '';
    case 'relation':
      return (value ?? []).map((id) => ws.page(id)).filter((p) => p && !p.deletedAt).map((p) => `<span class="db-rel" ${inTable ? '' : `data-open-page="${esc(p.id)}"`} title="${esc(p.title || untitled())}">${pageIcon(app, p, true)}<span>${esc(p.title || untitled())}</span></span>`).join('');
    case 'created_time': case 'last_edited_time': return value ? `<span class="db-date">${esc(formatDate(value, { language: L(), style: app.settings?.dateStyle === 'iso' ? 'iso' : 'full' }))}</span>` : '';
    case 'unique_id': return value == null ? '' : `<span class="db-num">${esc(valueText(ws, row, prop))}</span>`;
    case 'button': return `<button class="db-run-button" data-run-button="${esc(row.id)}" data-button-prop="${esc(prop.id)}" title="${esc(t('button.runTip'))}">${icon('propButton', 'icon tiny')}<span>${esc(prop.label || prop.name)}</span></button>`;
    case 'formula': case 'rollup': {
      if (value && typeof value === 'object' && value.error) return `<span class="db-error" title="${esc(t(value.error))}">${icon('warning', 'icon tiny')}</span>`;
      if (typeof value === 'number' && (prop.display === 'bar' || prop.display === 'ring' || prop.format)) return numberHtml(value, prop);
      if (prop.type === 'rollup' && (prop.fn ?? 'show_original') === 'show_original') { const chips = rollupChips(app, row, prop, inTable); if (chips != null) return chips; }
      if (typeof value === 'boolean') return `<span class="db-check ${value ? 'on' : ''} readonly">${value ? icon('check', 'icon tiny') : ''}</span>`;
      if (Array.isArray(value)) return value.filter((v) => v !== '' && v != null).map((v) => `<span class="db-chip">${esc(v instanceof Date ? formatDate(isoDate(v), { language: L() }) : String(v))}</span>`).join('');
      return esc(valueText(ws, row, prop, { language: L() }));
    }
    default: return esc(valueText(ws, row, prop, { language: L() }));
  }
}

/** A rollup that shows the original related pages (or their relations) as page chips; null otherwise. */
function rollupChips(app, row, prop, inTable) {
  const ws = app.ws;
  const db = dbOfRow(app, row);
  const relation = db?.database.properties[prop.relationProp];
  if (relation?.type !== 'relation') return null;
  const target = ws.page(relation.databaseId);
  const targetProp = target?.database?.properties[prop.targetProp] ?? (prop.targetProp === 'title' ? { type: 'title' } : null);
  if (!targetProp || (targetProp.type !== 'title' && targetProp.type !== 'relation')) return null;
  const related = (row.props?.[relation.id] ?? []).map((id) => ws.page(id)).filter((p) => p && !p.deletedAt);
  const pages = targetProp.type === 'title' ? related : related.flatMap((r) => (r.props?.[targetProp.id] ?? []).map((id) => ws.page(id))).filter((p) => p && !p.deletedAt);
  return pages.map((p) => `<span class="db-rel" ${inTable ? '' : `data-open-page="${esc(p.id)}"`} title="${esc(p.title || untitled())}">${pageIcon(app, p, true)}<span>${esc(p.title || untitled())}</span></span>`).join('');
}

export const isEmptyValue = (app, row, prop) => {
  if (prop.type === 'title' || prop.type === 'checkbox' || prop.type === 'button') return false;
  const value = getValue(app.ws, row, prop);
  return value == null || value === '' || (Array.isArray(value) && !value.length) || (prop.type === 'date' && !value?.start) || (prop.type === 'text' && !plainText(value).trim());
};

// ───────────────────────── writing

const dbOfRow = (app, row) => app.ws.page(row?.parent?.id);

/** Writes one value (one undo step; `merge` joins quick successive edits). */
export function writeValue(app, rowId, propId, value, { merge = null } = {}) {
  const ws = app.ws;
  ws.change('db.op.editCell', () => {
    const row = ws.touch(rowId);
    const db = dbOfRow(app, row);
    const prop = db?.database?.properties[propId];
    if (!row || !prop) return;
    if (prop.type === 'relation') setRelation(ws, row, prop, value ?? []);
    else setValue(ws, row, prop, value);
  }, { merge });
}

/** Changes the schema of a database: fn(database, dbPage). */
export function editSchema(app, dbId, fn, label = 'db.op.editProperty', merge = null) {
  return app.ws.change(label, () => {
    const db = app.ws.touch(dbId);
    return fn(db.database, db);
  }, { merge });
}

const isLocked = (app, dbId) => Boolean(app.ws.page(dbId)?.database?.locked);

// ───────────────────────── value editors

/**
 * Opens the editor of one value next to `anchor` (an element or a rect). `initial`: text typed on a
 * selected cell that starts the edit. `onClose` runs when the editor closes.
 */
export function editCell(app, rowId, propId, anchor, { initial = null, onClose = null } = {}) {
  const ws = app.ws;
  const row = ws.page(rowId);
  const db = dbOfRow(app, row);
  const prop = db?.database?.properties[propId];
  if (!row || !prop) return null;
  const rect = anchor instanceof Element ? rectOf(anchor) : anchor;
  switch (prop.type) {
    case 'title': case 'text': case 'number': case 'url': case 'email': case 'phone': return textEditor(app, row, prop, rect, initial, onClose);
    case 'select': case 'status': case 'multi_select': return optionEditor(app, rowId, propId, rect, initial, onClose);
    case 'date': return dateEditor(app, rowId, propId, rect, onClose);
    case 'person': return personEditor(app, rowId, propId, rect, onClose);
    case 'files': return filesEditor(app, rowId, propId, rect, onClose);
    case 'relation': return relationEditor(app, rowId, propId, rect, onClose);
    case 'checkbox': writeValue(app, rowId, propId, !getValue(ws, row, prop)); onClose?.(); return null;
    case 'button': runButton(app, rowId, propId); onClose?.(); return null;
    default: return propertyEditor(app, db.id, propId, rect, { onClose });
  }
}

function textEditor(app, row, prop, rect, initial, onClose) {
  const ws = app.ws;
  const value = getValue(ws, row, prop);
  const start = initial ?? (prop.type === 'text' ? plainText(value ?? '') : prop.type === 'number' ? (value ?? '') : String(value ?? ''));
  const multiline = prop.type === 'text' || prop.type === 'title';
  const field = multiline
    ? `<textarea class="db-edit-text" data-focus-key="v" rows="${prop.type === 'title' ? 1 : 3}" spellcheck="false">${esc(start)}</textarea>`
    : `<input class="db-edit-text" data-focus-key="v" type="text" value="${esc(start)}" spellcheck="false" ${prop.type === 'number' ? 'inputmode="decimal"' : ''} />`;
  const ext = ['url', 'email', 'phone'].includes(prop.type) ? `<button class="icon-button" data-pop="ext" title="${esc(t('cell.openLink'))}">${icon('openPage')}</button>` : '';
  const commit = (pop) => {
    const text = pop.el.querySelector('.db-edit-text').value;
    const current = ws.page(row.id);
    if (!current) return;
    if (prop.type === 'title') { if (text.replace(/\n/g, ' ') !== current.title) writeValue(app, row.id, 'title', text.replace(/[\r\n]+/g, ' ')); return; }
    const { value: next } = parseValue(ws, prop, text, { language: L() });
    const before = getValue(ws, current, prop);
    if (JSON.stringify(next ?? null) !== JSON.stringify(before ?? null)) writeValue(app, row.id, prop.id, next);
  };
  const pop = openPopover({
    anchor: over(rect), className: 'db-cell-popover', width: Math.max(rect.width, prop.type === 'text' ? 300 : 220),
    html: `<div class="db-edit-row">${field}${ext}</div>`,
    focus: '.db-edit-text',
    onClick: (target) => { if (target.dataset.pop === 'ext') { const v = pop.el.querySelector('.db-edit-text').value.trim(); if (v) app.openExternal(prop.type === 'email' ? `mailto:${v}` : prop.type === 'phone' ? `tel:${v}` : /^\w+:/.test(v) ? v : `https://${v}`); } },
    onKey: (event, p) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); p.close('enter'); return true; }
      return false;
    },
    onClose: () => { commit(pop); onClose?.(); },
  });
  // Caret at the end (a typed first letter replaces the value).
  requestAnimationFrame(() => { const f = pop.el.querySelector('.db-edit-text'); if (f) { f.focus(); const n = f.value.length; f.setSelectionRange(n, n); } });
  return pop;
}

// ── select / multi-select / status

function optionEditor(app, rowId, propId, rect, initial, onClose) {
  const ws = app.ws;
  let query = initial ?? '';
  const state = () => {
    const row = ws.page(rowId);
    const db = dbOfRow(app, row);
    return { row, db, prop: db?.database?.properties[propId] };
  };
  const html = () => {
    const { row, prop } = state();
    if (!prop) return '';
    const multi = prop.type === 'multi_select';
    const value = getValue(ws, row, prop);
    const chosen = multi ? (value ?? []) : value ? [value] : [];
    const q = query.trim().toLowerCase();
    const list = prop.options.filter((o) => !q || o.name.toLowerCase().includes(q));
    const exact = prop.options.some((o) => o.name.toLowerCase() === q);
    const item = (o) => `<div class="pop-item db-opt-row" data-opt="${esc(o.id)}">${icon('dragHandle', 'icon tiny db-muted-icon')}${optionPill(o, prop.type === 'status')}<span class="grow"></span>${chosen.includes(o.id) ? icon('check', 'icon tiny') : ''}<button class="icon-button tiny" data-pop="optmenu" data-opt="${esc(o.id)}" title="${esc(t('cell.editOption'))}">${icon('more', 'icon tiny')}</button></div>`;
    let rows;
    if (prop.type === 'status') {
      rows = STATUS_GROUPS.map((g) => { const items = list.filter((o) => (o.group ?? 'todo') === g); return items.length ? `<div class="pop-head">${esc(statusGroupName(prop, g))}</div>${items.map(item).join('')}` : ''; }).join('');
    } else rows = list.map(item).join('');
    const create = q && !exact && !isLocked(app, state().db.id) ? `<div class="pop-item" data-pop="create">${icon('plus', 'icon tiny')}<span>${esc(t('cell.createOption'))}</span>${optionPill({ name: query.trim(), color: 'gray' })}</div>` : '';
    return `<div class="db-opt-edit">
      <div class="db-opt-chosen">${chosen.map((id) => optionOf(prop, id)).filter(Boolean).map((o) => `<span class="opt opt-${esc(o.color)}">${esc(o.name)}<button data-pop="unset" data-opt="${esc(o.id)}" title="${esc(t('common.remove'))}">${icon('close', 'icon tiny')}</button></span>`).join('')}
        <input type="text" class="db-opt-search" data-focus-key="q" value="${esc(query)}" placeholder="${esc(t('cell.searchOption'))}" /></div>
      <div class="pop-note">${esc(t(isLocked(app, state().db.id) ? 'cell.selectOption' : 'cell.selectOrCreate'))}</div>
      <div class="pop-scroll">${rows}${create}${!rows && !create ? `<div class="pop-empty">${esc(t('cell.noOptions'))}</div>` : ''}</div>
    </div>`;
  };
  const choose = (optId, pop) => {
    const { row, prop } = state();
    if (prop.type === 'multi_select') {
      const list = new Set(getValue(ws, row, prop) ?? []);
      if (list.has(optId)) list.delete(optId); else list.add(optId);
      writeValue(app, rowId, propId, [...list]);
      query = '';
      pop.update(html());
    } else {
      writeValue(app, rowId, propId, getValue(ws, row, prop) === optId ? null : optId);
      pop.close('chosen');
    }
  };
  const create = (pop) => {
    const name = query.trim();
    if (!name) return;
    let id = null;
    app.ws.change('db.op.addOption', () => {
      const db = ws.touch(state().db.id);
      const prop = db.database.properties[propId];
      const o = option(name, null, prop.type === 'status' ? { group: 'todo' } : {});
      prop.options.push(o);
      id = o.id;
      const row = ws.touch(rowId);
      setValue(ws, row, prop, prop.type === 'multi_select' ? [...(getValue(ws, row, prop) ?? []), o.id] : o.id);
    });
    query = '';
    if (state().prop.type === 'multi_select') pop.update(html()); else pop.close('chosen');
    return id;
  };
  const pop = openPopover({
    anchor: over(rect), className: 'db-cell-popover', width: Math.max(rect.width, 280), html: html(), navigable: true, focus: '.db-opt-search',
    onInput: (target, event, p) => { if (target.classList.contains('db-opt-search')) { query = target.value; p.update(html()); } },
    onClick: (target, event, p) => {
      const act = target.dataset.pop;
      if (act === 'unset') return choose(target.dataset.opt, p);
      if (act === 'optmenu') { event.stopPropagation(); return optionMenu(app, state().db.id, propId, target.dataset.opt, rectOf(target), () => p.update(html())); }
      if (act === 'create') return create(p);
      if (target.dataset.opt) return choose(target.dataset.opt, p);
      return undefined;
    },
    onKey: (event, p) => {
      if (event.key === 'Backspace' && !query && event.target.classList.contains('db-opt-search')) {
        const { row, prop } = state();
        const value = getValue(ws, row, prop);
        if (prop.type === 'multi_select' && value?.length) { writeValue(app, rowId, propId, value.slice(0, -1)); p.update(html()); return true; }
      }
      if (event.key === 'Enter' && !event.isComposing && !p.active() && query.trim()) { event.preventDefault(); create(p); return true; }
      return false;
    },
    onClose: () => onClose?.(),
  });
  if (initial) requestAnimationFrame(() => { const f = pop.el.querySelector('.db-opt-search'); if (f) { const n = f.value.length; f.setSelectionRange(n, n); } });
  return pop;
}

/** An option's menu: rename, colour, status group, delete. */
export function optionMenu(app, dbId, propId, optId, anchor, onChange) {
  const ws = app.ws;
  const get = () => ws.page(dbId)?.database.properties[propId];
  const html = () => {
    const prop = get();
    const o = prop?.options.find((x) => x.id === optId);
    if (!o) return '';
    return `<div class="db-form">
      <input type="text" data-focus-key="name" class="db-input" value="${esc(o.name)}" />
      ${prop.type === 'status' ? `<div class="pop-head">${esc(t('prop.statusGroupLabel'))}</div>${STATUS_GROUPS.map((g) => `<div class="pop-item" data-group="${g}">${icon('propStatus', 'icon tiny')}<span>${esc(statusGroupName(prop, g))}</span><span class="grow"></span>${(o.group ?? 'todo') === g ? icon('check', 'icon tiny') : ''}</div>`).join('')}` : ''}
      <div class="pop-item danger" data-pop="delete">${icon('trash', 'icon tiny')}<span>${esc(t('common.delete'))}</span></div>
      <div class="pop-head">${esc(t('cell.colors'))}</div>
      ${OPTION_COLORS.map((c) => `<div class="pop-item" data-color="${c}"><span class="opt-swatch opt-${c}"></span><span>${esc(t(`db.color.${c}`))}</span><span class="grow"></span>${o.color === c ? icon('check', 'icon tiny') : ''}</div>`).join('')}
    </div>`;
  };
  const edit = (fn) => { if (isLocked(app, dbId)) return; editSchema(app, dbId, (db) => { const o = db.properties[propId]?.options.find((x) => x.id === optId); if (o) fn(o, db.properties[propId]); }, 'db.op.editOption'); onChange?.(); };
  const pop = openPopover({
    anchor, placement: 'right', nested: true, className: 'db-menu-popover', width: 220, html: html(), focus: 'input',
    onChange: (target) => { if (target.dataset.focusKey === 'name' && target.value.trim()) edit((o) => { o.name = target.value.trim(); }); },
    onKey: (event) => { if (event.key === 'Enter' && event.target.matches('input')) { event.target.dispatchEvent(new Event('change', { bubbles: true })); return true; } return false; },
    onClick: async (target, event, p) => {
      if (target.dataset.color) { edit((o) => { o.color = target.dataset.color; }); p.update(html()); }
      else if (target.dataset.group) { edit((o) => { o.group = target.dataset.group; }); p.update(html()); }
      else if (target.dataset.pop === 'delete') {
        p.close();
        editSchema(app, dbId, (db) => {
          const prop = db.properties[propId];
          prop.options = prop.options.filter((o) => o.id !== optId);
          for (const row of ws.rows(dbId, { includeDeleted: true })) {
            const v = row.props[propId];
            if (v === optId || (Array.isArray(v) && v.includes(optId))) { ws.touch(row.id); row.props[propId] = Array.isArray(v) ? v.filter((x) => x !== optId) : null; if (row.props[propId] == null) delete row.props[propId]; }
          }
        }, 'db.op.deleteOption');
        onChange?.();
      }
    },
  });
  return pop;
}

// ── date

export function datePickerHtml(month, selected = [], language = L(), weekStart = 0) {
  const [y, m] = month.split('-').map(Number);
  const days = monthGrid(y, m - 1, weekStart);
  const names = weekdayNames(language);
  const order = Array.from({ length: 7 }, (_, i) => names[(i + weekStart) % 7]);
  const [a, b] = selected;
  const t0 = today();
  return `<div class="db-cal-pick">
    <div class="db-cal-head"><b>${esc(monthTitle(y, m - 1, language))}</b><span class="grow"></span>
      <button class="icon-button tiny" data-pop="cal-today" title="${esc(t('db.today'))}">${icon('today', 'icon tiny')}</button>
      <button class="icon-button tiny" data-pop="cal-prev" title="${esc(t('db.prevMonth'))}">${icon('chevronLeft', 'icon tiny')}</button>
      <button class="icon-button tiny" data-pop="cal-next" title="${esc(t('db.nextMonth'))}">${icon('chevronRight', 'icon tiny')}</button></div>
    <div class="db-cal-grid">${order.map((n) => `<span class="db-cal-wd">${esc(n)}</span>`).join('')}${days.map((d) => {
    const inRange = a && b && d.date > a && d.date < b;
    const cls = [d.inMonth ? '' : 'out', d.date === t0 ? 'today' : '', d.date === a || d.date === b ? 'sel' : '', inRange ? 'range' : ''].join(' ');
    return `<button class="db-cal-day ${cls}" data-pop="day" data-day="${d.date}">${d.day}</button>`;
  }).join('')}</div></div>`;
}

function dateEditor(app, rowId, propId, rect, onClose) {
  const ws = app.ws;
  const get = () => { const row = ws.page(rowId); const db = dbOfRow(app, row); const prop = db?.database.properties[propId]; return { row, db, prop, value: prop ? getValue(ws, row, prop) : null }; };
  const first = get().value;
  let month = (first?.start ?? today()).slice(0, 7);
  let editing = 'start';
  let endOn = Boolean(first?.end);
  let timeOn = hasTime(first?.start);
  const write = (value) => writeValue(app, rowId, propId, value?.start ? value : null, { merge: `date:${rowId}:${propId}` });
  const html = () => {
    const { prop, value } = get();
    if (!prop) return '';
    const start = value?.start ?? '';
    const end = value?.end ?? '';
    const field = (key, v) => `<div class="db-date-field ${editing === key ? 'active' : ''}"><input type="text" class="db-input" data-focus-key="${key}" data-date-field="${key}" value="${esc(v ? formatDate(v.slice(0, 10), { language: L(), style: 'iso' }) : '')}" placeholder="${esc(t('cell.datePlaceholder'))}" />${timeOn ? `<input type="time" class="db-input time" data-time-field="${key}" value="${esc(v && hasTime(v) ? v.slice(11, 16) : '')}" />` : ''}</div>`;
    return `<div class="db-date-edit">
      ${field('start', start)}${endOn ? field('end', end) : ''}
      ${datePickerHtml(month, [start.slice(0, 10), end.slice(0, 10)], L(), app.settings?.weekStart ?? 0)}
      <label class="pop-toggle"><span>${icon('propDate', 'icon tiny')}${esc(t('cell.endDate'))}</span><input type="checkbox" data-pop-toggle="end" ${endOn ? 'checked' : ''} /></label>
      <label class="pop-toggle"><span>${icon('clock', 'icon tiny')}${esc(t('cell.includeTime'))}</span><input type="checkbox" data-pop-toggle="time" ${timeOn ? 'checked' : ''} /></label>
      <div class="pop-row"><span>${icon('calendar', 'icon tiny')}${esc(t('prop.dateFormat'))}</span><select data-date-format>${['full', 'short', 'iso', 'relative', 'monthDay'].map((s) => `<option value="${s}" ${(prop.dateFormat ?? 'full') === s ? 'selected' : ''}>${esc(t(`prop.dateStyle.${s}`))}</option>`).join('')}</select></div>
      <div class="pop-item danger" data-pop="clear">${icon('clear', 'icon tiny')}<span>${esc(t('cell.clear'))}</span></div>
    </div>`;
  };
  const setDay = (day) => {
    const { value } = get();
    const keep = (old) => (timeOn && old && hasTime(old) ? old.slice(10) : timeOn ? 'T09:00' : '');
    const next = { ...(value ?? {}) };
    if (editing === 'end' && endOn) { next.end = day + keep(next.end); if (!next.start) next.start = day; }
    else { next.start = day + keep(next.start); if (endOn) editing = 'end'; }
    if (next.end && next.start && next.end.slice(0, 10) < next.start.slice(0, 10)) [next.start, next.end] = [next.end, next.start];
    if (!endOn) delete next.end;
    write(next);
  };
  const pop = openPopover({
    anchor: over(rect), className: 'db-cell-popover', width: 280, html: html(),
    onClick: (target, event, p) => {
      if (target.dataset.day) { setDay(target.dataset.day); month = target.dataset.day.slice(0, 7); p.update(html()); return; }
      const act = target.dataset.pop;
      if (act === 'cal-prev' || act === 'cal-next') { month = isoDate(addMonths(`${month}-01`, act === 'cal-prev' ? -1 : 1)).slice(0, 7); p.update(html()); }
      else if (act === 'cal-today') { month = today().slice(0, 7); setDay(today()); p.update(html()); }
      else if (act === 'clear') { write(null); p.close(); }
    },
    onChange: (target, event, p) => {
      const { value, db } = get();
      if (target.dataset.popToggle === 'end') {
        endOn = target.checked;
        if (value?.start) write(endOn ? { ...value, end: value.end ?? value.start } : { start: value.start });
        editing = endOn ? 'end' : 'start';
      } else if (target.dataset.popToggle === 'time') {
        timeOn = target.checked;
        if (value?.start) {
          const fix = (v) => (v ? (timeOn ? (hasTime(v) ? v : `${v.slice(0, 10)}T09:00`) : v.slice(0, 10)) : v);
          write({ start: fix(value.start), ...(value.end ? { end: fix(value.end) } : {}) });
        }
      } else if (target.dataset.dateField) {
        const day = parseLooseDate(target.value);
        if (day) { editing = target.dataset.dateField; setDay(day.slice(0, 10)); month = day.slice(0, 7); }
      } else if (target.dataset.timeField) {
        const key = target.dataset.timeField;
        if (value?.[key]) write({ ...value, [key]: `${value[key].slice(0, 10)}${target.value ? `T${target.value}` : ''}` });
      } else if ('dateFormat' in target.dataset) {
        editSchema(app, db.id, (d) => { d.properties[propId].dateFormat = target.value; });
      }
      p.update(html());
    },
    onKey: (event) => { if (event.key === 'Enter' && event.target.dataset.dateField) { event.target.dispatchEvent(new Event('change', { bubbles: true })); return true; } return false; },
    onClose: () => onClose?.(),
  });
  pop.el.addEventListener('focusin', (event) => { const key = event.target.dataset?.dateField; if (key && key !== editing) { editing = key; pop.el.querySelectorAll('.db-date-field').forEach((f) => f.classList.toggle('active', f.querySelector(`[data-date-field="${key}"]`) != null)); } });
  return pop;
}

// ── person

function personEditor(app, rowId, propId, rect, onClose) {
  const ws = app.ws;
  let query = '';
  const html = () => {
    const row = ws.page(rowId);
    const prop = dbOfRow(app, row)?.database.properties[propId];
    const chosen = new Set(getValue(ws, row, prop) ?? []);
    const list = ws.data.members.filter((m) => !query || m.name.toLowerCase().includes(query.toLowerCase()));
    return `<input type="text" class="db-input" data-focus-key="q" value="${esc(query)}" placeholder="${esc(t('cell.searchPeople'))}" />
      <div class="pop-scroll">${list.map((m) => `<div class="pop-item" data-member="${esc(m.id)}"><i class="db-avatar" style="background:${esc(m.color)}">${esc([...m.name][0] ?? '?')}</i><span>${esc(m.name)}</span><span class="grow"></span>${chosen.has(m.id) ? icon('check', 'icon tiny') : ''}</div>`).join('') || `<div class="pop-empty">${esc(t('cell.noPeople'))}</div>`}</div>`;
  };
  return openPopover({
    anchor: over(rect), className: 'db-cell-popover', width: Math.max(rect.width, 240), html: html(), navigable: true, focus: 'input',
    onInput: (target, e, p) => { query = target.value; p.update(html()); },
    onClick: (target, e, p) => {
      if (!target.dataset.member) return;
      const row = ws.page(rowId);
      const prop = dbOfRow(app, row).database.properties[propId];
      const set = new Set(getValue(ws, row, prop) ?? []);
      if (set.has(target.dataset.member)) set.delete(target.dataset.member); else set.add(target.dataset.member);
      writeValue(app, rowId, propId, [...set]);
      p.update(html());
    },
    onClose: () => onClose?.(),
  });
}

// ── files

function filesEditor(app, rowId, propId, rect, onClose) {
  const ws = app.ws;
  const get = () => { const row = ws.page(rowId); const prop = dbOfRow(app, row)?.database.properties[propId]; return getValue(ws, row, prop) ?? []; };
  const html = () => `<div class="pop-scroll">${get().map((f, i) => `<div class="pop-item db-file-row">${fileChip(app, f)}<span class="grow"></span><button class="icon-button tiny" data-pop="open-file" data-index="${i}" title="${esc(t('common.open'))}">${icon('openPage', 'icon tiny')}</button><button class="icon-button tiny" data-pop="remove-file" data-index="${i}" title="${esc(t('common.remove'))}">${icon('close', 'icon tiny')}</button></div>`).join('') || `<div class="pop-empty">${esc(t('cell.noFiles'))}</div>`}</div>
    <div class="db-form"><button class="button small" data-pop="upload">${icon('importPage')}<span>${esc(t('cell.upload'))}</span></button>
    <div class="db-edit-row"><input type="text" class="db-input" data-focus-key="link" placeholder="${esc(t('cell.pasteLink'))}" /><button class="button small" data-pop="add-link">${icon('link')}<span>${esc(t('common.add'))}</span></button></div></div>`;
  return openPopover({
    anchor: over(rect), className: 'db-cell-popover', width: 320, html: html(),
    onClick: async (target, e, p) => {
      const act = target.dataset.pop;
      const list = get();
      if (act === 'remove-file') { list.splice(Number(target.dataset.index), 1); writeValue(app, rowId, propId, list); p.update(html()); }
      else if (act === 'open-file') { const f = list[Number(target.dataset.index)]; const url = app.fileUrl(f.src || f.url); if (/^https?:/.test(url)) app.openExternal(url); else if (url) { const w = window.open(); if (w) w.document.write(`<iframe src="${url}" style="border:0;width:100%;height:100%"></iframe>`); } }
      else if (act === 'upload') {
        const files = await app.chooseFiles({ accept: '*', multiple: true });
        if (!files?.length) return;
        const added = files.map((f) => ({ name: f.name, type: f.type, src: app.addFile(f) }));
        writeValue(app, rowId, propId, [...get(), ...added]);
        p.update(html());
      } else if (act === 'add-link') {
        const input = p.el.querySelector('[data-focus-key="link"]');
        const url = input.value.trim();
        if (!url) return;
        writeValue(app, rowId, propId, [...list, { name: url.split('/').pop() || url, url: /^\w+:/.test(url) ? url : `https://${url}` }]);
        p.update(html());
      }
    },
    onKey: (event, p) => { if (event.key === 'Enter' && event.target.dataset.focusKey === 'link') { p.el.querySelector('[data-pop="add-link"]').click(); return true; } return false; },
    onClose: () => onClose?.(),
  });
}

// ── relation

function relationEditor(app, rowId, propId, rect, onClose) {
  const ws = app.ws;
  let query = '';
  const get = () => { const row = ws.page(rowId); const db = dbOfRow(app, row); const prop = db?.database.properties[propId]; return { row, db, prop, target: ws.page(prop?.databaseId) }; };
  const html = () => {
    const { row, prop, target } = get();
    if (!target?.database) return `<div class="pop-empty">${esc(t('relation.noTarget'))}</div>`;
    const chosen = new Set(row.props[propId] ?? []);
    const q = query.trim().toLowerCase();
    const rows = ws.rows(target.id).filter((r) => r.id !== rowId || target.id !== row.parent.id).filter((r) => !q || (r.title ?? '').toLowerCase().includes(q));
    rows.sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)));
    const limit = prop.limit === 1 ? 1 : null;
    return `<div class="pop-head">${pageIcon(app, target, true)}<span>${esc(target.title || untitled())}</span></div>
      <input type="text" class="db-input" data-focus-key="q" value="${esc(query)}" placeholder="${esc(t('relation.search'))}" />
      <div class="pop-scroll">${rows.slice(0, 200).map((r) => `<div class="pop-item" data-rel="${esc(r.id)}">${pageIcon(app, r, true)}<span>${esc(r.title || untitled())}</span><span class="grow"></span>${chosen.has(r.id) ? icon('check', 'icon tiny') : ''}</div>`).join('')}
      ${q ? `<div class="pop-item" data-pop="new">${icon('plus', 'icon tiny')}<span>${esc(t('relation.newPage', { name: query.trim() }))}</span></div>` : ''}
      ${!rows.length && !q ? `<div class="pop-empty">${esc(t('relation.empty'))}</div>` : ''}</div>${limit ? `<div class="pop-note">${esc(t('relation.limitOne'))}</div>` : ''}`;
  };
  const toggle = (id) => {
    const { row, prop } = get();
    let list = [...(row.props[propId] ?? [])];
    if (list.includes(id)) list = list.filter((x) => x !== id);
    else list = prop.limit === 1 ? [id] : [...list, id];
    writeValue(app, rowId, propId, list);
  };
  return openPopover({
    anchor: over(rect), className: 'db-cell-popover', width: Math.max(rect.width, 300), html: html(), navigable: true, focus: 'input',
    onInput: (target, e, p) => { query = target.value; p.update(html()); },
    onClick: (target, e, p) => {
      if (target.dataset.rel) { toggle(target.dataset.rel); p.update(html()); }
      else if (target.dataset.pop === 'new') {
        const { target: db } = get();
        const page = ws.createPage({ parent: { type: 'database', id: db.id }, title: query.trim() });
        toggle(page.id);
        query = '';
        p.update(html());
      }
    },
    onClose: () => onClose?.(),
  });
}

// ───────────────────────── property settings

/** A unique property name ("Text", "Text 2" …). */
export function uniquePropName(db, base) {
  const names = new Set(orderedProps(db).map((p) => p.name));
  if (!names.has(base)) return base;
  let n = 2;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** Popover listing property types; `onPick(type)`. */
export function typePicker(anchor, onPick, { nested = false, current = null, title = 'prop.chooseType' } = {}) {
  return openPopover({
    anchor, nested, placement: nested ? 'right' : 'below', className: 'db-menu-popover', width: 240, navigable: true,
    html: `<div class="pop-head">${esc(t(title))}</div><div class="pop-scroll">${ADDABLE_TYPES.map((type) => `<div class="pop-item" data-type="${type}">${icon(typeIcon(type), 'icon')}<span>${esc(typeLabel(type))}</span><span class="grow"></span>${current === type ? icon('check', 'icon tiny') : ''}</div>`).join('')}</div>`,
    onClick: (target, e, p) => { if (target.dataset.type) { p.close('chosen'); onPick(target.dataset.type); } },
  });
}

/** Adds a property of `type` (after `afterId`, or at the end) and returns its id. */
export function addProperty(app, dbId, type, { name = null, afterId = null, beforeId = null } = {}) {
  let id = null;
  editSchema(app, dbId, (db, page) => {
    const prop = createProperty(type, name ?? uniquePropName(page, typeLabel(type)), { language: L() });
    if (type === 'relation') prop.databaseId = dbId;
    if (type === 'rollup') prop.relationProp = orderedProps(page).find((p) => p.type === 'relation')?.id ?? null;
    db.properties[prop.id] = prop;
    const order = db.propertyOrder.filter((x) => x !== prop.id);
    const at = afterId ? order.indexOf(afterId) + 1 : beforeId ? order.indexOf(beforeId) : order.length;
    order.splice(at < 0 ? order.length : at, 0, prop.id);
    db.propertyOrder = order;
    for (const view of db.views) if (view.order) { const o = view.order.filter((x) => x !== prop.id); const i = afterId ? o.indexOf(afterId) + 1 : beforeId ? o.indexOf(beforeId) : o.length; o.splice(i < 0 ? o.length : i, 0, prop.id); view.order = o; }
    id = prop.id;
  }, 'db.op.addProperty');
  return id;
}

/** Deletes a property (asks first); also removes the matching side of a two-way relation. */
export async function deleteProperty(app, dbId, propId) {
  const prop = app.ws.page(dbId)?.database.properties[propId];
  if (!prop || prop.type === 'title') return false;
  if (!(await app.confirmDelete([prop.name], 'property'))) return false;
  app.ws.change('db.op.deleteProperty', () => {
    const db = app.ws.touch(dbId);
    if (prop.type === 'relation' && prop.twoWay && prop.relatedPropId) {
      const other = app.ws.touch(prop.databaseId);
      if (other?.database) removeProperty(other, prop.relatedPropId);
    }
    removeProperty(db, propId);
    for (const row of app.ws.rows(dbId, { includeDeleted: true, templates: false })) if (propId in row.props) { app.ws.touch(row.id); delete row.props[propId]; }
  });
  return true;
}

export function duplicateProperty(app, dbId, propId) {
  editSchema(app, dbId, (db) => {
    const prop = db.properties[propId];
    const copy = JSON.parse(JSON.stringify(prop));
    copy.id = createProperty('text', 'x').id;
    copy.name = uniquePropName(app.ws.page(dbId), prop.name);
    if (copy.type === 'relation') { copy.twoWay = false; copy.relatedPropId = null; }
    db.properties[copy.id] = copy;
    db.propertyOrder.splice(db.propertyOrder.indexOf(propId) + 1, 0, copy.id);
    for (const row of app.ws.rows(dbId, { includeDeleted: true })) if (row.props[propId] != null) { app.ws.touch(row.id); row.props[copy.id] = JSON.parse(JSON.stringify(row.props[propId])); }
  }, 'db.op.duplicateProperty');
}

/** Turns two-way on (adds the matching relation on the target database) or off (removes it). */
function setTwoWay(app, dbId, propId, on) {
  app.ws.change('db.op.editProperty', () => {
    const db = app.ws.touch(dbId);
    const prop = db.database.properties[propId];
    const target = prop.databaseId ? app.ws.touch(prop.databaseId) : null;
    if (!target?.database) return;
    if (on && !prop.relatedPropId) {
      const back = createProperty('relation', uniquePropName(target, target.id === dbId ? `${prop.name} ${t('relation.backSuffix')}` : db.title || untitled()), { language: L() });
      back.databaseId = dbId;
      back.twoWay = true;
      back.relatedPropId = prop.id;
      target.database.properties[back.id] = back;
      target.database.propertyOrder.push(back.id);
      prop.twoWay = true;
      prop.relatedPropId = back.id;
      // Existing links show on the other side too.
      const links = app.ws.rows(dbId).flatMap((row) => (row.props[propId] ?? []).map((id) => [row.id, id]));
      for (const [from, id] of links) {
        const other = app.ws.touch(id);
        if (other) other.props[back.id] = [...new Set([...(other.props[back.id] ?? []), from])];
      }
    } else if (!on && prop.relatedPropId) {
      removeProperty(target, prop.relatedPropId);
      for (const row of app.ws.rows(target.id, { includeDeleted: true })) if (prop.relatedPropId in row.props) { app.ws.touch(row.id); delete row.props[prop.relatedPropId]; }
      prop.twoWay = false;
      prop.relatedPropId = null;
    }
  });
}

/**
 * The property settings popover: name, type, the type's settings, and actions.
 * `actions` (from a view): { filter, sortAsc, sortDesc, hide, insertLeft, insertRight, wrap, wrapOn }.
 */
export function propertyEditor(app, dbId, propId, anchor, { actions = null, onClose = null, nested = false } = {}) {
  const ws = app.ws;
  const get = () => ws.page(dbId)?.database.properties[propId];
  const locked = () => isLocked(app, dbId);
  let previewError = null;
  const settings = (prop, db) => {
    const sel = (key, options, current) => `<select data-prop-set="${key}">${options.map(([v, label]) => `<option value="${esc(v)}" ${String(current) === String(v) ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
    const row = (glyph, label, control) => `<div class="pop-row"><span>${icon(glyph, 'icon tiny')}${esc(label)}</span>${control}</div>`;
    switch (prop.type) {
      case 'number': return row('percent', t('prop.numberFormat'), sel('format', NUMBER_FORMATS.map((f) => [f, t(`numberFormat.${f}`)]), prop.format ?? 'number'))
        + row('chartBar', t('prop.numberDisplay'), sel('display', NUMBER_DISPLAYS.map((f) => [f, t(`prop.display.${f}`)]), prop.display ?? 'number'))
        + row('dot', t('prop.precision'), sel('precision', [['', t('prop.precisionAuto')], ['0', '1'], ['1', '1.0'], ['2', '1.00'], ['3', '1.000'], ['4', '1.0000']], prop.precision ?? ''))
        + (prop.display && prop.display !== 'number' ? row('flag', t('prop.max'), `<input type="number" class="db-input small" data-prop-set="max" value="${esc(prop.max ?? 100)}" />`) : '');
      case 'select': case 'multi_select': case 'status': {
        const optRow = (o) => `<div class="pop-item db-opt-setting" data-pop="optmenu" data-opt="${esc(o.id)}"><span class="db-drag" data-opt-drag="${esc(o.id)}" title="${esc(t('prop.dragOption'))}">${icon('dragHandle', 'icon tiny')}</span>${optionPill(o, prop.type === 'status')}<span class="grow"></span>${icon('chevronRight', 'icon tiny')}</div>`;
        const addRow = `<div class="db-edit-row"><input type="text" class="db-input" data-focus-key="newopt" placeholder="${esc(t('prop.addOption'))}" /><button class="icon-button" data-pop="addopt" title="${esc(t('prop.addOption'))}">${icon('plus')}</button></div>`;
        if (prop.type === 'status') {
          return STATUS_GROUPS.map((g) => `<div class="pop-head db-status-group" data-status-group="${g}"><span>${esc(statusGroupName(prop, g))}</span><span class="grow"></span>${locked() ? '' : `<button class="icon-button tiny" data-pop="rename-group" data-group="${g}" title="${esc(t('prop.renameGroup'))}">${icon('edit', 'icon tiny')}</button><button class="icon-button tiny" data-pop="addopt-group" data-group="${g}" title="${esc(t('prop.addOptionIn', { name: statusGroupName(prop, g) }))}">${icon('plus', 'icon tiny')}</button>`}</div>
            <div class="db-status-opts" data-status-group="${g}">${prop.options.filter((o) => (o.group ?? 'todo') === g).map(optRow).join('') || `<div class="pop-empty small">${esc(t('prop.emptyGroup'))}</div>`}</div>`).join('') + (locked() ? '' : addRow);
        }
        return `<div class="pop-head">${esc(t('prop.options'))}</div><div class="db-opt-list">${prop.options.map(optRow).join('')}</div>${locked() ? '' : addRow}`;
      }
      case 'button': return row('propButton', t('button.label'), `<input type="text" class="db-input small" data-prop-set="label" value="${esc(prop.label ?? prop.name)}" />`)
        + `<div class="pop-item" data-pop="btn-actions">${icon('actionStep', 'icon tiny')}<span>${esc(t('button.editActions'))}</span><span class="grow"></span><span class="db-muted small">${esc(t('auto.actionCount', { count: (prop.actions ?? []).length }))}</span>${icon('chevronRight', 'icon tiny')}</div>`;
      case 'date': return row('calendar', t('prop.dateFormat'), sel('dateFormat', ['full', 'short', 'iso', 'relative', 'monthDay'].map((s) => [s, t(`prop.dateStyle.${s}`)]), prop.dateFormat ?? 'full'));
      case 'unique_id': return row('propId', t('prop.prefix'), `<input type="text" class="db-input small" data-prop-set="prefix" value="${esc(prop.prefix ?? '')}" />`);
      case 'formula': {
        const display = row('chartBar', t('prop.numberDisplay'), sel('display', NUMBER_DISPLAYS.map((f) => [f, t(`prop.display.${f}`)]), prop.display ?? 'number'))
          + (prop.display && prop.display !== 'number' ? row('flag', t('prop.max'), `<input type="number" class="db-input small" data-prop-set="max" value="${esc(prop.max ?? 100)}" />`) : '');
        const first = ws.rows(dbId)[0];
        let preview = '';
        if (first) { const v = getValue(ws, first, prop); preview = v && typeof v === 'object' && v.error ? `<span class="db-error-text">${icon('warning', 'icon tiny')}${esc(t(v.error))}</span>` : `<span>${esc(valueText(ws, first, prop, { language: L() }))}</span>`; }
        const names = orderedProps(db).filter((p) => p.id !== prop.id);
        return `<div class="pop-head">${esc(t('formula.expression'))}</div>
          <textarea class="db-formula" data-focus-key="formula" rows="4" spellcheck="false" placeholder='prop("${esc(t('formula.example'))}") * 2'>${esc(prop.expression ?? '')}</textarea>
          <div class="db-formula-preview">${icon('propFormula', 'icon tiny')}<b>${esc(t('formula.preview'))}</b> ${preview || `<span class="db-muted">${esc(t('formula.noRows'))}</span>`}${previewError ? `<span class="db-error-text">${esc(previewError)}</span>` : ''}</div>
          <div class="pop-head">${esc(t('formula.properties'))}</div><div class="db-chips">${names.map((p) => `<button class="db-chip-btn" data-pop="insert" data-insert='prop("${esc(p.name)}")'>${icon(typeIcon(p.type), 'icon tiny')}${esc(p.name)}</button>`).join('')}</div>
          <div class="pop-head">${esc(t('formula.functions'))}</div><div class="db-chips scroll">${Object.keys(FUNCTIONS).concat(['let', 'lets', 'map', 'filter', 'find', 'findIndex', 'some', 'every']).map((f) => `<button class="db-chip-btn mono" data-pop="insert" data-insert="${f}()">${esc(f)}</button>`).join('')}</div>${display}`;
      }
      case 'relation': {
        const dbs = ws.databases();
        const target = ws.page(prop.databaseId);
        return row('dbFull', t('relation.target'), sel('databaseId', [['', t('relation.choose')], ...dbs.map((d) => [d.id, d.title || untitled()])], prop.databaseId ?? ''))
          + (target ? `<label class="pop-toggle"><span>${icon('propRelation', 'icon tiny')}${esc(t(target.id === dbId ? 'relation.twoWaySelf' : 'relation.twoWay', { name: target.title || untitled() }))}</span><input type="checkbox" data-prop-toggle="twoWay" ${prop.twoWay ? 'checked' : ''} /></label>` : '')
          + (prop.twoWay && prop.relatedPropId && target?.database?.properties[prop.relatedPropId] ? `<div class="pop-note">${icon('propRelation', 'icon tiny')}${esc(t('relation.pairedWith', { name: target.database.properties[prop.relatedPropId].name }))}</div>` : '')
          + row('filter', t('relation.limit'), sel('limit', [['', t('relation.noLimit')], ['1', t('relation.onePage')]], prop.limit ?? ''));
      }
      case 'rollup': {
        const relations = orderedProps(db).filter((p) => p.type === 'relation');
        const rel = db.database.properties[prop.relationProp];
        const target = rel ? ws.page(rel.databaseId) : null;
        return row('propRelation', t('rollup.relation'), sel('relationProp', [['', t('relation.choose')], ...relations.map((p) => [p.id, p.name])], prop.relationProp ?? ''))
          + row('propText', t('rollup.property'), sel('targetProp', target ? orderedProps(target).map((p) => [p.id, p.name]) : [['title', t('prop.titleName')]], prop.targetProp ?? 'title'))
          + row('calcSum', t('rollup.calculate'), sel('fn', ROLLUP_FUNCTIONS.map((f) => [f, t(`calc.${f}`)]), prop.fn ?? 'show_original'))
          + (['sum', 'average', 'median', 'min', 'max', 'range', 'count_all', 'count_values', 'count_unique', 'count_empty', 'count_not_empty'].includes(prop.fn) ? row('chartBar', t('prop.numberDisplay'), sel('display', NUMBER_DISPLAYS.map((f) => [f, t(`prop.display.${f}`)]), prop.display ?? 'number'))
            + (prop.display && prop.display !== 'number' ? row('flag', t('prop.max'), `<input type="number" class="db-input small" data-prop-set="max" value="${esc(prop.max ?? 100)}" />`) : '') : '');
      }
      default: return '';
    }
  };
  const html = () => {
    const prop = get();
    const db = ws.page(dbId);
    if (!prop) return '';
    const action = (id, glyph, label, extra = '') => `<div class="pop-item ${extra}" data-act="${id}">${icon(glyph, 'icon tiny')}<span>${esc(label)}</span></div>`;
    const a = actions ?? {};
    return `<div class="db-form db-prop-edit">
      <div class="db-edit-row"><span class="db-prop-glyph">${icon(typeIcon(prop.type))}</span><input type="text" class="db-input" data-focus-key="pname" value="${esc(prop.name)}" ${locked() ? 'disabled' : ''} /></div>
      ${prop.type === 'title' ? '' : `<div class="pop-item" data-pop="type" ${locked() ? 'aria-disabled="true"' : ''}>${icon('turnInto', 'icon tiny')}<span>${esc(t('prop.type'))}</span><span class="grow"></span><span class="db-muted">${esc(typeLabel(prop.type))}</span>${icon('chevronRight', 'icon tiny')}</div>`}
      ${locked() ? `<div class="pop-note">${icon('lockOn', 'icon tiny')}${esc(t('db.lockedNote'))}</div>` : settings(prop, db)}
      <div class="pop-sep"></div>
      ${a.filter ? action('filter', 'filter', t('prop.filterBy')) : ''}
      ${a.sortAsc ? action('sortAsc', 'sortAsc', t('sort.asc')) : ''}
      ${a.sortDesc ? action('sortDesc', 'sortDesc', t('sort.desc')) : ''}
      ${a.hide && prop.type !== 'title' ? action('hide', 'hideProp', t('prop.hideInView')) : ''}
      ${a.wrap ? action('wrap', 'wrapText', a.wrapOn ? t('view.unwrap') : t('view.wrap')) : ''}
      ${a.insertLeft && !locked() ? action('insertLeft', 'insertLeft', t('prop.insertLeft')) : ''}
      ${a.insertRight && !locked() ? action('insertRight', 'insertRight', t('prop.insertRight')) : ''}
      ${prop.type !== 'title' && !locked() ? action('duplicate', 'duplicate', t('prop.duplicate')) + action('delete', 'trash', t('prop.delete'), 'danger') : ''}
    </div>`;
  };
  const set = (key, raw) => editSchema(app, dbId, (db) => {
    const prop = db.properties[propId];
    if (key === 'precision') prop.precision = raw === '' ? null : Number(raw);
    else if (key === 'max') prop.max = Math.max(1, Number(raw) || 100);
    else if (key === 'limit') prop.limit = raw === '' ? null : Number(raw);
    else if (key === 'databaseId') { prop.databaseId = raw || null; prop.twoWay = false; prop.relatedPropId = null; }
    else prop[key] = raw;
  }, 'db.op.editProperty');
  const pop = openPopover({
    anchor, nested, className: 'db-menu-popover db-prop-popover', width: 300, html: html(), focus: '[data-focus-key="pname"]',
    onChange: (target, e, p) => {
      const prop = get();
      if (!prop) return;
      if (target.dataset.focusKey === 'pname') {
        const name = target.value.trim();
        if (!name || name === prop.name) return;
        const old = prop.name;
        editSchema(app, dbId, (db) => {
          db.properties[propId].name = name;
          // Formulas that read the property follow the new name.
          for (const other of Object.values(db.properties)) if (other.type === 'formula') other.expression = renameProp(other.expression, old, name);
        }, 'db.op.renameProperty');
      } else if (target.dataset.propSet) {
        if (target.dataset.propSet === 'databaseId' && prop.relatedPropId) setTwoWay(app, dbId, propId, false);
        set(target.dataset.propSet, target.value);
        p.update(html());
      } else if (target.dataset.propToggle === 'twoWay') { setTwoWay(app, dbId, propId, target.checked); p.update(html()); }
    },
    onInput: (target, e, p) => {
      if (target.dataset.focusKey === 'formula') {
        editSchema(app, dbId, (db) => { db.properties[propId].expression = target.value; }, 'db.op.editFormula', `formula:${propId}`);
        clearTimeout(pop.previewTimer);
        pop.previewTimer = setTimeout(() => p.update(html()), 250);
      }
    },
    onKey: (event, p) => {
      if (event.key === 'Enter' && event.target.matches('input[data-focus-key="pname"]')) { event.target.dispatchEvent(new Event('change', { bubbles: true })); p.close(); return true; }
      if (event.key === 'Enter' && event.target.matches('input[data-focus-key="newopt"]')) { p.el.querySelector('[data-pop="addopt"]')?.click(); return true; }
      return false;
    },
    onClick: async (target, event, p) => {
      if (target.dataset.insert) {
        const area = p.el.querySelector('.db-formula');
        const at = area.selectionStart ?? area.value.length;
        const text = target.dataset.insert;
        area.value = area.value.slice(0, at) + text + area.value.slice(area.selectionEnd ?? at);
        area.focus();
        const caret = text.endsWith('()') ? at + text.length - 1 : at + text.length;
        area.setSelectionRange(caret, caret);
        area.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
      const prop = get();
      if (target.dataset.pop === 'type' && !locked()) {
        typePicker(rectOf(target), (type) => {
          if (type === prop.type) return;
          app.ws.change('db.op.changeType', () => {
            const db = app.ws.touch(dbId);
            const next = convertValues(app.ws, db, prop, type, L());
            if (type === 'relation') next.databaseId = dbId;
            if (type === 'formula') next.expression = '';
          });
          p.update(html());
        }, { nested: true, current: prop.type });
        return;
      }
      if (target.dataset.pop === 'optmenu') { if (event.target.closest('[data-opt-drag]')) return; optionMenu(app, dbId, propId, target.dataset.opt, rectOf(target), () => p.update(html())); return; }
      if (target.dataset.pop === 'btn-actions') { buttonActionsPopover(app, dbId, propId, rectOf(target)); return; }
      if (target.dataset.pop === 'rename-group' && !locked()) {
        const g = target.dataset.group;
        const name = await app.prompt({ title: t('prop.renameGroup'), label: t('prop.statusGroupLabel'), value: statusGroupName(prop, g), icon: 'edit' });
        if (name != null) editSchema(app, dbId, (db) => { const pr = db.properties[propId]; pr.groupNames = { ...(pr.groupNames ?? {}), [g]: name.trim() }; if (!name.trim()) delete pr.groupNames[g]; }, 'db.op.editOption');
        p.update(html());
        return;
      }
      if (target.dataset.pop === 'addopt-group' && !locked()) {
        const g = target.dataset.group;
        const name = await app.prompt({ title: t('prop.addOptionIn', { name: statusGroupName(prop, g) }), label: t('prop.optionName'), value: '', icon: 'plus' });
        if (name?.trim()) editSchema(app, dbId, (db) => { const pr = db.properties[propId]; if (!pr.options.some((o) => o.name === name.trim())) pr.options.push(option(name.trim(), null, { group: g })); }, 'db.op.addOption');
        p.update(html());
        return;
      }
      if (target.dataset.pop === 'addopt') {
        const input = p.el.querySelector('[data-focus-key="newopt"]');
        const name = input.value.trim();
        if (!name) return;
        editSchema(app, dbId, (db) => { const pr = db.properties[propId]; if (!pr.options.some((o) => o.name === name)) pr.options.push(option(name, null, pr.type === 'status' ? { group: 'todo' } : {})); }, 'db.op.addOption');
        p.update(html());
        p.el.querySelector('[data-focus-key="newopt"]')?.focus();
        return;
      }
      const act = target.dataset.act;
      if (!act) return;
      p.close('action');
      if (act === 'duplicate') duplicateProperty(app, dbId, propId);
      else if (act === 'delete') await deleteProperty(app, dbId, propId);
      else actions?.[act]?.(propId);
    },
    onClose: () => onClose?.(),
  });
  // Drag an option to reorder it (for a status: also into another group).
  pop.el.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('[data-opt-drag]');
    if (!handle || locked()) return;
    event.preventDefault();
    event.stopPropagation();
    const optId = handle.dataset.optDrag;
    let drop = null;
    const clear = () => { for (const m of pop.el.querySelectorAll('.drop-before, .drop-after, .drop-into')) m.classList.remove('drop-before', 'drop-after', 'drop-into'); };
    pointerDrag(event, {
      threshold: 3,
      move: (dx, dy, e) => {
        clear();
        drop = null;
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const other = under?.closest('[data-opt]');
        const group = under?.closest('[data-status-group]');
        if (other && pop.el.contains(other) && other.dataset.opt !== optId) {
          const r = other.getBoundingClientRect();
          const after = e.clientY > r.top + r.height / 2;
          other.classList.add(after ? 'drop-after' : 'drop-before');
          drop = { id: other.dataset.opt, after, group: other.closest('[data-status-group]')?.dataset.statusGroup ?? null };
        } else if (group && pop.el.contains(group)) { group.classList.add('drop-into'); drop = { id: null, group: group.dataset.statusGroup }; }
      },
      end: (e, moved) => {
        clear();
        if (!moved || !drop) return;
        editSchema(app, dbId, (db) => {
          const pr = db.properties[propId];
          const at = pr.options.findIndex((o) => o.id === optId);
          if (at < 0) return;
          const [o] = pr.options.splice(at, 1);
          if (pr.type === 'status' && drop.group) o.group = drop.group;
          let to = drop.id ? pr.options.findIndex((x) => x.id === drop.id) + (drop.after ? 1 : 0) : -1;
          if (to < 0) { const last = pr.options.map((x) => x.group ?? 'todo').lastIndexOf(o.group ?? 'todo'); to = last < 0 ? pr.options.length : last + 1; }
          pr.options.splice(to, 0, o);
        }, 'db.op.moveOption');
        pop.update(html());
      },
    });
  });
  return pop;
}

/** The value of a cell as text to copy. */
export const copyTextOf = (app, row, prop) => valueText(app.ws, row, prop, { language: L() });

export { COMPUTED_TYPES, parseDate };
