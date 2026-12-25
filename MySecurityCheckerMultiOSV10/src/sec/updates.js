// What is known about vulnerabilities is kept up to date: how that goes, which targets the news is
// about, and what was new earlier. A part of the screen "Vulnerability data".
import { api, errorText } from '../core.js';
import { ctx } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { iconButton, intervalText, textButton } from '../ui/formkit.js';
import { KIND_ICONS, count, fullTime, shortDate } from '../format.js';
import { severityMark } from './parts.js';

export const updates = () => ctx.state.updates ?? { open: [], log: [] };
/** The news about one target since its last check. */
export const newsOf = (target) => updates().open.find((o) => o.target === target);

/** How it stands, in one line. */
export function updateLine(u = updates(), settings = ctx.state.settings) {
  if (settings.lookup === 'off') return [L('취약점 조회를 하지 않으므로 업데이트도 확인하지 않습니다', 'Nothing is looked up, so there is nothing to update'), 'offline'];
  if (u.busy) return [L('업데이트를 확인하는 중…', 'Looking for updates…'), 'sync'];
  const last = u.tried ? `${L('마지막 확인', 'Last look')} ${fullTime(u.tried)}` : L('아직 확인하지 않음', 'Not looked yet');
  const next = !settings.updateHours ? L('자동 확인 안 함', 'never by itself') : u.next <= Date.now() ? L('곧 확인합니다', 'the next one soon') : `${L('다음', 'next')} ${fullTime(u.next)}`;
  return [`${last} · ${next}`, u.error ? 'warning' : 'check'];
}
const WHAT = { kev: () => L('실제로 악용되기 시작함', 'Now being exploited'), new: () => L('새로 알려짐', 'Newly known') };
/** What one look brought, in words. */
function lineText(l) {
  const parts = l.sets.map(([name, n]) => `${name} ${count(n)}`);
  if (l.kev) parts.push(L(`실제 악용 목록 +${count(l.kev)}`, `known exploited +${count(l.kev)}`));
  if (l.targets.length) parts.push(L(`관련 대상: ${l.targets.map((x) => x.name).join(', ')}`, `concerns ${l.targets.map((x) => x.name).join(', ')}`));
  return parts.join(' · ') || (l.error ? errorText(l.error).split('\n')[0] : L('새로운 것 없음', 'Nothing new'));
}

export function updatesHtml(wide) {
  const u = updates(); const s = ctx.state.settings;
  const [line, glyph] = updateLine(u, s);
  const after = { ask: L('알려 주고 고르게 하기', 'tell me'), affected: L('관련된 대상 다시 검사', 'check the concerned targets again'), all: L('모든 대상 다시 검사', 'check every target again') }[s.afterUpdate] ?? '';
  const open = u.open.map((o) => {
    const t = ctx.state.targets.find((x) => x.id === o.target);
    return `<details class="news-target" data-news="${o.target}" ${wide.has(o.target) ? 'open' : ''}><summary><span class="news-twist">${icon('caretRight')}</span>${icon(KIND_ICONS[t?.kind] ?? 'target')}<b class="grow ellipsis">${e(o.name)}</b><span class="muted">${L(`새 소식 ${count(o.items.length)}개`, `${count(o.items.length)} new`)}</span>${iconButton(`news-scan:${o.target}`, 'scan', L('다시 검사', 'Check again'))}${iconButton(`news-hide:${o.target}`, 'close', L('이 소식 무시', 'Ignore this news'))}</summary>
      <table class="pane-table news-table"><tbody>${o.items.map((i) => `<tr title="${e(i.title)}"><td>${severityMark(i.severity)}</td><td><b>${e(i.id)}</b></td><td class="muted">${e(WHAT[i.kind]?.() ?? i.kind)}</td><td>${e(`${i.name} ${i.version}`)}</td><td class="muted">${e(i.title)}</td></tr>`).join('')}</tbody></table></details>`;
  }).join('');
  const log = u.log.slice(0, 8).map((l) => `<tr title="${e(l.error ? errorText(l.error) : lineText(l))}"><td class="news-at">${icon(l.error ? 'warning' : l.sets.length || l.kev || l.targets.length ? 'updates' : 'check')}${e(shortDate(l.at))}</td><td class="muted">${l.byHand ? L('직접', 'By hand') : L('자동', 'By itself')}</td><td class="${l.error ? 'danger-text' : ''}">${e(lineText(l))}</td></tr>`).join('');
  return `<h3>${icon('updates')}<span class="grow">${L('보안 자료 업데이트', 'Security updates')}</span>${textButton('update-now', 'refresh', L('지금 확인', 'Look now'))}${textButton('update-settings', 'gear', L('간격 설정…', 'Intervals…'))}</h3>
    <div class="news-box"><p class="news-line ${u.error ? 'bad' : ''}">${icon(glyph, u.busy ? 'icon spin' : 'icon')}<span>${e(line)}</span></p>${u.error && !u.busy ? `<p class="news-line muted">${icon('info')}<span>${e(errorText(u.error).replace('\n', ' '))}</span></p>` : ''}
    <p class="news-line muted">${icon('calendar')}<span>${L(`확인 간격: ${intervalText(s.updateHours)} · 새 소식이 있으면: ${after} · 기본 검사 간격: ${intervalText(s.scanHours)}`, `Looks: ${intervalText(s.updateHours).toLowerCase()} · with news: ${after} · targets are checked: ${intervalText(s.scanHours).toLowerCase()}`)}</span></p>
    ${open ? `<h4>${icon('warning')}<span class="grow">${L('마지막 검사 뒤에 새 소식이 있는 대상', 'Targets with news since their last check')}</span>${textButton('news-scan-all', 'scan', L('모두 다시 검사', 'Check them again'))}</h4>${open}` : ''}
    ${log ? `<h4>${icon('history')}<span class="grow">${L('업데이트 기록', 'Earlier updates')}</span></h4><table class="pane-table news-log"><tbody>${log}</tbody></table>` : ''}</div>`;
}

/** Looks for news now; the news itself comes when it is there. */
export async function updateNow() {
  await api('updateNow', {});
  updates().busy = true;
}
/** Checks the targets with news again. */
export async function checkAgain() {
  const { started } = await api('updateAgain', {});
  if (!started) ctx.notify('info', L('다시 검사할 대상이 없습니다', 'No target needs another check'));
}
/** What a finished look says in the notice. */
export function tellUpdate(n) {
  if (n.error && !n.targets.length) { if (n.byHand) ctx.notify('error', errorText(n.error).split('\n')[0]); return; }
  const names = n.targets.map((x) => x.name).slice(0, 3).join(', ');
  if (n.started) ctx.notify('info', L(`새 보안 자료에 따라 대상 ${n.started}개를 다시 검사합니다`, `${n.started} target(s) are checked again because of new security data`), null, 12);
  else if (n.targets.length) ctx.notify('warning', L(`새로 알려진 취약점이 대상 ${n.targets.length}개와 관련됩니다: ${names}`, `Newly known vulnerabilities concern ${n.targets.length} target(s): ${names}`), { label: L('다시 검사', 'Check again'), icon: 'scan', run: () => { checkAgain().catch(ctx.fail); } }, 20);
  else if (n.byHand) ctx.notify('success', n.sets.length || n.kev ? L('보안 자료를 업데이트했습니다. 관련된 대상은 없습니다', 'The security data is up to date now. No target is concerned') : L('보안 자료가 최신입니다', 'The security data is up to date'));
}
