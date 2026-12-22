// Side and bottom panels of the sheet, slide and PDF editors: the same look as the word processor's
// navigator and inspector (panel title with tab buttons and the fold button, sections of rows).
// Fields carry data-f="key" (a change goes to the kind's onField), buttons data-act="name".
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

export const row = (glyph, label, control, tip = '') => `<div class="insp-row" ${tip ? `title="${escapeHtml(tip)}"` : ''}><span class="insp-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="insp-control">${control}</span></div>`;
export const num = (key, value, min, max, step, unit = '') => `<input type="number" data-f="${key}" value="${Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) / 100 : ''}" min="${min}" max="${max}" step="${step}" ${unit ? `data-unit="${escapeHtml(unit)}"` : ''}/>`;
export const text = (key, value, placeholder = '') => `<input type="text" data-f="${key}" value="${escapeHtml(value ?? '')}" placeholder="${escapeHtml(placeholder)}" spellcheck="false"/>`;
export const area = (key, value, placeholder = '', rows = 4) => `<textarea data-f="${key}" rows="${rows}" placeholder="${escapeHtml(placeholder)}" spellcheck="false">${escapeHtml(value ?? '')}</textarea>`;
export const select = (key, value, options, glyph = '') => `<select data-f="${key}" ${glyph ? `data-icon="${glyph}"` : ''}>${options.map(([v, label, ic]) => `<option value="${escapeHtml(v)}" ${String(v) === String(value) ? 'selected' : ''} ${ic ? `data-icon="${ic}"` : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
export const color = (key, value, fallback = '#000000', clearable = true) => `<span class="insp-color ${value ? '' : 'empty'}"><input type="color" data-f="${key}" value="${/^#[0-9a-f]{6}$/i.test(value ?? '') ? value : fallback}"/><code>${escapeHtml(value || t('color.none'))}</code>${clearable && value ? `<button type="button" class="icon-button" data-act="clear:${key}" title="${escapeHtml(t('color.clear'))}" aria-label="${escapeHtml(t('color.clear'))}">${icon('close')}</button>` : ''}</span>`;
export const toggle = (key, on) => `<label class="switch-wrap"><input type="checkbox" data-f="${key}" ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
export const seg = (key, value, options) => `<span class="segmented insp-seg">${options.map(([v, glyph, label]) => `<button type="button" class="segment ${String(value) === String(v) ? 'active' : ''}" data-seg="${key}" data-value="${escapeHtml(v)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" aria-pressed="${String(value) === String(v)}">${icon(glyph)}</button>`).join('')}</span>`;
export const section = (glyph, title, body, cls = '') => `<section class="insp-section ${cls}"><h3>${icon(glyph)}<span>${escapeHtml(title)}</span></h3>${body}</section>`;
/** Command buttons with icon and label (two to a line), or icons only. */
export const buttons = (list, { compact = false } = {}) => compact
  ? `<div class="insp-buttons compact">${list.map(([cmd, glyph, label]) => `<button type="button" class="icon-button insp-cmd" data-command="${cmd}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`).join('')}</div>`
  : `<div class="insp-buttons">${list.map(([cmd, glyph, label]) => `<button type="button" class="insp-cmd insp-button" data-command="${cmd}" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`).join('')}</div>`;
export const actions = (list) => `<div class="insp-buttons">${list.map(([act, glyph, label]) => `<button type="button" class="insp-cmd insp-button" data-act="${act}" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`).join('')}</div>`;
export const empty = (glyph, message) => `<div class="panel-empty">${icon(glyph)}<span>${escapeHtml(message)}</span></div>`;

/**
 * A side panel: { side: 'left'|'right', open, tabs: [[id, glyph, label]], tab, body, glyph }.
 * Folded, it is a 40 px rail of tab buttons.
 */
export function sidePanel({ side, open, tabs, tab, body, glyph }) {
  if (!open) {
    return `<div class="panel-rail-thin"><button class="icon-button panel-fold" data-panel-open="${side}:${tab}" title="${escapeHtml(t('tip.unfoldPanel'))}" aria-label="${escapeHtml(t('tip.unfoldPanel'))}">${icon(glyph)}</button><span class="rail-sep" aria-hidden="true"></span>${tabs.map(([id, g, label]) => `<button class="icon-button" data-panel-open="${side}:${id}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(g)}</button>`).join('')}</div>`;
  }
  const current = tabs.find(([id]) => id === tab) ?? tabs[0];
  return `<div class="panel-title side-title" title="${escapeHtml(current[2])}">${icon(current[1])}<span class="panel-name">${escapeHtml(t(side === 'left' ? 'panel.leftName' : 'panel.rightName'))}</span>
    <span class="panel-tabs" role="tablist">${tabs.map(([id, g, label]) => `<button class="panel-tab ${current[0] === id ? 'active' : ''}" data-panel-tab="${side}:${id}" role="tab" aria-selected="${current[0] === id}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(g)}</button>`).join('')}</span>
    <button class="icon-button panel-fold" data-panel-fold="${side}" title="${escapeHtml(t('tip.foldPanel'))}" aria-label="${escapeHtml(t('tip.foldPanel'))}">${icon(glyph)}</button></div>
    <div class="panel-body insp-body">${body}</div>`;
}

/** The bottom panel: a tab strip (always visible) and, when open, the body. */
export function bottomPanel({ open, tabs, tab, body }) {
  const current = tabs.find(([id]) => id === tab) ?? tabs[0];
  const fold = `<button class="icon-button panel-fold" data-panel-fold="bottom" title="${escapeHtml(t(open ? 'tip.foldPanel' : 'tip.unfoldPanel'))}" aria-label="${escapeHtml(t(open ? 'tip.foldPanel' : 'tip.unfoldPanel'))}">${icon('bottomPanel')}</button>`;
  const head = `<div class="panel-header panel-tabbar ${open ? '' : 'folded'}"><span class="ptabs" role="tablist">${tabs.map(([id, g, label, count]) => `<button class="ptab ${open && current[0] === id ? 'active' : ''}" data-panel-tab="bottom:${id}" role="tab" aria-selected="${open && current[0] === id}" title="${escapeHtml(label)}">${icon(g)}<span class="ptab-name">${escapeHtml(label)}</span>${count ? `<i class="ptab-count">${count}</i>` : ''}</button>`).join('')}</span><span class="ptab-extra">${fold}</span></div>`;
  return open ? `${head}<div class="panel-body bottom-body">${body}</div>` : head;
}

export const bottomEmpty = (message) => `<div class="panel-empty bottom-empty">${icon('info')}<span>${escapeHtml(message)}</span></div>`;
