// Context menus of the left, right and bottom panels (user rule 2026-12-03: every part of the main
// window has a proper right-click menu, never none and never the system's).
//
// Parts with a menu of their own (slide thumbnails, Outline, Image Library, animation rows, sections …)
// keep it: their handler runs first and marks the event (preventDefault / stopPropagation). Everything
// else in a panel gets one of these:
//   · in a text field (a box of the Task Pane, the speaker notes, a search box): Cut · Copy · Paste ·
//     Select All for that field — not the slide commands of the same names;
//   · anywhere else: the tabs of that part of the panel (the shown one ticked), a few commands that
//     belong there, and showing / hiding the panel.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { icon } from './uiIcons.js';
import { item } from './commands.js';

const SEP = { separator: true };
const FIELD = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=button]):not([type=file]), textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

/** Cut / Copy / Paste / Select All on one text field. */
export function fieldMenu(field) {
  const isInput = field.matches('input, textarea');
  const readOnly = isInput ? (field.readOnly || field.disabled) : false;
  const selected = isInput ? field.selectionStart !== field.selectionEnd : !(window.getSelection()?.isCollapsed ?? true);
  const keep = () => { try { field.focus({ preventScroll: true }); } catch { /* */ } };
  const exec = (cmd) => { keep(); try { document.execCommand(cmd); } catch { /* */ } };
  return [
    { label: t('cmd.cut'), icon: icon('cut'), disabled: readOnly || !selected, action: () => exec('cut') },
    { label: t('cmd.copy'), icon: icon('copy'), disabled: !selected, action: () => exec('copy') },
    { label: t('cmd.paste'), icon: icon('paste'), disabled: readOnly, action: async () => {
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch { /* no permission: the browser's own paste */ }
      keep();
      if (text) document.execCommand('insertText', false, text); else document.execCommand('paste');
    } },
    SEP,
    { label: t('cmd.selectAll'), icon: icon('selectAll'), action: () => {
      keep();
      if (isInput) field.select();
      else { const r = document.createRange(); r.selectNodeContents(field); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }
    } },
  ];
}

/** A tab's name: its label, not the text inside its icon (the Review icon draws ABC). */
export const tabName = (b) => ([...b.children].find((c) => c.tagName === 'SPAN' && !c.classList.contains('tab-ico') && !c.classList.contains('rail-ico'))?.textContent || b.title || b.textContent).trim();

/** The tabs of the part of a panel the click was in (its own tab list), as menu rows. */
function tabRows(target, panel) {
  const part = target.closest('.stack-section') || panel;
  const list = part.querySelector('[role="tablist"]');
  if (!list) return [];
  return [...list.querySelectorAll('[role="tab"]')].filter((b) => !b.hidden).map((b) => ({
    label: tabName(b),
    icon: b.querySelector('.tab-ico')?.innerHTML || '',
    checked: b.classList.contains('active') || b.getAttribute('aria-selected') === 'true',
    action: () => b.click(),
  }));
}

/** Commands that belong to where the click was. */
function placeRows(panelId, target) {
  const doc = !!store.doc;
  const sel = doc && store.selection.length > 0;
  if (panelId === 'left-panel') return doc ? [item('newSlide'), item('duplicateSlide'), item('reuseSlides')] : [];
  if (panelId === 'right-panel') {
    if (!doc) return [item('settings')];
    return [sel ? item('copyStyle') : null, sel ? item('pasteStyle') : null, sel ? item('addAnim') : item('background'), item('selectionPane')].filter(Boolean);
  }
  if (panelId === 'bottom-panel') {
    const tab = target.closest('#bottom-panel')?.querySelector('#bottom-tabs .panel-tab.active')?.dataset.tab;
    if (!doc) return [];
    if (tab === 'comments') return [item('comment')];
    if (tab === 'notes') return [item('viewNotes')];
    return [];
  }
  return [];
}

const TOGGLE = { 'left-panel': 'panelLeft', 'right-panel': 'panelRight', 'bottom-panel': 'panelBottom' };

/** The menu for a right-click at `target` inside one of the panels. */
export function panelMenu(panel, target) {
  const tabs = tabRows(target, panel);
  const place = placeRows(panel.id, target);
  const rows = [];
  if (tabs.length) rows.push(...tabs, SEP);
  if (place.length) rows.push(...place, SEP);
  rows.push(item(TOGGLE[panel.id]));
  return rows.filter(Boolean);
}

let wired = false;
export function initPanelMenus() {
  if (wired) return;
  wired = true;
  for (const id of Object.keys(TOGGLE)) {
    const panel = document.getElementById(id);
    if (!panel) continue;
    panel.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented) return;   // a part with its own menu already showed it
      e.preventDefault();
      const field = e.target.closest?.(FIELD);
      const items = field && panel.contains(field) ? fieldMenu(field) : panelMenu(panel, e.target);
      window.ContextMenu?.show(e.clientX, e.clientY, items);
    });
  }
}
