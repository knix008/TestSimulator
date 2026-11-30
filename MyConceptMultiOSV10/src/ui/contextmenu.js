// Right-click in every window (main, popup windows, document viewer and the frames inside them): the
// system (WebView2 / browser) context menu never shows. Specific surfaces handle their own menus; what
// they leave reaches one listener per document, which asks the window's handler (the main window's
// app.js), and otherwise draws a small menu with icons in the page: cut / copy / paste / select all in
// a text field, copy / select all over selected text, nothing elsewhere.
// The desktop windows also turn the WebView2 menu off (src-tauri lib.rs no_system_menu).
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';

let windowHandler = null;
/** The main window's handler: (event, info) → true when it showed a menu. */
export const setContextMenuHandler = (fn) => { windowHandler = fn; };

const TEXT_INPUT = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="file"]):not([type="image"]), textarea';

/** The text field under the pointer (input, textarea or editable text), or null. */
export function editableAt(target) {
  const el = target?.nodeType === 1 ? target : target?.parentElement;
  if (!el?.closest) return null;
  const field = el.closest(`${TEXT_INPUT}, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]`);
  return field;
}

const readClipboard = () => native.clipboardRead().catch(() => navigator.clipboard?.readText?.() ?? '');
async function writeClipboard(text) {
  try { await native.clipboardWrite(String(text ?? '')); } catch { try { await navigator.clipboard.writeText(String(text ?? '')); } catch { /* no clipboard */ } }
}

/**
 * The text actions for a field, with the selection taken now (the menu may take the focus away):
 * [{ id, label, icon, shortcut, disabled, run }].
 */
export function textEditItems(field, { extra = [] } = {}) {
  const doc = field.ownerDocument;
  const win = doc.defaultView;
  const isInput = field.matches(TEXT_INPUT);
  const readOnly = isInput ? field.readOnly || field.disabled : field.closest('[contenteditable="false"]') !== null && !field.isContentEditable;
  let start = 0;
  let end = 0;
  let range = null;
  let text = '';
  if (isInput) {
    try { start = field.selectionStart ?? 0; end = field.selectionEnd ?? 0; } catch { start = end = 0; }
    text = String(field.value ?? '').slice(start, end);
    if (field.type === 'password') text = '';
  } else {
    const sel = win.getSelection();
    if (sel?.rangeCount && field.contains(sel.anchorNode)) { range = sel.getRangeAt(0).cloneRange(); text = sel.toString(); }
  }
  const restore = () => {
    field.focus({ preventScroll: true });
    if (isInput) { try { field.setSelectionRange(start, end); } catch { /* type without selection */ } } else if (range) { const sel = win.getSelection(); sel.removeAllRanges(); sel.addRange(range); }
  };
  const replace = (value) => {
    restore();
    if (doc.execCommand(value ? 'insertText' : 'delete', false, value)) return;
    if (isInput) { field.setRangeText(value, start, end, 'end'); field.dispatchEvent(new Event('input', { bubbles: true })); }
  };
  const items = [
    { id: 'cut', label: t('action.cut'), icon: 'cut', shortcut: 'Ctrl+X', disabled: readOnly || !text, run: async () => { await writeClipboard(text); replace(''); } },
    { id: 'copy', label: t('action.copy'), icon: 'copy', shortcut: 'Ctrl+C', disabled: !text, run: () => writeClipboard(text) },
    { id: 'paste', label: t('action.paste'), icon: 'paste', shortcut: 'Ctrl+V', disabled: readOnly, run: async () => { const value = await readClipboard(); if (value) replace(String(value)); } },
    { separator: true },
    { id: 'selectAll', label: t('ctx.selectAll'), icon: 'selectAll', shortcut: 'Ctrl+A', run: () => {
      field.focus({ preventScroll: true });
      if (isInput) field.select();
      else { const sel = win.getSelection(); const all = doc.createRange(); all.selectNodeContents(field); sel.removeAllRanges(); sel.addRange(all); }
    } },
    ...extra,
  ];
  // Puts the focus and the selection back (for more actions on the same text).
  items.restore = restore;
  items.text = text;
  return items;
}

/** Copy / select all over selected text that is not in a field (documents, previews, labels). */
export function selectionItems(doc) {
  const text = doc.defaultView.getSelection()?.toString() ?? '';
  return [
    { id: 'copy', label: t('action.copy'), icon: 'copy', shortcut: 'Ctrl+C', disabled: !text, run: () => writeClipboard(text) },
    { id: 'selectAll', label: t('ctx.selectAll'), icon: 'selectAll', shortcut: 'Ctrl+A', run: () => { const body = doc.querySelector('.viewer-doc, main, article') ?? doc.body; const sel = doc.defaultView.getSelection(); const all = doc.createRange(); all.selectNodeContents(body); sel.removeAllRanges(); sel.addRange(all); } },
  ];
}

// ───────────────────────── the in-page menu (popup windows, document viewer)

let openMenu = null;
export function closeDomMenu() { openMenu?.(); openMenu = null; }

/** A small menu with icons at (x, y) of `doc` (the top document of the window). */
export function domMenu(doc, x, y, items) {
  closeDomMenu();
  const list = items.filter(Boolean);
  if (!list.some((i) => !i.separator)) return null;
  const el = doc.createElement('div');
  el.className = 'ctx-menu';
  el.setAttribute('role', 'menu');
  el.innerHTML = list.map((item, i) => (item.separator ? '<div class="ctx-sep" role="separator"></div>'
    : `<button class="ctx-item ${item.danger ? 'danger' : ''}" role="menuitem" data-ctx="${i}" ${item.disabled ? 'disabled' : ''}>${icon(item.icon ?? 'dot')}<span class="ctx-label">${escapeHtml(item.label)}</span>${item.shortcut ? `<kbd>${escapeHtml(item.shortcut)}</kbd>` : ''}</button>`)).join('');
  doc.body.append(el);
  const vw = doc.documentElement.clientWidth;
  const vh = doc.documentElement.clientHeight;
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.max(2, Math.min(x, vw - r.width - 2))}px`;
  el.style.top = `${Math.max(2, y + r.height > vh ? y - r.height : y)}px`;
  const win = doc.defaultView;
  const onDown = (e) => { if (!el.contains(e.target)) close(); };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const buttons = [...el.querySelectorAll('.ctx-item:not([disabled])')];
      const at = buttons.indexOf(doc.activeElement);
      buttons[(at + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }
  };
  const close = () => {
    el.remove();
    doc.removeEventListener('pointerdown', onDown, true);
    doc.removeEventListener('keydown', onKey, true);
    win.removeEventListener('blur', close);
    win.removeEventListener('resize', close);
    if (openMenu === close) openMenu = null;
  };
  el.addEventListener('click', (e) => {
    const button = e.target.closest('[data-ctx]');
    if (!button || button.disabled) return;
    const item = list[Number(button.dataset.ctx)];
    close();
    item?.run?.();
  });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  doc.addEventListener('pointerdown', onDown, true);
  doc.addEventListener('keydown', onKey, true);
  win.addEventListener('blur', close);
  win.addEventListener('resize', close);
  openMenu = close;
  return el;
}

function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** The menu for whatever a right-click left unhandled in `doc` (the window's own menu or the in-page one). */
function fallback(event, hostDoc, offset) {
  const target = event.target;
  const field = editableAt(target);
  if (windowHandler && hostDoc === document && windowHandler(event, { field })) return;
  const { x, y } = offset();
  const doc = target?.ownerDocument ?? document;
  if (field) domMenu(hostDoc, event.clientX + x, event.clientY + y, textEditItems(field));
  else if (doc.defaultView.getSelection()?.toString()) domMenu(hostDoc, event.clientX + x, event.clientY + y, selectionItems(doc));
}

/**
 * Installs the right-click policy on a document. `hostDoc` / `offset` place the in-page menu when the
 * document is a frame inside the window (the document viewer).
 */
export function installContextMenus(doc = document, { hostDoc = doc, offset = () => ({ x: 0, y: 0 }) } = {}) {
  if (!doc || doc.__myconceptContextMenus) return;
  doc.__myconceptContextMenus = true;
  doc.addEventListener('contextmenu', (event) => {
    // A surface that drew its own menu already prevented the default.
    if (event.defaultPrevented) return;
    event.preventDefault();
    fallback(event, hostDoc, offset);
  });
  // Frames of the same origin inside this document (previews, documents) follow the same rule.
  const hook = (frame) => {
    const attach = () => {
      try {
        const inner = frame.contentDocument;
        if (inner && inner !== doc) installContextMenus(inner, { hostDoc, offset: () => { const r = frame.getBoundingClientRect(); const o = offset(); return { x: r.left + o.x, y: r.top + o.y }; } });
      } catch { /* another origin: the desktop window's setting covers it */ }
    };
    attach();
    frame.addEventListener('load', attach);
  };
  const scan = (root) => root.querySelectorAll?.('iframe').forEach((frame) => { if (!frame.__myconceptHooked) { frame.__myconceptHooked = true; hook(frame); } });
  scan(doc);
  new MutationObserver((records) => { for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) { if (n.matches('iframe')) scan(n.parentElement ?? doc); else scan(n); } }).observe(doc.documentElement, { childList: true, subtree: true });
}
