// The menus of the right mouse button for every place that has none of its own: the start page and its
// cards, the two rails, the empty parts of the panes, the right and bottom panels, the bars. Rows of
// mail, folders, people, tasks, events and calendars bring their own menus (mail/view.js, pim/*,
// calendar/view.js); those places are left alone here.
import { api } from './core.js';
import { ctx, attempt, accountOf, roleFolder } from './context.js';
import { L } from './i18n.js';
import { showMenu } from './ui/menu.js';
import { openDialogKind } from './dialogs/open.js';
import * as act from './mail/actions.js';
import { addDays, dayText, fromDay } from './format.js';
import { panelMenu } from './sidepanels.js';
import { showRemedy } from './dialogs/remedy.js';

/** Places whose own menu opens (or where the browser's text menu is wanted). */
const OWN = ['input', 'textarea', '[contenteditable="true"]', '.dialog', '.menu-layer', '.compose-layer', '.snackbar', '.event-card', '.mail-row[data-row]', '.folder-row[data-folder]', '.folder-row[data-search-folder]',
  '.person-row', '.task-row[data-id]', '[data-calendar]', '.cal-body', '.reader-pane:has(.read)', '[data-own-menu]'].join();

/** The settings window at the servers of one account. */
export const openServers = (account = 0) => openDialogKind('settings', { tab: 'servers', account });
export function accountItems(a) {
  const inbox = roleFolder(a.id, 'inbox');
  return [
    ...(a.status?.error ? [{ label: L('문제 해결 방법…', 'How to solve the problem…'), icon: 'question', run: () => showRemedy(a, [{ part: 'incoming', error: a.status.error }], { settings: true }) }, 'sep'] : []),
    { label: L('받은 편지함 열기', 'Open the inbox'), icon: 'inbox', disabled: !inbox, run: () => ctx.openFolder(inbox.id) },
    { label: L('지금 보내고 받기', 'Send and receive now'), icon: 'sync', run: attempt(() => api('syncNow', { accountId: a.id })) },
    { label: L('이 계정으로 메일 쓰기', 'Write from this account'), icon: 'mailNew', run: () => ctx.compose({ kind: 'new', accountId: a.id }) },
    'sep',
    { label: L('메일 서버 설정…', 'Mail server settings…'), icon: 'server', run: () => openServers(a.id) },
    { label: L('계정 설정…', 'Account settings…'), icon: 'account', run: () => openDialogKind('accounts', { id: a.id }) },
  ];
}

/**
 * app: { items(ids) → menu items of commands, module(), showStart(), settings(), views, today(), start(id, value) }
 * A command name in a list becomes that command; null a line.
 */
export function installContextMenus(app) {
  const { items } = app;
  const panels = () => items(['leftPanel', 'bottomPanel', 'rightPanel', 'statusBar']);
  const NEW = { mail: 'newMail', calendar: 'newEvent', people: 'newContact', tasks: 'newTask', notes: 'newNote' };

  function startMenu(target, at) {
    const el = target.closest('[data-start]');
    const id = el?.dataset.start;
    const value = el?.dataset.value;
    if (id === 'open-message') { const m = app.today()?.mail.find((x) => String(x.id) === value); if (m) { act.messageMenu([m], at); return null; } }
    if (id === 'open-day') {
      const day = dayText(new Date(Number(value)));
      return [{ label: L('이 날 열기', 'Open this day'), icon: 'today', run: () => app.start(el) }, { label: L('이 날 새 일정…', 'New event on this day…'), icon: 'eventNew', run: () => ctx.newEvent({ allDay: true, start: day, end: dayText(addDays(fromDay(day), 1)) }) }, 'sep', ...items(['calendar', 'reminders'])];
    }
    const server = target.closest('[data-server-row]');
    if (server) return [...accountItems(accountOf(Number(server.dataset.serverRow))), { label: L('연결 시험', 'Test connection'), icon: 'hyperlink', run: () => server.querySelector('[data-start="server-test"]').click() }];
    const card = target.closest('[data-card]')?.dataset.card;
    const hide = { today: ['startShowToday', L('오늘 카드 숨기기', 'Hide the Today card')], background: ['startShowBackground', L('배경 카드 숨기기', 'Hide the background card')], transition: ['startShowTransition', L('화면 전환 카드 숨기기', 'Hide the screen change card')] }[card];
    const s = app.settings();
    const press = (name) => () => app.start({ dataset: { start: name } });
    const choice = id === 'animation' || id === 'transition' ? [{ label: L('이것으로 쓰기', 'Use this one'), icon: 'check', checked: s[id] === value, run: () => app.start(el) }, 'sep'] : [];
    const own = {
      today: items(['calendar', 'tasks', 'newEvent', 'newTask']),
      accounts: items(['addAccount', 'mailServers', 'accounts', null, 'sync']),
      background: [{ label: L('다른 배경으로', 'Another background'), icon: 'dice', run: press('shuffle') }, { label: s.backgroundKind === 'animated' ? L('배경 멈추기', 'Stop the background') : L('배경 움직이기', 'Move the background'), icon: s.backgroundKind === 'animated' ? 'pause' : 'play', run: press('still') }],
      transition: [{ label: L('미리 보기', 'Preview'), icon: 'play', run: press('transition-preview') }],
      actions: items(['newMail', 'newEvent', 'newContact', 'newTask', 'newNote']),
    }[card] ?? [...items(['newMail', 'newEvent', null, 'mail', 'calendar', 'people', 'tasks', 'notes']), 'sep', { label: L('다른 배경으로', 'Another background'), icon: 'dice', run: press('shuffle') }];
    const show = [['startShowToday', L('오늘', 'Today'), 'sun'], ['startShowBackground', L('움직이는 배경', 'Moving background'), 'sparkles'], ['startShowTransition', L('화면 전환', 'Screen change'), 'layers']];
    return [...choice, ...own, 'sep',
      ...(hide ? [{ label: hide[1], icon: 'eye', run: () => ctx.updateSettings({ [hide[0]]: false }) }] : []),
      { label: L('보일 카드', 'Cards to show'), icon: 'launcher', items: show.map(([key, name, glyph]) => ({ label: name, icon: glyph, checked: s[key] !== false, run: () => ctx.updateSettings({ [key]: s[key] === false }) })) },
      { label: L('카드 자동 정렬', 'Arrange the cards'), icon: 'autoArrange', run: press('arrange') },
      { label: L('시작 화면 설정…', 'Start page settings…'), icon: 'gear', run: press('start-settings') }];
  }

  function railMenu(target) {
    const id = target.closest('[data-command]')?.dataset.command;
    if (NEW[id]) return [...items([id, NEW[id]]), 'sep', ...({ mail: items(['sync', 'search']), calendar: items(['calToday', 'addCalendar']), people: items(['newGroup', 'addressBook']), tasks: items(['reminders']), notes: [] }[id]), 'sep', ...panels()];
    if (id === 'accounts') return items(['accounts', 'mailServers', 'addAccount', null, 'sync', 'offline']);
    return panels();
  }

  /** The left pane, away from the rows with a menu of their own. */
  function leftMenu(target) {
    const module = app.module();
    const fold = ['sep', ...items(['leftPanel'])];
    if (module === 'mail') {
      const row = target.closest('.folder-row[data-place]');
      const open = row ? [{ label: L('열기', 'Open'), icon: 'mailOpen', run: () => row.click() }, 'sep'] : [];
      return [...open, ...items(['newFolder', 'searchFolders', null, 'sync', 'accounts', 'mailServers', 'addAccount']), ...fold];
    }
    if (module === 'calendar') {
      const date = target.closest('.mini-grid [data-day]')?.dataset.day;
      const next = date && dayText(addDays(fromDay(date), 1));
      return [...(date ? [{ label: L('이 날로 가기', 'Go to this day'), icon: 'calDay', run: () => app.views.calendar.go(fromDay(date)) }, { label: L('이 날 새 일정…', 'New event on this day…'), icon: 'eventNew', run: () => ctx.newEvent({ allDay: true, start: date, end: next }) }, 'sep'] : items(['newEvent', null])), ...items(['calToday', 'addCalendar', 'refreshCollections']), ...fold];
    }
    if (module === 'people') return [...items(['newContact', 'newGroup', 'addressBook', null, 'import', 'refreshCollections']), ...fold];
    return [...items(['newTask', 'reminders']), { label: L('새 목록…', 'New list…'), icon: 'list', run: () => app.views.tasks.commands.newList() }, ...fold];
  }

  /** The list and the reading pane, away from their rows. */
  function middleMenu(target, at) {
    const module = app.module();
    const s = app.settings();
    if (module === 'mail') {
      const mail = app.views.mail;
      if (target.closest('.reader-pane') && mail.hasSelection()) { act.messageMenu(mail.chosen(), at, { print: () => mail.commands.print() }); return null; }
      return [...items(['newMail', 'sync', null, 'selectAll', 'readAll', 'quickSteps', 'import']), 'sep',
        { label: L('읽기 창', 'Reading pane'), icon: 'readRight', items: items(['readRight', 'readBottom', 'readOff']) },
        { label: L('목록 간격', 'List spacing'), icon: 'density', items: [['wide', L('넓게', 'Roomy')], ['normal', L('보통', 'Normal')], ['compact', L('촘촘하게', 'Compact')]].map(([id, name]) => ({ label: name, checked: s.density === id, run: () => ctx.updateSettings({ density: id }) })) },
        ...items(['conversations', 'focusedTab', null, 'print'])];
    }
    if (module === 'people') return app.views.people.hasSelection() && target.closest('.reader-pane') ? items(['contactMail', 'delete', null, 'newContact', 'print']) : items(['newContact', 'newGroup', null, 'import', 'print']);
    if (module === 'tasks') return [...items(['newTask', 'reminders', null, 'print']), { label: L('완료한 일 보이기', 'Show finished tasks'), icon: 'check', checked: s.tasksDone, run: () => ctx.updateSettings({ tasksDone: !s.tasksDone }) }];
    if (module === 'calendar') return [...items(['newEvent', 'calToday', null]), ...items(['cal-day', 'cal-work', 'cal-week', 'cal-month', 'cal-agenda', null, 'print'])];
    const note = target.closest('.note');
    if (note) { note.querySelector('[data-act="menu"]').click(); return null; }
    return items(['newNote', null, 'print']);
  }

  document.addEventListener('contextmenu', attempt(async (event) => {
    const { target } = event;
    if (!(target instanceof Element) || !target.closest('#app') || target.closest(OWN)) return;
    event.preventDefault();
    const at = { left: event.clientX, top: event.clientY };
    let list = null;
    if (target.closest('#start-page')) list = startMenu(target, at);
    else if (app.showStart()) list = items(['newMail', 'newEvent', null, 'settings', 'about']);
    else if (target.closest('#side-pane, #bottom-pane')) list = await panelMenu(target, at, items);
    else if (target.closest('#rail')) list = railMenu(target);
    else if (target.closest('.folder-pane')) list = leftMenu(target);
    else if (target.closest('.module')) list = middleMenu(target, at);
    else if (target.closest('#menubar, #toolbar, #statusbar')) list = [...panels(), 'sep', ...items(['settings'])];
    if (list?.length) showMenu(list, at);
  }));
}
