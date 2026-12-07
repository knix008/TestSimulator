// The program's own right-click menu for text fields (cut, copy, paste, delete, select all) in windows that have
// no menu of their own for them (chart window, popups): the browser's menu is never shown.
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const FIELD = 'input:not([type=checkbox]):not([type=radio]):not([type=color]):not([type=range]):not([type=button]):not([type=submit]), textarea';
let box = null;

/** Runs one text command on a field (also used by the main window's menu). */
export function editField(field, kind) {
  if (!field) return;
  field.focus();
  const a = field.selectionStart ?? 0;
  const b = field.selectionEnd ?? a;
  const put = (text) => {
    field.setRangeText(text, field.selectionStart ?? a, field.selectionEnd ?? b, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  };
  if (kind === 'selectAll') { field.select(); return; }
  const chosen = String(field.value ?? '').slice(a, b);
  if (kind === 'copy' || kind === 'cut') {
    if (chosen) navigator.clipboard?.writeText(chosen).catch(() => {});
    if (kind === 'cut' && !field.readOnly) put('');
    return;
  }
  if (kind === 'delete' && !field.readOnly) { put(''); return; }
  if (kind === 'paste' && !field.readOnly) navigator.clipboard?.readText().then((text) => put(text)).catch(() => {});
}

/** The menu's items for a field: [kind, label key, icon, enabled]. */
export function fieldItems(field) {
  const chosen = (field.selectionEnd ?? 0) > (field.selectionStart ?? 0);
  const editable = !field.readOnly && !field.disabled;
  return [
    ['cut', 'sheet.cmd.textCut', 'cut', editable && chosen],
    ['copy', 'sheet.cmd.textCopy', 'copy', chosen],
    ['paste', 'sheet.cmd.textPaste', 'paste', editable],
    ['delete', 'sheet.cmd.textDelete', 'clear', editable && chosen],
    null,
    ['selectAll', 'sheet.cmd.textSelectAll', 'selectAll', Boolean(field.value)],
  ];
}

export const isTextField = (target) => Boolean(target?.closest?.(FIELD));

function close() {
  box?.remove();
  box = null;
}

function open(field, x, y) {
  close();
  if (!document.getElementById('field-menu-style')) {
    const style = document.createElement('style');
    style.id = 'field-menu-style';
    style.textContent = `.field-menu { position: fixed; z-index: 2147483000; min-width: 170px; padding: 4px; display: flex; flex-direction: column; gap: 1px;
  background: var(--surface, #fff); color: var(--text, #1f2328); border: 1px solid var(--border, #d0d7de); border-radius: 8px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18); font: inherit; font-size: 13px; }
.field-menu button { display: flex; align-items: center; gap: 8px; padding: 5px 10px; border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.field-menu button:hover:not(:disabled) { background: var(--hover, rgba(0, 0, 0, 0.06)); }
.field-menu button:disabled { opacity: 0.4; cursor: default; }
.field-menu .icon { width: 16px; height: 16px; flex: none; }
.field-menu hr { margin: 3px 4px; border: 0; border-top: 1px solid var(--hairline, var(--border, #d0d7de)); }`;
    document.head.append(style);
  }
  box = document.createElement('div');
  box.className = 'field-menu';
  box.setAttribute('role', 'menu');
  box.innerHTML = fieldItems(field).map((item) => (item
    ? `<button type="button" role="menuitem" data-field-cmd="${item[0]}" ${item[3] ? '' : 'disabled'}>${icon(item[2])}<span>${t(item[1])}</span></button>`
    : '<hr />')).join('');
  document.body.append(box);
  const w = box.offsetWidth;
  const h = box.offsetHeight;
  box.style.left = `${Math.max(4, Math.min(x, window.innerWidth - w - 4))}px`;
  box.style.top = `${Math.max(4, y + h > window.innerHeight - 4 ? window.innerHeight - h - 4 : y)}px`;
  // Pressing keeps the field's selection; the command runs on release.
  box.addEventListener('mousedown', (event) => event.preventDefault());
  box.addEventListener('click', (event) => {
    const b = event.target.closest('[data-field-cmd]');
    if (!b || b.disabled) return;
    close();
    editField(field, b.dataset.fieldCmd);
  });
}

let bound = false;
/** Shows the program's menu on text fields of this page. */
export function bindFieldMenu() {
  if (bound) return;
  bound = true;
  document.addEventListener('contextmenu', (event) => {
    const field = event.target?.closest?.(FIELD);
    if (!field) return;
    event.preventDefault();
    open(field, event.clientX, event.clientY);
  });
  document.addEventListener('pointerdown', (event) => { if (box && !box.contains(event.target)) close(); }, true);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); }, true);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
}
