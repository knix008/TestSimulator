// The reading pane (and a message's own window): the letter's head, what needs a decision (pictures
// from the internet, an invitation, a receipt …), its attachments and its text. The text is the
// engine's cleaned HTML in a frame that runs no scripts and loads nothing from the internet until
// the pictures are allowed.
import { api, errorText, errorCode } from '../core.js';
import { ctx, attempt, folderOf } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { iconButton, textButton, emptyHtml } from '../ui/formkit.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog, formDialog } from '../ui/dialog.js';
import { openDialogKind } from '../dialogs/open.js';
import { resolveTheme } from '../themes.js';
import * as act from './actions.js';
import * as native from '../platform/native.js';
import { fullTime, listDate, sizeText, person, personFull, colorOf, initials, attachmentIcon, whenText, timeText, dateText, inkOn } from '../format.js';

const isDark = () => { const s = ctx.settings(); return resolveTheme(s.theme, Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches), s.customTheme).dark; };

/** The page inside the frame. `images`: whether pictures may come from the internet. */
export function frameHtml(body, { images = false, dark = false, zoom = 100 } = {}) {
  const img = images ? "img-src data: http: https:;" : 'img-src data:;';
  // Text with colours of its own keeps its white paper; plain letters follow the dark theme.
  const paper = dark ? 'color-scheme: dark; color: #e6e8ec; background: transparent;' : 'color: #1b1f24; background: #fff;';
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${img} style-src 'unsafe-inline'; font-src data:"><base target="_blank"><style>
html { zoom: ${zoom / 100}; } body { margin: 0; padding: 14px 18px 24px; font: 14px/1.6 "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; ${paper} overflow-wrap: anywhere; }
img { max-width: 100%; height: auto; } pre { white-space: pre-wrap; } a { color: ${dark ? '#7ab7ff' : '#0b5cad'}; } blockquote { margin: 8px 0 8px 4px; padding-left: 12px; border-left: 3px solid ${dark ? '#4a5160' : '#c9d2de'}; } table { max-width: 100%; }
mark.found { background: #ffe066; color: #111; }</style></head><body>${body}</body></html>`;
}
/** Whether a letter brings colours or a page of its own (then it is shown on white). */
export const hasOwnColours = (html) => /background(-color|-image)?\s*:|bgcolor=|<style|(?:^|[^-])color\s*:\s*(?!inherit)/i.test(html ?? '');

const avatar = (name, email, photo) => (photo ? `<img class="avatar" src="${e(photo)}" alt=""/>` : `<span class="avatar" style="background:${colorOf(email || name)};color:${inkOn(colorOf(email || name))}">${e(initials(name || email))}</span>`);

const photos = new Map();
/** The photo of a known contact ('' when there is none). */
export async function photoOf(email) {
  const key = String(email ?? '').toLowerCase();
  if (!key) return '';
  if (!photos.size) for (const c of await api('items', { kind: 'contact' }).catch(() => [])) for (const x of c.emails ?? []) photos.set(x.value.toLowerCase(), c.photo ?? '');
  return photos.get(key) ?? '';
}
export const forgetPhotos = () => photos.clear();

export function createReader(host, { inWindow = false, onGone = () => {}, onShown = () => {} } = {}) {
  let current = null; // the row shown
  let full = null; // the engine's answer
  let thread = [];
  let shown = 0;
  let readTimer = 0;
  let onLeaving = false; // marked read when another message is shown
  let loading = 0;
  let changedMeanwhile = false;
  let asked = 0;

  const showEmpty = (selected = 0) => {
    current = null; full = null; thread = [];
    clearTimeout(readTimer);
    host.innerHTML = selected > 1
      ? emptyHtml('mail', L(`메일 ${selected}개를 골랐습니다`, `${selected} messages selected`), L('위 도구 모음이나 오른쪽 단추 메뉴로 한꺼번에 처리하세요', 'Use the toolbar or the right-click menu on all of them'), `<div class="empty-actions">${textButton('sel-read', 'mailOpen', L('읽음', 'Read'))}${textButton('sel-archive', 'archive', L('보관', 'Archive'))}${textButton('sel-move', 'moveTo', L('이동', 'Move'))}${textButton('sel-delete', 'trash', L('삭제', 'Delete'), { cls: 'danger' })}</div>`)
      : emptyHtml('mailOpen', L('읽을 메일을 고르세요', 'Choose a message to read'));
  };

  function banners() {
    const m = full.message;
    const h = full.headers;
    const out = [];
    const banner = (glyph, text, actions = '', cls = '') => out.push(`<div class="read-banner ${cls}">${icon(glyph)}<span class="grow">${text}</span>${actions}</div>`);
    const role = folderOf(m.folderId)?.role;
    if (role === 'drafts') banner('drafts', L('아직 보내지 않은 메일입니다.', 'This message has not been sent.'), textButton('edit', 'edit', L('이어서 쓰기', 'Continue writing'), { cls: 'primary-ish' }));
    if (role === 'outbox') banner(m.error ? 'error' : 'sendLater', m.error ? e(errorText(m.error)).replace('\n', '<br>') : m.sendAt > Date.now() ? L(`${e(fullTime(m.sendAt))}에 보냅니다.`, `Will be sent on ${e(fullTime(m.sendAt))}.`) : L('보내는 중입니다.', 'Being sent.'), `${m.error ? textButton('retry', 'sync', L('다시 보내기', 'Send again')) : ''}${textButton('take-back', 'edit', L('편집', 'Edit'))}`, m.error ? 'bad' : '');
    if (role === 'junk') banner('junk', L('정크 메일로 분류되었습니다. 링크와 그림을 조심하세요.', 'This was classed as junk. Be careful with its links and pictures.'), textButton('not-junk', 'notJunk', L('정크 아님', 'Not junk')), 'warn');
    if (full.auth === 'fail') banner('shieldBad', L('보낸 사람을 확인할 수 없습니다. 주소를 꾸민 메일일 수 있습니다.', 'The sender could not be verified. The address may be forged.'), '', 'bad');
    if (m.snooze > Date.now()) banner('snooze', L(`${e(fullTime(m.snooze))}에 받은 편지함으로 돌아옵니다.`, `Returns to the inbox on ${e(fullTime(m.snooze))}.`), textButton('unsnooze', 'inbox', L('지금 되돌리기', 'Bring back now')));
    if (m.flag === 1) banner('flag', `${L('플래그', 'Flagged')}${m.flagDue ? ` · ${L('기한', 'Due')} ${e(dateText(m.flagDue, { month: 'long', day: 'numeric', weekday: 'short' }))}` : ''}${m.flagReminder ? ` · ${L('알림', 'Reminder')} ${e(fullTime(m.flagReminder))}` : ''}`, textButton('flag-done', 'check', L('완료', 'Done')));
    if (m.note) banner('notes', `<b>${L('메모', 'Note')}</b> ${e(m.note)}`, textButton('note', 'edit', L('고치기', 'Edit')));
    if (m.importance > 1) banner('importanceHigh', L('중요한 메일로 보냈습니다.', 'Sent with high importance.'), '', 'warn');
    if (h.sensitivity) banner('privateMark', L('보낸 사람이 기밀 또는 개인 메일로 표시했습니다.', 'The sender marked this as private or confidential.'));
    if (full.remoteImages && !full.imagesShown) banner('picture', L('개인 정보를 지키려고 인터넷 그림을 막았습니다.', 'Pictures from the internet are blocked to protect your privacy.'), `${textButton('images', 'eye', L('그림 보기', 'Show pictures'))}${textButton('images-always', 'shield', L('이 보낸 사람은 항상', 'Always for this sender'))}`);
    if (h.receiptTo && !full.receiptDone && !['sent', 'drafts', 'outbox'].includes(role)) banner('receipt', L('보낸 사람이 읽음 확인을 원합니다.', 'The sender asked for a read receipt.'), `${textButton('receipt', 'check', L('보내기', 'Send receipt'))}${textButton('no-receipt', 'close', L('보내지 않음', 'Don’t send'))}`);
    if (h.unsubscribe && role !== 'sent') banner('unsubscribe', L('메일링 리스트의 메일입니다.', 'This is from a mailing list.'), textButton('unsubscribe', 'unsubscribe', L('구독 취소', 'Unsubscribe')));
    return out.join('');
  }

  function invitationHtml() {
    const v = full.invitation;
    if (!v) return '';
    const ev = v.event ?? {};
    const status = { ACCEPTED: L('수락함', 'Accepted'), TENTATIVE: L('미정으로 답함', 'Tentative'), DECLINED: L('거절함', 'Declined') };
    const when = v.startMs || ev.allDay ? whenText({ ...ev, startMs: v.startMs ?? 0, endMs: v.endMs ?? 0 }) : '';
    const title = v.method === 'CANCEL' ? L('취소된 약속', 'Cancelled meeting') : v.method === 'REPLY' ? L('초대에 대한 답장', 'Answer to your invitation') : L('모임 초대', 'Meeting invitation');
    const answer = ev.attendees?.[0];
    const btn = (id, glyph, label, on) => `<button type="button" class="button ${on ? 'primary' : ''}" data-act="${id}">${icon(glyph)}<span>${label}</span></button>`;
    return `<section class="invite ${v.method === 'CANCEL' ? 'cancelled' : ''}"><header>${icon('meeting')}<b>${title}</b>${v.outdated ? `<span class="badge warn">${L('새 버전이 있습니다', 'Outdated')}</span>` : ''}</header>
      <div class="invite-facts"><b>${e(ev.title || L('제목 없음', 'No title'))}</b><span>${icon('clock')}${e(when)}</span>${ev.location ? `<span>${icon('place')}${e(ev.location)}</span>` : ''}${ev.rrule ? `<span>${icon('repeat')}${L('반복 일정', 'Repeating')}</span>` : ''}${ev.organizer ? `<span>${icon('user')}${L('주최', 'Organizer')}: ${e(ev.organizerName || ev.organizer)}</span>` : ''}</div>
      ${v.method === 'REPLY' && answer ? `<p>${icon(answer.status === 'DECLINED' ? 'close' : 'check')} ${e(answer.name || answer.email)}: ${status[answer.status] ?? e(answer.status)}</p>` : ''}
      ${v.conflicts?.length ? `<p class="invite-clash">${icon('warning')}<span>${L('겹치는 일정', 'Conflicts with')}: ${v.conflicts.map((c) => `${e(c.title)} (${timeText(c.startMs)}–${timeText(c.endMs)})`).join(', ')}</span></p>` : v.method === 'REQUEST' && !v.isOrganizer ? `<p class="invite-free">${icon('check')}<span>${L('이 시간에 다른 일정이 없습니다', 'Nothing else at this time')}</span></p>` : ''}
      ${v.method === 'REQUEST' && !v.isOrganizer && !v.outdated ? `<footer>${btn('accept', 'check', L('수락', 'Accept'), v.status === 'ACCEPTED')}${btn('maybe', 'question', L('미정', 'Tentative'), v.status === 'TENTATIVE')}${btn('decline', 'close', L('거절', 'Decline'), v.status === 'DECLINED')}<span class="muted">${v.status && status[v.status] ? status[v.status] : ''}</span></footer>`
        : v.method === 'CANCEL' && v.known ? `<footer>${btn('accept', 'trash', L('일정에서 지우기', 'Remove from calendar'))}</footer>` : v.known ? `<footer>${btn('open-calendar', 'today', L('일정에서 보기', 'Show in calendar'))}</footer>` : ''}</section>`;
  }

  function attachmentsHtml() {
    const list = full.attachments.filter((a) => !a.inline);
    if (!list.length) return '';
    return `<section class="attachments" aria-label="${L('첨부 파일', 'Attachments')}">${list.map((a) => `<div class="attachment" data-attachment="${a.index}" title="${e(a.name)} · ${sizeText(a.size)}"><button type="button" class="attachment-open" data-open="${a.index}">${icon(attachmentIcon(a.name, a.mime))}<span><b>${e(a.name)}</b><small>${sizeText(a.size)}</small></span></button>${iconButton(a.index, 'download', L('저장', 'Save'), { attr: 'data-save' })}</div>`).join('')}
      ${list.length > 1 ? textButton('save-all', 'download', L(`모두 저장 (${list.length})`, `Save all (${list.length})`)) : ''}</section>`;
  }

  function headHtml() {
    const m = full.message;
    const h = full.headers;
    const from = h.from ?? { name: m.fromName, email: m.fromEmail };
    const list = (label, values) => (values?.length ? `<div class="read-people"><span>${label}</span><span class="people-line">${values.map((p) => `<button type="button" class="person" data-person="${e(p.email)}" data-name="${e(p.name ?? '')}" title="${e(personFull(p))}">${e(person(p))}</button>`).join('')}</span></div>` : '');
    const draft = ['drafts', 'outbox'].includes(folderOf(m.folderId)?.role);
    return `<header class="read-head">
      <div class="read-subject"><h1 data-tip-cut>${e(m.subject || L('(제목 없음)', '(no subject)'))}</h1>${act.categoryDots(m.categories)}
        <div class="read-tools">${draft ? '' : `${iconButton('reply', 'reply', L('답장 (Ctrl+R)', 'Reply (Ctrl+R)'))}${iconButton('replyAll', 'replyAll', L('전체 답장 (Ctrl+Shift+R)', 'Reply all (Ctrl+Shift+R)'))}${iconButton('forward', 'forward', L('전달 (Ctrl+F)', 'Forward (Ctrl+F)'))}`}${iconButton('more', 'menu', L('더 보기', 'More'))}</div></div>
      <div class="read-from">${avatar(from.name, from.email, '')}
        <div class="read-who"><div><button type="button" class="person from" data-person="${e(from.email)}" data-name="${e(from.name ?? '')}"><b>${e(from.name || from.email)}</b>${from.name ? ` <span class="muted">&lt;${e(from.email)}&gt;</span>` : ''}</button>${full.auth === 'pass' ? `<span class="verified" title="${L('보낸 서버가 확인되었습니다', 'The sending server was verified')}">${icon('shield', 'icon tiny')}</span>` : ''}</div>
          ${list(L('받는 사람', 'To'), h.to)}${list(L('참조', 'Cc'), h.cc)}${list(L('숨은 참조', 'Bcc'), h.bcc)}</div>
        <time title="${e(new Date(m.date).toString())}">${e(fullTime(m.date))}</time></div></header>`;
  }

  function threadHtml() {
    if (thread.length < 2) return '';
    return `<nav class="read-thread" aria-label="${L('대화', 'Conversation')}">${thread.map((m) => `<button type="button" class="thread-item ${m.id === current.id ? 'on' : ''} ${m.seen ? '' : 'unread'}" data-thread="${m.id}">${avatar(m.fromName, m.fromEmail)}<span class="grow"><b>${e(m.fromName || m.fromEmail)}</b> <span class="muted">${e(m.preview ?? '')}</span></span>${m.attachments ? icon('attach', 'icon tiny') : ''}<time>${e(listDate(m.date))}</time></button>`).join('')}</nav>`;
  }

  function draw() {
    const s = ctx.settings();
    const own = hasOwnColours(full.html);
    const dark = isDark() && s.darkMail && !own;
    host.innerHTML = `<article class="read">${headHtml()}<div class="read-notes">${banners()}</div>${invitationHtml()}${attachmentsHtml()}${threadHtml()}<iframe class="read-frame ${dark ? 'dark' : ''}" sandbox="allow-same-origin" title="${L('메일 내용', 'Message text')}"></iframe></article>`;
    const frame = host.querySelector('.read-frame');
    frame.addEventListener('load', () => {
      const doc = frame.contentDocument;
      if (!doc?.body || doc.URL !== 'about:srcdoc') return;
      doc.addEventListener('click', onLink);
      doc.addEventListener('auxclick', onLink);
      doc.addEventListener('mouseover', (event) => { const a = event.target.closest?.('a[href]'); frame.title = a ? a.href : L('메일 내용', 'Message text'); if (a) a.title = a.href; });
      doc.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        const r = frame.getBoundingClientRect();
        const text = String(doc.getSelection());
        const link = event.target.closest?.('a[href]')?.href;
        const at = { left: r.left + event.clientX, top: r.top + event.clientY };
        if (!text && !link) { api_menu(at); return; }
        showMenu([
          ...(text ? [{ label: L('복사', 'Copy'), icon: 'copy', key: 'Ctrl+C', run: () => native.clipboardWrite(text) }] : []),
          ...(link ? [{ label: L('링크 열기', 'Open the link'), icon: 'link', run: () => openLink(link) }, { label: L('링크 주소 복사', 'Copy the link'), icon: 'copy', run: () => native.clipboardWrite(link.replace(/^mailto:/, '')) }] : []),
          { label: L('모두 선택', 'Select all'), icon: 'selectAll', run: () => { const sel = doc.getSelection(); sel.selectAllChildren(doc.body); } },
        ], at);
      });
      // Keys pressed in the letter work as anywhere else (Delete, Ctrl+R …).
      doc.addEventListener('keydown', (event) => { if (!((event.ctrlKey || event.metaKey) && /^[ca]$/i.test(event.key)) && !['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' ', 'Home', 'End'].includes(event.key)) { const copy = new KeyboardEvent('keydown', { key: event.key, code: event.code, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, metaKey: event.metaKey, bubbles: true, cancelable: true }); if (!document.dispatchEvent(copy)) event.preventDefault(); } });
      doc.addEventListener('wheel', (event) => { if (!event.ctrlKey) return; event.preventDefault(); setZoom(s0() + (event.deltaY < 0 ? 10 : -10)); }, { passive: false });
      doc.addEventListener('pointerdown', () => document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
      if (highlight) mark(doc, highlight);
      host.dataset.ready = String(current?.id ?? '');
    });
    frame.srcdoc = frameHtml(full.html || `<pre>${e(full.text)}</pre>`, { images: full.imagesShown, dark, zoom: s.readerZoom });
    photoOf(full.headers.from?.email ?? full.message.fromEmail).then((photo) => { const a = host.querySelector('.read-from > .avatar'); if (photo && a) a.outerHTML = avatar('', '', photo); });
  }
  const s0 = () => ctx.settings().readerZoom;
  let highlight = '';
  function mark(doc, words) {
    const list = words.split(/\s+/).filter((w) => w.length > 1 && !w.includes(':'));
    if (!list.length) return;
    const re = new RegExp(list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
    const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walk.nextNode() && nodes.length < 4000) if (re.test(walk.currentNode.data) && !walk.currentNode.parentElement.closest('style')) nodes.push(walk.currentNode);
    for (const node of nodes) {
      const box = doc.createElement('span');
      box.innerHTML = e(node.data).replace(re, (w) => `<mark class="found">${w}</mark>`);
      node.replaceWith(...box.childNodes);
    }
  }
  function setZoom(zoom) {
    ctx.updateSettings({ readerZoom: Math.min(250, Math.max(50, Math.round(zoom / 10) * 10)) }, { quiet: true });
    applyZoom();
  }
  function applyZoom() { const html = host.querySelector('.read-frame')?.contentDocument?.documentElement; if (html) html.style.zoom = String(s0() / 100); }

  async function openLink(href) {
    if (/^mailto:/i.test(href)) { ctx.compose({ kind: 'new', mailto: href }); return; }
    if (!/^https?:/i.test(href)) return;
    const link = [...host.querySelector('.read-frame').contentDocument.querySelectorAll('a[href]')].find((a) => a.href === href);
    // A link whose text names another site than the one it opens.
    const said = /(?:https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,})/i.exec(link?.textContent.trim() ?? '')?.[1]?.toLowerCase().replace(/^www\./, '');
    const real = new URL(href).hostname.toLowerCase().replace(/^www\./, '');
    if ((said && /^\s*(https?:\/\/|www\.)/i.test(link.textContent) && said !== real && !real.endsWith(`.${said}`)) || folderOf(current.folderId)?.role === 'junk') {
      const answer = await confirmDialog({ title: L('링크 확인', 'Check the link'), message: L('이 링크는 다른 곳으로 갈 수 있습니다. 열까요?', 'This link may lead somewhere else. Open it?'), detail: href.slice(0, 400), yes: L('열기', 'Open'), icon: 'warning' });
      if (answer !== 'yes') return;
    }
    native.openExternal(href).catch(ctx.fail);
  }
  function onLink(event) {
    const a = event.target.closest?.('a[href]');
    if (!a) return;
    event.preventDefault();
    if (event.type === 'auxclick' && event.button !== 1) return;
    const href = a.getAttribute('href');
    if (href.startsWith('#')) { a.ownerDocument.getElementById(href.slice(1))?.scrollIntoView(); return; }
    openLink(a.href);
  }

  const noReading = (m) => ['drafts', 'outbox'].includes(folderOf(m.folderId)?.role);
  function scheduleRead() {
    clearTimeout(readTimer);
    const s = ctx.settings();
    const m = current;
    if (!m || m.seen || onLeaving || noReading(m)) return;
    if (inWindow || s.markRead === 'now') act.setRead([m], true, true);
    else if (s.markRead === 'delay') readTimer = setTimeout(() => { if (current?.id === m.id) act.setRead([m], true, true); }, s.markReadSeconds * 1000);
  }

  /** Shows a message (a list row). `search`: words to mark in it. `stays`: a list of unread messages only,
      where one read at once would vanish under the pointer: it becomes read when it is left. */
  async function show(row, { images = false, search = '', keepThread = false, stays = false } = {}) {
    // Leaving a message marks it read, when set so.
    if (current && current.id !== row?.id && !current.seen && !noReading(current) && (onLeaving || ctx.settings().markRead === 'leave')) act.setRead([current], true, true);
    if (current?.id !== row?.id) onLeaving = !inWindow && stays && ctx.settings().markRead === 'now';
    if (!row) { shown += 1; showEmpty(); return; }
    const mine = ++shown;
    const same = current?.id === row.id;
    current = row;
    highlight = search;
    if (!same) { delete host.dataset.ready; asked = 0; }
    loading = mine;
    // Read at once: said before the text has come (from the server that can take a while).
    const early = !same && !row.seen && !onLeaving && !noReading(row) && (inWindow || ctx.settings().markRead === 'now');
    if (early) act.setRead([row], true, true);
    const waiting = setTimeout(() => { if (mine === shown) host.innerHTML = emptyHtml('hourglass', L('메일을 받는 중입니다…', 'Getting the message…')); }, 250);
    try {
      const [answer, list] = await Promise.all([
        api('message', { id: row.id, images }),
        keepThread ? thread : row.count > 1 ? api('messages', { thread: row.thread, limit: 200 }).then((r) => r.messages) : [],
      ]);
      if (mine !== shown) return;
      full = answer;
      thread = list.slice().sort((a, b) => a.date - b.date);
      current = { ...row, ...answer.message, count: row.count };
      draw();
      scheduleRead();
      onShown(current);
    } catch (error) {
      if (early && errorCode(error) !== 'not-found') act.setRead([{ ...row, seen: true }], false, true);
      if (mine !== shown) return;
      full = null;
      if (errorCode(error) === 'not-found') { showEmpty(); onGone(); return; }
      host.innerHTML = emptyHtml('error', L('메일을 열 수 없습니다', 'The message cannot be opened'), errorText(error), `<div class="empty-actions">${textButton('again', 'refresh', L('다시 시도', 'Try again'))}</div>`);
    } finally {
      clearTimeout(waiting);
      if (loading === mine) { loading = 0; if (changedMeanwhile) { changedMeanwhile = false; refresh(); } }
    }
  }
  /** The message changed (flag, category …): its head is drawn again; the text stays where it was. */
  async function refresh() {
    if (loading) { changedMeanwhile = true; return; }
    if (!current || !full) return;
    const mine = shown;
    try {
      const answer = await api('message', { id: current.id, images: full.imagesShown });
      if (mine !== shown) return;
      const redraw = answer.html !== full.html;
      full = { ...answer };
      current = { ...current, ...answer.message, count: current.count };
      if (redraw) { draw(); return; }
      const article = host.querySelector('.read');
      if (!article) return;
      article.querySelector('.read-head').outerHTML = headHtml();
      article.querySelector('.read-notes').innerHTML = banners();
      const old = article.querySelector('.invite');
      if (old) old.outerHTML = invitationHtml();
    } catch (error) { if (mine === shown && errorCode(error) === 'not-found') { showEmpty(); onGone(); } }
  }

  const save = attempt(async (index) => {
    const a = await api('attachment', { id: current.id, index });
    const saved = await native.saveFile(a.name, a.data, a.mime);
    if (saved) ctx.notify('success', L(`저장했습니다: ${saved}`, `Saved: ${saved}`));
  });
  const open = attempt(async (index) => {
    const a = full.attachments.find((x) => x.index === index);
    // A letter inside the letter opens here; a calendar or contact file is taken in.
    if (a.mime === 'message/rfc822' || /\.eml$/i.test(a.name)) { await openDialogKind('attached', { id: current.id, index, title: a.name }); return; }
    if (/\.(ics|vcf)$/i.test(a.name)) {
      const answer = await confirmDialog({ title: a.name, message: /\.ics$/i.test(a.name) ? L('이 일정을 내 일정에 추가할까요?', 'Add this to your calendar?') : L('이 연락처를 내 연락처에 추가할까요?', 'Add this to your contacts?'), yes: L('추가', 'Add'), icon: attachmentIcon(a.name) });
      if (answer !== 'yes') return;
      const f = await api('attachment', { id: current.id, index });
      const { importFiles } = await import('./files.js');
      await importFiles({ files: [{ name: a.name, data: f.data }] });
      return;
    }
    // Anything else is another person's file: ask once per message before another program opens it.
    if (asked !== current.id && full.known !== true) {
      const answer = await confirmDialog({ title: L('첨부 파일 열기', 'Open the attachment'), message: L(`"${a.name}"을(를) 열까요?`, `Open “${a.name}”?`), detail: L('모르는 사람이 보낸 파일은 열지 마세요.', 'Do not open files from people you do not know.'), yes: L('열기', 'Open'), icon: 'attach' });
      if (answer !== 'yes') return;
      asked = current.id;
    }
    await native.openAttachment(current.id, index);
  });
  const respond = attempt(async (status) => {
    let comment = '';
    if (full.invitation.method === 'REQUEST') {
      const v = await formDialog({ title: L('초대에 답하기', 'Answer the invitation'), icon: 'meeting', width: 540, fields: [{ id: 'comment', label: L('덧붙일 말', 'Comment'), icon: 'mute', value: '' }, { id: 'send', label: L('주최자에게 알리기', 'Tell the organizer'), icon: 'sentBox', type: 'checkbox', value: true }], ok: L('보내기', 'Send') });
      if (!v) return;
      comment = v.comment;
      await api('respond', { id: current.id, status, comment, send: v.send });
    } else await api('respond', { id: current.id, status, comment, send: false });
    ctx.notify('success', L('일정에 반영했습니다', 'Your calendar is up to date'));
    await refresh();
  });
  const api_menu = (at) => act.messageMenu([current], at, { inWindow, after: onGone, print: () => print() });
  async function print() {
    const { printMessages } = await import('../print.js');
    await printMessages([current]);
  }

  host.addEventListener('click', attempt(async (event) => {
    const t = event.target;
    const openBtn = t.closest('[data-open]');
    if (openBtn) return open(Number(openBtn.dataset.open));
    const saveBtn = t.closest('[data-save]');
    if (saveBtn) return save(Number(saveBtn.dataset.save));
    const item = t.closest('[data-thread]');
    if (item) { const m = thread.find((x) => x.id === Number(item.dataset.thread)); if (m) await show({ ...m, count: current.count, thread: current.thread }, { keepThread: true }); return undefined; }
    const who = t.closest('[data-person]');
    if (who) return personMenu(who);
    const button = t.closest('[data-act]');
    if (!button || (!current && !button.dataset.act.startsWith('sel-'))) return undefined;
    switch (button.dataset.act) {
      case 'reply': case 'replyAll': case 'forward': return ctx.compose({ kind: button.dataset.act, id: current.id });
      case 'more': return api_menu(button.getBoundingClientRect());
      case 'edit': return ctx.compose({ kind: 'edit', id: current.id });
      case 'retry': return api('retrySend', { id: current.id });
      case 'take-back': return act.takeBack(current.id);
      case 'not-junk': return act.junk([current], false).then(onGone);
      case 'unsnooze': return act.setSnooze([current], 0);
      case 'flag-done': return act.setFlag([current], 2);
      case 'note': return act.setNote(current);
      case 'images': return show(current, { images: true, keepThread: true });
      case 'images-always': await act.putSender(current.fromEmail, { images: true }); return show(current, { images: true, keepThread: true });
      case 'receipt': await api('readReceipt', { id: current.id }); ctx.notify('success', L('읽음 확인을 보냈습니다', 'Read receipt sent')); return refresh();
      case 'no-receipt': await api('readReceipt', { id: current.id, send: false }); return refresh();
      case 'unsubscribe': return act.unsubscribe(current);
      case 'accept': return respond('ACCEPTED');
      case 'maybe': return respond('TENTATIVE');
      case 'decline': return respond('DECLINED');
      case 'open-calendar': return ctx.run('calendar', full.invitation.event?.start);
      case 'save-all': {
        const files = [];
        for (const a of full.attachments.filter((x) => !x.inline)) files.push(await api('attachment', { id: current.id, index: a.index }));
        const n = await native.saveFiles(files);
        if (n) ctx.notify('success', L(`파일 ${n}개를 저장했습니다`, `Saved ${n} files`));
        return undefined;
      }
      case 'again': return show(current);
      default: return host.dispatchEvent(new CustomEvent('reader-act', { detail: button.dataset.act }));
    }
  }));
  function personMenu(el) {
    const email = el.dataset.person;
    const name = el.dataset.name;
    showMenu([
      { label: L('메일 쓰기', 'Write to them'), icon: 'mailNew', run: () => ctx.compose({ kind: 'new', to: [{ name, email }] }) },
      { label: L('주소 복사', 'Copy the address'), icon: 'copy', run: () => native.clipboardWrite(email) },
      { label: L('연락처에 추가…', 'Add to contacts…'), icon: 'personAdd', run: () => act.addSender({ fromName: name, fromEmail: email }) },
      ...(inWindow ? [] : [{ label: L('주고받은 메일 찾기', 'Find mail from them'), icon: 'search', run: () => ctx.run('search', `from:${email}`) }]),
    ], el);
  }
  host.addEventListener('contextmenu', (event) => { if (!current || !full || event.target.closest('input')) return; event.preventDefault(); api_menu({ left: event.clientX, top: event.clientY }); });

  showEmpty();
  return { show, refresh, showEmpty, print, setZoom, applyZoom, current: () => current, full: () => full, thread: () => thread, redraw: () => full && draw(), stop: () => clearTimeout(readTimer) };
}
