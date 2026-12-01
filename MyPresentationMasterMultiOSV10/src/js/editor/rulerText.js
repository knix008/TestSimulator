// Indent markers and tab stops on the horizontal ruler (PowerPoint): for the text being edited
// (or the one selected text object) the ruler shows the text column, the first-line indent (▽),
// the hanging indent (△), the left indent (▭, moves both) and the tab stops. Drag them to
// change the paragraph; click the lower half of the ruler to add a tab stop of the kind chosen
// in the ruler corner (left, center, right, decimal); drag a tab stop off the ruler to remove it.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { findElement } from '../core/model.js';
import { shapeGeometry } from '../render/shapes.js';
import { paraIndents } from '../render/text.js';
import { icon } from './uiIcons.js';
import { canvas } from './canvas.js';
import { currentPara } from './textDialogs.js';
import { paraFormat } from './commands.js';

const TAB_KINDS = ['l', 'ctr', 'r', 'dec'];
const TAB_ICON = { l: 'tabLeft', ctr: 'tabCenter', r: 'tabRight', dec: 'tabDecimal' };
export const rulerState = { kind: 'l' };

/** The text object the ruler describes: { e, left, right } in slide px, or null. */
export function rulerTarget() {
  let e = null;
  if (canvas.editing && !canvas.editing.cell) e = findElement(store.slide, canvas.editing.id)?.el;
  else { const sel = store.selected(); if (sel.length === 1 && sel[0].text) e = sel[0]; }
  if (!e || !e.text || (e.rot && Math.abs(e.rot % 360) > 0.01)) return null;
  let rect = { x: 0, y: 0, w: e.w, h: e.h };
  if (e.type === 'shape') { try { rect = shapeGeometry(e.shape || 'rect', e.w, e.h, e.adj).text || rect; } catch { /* */ } }
  const ins = e.text.inset || { l: 10, t: 6, r: 10, b: 6 };
  return { e, left: e.x + rect.x + ins.l, right: e.x + rect.x + rect.w - ins.r };
}

function layer() {
  const holder = document.getElementById('ruler-h');
  let l = holder.querySelector('.rt-layer');
  if (!l) { l = document.createElement('div'); l.className = 'rt-layer'; holder.appendChild(l); }
  return l;
}

export function drawRulerText() {
  const holder = document.getElementById('ruler-h');
  if (!holder) return;
  const l = layer();
  l.innerHTML = '';
  if (!settings.get('showRulers') || !store.doc) return;
  const tg = rulerTarget();
  if (!tg) return;
  const z = canvas.zoom;
  const origin = canvas.host.offsetLeft - canvas.scroll.scrollLeft;
  const X = (sx) => origin + sx * z;
  const p = currentPara();
  const ind = paraIndents(p, !!p.bullet, p.runs?.[0]);
  const band = document.createElement('div');
  band.className = 'rt-band';
  band.style.left = `${X(tg.left)}px`; band.style.width = `${Math.max(0, (tg.right - tg.left) * z)}px`;
  l.appendChild(band);
  const mark = (cls, x, title, data = {}) => {
    const m = document.createElement('div');
    m.className = `rt-mark ${cls}`;
    m.style.left = `${x}px`;
    m.title = title;
    Object.assign(m.dataset, data);
    l.appendChild(m);
    return m;
  };
  mark('rt-first', X(tg.left + ind.marL + ind.indent), t('tx.firstIndent'), { kind: 'first' });
  mark('rt-hang', X(tg.left + ind.marL), t('tx.hangingIndent'), { kind: 'hang' });
  mark('rt-left', X(tg.left + ind.marL), t('tx.leftIndent'), { kind: 'left' });
  for (const [i, tb] of (p.tabs || []).entries()) {
    const m = mark(`rt-tab rt-tab-${tb.align}`, X(tg.left + tb.pos), `${t('tx.tabStop')} · ${t(`tx.tab_${tb.align}`)}`, { kind: 'tab', index: String(i) });
    m.innerHTML = icon(TAB_ICON[tb.align]);
  }
}

function corner() {
  const c = document.getElementById('ruler-corner');
  if (!c) return;
  let b = c.querySelector('.rt-kind');
  if (!b) {
    b = document.createElement('button');
    b.type = 'button';
    b.className = 'rt-kind';
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => { rulerState.kind = TAB_KINDS[(TAB_KINDS.indexOf(rulerState.kind) + 1) % TAB_KINDS.length]; corner(); });
    c.appendChild(b);
  }
  b.innerHTML = icon(TAB_ICON[rulerState.kind]);
  b.title = `${t('tx.tabKind')}: ${t(`tx.tab_${rulerState.kind}`)}`;
}

function onRulerDown(e) {
  if (e.button !== 0) return;
  const tg = rulerTarget();
  if (!tg) return;
  const holder = e.currentTarget;
  const r = holder.getBoundingClientRect();
  const z = canvas.zoom;
  const origin = canvas.host.offsetLeft - canvas.scroll.scrollLeft;
  const toSlideX = (clientX) => (clientX - r.left - origin) / z;
  const m = e.target.closest?.('.rt-mark');
  const sx = toSlideX(e.clientX);
  const inBand = sx >= tg.left - 2 && sx <= tg.right + 2;
  if (!m && !(inBand && e.clientY > r.top + r.height * 0.45)) return;   // a guide drag
  e.preventDefault(); e.stopImmediatePropagation();
  const p = currentPara();
  const ind = paraIndents(p, !!p.bullet, p.runs?.[0]);
  const tabs = JSON.parse(JSON.stringify(p.tabs || []));
  let kind = m?.dataset.kind || 'newtab';
  let tabIndex = m ? Number(m.dataset.index) : -1;
  if (!m) { tabs.push({ pos: Math.round(sx - tg.left), align: rulerState.kind }); tabIndex = tabs.length - 1; kind = 'tab'; }
  const win = holder.ownerDocument.defaultView;
  const snap = (v) => (e.altKey ? v : Math.round(v));
  let state = { marL: ind.marL, indent: ind.indent, tabs, removed: false };
  const preview = () => {
    const l = layer();
    const X = (x) => origin + x * z;
    const q = (sel) => l.querySelector(sel);
    if (q('.rt-first')) q('.rt-first').style.left = `${X(tg.left + state.marL + state.indent)}px`;
    if (q('.rt-hang')) q('.rt-hang').style.left = `${X(tg.left + state.marL)}px`;
    if (q('.rt-left')) q('.rt-left').style.left = `${X(tg.left + state.marL)}px`;
    l.querySelectorAll('.rt-tab').forEach((n) => n.remove());
    state.tabs.forEach((tb, i) => {
      if (state.removed && i === tabIndex) return;
      const n = document.createElement('div');
      n.className = `rt-mark rt-tab rt-tab-${tb.align}`;
      n.style.left = `${X(tg.left + tb.pos)}px`;
      n.innerHTML = icon(TAB_ICON[tb.align]);
      l.appendChild(n);
    });
  };
  const move = (ev) => {
    const x = snap(toSlideX(ev.clientX) - tg.left);
    const maxW = tg.right - tg.left;
    if (kind === 'first') state.indent = Math.max(-state.marL, Math.min(maxW - state.marL, x - state.marL));
    else if (kind === 'hang') { const first = state.marL + state.indent; state.marL = Math.max(0, Math.min(maxW, x)); state.indent = first - state.marL; }
    else if (kind === 'left') { state.marL = Math.max(Math.max(0, -state.indent), Math.min(maxW, x)); }
    else if (kind === 'tab') { state.tabs[tabIndex].pos = Math.max(0, Math.min(maxW, x)); state.removed = Math.abs(ev.clientY - (r.top + r.height / 2)) > r.height + 18; }
    canvas.showGuides(tg.left + (kind === 'first' ? state.marL + state.indent : kind === 'tab' ? state.tabs[tabIndex].pos : state.marL), null);
    preview();
  };
  const up = () => {
    win.removeEventListener('pointermove', move);
    win.removeEventListener('pointerup', up);
    canvas.showGuides(null, null);
    if (kind === 'tab') {
      const list = state.tabs.filter((tb, i) => !(state.removed && i === tabIndex)).sort((a, b) => a.pos - b.pos);
      paraFormat({ tabs: list.length ? list : null });
    } else paraFormat({ marL: Math.round(state.marL * 10) / 10, indent: Math.round(state.indent * 10) / 10 });
    drawRulerText();
  };
  win.addEventListener('pointermove', move);
  win.addEventListener('pointerup', up);
  preview();
}

export function initRulerText() {
  const holder = document.getElementById('ruler-h');
  if (!holder) return;
  holder.addEventListener('pointerdown', onRulerDown, true);
  holder.addEventListener('mousedown', (e) => { if (canvas.editing) e.preventDefault(); }, true);
  corner();
  let pending = false;
  const later = () => { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; drawRulerText(); }); };
  store.on('selection', later); store.on('change', later); store.on('slide', later);
  canvas.on('editStart', later); canvas.on('editEnd', later);
  document.addEventListener('selectionchange', () => { if (canvas.editing) later(); });
}
