// How things stand: the chosen result at a glance, its history, the worst findings, the standards, and
// every target beside each other.
import { api } from '../core.js';
import { ctx, scansOf } from '../context.js';
import { L, getLanguage } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { KIND_ICONS, SEVERITIES, closed, count, duration, kindName, listDate, scanState, severityName, severityRank, targetAddress } from '../format.js';
import { headHtml, orderOf, restCell, restHead, sortBy, sorted, wireColumns } from '../ui/columns.js';
import { countsHtml, ringHtml, scoreHtml, severityMark, sumsBar, none, command } from './parts.js';
import { richHtml } from './richtext.js';

/** The last results of a target as columns, one stack of severities each; the chosen one is marked. */
function trendHtml(scans, on) {
  const list = scans.filter((s) => s.state === 'done').slice(0, 20).reverse();
  if (list.length < 2) return `<p class="muted">${L('두 번 이상 검사하면 변화가 나옵니다.', 'Changes appear after the second check.')}</p>`;
  const sum = (s) => SEVERITIES.slice(0, 4).reduce((n, k) => n + (s.counts[k] ?? 0), 0);
  const top = Math.max(1, ...list.map(sum));
  return `<div class="trend">${list.map((s) => { const words = `${listDate(s.started)}: ${SEVERITIES.slice(0, 4).map((k) => `${severityName(k)} ${s.counts[k] ?? 0}`).join(' · ')}`; return `<button type="button" class="trend-col ${s.id === on ? 'on' : ''}" data-scan="${s.id}" title="${e(words)}" aria-label="${e(words)}"><b>${count(sum(s))}</b><span class="trend-bar">${SEVERITIES.slice(0, 4).map((k) => (s.counts[k] ? `<i class="sev-${k}" style="height:${(s.counts[k] * 72) / top}px"></i>` : '')).join('')}</span></button>`; }).join('')}</div><div class="trend-key">${SEVERITIES.slice(0, 4).map((k) => severityMark(k)).join('')}</div>`;
}

export function createDashboardView(host) {
  let standards = null; let of = 0;
  const box = (cls, glyph, title, body, more = '') => `<section class="dash-box ${cls}"><h3>${icon(glyph)}<span class="grow">${e(title)}</span>${more}</h3>${body}</section>`;
  const go = (id, words) => `<button type="button" class="link-button" data-command="${id}">${e(words)}</button>`;
  const value = { target: (x) => x.t.name, kind: (x) => kindName(x.t.kind), last: (x) => x.last?.started ?? 0, score: (x) => x.last?.score ?? -1, found: (x) => (x.last ? SEVERITIES.reduce((n, k, i) => n + (k === 'info' ? 0 : (x.last.counts[k] ?? 0) * 1e3 ** (4 - i)), 0) : -1) };
  const columns = wireColumns(host, { list: 'targets', rows: '.dash-targets tbody tr', first: { target: 200, kind: 110, last: 140, score: 78, found: 150 }, onSort: (id) => { sortBy('targets', id, undefined, ['last', 'found']); draw(); } });
  function draw() {
    const d = ctx.data;
    const order = orderOf('targets');
    const [top, left] = [host.firstElementChild?.scrollTop ?? 0, host.firstElementChild?.scrollLeft ?? 0];
    drawAll(d, order);
    columns.apply();
    if (host.firstElementChild) { host.firstElementChild.scrollTop = top; host.firstElementChild.scrollLeft = left; }
  }
  function drawAll(d, order) {
    const targets = sorted(ctx.state.targets.map((t) => ({ t, last: scansOf(t.id).find((s) => s.state === 'done') })), value, order);
    const table = targets.length ? `<div class="table-scroll"><table class="pane-table dash-targets"><thead><tr>${[['target', L('대상', 'Target')], ['kind', L('종류', 'Kind')], ['last', L('마지막 검사', 'Last check')], ['score', L('점수', 'Score')], ['found', L('남은 문제', 'Open findings')]].map(([id, name]) => headHtml(id, name, order)).join('')}${restHead}</tr></thead><tbody>${targets.map(({ t, last }) => `<tr data-target="${t.id}" class="${d?.scan.targetId === t.id ? 'on' : ''}"><td>${icon(KIND_ICONS[t.kind])}<b>${e(t.name)}</b></td><td class="muted">${e(kindName(t.kind))}</td><td>${last ? e(listDate(last.started)) : L('아직 안 함', 'Never')}</td><td>${last ? scoreHtml(last.score) : ''}</td><td>${last ? countsHtml(last.counts) || L('없음', 'None') : ''}</td>${restCell}</tr>`).join('')}</tbody></table></div>` : '';
    if (!d) {
      host.innerHTML = `<div class="dash-scroll">${none('shield', L('무엇을 검사할까요?', 'What shall be checked?'), L('대상을 추가하거나 이 컴퓨터부터 검사해 보세요', 'Add a target, or start with this computer'), command('scanHost', 'desktop', L('이 컴퓨터 검사', 'Check this computer')) + command('newTarget', 'targetAdd', L('대상 추가…', 'Add a target…')))}${table ? box('wide', 'target', L('모든 대상', 'All targets'), table) : ''}</div>`;
      return;
    }
    const scan = d.scan;
    const open = d.findings.filter((f) => !closed(f));
    // One line for each library or kind of problem, not one for each of its many vulnerabilities.
    const groups = new Map();
    for (const f of [...open].sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || Number(b.kev) - Number(a.kev) || (b.score ?? 0) - (a.score ?? 0)).filter((f) => f.severity !== 'info')) { const k = `${f.rule} ${f.params?.name ?? ''}`; if (groups.has(k)) groups.get(k)[1]++; else groups.set(k, [f, 0]); }
    const worst = [...groups.values()].slice(0, 7);
    const facts = [[L('시작', 'Started'), listDate(scan.started)], [L('걸린 시간', 'Took'), scan.ended ? duration(scan.ended - scan.started) : scanState(scan.state)], [L('통과한 점검', 'Checks passed'), count(d.passed.length)], [L('자산', 'Assets'), count(d.assets.length)], [L('실제 악용 중', 'Exploited in the wild'), count(open.filter((f) => f.kev).length)]];
    const ready = of === scan.id && standards;
    host.innerHTML = `<div class="dash-scroll"><div class="dash">
      ${box('score-box', 'gauge', scan.name, `<p class="score-place ellipsis muted" title="${e(targetAddress(scan))}">${e(targetAddress(scan))}</p><div class="score-line">${ringHtml(scan.score)}<dl>${facts.map(([k, v]) => `<dt>${e(k)}</dt><dd>${e(v)}</dd>`).join('')}</dl></div>`)}
      ${box('counts-box', 'warning', L('남은 문제', 'Open findings'), `<div class="tiles">${SEVERITIES.map((k) => `<button type="button" class="sev-tile sev-${k}" data-severity-go="${k}"><b>${count(scan.counts[k])}</b><span>${e(severityName(k))}</span></button>`).join('')}</div>`, go('results', L('모두 보기', 'See all')))}
      ${box('worst-box wide', 'flag', L('먼저 고칠 것', 'Fix these first'), worst.length ? worst.map(([f, more]) => `<button type="button" class="pick-row" data-finding="${f.id}" title="${e(`${f.title}\n${f.location}`)}">${severityMark(f.severity)}<span class="grow ellipsis">${e(f.title)}</span>${f.kev ? icon('flag') : ''}${more ? `<small class="num">${L(`외 ${more}개`, `+${more}`)}</small>` : ''}<small class="ellipsis">${e(f.location)}</small></button>`).join('') : `<p class="muted">${L('급한 문제가 없습니다.', 'Nothing urgent.')}</p>`)}
      ${box('trend-box wide', 'history', L('검사할 때마다 달라진 수', 'Findings over time'), trendHtml(scansOf(scan.targetId), scan.id), go('trend', L('추이와 날짜 비교', 'Trend and dates')))}
      ${box('standards-box wide', 'standard', L('규정·표준', 'Standards'), !ready ? `<p class="muted">${L('계산하는 중…', 'Working it out…')}</p>` : standards.length ? standards.slice(0, 9).map((x) => `<button type="button" class="pick-row" data-standard="${x.id}"><span class="grow ellipsis">${e(x.name)}</span>${sumsBar(x.sums)}<small class="num ${x.sums.fail ? 'danger-text' : ''}">${x.sums.fail ? L(`취약 ${x.sums.fail}`, `${x.sums.fail} failed`) : '0'}</small></button>`).join('') : `<p class="muted">${L('이 대상에 맞는 표준이 없습니다.', 'No standard fits this target.')}</p>`, go('compliance', L('모두 보기', 'See all')))}
      ${scan.summary ? box('wide', 'ai', L('AI가 쓴 요약 (확인 필요)', 'Summary written by AI (verify it)'), richHtml(scan.summary)) : ''}
      ${box('wide', 'target', L('모든 대상', 'All targets'), table)}</div></div>`;
  }
  async function load() {
    const id = ctx.data?.scan.id;
    if (!id) return;
    const list = await api('compliance', { scan: id, language: getLanguage() });
    if (ctx.data?.scan.id !== id) return;
    standards = list.sort((a, b) => b.sums.fail - a.sums.fail); of = id;
    if (!host.hidden) draw();
  }
  const show = () => { draw(); load().catch(ctx.fail); };
  host.addEventListener('click', (event) => {
    const id = (name) => event.target.closest(`[data-${name}]`)?.dataset[name.replace(/-(.)/g, (_, c) => c.toUpperCase())];
    const f = id('finding'); const st = id('standard'); const sev = id('severity-go'); const scan = id('scan'); const t = id('target');
    const work = f ? () => ctx.openFinding(Number(f)) : st ? () => ctx.openStandard(st) : sev ? () => ctx.showFindings(severityName(sev), ctx.data.findings.filter((x) => x.severity === sev && !closed(x)).map((x) => x.id)) : scan ? () => ctx.openScan(Number(scan)) : t ? () => { const last = scansOf(Number(t))[0]; ctx.chooseTarget(Number(t)); return ctx.openScan(last?.id ?? 0); } : null;
    if (work) Promise.resolve(work()).catch(ctx.fail);
  });
  return { el: host, show, draw: show, chosen: () => [], hasSelection: () => false, setSearch(text) { if (text) ctx.searchFindings(text); }, settingsChanged: show, status: () => (ctx.data ? `${ctx.data.scan.name} · ${listDate(ctx.data.scan.started)}` : '') };
}
