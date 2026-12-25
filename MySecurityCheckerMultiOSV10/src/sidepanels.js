// The right panel (the chosen finding in full, and the AI) and the bottom panel (running checks, every
// result so far, what happened). The main window's app.js owns them.
import { ctx, attempt, scanOf, runningOf, aiInUse } from './context.js';
import { L } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml as e } from './ui/dom.js';
import { iconButton, textButton } from './ui/formkit.js';
import { headHtml, orderOf, restCell, restHead, sortBy, sorted, wireColumns } from './ui/columns.js';
import { createFinder } from './ui/textfind.js';
import { clipboardWrite } from './platform/native.js';
import { splitter } from './ui/splitter.js';
import { PANEL_MIN, PANEL_MAX } from './domain/settings.js';
import * as act from './sec/actions.js';
import { countsGrid, scoreHtml } from './sec/parts.js';
import { aiHtml, ask, detailsHtml, loadNotes, onAiChange, scanHtml, severalHtml, standardNames, summary, talkTo, wireDetails } from './sec/details.js';
import { KIND_ICONS, SCAN_ICONS, count, dateText, duration, fullTime, kindName, listDate, scanState, stepName } from './format.js';

/** What the screens need beside the right panel; with less room the panel lies over them. */
const WORK = 560;
const EDGE = 40; // the right panel's bar and buttons
const LOG_SIZE = 300;
const KINDS = { success: 'check', warning: 'warning', error: 'error' };

/** What happened since the program started, newest first: { at, kind, text }. */
const log = [];
let over = false; // the right panel opened over a narrow window (not kept)
let host = null;
let app = null;

const s = () => ctx.settings();
const $ = (selector) => host?.querySelector(selector);
const narrow = () => { const w = $('.main-work')?.clientWidth ?? 0; return w > 0 && w - (s().leftOpen ? s().leftWidth : 0) - s().rightWidth - EDGE < WORK; };
export const rightShown = () => (narrow() ? over : s().rightOpen);
const visible = () => Boolean(host?.isConnected) && !host.closest('[hidden]');
const chosen = () => app?.views.results?.chosen() ?? [];

export function toggleRight() {
  if (narrow()) { over = !over; layout(); refreshRight(); } else ctx.updateSettings({ rightOpen: !s().rightOpen });
}
/** Opens the right panel at a tab. */
export function showRight(name) {
  ctx.updateSettings({ rightTab: name }, { quiet: true });
  if (rightShown()) refreshRight(); else toggleRight();
}
export function note(kind, text) {
  if (!text) return;
  log.unshift({ at: Date.now(), kind, text });
  log.length = Math.min(log.length, LOG_SIZE);
  if (s().bottomOpen && s().bottomTab === 'log') drawBottom(); else drawBottomTabs();
}

const findHtml = (name) => `<label class="search-field tab-search">${icon('search')}<input type="search" placeholder="${e(name)}" aria-label="${e(name)}" spellcheck="false" autocomplete="off"/></label>`;
export const panelHtml = () => ({
  side: `<aside id="side-pane" class="side-pane" aria-label="${L('오른쪽 창', 'Right panel')}"><div class="split" data-split="side" role="separator" title="${L('끌어서 폭 조절', 'Drag to resize')}"></div><div class="side-main"><div class="panel-head"></div><div class="panel-find" hidden>${findHtml(L('이 탭에서 찾기', 'Find in this tab'))}<span class="muted num find-count"></span>${iconButton('find-back', 'chevronUp', L('이전 (Shift+Enter)', 'Previous (Shift+Enter)'))}${iconButton('find-next', 'chevronDown', L('다음 (Enter)', 'Next (Enter)'))}</div><div class="panel-body" tabindex="0"></div><form class="ai-ask" hidden><textarea rows="2" data-own-enter placeholder="${L('더 물어보기 (Enter로 보냄)', 'Ask more (Enter sends)')}" aria-label="${L('AI에게 질문', 'Ask the AI')}"></textarea>${iconButton('send', 'sentBox', L('보내기', 'Send'))}</form></div><nav class="side-rail" aria-label="${L('오른쪽 창', 'Right panel')}"></nav></aside>`,
  bottom: `<section id="bottom-pane" class="bottom-pane" aria-label="${L('아래 창', 'Bottom panel')}"><div class="split" data-split="bottom" role="separator" title="${L('끌어서 높이 조절', 'Drag to resize')}"></div><div class="panel-head"><div class="head-part tabs-part"></div><span class="grow"></span>${findHtml(L('이 탭에서 찾기', 'Search this tab'))}<div class="head-part acts-part"></div></div><div class="panel-body" tabindex="0"></div></section>`,
});

// ───────────────────────── the right panel

const RIGHT = () => [['details', 'info', L('자세히', 'Details')], ['ai', 'ai', L('AI 도우미', 'AI assistant')]];
function drawRightHead() {
  const t = s().rightTab;
  const open = rightShown();
  const fold = iconButton('fold-side', 'panelRight', open ? L('오른쪽 창 접기', 'Hide the right panel') : L('오른쪽 창 펴기', 'Show the right panel'), { cls: 'rail-button panel-fold' });
  const [, glyph, name] = RIGHT().find(([id]) => id === t);
  const ai = t === 'ai' && aiInUse();
  $('#side-pane .panel-head').innerHTML = `${icon(glyph)}<b>${e(name)}</b>${ai ? `<small class="muted ellipsis" title="${e(ai.model)}">${e(ai.model)}</small>` : ''}<span class="grow"></span>${iconButton('find-open', 'search', L('이 탭에서 찾기 (Ctrl+F)', 'Find in this tab (Ctrl+F)'), { cls: finding ? 'active' : '' })}`;
  $('#side-pane .side-rail').innerHTML = `${fold}<span class="rail-line"></span>${RIGHT().map(([id, g, n]) => `<button type="button" class="rail-button ${open && id === t ? 'active' : ''}" data-tab="${id}" title="${e(n)}" aria-label="${e(n)}" aria-pressed="${open && id === t}">${icon(g)}</button>`).join('')}`;
}
let shown = '';
let finder = null; let finding = false; // the find row of the right panel
function markFound(keep = true) {
  if (!finder) return;
  const text = finding && rightShown() ? $('.panel-find input').value : '';
  finder.find(text, { keep });
  $('.find-count').textContent = text.trim() ? `${finder.at}/${finder.count}` : '';
}
function openFind(on = true) {
  finding = on;
  $('.panel-find').hidden = !on;
  drawRightHead(); markFound();
  if (on) { const box = $('.panel-find input'); box.focus(); box.select(); }
}
/** Ctrl+F while the pointer's or keyboard's place is in a panel: that panel's own field. */
export function searchPanel() {
  if (!visible()) return false;
  const at = document.activeElement;
  if (at?.closest('#side-pane') && rightShown()) { openFind(); return true; }
  if (at?.closest('#bottom-pane') && s().bottomOpen) { const box = $('#bottom-pane .tab-search input'); box.focus(); box.select(); return true; }
  return false;
}
export async function refreshRight() {
  if (!visible()) return;
  drawRightHead();
  if (!rightShown()) return;
  const body = $('#side-pane .panel-body');
  const list = chosen();
  const one = list.length === 1 ? list[0] : null;
  const ai = s().rightTab === 'ai';
  $('.ai-ask').hidden = !ai || !aiInUse() || !ctx.data;
  const draw = () => { setTimeout(markFound); body.innerHTML = ai ? aiHtml(one) : one ? detailsHtml(one) : list.length ? severalHtml(list) : ctx.data ? scanHtml(ctx.data.scan) : `<p class="panel-quiet">${L('검사 결과를 열고 발견 항목을 고르면 의미와 고치는 방법이 나옵니다.', 'Open a result and choose a finding: what it means and how to fix it appear here.')}</p>`; };
  const what = `${s().rightTab}:${ctx.data?.scan.id}:${list.map((f) => f.id).join()}`;
  const top = what === shown ? body.scrollTop : 0;
  shown = what;
  draw();
  body.scrollTop = top;
  try {
    if (ai) { if (aiInUse()) await loadNotes(one); } else await standardNames();
    if (what === shown && (one || ai)) { draw(); body.scrollTop = top; }
  } catch (error) { console.warn(error); }
}

// ───────────────────────── the bottom panel

const tab = (id, on, glyph, name, n = 0) => `<button type="button" role="tab" class="pane-tab ${on ? 'on' : ''}" data-tab="${id}" aria-selected="${on}">${icon(glyph)}<span>${e(name)}</span>${n ? `<b>${count(n)}</b>` : ''}</button>`;
const BOTTOM = () => [['progress', 'hourglass', L('진행', 'Progress')], ['history', 'history', L('검사 이력', 'History')], ['log', 'list', L('활동 기록', 'Activity')]];
const running = () => ctx.state.scans.filter((x) => x.state === 'running');
function drawBottomTabs() {
  // The field for searching stays as it is: somebody may be typing in it.
  const head = $('#bottom-pane .panel-head');
  if (!head) return;
  const open = s().bottomOpen; const t = s().bottomTab;
  head.querySelector('.tab-search').hidden = !open;
  const field = head.querySelector('.tab-search input');
  if (field.value.trim() !== wanted[t]) field.value = wanted[t];
  head.querySelector('.tabs-part').innerHTML = BOTTOM().map(([id, glyph, name]) => tab(id, open && t === id, glyph, name, id === 'progress' ? running().length : 0)).join('');
  head.querySelector('.acts-part').innerHTML = `${t === 'log' ? iconButton('clear-log', 'trash', L('기록 지우기', 'Clear the log'), { disabled: !log.length }) : t === 'progress' ? iconButton('stop-all', 'stop', L('모든 검사 중지', 'Stop every check'), { disabled: !running().length }) : ''}${iconButton('fold-bottom', 'panelDown', open ? L('아래 창 접기', 'Hide the bottom panel') : L('아래 창 펴기', 'Show the bottom panel'), { cls: 'panel-fold' })}`;
}
const progressHtml = (x) => {
  const p = runningOf(x.id) ?? { step: '', done: 0, total: 0, found: 0 };
  const part = p.total ? Math.min(100, (p.done * 100) / p.total) : 0;
  return `<div class="progress-row" data-row-id="${x.id}">${icon(KIND_ICONS[x.kind])}<b class="ellipsis">${e(x.name)}</b><span class="step ellipsis">${e(stepName(p.step))}</span><span class="bar ${p.total ? '' : 'waiting'}" role="progressbar" aria-valuenow="${Math.round(part)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${part}%"></i></span><span class="num">${p.total ? `${count(p.done)} / ${count(p.total)}` : ''}</span><span class="num">${L(`발견 ${count(p.found)}`, `${count(p.found)} found`)}</span><time data-since="${x.started}">${e(duration(Date.now() - x.started))}</time>${iconButton(`stop:${x.id}`, 'stop', L('중지', 'Stop'))}</div>`;
};
/** What is written in the search field of each tab at the bottom. */
const wanted = { progress: '', history: '', log: '' };
const hit = (tab, text) => { const t = text.toLowerCase(); return wanted[tab].toLowerCase().split(/\s+/).every((w) => t.includes(w)); };
const nothing = () => `<p class="panel-quiet">${L('찾는 내용이 없습니다.', 'Nothing matches.')}</p>`;
let columns = null;
const FIRST = { sort: 'start', down: true };
const worst = (c = {}) => ['critical', 'high', 'medium', 'low'].reduce((n, k) => n * 1e4 + (c[k] ?? 0), 0);
const historyValue = { target: (x) => x.name, kind: (x) => kindName(x.kind), start: (x) => x.started, state: (x) => scanState(x.state), took: (x) => (x.ended ? x.ended - x.started : -1), score: (x) => (x.state === 'running' ? -1 : x.score ?? -1), found: (x) => worst(x.counts) };
function drawBottom() {
  if (!$('#bottom-pane')) return;
  drawBottomTabs();
  if (!s().bottomOpen) return;
  const body = $('#bottom-pane .panel-body');
  const [top, left] = [body.scrollTop, body.scrollLeft];
  const t = s().bottomTab;
  if (t === 'progress') {
    const all = running();
    const now = all.filter((x) => hit(t, `${x.name} ${kindName(x.kind)}`));
    body.innerHTML = all.length ? now.map(progressHtml).join('') || nothing() : `<div class="panel-none"><p class="panel-quiet">${L('지금 하고 있는 검사가 없습니다.', 'Nothing is being checked.')}</p>${textButton('scan', 'scan', L('고른 대상 검사', 'Check the chosen target'))}</div>`;
  } else if (t === 'history') {
    const order = orderOf('history', FIRST);
    const rows = sorted(ctx.state.scans.filter((x) => hit(t, `${x.name} ${kindName(x.kind)} ${listDate(x.started)} ${scanState(x.state)}`)), historyValue, order).slice(0, 300).map((x) => `<tr data-row-id="${x.id}" class="${ctx.data?.scan.id === x.id ? 'on' : ''}"><td>${icon(KIND_ICONS[x.kind])}<b>${e(x.name)}</b></td><td class="muted h-more">${e(kindName(x.kind))}</td><td>${e(listDate(x.started))}</td><td title="${e(x.error ? ctx.errorText(x.error) : '')}">${icon(SCAN_ICONS[x.state] ?? 'dot', x.state === 'running' ? 'icon spin' : 'icon')}${e(scanState(x.state))}</td><td class="muted h-more">${x.ended ? e(duration(x.ended - x.started)) : ''}</td><td>${x.state === 'running' ? '' : scoreHtml(x.score)}</td><td>${countsGrid(x.counts)}</td><td class="acts">${iconButton(`report:${x.id}`, 'exportReport', L('보고서 저장…', 'Save a report…'), { disabled: x.state === 'running' })}${iconButton(`delete:${x.id}`, 'trash', L('삭제', 'Delete'), { disabled: x.state === 'running' })}</td>${restCell}</tr>`).join('');
    body.innerHTML = rows ? `<table class="pane-table history-table"><thead><tr>${[['target', L('대상', 'Target')], ['kind', L('종류', 'Kind'), 'h-kind h-more'], ['start', L('시작', 'Started'), 'h-start'], ['state', L('상태', 'State'), 'h-state'], ['took', L('걸린 시간', 'Took'), 'h-took h-more'], ['score', L('점수', 'Score'), 'h-score'], ['found', L('발견', 'Found'), 'h-found'], ['acts', '', 'h-acts']].map(([id, name, cls]) => headHtml(id, name, order, { cls })).join('')}${restHead}</tr></thead><tbody>${rows}</tbody></table>` : ctx.state.scans.length ? nothing() : `<p class="panel-quiet">${L('아직 검사한 적이 없습니다.', 'Nothing has been checked yet.')}</p>`;
  } else {
    const lines = log.map((x, i) => (hit(t, `${x.text} ${fullTime(x.at)}`) ? `<div class="log-line ${x.kind}" data-line="${i}">${icon(KINDS[x.kind] ?? 'info')}<time>${e(dateText(x.at, { hour: '2-digit', minute: '2-digit', second: '2-digit' }))}</time><span>${e(x.text)}</span></div>` : '')).join('');
    body.innerHTML = log.length ? lines || nothing() : `<p class="panel-quiet">${L('아직 기록이 없습니다. 검사의 시작과 끝, 바꾼 것과 문제가 시간순으로 쌓입니다.', 'Nothing yet. Checks, changes and problems are listed here.')}</p>`;
  }
  columns?.apply();
  body.scrollTop = top; body.scrollLeft = left;
}
/** Only the numbers of one running check. */
export function drawProgress(p) {
  if (!visible() || !s().bottomOpen || s().bottomTab !== 'progress') return;
  const row = $(`#bottom-pane [data-row-id="${p.scanId}"]`);
  const x = scanOf(p.scanId);
  if (row && x) row.outerHTML = progressHtml(x); else drawBottom();
}

// ───────────────────────── both

export function layout() {
  if (!$('.main-work')) return;
  const left = $('#left-pane');
  left.style.width = `${s().leftWidth}px`;
  left.hidden = !s().leftOpen;
  $('.left-split').hidden = !s().leftOpen;
  const thin = narrow();
  const side = $('#side-pane');
  const bottom = $('#bottom-pane');
  const open = rightShown();
  const changed = side.classList.contains('folded') === open;
  side.classList.toggle('folded', !open);
  side.classList.toggle('over', open && thin);
  $('.main-work').classList.toggle('side-over', open && thin);
  side.style.setProperty('--content', `${s().rightWidth}px`);
  if (changed) { drawRightHead(); ctx.selectionChanged?.(); }
  bottom.classList.toggle('folded', !s().bottomOpen);
  bottom.style.height = !s().bottomOpen ? '' : `${Math.max(100, Math.min(s().bottomHeight, $('.main-mid').clientHeight - 220))}px`;
}
/** The screen, the settings or the engine's data changed. */
let timer = 0;
export function refreshPanels() { clearTimeout(timer); timer = setTimeout(() => { layout(); refreshRight(); drawBottom(); }, 40); }
export function selectionChanged() { clearTimeout(selectionChanged.timer); selectionChanged.timer = setTimeout(refreshRight, 30); }

const send = attempt(async () => {
  const box = $('.ai-ask textarea');
  const text = box.value.trim();
  if (!text) return;
  box.value = '';
  const list = chosen();
  try { if (await talkTo(list.length === 1 ? list[0] : null, text) === false) box.value = text; } catch (error) { box.value = text; throw error; }
});
const showAt = () => { $('.find-count').textContent = finder.count ? `${finder.at}/${finder.count}` : ''; };
const onSide = attempt(async (event) => {
  const t = event.target;
  const name = t.closest('[data-tab]')?.dataset.tab;
  if (name) { showRight(name); return; }
  switch (t.closest('[data-act]')?.dataset.act) {
    case 'fold-side': toggleRight(); break;
    case 'find-open': openFind(!finding); break;
    case 'find-back': finder.step(-1); showAt(); break;
    case 'find-next': finder.step(1); showAt(); break;
    case 'send': await send(); break;
    case 'explain': case 'weigh': await ask(t.closest('[data-act]').dataset.act, chosen()[0]); break;
    case 'summary': await summary(); break;
    case 'ai-pick': ctx.run(ctx.state.ai.list.length ? 'aiMenu' : 'aiSettings'); break;
    default:
  }
});
const onBottom = attempt(async (event) => {
  const name = event.target.closest('[data-tab]')?.dataset.tab;
  if (name) { ctx.updateSettings({ bottomTab: name, bottomOpen: true }, { quiet: true }); layout(); drawBottom(); return; }
  const [what, id] = (event.target.closest('[data-act]')?.dataset.act ?? '').split(':');
  if (what === 'fold-bottom') ctx.updateSettings({ bottomOpen: !s().bottomOpen });
  else if (what === 'scan') ctx.run('scan');
  else if (what === 'stop-all') await act.stopScan(0);
  else if (what === 'stop') await act.stopScan(Number(id));
  else if (what === 'report') await act.saveReport(scanOf(Number(id)));
  else if (what === 'delete') await act.deleteScans([scanOf(Number(id))]);
  else if (what === 'clear-log') { log.length = 0; drawBottom(); } else { const row = event.target.closest('tr[data-row-id], .progress-row')?.dataset.rowId; if (row) await ctx.openScan(Number(row)); }
});

/** The right button in a panel: what is under the pointer first, then the panel itself. */
export function panelMenu(target, commands) {
  if (target.closest('#side-pane')) {
    const list = chosen();
    const text = String(getSelection() ?? '');
    const go = (name) => () => showRight(name);
    return [...(text ? [{ label: L('복사', 'Copy'), icon: 'copy', run: () => clipboardWrite(text) }, 'sep'] : []), ...(list.length ? [...act.findingItems(list), 'sep'] : ctx.data ? [...act.scanItems(ctx.data.scan), 'sep'] : []),
      ...RIGHT().map(([id, glyph, name]) => ({ label: name, icon: glyph, checked: rightShown() && s().rightTab === id, run: go(id) })), ...commands(['rightPanel'])];
  }
  const own = [];
  const row = target.closest('[data-row-id]')?.dataset.rowId;
  if (row) own.push(...act.scanItems(scanOf(Number(row))));
  if (s().bottomTab === 'log' && s().bottomOpen && !target.closest('.panel-head')) {
    const one = log[Number(target.closest('[data-line]')?.dataset.line ?? -1)];
    const line = (x) => `${fullTime(x.at)}  ${x.text}`;
    own.push({ label: L('이 줄 복사', 'Copy this line'), icon: 'copy', disabled: !one, run: () => clipboardWrite(line(one)) }, { label: L('모두 복사', 'Copy all'), icon: 'paste', disabled: !log.length, run: () => clipboardWrite(log.map(line).join('\n')) }, { label: L('기록 지우기', 'Clear the log'), icon: 'trash', danger: true, disabled: !log.length, run: () => { log.length = 0; drawBottom(); } });
  }
  if (!own.length) own.push(...commands(['scan', 'scanAll', 'stop']));
  return [...own, 'sep', ...BOTTOM().map(([name, glyph, label]) => ({ label, icon: glyph, checked: s().bottomOpen && s().bottomTab === name, run: () => $(`#bottom-pane [data-tab="${name}"]`)?.click() })), ...commands(['bottomPanel'])];
}

let clock = 0;
/** Takes over the panels in a freshly drawn shell. `owner`: { views }. */
export function mountPanels(main, owner) {
  host = main;
  app = owner;
  shown = '';
  const side = $('#side-pane');
  const bottom = $('#bottom-pane');
  side.addEventListener('click', onSide);
  wireDetails(side.querySelector('.panel-body'), chosen);
  side.querySelector('.ai-ask').addEventListener('submit', (event) => { event.preventDefault(); send(); });
  side.querySelector('.ai-ask textarea').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); send(); } });
  bottom.addEventListener('click', onBottom);
  finder = createFinder(side.querySelector('.panel-body')); finding = false;
  const find = side.querySelector('.panel-find input');
  find.addEventListener('input', () => markFound(false));
  find.addEventListener('keydown', (event) => { if (event.isComposing) return; if (event.key === 'Enter') { event.preventDefault(); finder.step(event.shiftKey ? -1 : 1); showAt(); } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); openFind(false); side.querySelector('.panel-body').focus(); } });
  const search = bottom.querySelector('.tab-search input');
  search.value = wanted[s().bottomTab];
  search.addEventListener('input', () => { wanted[s().bottomTab] = search.value.trim(); drawBottom(); });
  search.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); search.value = ''; wanted[s().bottomTab] = ''; drawBottom(); bottom.querySelector('.panel-body').focus(); } });
  columns = wireColumns(bottom.querySelector('.panel-body'), { list: 'history', rows: '.history-table tbody tr', first: { target: 200, kind: 104, start: 146, state: 92, took: 88, score: 78, found: 118, acts: 63 }, onSort: (id) => { sortBy('history', id, FIRST, ['start', 'found', 'took']); drawBottom(); } });
  onAiChange(refreshRight);
  splitter($('.left-split'), { get: () => s().leftWidth, set: (v) => { $('#left-pane').style.width = `${v}px`; }, done: (v) => ctx.updateSettings({ leftWidth: v }, { quiet: true }), min: PANEL_MIN, max: PANEL_MAX });
  splitter(side.querySelector('.split'), { get: () => s().rightWidth, set: (v) => { side.style.setProperty('--content', `${v}px`); }, done: (v) => ctx.updateSettings({ rightWidth: v }, { quiet: true }), min: PANEL_MIN, max: PANEL_MAX, inverse: true });
  splitter(bottom.querySelector('.split'), { get: () => bottom.offsetHeight, set: (v) => { bottom.style.height = `${v}px`; }, done: (v) => ctx.updateSettings({ bottomHeight: v }, { quiet: true }), min: 100, max: () => $('.main-mid').clientHeight - 220, vertical: true, inverse: true });
  new ResizeObserver(() => requestAnimationFrame(() => { if (!side.isConnected) return; const was = !side.classList.contains('folded'); layout(); if (rightShown() && !was) refreshRight(); })).observe($('.main-work'));
  drawRightHead();
  drawBottom();
  clearInterval(clock);
  clock = setInterval(() => { for (const el of host?.querySelectorAll('[data-since]') ?? []) el.textContent = duration(Date.now() - Number(el.dataset.since)); }, 1000);
}
