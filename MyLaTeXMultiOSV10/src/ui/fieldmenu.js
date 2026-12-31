// The right-click menu of text fields (in dialogs, panels, tool bars and the dialog windows) and of
// text that is only to be read there: a strip of icon buttons in place of the system's menu.
import { showMenu } from './menu.js';
import { clipboardWrite, desktop, clipboardReadAll } from '../platform/native.js';
import { t } from '../i18n.js';

/** The text on the clipboard: { text }. */
const readClipboard = async () => (desktop ? clipboardReadAll() : { text: await navigator.clipboard.readText() });

const TEXT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number', '']);
export const isTextField = (el) => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type));

/** The chosen part of a field: [from, to], or null where the browser does not say (a number field). */
function rangeOf(el) {
  try { return el.selectionStart === null ? null : [el.selectionStart, el.selectionEnd]; } catch { return null; }
}

/** The same field again after its panel was drawn anew. */
function again(el) {
  if (el.isConnected) return el;
  if (el.id) return document.getElementById(el.id);
  const data = Object.entries(el.dataset)[0];
  if (!data) return null;
  const name = data[0].replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  return [...document.querySelectorAll(`[data-${name}]`)].find((x) => x.dataset[data[0]] === data[1]) ?? null;
}

/** The commands of a field: { id, label, icon, key, disabled, run }. */
export function fieldItems(field) {
  const range = rangeOf(field);
  const whole = range === null;
  const chosen = whole ? Boolean(field.value) : range[1] > range[0];
  const locked = field.readOnly || field.disabled;
  const secret = field.type === 'password';
  const back = () => {
    const el = again(field);
    if (!el) return null;
    el.focus({ preventScroll: true });
    if (range) { try { el.setSelectionRange(range[0], range[1]); } catch { /* a field without a caret */ } }
    else el.select?.();
    return el;
  };
  const textOf = (el) => (range ? el.value.slice(range[0], range[1]) : el.value);
  const act = (fn) => () => { const el = back(); if (el) return fn(el); return undefined; };
  const item = (id, icon, key, disabled, fn) => ({ id, label: t(`field.${id}`), icon, key, disabled, run: act(fn) });
  return [
    item('undo', 'undo', 'Ctrl+Z', locked, () => document.execCommand('undo')),
    item('redo', 'redo', 'Ctrl+Y', locked, () => document.execCommand('redo')),
    item('cut', 'cut', 'Ctrl+X', locked || secret || !chosen, async (el) => { await clipboardWrite(textOf(el), ''); back(); document.execCommand('delete'); }),
    item('copy', 'copy', 'Ctrl+C', secret || !chosen, (el) => clipboardWrite(textOf(el), '')),
    item('paste', 'paste', 'Ctrl+V', locked, async () => {
      const clip = await readClipboard().catch(() => null);
      const el = back();
      if (!el || !clip?.text) return;
      document.execCommand('insertText', false, el instanceof HTMLTextAreaElement ? clip.text : clip.text.replace(/[\r\n]+/g, ' ').trim());
    }),
    item('delete', 'trash', 'Delete', locked || !chosen, () => document.execCommand('delete')),
    item('selectAll', 'selectAll', 'Ctrl+A', !field.value, (el) => el.select()),
  ];
}

/** The commands of text that can only be read. */
function readItems(text, box) {
  return [
    { id: 'copy', label: t('field.copy'), icon: 'copy', key: 'Ctrl+C', run: () => clipboardWrite(text, '') },
    { id: 'selectAll', label: t('field.selectAll'), icon: 'selectAll', run: () => { const r = document.createRange(); r.selectNodeContents(box); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } },
  ];
}

const PANELS = '.side-panel, #bottom-panel, #message-bar, .popup-body, .guide-page';

/** Installs the menu in this window. */
export function installFieldMenu(doc) {
  // Fields: after the editors, some of which have a menu of their own for theirs (a cell being typed in).
  doc.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented) return;
    const el = event.target;
    if (el instanceof HTMLInputElement && !isTextField(el)) { event.preventDefault(); return; }
    if (!isTextField(el)) return;
    event.preventDefault();
    const bar = fieldItems(el);
    showMenu([{ bar, columns: bar.length }], { left: event.clientX, top: event.clientY }, { focus: false });
  });
  // Text of a panel or a dialog that can only be read: before the window's own menus.
  doc.addEventListener('contextmenu', (event) => {
    const el = event.target;
    if (isTextField(el)) return;
    const selection = getSelection();
    const box = el.closest?.(PANELS);
    if (!box || el.closest('[contenteditable="true"]') || selection.isCollapsed || !selection.toString().trim() || !box.contains(selection.anchorNode)) return;
    event.preventDefault();
    event.stopPropagation();
    const bar = readItems(selection.toString(), box);
    showMenu([{ bar, columns: bar.length }], { left: event.clientX, top: event.clientY }, { focus: false });
  }, true);
}
