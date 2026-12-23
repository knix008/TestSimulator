// The main window: title and menus, the icon toolbar with the search box, the rail of screens (mail,
// calendar, people, tasks, notes), the start page and the status bar; the commands behind them, the
// engine's news, and Undo.
import { api, onNews, errorText } from './core.js';
import { ctx, loadState, attempt, mailAccounts, accountName, roleFolder } from './context.js';
import { setLanguage, getLanguage, t, L } from './i18n.js';
import { icon, missingIcons } from './icons.js';
import { switchFlag } from './flags.js';
import { applyFont, applyTheme, resolveTheme, nextThemeId } from './themes.js';
import { loadSettings, storeSettings, ANIMATIONS, MODULES } from './domain/settings.js';
import { alertDialog, confirmDialog, dialogOpen } from './ui/dialog.js';
import { escapeHtml as e, keyLabel } from './ui/dom.js';
import { showMenu, menuKey, menuOpen } from './ui/menu.js';
import { showThemePicker, closeThemePicker } from './ui/themepicker.js';
import { serversBody, startPageHtml } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { AnimatedBackground } from './ui/background.js';
import { play, playPreview, transitionRunning } from './ui/transition.js';
import { openDialogKind } from './dialogs/open.js';
import { createMailView } from './mail/view.js';
import { composeLayer, openLayers } from './mail/layer.js';
import { importFiles } from './mail/files.js';
import { createCalendarView, VIEW_ICONS, viewTitles } from './calendar/view.js';
import { createPeopleView } from './pim/people.js';
import { createTasksView } from './pim/tasks.js';
import { createNotesView } from './pim/notes.js';
import { count, dayText, startOfDay, addDays, timeText, listDate, dateText, viewName } from './format.js';
import { mountPanels, panelHtml, refreshPanels, rightShown, selectionChanged as panelSelection, statusChanged, toggleRight, note as logNote, layout as layoutPanels } from './sidepanels.js';
import { installContextMenus, openServers } from './contextmenus.js';
import { failures, showRemedy } from './dialogs/remedy.js';
import * as native from './platform/native.js';

const VERSION = globalThis.__MYSECCHECK_BUILD__?.version ?? '1.0.0';
const appIconUrl = 'assets/icon-256.png';
const root = document.querySelector('#app');
const store = globalThis.localStorage;
const { desktop } = native;
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const state = { settings: loadSettings(store), showStart: true, transitioning: false, maximized: false, notice: null, undo: [], redo: [], minWidth: 0, today: null, reminders: false };
const views = {};
const s = () => state.settings;
const view = () => views[s().module];

// ───────────────────────── settings, notices, undo

/** What the open screen shows differently: it follows also when the Settings window changes it. */
const SHOWN = ['density', 'conversations', 'focusedTab', 'readingPane', 'darkMail', 'weekStart', 'dayStart', 'dayEnd', 'slotMinutes', 'weekNumbers', 'showLunar', 'showTerms', 'showFeasts', 'peopleSort'];
function updateSettings(patch, { quiet = false } = {}) {
  const before = state.settings;
  state.settings = loadSettings({ getItem: () => JSON.stringify({ ...before, ...patch }) });
  storeSettings(store, state.settings);
  const changed = (...keys) => keys.some((k) => k in patch && JSON.stringify(patch[k]) !== JSON.stringify(before[k]));
  if (changed('language')) { setLanguage(s().language); native.setBackendLanguage(s().language); api('setSettings', { settings: { language: s().language } }).catch(() => {}); }
  if (changed('theme', 'customTheme')) applyTheme(resolveTheme(s().theme, prefersDark(), s().customTheme));
  if (changed('fontFamily', 'fontSize', 'fontWeight', 'fontStyle')) applyFont(s());
  if (changed('language')) { rebuild(); return; }
  if (changed('fontSize', 'fontFamily', 'fontWeight')) { state.minWidth = 0; updateMinimumWidth(); }
  renderChrome();
  if (state.showStart) {
    const cards = changed('startShowTransition', 'startShowBackground', 'startShowToday', 'animation', 'backgroundKind', 'theme', 'customTheme', 'animationInterval', 'fontSize', 'fontFamily') || (!quiet && changed('startLayout'));
    if (cards) renderStartPage(); else syncTransitionCard();
  } else if (!quiet || changed(...SHOWN)) view()?.settingsChanged(patch);
}
/** The start page's screen change card shows the settings (they may have been changed in Settings). */
function syncTransitionCard() {
  const card = root.querySelector('#start-page [data-card="transition"]');
  if (!card) return;
  for (const chip of card.querySelectorAll('[data-start="transition"]')) { const on = chip.dataset.value === s().transition; chip.classList.toggle('active', on); chip.setAttribute('aria-checked', String(on)); }
  for (const b of card.querySelectorAll('[data-start-transition-speed]')) b.classList.toggle('active', Number(b.dataset.startTransitionSpeed) === s().transitionMs);
  const ms = card.querySelector('[data-start-transition-ms]');
  if (ms && document.activeElement !== ms) { ms.value = s().transitionMs; (ms.closest('.range-stepper') ?? ms).nextElementSibling.textContent = `${s().transitionMs} ms`; }
}

let noticeTimer = 0;
/** A line at the bottom; `action` { label, run } puts a button in it. */
function notify(kind, text, action = null, seconds = 6, { logged = true } = {}) {
  if (logged) logNote(kind, text);
  state.notice = { kind, text, action };
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderNotice(); }, seconds * 1000);
  renderNotice();
}
function renderNotice() {
  let bar = document.querySelector('.snackbar');
  if (!state.notice) { bar?.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.className = 'snackbar'; bar.setAttribute('role', 'status'); document.body.append(bar); bar.addEventListener('click', (event) => { const id = event.target.closest('[data-notice]')?.dataset.notice; if (id === 'action') { const { action } = state.notice; state.notice = null; renderNotice(); action.run(); } if (id === 'close') { state.notice = null; renderNotice(); } }); }
  const n = state.notice;
  bar.innerHTML = `<span class="status-notice ${n.kind}">${icon({ success: 'check', warning: 'warning', error: 'error' }[n.kind] ?? 'info')}<span>${e(n.text)}</span></span>${n.action ? `<button type="button" class="small-button" data-notice="action">${icon(n.action.icon ?? 'undo')}<span>${e(n.action.label)}</span></button>` : ''}<button type="button" class="tool-button" data-notice="close" aria-label="${L('닫기', 'Close')}">${icon('close')}</button>`;
}
const done = (step) => {
  state.undo.push(step);
  if (state.undo.length > 100) state.undo.shift();
  state.redo = [];
  notify('success', step.label, { label: L('실행 취소', 'Undo'), run: () => commands.undo.run() });
  renderToolbarState();
};
const step = (from, to, verb) => attempt(async () => {
  const x = state[from].pop();
  if (!x) return;
  await x[verb]();
  state[to].push(x);
  notify('info', `${verb === 'undo' ? L('취소', 'Undone') : L('다시 실행', 'Redone')}: ${x.label}`);
  renderToolbarState();
});
let failing = false;
async function fail(error) {
  console.warn(error);
  if (failing) return;
  failing = true;
  const [message, ...detail] = errorText(error).split('\n');
  logNote('error', message);
  try { await alertDialog({ title: L('문제가 생겼습니다', 'Something went wrong'), message, detail: detail.join('\n'), error: true }); } finally { failing = false; }
}

// ───────────────────────── windows for letters and messages

let windowNumber = 0;
async function compose(params = {}) {
  if (!mailAccounts().length) {
    if (await confirmDialog({ title: L('메일 쓰기', 'Write a message'), message: L('메일을 보내려면 먼저 계정이 필요합니다. 계정을 추가할까요?', 'You need an account to send mail. Add one now?'), yes: L('계정 추가', 'Add an account'), icon: 'accountAdd' }) === 'yes') await openDialogKind('addaccount');
    return;
  }
  if (!desktop) { await composeLayer(params); return; }
  windowNumber += 1;
  await native.openViewWindow(`win-compose-${Date.now().toString(36)}-${windowNumber}`, L('새 메일', 'New message'), 860, 700, { kind: 'compose', params });
}
async function openMessage(m) {
  if (!desktop) { globalThis.open(`?view=window&kind=message&id=${m.id}`, `message-${m.id}`, 'popup,width=860,height=720'); return; }
  await native.openViewWindow(`win-message-${m.id}`, m.subject || L('(제목 없음)', '(no subject)'), 860, 720, { kind: 'message', params: { id: m.id } });
}
/** A letter was handed over: it can be taken back until it goes. */
function sending(id, { scheduled, at, seconds }) {
  const back = attempt(async () => { const { takeBack } = await import('./mail/actions.js'); await takeBack(id); });
  if (scheduled) notify('success', L(`${dateText(at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}에 보냅니다`, `Will be sent ${dateText(at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`), { label: L('취소', 'Take back'), run: back }, 8);
  else if (seconds) notify('info', L('메일을 보냅니다…', 'Sending…'), { label: L('보내기 취소', 'Undo send'), run: back }, seconds);
  else notify('info', L('메일을 보냅니다…', 'Sending…'));
}
const newEvent = (event = {}) => { const start = new Date(Math.ceil(Date.now() / 1800000) * 1800000); return openDialogKind('event', { event: event.start ? event : { start: `${dayText(start)}T${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`, end: `${dayText(start.getTime() + 3600000)}T${String(new Date(start.getTime() + 3600000).getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`, ...event } }); };

// ───────────────────────── commands

const inMail = () => !state.showStart && s().module === 'mail';
const inCalendar = () => !state.showStart && s().module === 'calendar';
const selected = () => inMail() && views.mail.hasSelection();
const one = () => inMail() && views.mail.selectedCount() === 1;
const mail = (name) => () => views.mail.commands[name]();
const cmd = (glyph, label, run, more = {}) => ({ icon: glyph, label, run: attempt(async (...args) => run(...args)), ...more });
const go = (name) => async () => { await showModule(name); };
/** The calendar, on a day when one is meant. */
const goCalendar = async (day) => { await showModule('calendar'); if (day) await views.calendar.go(new Date(day)); };
const NEW = { mail: 'newMail', calendar: 'newEvent', people: 'newContact', tasks: 'newTask', notes: 'newNote' };

const commands = {
  home: cmd('home', () => L('시작 화면', 'Start page'), () => (state.showStart ? showMain() : showStartPage()), { key: 'Alt+Home' }),
  new: cmd('plus', () => commands[NEW[s().module]].label(), () => commands[NEW[s().module]].run(), { key: 'Ctrl+N' }),
  newMail: cmd('mailNew', () => L('새 메일', 'New message'), () => compose({ kind: 'new' }), { key: 'Ctrl+Shift+M' }),
  newEvent: cmd('eventNew', () => L('새 일정', 'New event'), () => (inCalendar() ? views.calendar.create() : newEvent()), { key: 'Ctrl+Shift+A' }),
  newContact: cmd('personAdd', () => L('새 연락처', 'New contact'), () => openDialogKind('contact', { item: {} }), { key: 'Ctrl+Shift+C' }),
  newGroup: cmd('people', () => L('새 연락처 그룹', 'New contact group'), () => openDialogKind('group', { item: {} })),
  newTask: cmd('taskNew', () => L('새 할 일', 'New task'), async () => { await showModule('tasks'); views.tasks.commands.newTask(); }, { key: 'Ctrl+Shift+K' }),
  newNote: cmd('noteNew', () => L('새 메모', 'New note'), async () => { await showModule('notes'); views.notes.commands.newNote(); }, { key: 'Ctrl+Shift+N' }),
  sync: cmd('sync', () => L('모두 보내고 받기', 'Send and receive all'), async () => { await api('syncNow', { accountId: 0 }); notify('info', L('새 메일을 확인합니다…', 'Checking for mail…'), null, 2); }, { key: 'F9' }),
  offline: cmd('offline', () => L('오프라인으로 작업', 'Work offline'), async () => { await api('setOffline', { offline: !ctx.state.offline }); await reload(); }, { checked: () => ctx.state.offline }),
  import: cmd('importFile', () => L('파일 가져오기…', 'Import files…'), () => importFiles({ folderId: inMail() ? views.mail.place()?.folderId ?? 0 : 0 })),
  exportFolder: cmd('exportFile', () => L('이 폴더 내보내기…', 'Export this folder…'), mail('exportFolder'), { enabled: () => inMail() && Boolean(views.mail.place()?.folderId) }),
  print: cmd('print', () => L('인쇄…', 'Print…'), () => view().commands.print(), { key: 'Ctrl+P', enabled: () => !state.showStart }),
  exit: cmd('exit', () => L('끝내기', 'Exit'), () => requestExit(true), { key: 'Alt+F4' }),
  undo: cmd('undo', () => L('실행 취소', 'Undo'), step('undo', 'redo', 'undo'), { key: 'Ctrl+Z', enabled: () => state.undo.length > 0 }),
  redo: cmd('redo', () => L('다시 실행', 'Redo'), step('redo', 'undo', 'redo'), { key: 'Ctrl+Y', enabled: () => state.redo.length > 0 }),
  selectAll: cmd('selectAll', () => L('모두 선택', 'Select all'), mail('selectAll'), { key: 'Ctrl+A', enabled: inMail }),
  search: cmd('search', () => L('찾기', 'Search'), async (text) => { if (state.showStart) await showMain(); if (typeof text === 'string') { await showModule('mail'); setSearchText(text); return; } const box = root.querySelector('#search-input'); box.focus(); box.select(); }, { key: 'Ctrl+E' }),
  advancedSearch: cmd('filter', () => L('고급 검색…', 'Advanced search…'), async () => { const q = await openDialogKind('search', { text: '' }); if (q) { await showModule('mail'); setSearchText(q); } }, { key: 'Ctrl+Shift+E' }),
  reply: cmd('reply', () => L('답장', 'Reply'), mail('reply'), { key: 'Ctrl+R', enabled: one }),
  replyAll: cmd('replyAll', () => L('전체 답장', 'Reply all'), mail('replyAll'), { key: 'Ctrl+Shift+R', enabled: one }),
  forward: cmd('forward', () => L('전달', 'Forward'), mail('forward'), { key: 'Ctrl+F', enabled: one }),
  delete: cmd('trash', () => L('삭제', 'Delete'), () => view().commands.delete?.(), { key: 'Delete', enabled: () => !state.showStart && Boolean(view()?.hasSelection()) }),
  deleteForever: cmd('trash', () => L('완전히 삭제', 'Delete for good'), mail('deleteForever'), { key: 'Shift+Delete', enabled: selected }),
  archive: cmd('archive', () => L('보관', 'Archive'), mail('archive'), { key: 'Backspace', enabled: selected }),
  junk: cmd('junk', () => L('정크 메일', 'Junk'), mail('junk'), { key: 'Ctrl+Alt+J', enabled: selected }),
  move: cmd('moveTo', () => L('폴더로 이동', 'Move to a folder'), mail('moveMenu'), { key: 'Ctrl+Shift+V', enabled: selected }),
  markRead: cmd('mailOpen', () => L('읽음으로 표시', 'Mark as read'), mail('markRead'), { key: 'Ctrl+Q', enabled: selected }),
  markUnread: cmd('mailUnread', () => L('읽지 않음으로 표시', 'Mark as unread'), mail('markUnread'), { key: 'Ctrl+U', enabled: selected }),
  read: cmd('mailOpen', () => L('읽음 / 읽지 않음', 'Read / unread'), mail('read'), { enabled: selected }),
  readAll: cmd('mailOpen', () => L('폴더 전체를 읽음으로', 'Mark the whole folder as read'), mail('readAll'), { key: 'Ctrl+Shift+Q', enabled: () => inMail() && Boolean(views.mail.place()?.folderId) }),
  flag: cmd('flag', () => L('플래그', 'Flag'), mail('flag'), { key: 'Insert', enabled: selected }),
  flagMenu: cmd('today', () => L('플래그 기한…', 'Flag for a day…'), mail('flagMenu'), { enabled: selected }),
  category: cmd('categories', () => L('범주', 'Categories'), mail('category'), { enabled: selected }),
  snooze: cmd('snooze', () => L('다시 알림', 'Snooze'), mail('snooze'), { enabled: selected }),
  pin: cmd('pin', () => L('맨 위에 고정', 'Pin to the top'), mail('pin'), { enabled: selected }),
  quickSteps: cmd('quickStep', () => L('빠른 단계', 'Quick steps'), mail('quickSteps'), { enabled: inMail }),
  openMessage: cmd('windowNew', () => L('새 창에서 열기', 'Open in a new window'), mail('openMessage'), { key: 'Ctrl+O', enabled: one }),
  source: cmd('source', () => L('원본 보기…', 'View source…'), mail('source'), { enabled: one }),
  saveMessage: cmd('save', () => L('파일로 저장…', 'Save as a file…'), mail('saveMessage'), { key: 'Ctrl+S', enabled: selected }),
  newFolder: cmd('folderAdd', () => L('새 폴더…', 'New folder…'), mail('newFolder'), { enabled: inMail }),
  mail: cmd('mail', () => L('메일', 'Mail'), go('mail'), { key: 'Ctrl+1', checked: () => !state.showStart && s().module === 'mail' }),
  calendar: cmd('today', () => L('일정', 'Calendar'), goCalendar, { key: 'Ctrl+2', checked: () => !state.showStart && s().module === 'calendar' }),
  people: cmd('people', () => L('연락처', 'People'), go('people'), { key: 'Ctrl+3', checked: () => !state.showStart && s().module === 'people' }),
  tasks: cmd('taskNew', () => L('할 일', 'Tasks'), go('tasks'), { key: 'Ctrl+4', checked: () => !state.showStart && s().module === 'tasks' }),
  notes: cmd('notes', () => L('메모', 'Notes'), go('notes'), { key: 'Ctrl+5', checked: () => !state.showStart && s().module === 'notes' }),
  leftPanel: cmd('panelLeft', () => L('왼쪽 창', 'Left pane'), () => updateSettings({ leftOpen: !s().leftOpen }), { key: 'Ctrl+B', checked: () => s().leftOpen, enabled: () => s().module !== 'notes' }),
  rightPanel: cmd('panelRight', () => L('오른쪽 창', 'Right panel'), toggleRight, { key: 'Ctrl+Alt+B', checked: rightShown }),
  bottomPanel: cmd('panelDown', () => L('아래 창', 'Bottom panel'), () => updateSettings({ bottomOpen: !s().bottomOpen }), { key: 'Ctrl+Alt+D', checked: () => s().bottomOpen }),
  statusBar: cmd('statusBar', () => L('상태 표시줄', 'Status bar'), () => updateSettings({ showStatusBar: !s().showStatusBar }), { checked: () => s().showStatusBar }),
  readRight: cmd('readRight', () => L('읽기 창: 오른쪽', 'Reading pane: right'), () => updateSettings({ readingPane: 'right' }), { checked: () => s().readingPane === 'right' }),
  readBottom: cmd('readBottom', () => L('읽기 창: 아래', 'Reading pane: below'), () => updateSettings({ readingPane: 'bottom' }), { checked: () => s().readingPane === 'bottom' }),
  readOff: cmd('readOff', () => L('읽기 창: 끄기', 'Reading pane: off'), () => updateSettings({ readingPane: 'off' }), { checked: () => s().readingPane === 'off' }),
  conversations: cmd('conversation', () => L('대화로 묶기', 'Conversations'), () => { updateSettings({ conversations: !s().conversations }); views.mail?.load(); }, { checked: () => s().conversations }),
  focusedTab: cmd('inbox', () => L('중요 · 기타 나누기', 'Focused and Other'), () => { updateSettings({ focusedTab: !s().focusedTab }); views.mail?.load(); }, { checked: () => s().focusedTab }),
  zoomIn: cmd('zoomIn', () => L('크게', 'Zoom in'), mail('zoomIn'), { key: 'Ctrl+=', enabled: inMail }),
  zoomOut: cmd('zoomOut', () => L('작게', 'Zoom out'), mail('zoomOut'), { key: 'Ctrl+-', enabled: inMail }),
  zoom100: cmd('zoomReset', () => L('원래 크기', 'Actual size'), mail('zoom100'), { key: 'Ctrl+0', enabled: inMail }),
  calToday: cmd('today', () => L('오늘로', 'Go to today'), async () => { await showModule('calendar'); views.calendar.commands.today(); }, { key: 'Ctrl+T' }),
  calPrevious: cmd('chevronLeft', () => L('이전', 'Previous'), () => views.calendar.commands.previous(), { enabled: inCalendar }),
  calNext: cmd('chevronRight', () => L('다음', 'Next'), () => views.calendar.commands.next(), { enabled: inCalendar }),
  ...Object.fromEntries(Object.entries(VIEW_ICONS).map(([id, glyph]) => [`cal-${id}`, cmd(glyph, () => viewTitles()[id], async () => { updateSettings({ calendarView: id }); await showModule('calendar'); }, { checked: () => s().calendarView === id })])),
  addCalendar: cmd('server', () => L('캘린더 추가…', 'Add a calendar…'), () => openDialogKind('collection')),
  refreshCollections: cmd('sync', () => L('서버 일정·연락처 새로 고침', 'Refresh server calendars and contacts'), async () => { await api('refreshCollections'); notify('success', L('새로 고쳤습니다', 'Refreshed')); }),
  contactMail: cmd('mailNew', () => L('이 사람에게 메일', 'Mail this person'), () => views.people.commands.mailTo(), { enabled: () => !state.showStart && s().module === 'people' && views.people.hasSelection() }),
  accounts: cmd('account', () => L('메일 계정…', 'Mail accounts…'), () => openDialogKind('accounts')),
  mailServers: cmd('server', () => L('메일 서버 설정…', 'Mail server settings…'), () => openServers()),
  addAccount: cmd('accountAdd', () => L('계정 추가…', 'Add an account…'), addAccount),
  rules: cmd('rules', () => L('규칙…', 'Rules…'), () => openDialogKind('rules')),
  categories: cmd('categories', () => L('범주 관리…', 'Manage categories…'), () => openDialogKind('categories')),
  signatures: cmd('signature', () => L('서명…', 'Signatures…'), () => openDialogKind('signatures')),
  templates: cmd('template', () => L('서식 파일…', 'Templates…'), () => openDialogKind('templates')),
  manageSteps: cmd('quickStep', () => L('빠른 단계 관리…', 'Manage quick steps…'), () => openDialogKind('quicksteps')),
  searchFolders: cmd('searchFolder', () => L('검색 폴더…', 'Search folders…'), () => openDialogKind('searchfolders')),
  senders: cmd('shield', () => L('정크 메일과 보낸 사람…', 'Junk mail and senders…'), () => openDialogKind('senders')),
  away: cmd('away', () => L('자동 회신…', 'Automatic replies…'), async () => { await openDialogKind('away'); await reload(); }, { checked: () => ctx.state.away?.enabled === true }),
  addressBook: cmd('contactCard', () => L('주소록…', 'Address book…'), async () => { const r = await openDialogKind('addressbook', {}); if (r && [...r.to, ...r.cc, ...r.bcc].length) compose({ kind: 'new', ...r }); }, { key: 'Ctrl+Shift+B' }),
  reminders: cmd('bell', () => L('미리 알림…', 'Reminders…'), async () => { if ((await api('reminders')).length) await showReminders(); else notify('info', L('지금은 알림이 없습니다', 'No reminders right now')); }),
  settings: cmd('gear', () => L('설정…', 'Settings…'), () => openDialogKind('settings', { tab: 'general' }), { key: 'Ctrl+,' }),
  theme: cmd('palette', () => L('다음 테마', 'Next theme'), () => updateSettings({ theme: nextThemeId(s().theme) })),
  themeMenu: cmd('chevronDown', () => t('action.themeChoose'), () => showThemePicker(root.querySelector('#toolbar [data-command="themeMenu"]'), { theme: () => s().theme, pick: (id) => updateSettings({ theme: id }), editCustom: () => openDialogKind('settings', { tab: 'custom' }) })),
  language: cmd('globe', () => (getLanguage() === 'ko' ? 'English' : '한국어'), () => updateSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' })),
  userGuide: cmd('userGuide', () => L('사용 설명서', 'User’s guide'), () => native.openGuideWindow('guide', t('action.userGuide')), { key: 'F1' }),
  tutorial: cmd('play', () => L('따라 하기', 'Tutorial'), () => native.openGuideWindow('tutorial', L('따라 하기', 'Tutorial')), { key: 'Shift+F1' }),
  shortcuts: cmd('keyboard', () => L('바로 가기 키…', 'Keyboard shortcuts…'), () => openDialogKind('shortcuts', { groups: shortcutGroups() })),
  about: cmd('info', () => L('MySecurityChecker 정보…', 'About MySecurityChecker…'), () => openDialogKind('about')),
  signOut: cmd('logout', () => L('웹에서 로그아웃', 'Sign out of the web'), async () => { await fetch('logout', { method: 'POST', headers: { 'X-MySecurityChecker': '1' } }); location.reload(); }, { enabled: () => Boolean(globalThis.__MYSECCHECK_WEB__?.login) }),
};
async function addAccount() {
  const id = await openDialogKind('addaccount');
  if (!id) return;
  await reload();
  const inbox = roleFolder(id, 'inbox');
  notify('success', L('계정을 추가했습니다. 메일을 받아 옵니다.', 'Account added. Fetching your mail.'));
  await showModule('mail');
  if (inbox) await views.mail.go({ folderId: inbox.id });
}
const label = (id) => commands[id].label();
const tipOf = (id) => `${label(id).replace(/…$/, '')}${commands[id].key ? ` (${keyLabel(commands[id].key)})` : ''}`;
const enabled = (id) => commands[id].enabled?.() !== false;
const run = (id, ...args) => { if (commands[id] && enabled(id)) return commands[id].run(...args); return undefined; };

const MENUS = () => ({
  file: ['file', L('파일', 'File'), ['newMail', 'newEvent', 'newContact', 'newGroup', 'newTask', 'newNote', null, 'openMessage', 'saveMessage', 'import', 'exportFolder', 'print', null, 'addAccount', 'accounts', 'mailServers', null, ...(desktop ? ['exit'] : ['signOut'])]],
  edit: ['edit', L('편집', 'Edit'), ['undo', 'redo', null, 'selectAll', 'delete', null, 'search', 'advancedSearch']],
  view: ['eye', L('보기', 'View'), ['mail', 'calendar', 'people', 'tasks', 'notes', null, 'readRight', 'readBottom', 'readOff', null, 'conversations', 'focusedTab', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', null, 'zoomIn', 'zoomOut', 'zoom100']],
  message: ['mail', L('메일', 'Message'), ['sync', null, 'reply', 'replyAll', 'forward', null, 'markRead', 'markUnread', 'readAll', 'flag', 'flagMenu', 'category', 'pin', 'snooze', null, 'move', 'archive', 'junk', 'deleteForever', null, 'newFolder', 'quickSteps', 'source']],
  calendar: ['today', L('일정', 'Calendar'), ['newEvent', 'calToday', 'calPrevious', 'calNext', null, 'cal-day', 'cal-work', 'cal-week', 'cal-month', 'cal-agenda', null, 'addCalendar', 'refreshCollections', 'reminders']],
  tools: ['gear', L('도구', 'Tools'), ['rules', 'manageSteps', 'searchFolders', 'categories', 'signatures', 'templates', null, 'senders', 'away', 'addressBook', null, 'offline', 'theme', 'language', 'settings']],
  help: ['userGuide', L('도움말', 'Help'), ['userGuide', 'tutorial', 'shortcuts', null, 'about']],
});
const menuItems = (ids) => ids.map((id) => (id ? { label: label(id), icon: commands[id].icon, ...(id === 'language' ? { flag: switchFlag(getLanguage()) } : {}), key: commands[id].key ? keyLabel(commands[id].key) : '', checked: commands[id].checked?.(), disabled: !enabled(id), run: () => run(id) } : 'sep'));
const shortcutGroups = () => {
  const groups = Object.values(MENUS()).map(([glyph, name, ids]) => ({ name, icon: glyph, rows: ids.filter((id) => id && commands[id].key).map((id) => [commands[id].icon, label(id).replace(/…$/, ''), commands[id].key]) })).filter((g) => g.rows.length);
  groups.find((g) => g.icon === 'eye')?.rows.unshift([commands.home.icon, label('home'), commands.home.key]);
  groups.push({ name: L('메일 목록', 'Message list'), icon: 'list', rows: [['chevronDown', L('다음 / 이전 메일', 'Next / previous message'), '↑ ↓'], ['windowNew', L('새 창에서 열기', 'Open in a window'), 'Enter'], ['mailOpen', L('읽기 창 내려가기', 'Scroll the message'), 'Space'], ['selectAll', L('여러 개 고르기', 'Choose several'), 'Shift+↑ ↓']] });
  groups.push({ name: L('메일 쓰기', 'Writing'), icon: 'mailNew', rows: [['sentBox', L('보내기', 'Send'), 'Ctrl+Enter'], ['save', L('임시 저장', 'Save the draft'), 'Ctrl+S'], ['link', L('링크', 'Link'), 'Ctrl+K'], ['close', L('닫기', 'Close'), 'Esc']] });
  return groups;
};

// ───────────────────────── the shell

const GRIP_DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';
const TOOLBAR = {
  mail: [['new', 'sync', 'print'], ['undo', 'redo'], ['reply', 'replyAll', 'forward'], ['delete', 'archive', 'junk', 'move'], ['read', 'flag', 'category', 'pin', 'snooze'], ['quickSteps', 'rules']],
  calendar: [['new', 'refreshCollections', 'print'], ['undo', 'redo'], ['calPrevious', 'calToday', 'calNext'], ['delete', 'addCalendar', 'reminders']],
  people: [['new', 'newGroup', 'print'], ['undo', 'redo'], ['contactMail', 'delete'], ['import']],
  tasks: [['new', 'print'], ['undo', 'redo'], ['delete', 'reminders']],
  notes: [['new', 'print'], ['undo', 'redo'], ['delete']],
};
const PANELS = ['leftPanel', 'bottomPanel', 'rightPanel'];
const TOOLBAR_RIGHT = ['themeSplit', 'language', 'settings', 'about'];
const toolButton = (id, extra = '') => `<button class="tool-button ${extra}" data-command="${id}" title="${e(tipOf(id))}" aria-label="${e(label(id))}">${id === 'language' ? switchFlag(getLanguage()) : icon(id === 'new' ? commands[NEW[s().module]].icon : commands[id].icon)}</button>`;

function renderShell() {
  closeThemePicker();
  const panels = panelHtml();
  root.innerHTML = `<nav id="menubar" role="menubar"></nav><div id="toolbar" role="toolbar" aria-label="${L('도구 모음', 'Toolbar')}"></div>
    <main id="workspace"><div id="main-view" hidden><div class="main-row"><nav id="rail" aria-label="${L('화면', 'Screens')}"></nav><div class="main-work"><div class="main-mid">${MODULES.map((m) => `<section class="module" data-module="${m}" hidden></section>`).join('')}${panels.bottom}</div>${panels.side}</div></div><footer id="statusbar" role="contentinfo"></footer></div><div id="start-page" hidden></div></main>
    <div class="resize-grip ${desktop ? '' : 'static'}" ${desktop ? 'data-resize-grip' : 'aria-hidden="true"'} title="${e(t('tip.resize'))}">${GRIP_DOTS}</div>`;
  mountPanels(root.querySelector('#main-view'), { views, showModule });
}
function rebuild() {
  for (const m of MODULES) delete views[m];
  state.minWidth = 0;
  const start = state.showStart;
  renderShell();
  renderToolbar();
  if (start) { root.querySelector('#start-page').hidden = false; renderChrome(); renderStartPage(); } else { root.querySelector('#main-view').hidden = false; ensureView(s().module); renderChrome(); view().show(); }
}
function ensureView(name) {
  if (!views[name]) {
    const host = root.querySelector(`.module[data-module="${name}"]`);
    views[name] = { mail: createMailView, calendar: createCalendarView, people: createPeopleView, tasks: createTasksView, notes: createNotesView }[name](host);
    views[name].start?.();
  }
  for (const m of MODULES) root.querySelector(`.module[data-module="${m}"]`).hidden = m !== name;
  return views[name];
}
async function showModule(name) {
  const same = s().module === name && !state.showStart;
  if (s().module !== name) { state.settings = { ...s(), module: name }; storeSettings(store, s()); }
  if (state.showStart) { await showMain(); return; }
  if (same) return;
  ensureView(name);
  renderToolbar();
  renderChrome();
  view().show();
}

function renderChrome() {
  root.classList.toggle('on-start', state.showStart);
  root.classList.toggle('no-status', !s().showStatusBar);
  layoutPanels();
  renderMenubar(); renderRail(); renderToolbarState(); renderStatus();
  if (!state.showStart) refreshPanels();
  native.setWindowTitle(state.showStart ? `MySecurityChecker v${VERSION}` : `${unread() ? `(${unread()}) ` : ''}${label(s().module)} — MySecurityChecker`);
}
const unread = () => ctx.state.folders.filter((f) => f.role === 'inbox').reduce((n, f) => n + f.unread, 0);
function renderMenubar() {
  const bar = root.querySelector('#menubar');
  const button = (id, glyph, name) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${e(name)}" aria-label="${e(name)}">${icon(glyph)}</button>`;
  const open = menuKey();
  bar.innerHTML = `<div class="app-brand" data-window-drag title="MySecurityChecker v${e(VERSION)}"><img class="app-brand-icon" src="${appIconUrl}" alt="" data-window-drag/><span class="app-brand-name" data-window-drag>MySecurityChecker</span><span class="app-brand-version" data-window-drag>v${e(VERSION)}</span></div>
    <button class="menubar-item menubar-home ${state.showStart ? 'current' : ''}" data-command="home" title="${e(tipOf('home'))}" aria-pressed="${state.showStart}">${icon('home')}<span>${L('홈', 'Home')}</span></button>
    ${Object.entries(MENUS()).map(([id, [glyph, name]]) => `<button class="menubar-item ${open === id ? 'open' : ''}" data-menu="${id}" role="menuitem" aria-haspopup="true" title="${e(name)}">${icon(glyph)}<span>${e(name)}</span></button>`).join('')}
    <div class="menubar-drag" data-window-drag></div>${state.showStart ? '' : `<div class="panel-toggles" role="group" aria-label="${L('창 접기와 펴기', 'Panels')}">${PANELS.map((id) => toolButton(id)).join('')}</div>`}${desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', t('window.minimize'))}${state.maximized ? button('maximize', 'winRestore', L('이전 크기로', 'Restore')) : button('maximize', 'winMaximize', t('window.maximize'))}${button('close', 'winClose', t('window.close'))}</div>` : ''}`;
}
function openMenubarMenu(name) {
  const button = root.querySelector(`[data-menu="${name}"]`);
  if (!button) return;
  const all = MENUS();
  const names = Object.keys(all);
  showMenu(menuItems(all[name][2]), button, { key: name, onClose: () => root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open')), onSide: (d) => openMenubarMenu(names[(names.indexOf(name) + d + names.length) % names.length]), onSwitch: (key) => openMenubarMenu(key) });
  root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open'));
  button.classList.add('open');
}
const toolbarHtml = (module) => `<div class="toolbar-inner"><div class="toolbar-left">${TOOLBAR[module].map((group) => `<div class="tool-group">${group.map((id) => toolButton(id)).join('')}</div>`).join('<span class="tool-sep" aria-hidden="true"></span>')}</div>
  <div class="toolbar-search">${icon('search')}<input type="search" id="search-input" placeholder="${{ mail: L('메일 찾기', 'Search mail'), calendar: L('일정 찾기', 'Search events'), people: L('사람 찾기', 'Search people'), tasks: L('할 일 찾기', 'Search tasks'), notes: L('메모 찾기', 'Search notes') }[module]}" aria-label="${L('찾기', 'Search')} (${keyLabel('Ctrl+E')})" spellcheck="false" autocomplete="off"/>${module === 'mail' ? toolButton('advancedSearch', 'search-more') : ''}</div>
  <div class="toolbar-right tool-group">${TOOLBAR_RIGHT.map((id) => (id === 'themeSplit' ? `<span class="split-button">${toolButton('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${e(tipOf('themeMenu'))}" aria-label="${e(label('themeMenu'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>` : toolButton(id))).join('')}</div></div>`;
function renderToolbar() { root.querySelector('#toolbar').innerHTML = toolbarHtml(s().module); updateMinimumWidth(); }
function renderToolbarState() {
  for (const el of root.querySelectorAll('#toolbar [data-command], .panel-toggles [data-command]')) {
    const id = el.dataset.command;
    el.disabled = !enabled(id);
    const on = commands[id].checked?.();
    if (on !== undefined) { el.classList.toggle('active', Boolean(on)); el.setAttribute('aria-pressed', String(Boolean(on))); }
  }
}
/** The window can never be so narrow that toolbar buttons or menus are hidden: the widest screen's toolbar counts. */
function updateMinimumWidth() {
  if (state.minWidth) return;
  requestAnimationFrame(() => {
    if (state.minWidth || !root.querySelector('#toolbar')) return;
    const probe = document.createElement('div');
    probe.className = 'toolbar-probe';
    probe.setAttribute('aria-hidden', 'true');
    probe.innerHTML = MODULES.map((m) => `<div>${toolbarHtml(m).replace('id="search-input"', '')}</div>`).join('');
    root.append(probe);
    const bars = Math.max(...[...probe.children].map((d) => d.querySelector('.toolbar-left').scrollWidth + d.querySelector('.toolbar-right').scrollWidth + 210));
    probe.remove();
    const menus = [...root.querySelectorAll('.app-brand, #menubar > .menubar-item, .window-controls')].reduce((sum, el) => sum + el.offsetWidth + 2, 140);
    state.minWidth = Math.ceil(Math.max(bars + 24, menus, 780));
    document.documentElement.style.setProperty('--min-width', `${state.minWidth}px`);
    native.setMinimumSize(state.minWidth, 600);
  });
}
function renderRail() {
  const rail = root.querySelector('#rail');
  const badge = { mail: unread() };
  const fold = s().leftOpen ? L('왼쪽 창 접기', 'Hide the left pane') : L('왼쪽 창 펴기', 'Show the left pane');
  rail.innerHTML = `<button type="button" class="rail-button panel-fold" data-command="leftPanel" title="${e(fold)} (${keyLabel('Ctrl+B')})" aria-label="${e(fold)}" aria-expanded="${s().leftOpen}" ${enabled('leftPanel') ? '' : 'disabled'}>${icon('panelLeft')}</button><span class="rail-line"></span>` + MODULES.map((id) => `<button type="button" class="rail-button ${s().module === id ? 'active' : ''}" data-command="${id}" title="${e(tipOf(id))}" aria-label="${e(label(id))}" aria-pressed="${s().module === id}">${icon(commands[id].icon)}${badge[id] ? `<b>${badge[id] > 999 ? '999+' : badge[id]}</b>` : ''}</button>`).join('') + `<span class="grow"></span><button type="button" class="rail-button" data-command="accounts" title="${e(tipOf('accounts'))}" aria-label="${e(label('accounts'))}">${icon('account')}</button>`;
}
function renderStatus() {
  const bar = root.querySelector('#statusbar');
  const accounts = mailAccounts();
  const broken = accounts.find((a) => a.status?.error);
  const busy = accounts.some((a) => ['busy', 'syncing', 'connecting'].includes(a.status?.state));
  const last = Math.max(0, ...accounts.map((a) => a.status?.last ?? 0));
  bar.innerHTML = `<span class="status-item">${icon(commands[s().module].icon)}<span>${e(view()?.status() ?? '')}</span></span>
    ${s().module === 'mail' ? `<span class="status-item">${icon('mailUnread')}<span>${L('읽지 않음', 'Unread')} ${count(unread())}</span></span>` : ''}${ctx.state.away?.enabled ? `<button class="status-item modified" data-command="away">${icon('away')}<span>${L('자동 회신 켜짐', 'Automatic replies on')}</span></button>` : ''}
    <span class="grow"></span>${broken ? `<button class="status-item danger-text" data-command="accounts" title="${e(errorText(broken.status.error))}">${icon('warning')}<span>${e(accountName(broken))}: ${L('연결 문제', 'connection problem')}</span></button>` : ''}
    <button class="status-item ${ctx.state.offline ? 'modified' : ''}" data-command="${ctx.state.offline ? 'offline' : 'sync'}" title="${e(ctx.state.offline ? L('눌러서 온라인으로', 'Click to go online') : tipOf('sync'))}">${icon(ctx.state.offline ? 'offline' : busy ? 'sync' : 'online', busy ? 'icon spin' : 'icon')}<span>${ctx.state.offline ? L('오프라인', 'Offline') : busy ? L('확인하는 중…', 'Checking…') : !accounts.length ? L('계정 없음', 'No account') : last ? L(`${timeText(last)}에 확인함`, `Checked ${timeText(last)}`) : L('온라인', 'Online')}</span></button><span class="status-grip-space"></span>`;
}

// ───────────────────────── the start page and the 3D change

let startBackground = null; let startCards = null; let rotateTimer = 0;
const appApi = { get state() { return ctx.state; }, settings: () => state.settings, version: () => VERSION, get today() { return state.today; } };
function renderStartPage() {
  const host = root.querySelector('#start-page');
  const top = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  host.innerHTML = startPageHtml(appApi);
  startCards = startBoard(host.querySelector('.start-board'), { saved: s().startLayout, reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches), onSave: (layout) => { state.settings.startLayout = layout; storeSettings(store, state.settings); } });
  host.querySelector('.start-scroll').scrollTop = top;
  startBackground?.destroy();
  startBackground = null;
  if (s().startShowBackground !== false) {
    startBackground = new AnimatedBackground(host.querySelector('.start-bg'), { colors: () => { const th = resolveTheme(s().theme, prefersDark(), s().customTheme); return { bg: th.colors.bg, accent: th.colors.accent, text: th.colors.text, dark: th.dark, danger: '#e5484d' }; }, speed: () => s().animationSpeed / 100, kind: s().animation, vivid: true });
    if (s().backgroundKind === 'animated') startBackground.start(); else startBackground.draw();
  }
  clearTimeout(rotateTimer);
  if (s().animationInterval && s().backgroundKind === 'animated') rotateTimer = setTimeout(() => { if (startBackground) updateSettings({ animation: s().animationRandom ? ANIMATIONS[Math.floor(Math.random() * ANIMATIONS.length)] : ANIMATIONS[(ANIMATIONS.indexOf(s().animation) + 1) % ANIMATIONS.length] }, { quiet: true }); }, s().animationInterval * 1000);
}
function stopStartPage() { startBackground?.destroy(); startBackground = null; startCards?.destroy(); startCards = null; clearTimeout(rotateTimer); root.querySelector('#start-page').innerHTML = ''; }
const loadToday = async () => {
  const from = startOfDay(); const day = dayText(from);
  try {
    const [events, tasks, mail] = await Promise.all([api('events', { from: from.getTime(), to: addDays(from, 1).getTime() }), api('items', { kind: 'task' }), api('messages', { view: 'unread', limit: 5 })]);
    state.today = { day, events: events.filter((o) => !o.cancelled).sort((a, b) => a.startMs - b.startMs).slice(0, 5), tasks: tasks.filter((x) => !x.done && x.due && x.due <= day).slice(0, 4), mail: mail.messages, unread: unread() };
  } catch (error) { console.warn(error); state.today = { day, events: [], tasks: [], mail: [], unread: 0 }; }
  if (state.showStart && !state.transitioning && !root.querySelector('#start-page .dragging')) renderStartPage();
};
const transitionOptions = (back = false) => ({ kind: s().transition, duration: s().transitionMs, ease: s().transitionEase, depth: s().transitionDepth, back });
async function showMain() {
  if (!state.showStart || state.transitioning) return;
  const start = root.querySelector('#start-page'); const main = root.querySelector('#main-view');
  state.showStart = false; state.transitioning = true;
  main.hidden = false;
  ensureView(s().module);
  renderToolbar(); renderChrome();
  view().show();
  try { await play(root.querySelector('#workspace'), start, main, transitionOptions()); } finally { state.transitioning = false; }
  start.hidden = true;
  stopStartPage();
}
async function showStartPage() {
  if (state.showStart || state.transitioning) return;
  const start = root.querySelector('#start-page'); const main = root.querySelector('#main-view');
  state.showStart = true; state.transitioning = true;
  start.hidden = false;
  renderChrome(); renderStartPage();
  try { if (s().transitionBack) await play(root.querySelector('#workspace'), main, start, transitionOptions(true)); } finally { state.transitioning = false; }
  main.hidden = true;
  loadToday();
}
const onStartAction = attempt(async (el) => {
  const { value } = el.dataset;
  const map = { 'new-mail': 'newMail', 'new-event': 'newEvent', accounts: 'accounts', guide: 'userGuide', tutorial: 'tutorial', shortcuts: 'shortcuts', language: 'language', settings: 'settings', about: 'about', exit: 'exit', 'add-account': 'addAccount', import: 'import' };
  const id = el.dataset.start;
  if (map[id]) { await run(map[id]); return; }
  if (MODULES.includes(id)) { await showModule(id); return; }
  if (id === 'server-settings') { await openServers(Number(value) || 0); return; }
  if (id === 'server-remedy') { const a = ctx.state.accounts.find((x) => String(x.id) === value); await showRemedy(a, [{ part: 'incoming', error: a.status.error }], { settings: true }); return; }
  if (id === 'server-sync') { await api('syncNow', { accountId: Number(value) }); return; }
  if (id === 'server-test') { await testServers(ctx.state.accounts.find((x) => String(x.id) === value), el); return; }
  if (id === 'open-day') { await showModule('calendar'); await views.calendar.go(Number(value)); } else if (id === 'open-message') { const m = state.today.mail.find((x) => String(x.id) === value); await showModule('mail'); await views.mail.open(m); } else if (id === 'open-account') {
    const a = ctx.state.accounts.find((x) => String(x.id) === value);
    if (a.status?.error) { await openDialogKind('accounts', { id: a.id }); return; }
    await showModule('mail'); const inbox = roleFolder(a.id, 'inbox'); if (inbox) await views.mail.go({ folderId: inbox.id });
  } else if (id === 'demo') { await api('demo', { language: getLanguage() }); await reload(); notify('success', L('예제 메일과 일정을 넣었습니다', 'Sample mail and events added')); await showModule('mail'); } else if (id === 'arrange') startCards?.arrange();
  else if (id === 'start-settings') await openDialogKind('settings', { tab: 'start' });
  else if (id === 'animation') updateSettings({ animation: value, backgroundKind: 'animated' }, { quiet: true });
  else if (id === 'shuffle') { const others = ANIMATIONS.filter((k) => k !== s().animation); updateSettings({ animation: others[Math.floor(Math.random() * others.length)], backgroundKind: 'animated' }, { quiet: true }); } else if (id === 'still') updateSettings({ backgroundKind: s().backgroundKind === 'animated' ? 'still' : 'animated' });
  else if (id === 'transition') { updateSettings({ transition: value }, { quiet: true }); preview(); } else if (id === 'transition-preview') preview();
});
/** Tries both servers of an account as they are saved, and says what came of it. */
async function testServers(a, el) {
  el.disabled = true;
  try {
    const account = structuredClone(a);
    delete account.status;
    const r = await api('testAccount', { account, secrets: {} });
    const bad = failures(r);
    if (bad.length) { logNote('error', `${accountName(a)}: ${errorText(bad[0].error).split('\n')[0]}`); await showRemedy(a, bad, { settings: true }); } else notify('success', L(`${accountName(a)}: 두 서버에 모두 연결됩니다`, `${accountName(a)}: both servers answer`));
  } finally { el.disabled = false; }
}
/** The servers card follows the accounts' state without drawing the whole page again. */
function drawServers() { const body = root.querySelector('#start-page [data-card="accounts"] .card-body'); if (body && !state.transitioning) body.innerHTML = serversBody(appApi); }
const preview = () => playPreview(root.querySelector('#start-page .transition-preview'), transitionOptions());

// ───────────────────────── the engine's news

async function reload() { await loadState(); renderChrome(); if (views.mail) views.mail.news(new Set(['folders', 'accounts'])); if (state.showStart && !state.transitioning) loadToday(); }
let waiting = new Set(); let newsTimer = 0;
const takeChanges = attempt(async () => {
  const what = waiting;
  waiting = new Set();
  if (['mail', 'folders', 'accounts', 'lists'].some((x) => what.has(x))) await loadState();
  renderChrome();
  if (state.showStart) { if (!state.transitioning) loadToday(); }
  for (const [name, v] of Object.entries(views)) if (name === 'mail' || (!state.showStart && name === s().module)) await v.news(what);
});
async function showReminders() {
  if (state.reminders) return;
  state.reminders = true;
  try { await openDialogKind('reminders'); } finally { state.reminders = false; }
}
/** An account's trouble, and its end, in the activity log. */
function statusNote(a, was) {
  const now = a.status.error;
  if (now && now !== was) logNote('error', `${accountName(a)}: ${errorText(now).split('\n')[0]}`);
  else if (was && !now && a.status.state === 'ok') logNote('success', `${accountName(a)}: ${L('다시 연결됨', 'connected again')}`);
}
function onEngineNews(news) {
  for (const n of news) {
    if (n.type === 'changed') waiting.add(n.what);
    else if (n.type === 'status') { const a = ctx.state.accounts.find((x) => x.id === n.accountId); if (a) { const was = a.status?.error; a.status = { ...a.status, state: n.state, error: n.error, last: n.last }; statusNote(a, was); if (!state.showStart) { renderStatus(); statusChanged(); views.mail?.news(new Set(['accounts'])); } else drawServers(); } } else if (n.type === 'warning') notify('warning', errorText(n.text));
    else if (n.type === 'sent') notify('success', L('메일을 보냈습니다', 'Message sent'));
    else if (n.type === 'sendFailed') notify('error', `${L('메일을 보내지 못했습니다', 'The message was not sent')}: ${errorText(n.error).split('\n')[0]}`, { label: L('보낼 편지함', 'Outbox'), icon: 'outbox', run: attempt(async () => { await showModule('mail'); const box = ctx.state.folders.find((f) => f.role === 'outbox' && f.total); if (box) await views.mail.go({ folderId: box.id }); }) }, 15);
    else if (n.type === 'reminder') showReminders().catch(fail);
    else if (n.type === 'snoozed') notify('info', L(`메일 ${n.count}개가 받은 편지함으로 돌아왔습니다`, `${n.count} snoozed message(s) are back`));
    else if (n.type === 'newMail' && n.messages?.length) announce(n);
  }
  if (waiting.size) { clearTimeout(newsTimer); newsTimer = setTimeout(takeChanges, 90); }
}
/** New mail: a line in the window; the browser's own notice in the web version (the desktop shows one itself). */
function announce(n) {
  const c = ctx.state.settings ?? {};
  const list = c.notifyFocusedOnly ? n.messages.filter((m) => !m.other) : n.messages;
  for (const m of n.messages) logNote('mail', `${L('새 메일', 'New mail')} · ${m.from}: ${m.subject || L('(제목 없음)', '(no subject)')}`);
  if (c.notify === false || !list.length) return;
  const text = list.length === 1 ? `${list[0].from}: ${c.notifyPreview === false ? '' : list[0].subject}` : L(`새 메일 ${list.length}개`, `${list.length} new messages`);
  notify('info', text, { label: L('열기', 'Open'), icon: 'mailOpen', run: attempt(async () => { const m = (await api('message', { id: list[0].id })).message; await showModule('mail'); await views.mail.open(m); }) }, 6, { logged: false });
  if (!desktop && globalThis.Notification?.permission === 'granted' && document.hidden) new Notification(L('새 메일', 'New mail'), { body: text, icon: appIconUrl });
}

// ───────────────────────── the mouse, the keys, closing

let searchTimer = 0;
const setSearch = (text) => view()?.setSearch?.(text);
function setSearchText(text) { const box = root.querySelector('#search-input'); if (box) box.value = text; setSearch(text); }
ctx.clearSearch = () => { const box = root.querySelector('#search-input'); if (box) box.value = ''; };

function keyOf(event) {
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.shiftKey) parts.push('Shift');
  if (event.altKey) parts.push('Alt');
  let key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if ((event.ctrlKey || event.altKey) && /^(Digit|Key)/.test(event.code ?? '')) key = event.code.replace(/^(Digit|Key)/, '');
  key = { Equal: '=', NumpadAdd: '=', Minus: '-', NumpadSubtract: '-', Comma: ',' }[event.code] ?? key;
  if (event.shiftKey && ['Ctrl', 'Alt'].includes(key)) key = '';
  parts.push(key);
  return parts.join('+');
}
function onKey(event) {
  if (event.isComposing || event.defaultPrevented || dialogOpen() || menuOpen() || openLayers().length) return;
  const typing = event.target.closest?.('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]');
  const key = keyOf(event);
  if (event.target.id === 'search-input') {
    if (event.key === 'Escape') { event.preventDefault(); setSearchText(''); event.target.blur(); view()?.el.querySelector('[tabindex="0"]')?.focus(); return; }
    if (event.key === 'Enter' || event.key === 'ArrowDown') { event.preventDefault(); setSearch(event.target.value); view()?.el.querySelector('.list-scroll, .people-list, .task-list, .cal-body')?.focus(); return; }
  }
  if (typing && !/^(F\d+|Ctrl\+Shift\+|Ctrl\+Alt\+|Shift\+F|Alt\+)/.test(key) && !['Ctrl+E', 'Ctrl+N', 'Ctrl+P', 'Ctrl+1', 'Ctrl+2', 'Ctrl+3', 'Ctrl+4', 'Ctrl+5', 'Ctrl+,', 'Ctrl+O'].includes(key)) return;
  const alias = { 'Ctrl+Shift+Z': 'Ctrl+Y', F3: 'Ctrl+E', F5: desktop ? 'F9' : '' }[key] ?? key;
  const hit = Object.entries(commands).find(([, c]) => c.key === alias);
  if (!hit || hit[0] === 'exit') return;
  event.preventDefault();
  run(hit[0]);
}
async function requestExit(all = false) {
  if (!all && desktop && s().closeToTray) { await native.hideMain(); return; }
  const windows = desktop ? await native.invokeCommand('writing_windows').catch(() => 0) : openLayers().length;
  if (windows && await confirmDialog({ title: L('끝내기', 'Exit'), message: L(`쓰고 있는 메일 창이 ${windows}개 있습니다. 끝낼까요?`, `${windows} letter(s) are still being written. Exit anyway?`), detail: L('저장하지 않은 내용은 마지막 임시 저장까지만 남습니다.', 'What was not saved stays only up to the last draft.'), yes: L('끝내기', 'Exit'), danger: true, icon: 'exit' }) !== 'yes') return;
  await native.quitApp();
}

function wireEvents() {
  root.addEventListener('click', (event) => {
    const win = event.target.closest('[data-window]')?.dataset.window;
    if (win === 'close') { requestExit(); return; }
    if (win) { native.windowCommand(win); return; }
    const command = event.target.closest('[data-command]')?.dataset.command;
    if (command) { run(command); return; }
    const start = event.target.closest('button[data-start]');
    if (start) onStartAction(start);
    const speed = event.target.closest('[data-start-transition-speed]');
    if (speed) { updateSettings({ transitionMs: Number(speed.dataset.startTransitionSpeed) }, { quiet: true }); preview(); }
  });
  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const menu = event.target.closest('[data-menu]')?.dataset.menu;
    if (menu) { event.preventDefault(); openMenubarMenu(menu); return; }
    if (!desktop) return;
    if (event.target.closest('[data-window-drag]') && !event.target.closest('button')) native.windowDrag();
    else if (event.target.closest('[data-resize-grip]')) { event.preventDefault(); native.windowDrag('SouthEast'); }
  });
  root.addEventListener('pointerover', (event) => { const name = event.target.closest?.('[data-menu]')?.dataset.menu; if (name && menuOpen() && menuKey() && menuKey() !== name && MENUS()[menuKey()]) openMenubarMenu(name); });
  root.addEventListener('dblclick', (event) => { if (desktop && event.target.closest('[data-window-drag]')) native.windowCommand('maximize'); });
  root.addEventListener('input', (event) => {
    const el = event.target;
    if (el.id === 'search-input') { clearTimeout(searchTimer); searchTimer = setTimeout(() => setSearch(el.value), 280); return; }
    const d = el.dataset ?? {};
    const show = (text) => { (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = text; };
    if ('startSpeed' in d) { show(`${el.value}%`); updateSettings({ animationSpeed: Number(el.value) }, { quiet: true }); }
    if ('startOpacity' in d) { show(`${el.value}%`); root.querySelector('.start-inner').style.setProperty('--start-card-alpha', `${el.value}%`); updateSettings({ startCardOpacity: Number(el.value) }, { quiet: true }); }
    if ('startTransitionMs' in d) { show(`${el.value} ms`); updateSettings({ transitionMs: Number(el.value) }, { quiet: true }); }
  });
  root.addEventListener('change', (event) => {
    const d = event.target.dataset ?? {}; const el = event.target;
    if ('startToggle' in d) updateSettings({ showStartPage: el.checked }, { quiet: true });
    if ('startRandom' in d) updateSettings({ animationRandom: el.checked }, { quiet: true });
    if ('startInterval' in d) updateSettings({ animationInterval: Number(el.value) }, { quiet: true });
    if ('startEase' in d) { updateSettings({ transitionEase: el.value }, { quiet: true }); preview(); }
    if ('startDepth' in d) { updateSettings({ transitionDepth: el.value }, { quiet: true }); preview(); }
    if ('startTransitionBack' in d) updateSettings({ transitionBack: el.checked }, { quiet: true });
    if ('startTransitionMs' in d) preview();
  });
  document.addEventListener('keydown', onKey);
  document.addEventListener('contextmenu', (event) => { if (!event.target.closest('input, textarea, [contenteditable="true"], .read-frame')) event.preventDefault(); });
  installContextMenus({ items: menuItems, module: () => s().module, showStart: () => state.showStart, settings: s, views, today: () => state.today, start: onStartAction });
  // Files dropped where nothing takes them: mail, calendar and contact files are imported.
  document.addEventListener('dragover', (event) => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); });
  document.addEventListener('drop', attempt(async (event) => { if (event.defaultPrevented || !event.dataTransfer.files.length) return; event.preventDefault(); const files = [...event.dataTransfer.files].filter((f) => /\.(eml|mbox|ics|vcf|csv)$/i.test(f.name)); if (files.length) await importFiles({ files: await Promise.all(files.map(native.readFile)), folderId: views.mail?.place()?.folderId ?? 0 }); }));
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => { if (s().theme === 'system') { applyTheme(resolveTheme('system', prefersDark())); renderChrome(); } });
  globalThis.addEventListener('resize', () => { if (!desktop) return; clearTimeout(wireEvents.timer); wireEvents.timer = setTimeout(async () => { const m = await native.isMaximized(); if (m !== state.maximized) { state.maximized = m; renderMenubar(); renderToolbarState(); } }, 120); });
}

/** What the program was started with: mailto: links, and mail, calendar or contact files. */
const openArgs = attempt(async (args) => {
  for (const x of args ?? []) {
    if (/^mailto:/i.test(x)) await compose({ kind: 'new', mailto: x });
    else if (/\.(eml|mbox|ics|vcf|csv)$/i.test(x)) await importFiles({ files: [await native.readPath(x)] });
  }
});

async function boot() {
  Object.assign(ctx, { openFolder: attempt(async (id) => { await showModule('mail'); await views.mail.go({ folderId: id }); }), settings: () => state.settings, updateSettings, notify, fail, compose: attempt(compose), openMessage: attempt(openMessage), done, run, newEvent: attempt(newEvent), sending, reload, selectionChanged: () => { renderToolbarState(); renderStatus(); panelSelection(); } });
  setLanguage(s().language);
  native.setBackendLanguage(s().language);
  await loadState().catch((error) => { console.warn(error); state.bootError = error; });
  if (ctx.state.settings?.language !== s().language) api('setSettings', { settings: { language: s().language } }).catch(() => {});
  renderShell();
  wireEvents();
  onNews(onEngineNews);
  if (desktop) {
    state.maximized = await native.isMaximized();
    native.onCloseRequested(() => requestExit().then(() => false));
    const allowed = { updateSettings, notify, compose: ctx.compose, openMessage: ctx.openMessage, run, sending };
    native.listenHere('app-call', ({ method, args } = {}) => allowed[method]?.(...(args ?? [])));
    native.onOpenArgs(openArgs);
  } else {
    const guard = () => false;
    guard.hasUnsaved = () => openLayers().some((l) => l.compose?.dirty());
    native.onCloseRequested(guard);
    if (globalThis.Notification?.permission === 'default') document.addEventListener('click', () => { if (mailAccounts().length) Notification.requestPermission().catch(() => {}); }, { once: true });
  }
  const args = await native.startupFiles().catch(() => []);
  renderToolbar();
  if (s().showStartPage && !args.length) { root.querySelector('#start-page').hidden = false; renderChrome(); renderStartPage(); loadToday(); } else { state.showStart = false; root.querySelector('#main-view').hidden = false; ensureView(s().module); renderChrome(); view().show(); }
  requestAnimationFrame(() => native.showWindow());
  if (native.menuWindows) setTimeout(() => native.windowOrigin().then((o) => native.prepareMenuWindow(o.label)).catch(() => {}), 1200);
  await openArgs(args);
  if (state.bootError) fail(state.bootError);
  api('reminders').then((l) => { if (l.length) showReminders(); }).catch(() => {});
  globalThis.__mysecuritycheckerBooted = true;
}

// Tests drive the app through this.
globalThis.__mysecuritychecker = { state, ctx, commands, run, views, showModule, showMain, showStartPage, updateSettings, compose, openMessage, openDialogKind, transitionRunning, api, notify, menus: MENUS, setSearchText, listDate, viewName, native, dialogOpen, missingIcons };

boot().catch((error) => {
  console.error(error);
  native.showWindow();
  root.innerHTML = `<pre class="boot-error">${e(String(error?.stack ?? error))}</pre>`;
});
