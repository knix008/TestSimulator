// The sheet tabs of one file (a workbook): a strip of tabs under the data, a "+" for a new sheet and "<" ">" to
// scroll a long strip. Shared by the main window's data panel (views/chartview.js) and the data window (sheet.js).
// Clicking a tab shows that sheet (with its own chart); double-click renames; right-click opens the sheet's menu;
// dragging a tab moves the sheet (with Ctrl held, a copy of it), a line showing where it goes.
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

/** The place among the tabs (0 = before the first … n = after the last) at a point's x: by the tabs' middles. */
export function tabSlotAt(host, clientX) {
  const tabs = [...host.querySelectorAll('[data-sheet-tab]')];
  for (const tab of tabs) { const b = tab.getBoundingClientRect(); if (clientX < b.left + b.width / 2) return Number(tab.dataset.sheetTab); }
  return tabs.length ? Number(tabs[tabs.length - 1].dataset.sheetTab) + 1 : 0;
}

/**
 * Clicks, double-clicks, right-clicks, drags and the wheel on the bar. `on`: { select(i), rename(i), menu(event, i),
 * add(), move?(i, slot, copy) }.
 */
export function bindSheetTabs(host, on) {
  let dragged = false;
  if (on.move) {
    host.addEventListener('pointerdown', (event) => {
      const tab = event.button === 0 && event.target.closest('[data-sheet-tab]');
      if (!tab) return;
      const i = Number(tab.dataset.sheetTab);
      const x0 = event.clientX;
      const y0 = event.clientY;
      let line = null;
      let copy = false;
      let lastX = x0;
      const show = (e) => {
        copy = e.ctrlKey || e.metaKey;
        lastX = e.clientX;
        const slot = tabSlotAt(host, e.clientX);
        const tabs = [...host.querySelectorAll('[data-sheet-tab]')];
        const at = tabs.find((x) => Number(x.dataset.sheetTab) >= slot);
        const hb = host.getBoundingClientRect();
        const b = (at ?? tabs[tabs.length - 1]).getBoundingClientRect();
        if (!line) { line = document.createElement('div'); line.className = 'sheet-tab-drop'; host.append(line); host.classList.add('tab-dragging'); }
        line.style.left = `${(at ? b.left : b.right) - hb.left - 1}px`;
        host.classList.toggle('tab-copying', copy);
        host.dataset.dropSlot = String(slot);
      };
      const move = (e) => {
        if (!line && Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return;
        show(e);
      };
      const key = (e) => { if (line && (e.key === 'Control' || e.key === 'Meta')) show({ clientX: lastX, ctrlKey: e.type === 'keydown', metaKey: false }); if (e.key === 'Escape') finish(null); };
      const finish = (e) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('keydown', key);
        window.removeEventListener('keyup', key);
        if (!line) return;
        const slot = Number(host.dataset.dropSlot);
        line.remove(); line = null;
        host.classList.remove('tab-dragging', 'tab-copying');
        delete host.dataset.dropSlot;
        dragged = true;
        setTimeout(() => { dragged = false; }, 0);
        if (e && (copy || (slot !== i && slot !== i + 1))) on.move(i, slot, copy);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', finish);
      window.addEventListener('keydown', key);
      window.addEventListener('keyup', key);
    });
  }
  host.addEventListener('click', (event) => {
    if (dragged) { dragged = false; return; }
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
