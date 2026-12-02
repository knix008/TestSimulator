// The tooltip of a program everywhere it is listed (cards, list rows, installed tiles, update rows, the start
// screen): a short summary — name, kind, versions, state, folder, the first words of its description — and
// what a click / double-click does.
import { t } from './i18n';

export function appTooltip(a) {
  if (!a) return '';
  const lines = [a.name];
  lines.push(`${t('p_kind')}: ${a.kindLabel || a.kind || '—'}${a.windowsOnly ? ` (${t('os_win')})` : ''}`);
  lines.push(`${t('p_repo_version')}: ${a.version ? `v${a.version}` : '—'}`);
  lines.push(`${t('p_installed')}: ${a.installed ? (a.installed.version ? `v${a.installed.version}` : '✓') : t('p_not_installed')}`);
  if (a.installed && a.compare) lines.push(`${t('cmp_title')}: ${t(`cmp_${a.compare.state}`)}`);
  const state = [];
  if (a.job) state.push(t(a.job.status === 'queued' ? 'badge_queued' : 'badge_running'));
  if (a.update) state.push(t('badge_update'));
  if (a.isNew) state.push(t('badge_new'));
  if (!a.supported) state.push(t('badge_unsupported'));
  else if (!a.buildable && !a.installed) state.push(t('badge_not_buildable'));
  if (a.lastError && !a.job) state.push(`${t('badge_failed')}: ${a.lastError}`);
  if (state.length) lines.push(`${t('p_status')}: ${state.join(' · ')}`);
  lines.push(`${t('col_path')}: ${a.path || '/'}`);
  if (a.description) lines.push(a.description.length > 110 ? `${a.description.slice(0, 107)}…` : a.description);
  lines.push(`— ${t(a.installed ? 'tt_hint_installed' : 'tt_hint')}`);
  return lines.join('\n');
}
