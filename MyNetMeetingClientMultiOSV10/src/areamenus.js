// What the right-click menu of the main window offers, by place (ui/contextmenu.js shows it): the
// meeting's controls over the stage, the actions of a meeting, a message or a file on their row, the
// panels' own tabs on the panels. People have a menu of their own (app.js personMenu).
import { t } from './i18n.js';
import { buttonItems, copyItem } from './ui/contextmenu.js';
import { BOTTOM_ICONS, RIGHT_TAB_ICONS, rightTab, rightTabs } from './panels.js';

const text = (el) => (el?.innerText ?? '').trim();
/** Lists whose rows carry their own buttons. */
const ROWS = '.meeting-row, .recording-row, .server-row, .doc-row, .clip-comment, .person-row.waiting, .team-person, .mini-meeting, .start-row, .poll-card, .qa-item, .room-card, .profile-row';

/**
 * ctx: { app, desktop, items(ids): the commands as menu items, run(id), act(act, value), win: the window's
 * commands or null, pages(): page ids, meetingOf(value): { own, link, code } of a meeting in a list }.
 */
export function areaItems(ctx, target) {
  const { app, items } = ctx;
  const s = app.session;
  const at = (selector) => target.closest(selector);
  const panels = () => items(['leftPanel', 'bottomPanel', 'rightPanel', 'statusBar', 'arrange']);

  // The title row: the window; the tool and status rows: what is shown.
  if (at('#menubar')) return [...(ctx.win?.() ?? []), '-', ...panels(), '-', ...items(['preferences', 'about'])];
  if (at('#statusbar')) return [...items(['invite', 'copyLink', 'meetingInfo']), '-', ...panels(), '-', ...items(['stats', 'preferences'])];
  if (at('#toolbar')) return [...items(['newMeeting', 'join', 'schedule']), '-', ...panels(), '-', ...items(['preferences'])];

  // One message.
  const msg = at('.chat-msg, .team-msg');
  if (msg) {
    const body = text(msg.querySelector('.chat-body'));
    return [body ? copyItem(t('ctx.copyMessage'), body) : null, '-', ...buttonItems(msg, { skip: '.chat-reaction, .chat-react-picker button' })];
  }

  // A row of a list: its meeting's link and code, then what its buttons do.
  const row = at(ROWS);
  if (row) {
    const value = row.querySelector('[data-value*="|"]')?.dataset.value ?? '';
    const m = value ? ctx.meetingOf(value) : null;
    return [...buttonItems(row), '-', ...(m ? [m.own ? { label: t('ctx.showLink'), glyph: 'invite', run: () => ctx.act('meeting-link', value) } : null, copyItem(t('invite.copyLink'), m.link, 'copyLink'), copyItem(t('ctx.copyCode'), m.code, 'meetingCode')] : [])];
  }

  const log = at('.log-row');
  if (at('#bottom-panel')) {
    const st = app.state.settings;
    return [
      log ? copyItem(t('ctx.copyLine'), text(log)) : null, '-',
      ...buttonItems(at('#bottom-panel').querySelector('.bottom-tabbar'), { skip: '.bottom-tab, .panel-fold' }), '-',
      ...Object.keys(BOTTOM_ICONS).map((id) => ({ label: t(`bottom.${id}`), glyph: BOTTOM_ICONS[id], checked: st.showBottomPanel && st.bottomTab === id, run: () => { app.updateSettings({ bottomTab: id, showBottomPanel: true }); } })), '-',
      ...items(['bottomPanel']),
    ];
  }

  if (at('#right-panel')) {
    const now = rightTab(app);
    const open = app.state.settings.showRightPanel;
    return [
      ...(s.inMeeting ? items(['invite', 'copyLink']) : []), '-',
      ...rightTabs(app).map((id) => ({ label: t(`right.${id}`), glyph: RIGHT_TAB_ICONS[id], checked: open && now === id, run: () => { app.updateSettings({ rightTab: id, showRightPanel: true }); } })), '-',
      ...items(['rightPanel']),
    ];
  }

  if (at('#left-panel')) {
    const section = at('[data-section]')?.dataset.section ?? '';
    const people = s.inMeeting && section !== 'pages';
    return [
      ...(people ? items(['invite', 'copyLink', '-', 'joinRequests', 'admitAll', 'roles', 'muteAll', 'lowerHands']) : items(ctx.pages().map((id) => `page:${id}`))), '-',
      ...items(['foldAll', 'unfoldAll', 'leftPanel']),
    ];
  }

  if (at('#start-page')) return [...items(['newMeeting', 'join', 'schedule', 'shareOnly']), '-', { label: t('start.openMain'), glyph: 'home', run: () => ctx.run('home') }, ...items(['arrange', 'theme', 'language', 'preferences'])];

  // The board: its own tools (undo, picture, export, clear).
  if (at('.wb')) return buttonItems(at('.wb').querySelector('.wb-tools'), { skip: '.wb-tool, .wb-color, .wb-width, [data-wb-fill]' });

  if (at('.meeting-view')) {
    return [
      ...items(['audio', 'video', 'share', 'hand']), '-',
      ...items(['invite', 'copyLink', 'meetingInfo']), '-',
      ...items(['layout:gallery', 'layout:speaker', 'whiteboard', 'captions', 'fullscreen']), '-',
      ...items(['security', 'leave']),
    ];
  }
  if (at('.waiting-screen')) return buttonItems(at('.waiting-screen'));

  // A document: its text has the field's menu; around it, and on the pages, what the page is for.
  const tools = at('.page')?.querySelector('.page-head');
  return [...buttonItems(tools, {}), '-', ...items(['newMeeting', 'join', 'schedule']), '-', ...items(ctx.pages().map((id) => `page:${id}`))];
}
