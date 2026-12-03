// Eyedropper (fill, line and text colours; the EyeDropper API where the browser has it, else a
// sample of the rendered slide) and the Format Painter (click: apply once, double-click: keep
// applying until Esc; works for whole objects and for selected text).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { deepClone } from '../core/util.js';
import { findElement } from '../core/model.js';
import { setRunProps, setParaProps } from '../render/text.js';
import { toast } from './dialogs.js';
import { canvas } from './canvas.js';
import * as ops from './ops.js';
import { applyRunProps } from './textDialogs.js';

// ── eyedropper ──
const toHex = (r, g, b) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
let sampling = null;   // { done(hex|null), cleanup }

/** Pick a colour from the screen. win: the window the request came from (dialog windows). */
export async function pickScreenColor(win = window) {
  if (win.EyeDropper && !globalThis.__msmForceSampleEyedropper) {
    try {
      const r = await new win.EyeDropper().open();
      return (r?.sRGBHex || '').toLowerCase() || null;
    } catch (e) { if (e?.name === 'AbortError') return null; }
  }
  return sampleSlideColor();
}

/** Fallback: click on the slide; the colour comes from the rendered slide picture. */
export async function sampleSlideColor() {
  if (!store.doc || !canvas.slideEl) return null;
  sampling?.cleanup(null);
  const { slideToCanvas } = await import('../io/rasterize.js');
  const d = store.doc;
  const cv = await slideToCanvas(store.slide, d, (id) => store.media.get(id), d.size.w, { background: null });
  const g = cv.getContext('2d', { willReadFrequently: true });
  const bg = getComputedStyle(canvas.slideEl).backgroundColor;
  return new Promise((resolve) => {
    const scroll = canvas.scroll;
    const loupe = document.createElement('div');
    loupe.className = 'eyedrop-loupe';
    document.body.appendChild(loupe);
    const colorAt = (ev) => {
      const p = canvas.toSlide(ev);
      if (p.x < 0 || p.y < 0 || p.x >= d.size.w || p.y >= d.size.h) return null;
      const px = g.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data;
      if (px[3] < 8) { const m = /rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(bg); return m ? toHex(+m[1], +m[2], +m[3]) : '#ffffff'; }
      // over a transparent pixel the slide background shows through
      return toHex(px[0], px[1], px[2]);
    };
    const move = (ev) => {
      const c = colorAt(ev);
      loupe.style.display = c ? 'flex' : 'none';
      if (!c) return;
      loupe.style.left = `${ev.clientX + 18}px`; loupe.style.top = `${ev.clientY + 18}px`;
      loupe.innerHTML = `<i style="background:${c}"></i><span>${c}</span>`;
    };
    const down = (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation();
      const c = colorAt(ev);
      cleanup(c);
    };
    const key = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cleanup(null); } };
    function cleanup(v) {
      scroll.removeEventListener('pointermove', move, true);
      scroll.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
      scroll.classList.remove('eyedropping');
      loupe.remove();
      sampling = null;
      resolve(v);
    }
    sampling = { cleanup };
    scroll.classList.add('eyedropping');
    scroll.addEventListener('pointermove', move, true);
    scroll.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    toast(t('tx.eyedropHint'));
  });
}
export const eyedropperActive = () => !!sampling;

/** Eyedropper commands: target 'fill' | 'line' | 'text'. */
export async function eyedropper(target) {
  const ids = [...store.selection];
  const editing = canvas.editing;
  const c = await pickScreenColor();
  if (!c) return null;
  if (target === 'text') {
    if (editing && canvas.editing) applyRunProps({ color: c }, t('tx.eyedropText'));
    else { store.select(ids); ops.formatText({ color: c }, t('tx.eyedropText')); }
  } else {
    store.select(ids);
    ops.updateSel(t(target === 'fill' ? 'tx.eyedropFill' : 'tx.eyedropLine'), (x) => {
      if (target === 'fill' && x.fill !== undefined) x.fill = { type: 'solid', color: c };
      if (target === 'line' && x.line !== undefined) x.line = { ...(x.line || {}), color: c, width: Math.max(1, x.line?.width || 0) };
      if (target === 'fill' && x.type === 'icon') x.color = c;
    });
  }
  return c;
}

// ── format painter ──
export const painter = { style: null, sticky: false, since: 0 };
const SHAPE_KEYS = ['fill', 'line', 'shadow', 'glow', 'softEdge', 'reflection', 'format3d', 'rot3d', 'opacity'];
const TB_KEYS = ['vAlign', 'inset', 'autofit', 'wrap', 'columns', 'colGap', 'dir', 'warp', 'reflection', 'format3d', 'rot3d'];
const PARA_KEYS = ['align', 'lineHeight', 'lineExact', 'spaceBefore', 'spaceAfter', 'marL', 'indent', 'tabs', 'bullet'];

/** The formatting under the caret / of the selected object. */
export function captureStyle() {
  const ed = canvas.editing;
  const e = store.selected()[0];
  if (!e) return null;
  const style = { shape: {}, tb: null, run: null, para: null };
  for (const k of SHAPE_KEYS) if (e[k] !== undefined) style.shape[k] = deepClone(e[k]);
  if (e.type === 'equation') style.shape.color = e.color;
  if (e.text) {
    style.tb = {};
    for (const k of TB_KEYS) if (e.text[k] !== undefined) style.tb[k] = deepClone(e.text[k]);
    let run = e.text.paragraphs?.[0]?.runs?.[0] || {};
    let para = e.text.paragraphs?.[0] || {};
    if (ed) {
      const s = ed.el.ownerDocument.getSelection();
      let n = s?.anchorNode;
      if (n && n.nodeType === 3) n = n.parentElement;
      const span = n?.closest?.('[data-r]');
      if (span) { try { run = JSON.parse(span.dataset.r); } catch { /* */ } }
      const tp = n?.closest?.('.tp');
      if (tp) { try { para = { ...para, ...JSON.parse(tp.dataset.p || '{}') }; } catch { /* */ } }
    }
    const { text, link, ...rp } = run;
    void text; void link;
    style.run = deepClone(rp);
    style.para = {};
    for (const k of PARA_KEYS) if (para[k] !== undefined) style.para[k] = deepClone(para[k]);
  }
  return style;
}
const RUN_RESET = { b: null, i: null, u: null, s: null, font: null, size: null, color: null, highlight: null, baseline: null, spacing: null, caps: null, smallCaps: null, shadow: null, outline: null, glow: null, fill: null, uColor: null, baselineOffset: null };

/** Apply a captured style to an element (whole object) — mutates. */
export function applyStyleTo(x, style) {
  for (const [k, v] of Object.entries(style.shape)) {
    if (k === 'color') { if (x.type === 'equation' || x.type === 'icon') x.color = v; continue; }
    if ((k === 'fill' || k === 'line') && x[k] === undefined) continue;
    x[k] = deepClone(v);
  }
  for (const k of SHAPE_KEYS) if (!(k in style.shape) && k !== 'fill' && k !== 'line' && k !== 'opacity') delete x[k];
  const bodies = x.text ? [x.text] : x.type === 'table' ? x.rows.flatMap((r) => r.cells.map((c) => c.text)) : [];
  for (const tb of bodies) {
    if (style.run) setRunProps(tb, { ...RUN_RESET, ...style.run });
    if (style.para) { const { bullet, ...pp } = style.para; setParaProps(tb, { ...pp, bullet: bullet ?? null }); }
    if (style.tb && x.text === tb) for (const k of TB_KEYS) { if (style.tb[k] !== undefined) tb[k] = deepClone(style.tb[k]); else if (['warp', 'reflection', 'format3d', 'rot3d', 'dir'].includes(k)) delete tb[k]; }
  }
  if (x.type === 'equation' && style.run?.color) x.color = style.run.color;
}

export function startPainter() {
  const now = Date.now();
  if (painter.style) {
    // a second click right after the first one (a double-click) keeps the painter on
    if (!painter.sticky && now - painter.since < 450) { painter.sticky = true; setCursor(); toast(t('tx.painterSticky')); return; }
    stopPainter(); return;
  }
  const st = captureStyle();
  if (!st) { toast(t('tx.painterNeedSel')); return; }
  painter.style = st; painter.sticky = false; painter.since = now;
  setCursor();
  toast(t('tx.painterHint'));
}
export function startPainterSticky() { if (!painter.style) startPainter(); if (painter.style) { painter.sticky = true; setCursor(); } }
export function stopPainter() {
  painter.style = null; painter.sticky = false;
  setCursor();
  document.querySelector('#toolbar [data-cmd="formatPainter"]')?.classList.remove('active');
}
export const painterActive = () => !!painter.style;
function setCursor() {
  canvas.scroll?.classList.toggle('painting', !!painter.style);
  document.querySelector('#toolbar [data-cmd="formatPainter"]')?.classList.toggle('active', !!painter.style);
}

/** Pointer-down on the canvas while painting (capture phase, before the canvas). */
function onCanvasDown(ev) {
  if (!painter.style || ev.button !== 0) return;
  // selecting text inside the object being edited: apply to that text on mouse-up
  if (canvas.editing && canvas.editing.el.contains(ev.target)) {
    const ed = canvas.editing;
    const up = () => {
      ed.el.ownerDocument.removeEventListener('pointerup', up, true);
      setTimeout(() => {
        if (!canvas.editing || canvas.editing !== ed) return;
        const s = ed.el.ownerDocument.getSelection();
        if (!s.rangeCount || s.getRangeAt(0).collapsed) {
          // a click: the word under the caret
          try { s.modify('move', 'backward', 'word'); s.modify('extend', 'forward', 'word'); } catch { /* */ }
        }
        applyRunProps({ ...RUN_RESET, ...(painter.style.run || {}) }, t('tx.formatPainter'));
        if (!painter.sticky) stopPainter();
      }, 0);
    };
    ed.el.ownerDocument.addEventListener('pointerup', up, true);
    return;
  }
  const node = ev.target.closest?.('.slide-layer .el[data-id]');
  if (!node) return;
  const f = findElement(store.slide, node.closest('.slide-layer > .el')?.dataset.id || node.dataset.id);
  if (!f || f.el.locked) return;
  ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation();
  const style = painter.style;
  ops.updateEl(f.el.id, t('tx.formatPainter'), (x) => applyStyleTo(x, style));
  store.select([f.el.id]);
  if (!painter.sticky) stopPainter();
}

export function initColorTools() {
  canvas.scroll.addEventListener('pointerdown', onCanvasDown, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && painter.style) { e.preventDefault(); e.stopImmediatePropagation(); stopPainter(); }
  }, true);
  store.on('doc', () => stopPainter());
}
