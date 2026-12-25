// The menu of the right button where text is written or read: cut, copy, paste, select all. In every window
// of the program instead of the browser's own menu.
import { L } from '../i18n.js';
import { showMenu } from './menu.js';
import * as native from '../platform/native.js';

const FIELD = 'textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]):not([type="button"])';

/** What is chosen in a field. Number fields do not tell where; the page's selection does. */
const chosenIn = (el) => { const t = el.selectionStart === null ? '' : el.value.slice(el.selectionStart, el.selectionEnd); return t || (document.activeElement === el ? String(getSelection() ?? '') : ''); };
function type(el, text) {
  el.focus();
  if (document.execCommand(text ? 'insertText' : 'delete', false, text)) return;
  el.setRangeText?.(text, el.selectionStart, el.selectionEnd, 'end');
  el.dispatchEvent(new InputEvent('input', { bubbles: true }));
}
/** Cut, copy, paste and select all for a field. */
export function fieldItems(el) {
  const text = el.type === 'password' ? '' : chosenIn(el);
  const fixed = el.readOnly || el.disabled;
  return [
    { label: L('잘라내기', 'Cut'), icon: 'cut', key: 'Ctrl+X', disabled: !text || fixed, run: async () => { await native.clipboardWrite(text); type(el, ''); } },
    { label: L('복사', 'Copy'), icon: 'copy', key: 'Ctrl+C', disabled: !text, run: () => native.clipboardWrite(text) },
    { label: L('붙여넣기', 'Paste'), icon: 'paste', key: 'Ctrl+V', disabled: fixed, run: async () => { const t = await native.clipboardRead().catch(() => ''); if (t) type(el, el.tagName === 'TEXTAREA' ? t.replace(/\r\n/g, '\n') : t.replace(/[\r\n]+/g, ' ').trim()); } },
    'sep',
    { label: L('모두 선택', 'Select all'), icon: 'selectAll', key: 'Ctrl+A', disabled: !el.value, run: () => { el.focus(); el.select(); } },
  ];
}
/** For text that is only read: the chosen part, or all of a box. */
export function readingItems(box) {
  const text = String(getSelection() ?? '');
  return [
    { label: L('복사', 'Copy'), icon: 'copy', key: 'Ctrl+C', disabled: !text, run: () => native.clipboardWrite(text) },
    { label: L('모두 복사', 'Copy all'), icon: 'paste', run: () => native.clipboardWrite(box.innerText.trim()) },
    { label: L('모두 선택', 'Select all'), icon: 'selectAll', run: () => getSelection().selectAllChildren(box) },
  ];
}
/** more(target) → the items of a place that is no field, or nothing. */
export function installTextMenus(more = () => null) {
  document.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented || !(event.target instanceof Element) || event.target.closest('.menu-layer')) return;
    const field = event.target.closest(FIELD);
    const reading = event.target.closest('.popup');
    const list = more(event.target) ?? (field ? fieldItems(field) : reading ? readingItems(reading.querySelector('.popup-body') ?? reading) : null);
    event.preventDefault();
    if (list?.length) showMenu(list, { left: event.clientX, top: event.clientY });
  });
}
