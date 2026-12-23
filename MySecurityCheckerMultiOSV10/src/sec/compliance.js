// The scan read against regulations and standards: every requirement with its result, the findings
// behind it, and for what no program can check, the user's own answer.
import { api } from '../core.js';
import { ctx, attempt, findingOf } from '../context.js';
import { L, getLanguage } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { showMenu } from '../ui/menu.js';
import { iconButton } from '../ui/formkit.js';
import { formDialog } from '../ui/dialog.js';
import { splitter } from '../ui/splitter.js';
import { clipboardWrite, openExternal } from '../platform/native.js';
import { count, kindName } from '../format.js';
import { STATES, STATE_ICONS, stateWords, severityMark, sumsBar, none, command } from './parts.js';

export const groupName = (g) => ({ kr: L('국내 규정·기준', 'Korean regulations and guides'), web: L('웹·애플리케이션', 'Web and applications'), world: L('국제 표준·규제', 'International standards') })[g] ?? g;
const answerWords = (s) => ({ pass: L('적합', 'Met'), fail: L('부적합', 'Not met'), na: L('해당 없음', 'Not applicable') })[s];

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
  /** What a requirement says: a person's answer has words of its own. */
  const words = (c) => (c.answer && c.own !== c.state ? answerWords(c.state) : stateWords(c.state));

  function drawSide() {
    const groups = ['kr', 'web', 'world'].map((g) => [g, list.filter((s) => s.group === g)]).filter(([, l]) => l.length);
    side.innerHTML = groups.map(([g, l]) => `<h4>${e(groupName(g))}</h4>${l.map((s) => `<button type="button" class="standard-row ${s.id === current ? 'on' : ''}" data-standard="${s.id}" role="option" aria-selected="${s.id === current}"><span class="ellipsis" title="${e(`${s.name} (${s.edition})`)}">${e(s.name)}</span><small class="${s.sums.fail ? 'danger-text' : 'muted'}">${s.sums.fail ? L(`취약 ${s.sums.fail}`, `${s.sums.fail} failed`) : L('취약 없음', 'None failed')}</small>${sumsBar(s.sums)}</button>`).join('')}`).join('')
      + (others.length ? `<h4>${L('이 대상에는 해당하지 않음', 'Not about this kind of target')}</h4>${others.map((s) => `<div class="standard-row other muted" title="${e(s.kinds.map(kindName).join(', '))}"><span class="ellipsis">${e(s.name)}</span><small>${e(s.kinds.map(kindName).join(', '))}</small></div>`).join('')}` : '');
  }
  const answerHtml = (st, c) => `<div class="answer">${['pass', 'fail', 'na'].map((v) => `<button type="button" class="small-button ${c.answer?.state === v ? 'on' : ''}" data-answer="${v}">${icon(STATE_ICONS[v])}<span>${e(answerWords(v))}</span></button>`).join('')}<button type="button" class="small-button" data-answer-note>${icon('notes')}<span>${c.answer?.note ? L('메모 고치기…', 'Edit the note…') : L('메모…', 'Note…')}</span></button>${c.answer ? `<button type="button" class="small-button" data-answer="">${icon('undo')}<span>${L('답 지우기', 'Clear')}</span></button>` : ''}</div>${c.answer?.note ? `<p class="answer-note">${e(c.answer.note)}</p>` : ''}`;
  function drawControls() {
    const st = standard();
    if (!st) { bar.innerHTML = ''; body.innerHTML = ''; return; }
    const hit = (c) => !search || `${c.code} ${c.name} ${c.answer?.note ?? ''}`.toLowerCase().includes(search.toLowerCase());
    const shown = st.controls.filter((c) => !off.has(c.state) && hit(c));
    bar.innerHTML = `<div class="chips" role="group" aria-label="${L('결과', 'Results')}">${STATES.map((k) => `<button type="button" class="state-chip state-${k} ${off.has(k) ? '' : 'on'}" data-state="${k}" aria-pressed="${!off.has(k)}">${icon(STATE_ICONS[k])}<span>${e(stateWords(k))}</span><b>${st.sums[k] ?? 0}</b></button>`).join('')}</div><span class="grow"></span><span class="muted bar-count">${L(`${count(st.controls.length)}개 항목`, `${count(st.controls.length)} requirements`)}</span>${st.url ? iconButton('source', 'hyperlink', L('원문 열기', 'Open the source')) : ''}${iconButton('print', 'print', L('이 표준의 결과 인쇄…', 'Print this standard…'))}`;
    body.innerHTML = `<div class="controls-head"><b>${e(st.name)}</b> <span class="muted">${e(st.edition)}</span><p class="muted">${L('"발견 없음"은 점검한 범위에서 문제를 찾지 못했다는 뜻입니다. 자동 점검만으로 인증이나 적합성이 증명되지는 않습니다.', '“Nothing found” means no problem was seen where we looked. Automatic checks alone prove no certification or compliance.')}</p></div>`
      + (shown.map((c) => {
        const on = wide.has(c.code);
        const can = ['manual', 'none'].includes(c.own);
        return `<div class="control ${on ? 'wide' : ''}" data-code="${e(c.code)}"><button type="button" class="control-row" aria-expanded="${on}">${icon(on ? 'caretDown' : 'caretRight', 'icon tiny')}<code>${e(c.code)}</code><span class="control-name">${e(c.name)}</span>${c.findings.length ? `<small class="muted">${L(`${c.findings.length}개`, `${c.findings.length}`)}</small>` : ''}<span class="state-mark state-${c.state}">${icon(STATE_ICONS[c.state])}<span>${e(words(c))}</span></span></button>${on ? `<div class="control-more">${c.findings.map((id) => findingOf(id)).filter(Boolean).slice(0, 50).map((f) => `<button type="button" class="pick-row" data-finding="${f.id}">${severityMark(f.severity)}<span class="grow ellipsis">${e(f.title)}</span><small class="ellipsis">${e(f.location)}</small></button>`).join('')}${c.findings.length > 1 ? `<button type="button" class="link-button" data-list>${L('발견 항목 화면에서 보기', 'Show on the Findings screen')}</button>` : ''}${can ? `<p class="muted">${c.own === 'manual' ? L('프로그램이 판단할 수 없는 항목입니다. 직접 확인한 결과를 적어 두세요.', 'No program can judge this. Record what you found out yourself.') : L('이 검사에서 다루지 않은 항목입니다. 직접 확인했다면 적어 두세요.', 'This check did not cover it. If you looked yourself, record it.')}</p>${answerHtml(st, c)}` : c.findings.length ? '' : `<p class="muted">${L('관련 규칙으로 살펴보았고 문제를 찾지 못했습니다.', 'The related rules were run and found nothing.')}</p>`}</div>` : ''}</div>`;
      }).join('') || none('filter', L('조건에 맞는 항목이 없습니다', 'Nothing matches')));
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
    others = all.filter((s) => !l.some((x) => x.id === s.id));
    if (!standard()) current = list[0]?.id ?? '';
    draw();
    ctx.selectionChanged();
  }
  const reload = attempt(load);
  const say = attempt(async (c, state, note) => {
    const args = { scan: ctx.data.scan.id, standard: current, code: c.code };
    const { before } = await api('answer', { ...args, state, note });
    await load();
    const put = (a) => attempt(async () => { await api('answer', { ...args, state: a?.state ?? '', note: a?.note ?? '' }); await load(); });
    ctx.done({ label: `${c.code}: ${state ? answerWords(state) : L('답 지움', 'cleared')}`, undo: put(before), redo: put({ state, note }) });
  });
  const askNote = attempt(async (c) => {
    const v = await formDialog({ title: `${c.code} ${c.name}`, icon: 'notes', width: 560, fields: [{ id: 'state', label: L('결과', 'Result'), icon: 'check', type: 'select', value: c.answer?.state ?? 'pass', options: ['pass', 'fail', 'na'].map((x) => [x, answerWords(x)]) }, { id: 'note', label: L('근거·메모', 'Evidence, note'), icon: 'notes', value: c.answer?.note ?? '', autofocus: true }] });
    if (v) await say(c, v.state, v.note.trim());
  });
  host.addEventListener('click', attempt(async (event) => {
    const t = event.target;
    const s = t.closest('[data-standard]')?.dataset.standard;
    if (s) { current = s; wide.clear(); body.scrollTop = 0; draw(); return; }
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
    const answer = t.closest('[data-answer]');
    if (answer) { await say(c, answer.dataset.answer, answer.dataset.answer ? c.answer?.note ?? '' : ''); return; }
    if (t.closest('[data-answer-note]')) { await askNote(c); return; }
    if (t.closest('.control-row')) { if (wide.has(c.code)) wide.delete(c.code); else wide.add(c.code); drawControls(); body.querySelector(`[data-code="${CSS.escape(c.code)}"] .control-row`)?.focus({ preventScroll: true }); }
  }));
  side.addEventListener('keydown', (event) => { const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]; if (!step) return; event.preventDefault(); const next = list[list.findIndex((s) => s.id === current) + step]; if (next) { current = next.id; draw(); side.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); } });
  host.addEventListener('contextmenu', (event) => {
    const row = event.target.closest('[data-code]'); const s = event.target.closest('button[data-standard]');
    if (!row && !s) return;
    event.preventDefault(); event.stopPropagation();
    if (s && s.dataset.standard !== current) { current = s.dataset.standard; draw(); }
    const at = { left: event.clientX, top: event.clientY };
    const print = { label: L('이 표준의 결과 인쇄…', 'Print this standard…'), icon: 'print', run: () => view.commands.print() };
    const source = { label: L('원문 열기', 'Open the source'), icon: 'hyperlink', disabled: !standard()?.url, run: () => openExternal(standard().url) };
    if (s) { showMenu([print, source], at); return; }
    const c = standard().controls.find((x) => x.code === row.dataset.code);
    const can = ['manual', 'none'].includes(c.own);
    showMenu([{ label: L('발견 항목 보기', 'Show its findings'), icon: 'warning', disabled: !c.findings.length, run: () => ctx.showFindings(`${standard().name} ${c.code}`, c.findings) }, 'sep', ...['pass', 'fail', 'na'].map((v) => ({ label: `${L('직접 확인', 'My answer')}: ${answerWords(v)}`, icon: STATE_ICONS[v], disabled: !can, checked: c.answer?.state === v, run: () => say(c, v, c.answer?.note ?? '') })), { label: L('메모…', 'Note…'), icon: 'notes', disabled: !can, run: () => askNote(c) }, 'sep', { label: L('항목 복사', 'Copy the requirement'), icon: 'copy', run: () => clipboardWrite(`${standard().name} ${c.code} ${c.name}: ${words(c)}`) }, print, source], at);
  });
  const view = {
    el: host,
    show() { if (of === ctx.data?.scan.id) draw(); reload(); },
    draw: reload,
    choose(id) { current = id; wide.clear(); if (of === ctx.data?.scan.id && list.length) draw(); },
    chosen: () => [], hasSelection: () => false,
    setSearch(text) { search = text.trim(); drawControls(); },
    settingsChanged: () => draw(),
    status: () => (standard() ? `${standard().name}: ${L(`취약 ${standard().sums.fail}`, `${standard().sums.fail} failed`)}` : ''),
    commands: { print: attempt(async () => { const { printStandard } = await import('../print.js'); await printStandard(ctx.data.scan, standard()); }) },
  };
  return view;
}
