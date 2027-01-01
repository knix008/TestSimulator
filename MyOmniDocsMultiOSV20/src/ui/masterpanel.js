// The left panel's Master document tab: the files the document links, in order (mastertools.js).
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const TOOLS = ['masterInsert', 'masterNew', 'masterOpen', 'masterToggleAll', 'masterRefresh', 'masterUp', 'masterDown', 'masterToggle', 'masterLocate', 'masterUnlink'];
const STATE_ICONS = { missing: 'warning', cycle: 'masterRefresh', unreadable: 'fileLock' };

export function masterPanel(app) {
  const tools = TOOLS.map((id) => {
    const c = app.commands[id];
    const label = escapeHtml(t(`cmd.${id}`));
    return `<button class="icon-button" data-master-cmd="${id}" title="${label}" aria-label="${label}" ${c.enabled?.() === false ? 'disabled' : ''}>${icon(c.icon)}</button>`;
  }).join('');
  const links = app.word().master.list();
  const rows = links.map((l) => {
    const bad = l.state ? ` ${l.state}` : '';
    const about = l.state ? t(`master.state.${l.state}`) : l.href;
    const fold = escapeHtml(t(l.collapsed ? 'master.unfold' : 'master.fold'));
    return `<li class="master-row${l.picked ? ' current' : ''}${bad}" style="padding-left:${4 + l.depth * 14}px">
      <button class="icon-button" data-master-fold="${l.index}" title="${fold}" aria-label="${fold}" aria-expanded="${!l.collapsed}">${icon(l.collapsed ? 'chevronRight' : 'chevronDown')}</button>
      <button class="master-name" data-master-pick="${l.index}" title="${escapeHtml(l.state ? `${l.href} — ${about}` : about)}">${icon(l.state ? STATE_ICONS[l.state] : 'masterDoc')}<span>${escapeHtml(l.name)}</span></button>
      <span class="master-page">${l.page ?? ''}</span>
      <button class="icon-button" data-master-open="${l.index}" title="${escapeHtml(t('cmd.masterOpen'))}" aria-label="${escapeHtml(t('cmd.masterOpen'))}">${icon('masterOpen')}</button></li>`;
  }).join('');
  const lost = links.filter((l) => l.state).length;
  return `<div class="master-panel"><div class="master-tools">${tools}</div>
    ${lost ? `<div class="master-lost">${icon('warning')}<span>${escapeHtml(t('master.lost', { n: lost }))}</span></div>` : ''}
    ${rows ? `<ol class="master-list">${rows}</ol>` : `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t('master.none'))}</span></div>`}</div>`;
}

export function masterPanelClick(app, target) {
  const cmd = target.closest('[data-master-cmd]');
  if (cmd) { if (!cmd.disabled) app.run(cmd.dataset.masterCmd); return true; }
  const { master } = app.word();
  const fold = target.closest('[data-master-fold]');
  if (fold) { master.toggle(Number(fold.dataset.masterFold)); app.renderLeftPanel(); return true; }
  const open = target.closest('[data-master-open]');
  if (open) { master.open(Number(open.dataset.masterOpen)).catch((error) => app.notify('error', String(error?.message ?? error))); return true; }
  const pick = target.closest('[data-master-pick]');
  if (pick) { master.pick(Number(pick.dataset.masterPick)); master.show(Number(pick.dataset.masterPick)); return true; }
  return false;
}
