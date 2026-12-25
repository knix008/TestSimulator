// The course of a project, from the results database: how many defects are left from date to date, two
// dates beside each other, every defect with who sees to it until when, and the stored results.
import { api, errorCode, errorText } from '../core.js';
import { ctx, attempt } from '../context.js';
import { L, getLanguage } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog, formDialog } from '../ui/dialog.js';
import { iconButton, optionsHtml, textButton } from '../ui/formkit.js';
import { headHtml, orderOf, restCell, restHead, sortBy, sorted, wireColumns } from '../ui/columns.js';
import { clipboardWrite, saveFile, toBase64 } from '../platform/native.js';
import { openDialogKind } from '../dialogs/open.js';
import { KIND_ICONS, SEVERITIES, STATUSES, STATUS_ICONS, count, dateText, fullTime, kindName, listDate, severityName, severityRank, statusName } from '../format.js';
import { countsHtml, none, scoreHtml, severityMark } from './parts.js';
import { chart, chartSvg, legendHtml } from './charts.js';

const DAY = 86400000;
const LEVELS = SEVERITIES.slice(0, 4);
export const levelSeries = () => LEVELS.map((k) => ({ key: k, name: severityName(k), color: `var(--chart-${k})` }));
/** Where a defect stands: its picture and its words. */
export const STATES = () => ({ open: ['dot', L('미확인', 'Open')], confirmed: ['flag', L('확인됨', 'Confirmed')], accepted: ['hand', L('위험 수용', 'Accepted')], false: ['shieldBad', L('오탐', 'False alarm')], fixed: ['check', L('조치 완료', 'Marked fixed')], gone: ['shield', L('없어짐', 'Gone')], unchecked: ['question', L('확인 안 됨', 'Not looked at')] });
export const stateHtml = (s) => { const [glyph, name] = STATES()[s] ?? ['dot', s]; return `<span class="status-mark status-${s}">${icon(glyph)}<span>${e(name)}</span></span>`; };
/** A length of time in days, or in hours when it is shorter. */
export const daysText = (ms) => (ms === null || ms === undefined ? '–' : ms < DAY ? L(`${Math.max(0, Math.round(ms / 3600000))}시간`, `${Math.max(0, Math.round(ms / 3600000))} h`) : L(`${count(Math.round(ms / DAY))}일`, `${count(Math.round(ms / DAY))} days`));
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (at) => { const d = new Date(at); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const stamp = (at) => { const d = new Date(at); return `${dayOf(at)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const startOf = (day) => new Date(`${day}T00:00:00`).getTime();
const endOf = (day) => startOf(day) + DAY - 1;
const isOpen = (d) => ['open', 'confirmed'].includes(d.state);
const isLate = (d) => isOpen(d) && Boolean(d.due) && d.due < dayOf(Date.now());
const keyOf = (d) => `${d.target}|${d.mark}`;

const TABS = () => [['course', 'trend', L('추이', 'Trend')], ['dates', 'compare', L('날짜 비교', 'Compare dates')], ['defects', 'warning', L('결함 관리', 'Defects')], ['stored', 'dbSave', L('저장된 결과', 'Stored results')]];
const FILTERS = () => [['left', L('남은 결함', 'Left'), 'flag', isOpen], ['late', L('기한 지남', 'Overdue'), 'clock', isLate], ['nobody', L('담당자 없음', 'Without an owner'), 'user', (d) => isOpen(d) && !d.owner], ['again', L('다시 생김', 'Came back'), 'repeat', (d) => isOpen(d) && d.again > 0], ['gone', L('해결됨', 'Solved'), 'check', (d) => ['gone', 'fixed'].includes(d.state)], ['settled', L('수용·오탐', 'Accepted or false'), 'hand', (d) => ['accepted', 'false'].includes(d.state)], ['unchecked', L('확인 안 됨', 'Not looked at'), 'question', (d) => d.state === 'unchecked'], ['all', L('모두', 'All'), 'list', () => true]];
const GROUPS = () => [['new', 'error', L('새로 생김', 'New')], ['fixed', 'check', L('해결됨', 'Solved')], ['settled', 'hand', L('수용·오탐', 'Accepted or false')], ['unchecked', 'question', L('확인 안 됨', 'Not looked at')], ['same', 'minus', L('그대로', 'Still there')]];
/** What is shown stays while the program runs, also when the page is drawn anew. */
const at = { tab: 'course', project: '', target: '', period: 'all', from: '', to: '', unit: 'auto', numbers: false, filter: 'left', group: 'new', old: 0, now: 0, pair: null };

export function createTrendView(host) {
  let state = null; // the settings of the database and how it does
  let all = []; // projects
  let course = null; let checks = []; let list = []; let two = null; let stored = null;
  let failed = null; let busy = false; let asked = 0;
  let search = ''; let picked = []; let anchor = ''; let shown = []; let limit = 400;
  host.innerHTML = `<div class="tv"><div class="view-bar tv-bar"></div><div class="view-bar tv-tabs" role="tablist"></div><div class="tv-body" tabindex="0"></div></div>`;
  const bar = host.querySelector('.tv-bar'); const tabs = host.querySelector('.tv-tabs'); const body = host.querySelector('.tv-body');
  const project = () => all.find((p) => p.id === at.project) ?? null;
  const targetName = (key) => project()?.targets.find((t) => t.key === key)?.name ?? '';
  const span = () => {
    if (at.period === 'own') return { from: at.from ? startOf(at.from) : 0, ...(at.to ? { to: endOf(at.to) } : {}) };
    return at.period === 'all' ? {} : { from: startOf(dayOf(Date.now() - Number(at.period) * DAY)) };
  };

  // ───────────────────────── asking

  /** The course, with parts of the calendar that make a chart people can read. */
  async function askCourse() {
    const from = { project: at.project, target: at.target, ...span() };
    if (at.unit !== 'auto') return { ...await api('resultsDbTrend', { ...from, unit: at.unit }), unit: at.unit };
    for (const unit of ['check', 'day', 'week', 'month']) {
      const r = await api('resultsDbTrend', { ...from, unit });
      if (r.points.length <= 60 || unit === 'month') return { ...r, unit };
    }
    return null;
  }
  async function askStored() {
    const o = orderOf('stored', { sort: 'started', down: true });
    return api('resultsDbList', { project: at.project, target: at.target, search, ...span(), limit, offset: 0, sort: o.sort, down: o.down });
  }
  async function load() {
    const mine = ++asked;
    busy = true; if (!state) draw();
    try {
      const s = await api('resultsDb');
      let p = { projects: [] };
      if (s.on) p = await api('resultsDbProjects');
      if (mine !== asked) return;
      state = s; all = p.projects; state.program = p.program;
      if (!all.some((x) => x.id === at.project) && !(at.project === '' && at.tab === 'stored')) { at.project = all[0]?.id ?? ''; at.target = ''; at.old = 0; at.now = 0; at.pair = null; }
      if (at.target && !project()?.targets.some((t) => t.key === at.target)) at.target = '';
      if (all.length) await loadTab(mine);
      if (mine !== asked) return;
      failed = null;
    } catch (error) {
      if (mine !== asked) return;
      failed = error;
      state = await api('resultsDb').catch(() => state);
    } finally { if (mine === asked) busy = false; }
    draw();
  }
  async function loadTab(mine) {
    const about = { project: at.project, target: at.target, language: getLanguage() };
    if (at.tab === 'course') { const r = await askCourse(); if (mine === asked) course = r; }
    if (at.tab === 'defects') { const r = await api('resultsDbDefects', { ...about, ...(span().to ? { to: span().to } : {}) }); if (mine === asked) list = r.rows; }
    if (at.tab === 'stored') { const r = await askStored(); if (mine === asked) stored = r; }
    if (at.tab === 'dates') {
      if (at.pair) { const r = await api('resultsDbCompare', { ...about, target: '', project: at.pair.project, oldUid: at.pair.old.uid, newUid: at.pair.now.uid }); if (mine === asked) two = r; return; }
      const r = await api('resultsDbTrend', { project: at.project, target: at.target, unit: 'check' });
      if (mine !== asked) return;
      checks = r.points.slice(-300);
      const has = (t) => checks.some((x) => x.at === t);
      if (!has(at.now)) at.now = checks.at(-1)?.at ?? 0;
      if (!has(at.old) || at.old === at.now) at.old = checks.at(-2)?.at ?? 0;
      const c = at.old ? await api('resultsDbCompare', { ...about, old: whole(at.old), new: whole(at.now) }) : null;
      if (mine === asked) two = c;
    }
  }
  /** What people said after a check belongs to it, until the next one. */
  const whole = (t) => { const next = checks.find((x) => x.at > t); return next ? next.at - 1 : Date.now(); };
  const again = () => { load().catch(ctx.fail); };
  const change = (patch) => { Object.assign(at, patch); picked = []; limit = 400; drawBars(); again(); };

  // ───────────────────────── drawing

  function drawBars() {
    const p = project();
    const every = at.tab === 'stored';
    const uses = at.tab !== 'dates';
    bar.innerHTML = !state?.on || !all.length ? '' : `<select data-at="project" data-icon="project" aria-label="${L('프로젝트', 'Project')}">${optionsHtml([...(every ? [['', L('모든 프로젝트', 'Every project'), 'list']] : []), ...all.map((x) => [x.id, x.current ? L(`${x.name} (지금)`, `${x.name} (open)`) : x.name, 'project'])], at.project)}</select>
      ${p ? `<select data-at="target" data-icon="target" aria-label="${L('대상', 'Target')}">${optionsHtml([['', L('모든 대상', 'Every target'), 'target'], ...p.targets.map((t) => [t.key, t.name, KIND_ICONS[t.kind]])], at.target)}</select>` : ''}
      ${uses ? `<select data-at="period" data-icon="calendar" aria-label="${L('기간', 'Period')}">${optionsHtml([['all', L('전체 기간', 'All the time')], ['30', L('지난 30일', 'Last 30 days')], ['90', L('지난 90일', 'Last 90 days')], ['365', L('지난 1년', 'Last year')], ['own', L('직접 정하기', 'Chosen dates')]], at.period)}</select>${at.period === 'own' ? `<span class="tv-dates"><input type="date" data-at="from" value="${at.from}" aria-label="${L('시작 날짜', 'From')}" title="${L('시작 날짜', 'From')}"/><span>–</span><input type="date" data-at="to" value="${at.to}" aria-label="${L('끝 날짜', 'To')}" title="${L('끝 날짜', 'To')}"/></span>` : ''}` : ''}
      ${at.tab === 'course' ? `<select data-at="unit" data-icon="columns" aria-label="${L('묶는 단위', 'Unit')}">${optionsHtml([['auto', L('단위 자동', 'Automatic')], ['check', L('검사마다', 'Every check')], ['day', L('날마다', 'By day')], ['week', L('주마다', 'By week')], ['month', L('달마다', 'By month')]], at.unit)}</select>` : ''}
      <span class="grow"></span><span class="tv-tools">${iconButton('refresh', 'refresh', L('다시 읽기', 'Read again'))}${iconButton('csv', 'csvFile', L('이 표를 CSV로 저장…', 'Save this table as CSV…'))}${iconButton('print', 'print', L('인쇄…', 'Print…'))}${iconButton('setup', 'gear', L('결과 DB 설정…', 'Results database…'))}</span>`;
    tabs.innerHTML = bar.innerHTML ? TABS().map(([id, glyph, name]) => `<button type="button" class="pane-tab ${at.tab === id ? 'on' : ''}" role="tab" aria-selected="${at.tab === id}" data-tab="${id}">${icon(glyph)}<span>${e(name)}</span></button>`).join('') + `<span class="grow"></span><span class="muted ellipsis tv-place" title="${e(state.place)}">${busy ? icon('sync', 'icon spin') : icon('database')}${e(state.program ?? '')}</span>` : '';
  }
  function draw() {
    drawBars();
    const [top, left] = [body.scrollTop, body.scrollLeft];
    shown = [];
    if (failed) {
      const [said, more = ''] = errorText(failed).split('\n');
      body.innerHTML = none('error', L('결과 DB를 읽을 수 없습니다', 'The results database cannot be read'), `${said} ${more}`, textButton('refresh', 'refresh', L('다시 시도', 'Try again')) + textButton('setup', 'gear', L('결과 DB 설정…', 'Results database…')));
    } else if (!state) body.innerHTML = `<p class="muted start-none">${L('읽는 중…', 'Reading…')}</p>`;
    else if (!state.on) body.innerHTML = none('dbSave', L('결과를 DB에 저장하지 않고 있습니다', 'Results are not kept in a database'), L('설정에서 켜면 검사할 때마다 저장하고, 날짜별로 비교하고 추이를 볼 수 있습니다', 'Turn it on in Settings to keep every check, compare dates and follow the trend'), textButton('setup', 'gear', L('결과 DB 설정…', 'Results database…')));
    else if (!all.length) body.innerHTML = none('trend', L('아직 저장된 결과가 없습니다', 'Nothing is stored yet'), L('검사가 끝나면 저절로 저장됩니다. 지난 결과도 보낼 수 있습니다', 'Every finished check is stored by itself. Earlier results can be sent, too'), textButton('send', 'upload', L('지난 결과 보내기', 'Send the earlier results')) + textButton('setup', 'gear', L('결과 DB 설정…', 'Results database…')));
    else ({ course: drawCourse, dates: drawDates, defects: drawDefects, stored: drawStored })[at.tab]();
    body.dataset.tab = state?.on && all.length && !failed ? at.tab : '';
    body.scrollTop = top; body.scrollLeft = left;
    picked = picked.filter((k) => shown.some((x) => x.key === k));
    mark();
    ctx.selectionChanged?.();
  }
  const table = (cls, heads, order, rows, kind) => `<table class="pane-table ${cls}" data-kind="${kind}"><thead><tr>${heads.map(([id, name]) => headHtml(id, name, order)).join('')}${restHead}</tr></thead><tbody>${rows.map(([key, cells, cls = '']) => `<tr data-key="${e(key)}" class="${cls}">${cells.map((c) => (Array.isArray(c) ? `<td class="${c[1]}" ${c[2] ? `title="${e(c[2])}"` : ''}>${c[0]}</td>` : `<td>${c}</td>`)).join('')}${restCell}</tr>`).join('')}</tbody></table>`;
  /** Fills a list that has heads and an order of its own; `later` draws it again after a press on a head. */
  function fill(box, name, html, { down = [], first, later }) {
    box.innerHTML = html;
    box.wired ??= wireColumns(box, { list: name, rows: 'tbody tr', first: {}, onSort: (id) => { sortBy(name, id, first, down); later(); } });
    box.wired.apply();
  }
  const more = (total) => (total > shown.length ? `<button type="button" class="small-button more-rows" data-act="more">${icon('plus')}<span>${L(`${count(total - shown.length)}개 더 보기`, `${count(total - shown.length)} more`)}</span></button>` : '');
  const tile = (glyph, name, value, sub = '', cls = '') => `<div class="tv-tile"><span class="tv-tile-name">${icon(glyph)}<span class="ellipsis">${e(name)}</span></span><b class="${cls}">${value}</b><small class="muted">${sub || '&nbsp;'}</small></div>`;
  /** By how much a number moved; fewer defects and more points are good. */
  const moved = (n, good) => (n ? `<span class="${(n > 0) === good ? 'tv-good' : 'tv-bad'}">${n > 0 ? '▲' : '▼'} ${count(Math.abs(n))}</span>` : L('변화 없음', 'no change'));

  const labelOf = (p, unit) => (unit === 'month' ? p.day.slice(0, 7) : unit === 'check' && dayOf(p.at) === dayOf(Date.now()) ? stamp(p.at).slice(11) : p.day.slice(5).replace('-', '/'));
  const fullOf = (p, unit) => (unit === 'check' ? stamp(p.at) : unit === 'week' ? L(`${p.day}부터 한 주`, `Week from ${p.day}`) : labelOf(p, unit) === p.day.slice(0, 7) ? p.day.slice(0, 7) : p.day);
  const goalWords = (g) => L(`목표 ${count(g.most)}개 이하${g.level !== 'low' ? ` (${severityName(g.level)} 이상)` : ''}${g.due ? ` · ${g.due}까지` : ''}`, `Goal: at most ${count(g.most)}${g.level !== 'low' ? ` (${severityName(g.level)} and above)` : ''}${g.due ? ` by ${g.due}` : ''}`);
  const goalLevels = (g) => LEVELS.slice(0, LEVELS.indexOf(g.level) + 1);
  function specs() {
    const { points, unit, goal } = course;
    const make = (values, extra) => points.map((p) => ({ label: labelOf(p, unit), full: fullOf(p, unit), values: values(p), more: extra(p) }));
    // The goal's line belongs to the severities it counts: only they are drawn against it.
    const levels = goal ? levelSeries().filter((s) => goalLevels(goal).includes(s.key)) : levelSeries();
    const only = goal && levels.length < 4 ? L(` (${severityName(goal.level)} 이상)`, ` (${severityName(goal.level)} and above)`) : '';
    return {
      left: { kind: 'stack', name: L('남은 결함', 'Defects left') + only, series: levels, goal: goal ? { value: goal.most, name: goalWords(goal) } : null, points: make((p) => p.counts, (p) => [[L('합계', 'Total'), count(p.open)], [L('점수', 'Score'), String(p.score)], ...(p.accepted ? [[L('위험 수용', 'Accepted'), count(p.accepted)]] : []), ...(p.unchecked ? [[L('확인 안 됨', 'Not looked at'), count(p.unchecked)]] : [])]) },
      moves: { kind: 'side', name: L('새로 생긴 결함과 해결한 결함', 'New and solved defects'), series: [{ key: 'added', name: L('새로 생김', 'New'), color: 'var(--chart-new)' }, { key: 'solved', name: L('해결함', 'Solved'), color: 'var(--chart-solved)' }], points: make((p) => ({ added: p.added + p.again, solved: p.fixed }), (p) => [...(p.again ? [[L('그중 다시 생김', 'Came back'), count(p.again)]] : []), ...(p.settled ? [[L('수용·오탐으로 닫음', 'Accepted or false'), count(p.settled)]] : [])]) },
      score: { kind: 'line', name: L('점수 (100이 가장 좋음)', 'Score (100 is best)'), top: 100, series: [{ key: 'score', name: L('점수', 'Score'), color: 'var(--chart-solved)' }], points: make((p) => ({ score: p.score }), (p) => [[L('남은 결함', 'Defects left'), count(p.open)]]) },
    };
  }
  const NUMBERS = () => [['at', L('날짜', 'Date')], ...LEVELS.map((k) => [k, severityName(k)]), ['open', L('합계', 'Total')], ['added', L('새로 생김', 'New')], ['fixed', L('해결함', 'Solved')], ['score', L('점수', 'Score')]];
  const numberCells = (p) => [e(fullOf(p, course.unit)), ...LEVELS.map((k) => [count(p.counts[k]), 'num']), [`<b>${count(p.open)}</b>`, 'num'], [count(p.added + p.again), 'num'], [count(p.fixed), 'num'], [scoreHtml(p.score), 'mid']];
  const FOLLOWED = () => [['name', L('대상', 'Target')], ['last', L('마지막 검사', 'Last check')], ['results', L('검사 수', 'Checks')], ['score', L('점수', 'Score')], ['found', L('남은 결함', 'Defects left')], ['moved', L('이전보다', 'Since the one before')]];
  const weight = (c) => LEVELS.reduce((n, k, i) => n + (c[k] ?? 0) * 1e3 ** (3 - i), 0);
  function drawCourse() {
    if (!course) return;
    const { points, now, goal, unit } = course;
    if (!points.length) { body.innerHTML = none('calendar', L('이 기간에는 결과가 없습니다', 'There is no result in this period'), L('위에서 기간이나 대상을 바꿔 보세요', 'Choose another period or target above')); return; }
    const [first, last] = [points[0], points.at(-1)];
    const sum = (k) => points.reduce((n, p) => n + p[k], 0);
    const met = goal && goalLevels(goal).reduce((n, k) => n + (now.counts[k] ?? 0), 0);
    const since = points.length > 1 ? L(`${labelOf(first, unit)}보다 `, `since ${labelOf(first, unit)}: `) : '';
    const s = specs();
    const box = (id, spec, tools = '') => `<section class="dash-box wide"><h3>${icon({ left: 'warning', moves: 'compare', score: 'gauge' }[id])}<span class="grow">${e(spec.name)}</span>${tools}</h3><div data-chart="${id}"></div></section>`;
    body.innerHTML = `<div class="tv-page"><div class="tv-tiles">
      ${tile('warning', L('남은 결함', 'Defects left'), count(now.open), since + (points.length > 1 ? moved(last.open - first.open, false) : ''))}
      ${tile('gauge', L('점수', 'Score'), String(now.score), since + (points.length > 1 ? moved(last.score - first.score, true) : ''))}
      ${tile('error', L('기간 안에 새로 생김', 'New in this period'), count(sum('added') + sum('again')), sum('again') ? L(`그중 ${count(sum('again'))}개는 다시 생김`, `${count(sum('again'))} of them came back`) : '')}
      ${tile('check', L('기간 안에 해결함', 'Solved in this period'), count(sum('fixed')), now.meanFix === null ? '' : L(`해결까지 평균 ${daysText(now.meanFix)}`, `${daysText(now.meanFix)} on average`))}
      ${tile('clock', L('기한이 지난 결함', 'Overdue'), count(now.late), now.meanAge === null ? '' : L(`남은 결함의 나이 평균 ${daysText(now.meanAge)}`, `those left: ${daysText(now.meanAge)} old on average`), now.late ? 'danger-text' : '')}
      ${goal ? tile('flag', L('목표', 'Goal'), met <= goal.most ? L('이룸', 'Reached') : L(`${count(met - goal.most)}개 남음`, `${count(met - goal.most)} to go`), e(goalWords(goal)), met > goal.most && goal.due && goal.due < dayOf(Date.now()) ? 'danger-text' : '') : tile('flag', L('목표', 'Goal'), '–', L('아직 정하지 않았습니다', 'Not set yet'))}</div>
      ${box('left', s.left, `${textButton('goal', 'flag', goal ? L('목표 바꾸기…', 'Change the goal…') : L('목표 정하기…', 'Set a goal…'))}${goal ? iconButton('no-goal', 'close', L('목표 지우기', 'Remove the goal')) : ''}`)}
      ${box('moves', s.moves)}${box('score', s.score)}
      <section class="dash-box wide"><h3>${icon('table')}<span class="grow">${L('숫자로 보기', 'The numbers')}</span>${textButton('numbers', at.numbers ? 'chevronUp' : 'chevronDown', at.numbers ? L('접기', 'Hide') : L('펴기', 'Show'))}</h3>${at.numbers ? '<div class="table-scroll" data-list="points"></div>' : ''}</section>
      <section class="dash-box wide"><h3>${icon('target')}<span class="grow">${L('대상별로 지금', 'Every target now')}</span></h3><div class="table-scroll" data-list="followed"></div></section></div>`;
    for (const [id, spec] of Object.entries(s)) chart(body.querySelector(`[data-chart="${id}"]`), spec, { onPick: (i) => showChange(i) });
    if (at.numbers) drawPoints();
    drawFollowed();
  }
  /** What a point of the chart changed: it beside the state before it. */
  function showChange(i) {
    const p = course.points[i];
    if (course.unit !== 'check') { const next = course.points[i + 1]; const end = next ? next.at - 1 : Date.now(); change({ tab: 'defects', period: 'own', from: '', to: dayOf(end), filter: 'left' }); return; }
    if (!i) { ctx.notify('info', L('비교할 이전 검사가 이 기간에 없습니다', 'There is no earlier check in this period')); return; }
    change({ tab: 'dates', pair: null, old: course.points[i - 1].at, now: p.at });
  }
  // Two lists on one page: each has a place, heads and an order of its own.
  function drawPoints() {
    const first = { sort: 'at', down: true };
    const order = orderOf('points', first);
    const value = { at: (p) => p.at, open: (p) => p.open, added: (p) => p.added + p.again, fixed: (p) => p.fixed, score: (p) => p.score, ...Object.fromEntries(LEVELS.map((k) => [k, (p) => p.counts[k]])) };
    fill(body.querySelector('[data-list="points"]'), 'points', table('tv-points', NUMBERS(), order, sorted(course.points, value, order).map((p) => [String(course.points.indexOf(p)), numberCells(p)]), 'point'), { first, down: ['at', 'open', 'added', 'fixed', 'score', ...LEVELS], later: drawPoints });
  }
  function drawFollowed() {
    const order = orderOf('followed');
    const value = { name: (t) => t.name, last: (t) => t.last, results: (t) => t.results, score: (t) => t.score, found: (t) => weight(t.counts), moved: (t) => (t.before === null ? 0 : t.open - t.before) };
    fill(body.querySelector('[data-list="followed"]'), 'followed', table('tv-followed', FOLLOWED(), order, sorted(course.targets, value, order).map((t) => [t.key, [`${icon(KIND_ICONS[t.kind] ?? 'target')}<b>${e(t.name)}</b>${t.computer ? ` <span class="muted">${e(t.computer)}</span>` : ''}${t.hidden ? ` <span class="badge">${L('추이에서 뺌', 'Left out')}</span>` : ''}`, e(listDate(t.last)), [count(t.results), 'num'], [scoreHtml(t.score), 'mid'], countsHtml(t.counts) || L('없음', 'None'), t.before === null ? '–' : moved(t.open - t.before, false)], t.hidden ? 'tv-hidden' : '']), 'target'), { down: ['last', 'results', 'found', 'moved'], later: drawFollowed });
  }

  const DEFECTS = () => [['severity', L('위험도', 'Severity')], ['title', L('결함', 'Defect')], ['target', L('대상', 'Target')], ['state', L('상태', 'State')], ['first', L('처음 발견', 'First seen')], ['age', L('지난 시간', 'Age')], ['owner', L('담당자', 'Owner')], ['due', L('기한', 'Due')], ['times', L('발견 횟수', 'Times')]];
  const ageOf = (d) => (d.state === 'gone' ? d.ended : Date.now()) - d.first;
  const value = { severity: (d) => severityRank(d.severity) * 100 + (d.kev ? 50 : 0) + (d.score ?? 0), title: (d) => d.title, target: (d) => d.targetName, state: (d) => Object.keys(STATES()).indexOf(d.state), first: (d) => d.first, age: ageOf, owner: (d) => d.owner || '\uffff', due: (d) => d.due || '\uffff', times: (d) => d.times };
  const matches = (d) => { const text = [d.title, d.location, d.rule, d.targetName, d.owner, d.note, d.todo].join(' ').toLowerCase(); return search.toLowerCase().split(/\s+/).every((w) => text.includes(w)); };
  const cells = (d) => [severityMark(d.severity), [`${d.kev ? `<span class="kev" title="${L('실제 공격에 쓰이고 있습니다', 'Exploited in the wild')}">${icon('flag')}</span>` : ''}${e(d.title)}${d.count > 1 ? ` <span class="muted">×${count(d.count)}</span>` : ''}`, '', `${d.title}\n${d.location}${d.todo ? `\n${d.todo}` : ''}`], e(d.targetName), `${stateHtml(d.state)}${d.again && isOpen(d) ? `<span class="tv-again" title="${e(L(`없어졌다가 ${d.again}번 다시 생겼습니다`, `Came back ${d.again} time(s)`))}">${icon('repeat')}</span>` : ''}`, e(dayOf(d.first)), [e(daysText(ageOf(d))), 'num'], e(d.owner), [e(d.due), isLate(d) ? 'danger-text' : ''], [count(d.times), 'num']];
  const FIRST = { sort: 'severity', down: true };
  /** The rows of the tab: { key, data } of each defect or stored result. */
  function drawDefectList() {
    const box = body.querySelector('[data-list="defects"]');
    const rows = at.tab === 'dates' ? (two[at.group]?.rows ?? []).filter(matches) : list.filter(matches).filter((FILTERS().find((f) => f[0] === at.filter) ?? FILTERS()[0])[3]);
    if (!rows.length) { box.innerHTML = none('check', L('여기에 해당하는 결함이 없습니다', 'No defect is here'), search ? L('찾는 말을 바꿔 보세요', 'Try other words') : ''); shown = []; mark(); return; }
    const order = orderOf('defects', FIRST);
    const l = sorted(rows, value, order).slice(0, limit);
    shown = l.map((d) => ({ key: keyOf(d), data: d }));
    fill(box, 'defects', table('tv-defects', DEFECTS(), order, l.map((d) => [keyOf(d), cells(d), isLate(d) ? 'tv-late' : '']), 'defect') + more(rows.length), { first: FIRST, down: ['severity', 'age', 'times'], later: drawDefectList });
    mark();
  }
  const defectTools = () => `<span class="tv-tools">${iconButton('details', 'eye', L('자세히…', 'Details…'))}${iconButton('judge', 'notes', L('상태와 메모…', 'Status and note…'))}${iconButton('plan', 'user', L('담당자와 기한…', 'Owner and due date…'))}</span>`;
  function drawDefects() {
    const found = list.filter(matches);
    body.innerHTML = `<div class="view-bar tv-filter">${FILTERS().map(([id, name, glyph, fits]) => `<button type="button" class="pane-tab ${id === at.filter ? 'on' : ''}" data-filter="${id}" aria-pressed="${id === at.filter}">${icon(glyph)}<span>${e(name)}</span><b>${count(found.filter(fits).length)}</b></button>`).join('')}<span class="grow"></span>${defectTools()}</div><div data-list="defects"></div>`;
    drawDefectList();
  }
  function drawDates() {
    if (!at.pair && checks.length < 2) { body.innerHTML = none('compare', L('비교할 날짜가 부족합니다', 'There is nothing to compare yet'), L('같은 프로젝트를 두 번 이상 검사하면 날짜별로 비교할 수 있습니다', 'Two or more checks of a project can be compared')); return; }
    if (!two) return;
    const name = (p) => `${stamp(p.at)} · ${L(`${count(p.open)}개`, `${count(p.open)} left`)} · ${L(`점수 ${p.score}`, `score ${p.score}`)}`;
    const options = (on) => optionsHtml([...checks].reverse().map((p) => [p.at, name(p), 'calendar']), on);
    const side = (words, s) => `<div class="tv-side"><b>${e(words)}</b><span class="tv-side-open">${count(s.open)}</span><span class="muted">${L('개 남음', 'left')}</span>${scoreHtml(s.score)}</div>`;
    const names = at.pair ? [at.pair.old, at.pair.now].map((x) => `${x.name} · ${stamp(x.started)}`) : [stamp(at.old), stamp(at.now)];
    const by = (k) => LEVELS.map((s) => two[k].counts[s] ?? 0);
    body.innerHTML = `<div class="tv-page"><div class="tv-when">${at.pair ? `<span class="tv-pair ellipsis" title="${e(names.join(' → '))}">${e(names[0])}</span>${icon('forward')}<span class="tv-pair ellipsis">${e(names[1])}</span>${textButton('unpair', 'calendar', L('날짜로 비교', 'Compare dates'))}` : `<select data-at="old" data-icon="calendar" aria-label="${L('이전 날짜', 'Earlier date')}">${options(at.old)}</select>${icon('forward')}<select data-at="now" data-icon="calendar" aria-label="${L('나중 날짜', 'Later date')}">${options(at.now)}</select>${iconButton('swap', 'reverse', L('두 날짜 바꾸기', 'Swap the dates'))}`}</div>
      <section class="dash-box wide"><h3>${icon('trend')}<span class="grow">${L('위험도별 남은 결함', 'Defects left by severity')}</span></h3><div class="tv-two">${side(L('이전', 'Before'), two.old)}${side(L('나중', 'After'), two.now)}<div data-chart="two"></div></div></section>
      <div class="view-bar tv-filter">${GROUPS().map(([id, glyph, words]) => `<button type="button" class="pane-tab ${id === at.group ? 'on' : ''}" data-group="${id}" aria-pressed="${id === at.group}">${icon(glyph)}<span>${e(words)}</span><b>${count(two[id]?.total)}</b></button>`).join('')}<span class="grow"></span>${defectTools()}</div><div data-list="defects"></div></div>`;
    const [a, b] = [by('old'), by('now')];
    chart(body.querySelector('[data-chart="two"]'), twoSpec(a, b));
    drawDefectList();
  }
  const twoSpec = (a, b) => ({ kind: 'side', height: 160, name: L('위험도별 남은 결함', 'Defects left by severity'), series: [{ key: 'old', name: L('이전', 'Before'), color: 'var(--chart-old)' }, { key: 'now', name: L('나중', 'After'), color: 'var(--chart-solved)' }], points: LEVELS.map((k, i) => ({ label: severityName(k), values: { old: a[i], now: b[i] } })) });
  const STORED = () => [['started', L('검사한 때', 'Checked')], ['project', L('프로젝트', 'Project')], ['target', L('대상', 'Target')], ['kind', L('종류', 'Kind')], ['score', L('점수', 'Score')], ['found', L('발견', 'Found')], ['computer', L('컴퓨터', 'Computer')]];
  function drawStored() {
    if (!stored) return;
    const first = { sort: 'started', down: true };
    body.innerHTML = `<div class="view-bar tv-filter"><span class="muted">${L(`저장된 결과 ${count(stored.total)}개`, `${count(stored.total)} stored result(s)`)}</span><span class="grow"></span><span class="tv-tools">${iconButton('open', 'folderOpen', L('이 프로젝트에서 열기', 'Open in this project'))}${iconButton('pair', 'compare', L('고른 두 결과 비교', 'Compare the two chosen'))}${iconButton('send', 'upload', L('빠진 지난 결과 보내기', 'Send earlier results that are missing'))}${iconButton('delete', 'trash', L('DB에서 삭제…', 'Delete from the database…'))}</span></div><div data-list="stored"></div>`;
    const box = body.querySelector('[data-list="stored"]');
    shown = stored.rows.map((x) => ({ key: x.uid, data: x }));
    if (!stored.rows.length) { box.innerHTML = none('dbSave', L('조건에 맞는 결과가 없습니다', 'No stored result matches')); return; }
    // The database sorts: there may be more than were fetched.
    fill(box, 'stored', table('tv-stored', STORED(), orderOf('stored', first), stored.rows.map((x) => [x.uid, [e(stamp(x.started)), [e(x.project), '', x.project], [`${icon(KIND_ICONS[x.kind] ?? 'target')}${e(x.name)}`, '', x.address], `${e(kindName(x.kind))}${x.imported ? ` <span class="badge">${L('가져옴', 'Imported')}</span>` : ''}`, [scoreHtml(x.score), 'mid'], countsHtml(x.counts) || L('없음', 'None'), [e(x.computer), 'muted']]]), 'stored') + more(stored.total), { first, down: ['started', 'found', 'score'], later: again });
  }

  // ───────────────────────── choosing

  const chosen = () => shown.filter((x) => picked.includes(x.key)).map((x) => x.data);
  function mark(show = false) {
    for (const tr of body.querySelectorAll('[data-list="defects"] tr[data-key], [data-list="stored"] tr[data-key]')) { const on = picked.includes(tr.dataset.key); tr.classList.toggle('on', on); tr.setAttribute('aria-selected', String(on)); }
    if (show) body.querySelector(`tr[data-key="${CSS.escape(picked.at(-1) ?? '')}"]`)?.scrollIntoView({ block: 'nearest' });
    const n = picked.length;
    const can = { details: n === 1, judge: n > 0, plan: n > 0, open: n === 1, pair: n === 2 && new Set(chosen().map((x) => x.projectId)).size === 1, delete: n > 0 };
    for (const [id, yes] of Object.entries(can)) { const b = body.querySelector(`.tv-filter [data-act="${id}"]`); if (b) b.disabled = !yes; }
  }
  function pick(key, { add = false, range = false } = {}) {
    const keys = shown.map((x) => x.key);
    if (range && keys.includes(anchor)) { const [a, b] = [keys.indexOf(anchor), keys.indexOf(key)].sort((x, y) => x - y); picked = keys.slice(a, b + 1).filter((x) => x !== key).concat(key); } else if (add) { picked = picked.includes(key) ? picked.filter((x) => x !== key) : [...picked, key]; anchor = key; } else { picked = [key]; anchor = key; }
    mark(true);
    ctx.selectionChanged?.();
  }

  // ───────────────────────── doing

  const place = () => (at.tab === 'dates' && at.pair ? at.pair.project : at.project);
  /** Does it now, and again after Undo and Redo. go() gives the engine's "before"; back(before) undoes it. */
  async function step(label, go, back) {
    let { before } = await go();
    await load();
    ctx.done({ label, undo: async () => { await back(before); await load(); }, redo: async () => { ({ before } = await go()); await load(); } });
  }
  async function judge(l, status, note = null) {
    if (!l.length) return;
    const where = place();
    const go = () => api('resultsDbJudge', { project: where, list: l.map((d) => ({ target: d.target, mark: d.mark, status, ...(note === null ? {} : { note }) })) });
    await step(l.length === 1 ? `${statusName(status)}: ${l[0].title}` : L(`${l.length}개를 "${statusName(status)}"(으)로`, `${l.length} set to “${statusName(status)}”`), go, (before) => api('resultsDbJudge', { project: where, list: before }));
  }
  async function askJudge(l) {
    if (!l.length) return;
    const r = await openDialogKind('judge', { count: l.length, title: l[0].title, status: l[0].status, note: l[0].note });
    if (r) await judge(l, r.status, r.note);
  }
  async function plan(l) {
    if (!l.length) return;
    const same = (k) => (l.every((d) => d[k] === l[0][k]) ? l[0][k] : '');
    const v = await formDialog({ title: L('담당자와 기한', 'Owner and due date'), icon: 'user', width: 520, note: l.length === 1 ? l[0].title : L(`결함 ${l.length}개에 함께 적용합니다. 모두 비우면 계획을 지웁니다.`, `Applies to ${l.length} defects. Leave all empty to remove the plan.`), fields: [{ id: 'owner', label: L('담당자', 'Owner'), icon: 'user', value: same('owner') }, { id: 'due', label: L('기한', 'Due'), icon: 'calendar', type: 'date', value: same('due') }, { id: 'note', label: L('조치 계획', 'What to do'), icon: 'notes', value: same('todo') }] });
    if (!v) return;
    const where = place();
    const old = l.map((d) => ({ target: d.target, mark: d.mark, owner: d.owner, due: d.due, note: d.todo }));
    await step(L(`담당자와 기한: ${l.length === 1 ? l[0].title : `${l.length}개`}`, `Owner and due date: ${l.length === 1 ? l[0].title : l.length}`), () => api('resultsDbPlan', { project: where, list: l.map((d) => ({ target: d.target, mark: d.mark, ...v })) }), () => api('resultsDbPlan', { project: where, list: old }));
  }
  async function setGoal(clear = false) {
    const g = course.goal;
    const about = { project: at.project, target: at.target };
    let goal = null;
    if (!clear) {
      const v = await formDialog({ title: L('목표', 'Goal'), icon: 'flag', width: 480, note: L('남은 결함이 몇 개 이하가 되어야 하는지 정합니다. 추이 차트에 선으로 나옵니다.', 'At most how many defects may be left. It is drawn as a line in the chart.'), fields: [{ id: 'most', label: L('남겨도 되는 수', 'At most'), icon: 'flag', type: 'number', value: g?.most ?? 0, min: 0, max: 1000000, step: 1 }, { id: 'level', label: L('셀 위험도', 'Counting'), icon: 'warning', type: 'select', value: g?.level ?? 'low', options: LEVELS.map((k) => [k, k === 'critical' ? L('심각만', 'Critical only') : L(`${severityName(k)} 이상`, `${severityName(k)} and above`)]) }, { id: 'due', label: L('언제까지 (선택)', 'By (optional)'), icon: 'calendar', type: 'date', value: g?.due ?? '' }] });
      if (!v) return;
      goal = { ...v, most: Math.max(0, Math.round(v.most) || 0) };
    }
    await step(clear ? L('목표 지우기', 'Goal removed') : goalWords(goal), () => api('resultsDbPlan', { ...about, goal }), () => api('resultsDbPlan', { ...about, goal: g ?? null }));
  }
  const hide = (t, hidden) => { const about = { project: at.project, target: t.key }; return step(hidden ? L(`추이에서 빼기: ${t.name}`, `Left out: ${t.name}`) : L(`추이에 넣기: ${t.name}`, `Followed: ${t.name}`), () => api('resultsDbPlan', { ...about, hidden }), () => api('resultsDbPlan', { ...about, hidden: !hidden })); };
  const details = (d) => openDialogKind('stored', { defect: d });
  async function open(r) { const { scanId } = await api('resultsDbLoad', { uid: r.uid }); await ctx.reload(); await ctx.openScan(scanId); await ctx.run('dashboard'); }
  function comparePair(l) {
    const [old, now] = [...l].sort((a, b) => a.started - b.started);
    change({ tab: 'dates', group: 'new', project: old.projectId, target: '', pair: { project: old.projectId, old, now } });
  }
  async function remove(l) {
    if (!l.length) return;
    if (await confirmDialog({ title: L('DB에서 삭제', 'Delete from the database'), icon: 'trash', message: l.length === 1 ? L(`${stamp(l[0].started)} "${l[0].name}" 결과를 DB에서 삭제할까요?`, `Delete the result of “${l[0].name}”, ${stamp(l[0].started)}, from the database?`) : L(`결과 ${l.length}개를 DB에서 삭제할까요?`, `Delete ${l.length} results from the database?`), detail: L('되돌릴 수 없으며 추이에서도 빠집니다. 이 프로그램의 프로젝트에 있는 결과는 그대로입니다.', 'This cannot be undone, and they leave the trend. Results kept in projects stay.'), yes: L('삭제', 'Delete'), danger: true }) !== 'yes') return;
    const n = await api('resultsDbDelete', { uids: l.map((x) => x.uid) });
    picked = [];
    await load();
    ctx.notify('success', L(`DB에서 결과 ${n}개를 삭제했습니다`, `${n} result(s) deleted from the database`));
  }
  async function removeProject(p) {
    if (await confirmDialog({ title: L('프로젝트 기록 삭제', 'Delete a project’s record'), icon: 'trash', message: L(`"${p.name}"의 저장된 결과 ${count(p.results)}개를 모두 삭제할까요?`, `Delete all ${count(p.results)} stored results of “${p.name}”?`), detail: L('결과, 판단, 담당자와 기한, 목표가 DB에서 지워지며 되돌릴 수 없습니다. 프로젝트 파일은 그대로입니다.', 'Results, judgements, owners, due dates and goals leave the database for good. The project file stays.'), yes: L('삭제', 'Delete'), danger: true }) !== 'yes') return;
    await api('resultsDbDelete', { project: p.id });
    at.project = ''; picked = [];
    await load();
  }
  async function send() { const n = await api('resultsDbSend', {}); ctx.notify('info', n ? L(`지난 결과 ${n}개를 보내고 있습니다`, `Sending ${n} earlier result(s)`) : L('빠진 결과가 없습니다', 'Nothing is missing')); await load(); }

  /** What the tab shows as rows of words, for a spreadsheet and for paper. */
  function plain() {
    const state = (d) => STATES()[d.state]?.[1] ?? d.state;
    if (at.tab === 'course') return [NUMBERS().map((h) => h[1]), ...course.points.map((p) => [fullOf(p, course.unit), ...LEVELS.map((k) => p.counts[k]), p.open, p.added + p.again, p.fixed, p.score])];
    if (at.tab === 'stored') return [[...STORED().slice(0, 5).map((h) => h[1]), ...LEVELS.map(severityName), L('컴퓨터', 'Computer')], ...stored.rows.map((x) => [stamp(x.started), x.project, x.name, kindName(x.kind), x.score, ...LEVELS.map((k) => x.counts[k]), x.computer])];
    const rows = at.tab === 'dates' ? GROUPS().flatMap(([id, , name]) => (two?.[id]?.rows ?? []).filter(matches).map((d) => [name, d])) : list.filter(matches).filter(FILTERS().find((f) => f[0] === at.filter)[3]).map((d) => ['', d]);
    const change = at.tab === 'dates';
    return [[...(change ? [L('변화', 'Change')] : []), L('위험도', 'Severity'), L('결함', 'Defect'), L('위치', 'Location'), L('대상', 'Target'), L('상태', 'State'), L('처음 발견', 'First seen'), L('마지막 발견', 'Last seen'), L('담당자', 'Owner'), L('기한', 'Due'), L('메모', 'Note')], ...rows.map(([name, d]) => [...(change ? [name] : []), severityName(d.severity), d.title, d.location, d.targetName, state(d), dayOf(d.first), dayOf(d.last), d.owner, d.due, [d.note, d.todo].filter(Boolean).join(' / ')])];
  }
  const ready = () => state?.on && all.length && !failed && { course: course?.points.length, dates: two, defects: true, stored: stored }[at.tab];
  const title = () => `${project()?.name ?? L('모든 프로젝트', 'Every project')}${at.target && !at.pair ? ` · ${targetName(at.target)}` : ''} — ${TABS().find((x) => x[0] === at.tab)[2]}`;
  async function saveCsv() {
    if (!ready()) return;
    // A cell that begins like a formula is text to a spreadsheet only with a mark before it.
    const cell = (v) => { const t = String(v ?? ''); const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };
    const text = `\uFEFF${plain().map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
    const path = await saveFile(`${title().replace(/[^\p{L}\p{N}._-]+/gu, '-')}-${dayOf(Date.now())}.csv`, toBase64(new TextEncoder().encode(text)), 'text/csv');
    if (path) ctx.notify('success', L(`저장했습니다: ${path}`, `Saved: ${path}`));
  }
  async function printThis() {
    if (!ready()) return;
    const { printTrend } = await import('../print.js');
    const [head, ...rows] = plain();
    const page = (spec) => `<h2>${e(spec.name)}</h2>${chartSvg(spec, 660)}${legendHtml(spec)}`;
    const charts = at.tab === 'course' ? Object.values(specs()).map(page).join('') : at.tab === 'dates' ? page(twoSpec(...['old', 'now'].map((k) => LEVELS.map((s) => two[k].counts[s] ?? 0)))) : '';
    const about = at.tab === 'dates' ? (at.pair ? [at.pair.old.started, at.pair.now.started] : [at.old, at.now]).map(stamp).join(' → ') : fullTime(Date.now());
    await printTrend(title(), about, charts, head, rows);
  }

  // ───────────────────────── the mouse and the keys

  const doing = {
    refresh: again, more: () => { limit += 400; if (at.tab === 'stored') again(); else draw(); }, csv: saveCsv, print: () => ctx.run('print'), setup: () => openDialogKind('settings', { tab: 'resultsdb' }), send,
    goal: () => setGoal(), 'no-goal': () => setGoal(true), numbers: () => { at.numbers = !at.numbers; draw(); }, swap: () => change({ old: at.now, now: at.old }), unpair: () => change({ pair: null }),
    details: () => details(chosen()[0]), judge: () => askJudge(chosen()), plan: () => plan(chosen()), open: () => open(chosen()[0]), pair: () => comparePair(chosen()), delete: () => remove(chosen()),
  };
  const act = attempt(async (id) => { await doing[id]?.(); });
  const targetOf = (key) => course?.targets.find((t) => t.key === key);
  const kindOf = (tr) => tr.closest('table').dataset.kind;
  host.addEventListener('click', (event) => {
    const t = event.target;
    const id = t.closest('[data-act]')?.dataset.act;
    if (id) { act(id); return; }
    const tab = t.closest('[data-tab]')?.dataset.tab;
    if (tab && t.closest('.tv-tabs')) { change({ tab, pair: null }); return; }
    const filter = t.closest('[data-filter]')?.dataset.filter;
    if (filter) { at.filter = filter; picked = []; limit = 400; draw(); return; }
    const group = t.closest('[data-group]')?.dataset.group;
    if (group) { at.group = group; picked = []; limit = 400; draw(); return; }
    const tr = t.closest('tr[data-key]');
    if (tr && ['defect', 'stored'].includes(kindOf(tr))) pick(tr.dataset.key, { add: event.ctrlKey || event.metaKey, range: event.shiftKey });
  });
  host.addEventListener('change', (event) => {
    const k = event.target.dataset.at;
    if (!k) return;
    const v = event.target.value;
    if (k === 'project') change({ project: v, target: '', old: 0, now: 0, pair: null });
    else if (k === 'target') change({ target: v, old: 0, now: 0, pair: null });
    else change({ [k]: k === 'old' || k === 'now' ? Number(v) : v });
  });
  const press = attempt(async (tr) => {
    const row = shown.find((x) => x.key === tr.dataset.key)?.data;
    const kind = kindOf(tr);
    if (kind === 'defect') await details(row); else if (kind === 'stored') await open(row); else if (kind === 'target') change({ target: tr.dataset.key }); else showChange(Number(tr.dataset.key));
  });
  body.addEventListener('dblclick', (event) => { const tr = event.target.closest('tr[data-key]'); if (tr) press(tr); });
  body.addEventListener('keydown', (event) => {
    if (event.target.closest('select, input, .c-plot') || !['defects', 'stored', 'dates'].includes(at.tab) || !shown.length) return;
    const keys = shown.map((x) => x.key);
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); picked = keys; mark(); return; }
    const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 12, PageUp: -12, Home: -1e6, End: 1e6 }[event.key];
    if (by) { event.preventDefault(); pick(keys[Math.max(0, Math.min(keys.length - 1, keys.indexOf(picked.at(-1)) + by))], { range: event.shiftKey }); }
    if (event.target.closest('button')) return;
    if (event.key === 'Enter' && picked.length) { event.preventDefault(); const tr = body.querySelector(`tr[data-key="${CSS.escape(picked.at(-1))}"]`); if (tr) press(tr); }
    if (event.key === 'Delete' && at.tab === 'stored' && picked.length) { event.preventDefault(); act('delete'); }
  });
  const run = (work) => attempt(work);
  function defectItems(l) {
    return [{ label: L('자세히…', 'Details…'), icon: 'eye', disabled: l.length !== 1, run: run(() => details(l[0])) }, 'sep',
      ...STATUSES.map((s) => ({ label: statusName(s), icon: STATUS_ICONS[s], checked: l.every((d) => d.status === s), run: run(() => judge(l, s)) })), { label: L('상태와 메모…', 'Status and note…'), icon: 'notes', run: run(() => askJudge(l)) }, 'sep',
      { label: L('담당자와 기한…', 'Owner and due date…'), icon: 'user', run: run(() => plan(l)) }, 'sep', { label: L('내용 복사', 'Copy the text'), icon: 'copy', run: () => clipboardWrite(l.map((d) => `[${severityName(d.severity)}] ${d.title}\n${d.targetName} · ${d.location}`).join('\n\n')) }];
  }
  function pageItems() {
    const p = project();
    return [{ label: L('다시 읽기', 'Read again'), icon: 'refresh', run: again }, { label: L('CSV로 저장…', 'Save as CSV…'), icon: 'csvFile', disabled: !ready(), run: () => act('csv') }, { label: L('인쇄…', 'Print…'), icon: 'print', disabled: !ready(), run: () => act('print') }, 'sep',
      ...(at.tab === 'course' && ready() ? [{ label: course.goal ? L('목표 바꾸기…', 'Change the goal…') : L('목표 정하기…', 'Set a goal…'), icon: 'flag', run: () => act('goal') }, 'sep'] : []),
      { label: L('지난 결과 보내기', 'Send the earlier results'), icon: 'upload', disabled: !state?.on, run: () => act('send') }, { label: L('결과 DB 설정…', 'Results database…'), icon: 'gear', run: () => act('setup') },
      ...(p ? ['sep', { label: L('이 프로젝트의 기록 삭제…', 'Delete this project’s record…'), icon: 'trash', danger: true, run: run(() => removeProject(p)) }] : [])];
  }
  host.addEventListener('contextmenu', (event) => {
    if (event.target.closest('input') || event.defaultPrevented) return;
    event.preventDefault(); event.stopPropagation();
    const tr = event.target.closest('tr[data-key]');
    let items = pageItems();
    if (tr) {
      const kind = kindOf(tr); const { key } = tr.dataset;
      if (['defect', 'stored'].includes(kind) && !picked.includes(key)) pick(key);
      if (kind === 'defect') items = defectItems(chosen());
      if (kind === 'stored') { const l = chosen(); items = [{ label: L('이 프로젝트에서 열기', 'Open in this project'), icon: 'folderOpen', disabled: l.length !== 1, run: () => act('open') }, { label: L('고른 두 결과 비교', 'Compare the two chosen'), icon: 'compare', disabled: l.length !== 2 || l[0].projectId !== l[1].projectId, run: () => act('pair') }, 'sep', { label: L('DB에서 삭제…', 'Delete from the database…'), icon: 'trash', danger: true, run: () => act('delete') }]; }
      if (kind === 'target') { const t = targetOf(key); items = [{ label: L('이 대상만 보기', 'Show only this target'), icon: 'filter', run: () => change({ target: key }) }, { label: L('이 대상의 결함 보기', 'Show its defects'), icon: 'warning', run: () => change({ target: key, tab: 'defects', filter: 'left' }) }, 'sep', t.hidden ? { label: L('추이에 다시 넣기', 'Follow it again'), icon: 'plus', run: run(() => hide(t, false)) } : { label: L('추이에서 빼기', 'Leave it out of the trend'), icon: 'minus', run: run(() => hide(t, true)) }]; }
      if (kind === 'point') items = [{ label: L('이때 달라진 것 보기', 'Show what changed'), icon: 'compare', run: () => showChange(Number(key)) }, 'sep', ...items];
    }
    showMenu(items, { left: event.clientX, top: event.clientY });
  });

  let searching = 0;
  return {
    el: host,
    draw: again,
    show: again,
    chosen: () => [],
    hasSelection: () => false,
    setSearch(text) { search = text.trim(); limit = 400; clearTimeout(searching); if (at.tab === 'course' && search) { change({ tab: 'defects', filter: 'left' }); return; } if (at.tab === 'stored') searching = setTimeout(again, 150); else if (at.tab !== 'course' && !busy) draw(); },
    settingsChanged: draw,
    commands: { print: printThis },
    /** Opens a tab for a project or a target. */
    go: (patch) => change(patch),
    canPrint: () => Boolean(ready()),
    status: () => (project() ? `${title()}${picked.length > 1 ? L(` · ${picked.length}개 선택`, ` · ${picked.length} selected`) : ''}` : L('결함 추이', 'Trend')),
  };
}
