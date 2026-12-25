// The left panel: what is checked, each target with its results below it.
import { ctx, attempt, everyOf, scansOf, targetOf, scanOf, runningOf, runningFor } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { showMenu } from '../ui/menu.js';
import { iconButton, intervalText } from '../ui/formkit.js';
import { KIND_ICONS, SCAN_ICONS, fullTime, scanState, shortDate, targetAddress } from '../format.js';
import { countsGrid, scoreHtml, none } from './parts.js';
import * as act from './actions.js';
import { newsOf } from './updates.js';
import { project, projectName } from './project.js';

let host = null;
let chosen = 0; // the target, also when it has no result yet
const open = new Set();
const SHOWN = 8;
const more = new Set();

export const chosenTarget = () => targetOf(chosen);
export function chooseTarget(id) { chosen = id; if (id) open.add(id); draw(); }

/** Another project: only this target is unfolded. */
export function forgetTargets(id) { open.clear(); more.clear(); chosen = 0; if (id) { chosen = id; open.add(id); } }

export const leftHtml = () => `<aside id="left-pane" class="left-pane" aria-label="${L('검사 대상', 'Targets')}"><div class="pane-title"><button type="button" class="project-line grow" data-command="projectSettings"></button>${iconButton('add', 'targetAdd', L('대상 추가', 'Add a target'))}${iconButton('collapse', 'mmCollapseAll', L('모두 접기', 'Collapse all'))}</div><div class="target-list" role="tree" tabindex="0" aria-label="${L('검사 대상과 결과', 'Targets and results')}"></div></aside><div class="split left-split" data-split="left" role="separator" title="${L('끌어서 폭 조절', 'Drag to resize')}"></div>`;

const percent = (r) => (r?.total ? Math.min(100, Math.round((r.done * 100) / r.total)) : 0);
function scanRow(s) {
  const on = ctx.data?.scan.id === s.id;
  return `<div class="tree-row scan-row ${on ? 'on' : ''}" role="treeitem" aria-level="2" aria-selected="${on}" data-scan="${s.id}" title="${e(`${fullTime(s.started)} · ${scanState(s.state)}`)}">${icon(SCAN_ICONS[s.state] ?? 'dot', `icon ${s.state === 'running' ? 'spin' : ''}`)}<span class="grow">${e(shortDate(s.started))}</span>${s.state === 'running' ? `<small>${percent(runningOf(s.id))}%</small>` : countsGrid(s.counts) || `<small class="muted">${s.state === 'done' ? L('발견 없음', 'Nothing found') : e(scanState(s.state))}</small>`}</div>`;
}
export function draw() {
  if (!host?.isConnected) return;
  const p = project();
  const line = host.querySelector('.project-line');
  line.innerHTML = `${icon('project')}<b class="grow ellipsis">${e(projectName(p))}</b>${p.dirty ? `<i class="unsaved-dot" title="${L('저장하지 않은 변경', 'Unsaved changes')}"></i>` : ''}`;
  line.title = `${p.file || L('아직 파일로 저장하지 않았습니다', 'Not saved to a file yet')}\n${L('눌러서 프로젝트 설정 열기', 'Click for the project settings')}`;
  const list = host.querySelector('.target-list');
  const top = list.scrollTop;
  const known = new Set(ctx.state.targets.map((t) => t.id));
  const lost = ctx.state.scans.filter((s) => !known.has(s.targetId));
  const rows = ctx.state.targets.map((t) => {
    const scans = scansOf(t.id);
    const busy = runningFor(t.id);
    const last = scans.find((s) => s.state === 'done');
    const wide = open.has(t.id);
    const shown = more.has(t.id) ? scans : scans.slice(0, SHOWN);
    const moved = ctx.state.live?.find((x) => x.targetId === t.id)?.count ?? 0;
    const news = busy ? 0 : newsOf(t.id)?.items.length ?? 0;
    const live = t.kind === 'source' && t.options?.watch && t.options?.live;
    return `<div class="tree-row target-row ${chosen === t.id ? 'on' : ''}" role="treeitem" aria-level="1" aria-expanded="${wide}" aria-selected="${chosen === t.id}" data-target="${t.id}" title="${e(targetAddress(t))}"><button type="button" class="twist" data-twist="${t.id}" tabindex="-1" aria-label="${wide ? L('접기', 'Collapse') : L('펴기', 'Expand')}" ${scans.length ? '' : 'disabled'}>${scans.length ? icon(wide ? 'caretDown' : 'caretRight') : ''}</button>${icon(KIND_ICONS[t.kind])}<span class="two-lines grow"><b>${e(t.name)}</b><small class="muted">${e(targetAddress(t))}${everyOf(t) ? ` · ${intervalText(everyOf(t))}` : ''}${live ? ` · ${L('감시 중', 'Watched')}` : ''}</small></span>${moved ? `<button type="button" class="live-badge" data-act="live:${t.id}" title="${e(L(`기억한 상태와 다른 파일 ${moved}개`, `${moved} file(s) differ from the known state`))}">${icon('liveWatch')}<b>${moved > 99 ? '99+' : moved}</b></button>` : ''}${news ? `<button type="button" class="live-badge news-badge" data-act="news:${t.id}" title="${e(L(`마지막 검사 뒤에 새로 알려진 것 ${news}개. 누르면 다시 검사합니다`, `${news} newly known since the last check. Press to check again`))}">${icon('updates')}</button>` : ''}${last ? scoreHtml(last.score) : ''}${busy ? iconButton(`stop:${busy.id}`, 'stop', L('검사 중지', 'Stop the check')) : iconButton(`scan:${t.id}`, 'scan', L('지금 검사', 'Check now'))}</div>${wide ? shown.map(scanRow).join('') + (scans.length > shown.length ? `<button type="button" class="link-button more-scans" data-more="${t.id}">${L(`이전 결과 ${scans.length - shown.length}개 더`, `${scans.length - shown.length} earlier`)}</button>` : '') : ''}`;
  }).join('');
  list.innerHTML = rows || lost.length ? `${rows}${lost.length ? `<h4 class="tree-title">${icon('history')}<span>${L('지운 대상의 결과', 'Results of deleted targets')}</span></h4>${lost.map((s) => scanRow(s).replace('<span class="grow">', `<span class="grow">${e(s.name)} · `)).join('')}` : ''}` : none('target', L('검사 대상이 없습니다', 'No targets yet'), L('컴퓨터, 네트워크, 웹 사이트, 소스 폴더를 넣을 수 있습니다', 'Add a computer, a network, a web site or a source folder'), `<button type="button" class="small-button" data-act="add">${icon('targetAdd')}<span>${L('대상 추가…', 'Add a target…')}</span></button>`);
  list.scrollTop = top;
}
/** Only the percentages of running scans. */
export function drawProgress(p) {
  const el = host?.querySelector(`[data-scan="${p.scanId}"] small`);
  if (el) el.textContent = `${percent(p)}%`;
}

const openTarget = attempt(async (id) => { chosen = id; const s = scansOf(id)[0]; if (s) await ctx.openScan(s.id); else { draw(); await ctx.openScan(0); } });
const onClick = attempt(async (event) => {
  const t = event.target;
  const twist = t.closest('[data-twist]')?.dataset.twist;
  if (twist) { const id = Number(twist); if (open.has(id)) open.delete(id); else open.add(id); draw(); return; }
  const [what, id] = (t.closest('[data-act]')?.dataset.act ?? '').split(':');
  if (what === 'add') { showMenu(act.newTargetItems(), t.closest('[data-act]')); return; }
  if (what === 'collapse') { open.clear(); draw(); return; }
  if (what === 'scan') { open.add(Number(id)); await act.startScan(targetOf(Number(id))); return; }
  if (what === 'news') { open.add(Number(id)); await act.startScan(targetOf(Number(id))); return; }
  if (what === 'live') { await act.showChanged(Number(id)); return; }
  if (what === 'stop') { await act.stopScan(Number(id)); return; }
  const m = t.closest('[data-more]')?.dataset.more;
  if (m) { more.add(Number(m)); draw(); return; }
  const scan = t.closest('[data-scan]')?.dataset.scan;
  if (scan) { await ctx.openScan(Number(scan)); return; }
  const target = t.closest('[data-target]')?.dataset.target;
  if (target) await openTarget(Number(target));
});
const onKey = attempt(async (event) => {
  const rows = [...host.querySelectorAll('.tree-row')];
  const now = rows.findIndex((r) => r.classList.contains('scan-row') && r.classList.contains('on'));
  const at = now >= 0 ? now : rows.findIndex((r) => r.classList.contains('on'));
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) { event.preventDefault(); const r = rows[Math.max(0, at + step)]; if (r?.dataset.scan) await ctx.openScan(Number(r.dataset.scan)); else if (r) await openTarget(Number(r.dataset.target)); }
  if (event.key === 'ArrowRight' && chosen) { open.add(chosen); draw(); }
  if (event.key === 'ArrowLeft' && chosen) { open.delete(chosen); draw(); }
  if (event.key === 'Delete') { event.preventDefault(); const r = rows[at]; if (r?.dataset.scan) await act.deleteScans([scanOf(Number(r.dataset.scan))]); else if (r) await act.deleteTarget(targetOf(Number(r.dataset.target))); }
});
/** The menu for what is under the pointer. */
export function leftMenu(target) {
  const s = target.closest('[data-scan]');
  if (s) return act.scanItems(scanOf(Number(s.dataset.scan)));
  const t = target.closest('[data-target]');
  if (t) return act.targetItems(targetOf(Number(t.dataset.target)));
  return [{ label: L('대상 추가', 'Add a target'), icon: 'targetAdd', items: act.newTargetItems() }];
}
export function mountLeft(pane) {
  host = pane;
  if (!chosen) chosen = ctx.data?.scan.targetId ?? ctx.state.targets[0]?.id ?? 0;
  if (chosen) open.add(chosen);
  pane.addEventListener('click', onClick);
  pane.querySelector('.target-list').addEventListener('keydown', onKey);
  draw();
}
