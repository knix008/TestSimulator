// What the right-click menu of the server's window offers, by place (ui/contextmenu.js shows it): the
// server's own commands on the empty parts, the actions of a meeting, a person, a recording or a user
// on their row, the panels' tabs on the panels. The same menus in the desktop window and at /admin.
import { t } from './i18n.js';
import { buttonItems, copyItem } from './ui/contextmenu.js';

const text = (el) => (el?.innerText ?? '').trim();
const SERVER = ['start', 'stop', 'restart', '-', 'copyAddress', 'openJoinPage', 'webConsole'];

/**
 * ctx: { state, items(ids): the commands that can be used now as menu items, win(): the window's buttons,
 * bottomTabs: [id, glyph][], showBottom(id), settingsPage(): a page of settings is shown, joinLink(code),
 * select(kind, id): shows its details }.
 */
export function areaItems(ctx, target) {
  const { items, state } = ctx;
  const at = (selector) => target.closest(selector);
  const panels = () => items(['leftPanel', 'bottomPanel', 'rightPanel', 'statusBar', 'arrange']);
  if (at('.login-screen')) return items(['language']);
  if (at('#menubar')) return [...ctx.win(), '-', ...panels(), '-', ...items(['preferences', 'about'])];
  if (at('#toolbar, #statusbar')) return [...items(SERVER), '-', ...panels(), '-', ...items(['preferences'])];

  // A row of a list: its details and its meeting's link, then what its buttons do.
  const row = at('.list-row, .address-row');
  if (row) {
    const { select, value } = row.dataset;
    const shown = text(row.querySelector('.name-cell, .addr-ip') ?? row.firstElementChild);
    return [
      select ? { label: t('ctx.details'), glyph: 'info', run: () => ctx.select(select, value) } : null,
      select === 'meeting' ? copyItem(t('action.copyLink'), ctx.joinLink(value), 'copyLink') : null,
      select === 'meeting' ? copyItem(t('ctx.copyCode'), value, 'meetingCode') : null, '-',
      ...buttonItems(row), '-',
      shown && !row.matches('.address-row') ? copyItem(t('ctx.copyName'), shown) : null,
    ];
  }

  const bottom = at('#bottom-panel');
  if (bottom) {
    const st = state.settings;
    const line = at('.log-row');
    return [
      line ? copyItem(t('ctx.copyLine'), text(line)) : null, '-',
      ...buttonItems(bottom.querySelector('.bottom-tabbar'), { skip: '.bottom-tab, .panel-fold' }), '-',
      ...ctx.bottomTabs.map(([id, glyph]) => ({ label: t(`bottom.${id}`), glyph, checked: st.showBottomPanel && st.bottomTab === id, run: () => ctx.showBottom(id) })), '-',
      ...items(['bottomPanel']),
    ];
  }

  if (at('#left-panel')) {
    const nav = at('[data-page-go], [data-command^="page:"]');
    const id = nav?.dataset.pageGo ?? nav?.dataset.command?.slice(5) ?? '';
    return [...(id ? items([`page:${id}`]) : []), '-', ...items(['foldAll', 'unfoldAll', 'leftPanel'])];
  }
  // The details: what can be done with what is shown there.
  if (at('#right-panel')) return [...buttonItems(at('#right-panel').querySelector('.side-body'), { skip: '.panel-fold, [data-fold], [data-detail-part]' }), '-', ...items(['foldAll', 'unfoldAll', 'rightPanel'])];
  if (at('#start-page')) return [...items(['home', '-', ...SERVER, '-', 'arrange', 'theme', 'language', 'preferences'])];

  // A setting's row: its buttons; a page of settings: apply, revert, the usual values.
  const setting = at('.row[data-row]');
  const card = at('section, .page-card, .panel-section');
  return [
    ...(setting ? buttonItems(setting, { skip: '[data-step], .segment' }) : card ? buttonItems(card.querySelector('h3')) : []), '-',
    ...items(ctx.settingsPage() ? ['apply', 'revert', 'defaultsPage', '-', 'exportSettings', 'importSettings'] : SERVER), '-',
    ...items(['refresh', '-', 'page:dashboard', 'page:meetings', 'page:connections', 'page:recordings']),
  ];
}
