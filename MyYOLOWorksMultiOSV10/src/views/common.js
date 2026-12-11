// Pieces the work views share: the bar of buttons at the top of a view, form rows, number formats.
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

/** A button of a view's bar: data-act names what it does. */
export const actButton = (act, glyph, label, { tip = '', primary = false, disabled = false, pressed = null, value = '', cls = '', labeled = true } = {}) => `<button type="button" class="view-button ${primary ? 'primary' : ''} ${pressed ? 'active' : ''} ${cls}" data-act="${act}" ${value !== '' ? `data-value="${escapeHtml(String(value))}"` : ''} title="${escapeHtml(tip || label)}" aria-label="${escapeHtml(label)}" ${pressed !== null ? `aria-pressed="${Boolean(pressed)}"` : ''} ${disabled ? 'disabled' : ''}>${icon(glyph)}${labeled ? `<span>${escapeHtml(label)}</span>` : ''}</button>`;

/** A button of a view's bar that opens a short list of related choices (the view's act opens it). */
export const menuButton = (act, glyph, label, options = {}) => actButton(act, glyph, label, { ...options, cls: `${options.cls ?? ''} has-menu` })
  .replace('<button ', '<button aria-haspopup="true" ')
  .replace(/<\/button>$/, `${icon('chevronDown', 'icon tiny')}</button>`);

/** The bar on top of a view: groups of buttons, separated. */
export const viewBar = (groups, right = '') => `<div class="view-bar">${groups.filter(Boolean).map((g) => `<div class="view-group">${g}</div>`).join('<span class="view-sep" aria-hidden="true"></span>')}<span class="grow"></span>${right}</div>`;

/** A labelled form row: the label on the left column, the control on the right. A drop-down with no
 *  icon of its own shows the row's (instead of the drop-down's plain dot). */
export const formRow = (glyph, label, control, tip = '') => {
  const shown = /^<select (?![^>]*data-icon=)/.test(control) ? control.replace('<select ', `<select data-icon="${glyph}" `) : control;
  return `<label class="form-row" title="${escapeHtml(tip || label)}"><span class="form-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="form-control">${shown}</span></label>`;
};

export const numberInput = (key, value, { min = 0, max = 100, step = 1, width = '' } = {}) => `<input type="number" class="num-input" data-setting="${key}" value="${escapeHtml(String(value))}" min="${min}" max="${max}" step="${step}" ${width ? `style="width:${width}"` : ''} />`;

export const checkInput = (key, checked) => `<input type="checkbox" class="switch" data-setting="${key}" ${checked ? 'checked' : ''} />`;

export const selectInput = (key, options, current, { glyph = '' } = {}) => `<select data-setting="${key}" ${glyph ? `data-icon="${glyph}"` : ''}>${options.map(([value, label]) => `<option value="${escapeHtml(String(value))}" ${String(value) === String(current) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;

/** A slider with its value beside it. */
export const rangeInput = (key, value, { min = 0, max = 1, step = 0.01, digits = 2 } = {}) => `<span class="range-pair"><input type="range" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}" /><output>${Number(value).toFixed(digits)}</output></span>`;

/** A card of numbers (metrics). */
export const metricCards = (items) => `<div class="metric-cards">${items.map(([label, value, tip = '']) => `<div class="metric-card" title="${escapeHtml(tip || label)}"><span>${escapeHtml(label)}</span><b>${escapeHtml(String(value))}</b></div>`).join('')}</div>`;

/** A message in the middle of an empty view. */
export const emptyState = (glyph, title, text, actions = '') => `<div class="empty-state">${icon(glyph, 'icon big')}<h3>${escapeHtml(title)}</h3><p>${escapeHtml(text)}</p>${actions ? `<div class="empty-actions">${actions}</div>` : ''}</div>`;

/** The note shown where something needs the desktop program (training, export, Python validation). */
export const desktopOnly = (what) => emptyState('desktopApp', t('view.desktopOnlyTitle'), t('view.desktopOnly', { what }));

export const ms = (v) => (v >= 100 ? `${v.toFixed(0)} ms` : `${v.toFixed(1)} ms`);
export const pct = (v) => `${(v * 100).toFixed(1)}%`;
export const f3 = (v) => (Number.isFinite(v) ? v.toFixed(3) : '—');

/** A table: columns [{ key, label, num? , fmt? }], rows of objects. Clicking a row with data-row calls the view. */
export function table(columns, rows, { rowAttr = null, empty = '', cls = '' } = {}) {
  if (!rows.length) return `<div class="table-empty">${escapeHtml(empty || t('view.noRows'))}</div>`;
  return `<div class="table-wrap ${cls}"><table class="data-table"><thead><tr>${columns.map((c) => `<th class="${c.num ? 'num' : ''}">${escapeHtml(c.label)}</th>`).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr ${rowAttr ? rowAttr(r, i) : ''}>${columns.map((c) => `<td class="${c.num ? 'num' : ''}">${c.html ? c.html(r) : escapeHtml(c.fmt ? c.fmt(r[c.key], r) : String(r[c.key] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

/** Waits for the next frame (long loops give the screen a chance to draw). */
export const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
