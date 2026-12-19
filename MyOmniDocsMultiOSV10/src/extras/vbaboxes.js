// The questions a VBA macro asks: MsgBox (every set of buttons, with its icon and default button) and
// InputBox. On the desktop each is a window of its own (dialogwindow.js, kinds "vbaMessage" and
// "vbaInput"), in the browser a dialog in the page.
import { openDialog } from '../ui/dialog.js';
import { runInWindow, useWindows } from '../ui/winbridge.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

// [number the macro gets, text, icon]
const OK = [1, 'action.ok', 'check'];
const CANCEL = [2, 'action.cancel', 'close'];
const ABORT = [3, 'macro.vba.abort', 'macroStop'];
const RETRY = [4, 'macro.vba.retry', 'redo'];
const IGNORE = [5, 'macro.vba.ignore', 'macroContinue'];
const YES = [6, 'macro.vba.yes', 'check'];
const NO = [7, 'macro.vba.no', 'close'];
const SETS = [[OK], [OK, CANCEL], [ABORT, RETRY, IGNORE], [YES, NO, CANCEL], [YES, NO], [RETRY, CANCEL]];
const GLYPHS = { 16: 'error', 32: 'question', 48: 'warning', 64: 'info' };

/** The buttons of MsgBox's number: [{ value, key, icon, primary }]. */
export function buttonsOf(number) {
  const set = SETS[number & 7] ?? SETS[0];
  const first = Math.min((number >> 8) & 3, set.length - 1);
  return set.map(([value, key, glyph], i) => ({ value, key, icon: glyph, primary: i === first }));
}

// A macro that asks again and again can be ended from its questions.
const stopButton = (q) => (q.stoppable ? [{ id: 'stop', label: t('macro.vba.stop'), icon: 'macroStop' }] : []);

/** { prompt, buttons, title, stoppable } → the number of the button pressed, -1 to stop the macro. */
export async function renderMessage({ prompt = '', buttons = 0, title = '', stoppable = false }) {
  const list = buttonsOf(Number(buttons) || 0);
  const glyph = GLYPHS[buttons & 0x70] ?? 'info';
  const shown = buttons & 0x70 ? icon(glyph, `icon big ${glyph === 'error' ? 'danger-text' : ''}`) : '';
  const answer = await openDialog({
    id: 'vbaMessage', title: title || t('macro.box'), icon: 'macroVba', width: 460,
    body: `<div class="vba-message">${shown}<p>${escapeHtml(prompt)}</p></div>`,
    buttons: [...stopButton({ stoppable }), ...list.map((b) => ({ id: String(b.value), label: t(b.key), icon: b.icon, primary: b.primary }))],
    onMount: (box) => requestAnimationFrame(() => box.querySelector('.button.primary')?.focus()),
  });
  if (answer === 'stop') return -1;
  // Esc or ×: Cancel where there is one, else the last button.
  return Number(answer) || (list.find((b) => b.value === 2) ?? list[list.length - 1]).value;
}

/** { prompt, title, default, error, stoppable } → { text }, { stop }, or null when cancelled. */
export async function renderInput({ prompt = '', title = '', default: value = '', error = '', stoppable = false }) {
  let text = null;
  let stop = false;
  await openDialog({
    id: 'vbaInput', title: title || t('macro.box'), icon: 'macroVba', width: 460,
    body: `<label class="vba-input"><span>${escapeHtml(prompt)}</span>${error ? `<span class="danger-text">${escapeHtml(error)}</span>` : ''}<input type="text" data-vba-input autofocus value="${escapeHtml(value ?? '')}"/></label>`,
    buttons: [...stopButton({ stoppable }), { id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onButton: (id, box) => { if (id === 'ok') text = box.querySelector('[data-vba-input]').value; stop = id === 'stop'; return true; },
  });
  return stop ? { stop } : text === null ? null : { text };
}

export const messageBox = (q) => (useWindows() ? runInWindow('vbaMessage', q, { title: q.title || t('macro.box'), width: 460, height: 180 }) : renderMessage(q)).then((v) => (typeof v === 'number' ? v : buttonsOf(q.buttons).find((b) => b.value === 2)?.value ?? buttonsOf(q.buttons).pop().value));
export const inputBox = (q) => (useWindows() ? runInWindow('vbaInput', q, { title: q.title || t('macro.box'), width: 460, height: 200 }) : renderInput(q)).then((v) => (v?.stop ? -1 : typeof v?.text === 'string' ? v.text : null));
