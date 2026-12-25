// The findings of a scan: filters on top, a list that can be sorted, grouped and judged.
import { ctx } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { showMenu } from '../ui/menu.js';
import { iconButton, optionsHtml } from '../ui/formkit.js';
import { headHtml, wireColumns } from '../ui/columns.js';
import { STATUSES, SEVERITIES, closed, count, noteText, severityName, severityRank, scanState, standardsOf } from '../format.js';
import { severityMark, statusMark, none, command } from './parts.js';
import * as act from './actions.js';

const PAGE = 400;
const COLUMNS = () => [['severity', L('위험도', 'Severity')], ['title', L('발견 항목', 'Finding')], ['location', L('위치', 'Location')], ['score', 'CVSS'], ['cwe', 'CWE'], ['status', L('상태', 'Status')]];
const placeOf = (f) => f.params?.file || f.location;

export function createResultsView(host) {
  let search = '';
  const off = new Set(); // severities not shown
  let only = null; // { name, ids }: the findings of a standard's requirement, a rule …
  let picked = []; // ids
  let anchor = 0;
  let limit = PAGE;
  let rows = [];
  const s = () => ctx.settings();
  host.innerHTML = `<div class="results"><div class="view-bar"></div><div class="scan-notes"></div><div class="list-scroll" tabindex="0" role="listbox" aria-multiselectable="true" aria-label="${L('발견 항목', 'Findings')}"></div></div>`;
  const bar = host.querySelector('.view-bar');
  const body = host.querySelector('.list-scroll');
  const notes = host.querySelector('.scan-notes');

  const matches = (f) => {
    if (only && !only.ids.includes(f.id)) return false;
    if (s().shown !== 'all' && !only && closed(f) !== (s().shown === 'closed')) return false;
    if (!search) return true;
    const text = [f.title, f.location, f.rule, f.cwe, f.detail, f.evidence, f.note, ...(f.ids ?? []), ...standardsOf(f).flatMap(([id, codes]) => [id, ...codes])].join(' ').toLowerCase();
    return search.toLowerCase().split(/\s+/).every((w) => text.includes(w));
  };
  const value = { severity: (f) => severityRank(f.severity) * 100 + (f.kev ? 50 : 0) + (f.score ?? 0), title: (f) => f.title, location: (f) => f.location, score: (f) => f.score ?? -1, cwe: (f) => Number(/\d+/.exec(f.cwe)?.[0] ?? 0), status: (f) => STATUSES.indexOf(f.status) };
  // The worst first; words from A on.
  const down = () => ['severity', 'score'].includes(s().sort) !== s().ascending;
  const columns = wireColumns(body, { list: 'findings', rows: '.finding-row', first: { severity: 74, title: 260, location: 180, score: 58, cwe: 78, status: 96 }, onSort: (id) => { ctx.updateSettings(id === s().sort ? { ascending: !s().ascending } : { sort: id, ascending: false }, { quiet: true }); draw(); } });
  const chosen = () => rows.filter((f) => picked.includes(f.id));

  function drawBar() {
    const all = (ctx.data?.findings ?? []).filter(matches);
    const n = (k) => all.filter((f) => f.severity === k).length;
    bar.innerHTML = `<div class="chips" role="group" aria-label="${L('위험도', 'Severity')}">${SEVERITIES.map((k) => `<button type="button" class="sev-chip sev-${k} ${off.has(k) ? '' : 'on'}" data-severity="${k}" aria-pressed="${!off.has(k)}" title="${e(`${severityName(k)} ${off.has(k) ? L('보이기', 'show') : L('숨기기', 'hide')}`)}"><i></i><span>${e(severityName(k))}</span><b>${count(n(k))}</b></button>`).join('')}</div>
      <select data-pick="shown" data-icon="eye" aria-label="${L('보일 항목', 'Show')}">${optionsHtml([['open', L('남은 항목', 'Open ones'), 'flag'], ['all', L('모두', 'All'), 'list'], ['closed', L('처리한 항목', 'Closed ones'), 'check']], s().shown)}</select>
      <select data-pick="grouping" data-icon="group" aria-label="${L('묶기', 'Group')}">${optionsHtml([['none', L('묶지 않음', 'No groups'), 'list'], ['severity', L('위험도별', 'By severity'), 'warning'], ['rule', L('종류별', 'By kind'), 'rules'], ['place', L('위치별', 'By location'), 'place']], s().grouping)}</select>
      ${only ? `<button type="button" class="small-button on" data-only-off title="${L('모두 보기', 'Show all')}">${icon('filterClear')}<span class="ellipsis">${e(only.name)}</span></button>` : ''}<span class="grow"></span><span class="muted bar-count">${rows.length === all.length ? L(`${count(rows.length)}개`, `${count(rows.length)} items`) : L(`${count(all.length)}개 중 ${count(rows.length)}개`, `${count(rows.length)} of ${count(all.length)}`)}</span>${iconButton('print', 'print', L('이 결과 인쇄…', 'Print these results…'))}${iconButton('report', 'exportReport', L('보고서 저장…', 'Save a report…'))}`;
  }
  const line = (f) => `<div class="finding-row ${picked.includes(f.id) ? 'on' : ''} ${closed(f) ? 'closed' : ''}" role="option" aria-selected="${picked.includes(f.id)}" data-finding="${f.id}">${severityMark(f.severity)}<span class="f-title" title="${e(f.title)}">${f.kev ? `<span class="kev" title="${L('실제 공격에 쓰이고 있습니다', 'Exploited in the wild')}">${icon('flag')}</span>` : ''}${f.source === 'ai' ? `<span class="by-ai" title="${L('AI가 찾음: 확인이 필요합니다', 'Found by AI: verify it')}">${icon('ai')}</span>` : ''}<span class="ellipsis">${e(f.title)}</span></span><span class="ellipsis muted" title="${e(f.location)}">${e(f.location)}</span><span class="num">${f.score ? f.score.toFixed(1) : ''}</span><span class="muted">${e(f.cwe)}</span>${statusMark(f.status)}</div>`;
  function draw() {
    const d = ctx.data;
    const list = (d?.findings ?? []).filter((f) => matches(f) && !off.has(f.severity));
    const of = value[s().sort] ?? value.severity;
    list.sort((a, b) => { const x = of(a); const y = of(b); const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y)); return (down() ? -c : c) || value.severity(b) - value.severity(a) || a.id - b.id; });
    rows = list;
    picked = picked.filter((id) => rows.some((f) => f.id === id));
    drawBar();
    const said = d ? [...(d.scan.state === 'failed' ? [{ bad: true, text: ctx.errorText(d.scan.error) }] : []), ...(d.scan.state === 'stopped' ? [{ bad: true, text: L('검사를 중간에 멈췄습니다. 아래는 그때까지의 결과입니다.', 'The check was stopped. These are the results so far.') }] : []), ...(d.scan.notes ?? []).map((n) => ({ text: noteText(n) }))] : [];
    notes.innerHTML = said.length ? `<details ${said.some((n) => n.bad) ? 'open' : ''}><summary>${icon(said.some((n) => n.bad) ? 'warning' : 'info')}<span>${L(`이 검사가 보지 못한 것 ${said.length}가지`, `${said.length} thing(s) this check did not cover`)}</span></summary><ul>${said.map((n) => `<li>${e(n.text)}</li>`).join('')}</ul></details>` : '';
    if (!d) { body.innerHTML = none('scan', L('고른 검사가 없습니다', 'No result chosen'), L('왼쪽에서 대상을 골라 검사하거나 지난 결과를 여세요', 'Check a target on the left, or open an earlier result'), command('newTarget', 'targetAdd', L('대상 추가…', 'Add a target…')) + command('scanHost', 'desktop', L('이 컴퓨터 검사', 'Check this computer'))); return; }
    if (!rows.length) {
      const any = d.findings.length;
      body.innerHTML = d.scan.state === 'running' ? none('scan', L('검사하는 중입니다', 'Checking…'), L('찾은 것은 검사가 끝나면 나옵니다', 'Findings appear when the check ends'))
        : any ? none('filter', L('조건에 맞는 항목이 없습니다', 'Nothing matches'), L('위쪽의 필터를 바꿔 보세요', 'Change the filters above'), `<button type="button" class="small-button" data-all>${icon('filterClear')}<span>${L('필터 지우기', 'Clear the filters')}</span></button>`)
          : none('shield', d.scan.state === 'done' ? L('발견된 문제가 없습니다', 'No problems were found') : scanState(d.scan.state), L(`점검 규칙 ${count(d.passed.length)}개를 통과했습니다`, `${count(d.passed.length)} checks passed`));
      return;
    }
    const head = `<div class="finding-head" role="presentation">${COLUMNS().map(([id, name]) => headHtml(id, name, { sort: s().sort, down: down() }, { tag: 'div' })).join('')}</div>`;
    const cut = rows.slice(0, limit);
    let inner;
    if (s().grouping === 'none') inner = cut.map(line).join('');
    else {
      const key = { severity: (f) => f.severity, rule: (f) => f.rule, place: placeOf }[s().grouping];
      const groups = new Map();
      for (const f of cut) { const k = key(f); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }
      inner = [...groups].map(([k, l]) => `<div class="finding-group" role="presentation">${severityMark(l.reduce((a, f) => (severityRank(f.severity) > severityRank(a) ? f.severity : a), 'info'), true)}<b class="ellipsis">${e(s().grouping === 'severity' ? severityName(k) : s().grouping === 'rule' ? (ctx.ruleTitle?.(k) ?? k) : k)}</b><small class="muted">${count(l.length)}</small></div>${l.map(line).join('')}`).join('');
    }
    const [top, left] = [body.scrollTop, body.scrollLeft];
    body.innerHTML = `${head}${inner}${rows.length > cut.length ? `<button type="button" class="small-button more-rows" data-more>${icon('plus')}<span>${L(`${count(rows.length - cut.length)}개 더 보기`, `${count(rows.length - cut.length)} more`)}</span></button>` : ''}`;
    body.classList.toggle('compact', s().density === 'compact');
    columns.apply();
    body.scrollTop = top; body.scrollLeft = left;
  }
  function mark(show = false) {
    for (const el of body.querySelectorAll('[data-finding]')) { const on = picked.includes(Number(el.dataset.finding)); el.classList.toggle('on', on); el.setAttribute('aria-selected', String(on)); }
    if (show) body.querySelector(`[data-finding="${picked.at(-1)}"]`)?.scrollIntoView({ block: 'nearest' });
    ctx.selectionChanged();
  }
  function pick(id, { add = false, range = false } = {}) {
    const shown = [...body.querySelectorAll('[data-finding]')].map((el) => Number(el.dataset.finding));
    if (range && shown.includes(anchor)) { const [a, b] = [shown.indexOf(anchor), shown.indexOf(id)].sort((x, y) => x - y); picked = shown.slice(a, b + 1).filter((x) => x !== id).concat(id); } else if (add) { picked = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]; anchor = id; } else { picked = [id]; anchor = id; }
    mark(true);
  }

  host.addEventListener('click', (event) => {
    const t = event.target;
    const k = t.closest('[data-severity]')?.dataset.severity;
    if (k) { if (event.ctrlKey || event.metaKey) { off.clear(); for (const x of SEVERITIES) if (x !== k) off.add(x); } else if (off.has(k)) off.delete(k); else off.add(k); draw(); mark(); return; }
    if (t.closest('[data-only-off]')) { only = null; draw(); mark(); return; }
    if (t.closest('[data-all]')) { view.clear(); return; }
    if (t.closest('[data-more]')) { limit += PAGE; draw(); return; }
    const a = t.closest('[data-act]')?.dataset.act;
    if (a) { ctx.run(a); return; }
    const row = t.closest('[data-finding]');
    if (row) pick(Number(row.dataset.finding), { add: event.ctrlKey || event.metaKey, range: event.shiftKey });
  });
  bar.addEventListener('change', (event) => { const p = event.target.dataset.pick; if (p) { ctx.updateSettings({ [p]: event.target.value }, { quiet: true }); limit = PAGE; draw(); mark(); } });
  body.addEventListener('dblclick', (event) => { const row = event.target.closest('[data-finding]'); if (row) act.openFound(rows.find((f) => f.id === Number(row.dataset.finding))).catch(ctx.fail); });
  body.addEventListener('keydown', (event) => {
    const shown = [...body.querySelectorAll('[data-finding]')].map((el) => Number(el.dataset.finding));
    const at = shown.indexOf(picked.at(-1));
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 12, PageUp: -12, Home: -1e6, End: 1e6 }[event.key];
    if (step && shown.length) { event.preventDefault(); pick(shown[Math.max(0, Math.min(shown.length - 1, at + step))], { range: event.shiftKey }); }
    if (event.key === 'Enter' && picked.length) { event.preventDefault(); act.openFound(rows.find((f) => f.id === picked.at(-1))).catch(ctx.fail); }
  });
  host.addEventListener('contextmenu', (event) => {
    const row = event.target.closest('[data-finding]');
    if (!row) return;
    event.preventDefault(); event.stopPropagation();
    const id = Number(row.dataset.finding);
    if (!picked.includes(id)) pick(id);
    showMenu(act.findingItems(chosen()), { left: event.clientX, top: event.clientY });
  });

  const view = {
    el: host,
    draw,
    show: () => { draw(); mark(); },
    chosen,
    hasSelection: () => chosen().length > 0,
    setSearch(text) { search = text.trim(); limit = PAGE; draw(); mark(); },
    clear() { off.clear(); only = null; search = ''; ctx.clearSearch?.(); ctx.updateSettings({ shown: 'all' }, { quiet: true }); draw(); },
    selectAll() { picked = rows.map((f) => f.id); mark(); },
    /** Shows some findings only, under a name. */
    limitTo(name, ids) { only = { name, ids }; off.clear(); draw(); picked = rows.length ? [rows[0].id] : []; mark(true); },
    /** Chooses one finding, whatever the filters hide. */
    choose(id) { if (!rows.some((f) => f.id === id)) { off.clear(); only = null; search = ''; ctx.clearSearch?.(); const f = ctx.data?.findings.find((x) => x.id === id); if (f && closed(f) && s().shown === 'open') ctx.updateSettings({ shown: 'all' }, { quiet: true }); limit = Math.max(limit, ctx.data?.findings.length ?? 0); draw(); } picked = [id]; anchor = id; mark(true); },
    settingsChanged: () => { draw(); mark(); },
    status: () => (ctx.data ? L(`발견 ${count(rows.length)}개${picked.length > 1 ? ` · ${picked.length}개 선택` : ''}`, `${count(rows.length)} findings${picked.length > 1 ? ` · ${picked.length} selected` : ''}`) : ''),
  };
  return view;
}
