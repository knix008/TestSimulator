// What was copied here lately (text and formatted text of every editor), to paste again. Kept in
// memory only while the program runs: never written to a file, and what is copied elsewhere is not read.
import { H } from '../extras/host.js';
import * as native from '../platform/native.js';
import { openDialog } from '../ui/dialog.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';

const MOST = 25;
const LARGEST = 2 * 1024 * 1024;
let items = []; // { text, html, at }, newest first

export const list = () => items;
export const clear = () => { items = []; };

export function keep(text, html = '') {
  const entry = { text: String(text ?? ''), html: String(html ?? ''), at: Date.now() };
  if (!entry.text.trim() && !entry.html || entry.text.length + entry.html.length > LARGEST) return;
  if (H.settings().clipboardHistory === false) return;
  items = [entry, ...items.filter((i) => i.text !== entry.text)].slice(0, MOST);
}

/** The text and HTML of the selection, for the copies the browser makes itself. */
function selected() {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return null;
  const box = document.createElement('div');
  box.append(selection.getRangeAt(0).cloneContents());
  return { text: selection.toString(), html: box.innerHTML };
}

export function watch() {
  const onCopy = (event) => {
    if (event.target?.type === 'password') return;
    const data = event.clipboardData;
    const field = event.target?.matches?.('input, textarea') ? event.target : null;
    if (event.defaultPrevented) { keep(data?.getData('text/plain'), data?.getData('text/html')); return; }
    if (field) { keep(field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0)); return; }
    const own = selected();
    if (own) keep(own.text, own.html);
  };
  globalThis.addEventListener('copy', onCopy);
  globalThis.addEventListener('cut', onCopy);
  // Copies made by a command go past the browser's events.
  native.onClipboardWrite((text, html) => keep(text, html));
}

/** Puts an entry back on the clipboard and pastes it where the caret is. */
export async function paste(entry) {
  await native.clipboardWrite(entry.text, entry.html);
  await H.runAwait('paste');
}

/** Edit → Clipboard history: the list; Enter or a click pastes, Delete takes an entry out. values { index } for the checks. */
export async function open(values = null) {
  if (values) { if (items[values.index]) await paste(items[values.index]); return items; }
  let picked = null;
  const range = H.state.showStart ? null : H.lastRange();
  const rows = () => (items.length ? items.map((entry, i) => `<div class="clip-row"><button type="button" class="clip-item" ${i ? '' : 'autofocus'} data-clip="${i}" title="${escapeHtml(entry.text.slice(0, 400))}">${icon(entry.html ? 'textStyle' : 'notes')}<span class="clip-text">${escapeHtml(entry.text.trim().replace(/\s+/g, ' ').slice(0, 200) || t('clips.picture'))}</span><time>${new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></button><button type="button" class="icon-button" data-clip-remove="${i}" title="${escapeHtml(t('clips.remove'))}" aria-label="${escapeHtml(t('clips.remove'))}">${icon('close')}</button></div>`).join('') : `<div class="start-empty">${icon('info')}<span>${escapeHtml(t(H.settings().clipboardHistory === false ? 'clips.off' : 'clips.none'))}</span></div>`);
  const answer = await openDialog({
    id: 'clips', title: t('cmd.app.clipboard'), icon: 'clipHistory', width: 560, className: 'clips-dialog',
    body: `<p class="settings-note">${icon('info')}<span>${escapeHtml(t('clips.note'))}</span></p><div class="clip-list" role="list">${rows()}</div>`,
    buttons: [{ id: 'clear', label: t('clips.clear'), icon: 'clearHistory', danger: true }, { id: 'cancel', label: t('action.close'), icon: 'check', primary: true }],
    onMount(box, close) {
      const host = box.querySelector('.clip-list');
      host.addEventListener('click', (event) => {
        const remove = event.target.closest('[data-clip-remove]');
        if (remove) { items.splice(Number(remove.dataset.clipRemove), 1); host.innerHTML = rows(); (host.querySelector('[data-clip]') ?? box.querySelector('.button.primary')).focus(); return; }
        const pick = event.target.closest('[data-clip]');
        if (pick) { picked = items[Number(pick.dataset.clip)]; close('pick'); }
      });
      host.addEventListener('keydown', (event) => {
        const row = event.target.closest('.clip-row');
        if (!row) return;
        const next = { ArrowDown: row.nextElementSibling, ArrowUp: row.previousElementSibling }[event.key];
        if (next) { event.preventDefault(); next.querySelector('[data-clip]').focus(); }
        if (event.key === 'Delete') { event.preventDefault(); row.querySelector('[data-clip-remove]').click(); }
      });
    },
  });
  if (answer === 'clear') { clear(); H.notify('info', t('clips.cleared')); }
  if (answer !== 'pick' || !picked) return null;
  if (range?.startContainer.isConnected && H.onDoc()) { H.focusDoc(); const s = getSelection(); s.removeAllRanges(); s.addRange(range); H.rememberRange(); } else H.focusDoc();
  await paste(picked);
  return picked;
}
