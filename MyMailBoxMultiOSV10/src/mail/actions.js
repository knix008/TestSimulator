// What can be done to messages: each step tells the engine, says what happened and can be taken back.
// The menus offered in the list, the reading pane and a message's own window are here too.
import { api } from '../core.js';
import { ctx, attempt, folderOf, categoryOf, accountName } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { confirmDialog, formDialog } from '../ui/dialog.js';
import { showMenu } from '../ui/menu.js';
import { openDialogKind } from '../dialogs/open.js';
import { categoryName, folderIcon, folderName, dateText, startOfDay, addDays, wallText } from '../format.js';

const n = (list) => list.length;
const idsOf = (list) => list.map((m) => m.id);
/** What was moved, taken back; doing it again repeats the first step. */
function moved(label, was, redo) {
  if (!was?.length) return;
  let last = was;
  ctx.done({ label, undo: () => api('moveBack', { was: last }), redo: async () => { last = await redo(); } });
}

/** The list shows read and unread at once, before the engine has answered (view.js listens). */
const paintRead = (list, seen) => { if (list.length) document.dispatchEvent(new CustomEvent('mymailbox:read', { detail: { list, seen } })); };

/** Changes a property of messages; Undo gives each its old value back. */
async function change(label, list, changes, { quiet = false } = {}) {
  if (!list.length) return;
  const before = new Map();
  for (const m of list) {
    const old = {};
    for (const key of Object.keys(changes)) {
      if (key === 'addCategory' || key === 'removeCategory') old.categories = m.categories ?? [];
      else old[key] = m[key] ?? (typeof changes[key] === 'number' ? 0 : typeof changes[key] === 'boolean' ? false : '');
    }
    const id = JSON.stringify(old);
    before.set(id, [...(before.get(id) ?? []), m.id]);
  }
  const turned = 'seen' in changes ? list.filter((m) => Boolean(m.seen) !== changes.seen).map(({ id, thread }) => ({ id, thread })) : [];
  paintRead(turned, changes.seen);
  try { await api('update', { ids: idsOf(list), changes }); } catch (error) { paintRead(turned, !changes.seen); throw error; }
  if (!quiet) ctx.done({ label, undo: async () => { for (const [old, ids] of before) await api('update', { ids, changes: JSON.parse(old) }); }, redo: () => api('update', { ids: idsOf(list), changes }) });
}

export const setRead = attempt((list, seen, quiet) => change(seen ? L('읽음으로 표시', 'Mark as read') : L('읽지 않음으로 표시', 'Mark as unread'), list, { seen }, { quiet }));
export const setPinned = attempt((list, pinned) => change(pinned ? L('맨 위에 고정', 'Pin') : L('고정 해제', 'Unpin'), list, { pinned }));
export const setImportance = attempt((list, importance) => change(L('중요도', 'Importance'), list, { importance }));
export const setFlag = attempt((list, flag, due = 0, reminder = 0) => change(L('플래그', 'Flag'), list, { flag, flagDue: due, flagReminder: reminder }));
export const setSnooze = attempt(async (list, until) => {
  await change(L('다시 알림', 'Snooze'), list, { snooze: until });
  if (until) ctx.notify('success', L(`${dateText(until, { month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' })}에 다시 보여 줍니다`, `Will come back on ${dateText(until, { month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' })}`));
});
export const setOther = attempt(async (list, other, always) => {
  await change(other ? L('기타로 이동', 'Move to Other') : L('중요로 이동', 'Move to Focused'), list, { other });
  if (always) for (const email of new Set(list.map((m) => m.fromEmail))) await putSender(email, { focus: other ? 'other' : 'focused' });
});
export async function putSender(email, patch) {
  const all = await api('items', { kind: 'sender' });
  const old = all.find((s) => s.email?.toLowerCase() === email.toLowerCase()) ?? { email };
  await api('putItem', { kind: 'sender', item: { ...old, ...patch } });
}
export const toggleCategory = attempt((list, id) => {
  const on = list.every((m) => m.categories?.includes(id));
  return change(L('범주', 'Category'), list, on ? { removeCategory: id } : { addCategory: id });
});
export const clearCategories = attempt((list) => change(L('범주 지우기', 'Clear categories'), list, { categories: [] }));
export const setNote = attempt(async (m) => {
  const v = await formDialog({ title: L('메일에 메모', 'Note on the message'), icon: 'notes', fields: [{ id: 'note', label: L('메모', 'Note'), icon: 'notes', value: m.note ?? '', autofocus: true }], ok: L('저장', 'Save'), width: 560, note: L('나만 볼 수 있고 상대에게 보내지 않습니다. 비우면 메모가 지워집니다.', 'Only you see it; it is never sent. Leave it empty to remove the note.') });
  if (v) await change(L('메모', 'Note'), [m], { note: v.note.trim() });
});

export const remove = attempt(async (list, forever = false) => {
  if (!list.length) return false;
  // Mail already in the trash (or deleted with Shift) is gone for good: ask.
  const last = forever || list.every((m) => ['trash', 'outbox'].includes(folderOf(m.folderId)?.role));
  if (last && ctx.settings().confirmDelete !== false) {
    const answer = await confirmDialog({ title: L('완전히 삭제', 'Delete for good'), message: L(`메일 ${n(list)}개를 완전히 삭제할까요?`, `Delete ${n(list)} message(s) for good?`), detail: L('되돌릴 수 없습니다.', 'This cannot be undone.'), yes: L('삭제', 'Delete'), danger: true, icon: 'trash' });
    if (answer !== 'yes') return false;
  }
  const was = await api('delete', { ids: idsOf(list), forever: last });
  if (last) ctx.notify('success', L(`메일 ${n(list)}개를 삭제했습니다`, `Deleted ${n(list)} message(s)`));
  else moved(L(`메일 ${n(list)}개를 휴지통으로`, `Moved ${n(list)} to Trash`), was, () => api('delete', { ids: idsOf(list), forever: false }));
  return true;
});
export const archive = attempt(async (list) => {
  const was = await api('archive', { ids: idsOf(list) });
  moved(L(`메일 ${n(list)}개를 보관`, `Archived ${n(list)}`), was, () => api('archive', { ids: idsOf(list) }));
  return true;
});
export const move = attempt(async (list, to) => {
  const target = folderOf(to);
  const was = await api('move', { ids: idsOf(list), to });
  moved(L(`메일 ${n(list)}개를 "${folderName(target)}"(으)로 이동`, `Moved ${n(list)} to “${folderName(target)}”`), was, () => api('move', { ids: idsOf(list), to }));
  return true;
});
export const copy = attempt(async (list, to) => {
  await api('copy', { ids: idsOf(list), to });
  ctx.notify('success', L(`메일 ${n(list)}개를 "${folderName(folderOf(to))}"에 복사했습니다`, `Copied ${n(list)} to “${folderName(folderOf(to))}”`));
});
export const junk = attempt(async (list, on) => {
  const was = await api('junk', { ids: idsOf(list), junk: on });
  moved(on ? L(`메일 ${n(list)}개를 정크로`, `Marked ${n(list)} as junk`) : L('정크 아님', 'Not junk'), was, () => api('junk', { ids: idsOf(list), junk: on }));
  return true;
});
export const ignore = attempt(async (m) => {
  const answer = await confirmDialog({ title: L('대화 무시', 'Ignore the conversation'), message: L(`"${m.subject || L('제목 없음', 'no subject')}" 대화를 무시할까요?`, `Ignore “${m.subject || 'no subject'}”?`), detail: L('이 대화의 메일과 앞으로 오는 답장을 휴지통으로 옮깁니다.', 'Its messages, and replies that arrive later, go to the trash.'), yes: L('무시', 'Ignore'), icon: 'mute' });
  if (answer !== 'yes') return false;
  await api('ignore', { id: m.id });
  ctx.notify('success', L('이 대화를 무시합니다', 'The conversation is ignored'));
  return true;
});

export const chooseFolder = (title, exclude = 0) => openDialogKind('folder', { title, exclude });

/** Moving and copying: the folders used last, then the window with all of them. */
const RECENT = 'mymailbox.recentFolders';
const recentFolders = () => { try { return JSON.parse(localStorage.getItem(RECENT) ?? '[]').map(folderOf).filter(Boolean); } catch { return []; } };
const remember = (id) => { try { localStorage.setItem(RECENT, JSON.stringify([id, ...recentFolders().map((f) => f.id).filter((x) => x !== id)].slice(0, 6))); } catch { /* private mode */ } };
export async function moveSomewhere(list, copying = false) {
  const to = await chooseFolder(copying ? L('폴더에 복사', 'Copy to a folder') : L('폴더로 이동', 'Move to a folder'), copying ? 0 : list[0]?.folderId);
  if (!to) return false;
  remember(to);
  return copying ? copy(list, to) : move(list, to);
}
const moveItems = (list, after) => [
  ...recentFolders().filter((f) => f.id !== list[0]?.folderId).map((f) => ({ label: `${folderName(f)}${ctx.state.accounts.length > 2 ? ` — ${accountName(ctx.state.accounts.find((a) => a.id === f.accountId))}` : ''}`, icon: folderIcon(f), run: () => { remember(f.id); move(list, f.id).then(after); } })),
  ...(recentFolders().some((f) => f.id !== list[0]?.folderId) ? ['sep'] : []),
  { label: L('다른 폴더…', 'Another folder…'), icon: 'moveTo', key: 'Ctrl+Shift+V', run: () => moveSomewhere(list).then(after) },
  { label: L('폴더에 복사…', 'Copy to a folder…'), icon: 'copyTo', run: () => moveSomewhere(list, true) },
];
export const moveMenu = (list, anchor, after = () => {}) => showMenu(moveItems(list, after), anchor);

const swatch = (color) => `<span class="menu-swatch" style="background:${color}"></span>`;
const categoryItems = (list) => [
  ...ctx.state.categories.map((c) => ({ label: categoryName(c), flag: swatch(c.color), checked: n(list) > 0 && list.every((m) => m.categories?.includes(c.id)), run: () => toggleCategory(list, c.id) })),
  'sep',
  { label: L('범주 지우기', 'Clear categories'), icon: 'clear', disabled: !list.some((m) => m.categories?.length), run: () => clearCategories(list) },
  { label: L('범주 관리…', 'Manage categories…'), icon: 'categories', run: () => openDialogKind('categories') },
];
export const categoryMenu = (list, anchor) => showMenu(categoryItems(list), anchor);
export const categoryDots = (ids) => (ids ?? []).map((id) => categoryOf(id)).filter(Boolean).map((c) => `<span class="cat-chip" style="--cat:${c.color}" title="${categoryName(c).replace(/"/g, '&quot;')}"><i></i><span>${categoryName(c).replace(/</g, '&lt;')}</span></span>`).join('');

const at = (day, hour) => { const d = startOfDay(day); d.setHours(hour); return d.getTime(); };
const nextMonday = () => addDays(new Date(), ((8 - new Date().getDay()) % 7) || 7);
async function askTime(title, glyph, value) {
  const v = await formDialog({ title, icon: glyph, fields: [{ id: 'when', label: L('날짜와 시간', 'Date and time'), icon: 'today', type: 'datetime-local', value: wallText(value), autofocus: true }], ok: L('확인', 'OK') });
  const ms = v?.when ? new Date(v.when).getTime() : 0;
  return ms > Date.now() ? ms : v ? (ctx.notify('warning', L('지난 시간은 고를 수 없습니다', 'Choose a time in the future')), 0) : 0;
}
/** The times offered for "later": [label, moment]. */
export const laterTimes = () => {
  const now = new Date();
  return [
    ...(now.getHours() < 17 ? [[L('오늘 저녁 6시', 'This evening, 6 PM'), at(now, 18)]] : []),
    [L('내일 아침 8시', 'Tomorrow, 8 AM'), at(addDays(now, 1), 8)],
    ...(now.getDay() < 5 ? [[L('이번 주말', 'This weekend'), at(addDays(now, 6 - now.getDay()), 9)]] : []),
    [L('다음 주 월요일', 'Next Monday'), at(nextMonday(), 8)],
  ];
};
const clock = (ms) => dateText(ms, { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const snoozeItems = (list, after) => [
  { label: L('2시간 뒤', 'In 2 hours'), icon: 'clock', key: clock(Date.now() + 7200000), run: () => setSnooze(list, Date.now() + 7200000).then(after) },
  ...laterTimes().map(([label, ms]) => ({ label, icon: 'snooze', key: clock(ms), run: () => setSnooze(list, ms).then(after) })),
  { label: L('날짜와 시간 고르기…', 'Choose date and time…'), icon: 'today', run: async () => { const ms = await askTime(L('다시 알림', 'Snooze'), 'snooze', at(addDays(new Date(), 1), 8)); if (ms) setSnooze(list, ms).then(after); } },
  ...(list.some((m) => m.snooze) ? ['sep', { label: L('지금 받은 편지함으로', 'Back to the inbox now'), icon: 'inbox', run: () => setSnooze(list, 0).then(after) }] : []),
];
export const snoozeMenu = (list, anchor, after = () => {}) => showMenu(snoozeItems(list, after), anchor);

const flagItems = (list) => {
  const due = (label, day) => ({ label, icon: 'flag', key: dateText(day, { month: 'numeric', day: 'numeric' }), run: () => setFlag(list, 1, startOfDay(day).getTime()) });
  const now = new Date();
  return [
    due(L('오늘', 'Today'), now), due(L('내일', 'Tomorrow'), addDays(now, 1)), due(L('이번 주', 'This week'), addDays(now, Math.max(0, 5 - now.getDay()))), due(L('다음 주', 'Next week'), nextMonday()),
    { label: L('기한 없음', 'No date'), icon: 'flag', run: () => setFlag(list, 1) },
    { label: L('미리 알림 설정…', 'Set a reminder…'), icon: 'bell', run: async () => { const ms = await askTime(L('플래그 미리 알림', 'Flag reminder'), 'bell', at(addDays(now, 1), 9)); if (ms) setFlag(list, 1, startOfDay(ms).getTime(), ms); } },
    'sep',
    { label: L('완료로 표시', 'Mark complete'), icon: 'check', run: () => setFlag(list, 2) },
    { label: L('플래그 지우기', 'Clear flag'), icon: 'clear', disabled: !list.some((m) => m.flag), run: () => setFlag(list, 0) },
  ];
};
export const flagMenu = (list, anchor) => showMenu(flagItems(list), anchor);

export const saveMessages = attempt(async (list, format = 'eml') => {
  const { exportMessages } = await import('./files.js');
  await exportMessages(idsOf(list), format);
});

/** Turning mail into something else. */
export const makeEvent = attempt(async (m) => {
  const full = await api('message', { id: m.id });
  const start = new Date(); start.setMinutes(0, 0, 0); start.setHours(start.getHours() + 1);
  ctx.newEvent?.({ title: m.subject, start: wallText(start), end: wallText(start.getTime() + 3600000), description: full.text?.slice(0, 4000) ?? '', attendees: [{ name: m.fromName, email: m.fromEmail, status: 'NEEDS-ACTION', optional: false }] });
});
export const makeTask = attempt(async (m) => {
  await api('putItem', { kind: 'task', item: { parent: 'tasks', title: m.subject || L('제목 없는 메일', 'Mail without a subject'), notes: `${L('보낸 사람', 'From')}: ${m.fromName || m.fromEmail} <${m.fromEmail}>\n${m.preview ?? ''}` } });
  ctx.notify('success', L('할 일에 추가했습니다', 'Added to your tasks'));
});
export const addSender = attempt(async (m) => {
  const known = (await api('items', { kind: 'contact' })).find((c) => c.emails?.some((x) => x.value.toLowerCase() === m.fromEmail.toLowerCase()));
  await openDialogKind('contact', { item: known ?? { kind: 'contact', parent: 'contacts', name: m.fromName || m.fromEmail, emails: [{ kind: 'work', value: m.fromEmail }] } });
});

export const runQuickStep = attempt(async (step, list, after = () => {}) => {
  const all = idsOf(list);
  for (const a of step.actions ?? []) {
    if (a.kind === 'read') await api('update', { ids: all, changes: { seen: a.value !== 'no' } });
    else if (a.kind === 'flag') await api('update', { ids: all, changes: { flag: 1, flagDue: startOfDay().getTime() } });
    else if (a.kind === 'pin') await api('update', { ids: all, changes: { pinned: true } });
    else if (a.kind === 'category') await api('update', { ids: all, changes: { addCategory: a.value } });
    else if (a.kind === 'task') for (const m of list) await makeTask(m);
    else if (['reply', 'replyAll', 'forward'].includes(a.kind)) ctx.compose({ kind: a.kind, id: list[0].id, to: a.kind === 'forward' ? a.value : '' });
    // Moving comes last: afterwards the messages have left this list.
    else if (a.kind === 'move') await move(list, Number(a.value));
    else if (a.kind === 'archive') await archive(list);
    else if (a.kind === 'delete') await remove(list);
  }
  after();
  ctx.notify('success', L(`빠른 단계 "${step.name}"를 마쳤습니다`, `Quick step “${step.name}” done`));
});

/** The menu of a message or a selection. `after` runs when the messages left the list. */
export async function messageMenu(list, anchor, { after = () => {}, inWindow = false, print = () => {} } = {}) {
  if (!list.length) return;
  const one = list.length === 1;
  const m = list[0];
  const role = folderOf(m.folderId)?.role;
  const steps = await api('items', { kind: 'quickstep' }).catch(() => []);
  const unread = list.some((x) => !x.seen);
  const draft = role === 'drafts';
  if (role === 'outbox') {
    showMenu([
      { label: L('다시 편집…', 'Edit again…'), icon: 'edit', run: () => takeBack(m.id) },
      { label: L('지금 보내기', 'Send now'), icon: 'sentBox', run: attempt(() => api('retrySend', { id: m.id })) },
      'sep', { label: L('보내지 않고 삭제', 'Delete without sending'), icon: 'trash', danger: true, run: () => remove(list).then(after) },
    ], anchor);
    return;
  }
  showMenu([
    ...(draft && one ? [{ label: L('이어서 쓰기', 'Continue writing'), icon: 'edit', run: () => ctx.compose({ kind: 'edit', id: m.id }) }] : [
      { label: L('답장', 'Reply'), icon: 'reply', key: 'Ctrl+R', disabled: !one, run: () => ctx.compose({ kind: 'reply', id: m.id }) },
      { label: L('전체 답장', 'Reply all'), icon: 'replyAll', key: 'Ctrl+Shift+R', disabled: !one, run: () => ctx.compose({ kind: 'replyAll', id: m.id }) },
      { label: L('전달', 'Forward'), icon: 'forward', key: 'Ctrl+F', disabled: !one, run: () => ctx.compose({ kind: 'forward', id: m.id }) },
      { label: L('첨부 파일로 전달', 'Forward as attachment'), icon: 'attach', disabled: !one, run: () => ctx.compose({ kind: 'attach', id: m.id }) }]),
    'sep',
    { label: unread ? L('읽음으로 표시', 'Mark as read') : L('읽지 않음으로 표시', 'Mark as unread'), icon: unread ? 'mailOpen' : 'mailUnread', key: unread ? 'Ctrl+Q' : 'Ctrl+U', run: () => setRead(list, unread) },
    { label: L('플래그', 'Flag'), icon: 'flag', items: flagItems(list) },
    { label: L('범주', 'Categories'), icon: 'categories', items: categoryItems(list) },
    { label: list.every((x) => x.pinned) ? L('고정 해제', 'Unpin') : L('맨 위에 고정', 'Pin to the top'), icon: 'pin', run: () => setPinned(list, !list.every((x) => x.pinned)) },
    { label: L('다시 알림', 'Snooze'), icon: 'snooze', items: snoozeItems(list, after) },
    ...(steps.length ? [{ label: L('빠른 단계', 'Quick steps'), icon: 'quickStep', items: steps.map((s) => ({ label: s.name, icon: s.icon || 'quickStep', run: () => runQuickStep(s, list, after) })) }] : []),
    'sep',
    { label: L('이동', 'Move'), icon: 'moveTo', items: moveItems(list, after) },
    { label: L('보관', 'Archive'), icon: 'archive', key: 'Backspace', disabled: role === 'archive', run: () => archive(list).then(after) },
    { label: L('정크 메일', 'Junk'), icon: 'junk', items: [
      role === 'junk' ? { label: L('정크 아님', 'Not junk'), icon: 'notJunk', run: () => junk(list, false).then(after) } : { label: L('정크로 표시', 'Mark as junk'), icon: 'junk', run: () => junk(list, true).then(after) },
      { label: L('보낸 사람 차단', 'Block the sender'), icon: 'shieldBad', run: attempt(async () => { for (const x of new Set(list.map((y) => y.fromEmail))) await putSender(x, { junk: 'block' }); await junk(list, true); after(); }) },
      { label: L('항상 믿는 보낸 사람', 'Never block the sender'), icon: 'shield', run: attempt(async () => { for (const x of new Set(list.map((y) => y.fromEmail))) await putSender(x, { junk: 'safe' }); ctx.notify('success', L('수신 허용 목록에 넣었습니다', 'Added to safe senders')); }) },
      'sep', { label: L('정크 메일 설정…', 'Junk mail settings…'), icon: 'gear', run: () => openDialogKind('senders') }] },
    ...(one ? [{ label: L('정리', 'Tidy up'), icon: 'sweep', items: [
      { label: L('이 보낸 사람 메일 정리…', 'Sweep this sender…'), icon: 'sweep', run: () => openDialogKind('sweep', { id: m.id, from: m.fromName || m.fromEmail }) },
      { label: L('이 대화 무시', 'Ignore this conversation'), icon: 'mute', run: () => ignore(m).then((ok) => ok && after()) },
      { label: L('규칙 만들기…', 'Create a rule…'), icon: 'rules', run: () => openDialogKind('rules', { from: m.fromEmail, name: m.fromName || m.fromEmail }) },
      ...(m.headers?.unsubscribe ? [{ label: L('구독 취소', 'Unsubscribe'), icon: 'unsubscribe', run: () => unsubscribe(m) }] : [])] }] : []),
    ...(ctx.settings().focusedTab ? [{ label: m.other ? L('중요로 이동', 'Move to Focused') : L('기타로 이동', 'Move to Other'), icon: 'inbox', items: [
      { label: L('이번만', 'Just this time'), icon: 'check', run: () => setOther(list, !m.other, false) }, { label: L('이 보낸 사람은 항상', 'Always for this sender'), icon: 'repeat', run: () => setOther(list, !m.other, true) }] }] : []),
    'sep',
    ...(one ? [{ label: L('다른 것으로 만들기', 'Turn into'), icon: 'sparkles', items: [
      { label: L('일정…', 'Event…'), icon: 'eventNew', run: () => makeEvent(m) }, { label: L('할 일', 'Task'), icon: 'taskNew', run: () => makeTask(m) }, { label: L('연락처…', 'Contact…'), icon: 'personAdd', run: () => addSender(m) }] },
    { label: L('메모…', 'Note…'), icon: 'notes', run: () => setNote(m) },
    ...(inWindow ? [] : [{ label: L('새 창에서 열기', 'Open in a new window'), icon: 'windowNew', key: 'Enter', run: () => ctx.openMessage(m) }]),
    { label: L('원본 보기…', 'View source…'), icon: 'source', run: () => openDialogKind('source', { id: m.id, subject: m.subject }) },
    ...(role === 'sent' ? [{ label: L('다시 보내기…', 'Send again…'), icon: 'sync', run: () => ctx.compose({ kind: 'again', id: m.id }) }] : [])] : []),
    { label: L('파일로 저장…', 'Save as a file…'), icon: 'save', run: () => saveMessages(list, one ? 'eml' : 'mbox') },
    { label: L('인쇄…', 'Print…'), icon: 'print', key: 'Ctrl+P', run: () => print(list) },
    'sep',
    { label: L('삭제', 'Delete'), icon: 'trash', key: 'Delete', danger: true, run: () => remove(list).then((ok) => ok && after()) },
  ], anchor);
}

export const unsubscribe = attempt(async (m) => {
  const answer = await confirmDialog({ title: L('구독 취소', 'Unsubscribe'), message: L(`${m.fromName || m.fromEmail}의 메일을 그만 받을까요?`, `Stop mail from ${m.fromName || m.fromEmail}?`), yes: L('구독 취소', 'Unsubscribe'), icon: 'unsubscribe' });
  if (answer !== 'yes') return;
  const r = await api('unsubscribe', { id: m.id });
  if (r.url) { const { openExternal } = await import('../platform/native.js'); await openExternal(r.url); ctx.notify('info', L('브라우저에서 구독 취소를 마치세요', 'Finish unsubscribing in your browser')); } else ctx.notify('success', L('구독 취소를 요청했습니다', 'Asked to unsubscribe'));
});

/** A letter waiting in the outbox: back to the writing window. */
export const takeBack = attempt(async (id) => {
  const { message, answers } = await api('takeBack', { id });
  const draft = await api('saveDraft', { message });
  ctx.compose({ kind: 'edit', id: draft, answers });
});
export const glyph = icon;
