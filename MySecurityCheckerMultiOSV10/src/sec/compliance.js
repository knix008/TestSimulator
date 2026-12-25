// The scan read against regulations and standards: every requirement with its result, the findings
// behind it. What only people can check is listed at the end.
import { api } from '../core.js';
import { ctx, attempt, findingOf } from '../context.js';
import { L, getLanguage } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { showMenu } from '../ui/menu.js';
import { iconButton } from '../ui/formkit.js';
import { splitter } from '../ui/splitter.js';
import { headHtml, orderOf, sortBy, sorted, wireColumns } from '../ui/columns.js';
import { clipboardWrite, openExternal } from '../platform/native.js';
import { count, kindName } from '../format.js';
import { STATES, STATE_ICONS, stateWords, severityMark, sumsBar, none, command } from './parts.js';

export const groupName = (g) => ({ kr: L('국내 규정·기준', 'Korean regulations and guides'), web: L('웹·애플리케이션', 'Web and applications'), world: L('국제 표준·규제', 'International standards') })[g] ?? g;

export function createComplianceView(host) {
  let list = []; let of = 0; let current = ''; let others = [];
  const off = new Set(); const wide = new Set();
  let search = '';
  host.innerHTML = `<div class="compliance"><aside class="standards" role="listbox" tabindex="0" aria-label="${L('규정·표준', 'Standards')}"></aside><div class="split" data-split="standards" role="separator"></div><section class="controls"><div class="view-bar"></div><div class="list-scroll" tabindex="0"></div></section></div>`;
  const side = host.querySelector('.standards'); const bar = host.querySelector('.view-bar'); const body = host.querySelector('.list-scroll');
  const width = (v) => host.firstElementChild.style.setProperty('--standards', `${v}px`);
  width(ctx.settings().standardsWidth);
  splitter(host.querySelector('.split'), { get: () => ctx.settings().standardsWidth, set: width, done: (v) => ctx.updateSettings({ standardsWidth: v }, { quiet: true }), min: 220, max: 520 });
  const standard = () => list.find((s) => s.id === current);

  function drawSide() {
    const groups = ['kr', 'web', 'world'].map((g) => [g, list.filter((s) => s.group === g)]).filter(([, l]) => l.length);
    side.innerHTML = groups.map(([g, l]) => `<h4>${e(groupName(g))}</h4>${l.map((s) => `<button type="button" class="standard-row ${s.id === current ? 'on' : ''}" data-standard="${s.id}" role="option" aria-selected="${s.id === current}"><span class="s-name" title="${e(`${s.name} (${s.edition})`)}">${e(s.name)}</span><small class="${s.sums.fail ? 'danger-text' : 'muted'}">${s.sums.fail ? L(`취약 ${s.sums.fail}`, `${s.sums.fail} failed`) : L('취약 없음', 'None failed')}</small>${sumsBar(s.sums)}</button>`).join('')}`).join('')
      + (others.length ? `<h4>${L('이 대상에는 해당하지 않음', 'Not about this kind of target')}</h4>${others.map((s) => `<div class="standard-row other muted" title="${e(s.kinds.map(kindName).join(', '))}"><span class="ellipsis">${e(s.name)}</span><small>${e(s.kinds.map(kindName).join(', '))}</small></div>`).join('')}` : '');
  }
  const RANK = { high: 3, medium: 2, low: 1 };
  const value = { code: (c) => c.code, title: (c) => c.name, found: (c) => c.findings.length, grade: (c) => RANK[c.grade] ?? 0, state: (c) => -STATES.indexOf(c.state) };
  const columns = wireColumns(body, { list: 'standards', rows: 'button.control-row', first: { code: 104, title: 420, found: 62, grade: 70, state: 112 }, onSort: (id) => { sortBy('standards', id, undefined, ['found', 'grade', 'state']); drawControls(); } });
  const grade = (c) => (c.grade ? `<span class="grade grade-${c.grade}" title="${L('기준에 적힌 중요도', 'Importance given by the guide')}">${{ high: L('상', 'High'), medium: L('중', 'Medium'), low: L('하', 'Low') }[c.grade]}</span>` : '');
  /** Rows under the headings the guide itself uses. */
  const parts = (l, draw1) => l.map((c, i) => `${c.part && c.part !== l[i - 1]?.part ? `<h5 class="part">${e(c.part)}</h5>` : ''}${draw1(c)}`).join('');
  const plain = (c) => `<div class="control" data-code="${e(c.code)}"><div class="control-row plain"><code>${e(c.code)}</code><span class="control-name">${e(c.name)}</span>${grade(c)}</div></div>`;
  function row(c) {
    const on = wide.has(c.code);
    const more = on ? `<div class="control-more">${c.findings.map((id) => findingOf(id)).filter(Boolean).slice(0, 50).map((f) => `<button type="button" class="pick-row" data-finding="${f.id}">${severityMark(f.severity)}<span class="grow ellipsis">${e(f.title)}</span><small class="ellipsis">${e(f.location)}</small></button>`).join('')}${c.findings.length > 1 ? `<button type="button" class="link-button" data-list>${L('발견 항목 화면에서 보기', 'Show on the Findings screen')}</button>` : ''}${c.state === 'none' ? `<p class="muted">${L('이 검사에서 살펴보지 않은 항목입니다. 해당 제품이 없거나, 검사 방법이나 고른 규칙에서 빠졌을 수 있습니다.', 'This check did not cover it: the product may be absent, or the method or the chosen rules leave it out.')}</p>` : c.findings.length ? '' : `<p class="muted">${L('관련 규칙으로 살펴보았고 문제를 찾지 못했습니다.', 'The related rules were run and found nothing.')}</p>`}</div>` : '';
    return `<div class="control ${on ? 'wide' : ''}" data-code="${e(c.code)}"><button type="button" class="control-row standard-line" aria-expanded="${on}"><span class="r-sev">${icon(on ? 'caretDown' : 'caretRight', 'icon tiny')}<code>${e(c.code)}</code></span><span class="control-name">${e(c.name)}</span><small class="muted num">${c.findings.length || ''}</small><span class="r-grade">${grade(c)}</span><span class="r-state"><span class="state-mark state-${c.state}" title="${e(stateWords(c.state))}">${icon(STATE_ICONS[c.state])}<span>${e(stateWords(c.state))}</span></span></span></button>${more}</div>`;
  }
  function drawControls() {
    const st = standard();
    if (!st) { bar.innerHTML = ''; body.innerHTML = ''; return; }
    const hit = (c) => !search || `${c.code} ${c.name} ${c.part}`.toLowerCase().includes(search.toLowerCase());
    const shown = st.controls.filter((c) => !off.has(c.state) && hit(c));
    const order = orderOf('standards');
    const judged = sorted(shown.filter((c) => c.state !== 'manual'), value, order); const people = shown.filter((c) => c.state === 'manual');
    bar.innerHTML = `<div class="chips" role="group" aria-label="${L('결과', 'Results')}">${STATES.map((k) => `<button type="button" class="state-chip state-${k} ${off.has(k) ? '' : 'on'}" data-state="${k}" aria-pressed="${!off.has(k)}">${icon(STATE_ICONS[k])}<span>${e(stateWords(k))}</span><b>${st.sums[k] ?? 0}</b></button>`).join('')}</div><span class="grow"></span><span class="muted bar-count">${L(`${count(st.controls.length)}개 항목`, `${count(st.controls.length)} requirements`)}</span>${st.url ? iconButton('source', 'hyperlink', L('원문 열기', 'Open the source')) : ''}${iconButton('print', 'print', L('이 표준의 결과 인쇄…', 'Print this standard…'))}`;
    const [top, left] = [body.scrollTop, body.scrollLeft];
    body.innerHTML = `<div class="controls-head"><b>${e(st.name)}</b> <span class="muted">${e(st.edition)}</span><p class="muted">${L('"발견 없음"은 점검한 범위에서 문제를 찾지 못했다는 뜻입니다. 자동 점검만으로 인증이나 적합성이 증명되지는 않습니다.', '“Nothing found” means no problem was seen where we looked. Automatic checks alone prove no certification or compliance.')}</p></div>`
      + (judged.length || people.length ? (judged.length ? `<div class="standard-head" role="presentation">${[['code', L('번호', 'Code')], ['title', L('항목', 'Requirement')], ['found', L('발견', 'Found')], ['grade', L('중요도', 'Weight')], ['state', L('결과', 'Result')]].map(([id, name]) => headHtml(id, name, order, { tag: 'div' })).join('')}</div>` : '')
        // In another order the guide's own headings would say nothing.
        + (order.sort ? judged.map(row).join('') : parts(judged, row)) + (people.length ? `<div class="people"><h4 class="people-title">${icon('hand')}<span>${L('사람이 확인할 항목', 'For people to check')}</span></h4><p class="muted">${L('프로그램이 판단할 수 없어 목록으로만 보여 줍니다.', 'No program can judge these; they are only listed.')}</p>${parts(people, plain)}</div>` : '') : none('filter', L('조건에 맞는 항목이 없습니다', 'Nothing matches')));
    columns.apply();
    body.scrollTop = top; body.scrollLeft = left;
  }
  function draw() {
    if (!ctx.data) { host.firstElementChild.hidden = true; let el = host.querySelector(':scope > .empty-state'); el?.remove(); host.insertAdjacentHTML('beforeend', none('standard', L('고른 검사가 없습니다', 'No result chosen'), L('검사 결과를 열면 규정·표준별로 정리해 보여 줍니다', 'Open a result to read it against regulations and standards'), command('scanHost', 'desktop', L('이 컴퓨터 검사', 'Check this computer')))); return; }
    host.querySelector(':scope > .empty-state')?.remove();
    host.firstElementChild.hidden = false;
    const top = body.scrollTop;
    drawSide(); drawControls();
    body.scrollTop = top;
  }
  async function load() {
    const id = ctx.data?.scan.id ?? 0;
    if (!id) { list = []; of = 0; draw(); return; }
    const [l, all] = await Promise.all([api('compliance', { scan: id, language: getLanguage() }), api('standards', { language: getLanguage() })]);
    if (ctx.data?.scan.id !== id) return;
    list = l; of = id;
    // Of the standards the project uses, those about other kinds of targets.
    const own = ctx.state.project?.standards ?? [];
    others = all.filter((s) => (!own.length || own.includes(s.id)) && !l.some((x) => x.id === s.id));
    if (!standard()) current = list[0]?.id ?? '';
    draw();
    ctx.selectionChanged();
  }
  const reload = attempt(load);
  host.addEventListener('click', attempt(async (event) => {
    const t = event.target;
    const s = t.closest('[data-standard]')?.dataset.standard;
    if (s) { view.choose(s); body.scrollTop = 0; return; }
    const k = t.closest('[data-state]')?.dataset.state;
    if (k) { if (off.has(k)) off.delete(k); else off.add(k); drawControls(); return; }
    const a = t.closest('[data-act]')?.dataset.act;
    if (a === 'source') { await openExternal(standard().url); return; }
    if (a === 'print') { await view.commands.print(); return; }
    const f = t.closest('[data-finding]')?.dataset.finding;
    if (f) { await ctx.openFinding(Number(f)); return; }
    const row = t.closest('[data-code]');
    if (!row) return;
    const c = standard().controls.find((x) => x.code === row.dataset.code);
    if (t.closest('[data-list]')) { await ctx.showFindings(`${standard().name} ${c.code}`, c.findings); return; }
    if (t.closest('button.control-row')) { if (wide.has(c.code)) wide.delete(c.code); else wide.add(c.code); drawControls(); body.querySelector(`[data-code="${CSS.escape(c.code)}"] .control-row`)?.focus({ preventScroll: true }); }
  }));
  side.addEventListener('keydown', (event) => { const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]; if (!step) return; event.preventDefault(); const next = list[list.findIndex((s) => s.id === current) + step]; if (next) { view.choose(next.id); side.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); } });
  host.addEventListener('contextmenu', (event) => {
    const row = event.target.closest('[data-code]'); const s = event.target.closest('button[data-standard]');
    if (!row && !s) return;
    event.preventDefault(); event.stopPropagation();
    if (s && s.dataset.standard !== current) view.choose(s.dataset.standard);
    const at = { left: event.clientX, top: event.clientY };
    const print = { label: L('이 표준의 결과 인쇄…', 'Print this standard…'), icon: 'print', run: () => view.commands.print() };
    const source = { label: L('원문 열기', 'Open the source'), icon: 'hyperlink', disabled: !standard()?.url, run: () => openExternal(standard().url) };
    if (s) { showMenu([print, source], at); return; }
    const c = standard().controls.find((x) => x.code === row.dataset.code);
    showMenu([{ label: L('발견 항목 보기', 'Show its findings'), icon: 'warning', disabled: !c.findings.length, run: () => ctx.showFindings(`${standard().name} ${c.code}`, c.findings) }, 'sep', { label: L('항목 복사', 'Copy the requirement'), icon: 'copy', run: () => clipboardWrite(`${standard().name} ${c.code} ${c.name}: ${stateWords(c.state)}`) }, print, source], at);
  });
  const view = {
    el: host,
    show() { if (of === ctx.data?.scan.id) draw(); reload(); },
    draw: reload,
    choose(id) { current = id; wide.clear(); if (of === ctx.data?.scan.id && list.length) { draw(); ctx.selectionChanged(); } },
    chosen: () => [], hasSelection: () => false,
    setSearch(text) { search = text.trim(); drawControls(); },
    settingsChanged: () => draw(),
    status: () => (standard() ? `${standard().name}: ${L(`취약 ${standard().sums.fail}`, `${standard().sums.fail} failed`)}` : ''),
    commands: { print: attempt(async () => { const { printStandard } = await import('../print.js'); await printStandard(ctx.data.scan, standard()); }) },
  };
  return view;
}
