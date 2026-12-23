// A letter being written, or one message, in a window of its own.
// Desktop: window.__MYMAILBOX_WINDOW__ = { kind: 'compose' | 'message', params }; a browser: ?view=window&kind=message&id=…
import { setupSatellite } from './satellite.js';
import { ctx, loadState } from './context.js';
import { api, onNews } from './core.js';
import { L } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml as e } from './ui/dom.js';
import { createCompose } from './mail/compose.js';
import { composeLayer } from './mail/layer.js';
import { createReader } from './mail/reader.js';
import * as act from './mail/actions.js';
import { iconButton } from './ui/formkit.js';
import * as native from './platform/native.js';
import { tauriApi } from './platform/tauriapi.js';

const query = new URLSearchParams(location.search);
const spec = window.__MYMAILBOX_WINDOW__ ?? { kind: query.get('kind') ?? 'message', params: { id: Number(query.get('id')) } };
const root = document.querySelector('#app');
const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';
const undo = [];
const destroy = async () => { if (native.desktop) (await tauriApi('window')).getCurrentWindow().destroy(); else globalThis.close(); };
let leave = async () => destroy();

function shell(name) {
  root.className = 'view-window';
  const button = (id, glyph, label) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${label}" aria-label="${label}">${icon(glyph)}</button>`;
  root.innerHTML = `<header class="guide-titlebar" data-window-drag><img class="app-brand-icon" src="assets/icon-256.png" alt="" data-window-drag/><span class="guide-titlebar-title grow" data-window-drag>${e(name)}</span>${native.desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', L('최소화', 'Minimize'))}${button('maximize', 'winMaximize', L('최대화', 'Maximize'))}${button('close', 'winClose', L('닫기', 'Close'))}</div>` : ''}</header><div class="view-host"></div><footer class="guide-statusbar"><span class="guide-status-text"></span><span class="grow"></span><div class="resize-grip in-bar" ${native.desktop ? 'data-resize-grip' : ''} title="${L('끌어서 창 크기 조절', 'Drag to resize the window')}">${GRIP}</div></footer>`;
  return root.querySelector('.view-host');
}
const setTitle = (text) => { root.querySelector('.guide-titlebar-title').textContent = text; document.title = `${text} — MyMailBox`; native.setWindowTitle(document.title); };
const say = (kind, text) => { root.querySelector('.guide-status-text').innerHTML = `<span class="status-notice ${kind}">${icon({ success: 'check', warning: 'warning', error: 'error' }[kind] ?? 'info')}<span>${e(text)}</span></span>`; };

async function composeWindow() {
  const host = shell(L('새 메일', 'New message'));
  const compose = await createCompose(host, spec.params, { close: () => destroy(), title: (text) => setTitle(text || L('새 메일', 'New message')) });
  leave = () => compose.leave();
  globalThis.__mymailboxCompose = compose;
}
async function messageWindow() {
  const host = shell(L('메일', 'Message'));
  host.classList.add('message-window');
  let row = (await api('message', { id: spec.params.id })).message;
  host.innerHTML = `<div class="compose-bar" role="toolbar">${[['reply', 'reply', L('답장', 'Reply')], ['replyAll', 'replyAll', L('전체 답장', 'Reply all')], ['forward', 'forward', L('전달', 'Forward')], 0, ['archive', 'archive', L('보관', 'Archive')], ['move', 'moveTo', L('폴더로 이동…', 'Move to a folder…')], ['junk', 'junk', L('정크 메일', 'Junk')], ['delete', 'trash', L('삭제', 'Delete')], 0, ['read', 'mailUnread', L('읽지 않음으로 표시', 'Mark as unread')], ['flag', 'flag', L('플래그', 'Flag')], ['category', 'categories', L('범주', 'Categories')], 0, ['print', 'print', L('인쇄', 'Print')], ['undo', 'undo', L('실행 취소', 'Undo')], ['more', 'more', L('더 보기', 'More')]].map((x) => (x ? iconButton(x[0], x[1], x[2]) : '<span class="tool-sep"></span>')).join('')}</div><section class="reader-pane"></section>`;
  const reader = createReader(host.querySelector('.reader-pane'), { inWindow: true, onGone: () => destroy() });
  setTitle(row.subject || L('(제목 없음)', '(no subject)'));
  await reader.show(row);
  const gone = (ok) => { if (ok) destroy(); };
  const run = {
    reply: () => ctx.compose({ kind: 'reply', id: row.id }), replyAll: () => ctx.compose({ kind: 'replyAll', id: row.id }), forward: () => ctx.compose({ kind: 'forward', id: row.id }),
    archive: () => act.archive([row]).then(gone), move: () => act.moveSomewhere([row]).then(gone), junk: () => act.junk([row], true).then(gone), delete: () => act.remove([row]).then(gone),
    read: () => act.setRead([row], false), flag: (b) => act.flagMenu([row], b), category: (b) => act.categoryMenu([row], b), print: () => reader.print(), undo: () => undo.pop()?.undo(),
    more: (b) => act.messageMenu([row], b, { inWindow: true, after: () => destroy(), print: () => reader.print() }),
  };
  host.querySelector('.compose-bar').addEventListener('click', (event) => { const b = event.target.closest('[data-act]'); if (b) run[b.dataset.act]?.(b); });
  document.addEventListener('keydown', (event) => {
    if (document.querySelector('.dialog-overlay, .compose-layer') || event.target.matches('input, textarea, [contenteditable]')) return;
    const key = `${event.ctrlKey || event.metaKey ? 'Ctrl+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.key.length === 1 ? event.key.toUpperCase() : event.key}`;
    const id = { 'Ctrl+R': 'reply', 'Ctrl+Shift+R': 'replyAll', 'Ctrl+F': 'forward', Delete: 'delete', Backspace: 'archive', 'Ctrl+P': 'print', 'Ctrl+Z': 'undo', 'Ctrl+U': 'read' }[key];
    if (id) { event.preventDefault(); run[id](); }
    if (event.key === 'Escape') destroy();
  });
  onNews(async (news) => { if (news.some((x) => x.type === 'changed' && ['mail', 'folders', 'lists', 'accounts'].includes(x.what))) { await loadState(); try { row = (await api('message', { id: row.id })).message; } catch { destroy(); return; } reader.refresh(); } });
}

root.addEventListener('click', (event) => { const id = event.target.closest('[data-window]')?.dataset.window; if (id === 'close') leave(); else if (id) native.windowCommand(id); });
root.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !native.desktop) return;
  if (event.target.closest('[data-window-drag]') && !event.target.closest('button')) native.windowDrag();
  else if (event.target.closest('[data-resize-grip]')) { event.preventDefault(); native.windowDrag('SouthEast'); }
});
root.addEventListener('dblclick', (event) => { if (event.target.closest('[data-window-drag]')) native.windowCommand('maximize'); });

document.documentElement.classList.add('is-view-window');
await setupSatellite({
  own: {
    notify: say, done: (step) => { undo.push(step); say('success', `${step.label} · Ctrl+Z`); },
    ...(native.desktop ? {} : { compose: (params) => composeLayer(params), openMessage: (m) => native.openExternal(`?view=window&kind=message&id=${m.id}`), sending: () => say('success', L('보냅니다', 'Sending')) }),
  },
});
if (native.desktop) native.onCloseRequested(async () => { await leave(); return false; });
try { await (spec.kind === 'compose' ? composeWindow() : messageWindow()); } catch (error) { console.error(error); native.showWindow(); await ctx.fail(error); destroy(); }
globalThis.__mymailboxWindow = { spec, ctx };
requestAnimationFrame(() => native.showWindow());
