// A context menu drawn inside the page, for windows that have no menu window of their own (the popup
// windows and the document windows): the look of the main menus, entries from menu-extras.js.
import { icon } from '../icons.js';
import { MENU_EXTRAS } from './menu-extras.js';
import { textEntries } from './context-menus.js';
import * as native from '../platform/native.js';

let current = null;

export function closeInlineMenu() {
  current?.remove();
  current = null;
}

/**
 * Shows `entries` ('-' or { x: '<extra id>', run, disabled }) at the page point (x, y) of `doc`'s window.
 * The menu lives in `host` (default: the body of the document the click happened in).
 */
export function showInlineMenu(x, y, entries, language, doc = document) {
  closeInlineMenu();
  const items = entries.filter(Boolean).filter((e, i, all) => e !== '-' || (i > 0 && i < all.length - 1 && all[i + 1] !== '-'));
  if (!items.length) return null;
  const menu = doc.createElement('div');
  menu.className = 'popup-menu inline-context-menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = items.map((e, i) => {
    if (e === '-') return '<div class="menu-sep" role="separator"></div>';
    const m = MENU_EXTRAS[e.x];
    const label = language === 'ko' ? m.ko : m.en;
    return `<button type="button" class="menu-item" role="menuitem" data-id="custom:${e.x}" data-index="${i}" ${e.disabled ? 'disabled' : ''}><span class="menu-icon">${icon(m.icon)}</span><span class="menu-label">${label.replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;'))}</span><span class="menu-key"></span><span class="menu-check"></span></button>`;
  }).join('');
  Object.assign(menu.style, { position: 'fixed', zIndex: '2147483000', left: '0px', top: '0px', visibility: 'hidden' });
  doc.body.append(menu);
  const win = doc.defaultView;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(2, Math.min(x, win.innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(2, Math.min(y + r.height > win.innerHeight - 4 ? y - r.height : y, win.innerHeight - r.height - 4))}px`;
  menu.style.visibility = '';
  current = menu;
  menu.addEventListener('click', (event) => {
    const button = event.target.closest('.menu-item');
    if (!button || button.disabled) return;
    const entry = items[Number(button.dataset.index)];
    closeInlineMenu();
    entry?.run?.();
  });
  menu.addEventListener('contextmenu', (event) => event.preventDefault());
  const away = (event) => { if (!menu.contains(event.target)) { closeInlineMenu(); off(); } };
  const key = (event) => { if (event.key === 'Escape') { closeInlineMenu(); off(); } };
  const off = () => { doc.removeEventListener('pointerdown', away, true); doc.removeEventListener('keydown', key, true); win.removeEventListener('blur', blur); };
  const blur = () => { closeInlineMenu(); off(); };
  setTimeout(() => { doc.addEventListener('pointerdown', away, true); doc.addEventListener('keydown', key, true); win.addEventListener('blur', blur); }, 0);
  menu.querySelector('.menu-item:not(:disabled)')?.focus({ preventScroll: true });
  return menu;
}

// The clipboard of these windows (the system one; text copied here is kept, should a browser refuse to read it).
let lastCopied = '';
export const clipboard = {
  copyText: async (text) => { lastCopied = String(text ?? ''); await native.clipboardWrite(lastCopied).catch(() => {}); },
  readText: async () => native.clipboardRead().catch(() => lastCopied),
};

/** Cut / copy / paste … for a text box of these windows. */
export function showTextMenu(event, field, language) {
  return showInlineMenu(event.clientX, event.clientY, textEntries(field, clipboard), language, field.ownerDocument);
}

export const TEXT_FIELD = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"], [contenteditable=""]';
