// The right panel (today's events and tasks; the person behind the chosen message) and the bottom panel
// (the accounts' connections, letters waiting to go, what happened). The main window's app.js owns them.
import { api, errorText } from './core.js';
import { ctx, attempt, accountName, mailAccounts, folderOf } from './context.js';
import { L } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml as e } from './ui/dom.js';
import { iconButton, textButton } from './ui/formkit.js';
import { clipboardWrite } from './platform/native.js';
import { accountItems } from './contextmenus.js';
import { serviceOf, servicePicture } from './serviceicons.js';
import { splitter } from './ui/splitter.js';
import { avatarHtml } from './dialogs/people.js';
import { readTask } from './pim/tasks.js';
import * as act from './mail/actions.js';
import { addDays, colorOf, count, dateText, dayText, fromDay, fullTime, listDate, people, startOfDay, timeText } from './format.js';

/** What the module area needs beside the right panel; with less room the panel lies over it. */
const WORK = 780;
const LOG_SIZE = 300;
const KINDS = { success: 'check', warning: 'warning', error: 'error', mail: 'mail' };

/** What happened since the program started, newest first: { at, kind, text }. */
const log = [];
let over = false; // the right panel opened over a narrow window (not kept)
let host = null;
let app = null;
let day = { events: [], tasks: [] };
let who = null;
let outbox = [];
let turn = 0;

const s = () => ctx.settings();
const $ = (selector) => host?.querySelector(selector);
const narrow = () => { const w = $('.main-work')?.clientWidth ?? 0; return w > 0 && w - s().rightWidth < WORK; };
export const rightShown = () => (narrow() ? over : s().rightOpen);
const inMail = () => s().module === 'mail';
const rightTab = () => (inMail() ? s().rightTab : 'today');
const visible = () => Boolean(host?.isConnected) && !host.closest('[hidden]');

export function toggleRight() {
  if (narrow()) { over = !over; layout(); refreshRight(); } else ctx.updateSettings({ rightOpen: !s().rightOpen });
}

export function note(kind, text) {
  if (!text) return;
  log.unshift({ at: Date.now(), kind, text });
  log.length = Math.min(log.length, LOG_SIZE);
  if (s().bottomOpen && s().bottomTab === 'log') drawBottom(); else drawBottomTabs();
}

export const panelHtml = () => ({
  side: `<aside id="side-pane" class="side-pane" aria-label="${L('오른쪽 창', 'Right panel')}"><div class="split" data-split="side" role="separator" title="${L('끌어서 폭 조절', 'Drag to resize')}"></div><div class="side-main"><div class="panel-head"></div><div class="panel-body"></div></div><nav class="side-rail" aria-label="${L('오른쪽 창', 'Right panel')}"></nav></aside>`,
  bottom: `<section id="bottom-pane" class="bottom-pane" aria-label="${L('아래 창', 'Bottom panel')}"><div class="split" data-split="bottom" role="separator" title="${L('끌어서 높이 조절', 'Drag to resize')}"></div><div class="panel-head"></div><div class="panel-body" tabindex="0"></div></section>`,
});

// ───────────────────────── the right panel

const tab = (id, on, glyph, name, n = 0) => `<button type="button" role="tab" class="pane-tab ${on ? 'on' : ''}" data-tab="${id}" aria-selected="${on}">${icon(glyph)}<span>${e(name)}</span>${n ? `<b>${count(n)}</b>` : ''}</button>`;
/** The rail at the edge (its button and pictures never move) and, open, the name of what is shown. */
function drawRightHead() {
  const t = rightTab();
  const open = rightShown();
  const tabs = [['today', 'today', L('오늘', 'Today')], ...(inMail() ? [['person', 'contactCard', L('사람', 'Person')]] : [])];
  const fold = iconButton('fold-side', 'panelRight', open ? L('오른쪽 창 접기', 'Hide the right panel') : L('오른쪽 창 펴기', 'Show the right panel'), { cls: 'rail-button panel-fold' });
  const [, glyph, name] = tabs.find(([id]) => id === t);
  $('#side-pane .panel-head').innerHTML = `${icon(glyph)}<b>${e(name)}</b>`;
  $('#side-pane .side-rail').innerHTML = `${fold}<span class="rail-line"></span>${tabs.map(([id, g, n]) => `<button type="button" class="rail-button ${open && id === t ? 'active' : ''}" data-tab="${id}" title="${e(n)}" aria-label="${e(n)}" aria-pressed="${open && id === t}">${icon(g)}</button>`).join('')}`;
}
const title = (glyph, text) => `<h4 class="form-title">${icon(glyph)}<span>${e(text)}</span></h4>`;
const quiet = (text) => `<p class="panel-quiet">${e(text)}</p>`;

function drawToday() {
  const body = $('#side-pane .panel-body');
  if (!body.querySelector('.side-today')) {
    body.innerHTML = `<div class="side-today"></div><form class="add-line side-add">${icon('plus')}<input type="text" placeholder="${L('오늘 할 일 추가', 'Add a task for today')}" aria-label="${L('오늘 할 일 추가', 'Add a task for today')}" autocomplete="off"/></form><div class="side-tasks"></div>`;
  }
  const now = Date.now();
  const tomorrow = addDays(startOfDay(), 1).getTime();
  const event = (o) => `<button type="button" class="pick-row flat side-event ${!o.allDay && o.endMs < now ? 'past' : ''} ${!o.allDay && o.startMs <= now && o.endMs > now ? 'now' : ''}" data-day="${o.startMs}" title="${e(o.location || '')}"><span class="side-time">${o.allDay ? L('종일', 'All day') : e(timeText(o.startMs))}</span><span class="grow">${e(o.title || L('제목 없음', 'Untitled'))}</span></button>`;
  // An all-day event is its written day, whatever the zone.
  const starts = (o) => (o.allDay ? fromDay(o.start).getTime() : o.startMs);
  const next = day.events.filter((o) => starts(o) >= tomorrow);
  const today = day.events.filter((o) => starts(o) < tomorrow);
  body.querySelector('.side-today').innerHTML = `${title('today', dateText(new Date(), { month: 'long', day: 'numeric', weekday: 'long' }))}${today.map(event).join('') || quiet(L('오늘 일정이 없습니다', 'No events today'))}
    ${title('eventNew', L('내일', 'Tomorrow'))}${next.map(event).join('') || quiet(L('내일 일정이 없습니다', 'No events tomorrow'))}${title('taskNew', L('할 일', 'Tasks'))}`;
  const d = dayText(new Date());
  body.querySelector('.side-tasks').innerHTML = day.tasks.map((x) => `<div class="pick-row flat side-task"><button type="button" class="task-check" data-done="${e(x.id)}" title="${L('완료', 'Done')}" aria-label="${L('완료', 'Done')}: ${e(x.title)}">${icon('check')}</button><button type="button" class="side-task-name" data-tasks title="${e(x.title)}">${e(x.title)}</button><small class="${x.due < d ? 'danger-text' : ''}">${x.due < d ? L('지남', 'Overdue') : x.due === d ? L('오늘', 'Today') : e(dateText(fromDay(x.due), { month: 'numeric', day: 'numeric' }))}</small></div>`).join('') || quiet(L('이번 주에 할 일이 없습니다', 'Nothing due this week'));
}

/** The other side of the chosen message: its sender, or for own letters the first recipient. */
function chosenPerson() {
  const m = app.views.mail?.chosen()[0];
  if (!m) return null;
  const p = ['sent', 'drafts', 'outbox'].includes(folderOf(m.folderId)?.role) ? m.headers?.to?.[0] : { name: m.fromName, email: m.fromEmail };
  return p?.email ? { name: p.name || p.email, email: p.email } : null;
}
function drawPerson() {
  const body = $('#side-pane .panel-body');
  if (!who) { body.innerHTML = quiet(L('메일을 고르면 보낸 사람과 주고받은 메일이 나옵니다.', 'Choose a message to see its sender and your mail with them.')); return; }
  const c = who.contact;
  const line = (glyph, html) => `<div class="side-line">${icon(glyph)}<span>${html}</span></div>`;
  body.innerHTML = `<div class="side-person">${avatarHtml(c ?? { name: who.name, emails: [{ value: who.email }] }, 'side-avatar')}<div><b>${e(c?.name || who.name)}</b><small class="muted">${e([c?.job, c?.company].filter(Boolean).join(' · ') || (c ? L('내 연락처', 'In your contacts') : L('연락처에 없음', 'Not in your contacts')))}</small></div></div>
    <div class="side-actions">${iconButton('write', 'mailNew', L('메일 쓰기', 'Write mail'))}${iconButton('meet', 'meeting', L('모임 만들기', 'New meeting'))}${iconButton('contact', c ? 'edit' : 'personAdd', c ? L('연락처 편집…', 'Edit the contact…') : L('연락처에 추가…', 'Add to contacts…'))}${iconButton('find', 'search', L('이 사람의 메일 모두 찾기', 'Find all mail from them'))}</div>
    ${line('mail', e(who.email))}${(c?.phones ?? []).map((x) => line('phone', e(x.value))).join('')}${(c?.addresses ?? []).map((x) => line('place', e(x.value))).join('')}
    ${title('history', `${L('받은 메일', 'Mail from them')} ${count(who.total)}`)}${who.mail.map(mailRow).join('') || quiet(L('받은 메일이 없습니다', 'No mail from them'))}
    ${who.files.length ? title('attach', L('첨부 파일이 있는 메일', 'With attachments')) + who.files.map(mailRow).join('') : ''}`;
}
const mailRow = (m) => `<button type="button" class="pick-row flat" data-message="${m.id}" title="${e(m.subject)}">${icon(m.seen ? 'mailOpen' : 'mailUnread')}<span class="grow">${e(m.subject || L('(제목 없음)', '(no subject)'))}</span><small>${e(listDate(m.date))}</small></button>`;

export const refreshRight = async () => {
  if (!visible()) return;
  turn += 1;
  const mine = turn;
  drawRightHead();
  if (!rightShown()) return;
  try {
    if (rightTab() === 'today') {
      const from = startOfDay();
      const [events, tasks] = await Promise.all([api('events', { from: from.getTime(), to: addDays(from, 2).getTime() }), api('items', { kind: 'task' })]);
      if (mine !== turn) return;
      const week = dayText(addDays(from, 6));
      day = { events: events.filter((o) => !o.cancelled).sort((a, b) => a.startMs - b.startMs).slice(0, 20), tasks: tasks.filter((x) => !x.done && x.due && x.due <= week).sort((a, b) => a.due.localeCompare(b.due)).slice(0, 15) };
      drawToday();
    } else {
      const p = chosenPerson();
      if (!p) { who = null; drawPerson(); return; }
      const search = `from:${p.email}`;
      const [mail, files, contacts] = await Promise.all([api('messages', { view: 'all', search, limit: 8 }), api('messages', { view: 'all', search: `${search} has:attachment`, limit: 5 }), api('items', { kind: 'contact' })]);
      if (mine !== turn) return;
      who = { ...p, mail: mail.messages, total: mail.total, files: files.messages, contact: contacts.find((c) => c.emails?.some((x) => x.value.toLowerCase() === p.email.toLowerCase())) ?? null };
      drawPerson();
    }
  } catch (error) { console.warn(error); }
};

// ───────────────────────── the bottom panel

/** An account's state: [picture, class, words]. Also for the start page. */
export const stateOf = (a) => {
  const st = a.status ?? {};
  if (ctx.state.offline || st.state === 'offline') return ['offline', '', L('오프라인', 'Offline')];
  if (st.error) return ['warning', 'danger-text', errorText(st.error).split('\n')[0]];
  if (['busy', 'syncing', 'connecting'].includes(st.state)) return ['sync', '', L('확인하는 중…', 'Checking…')];
  return ['online', '', st.last ? L('연결됨', 'Connected') : L('아직 확인하지 않음', 'Not checked yet')];
};
function drawBottomTabs() {
  const head = $('#bottom-pane .panel-head');
  if (!head) return;
  const open = s().bottomOpen;
  const t = s().bottomTab;
  const on = open ? t : '';
  head.innerHTML = `${tab('accounts', on === 'accounts', 'server', L('계정 연결', 'Connections'))}${tab('outbox', on === 'outbox', 'outbox', L('보낼 메일', 'Outbox'), outbox.length)}${tab('log', on === 'log', 'history', L('활동 기록', 'Activity'))}<span class="grow"></span>
    ${t === 'log' ? iconButton('clear-log', 'trash', L('기록 지우기', 'Clear the log'), { disabled: !log.length }) : t === 'accounts' ? iconButton('sync-all', 'sync', L('모두 보내고 받기', 'Send and receive all')) : ''}${iconButton('fold-bottom', 'panelDown', open ? L('아래 창 접기', 'Hide the bottom panel') : L('아래 창 펴기', 'Show the bottom panel'), { cls: 'panel-fold' })}`;
}
function drawBottom() {
  if (!$('#bottom-pane')) return;
  drawBottomTabs();
  if (!s().bottomOpen) return;
  const body = $('#bottom-pane .panel-body');
  const top = body.scrollTop;
  const t = s().bottomTab;
  if (t === 'accounts') {
    const inbox = (a) => ctx.state.folders.filter((f) => f.accountId === a.id).reduce((x, f) => ({ unread: x.unread + (f.role === 'inbox' ? f.unread : 0), total: x.total + f.total }), { unread: 0, total: 0 });
    const rows = mailAccounts().map((a) => { const [glyph, cls, words] = stateOf(a); const n = inbox(a); return `<tr data-row-id="${a.id}"><td>${servicePicture(serviceOf(a), a.color || colorOf(a.email))}<b>${e(accountName(a))}</b></td><td class="muted">${e(a.email)}</td><td class="${cls}" title="${e(a.status?.error ? errorText(a.status.error) : '')}">${icon(glyph, glyph === 'sync' ? 'icon spin' : 'icon')}<span>${e(words)}</span></td><td>${a.status?.last ? e(listDate(a.status.last)) : '–'}</td><td class="num">${count(n.unread)}</td><td class="num">${count(n.total)}</td><td class="acts">${iconButton(`sync:${a.id}`, 'sync', L('이 계정만 보내고 받기', 'Send and receive this account'))}${iconButton(`account:${a.id}`, 'gear', L('계정 설정…', 'Account settings…'))}</td></tr>`; }).join('');
    body.innerHTML = rows ? `<table class="pane-table"><thead><tr><th>${L('계정', 'Account')}</th><th>${L('주소', 'Address')}</th><th>${L('상태', 'State')}</th><th>${L('마지막 확인', 'Last checked')}</th><th class="num">${L('읽지 않음', 'Unread')}</th><th class="num">${L('전체', 'Messages')}</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : `<div class="panel-none">${quiet(L('메일 계정이 없습니다.', 'There is no mail account.'))}${textButton('add-account', 'accountAdd', L('계정 추가…', 'Add an account…'))}</div>`;
  } else if (t === 'outbox') {
    const rows = outbox.map((m) => `<tr data-row-id="${m.id}"><td>${icon(m.error ? 'warning' : m.sendAt > Date.now() ? 'sendLater' : 'outbox')}<b>${e(m.subject || L('(제목 없음)', '(no subject)'))}</b></td><td>${e(people(m.headers?.to))}</td><td class="${m.error ? 'danger-text' : ''}">${e(m.error ? errorText(m.error).split('\n')[0] : m.sendAt > Date.now() ? L(`${fullTime(m.sendAt)}에 보냄`, `Goes ${fullTime(m.sendAt)}`) : L('보내는 중…', 'Sending…'))}</td><td class="acts">${iconButton(`send:${m.id}`, 'sentBox', L('지금 보내기', 'Send now'))}${iconButton(`edit:${m.id}`, 'edit', L('취소하고 다시 편집…', 'Take back and edit…'))}</td></tr>`).join('');
    body.innerHTML = rows ? `<table class="pane-table"><thead><tr><th>${L('제목', 'Subject')}</th><th>${L('받는 사람', 'To')}</th><th>${L('상태', 'State')}</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : quiet(L('보내기를 기다리는 메일이 없습니다. 예약한 메일과 보내지 못한 메일이 여기에 나옵니다.', 'No mail is waiting. Scheduled letters and letters that could not be sent appear here.'));
  } else {
    body.innerHTML = log.length ? log.map((x, i) => `<div class="log-line ${x.kind}" data-line="${i}"><time>${e(dateText(x.at, { hour: '2-digit', minute: '2-digit', second: '2-digit' }))}</time>${icon(KINDS[x.kind] ?? 'info')}<span>${e(x.text)}</span></div>`).join('') : quiet(L('아직 기록이 없습니다. 새 메일, 보낸 메일, 바꾼 것과 문제가 시간순으로 쌓입니다.', 'Nothing yet. New mail, sent mail, changes and problems are listed here.'));
  }
  body.scrollTop = top;
}
const refreshBottom = async () => {
  if (!visible()) return;
  try { outbox = (await api('messages', { view: 'outbox', limit: 100 })).messages; } catch (error) { console.warn(error); }
  drawBottom();
};

// ───────────────────────── both

/** The bottom panel lies beside the left pane, which is a part of each screen: its width is followed. */
const lefts = new WeakSet();
const leftSize = new ResizeObserver(() => placeBottom());
function placeBottom() {
  const mid = $('.main-mid');
  if (!mid) return;
  const left = mid.querySelector('.module:not([hidden]) .folder-pane');
  if (left && !lefts.has(left)) { lefts.add(left); leftSize.observe(left); }
  // 4: the bar right of the left pane (--bar in mail.css)
  mid.style.setProperty('--left', `${left?.offsetWidth ? left.offsetWidth + 4 : 0}px`);
  mid.style.setProperty('--low', `${$('#bottom-pane').offsetHeight}px`);
}
export function layout() {
  if (!$('.main-work')) return;
  const thin = narrow();
  const side = $('#side-pane');
  const bottom = $('#bottom-pane');
  const open = rightShown();
  const changed = side.classList.contains('folded') === open;
  side.classList.toggle('folded', !open);
  side.classList.toggle('over', open && thin);
  $('.main-work').classList.toggle('side-over', open && thin);
  side.style.width = open ? `${s().rightWidth}px` : '';
  if (changed) { drawRightHead(); ctx.selectionChanged?.(); }
  bottom.classList.toggle('folded', !s().bottomOpen);
  bottom.style.height = !s().bottomOpen ? '' : `${Math.max(100, Math.min(s().bottomHeight, $('.main-mid').clientHeight - 260))}px`;
  placeBottom();
}
/** The screen, the choice, the settings or the engine's data changed. */
let timer = 0;
export function refreshPanels() { clearTimeout(timer); timer = setTimeout(() => { layout(); refreshRight(); refreshBottom(); }, 60); }
export function selectionChanged() { if (rightTab() === 'person') { clearTimeout(selectionChanged.timer); selectionChanged.timer = setTimeout(refreshRight, 120); } }
/** Only an account's connection changed. */
export const statusChanged = () => { if (visible() && s().bottomTab === 'accounts') drawBottom(); };

const onSide = attempt(async (event) => {
  const t = event.target;
  const chosen = t.closest('[data-tab]')?.dataset.tab;
  if (chosen) { ctx.updateSettings({ rightTab: chosen }, { quiet: true }); if (rightShown()) await refreshRight(); else toggleRight(); return; }
  const when = t.closest('[data-day]')?.dataset.day;
  if (when) { await app.showModule('calendar'); await app.views.calendar.go(Number(when)); return; }
  const done = t.closest('[data-done]')?.dataset.done;
  if (done) {
    const x = day.tasks.find((k) => k.id === done);
    const finish = (yes) => api('finishTask', { id: done, done: yes });
    await finish(true);
    ctx.done({ label: L(`"${x.title}" 완료`, `“${x.title}” done`), undo: () => finish(false), redo: () => finish(true) });
    return;
  }
  if (t.closest('[data-tasks]')) { await app.showModule('tasks'); return; }
  const id = t.closest('[data-message]')?.dataset.message;
  if (id) { ctx.openMessage([...who.mail, ...who.files].find((m) => String(m.id) === id)); return; }
  switch (t.closest('[data-act]')?.dataset.act) {
    case 'fold-side': toggleRight(); break;
    case 'write': ctx.compose({ kind: 'new', to: [{ name: who.name, email: who.email }] }); break;
    case 'meet': { const at = new Date(Math.ceil(Date.now() / 1800000) * 1800000); const wall = (d) => `${dayText(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; ctx.newEvent({ start: wall(at), end: wall(new Date(at.getTime() + 3600000)), attendees: [{ name: who.name, email: who.email }] }); break; }
    case 'contact': await act.addSender({ fromName: who.name, fromEmail: who.email }); await refreshRight(); break;
    case 'find': ctx.run('search', `from:${who.email}`); break;
    default:
  }
});
const onAdd = attempt(async (event) => {
  event.preventDefault();
  const input = event.target.querySelector('input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  const x = readTask(text);
  let id = await api('putItem', { kind: 'task', item: { title: x.title, due: x.due || dayText(new Date()), parent: 'tasks', done: false, created: Date.now() } });
  const item = await api('item', { id });
  ctx.done({ label: L(`할 일 추가: ${x.title}`, `Task added: ${x.title}`), undo: () => api('deleteItem', { id }), redo: async () => { id = await api('putItem', { kind: 'task', item }); } });
});
const onBottom = attempt(async (event) => {
  const chosen = event.target.closest('[data-tab]')?.dataset.tab;
  if (chosen) { ctx.updateSettings({ bottomTab: chosen, bottomOpen: true }, { quiet: true }); await refreshBottom(); return; }
  const [what, id] = (event.target.closest('[data-act]')?.dataset.act ?? '').split(':');
  if (what === 'fold-bottom') ctx.updateSettings({ bottomOpen: !s().bottomOpen });
  else if (what === 'sync-all') ctx.run('sync');
  else if (what === 'sync') await api('syncNow', { accountId: Number(id) });
  else if (what === 'account') { const { openDialogKind } = await import('./dialogs/open.js'); await openDialogKind('accounts', { id: Number(id) }); }
  else if (what === 'add-account') ctx.run('addAccount');
  else if (what === 'clear-log') { log.length = 0; drawBottom(); }
  else if (what === 'send') await api('retrySend', { id: Number(id) });
  else if (what === 'edit') await act.takeBack(Number(id));
});

/** The right button in a panel: what is under the pointer first, then the panel itself. */
export async function panelMenu(target, at, commands) {
  const id = (name) => target.closest(`[data-${name}]`)?.dataset[name.replace(/-(.)/g, (_, c) => c.toUpperCase())];
  if (target.closest('#side-pane')) {
    const own = [];
    const mail = who && id('message') && [...who.mail, ...who.files].find((m) => String(m.id) === id('message'));
    if (mail) { act.messageMenu([mail], at); return null; }
    const when = id('day');
    if (when) {
      const d = dayText(new Date(Number(when)));
      own.push({ label: L('일정에서 보기', 'Show in the calendar'), icon: 'today', run: () => target.closest('[data-day]').click() }, { label: L('이 날 새 일정…', 'New event on this day…'), icon: 'eventNew', run: () => ctx.newEvent({ allDay: true, start: d, end: dayText(addDays(fromDay(d), 1)) }) });
    }
    const box = target.closest('.side-task');
    const task = box && day.tasks.find((x) => x.id === box.querySelector('[data-done]').dataset.done);
    if (task) {
      const put = (item) => api('putItem', { kind: 'task', item });
      const change = (label, item) => attempt(async () => { await put(item); ctx.done({ label, undo: () => put(task), redo: () => put(item) }); });
      const due = (name, n) => ({ label: name, icon: 'today', run: change(L('기한 바꿈', 'Due day changed'), { ...task, due: dayText(addDays(startOfDay(), n)) }) });
      own.push({ label: L('완료', 'Done'), icon: 'check', run: () => box.querySelector('[data-done]').click() }, { label: L('중요', 'Important'), icon: 'star', checked: Boolean(task.important), run: change(L('중요 표시', 'Importance'), { ...task, important: !task.important }) },
        { label: L('기한', 'Due'), icon: 'calWeek', items: [due(L('오늘', 'Today'), 0), due(L('내일', 'Tomorrow'), 1), due(L('일주일 뒤', 'In a week'), 7)] },
        { label: L('할 일 화면에서 보기', 'Show in Tasks'), icon: 'taskNew', run: () => app.showModule('tasks') },
        { label: L('삭제', 'Delete'), icon: 'trash', danger: true, run: attempt(async () => { await api('deleteItem', { id: task.id }); ctx.done({ label: L('할 일 삭제', 'Delete task'), undo: () => put(task), redo: () => api('deleteItem', { id: task.id }) }); }) });
    }
    if (!own.length && rightShown() && rightTab() === 'person' && who && !target.closest('.side-rail')) {
      const press = (name) => () => $(`.side-actions [data-act="${name}"]`)?.click();
      own.push({ label: L('메일 쓰기', 'Write mail'), icon: 'mailNew', run: press('write') }, { label: L('모임 만들기…', 'New meeting…'), icon: 'meeting', run: press('meet') }, { label: who.contact ? L('연락처 편집…', 'Edit the contact…') : L('연락처에 추가…', 'Add to contacts…'), icon: who.contact ? 'edit' : 'personAdd', run: press('contact') }, { label: L('메일 모두 찾기', 'Find all their mail'), icon: 'search', run: press('find') }, { label: L('주소 복사', 'Copy the address'), icon: 'copy', run: () => clipboardWrite(who.email) });
    }
    if (!own.length) own.push(...commands(['newEvent', 'newTask']));
    const go = (name) => () => $(`.side-rail [data-tab="${name}"]`)?.click();
    return [...own, 'sep', { label: L('오늘', 'Today'), icon: 'today', checked: rightShown() && rightTab() === 'today', run: go('today') }, ...(inMail() ? [{ label: L('사람', 'Person'), icon: 'contactCard', checked: rightShown() && rightTab() === 'person', run: go('person') }] : []), ...commands(['rightPanel'])];
  }
  const own = [];
  const row = target.closest('tr[data-row-id]')?.dataset.rowId;
  const t = s().bottomTab;
  if (row && t === 'accounts') own.push(...accountItems(ctx.state.accounts.find((a) => a.id === Number(row))));
  if (row && t === 'outbox') {
    const m = outbox.find((x) => x.id === Number(row));
    own.push({ label: L('지금 보내기', 'Send now'), icon: 'sentBox', run: attempt(() => api('retrySend', { id: m.id })) }, { label: L('취소하고 다시 편집…', 'Take back and edit…'), icon: 'edit', run: () => act.takeBack(m.id) }, 'sep', { label: L('보내지 않고 삭제', 'Delete without sending'), icon: 'trash', danger: true, run: () => act.remove([m]) });
  }
  if (t === 'log' && s().bottomOpen && !target.closest('.panel-head')) {
    const one = log[Number(target.closest('[data-line]')?.dataset.line ?? -1)];
    const line = (x) => `${fullTime(x.at)}  ${x.text}`;
    own.push({ label: L('이 줄 복사', 'Copy this line'), icon: 'copy', disabled: !one, run: () => clipboardWrite(line(one)) }, { label: L('모두 복사', 'Copy all'), icon: 'paste', disabled: !log.length, run: () => clipboardWrite(log.map(line).join('\n')) }, { label: L('기록 지우기', 'Clear the log'), icon: 'trash', danger: true, disabled: !log.length, run: () => { log.length = 0; drawBottom(); } });
  }
  if (!own.length) own.push(...commands(t === 'accounts' ? ['sync', 'addAccount', 'accounts', 'mailServers'] : ['sync', 'newMail']));
  const go = (name) => () => $(`#bottom-pane [data-tab="${name}"]`)?.click();
  const tabs = [['accounts', 'server', L('계정 연결', 'Connections')], ['outbox', 'outbox', L('보낼 메일', 'Outbox')], ['log', 'history', L('활동 기록', 'Activity')]];
  return [...own, 'sep', ...tabs.map(([name, glyph, label]) => ({ label, icon: glyph, checked: s().bottomOpen && t === name, run: go(name) })), ...commands(['bottomPanel'])];
}

let minute = 0;
/** Takes over the panels in a freshly drawn shell. `owner`: { views, showModule }. */
export function mountPanels(main, owner) {
  host = main;
  app = owner;
  const side = $('#side-pane');
  const bottom = $('#bottom-pane');
  side.addEventListener('click', onSide);
  side.addEventListener('submit', onAdd);
  bottom.addEventListener('click', onBottom);
  splitter(side.querySelector('.split'), { get: () => s().rightWidth, set: (v) => { side.style.width = `${v}px`; }, done: (v) => ctx.updateSettings({ rightWidth: v }, { quiet: true }), min: 250, max: 480, inverse: true });
  splitter(bottom.querySelector('.split'), { get: () => bottom.offsetHeight, set: (v) => { bottom.style.height = `${v}px`; placeBottom(); }, done: (v) => ctx.updateSettings({ bottomHeight: v }, { quiet: true }), min: 100, max: () => $('.main-mid').clientHeight - 260, vertical: true, inverse: true });
  new ResizeObserver(() => { const before = rightShown(); const was = !side.classList.contains('folded'); layout(); if (before && !was) refreshRight(); }).observe($('.main-mid'));
  drawRightHead();
  drawBottom();
  // The current event, "overdue" and the day itself move on with the clock.
  clearInterval(minute);
  minute = setInterval(() => { if (rightTab() === 'today') refreshRight(); }, 60000);
}
