// The theme drop-down of the toolbar, built like MyUMLMaker's theme picker: a small panel with a
// title bar, "System" and "Custom" on top, the dark and light themes in two columns (swatch +
// name + check), and Edit Custom Theme / Random / Close at the bottom. Picking a theme applies
// it at once and the panel stays open, so themes can be compared; Esc, Close, the × or a click
// outside closes it.
import { t } from '../core/i18n.js';
import { settings } from '../core/settings.js';
import { icon } from './uiIcons.js';
import { ui } from './ui.js';
import { CUSTOM_ID, customSwatch } from '../shared/customTheme.js';

export const SYSTEM_ID = 'system';
let panel = null;
let anchorBtn = null;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const isOpen = () => !!panel;

export function closeThemePicker() {
  if (!panel) return;
  panel.remove();
  panel = null;
  document.removeEventListener('pointerdown', onOutside, true);
  document.removeEventListener('keydown', onKey, true);
  window.removeEventListener('resize', place);
  anchorBtn?.classList.remove('is-open');
  anchorBtn = null;
}

function onOutside(e) {
  if (!panel) return;
  if (panel.contains(e.target) || anchorBtn?.contains(e.target)) return;
  closeThemePicker();
}
function onKey(e) {
  if (!panel) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeThemePicker(); anchorBtn?.focus?.(); return; }
  const items = [...panel.querySelectorAll('.tp-item')];
  const i = items.indexOf(document.activeElement);
  if (i < 0 || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 20, ArrowLeft: -20, Home: -999, End: 999 }[e.key];
  items[Math.max(0, Math.min(items.length - 1, i + step))].focus();
}

function itemHtml(id, label, swatch, current) {
  const on = current === id;
  return `<button type="button" class="tp-item${on ? ' active' : ''}" role="radio" aria-checked="${on}" data-theme="${esc(id)}" title="${esc(label)}">`
    + `<span class="tp-swatch">${swatch}</span><span class="tp-name">${esc(label)}</span>${on ? `<span class="tp-check">${icon('check')}</span>` : ''}</button>`;
}

function render() {
  const T = window.Themes;
  const current = settings.get('uiTheme');
  const column = (kind, glyph, title) => {
    const list = T.ofKind(kind);
    return `<div class="tp-column" role="radiogroup" aria-label="${esc(title)}"><h3>${icon(glyph)}<span>${esc(title)} (${list.length})</span></h3>`
      + list.map((th) => itemHtml(th.id, T.label(th.id, t), T.swatchSvg(th.id), current)).join('') + '</div>';
  };
  panel.innerHTML = `<header class="tp-head"><h2>${icon('theme')}<span>${esc(t('theme.pickTitle'))}</span></h2>`
    + `<button type="button" class="tp-x" data-act="close" title="${esc(t('btn.close'))}" aria-label="${esc(t('btn.close'))}">${icon('close')}</button></header>`
    + '<div class="tp-body">'
    + `<div class="tp-top">${itemHtml(SYSTEM_ID, t('theme.system'), icon('monitor'), current)}${itemHtml(CUSTOM_ID, t('theme.custom'), customSwatch(settings.get('customTheme')), current)}</div>`
    + `<div class="tp-columns">${column('dark', 'moon', t('set.darkThemes'))}${column('light', 'sun', t('set.lightThemes'))}</div>`
    + '</div>'
    + '<footer class="tp-foot">'
    + `<button type="button" class="tp-btn" data-act="custom" title="${esc(t('theme.customSettings'))}">${icon('settings')}<span>${esc(t('theme.customSettings'))}</span></button>`
    + `<button type="button" class="tp-btn" data-act="random" title="${esc(t('theme.random'))}">${icon('shuffle')}<span>${esc(t('theme.random'))}</span></button>`
    + '<span class="tp-grow"></span>'
    + `<button type="button" class="tp-btn primary" data-act="close" title="${esc(t('btn.close'))}">${icon('close')}<span>${esc(t('btn.close'))}</span></button>`
    + '</footer>';
}

function place() {
  if (!panel || !anchorBtn) return;
  const r = anchorBtn.getBoundingClientRect();
  const w = panel.offsetWidth, h = panel.offsetHeight;
  const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  const left = Math.max(6, Math.min(r.right - w, vw - w - 6));
  const top = Math.max(6, Math.min(r.bottom + 4, vh - h - 6));
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
}

function pick(id) {
  ui.setUiTheme(id);
  const focusId = document.activeElement?.dataset?.theme;
  render();
  if (focusId) panel.querySelector(`.tp-item[data-theme="${CSS.escape(focusId)}"]`)?.focus();
}

/** Opens the panel under `btn` (toggles when it is already open). */
export function openThemePicker(btn) {
  if (panel) { const same = anchorBtn === btn; closeThemePicker(); if (same) return; }
  anchorBtn = btn;
  btn?.classList.add('is-open');
  panel = document.createElement('div');
  panel.id = 'theme-picker';
  panel.className = 'theme-picker';
  panel.setAttribute('role', 'dialog');
  render();
  document.body.appendChild(panel);
  place();
  panel.addEventListener('click', (e) => {
    const it = e.target.closest('.tp-item');
    if (it) { pick(it.dataset.theme); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close') closeThemePicker();
    else if (act === 'random') {
      const ids = window.Themes.list.map((x) => x.id).filter((x) => x !== settings.get('uiTheme'));
      pick(ids[Math.floor(Math.random() * ids.length)]);
    } else if (act === 'custom') { closeThemePicker(); import('./settingsDialog.js').then((m) => m.openSettings('theme')); }
  });
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', place);
  requestAnimationFrame(() => panel?.querySelector('.tp-item.active')?.focus({ preventScroll: true }));
}
