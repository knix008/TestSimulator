// The meeting's chat in a window of its own (helpwin.js kind "chat"; desktop: an OS window with a taskbar
// button, browser: a popup window), to keep it beside the meeting or on another screen.
//
// The main window keeps the meeting (and its connection): it tells this window everything the chat shows
// over a BroadcastChannel (CHAT_CHANNEL: `state`, whenever the chat, the people or the settings change),
// and this window asks it to act (`send`, `files`, `download`, `delete`, `to`). Each message carries the
// main window's id (`owner`, passed in the window's params), as another tab may have a chat window too.
// While this window is open the main window's chat tab says so; closing either window ends it (`bye`,
// `close`, `main-gone`). Files dropped on, or pasted into, this window's chat are sent too.
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as h } from './dom.js';
import { applyLook, bindTitleRow, closeWindow, desktop, onRefresh, readParams, ready, titleRowHtml } from '../helpwin.js';
import { chatHtml } from '../panels.js';
import { imagePopup, imageSrc, showLoaded } from '../meet/chatimages.js';
import { bindChatDrop } from '../meet/chatdrop.js';
import { loadSettings } from '../settings.js';
import { host } from '../platform/api.js';

export const CHAT_CHANNEL = 'mymeet-chat';

const EMOJI = ['😀', '😂', '😊', '😍', '🤔', '😮', '😢', '😡', '👍', '👎', '👏', '🙏', '🎉', '❤️', '🔥', '✅'];

export function mountChatWindow(root) {
  const { owner = '' } = readParams('chat');
  const channel = new BroadcastChannel(CHAT_CHANNEL);
  const post = (m) => { try { channel.postMessage({ ...m, owner }); } catch { /* the main window is gone */ } };
  let snap = null;
  let chatTo = '0';
  let draft = '';
  let emoji = false;
  let reactFor = 0;
  let editing = 0;
  let editText = '';
  let shown = false;
  let lost = false;

  const view = () => {
    const people = new Map((snap.people ?? []).map((p) => [p.id, p]));
    return {
      session: { chat: snap.chat ?? [], myId: snap.myId, isMod: snap.isMod, e2ee: snap.e2ee, e2eeKey: { ready: snap.keyReady }, m: { settings: snap.settings ?? {}, breakout: { rooms: snap.rooms ?? [] } }, me: { room: snap.myRoom ?? 0 }, people },
      state: { chatTo, chatDraft: draft, chatReactFor: reactFor, chatEditing: editing, chatEditText: editText },
      chatImage: (file) => imageSrc(file, snap.token, (id, url) => showLoaded(document, id, url)),
    };
  };

  const empty = (glyph, key) => `<div class="right-empty">${icon(glyph, 'icon big')}<p>${h(t(key))}</p></div>`;

  function draw() {
    const input = root.querySelector('[data-chat-text]');
    const keep = input ? { focus: document.activeElement === input, start: input.selectionStart, end: input.selectionEnd } : null;
    const list = root.querySelector('[data-chat-list]');
    const atEnd = list ? list.scrollHeight - list.scrollTop - list.clientHeight < 40 : true;
    const scroll = list?.scrollTop ?? 0;
    const title = snap?.title ? t('chat.windowTitleOf', { title: snap.title }) : t('chat.windowTitle');
    document.title = title;
    const body = lost ? empty('disconnect', 'chat.mainGone') : !snap ? empty('hourglass', 'chat.connecting') : !snap.inMeeting ? empty('chat', 'chat.noMeeting') : chatHtml(view(), { popOut: false });
    root.innerHTML = `<div class="hw-frame chat-window">
      ${titleRowHtml(title, 'chat', { minimize: true, maximize: true })}
      <div class="cw-sub"><span class="grow">${h(snap?.inMeeting ? snap.title : '')}</span>
        <button class="button small" data-act="chat-dock" ${lost ? 'disabled' : ''} title="${h(t('chat.dock'))}">${icon('dockIn')}<span>${h(t('chat.dock'))}</span></button></div>
      <div class="cw-body">${body}</div></div>`;
    if (emoji) root.querySelector('.chat-to-row')?.insertAdjacentHTML('afterend', `<div class="cw-emoji">${EMOJI.map((e) => `<button data-emoji="${e}" aria-label="${e}">${e}</button>`).join('')}</div>`);
    const next = root.querySelector('[data-chat-text]');
    if (next) {
      next.value = draft;
      if (keep?.focus || !shown) { next.focus(); try { next.setSelectionRange(keep?.start ?? draft.length, keep?.end ?? draft.length); } catch { /* not a text field */ } }
    }
    const nextList = root.querySelector('[data-chat-list]');
    if (nextList) nextList.scrollTop = atEnd ? nextList.scrollHeight : scroll;
    if (!shown) { shown = true; ready(); }
  }

  const send = () => {
    const text = draft;
    if (!text.trim() || !snap?.inMeeting) return;
    post({ t: 'send', to: chatTo, text });
    draft = '';
    const input = root.querySelector('[data-chat-text]');
    if (input) { input.value = ''; input.focus(); }
  };

  const pickFiles = () => {
    const picker = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
    picker.addEventListener('change', () => { const files = [...(picker.files ?? [])]; if (files.length) post({ t: 'files', files, to: chatTo }); });
    picker.click();
  };

  const download = (file) => post({ t: 'download', file });

  channel.addEventListener('message', ({ data: m }) => {
    if (!m || typeof m !== 'object' || m.owner !== owner) return;
    if (m.t === 'state') {
      snap = m;
      chatTo = String(m.chatTo ?? '0');
      lost = false;
      draw();
    } else if (m.t === 'close') {
      closeWindow();
    } else if (m.t === 'main-gone') {
      lost = true;
      draw();
    }
  });

  root.addEventListener('click', (event) => {
    const e = event.target.closest('[data-emoji]');
    if (e) {
      const input = root.querySelector('[data-chat-text]');
      if (input) { input.setRangeText(e.dataset.emoji, input.selectionStart, input.selectionEnd, 'end'); draft = input.value; input.focus(); }
      return;
    }
    const act = event.target.closest('[data-act]');
    if (!act || act.disabled) return;
    event.preventDefault();
    const value = act.dataset.value ?? '';
    switch (act.dataset.act) {
      case 'chat-send': return send();
      case 'chat-file': return pickFiles();
      case 'chat-emoji': emoji = !emoji; return draw();
      case 'download': return download(JSON.parse(value));
      case 'chat-image': return imagePopup(JSON.parse(value), snap?.token ?? '', download);
      case 'chat-delete': return post({ t: 'delete', id: Number(value) });
      case 'chat-react': reactFor = reactFor === Number(value) ? 0 : Number(value); return draw();
      case 'chat-reaction': { const [id, e] = value.split(' '); reactFor = 0; post({ t: 'react', id: Number(id), emoji: e }); return draw(); }
      case 'chat-edit': editing = Number(value); editText = snap?.chat?.find((c) => c.id === editing)?.text ?? ''; draw(); root.querySelector('[data-chat-edit-text]')?.focus(); return;
      case 'chat-edit-cancel': editing = 0; return draw();
      case 'chat-edit-save': { const text = (root.querySelector('[data-chat-edit-text]')?.value ?? editText).trim(); const id = editing; editing = 0; if (text) post({ t: 'edit', id, text }); return draw(); }
      case 'chat-reply': chatTo = value; post({ t: 'to', value }); return draw();
      case 'chat-dock': post({ t: 'bye' }); return closeWindow();
      case 'open-url': return desktop() ? host('open_url', { url: value }) : globalThis.open(value, '_blank', 'noopener');
      default:
    }
  });
  root.addEventListener('change', (event) => {
    if (event.target.matches('[data-chat-to]')) { chatTo = event.target.value; post({ t: 'to', value: chatTo }); }
  });
  root.addEventListener('input', (event) => {
    if (event.target.matches('[data-chat-text]')) draft = event.target.value;
    if (event.target.matches('[data-chat-edit-text]')) editText = event.target.value;
  });
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || !event.target.matches('[data-chat-text]')) return;
    if (loadSettings().chatEnterSends ? !event.shiftKey : event.ctrlKey) { event.preventDefault(); send(); }
  });
  bindChatDrop(document, (files) => { if (snap?.inMeeting) post({ t: 'files', files, to: chatTo }); });
  bindTitleRow(root, { maximize: true });
  onRefresh('chat', () => { applyLook(); draw(); });
  addEventListener('pagehide', () => post({ t: 'bye' }));
  draw();
  post({ t: 'hello' });
  // The main window did not answer (it was closed, or this window was opened again by hand).
  setTimeout(() => { if (!snap) { lost = true; draw(); } }, 4000);
}
