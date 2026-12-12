// The sheet tabs of one file (a workbook): a strip of tabs under the data, a "+" for a new sheet and "<" ">" to
// scroll a long strip. Shared by the main window's data panel (views/chartview.js) and the data window (sheet.js).
// Clicking a tab shows that sheet (with its own chart); double-click renames; right-click opens the sheet's menu.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';

/** The bar's inside: `sheets` = { names: [...], active: index }. */
export function sheetTabsHtml(sheets, t) {
  const names = sheets?.names ?? [];
  const active = sheets?.active ?? 0;
  const colors = sheets?.colors ?? [];
  const hidden = sheets?.hidden ?? [];
  const tabs = names.map((name, i) => (hidden[i] ? '' : `<button type="button" class="sheet-tab ${i === active ? 'active' : ''} ${colors[i] ? 'colored' : ''}" role="tab" aria-selected="${i === active}" data-sheet-tab="${i}" title="${escapeHtml(t('sheets.tabTip', { name }))}"${colors[i] ? ` style="--tab-color:${escapeHtml(colors[i])}"` : ''}>${icon('sheetWindow')}<span>${escapeHtml(name)}</span></button>`)).join('');
  return `<button type="button" class="sheet-tabs-scroll" data-sheet-scroll="-1" title="${escapeHtml(t('tabs.left'))}" aria-label="${escapeHtml(t('tabs.left'))}">${icon('chevronLeft')}</button>`
    + `<button type="button" class="sheet-tabs-scroll" data-sheet-scroll="1" title="${escapeHtml(t('tabs.right'))}" aria-label="${escapeHtml(t('tabs.right'))}">${icon('chevronRight')}</button>`
    + `<div class="sheet-tabs-strip" role="tablist" aria-label="${escapeHtml(t('sheets.title'))}">${tabs}</div>`
    + `<button type="button" class="sheet-tab-add" data-sheet-add title="${escapeHtml(t('sheets.add'))}" aria-label="${escapeHtml(t('sheets.add'))}">${icon('plus')}</button>`
    + `<span class="sheet-tabs-count">${escapeHtml(t('sheets.count', { n: names.slice(0, active + 1).filter((_, i) => !hidden[i]).length, total: names.length - hidden.filter(Boolean).length }))}</span>`;
}

/** Shows the bar in `host` and keeps the active tab in view. */
export function renderSheetTabs(host, sheets, t) {
  if (!host) return;
  const key = JSON.stringify(sheets ?? null);
  if (host.dataset.key !== key) { host.innerHTML = sheetTabsHtml(sheets, t); host.dataset.key = key; }
  host.querySelector('.sheet-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/**
 * Clicks, double-clicks, right-clicks and the wheel on the bar. `on`: { select(i), rename(i), menu(event, i), add() }.
 */
export function bindSheetTabs(host, on) {
  host.addEventListener('click', (event) => {
    const scroll = event.target.closest('[data-sheet-scroll]');
    if (scroll) { host.querySelector('.sheet-tabs-strip')?.scrollBy({ left: Number(scroll.dataset.sheetScroll) * 160, behavior: 'smooth' }); return; }
    if (event.target.closest('[data-sheet-add]')) { on.add(); return; }
    const tab = event.target.closest('[data-sheet-tab]');
    if (tab) on.select(Number(tab.dataset.sheetTab));
  });
  host.addEventListener('dblclick', (event) => {
    const tab = event.target.closest('[data-sheet-tab]');
    if (tab) { event.preventDefault(); on.rename(Number(tab.dataset.sheetTab)); }
  });
  host.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const tab = event.target.closest('[data-sheet-tab]');
    on.menu(event, tab ? Number(tab.dataset.sheetTab) : null);
  });
  host.addEventListener('wheel', (event) => {
    const strip = host.querySelector('.sheet-tabs-strip');
    if (!strip || strip.scrollWidth <= strip.clientWidth) return;
    event.preventDefault();
    strip.scrollLeft += event.deltaY || event.deltaX;
  }, { passive: false });
}
