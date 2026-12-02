// package designfile — presenter display customisation (Keynote "Customize Presenter Display"):
// choose and arrange the panels (current slide, next slide, notes, clock, timer, ready-to-advance
// indicator, slide strip), size them, keep named layouts; Swap Displays. Loaded by presenter.html.
import { emitEvent, listenEvent, isDesktop, invoke } from '../io/platform.js';
import { icon } from '../editor/uiIcons.js';

const $ = (id) => document.getElementById(id);
const KEY = 'msm.presenterLayouts', CUR = 'msm.presenterLayout';
export const PANELS = ['current', 'next', 'notes', 'clock', 'timer', 'ready', 'strip'];
export const BUILTIN = {
  standard: { name: ['표준', 'Standard'], order: ['current', 'next', 'notes'], show: { current: true, next: true, notes: true, clock: true, timer: true, ready: true, strip: true }, sizes: { current: 1.6, next: 1, notes: 1 }, stack: true },
  notes: { name: ['노트 크게', 'Large Notes'], order: ['notes', 'current', 'next'], show: { current: true, next: true, notes: true, clock: true, timer: true, ready: true, strip: false }, sizes: { current: 1, next: 0.7, notes: 2 } },
  slides: { name: ['슬라이드만', 'Slides Only'], order: ['current', 'next'], show: { current: true, next: true, notes: false, clock: true, timer: true, ready: true, strip: true }, sizes: { current: 1.4, next: 1, notes: 1 } },
  next: { name: ['다음 슬라이드 중심', 'Next Slide Focus'], order: ['next', 'notes'], show: { current: false, next: true, notes: true, clock: true, timer: true, ready: true, strip: false }, sizes: { current: 1, next: 1.5, notes: 1 } },
};
const lang = () => document.documentElement.lang === 'en' ? 1 : 0;
const L = (ko, en) => [ko, en][lang()];
const clone = (o) => JSON.parse(JSON.stringify(o));
export function savedLayouts() { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } }
function storeLayouts(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* */ } }
export function currentLayout() {
  try { const c = JSON.parse(localStorage.getItem(CUR) || 'null'); if (c && Array.isArray(c.order)) return c; } catch { /* */ }
  return clone(BUILTIN.standard);
}
/** A layout with every field present (older or partial layouts). */
export function normalizeLayout(l) {
  const base = clone(BUILTIN.standard);
  const out = { ...base, ...(l || {}), show: { ...base.show, ...(l?.show || {}) }, sizes: { ...base.sizes, ...(l?.sizes || {}) } };
  out.stack = l ? !!l.stack : true;
  out.order = [...new Set([...(out.order || []).filter((p) => ['current', 'next', 'notes'].includes(p)), ...['current', 'next', 'notes']])];
  return out;
}

let blocks = null;
function setup() {
  if (blocks) return blocks;
  const main = $('pv-main');
  const curCol = main.querySelector('.pv-current');
  const side = main.querySelector('.pv-side');
  const nextCol = document.createElement('div'); nextCol.className = 'pv-col df-pv-next';
  const nextLabel = $('pv-next-label'), nextFrame = $('pv-next'), notesHead = side.querySelector('.pv-notes-head'), notesBox = $('pv-notes');
  nextFrame.classList.remove('small');
  nextCol.append(nextLabel, nextFrame);
  const notesCol = document.createElement('div'); notesCol.className = 'pv-col df-pv-notes';
  notesCol.append(notesHead, notesBox);
  side.remove();
  main.append(nextCol, notesCol);
  main.classList.add('df-pv-main');
  curCol.classList.add('df-pv-current');
  // ready-to-advance indicator over the current slide
  const ready = document.createElement('div');
  ready.id = 'df-ready'; ready.className = 'df-ready ready';
  curCol.insertBefore(ready, curCol.firstChild);
  blocks = { main, current: curCol, next: nextCol, notes: notesCol, ready, clock: $('pv-clock'), timer: document.querySelector('.pv-timer'), strip: $('pv-strip') };
  return blocks;
}
export function applyLayout(layout) {
  const b = setup();
  const l = normalizeLayout(layout);
  const vis = l.order.filter((p) => l.show[p]);
  // next slide and notes share a column (next above notes) when the layout stacks them and they are neighbours
  const stack = !!l.stack && l.show.next && l.show.notes && Math.abs(vis.indexOf('next') - vis.indexOf('notes')) === 1;
  const cols = vis.filter((p) => !(stack && p === 'notes'));
  const size = (p) => Math.max(0.3, (stack && p === 'next' ? Math.max(l.sizes.next, l.sizes.notes) : l.sizes[p]) || 1);
  b.main.style.gridTemplateColumns = cols.map((p) => `${size(p)}fr`).join(' ') || '1fr';
  b.main.style.gridTemplateRows = stack ? 'auto minmax(0, 1fr)' : 'minmax(0, 1fr)';
  for (const p of ['current', 'next', 'notes']) {
    b[p].hidden = !l.show[p];
    const ci = cols.indexOf(stack && p === 'notes' ? 'next' : p);
    b[p].style.gridColumn = String(ci + 1);
    b[p].style.gridRow = stack ? (p === 'next' ? '1' : p === 'notes' ? '2' : '1 / span 2') : '1';
  }
  $('pv-next')?.classList.toggle('small', stack);
  b.clock.hidden = !l.show.clock;
  if (b.timer) b.timer.hidden = !l.show.timer;
  b.ready.hidden = !l.show.ready;
  b.strip.hidden = !l.show.strip;
  $('pv').classList.toggle('df-no-strip', !l.show.strip);
  try { localStorage.setItem(CUR, JSON.stringify(l)); } catch { /* */ }
  window.dispatchEvent(new Event('resize'));
  return l;
}
function setReady(ready) {
  const r = $('df-ready');
  if (!r) return;
  r.classList.toggle('ready', !!ready);
  r.classList.toggle('busy', !ready);
  r.textContent = ready ? L('다음으로 진행 가능', 'Ready to advance') : L('진행 중…', 'Playing…');
}

function customizePanel() {
  let pane = $('df-pv-custom');
  if (pane) { pane.remove(); return; }
  const l = normalizeLayout(currentLayout());
  pane = document.createElement('div');
  pane.id = 'df-pv-custom';
  pane.className = 'df-pv-custom';
  const names = { current: L('현재 슬라이드', 'Current Slide'), next: L('다음 슬라이드', 'Next Slide'), notes: L('발표자 노트', 'Presenter Notes'), clock: L('시계', 'Clock'), timer: L('타이머', 'Timer'), ready: L('진행 표시등', 'Ready-to-Advance Indicator'), strip: L('슬라이드 목록', 'Slide Strip') };
  const draw = () => {
    pane.innerHTML = `<div class="df-pvc-head">${icon('dfPresenterLayout')}<b>${L('발표자 화면 사용자 지정', 'Customize Presenter Display')}</b><span style="flex:1"></span><button type="button" class="df-pvc-close" title="${L('닫기', 'Close')}">${icon('close')}</button></div>`;
    const list = document.createElement('div'); list.className = 'df-pvc-list';
    const rows = [...l.order, 'clock', 'timer', 'ready', 'strip'];
    for (const p of rows) {
      const arr = l.order.includes(p);
      const row = document.createElement('div'); row.className = 'df-pvc-row'; row.dataset.panel = p;
      row.innerHTML = `<label><input type="checkbox" ${l.show[p] ? 'checked' : ''} data-show="${p}"><span>${names[p]}</span></label>`
        + (arr ? `<input type="range" min="0.4" max="3" step="0.1" value="${l.sizes[p]}" data-size="${p}" title="${L('크기', 'Size')}"><button type="button" class="pv-mini" data-up="${p}" title="${L('앞으로', 'Move Earlier')}">${icon('chevronLeft')}</button><button type="button" class="pv-mini" data-down="${p}" title="${L('뒤로', 'Move Later')}">${icon('chevronRight')}</button>` : '');
      list.appendChild(row);
    }
    pane.appendChild(list);
    const stackRow = document.createElement('label'); stackRow.className = 'df-pvc-stack';
    stackRow.innerHTML = `<input type="checkbox" ${l.stack ? 'checked' : ''}><span>${L('다음 슬라이드를 노트 위에', 'Next slide above the notes')}</span>`;
    stackRow.querySelector('input').addEventListener('change', (e) => { l.stack = e.target.checked; applyLayout(l); });
    pane.appendChild(stackRow);
    const presets = document.createElement('div'); presets.className = 'df-pvc-presets';
    const saved = savedLayouts();
    const opts = [...Object.entries(BUILTIN).map(([id, x]) => `<option value="b:${id}">${x.name[lang()]}</option>`), ...Object.keys(saved).map((n) => `<option value="s:${n.replace(/"/g, '&quot;')}">${n.replace(/</g, '&lt;')}</option>`)].join('');
    presets.innerHTML = `<select class="df-pvc-pick"><option value="">${L('레이아웃 선택…', 'Choose a layout…')}</option>${opts}</select><input type="text" class="df-pvc-name" placeholder="${L('레이아웃 이름', 'Layout name')}"><button type="button" class="pv-btn df-pvc-save">${icon('save')}<span>${L('저장', 'Save')}</span></button><button type="button" class="pv-btn df-pvc-del">${icon('trash')}<span>${L('삭제', 'Delete')}</span></button>`;
    pane.appendChild(presets);
    pane.querySelector('.df-pvc-close').addEventListener('click', () => pane.remove());
    pane.querySelectorAll('[data-show]').forEach((c) => c.addEventListener('change', () => { l.show[c.dataset.show] = c.checked; applyLayout(l); }));
    pane.querySelectorAll('[data-size]').forEach((r) => r.addEventListener('input', () => { l.sizes[r.dataset.size] = Number(r.value); applyLayout(l); }));
    const move = (p, d) => { const i = l.order.indexOf(p); const j = i + d; if (j < 0 || j >= l.order.length) return; [l.order[i], l.order[j]] = [l.order[j], l.order[i]]; applyLayout(l); draw(); };
    pane.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => move(b.dataset.up, -1)));
    pane.querySelectorAll('[data-down]').forEach((b) => b.addEventListener('click', () => move(b.dataset.down, 1)));
    pane.querySelector('.df-pvc-pick').addEventListener('change', (e) => {
      const v = e.target.value;
      if (!v) return;
      const src = v.startsWith('b:') ? BUILTIN[v.slice(2)] : saved[v.slice(2)];
      if (!src) return;
      Object.assign(l, normalizeLayout(clone(src)));
      if (v.startsWith('s:')) pane.querySelector('.df-pvc-name').value = v.slice(2);
      applyLayout(l); draw();
    });
    pane.querySelector('.df-pvc-save').addEventListener('click', () => {
      const n = pane.querySelector('.df-pvc-name').value.trim();
      if (!n) { pane.querySelector('.df-pvc-name').focus(); return; }
      const all = savedLayouts(); all[n] = { ...clone(l), name: [n, n] }; storeLayouts(all); draw();
    });
    pane.querySelector('.df-pvc-del').addEventListener('click', () => {
      const n = pane.querySelector('.df-pvc-name').value.trim();
      const all = savedLayouts(); if (n && all[n]) { delete all[n]; storeLayouts(all); draw(); }
    });
    pane.addEventListener('keydown', (e) => e.stopPropagation());
  };
  draw();
  document.body.appendChild(pane);
}
export async function swapDisplays() {
  if (isDesktop) { try { await invoke('df_show_swap_displays'); } catch (e) { console.warn(e); } return; }
  emitEvent('df-swap', {});
}

function init() {
  const top = $('pv-top');
  if (!top || !$('pv-main')) return;
  const mk = (id, ic, title) => { const b = document.createElement('button'); b.type = 'button'; b.id = id; b.className = 'pv-btn'; b.innerHTML = `${icon(ic)}<span>${title}</span>`; b.title = title; return b; };
  const swap = mk('pv-swap', 'dfSwapDisplays', L('디스플레이 바꾸기', 'Swap Displays'));
  const cust = mk('pv-customize', 'dfPresenterLayout', L('사용자 지정', 'Customize'));
  swap.addEventListener('click', () => swapDisplays());
  cust.addEventListener('click', () => customizePanel());
  top.insertBefore(cust, $('pv-end'));
  top.insertBefore(swap, cust);
  applyLayout(currentLayout());
  setReady(true);
  listenEvent('show-state', (s) => { if (s) setReady(s.ready !== false); });
  listenEvent('show-load', () => setTimeout(() => { swap.querySelector('span').textContent = L('디스플레이 바꾸기', 'Swap Displays'); cust.querySelector('span').textContent = L('사용자 지정', 'Customize'); setReady(true); }, 50));
}
init();
