// The right panel (today's events and tasks; the person behind the chosen message) and the bottom panel
// (the accounts' connections, letters waiting to go, what happened). The main window's app.js owns them.
import { api, errorText } from './core.js';
import { ctx, attempt, accountName, mailAccounts, folderOf } from './context.js';
import { L } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml as e } from './ui/dom.js';
import { iconButton, textButton } from './ui/formkit.js';
import { splitter } from './ui/splitter.js';
import { avatarHtml } from './dialogs/people.js';
import { readTask } from './pim/tasks.js';
import * as act from './mail/actions.js';
import { addDays, count, dateText, dayText, fromDay, fullTime, listDate, people, startOfDay, timeText } from './format.js';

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
  side: `<aside id="side-pane" class="side-pane" aria-label="${L('오른쪽 창', 'Right panel')}"><div class="split" data-split="side" role="separator" title="${L('끌어서 폭 조절', 'Drag to resize')}"></div><div class="panel-head"></div><div class="panel-body"></div></aside>`,
  bottom: `<section id="bottom-pane" class="bottom-pane" aria-label="${L('아래 창', 'Bottom panel')}"><div class="split" data-split="bottom" role="separator" title="${L('끌어서 높이 조절', 'Drag to resize')}"></div><div class="panel-head"></div><div class="panel-body" tabindex="0"></div></section>`,
});

// ───────────────────────── the right panel

const tab = (id, on, glyph, name, n = 0) => `<button type="button" role="tab" class="pane-tab ${on ? 'on' : ''}" data-tab="${id}" aria-selected="${on}">${icon(glyph)}<span>${e(name)}</span>${n ? `<b>${count(n)}</b>` : ''}</button>`;
function drawRightHead() {
  const t = rightTab();
  $('#side-pane .panel-head').innerHTML = `${tab('today', t === 'today', 'today', L('오늘', 'Today'))}${inMail() ? tab('person', t === 'person', 'contactCard', L('사람', 'Person')) : ''}<span class="grow"></span>${iconButton('fold-side', 'panelRight', L('오른쪽 창 접기', 'Hide the right panel'), { cls: 'panel-fold' })}`;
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
  if (!visible() || !rightShown()) return;
  turn += 1;
  const mine = turn;
  drawRightHead();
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

const stateOf = (a) => {
  const st = a.status ?? {};
  if (ctx.state.offline || st.state === 'offline') return ['offline', '', L('오프라인', 'Offline')];
  if (st.error) return ['warning', 'danger-text', errorText(st.error).split('\n')[0]];
  if (['busy', 'syncing', 'connecting'].includes(st.state)) return ['sync', '', L('확인하는 중…', 'Checking…')];
  return ['online', '', st.last ? L('연결됨', 'Connected') : L('아직 확인하지 않음', 'Not checked yet')];
};
function drawBottomTabs() {
  const head = $('#bottom-pane .panel-head');
  if (!head) return;
  const t = s().bottomTab;
  head.innerHTML = `${tab('accounts', t === 'accounts', 'server', L('계정 연결', 'Connections'))}${tab('outbox', t === 'outbox', 'outbox', L('보낼 메일', 'Outbox'), outbox.length)}${tab('log', t === 'log', 'history', L('활동 기록', 'Activity'))}<span class="grow"></span>
    ${t === 'log' ? iconButton('clear-log', 'trash', L('기록 지우기', 'Clear the log'), { disabled: !log.length }) : t === 'accounts' ? iconButton('sync-all', 'sync', L('모두 보내고 받기', 'Send and receive all')) : ''}${iconButton('fold-bottom', 'panelDown', L('아래 창 접기', 'Hide the bottom panel'), { cls: 'panel-fold' })}`;
}
function drawBottom() {
  if (!$('#bottom-pane') || !s().bottomOpen) return;
  drawBottomTabs();
  const body = $('#bottom-pane .panel-body');
  const top = body.scrollTop;
  const t = s().bottomTab;
  if (t === 'accounts') {
    const inbox = (a) => ctx.state.folders.filter((f) => f.accountId === a.id).reduce((x, f) => ({ unread: x.unread + (f.role === 'inbox' ? f.unread : 0), total: x.total + f.total }), { unread: 0, total: 0 });
    const rows = mailAccounts().map((a) => { const [glyph, cls, words] = stateOf(a); const n = inbox(a); return `<tr><td>${icon('account')}<b>${e(accountName(a))}</b></td><td class="muted">${e(a.email)}</td><td class="${cls}" title="${e(a.status?.error ? errorText(a.status.error) : '')}">${icon(glyph, glyph === 'sync' ? 'icon spin' : 'icon')}<span>${e(words)}</span></td><td>${a.status?.last ? e(listDate(a.status.last)) : '–'}</td><td class="num">${count(n.unread)}</td><td class="num">${count(n.total)}</td><td class="acts">${iconButton(`sync:${a.id}`, 'sync', L('이 계정만 보내고 받기', 'Send and receive this account'))}${iconButton(`account:${a.id}`, 'gear', L('계정 설정…', 'Account settings…'))}</td></tr>`; }).join('');
    body.innerHTML = rows ? `<table class="pane-table"><thead><tr><th>${L('계정', 'Account')}</th><th>${L('주소', 'Address')}</th><th>${L('상태', 'State')}</th><th>${L('마지막 확인', 'Last checked')}</th><th class="num">${L('읽지 않음', 'Unread')}</th><th class="num">${L('전체', 'Messages')}</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : `<div class="panel-none">${quiet(L('메일 계정이 없습니다.', 'There is no mail account.'))}${textButton('add-account', 'accountAdd', L('계정 추가…', 'Add an account…'))}</div>`;
  } else if (t === 'outbox') {
    const rows = outbox.map((m) => `<tr><td>${icon(m.error ? 'warning' : m.sendAt > Date.now() ? 'sendLater' : 'outbox')}<b>${e(m.subject || L('(제목 없음)', '(no subject)'))}</b></td><td>${e(people(m.headers?.to))}</td><td class="${m.error ? 'danger-text' : ''}">${e(m.error ? errorText(m.error).split('\n')[0] : m.sendAt > Date.now() ? L(`${fullTime(m.sendAt)}에 보냄`, `Goes ${fullTime(m.sendAt)}`) : L('보내는 중…', 'Sending…'))}</td><td class="acts">${iconButton(`send:${m.id}`, 'sentBox', L('지금 보내기', 'Send now'))}${iconButton(`edit:${m.id}`, 'edit', L('취소하고 다시 편집…', 'Take back and edit…'))}</td></tr>`).join('');
    body.innerHTML = rows ? `<table class="pane-table"><thead><tr><th>${L('제목', 'Subject')}</th><th>${L('받는 사람', 'To')}</th><th>${L('상태', 'State')}</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : quiet(L('보내기를 기다리는 메일이 없습니다. 예약한 메일과 보내지 못한 메일이 여기에 나옵니다.', 'No mail is waiting. Scheduled letters and letters that could not be sent appear here.'));
  } else {
    body.innerHTML = log.length ? log.map((x) => `<div class="log-line ${x.kind}"><time>${e(dateText(x.at, { hour: '2-digit', minute: '2-digit', second: '2-digit' }))}</time>${icon(KINDS[x.kind] ?? 'info')}<span>${e(x.text)}</span></div>`).join('') : quiet(L('아직 기록이 없습니다. 새 메일, 보낸 메일, 바꾼 것과 문제가 시간순으로 쌓입니다.', 'Nothing yet. New mail, sent mail, changes and problems are listed here.'));
  }
  body.scrollTop = top;
}
const refreshBottom = async () => {
  if (!visible() || !s().bottomOpen) return;
  try { outbox = (await api('messages', { view: 'outbox', limit: 100 })).messages; } catch (error) { console.warn(error); }
  drawBottom();
};

// ───────────────────────── both

export function layout() {
  if (!$('.main-work')) return;
  const thin = narrow();
  const side = $('#side-pane');
  const bottom = $('#bottom-pane');
  side.hidden = !rightShown();
  side.classList.toggle('over', thin);
  side.style.width = `${s().rightWidth}px`;
  bottom.hidden = !s().bottomOpen;
  bottom.style.height = `${Math.max(100, Math.min(s().bottomHeight, $('.main-col').clientHeight - 260))}px`;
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
  if (chosen) { ctx.updateSettings({ rightTab: chosen }, { quiet: true }); await refreshRight(); return; }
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
  if (chosen) { ctx.updateSettings({ bottomTab: chosen }, { quiet: true }); await refreshBottom(); return; }
  const [what, id] = (event.target.closest('[data-act]')?.dataset.act ?? '').split(':');
  if (what === 'fold-bottom') ctx.updateSettings({ bottomOpen: false });
  else if (what === 'sync-all') ctx.run('sync');
  else if (what === 'sync') await api('syncNow', { accountId: Number(id) });
  else if (what === 'account') { const { openDialogKind } = await import('./dialogs/open.js'); await openDialogKind('accounts', { id: Number(id) }); }
  else if (what === 'add-account') ctx.run('addAccount');
  else if (what === 'clear-log') { log.length = 0; drawBottom(); }
  else if (what === 'send') await api('retrySend', { id: Number(id) });
  else if (what === 'edit') await act.takeBack(Number(id));
});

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
  splitter(side.querySelector('.split'), { get: () => s().rightWidth, set: (v) => { side.style.width = `${v}px`; }, done: (v) => ctx.updateSettings({ rightWidth: v }, { quiet: true }), min: 230, max: 460, inverse: true });
  splitter(bottom.querySelector('.split'), { get: () => bottom.offsetHeight, set: (v) => { bottom.style.height = `${v}px`; }, done: (v) => ctx.updateSettings({ bottomHeight: v }, { quiet: true }), min: 100, max: () => $('.main-col').clientHeight - 260, vertical: true, inverse: true });
  new ResizeObserver(() => { const before = side.hidden; layout(); if (before && !side.hidden) refreshRight(); }).observe($('.main-col'));
  drawRightHead();
  drawBottom();
  // The current event, "overdue" and the day itself move on with the clock.
  clearInterval(minute);
  minute = setInterval(() => { if (rightTab() === 'today') refreshRight(); }, 60000);
}
