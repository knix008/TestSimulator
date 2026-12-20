// The word processor's drawing modes: ink on the pages (ui/ink.js) and Draw table (tabledraw.js). Each
// lays a transparent surface over the pages and a floating bar with its tools at the top; Esc or Done
// ends it, the wheel still scrolls. One mode is on at a time.
import { inkSurface, inkBar, inkState, inkBox, inkPng, inkData, eraseStrokes } from '../ui/ink.js';
import { readInk } from '../ui/inktext.js';
import { setPlacement } from './placement.js';
import { planOf, applyPlan, splitAlong, borderAt, styleBorder, eraseBorder, drawnTable } from './tabledraw.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const PT = 4 / 3;
const round = (v) => Math.round(v * 100) / 100;
const ANCHORS = 'p, li, h1, h2, h3, h4, h5, h6, pre';

/** A surface over the visible pages of `view`; ready to hold a canvas or lines. */
function overlay(view, name) {
  const el = document.createElement('div');
  el.className = `mode-surface ${name}`;
  const fit = () => { el.style.width = `${view.el.clientWidth}px`; el.style.height = `${view.el.clientHeight}px`; };
  view.el.parentElement.appendChild(el);
  const sizes = new ResizeObserver(fit);
  sizes.observe(view.el);
  fit();
  el.addEventListener('wheel', (event) => { if (event.ctrlKey) return; event.preventDefault(); view.el.scrollTop += event.deltaY; view.el.scrollLeft += event.deltaX; }, { passive: false });
  return { el, close() { sizes.disconnect(); el.remove(); } };
}

/** The strokes of an ink picture. */
export const inkOf = (img) => { try { const data = JSON.parse(img.dataset.graphicData || 'null'); return img.dataset.graphic === 'drawing' && data?.ink ? data : null; } catch { return null; } };

/** The paragraph a stroke at page-stack height y is kept with: the last one that begins above it. */
function anchorAt(view, y) {
  const list = view.blocks().filter((el) => view.body.contains(el) && el.offsetParent !== null);
  let best = null;
  for (const el of list) {
    const block = el.matches(ANCHORS) ? el : el.querySelector(ANCHORS);
    if (!block) continue;
    if (!best || view.yOf(block) <= y + 2) best = block;
  }
  return best ?? view.body.querySelector(ANCHORS);
}

/** Where a block's corner is in the page stack (pt): offsets of pictures placed in it count from here. */
function originOf(view, block) {
  const a = block.getBoundingClientRect();
  const s = view.stack.getBoundingClientRect();
  return { x: (a.left - s.left) / view.zoom / PT, y: (a.top - s.top) / view.zoom / PT };
}

/** Puts strokes (pt, in the page stack) into an ink picture, or takes the picture away when none are left. */
function drawInto(view, img, strokes) {
  const box = inkBox(strokes);
  if (!box) { img.remove(); return; }
  const at = originOf(view, img.closest(ANCHORS));
  img.src = inkPng(strokes, box);
  img.style.width = `${round(box[2] - box[0])}pt`;
  img.style.height = `${round(box[3] - box[1])}pt`;
  img.style.maxWidth = 'none';
  setPlacement(img, { wrap: 'front', x: box[0] - at.x, y: box[1] - at.y, dist: 0 });
  img.dataset.graphic = 'drawing';
  img.dataset.graphicData = JSON.stringify(inkData(strokes, box));
}

/** An ink picture's strokes where they are on the page now (it may have been moved or sized). */
function placedStrokes(view, img) {
  const data = inkOf(img);
  if (!data?.box) return [];
  const r = img.getBoundingClientRect();
  const s = view.stack.getBoundingClientRect();
  const k = view.zoom * PT;
  const [x0, y0, x1, y1] = data.box;
  const [sx, sy] = [r.width / k / (x1 - x0), r.height / k / (y1 - y0)];
  const [ox, oy] = [(r.left - s.left) / k, (r.top - s.top) / k];
  return data.strokes.map((q) => ({ ...q, width: q.width * (sx + sy) / 2, points: q.points.map((p) => ({ ...p, x: ox + (p.x - x0) * sx, y: oy + (p.y - y0) * sy })) }));
}

/** Adds strokes (pt in the page stack): to the ink picture `into`, or to a new one kept with the paragraph there. → the picture. */
export function addInk(view, strokes, into = null) {
  if (!strokes.length) return null;
  if (into?.isConnected && inkOf(into)) { drawInto(view, into, [...placedStrokes(view, into), ...strokes]); return into; }
  const block = anchorAt(view, inkBox(strokes)[1] * PT);
  if (!block) return null;
  const img = document.createElement('img');
  img.alt = t('ink.alt');
  block.append(img);
  drawInto(view, img, strokes);
  return img;
}

/** Rubs out ink near `at` (pt in the page stack). → whether anything changed. */
export function eraseInk(view, at, radius, mode) {
  let changed = false;
  for (const img of view.body.querySelectorAll('img[data-graphic="drawing"]')) {
    if (!inkOf(img)) continue;
    const left = eraseStrokes(placedStrokes(view, img), at, radius, mode);
    if (!left) continue;
    drawInto(view, img, left);
    changed = true;
  }
  return changed;
}

/** Every ink picture in the text. */
export const inkPictures = (view) => [...view.body.querySelectorAll('img[data-graphic="drawing"]')].filter(inkOf);

/** A new paragraph like `block` for a line of text. */
function lineLike(block, text) {
  const el = document.createElement(block?.matches('li') ? 'li' : 'p');
  if (block?.matches('p, li')) { el.className = block.className; el.style.cssText = block.style.cssText; el.style.breakBefore = ''; }
  el.textContent = text;
  return el;
}

/**
 * Handwriting to text: reads the ink pictures and puts their lines in the text as paragraphs where they were
 * written. edit(fn): one undo step. What is not writing stays a drawing. → how many lines were read.
 */
export async function inkToText(view, pictures, edit) {
  const from = pictures.flatMap((img) => placedStrokes(view, img).map((s) => ({ img, s })));
  const groups = await readInk(from.map((f) => f.s));
  if (!groups.length) return 0;
  edit(() => {
    const taken = new Set(groups.flatMap((g) => g.strokes));
    const places = groups.map((g) => ({ g, block: anchorAt(view, g.box[1] * PT) }));
    for (const img of pictures) {
      const mine = from.filter((f) => f.img === img).map((f) => f.s);
      const left = mine.filter((s) => !taken.has(s));
      if (left.length < mine.length && img.isConnected) drawInto(view, img, left);
    }
    const ends = new Map();
    for (const { g, block } of places) {
      const lines = g.lines.map((text) => lineLike(block, text));
      if (!block) view.body.append(...lines);
      else if (!ends.has(block) && !block.textContent.trim() && !block.querySelector('img, .shape, .math, .field')) { block.textContent = lines.shift().textContent; block.after(...lines); } else (ends.get(block) ?? block).after(...lines);
      if (block) ends.set(block, lines[lines.length - 1] ?? block);
    }
    return true;
  });
  return groups.reduce((n, g) => n + g.lines.length, 0);
}

const ink = inkState();

/**
 * The modes of the word processor. ctx: view(), edit(label, fn) (one undo step), onChange() (the toolbar),
 * toText() (handwriting to text).
 * → { start(kind), stop(), active() }
 */
export function pageModes(ctx) {
  let mode = null;
  const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stop(); } };

  function stop() {
    if (!mode) return false;
    const m = mode;
    mode = null;
    document.removeEventListener('keydown', onKey, true);
    m.close();
    ctx.onChange?.();
    return true;
  }

  function start(kind) {
    const was = mode?.kind;
    stop();
    if (was === kind) return false;
    const view = ctx.view();
    if (!view) return false;
    view.selectObject(null);
    mode = { kind, view, ...(kind === 'ink' ? startInk(view) : startTable(view, kind)) };
    document.addEventListener('keydown', onKey, true);
    ctx.onChange?.();
    return true;
  }

  function startInk(view) {
    const layer = overlay(view, 'ink');
    // Strokes one after another go into one picture, while they are on the same page.
    let last = null;
    let erased = false;
    const toPoint = (event) => { const p = view.pointToStack(event); return { x: p.x / PT, y: p.y / PT }; };
    const surface = inkSurface(layer.el, {
      tool: () => ink,
      toPoint,
      toScreen: (p) => { const s = view.stack.getBoundingClientRect(); const o = layer.el.getBoundingClientRect(); return { x: s.left - o.left + p.x * PT * view.zoom, y: s.top - o.top + p.y * PT * view.zoom }; },
      scale: () => PT * view.zoom,
      onStroke: (stroke) => {
        const page = view.pageAtY(stroke.points[0].y * PT);
        ctx.edit('ink', () => {
          const img = addInk(view, [stroke], last?.page === page ? last.img : null);
          if (!img) return false;
          last = { img, page };
          return true;
        });
      },
      onErase: (at, r) => { if (eraseInk(view, at, r, ink.erase)) erased = true; },
      onDone: () => { if (erased) { erased = false; ctx.edit('inkErase', () => true); } },
    });
    const bar = inkBar(view.el.parentElement, { state: ink, onChange: (s) => { surface.canvas.dataset.tool = s.tool; }, onDone: stop, onText: () => { last = null; ctx.toText?.(); } });
    surface.canvas.dataset.tool = ink.tool;
    return { surface, bar, close() { surface.close(); layer.close(); bar.close(); } };
  }

  // ── Draw table

  const pen = { tool: 'draw', style: 'solid', width: 0.5, color: '#000000' };
  function startTable(view, kind) {
    pen.tool = kind === 'tableErase' ? 'erase' : 'draw';
    const layer = overlay(view, 'table');
    const guide = document.createElement('div');
    guide.className = 'table-pen-guide';
    guide.hidden = true;
    layer.el.appendChild(guide);
    const bar = tableBar(view.el.parentElement);
    const tableAt = (event) => {
      const list = [...view.body.querySelectorAll('table')].filter((el) => !el.closest('.toc'));
      return list.filter((el) => { const r = el.getBoundingClientRect(); const d = 6; return event.clientX >= r.left - d && event.clientX <= r.right + d && event.clientY >= r.top - d && event.clientY <= r.bottom + d; }).pop() ?? null;
    };
    let from = null;
    layer.el.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      try { layer.el.setPointerCapture(event.pointerId); } catch { /* a test's pointer */ }
      from = { x: event.clientX, y: event.clientY, table: tableAt(event), erase: pen.tool === 'erase' };
    });
    layer.el.addEventListener('pointermove', (event) => {
      if (!from) return;
      const o = layer.el.getBoundingClientRect();
      const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
      const line = from.table && !from.erase;
      const flat = Math.abs(dx) >= Math.abs(dy);
      guide.hidden = false;
      guide.className = `table-pen-guide ${from.erase ? 'erase' : line ? 'line' : 'box'}`;
      Object.assign(guide.style, { left: `${Math.min(from.x, line && !flat ? from.x : event.clientX) - o.left}px`, top: `${Math.min(from.y, line && flat ? from.y : event.clientY) - o.top}px`, width: `${line && !flat ? 0 : Math.abs(dx)}px`, height: `${line && flat ? 0 : Math.abs(dy)}px` });
    });
    const end = (event) => {
      if (!from) return;
      const start = from;
      from = null;
      guide.hidden = true;
      if (event.type === 'pointercancel') return;
      const drag = { x0: start.x, y0: start.y, x1: event.clientX, y1: event.clientY };
      if (start.erase) erase(view, start.table ?? tableAt(event), drag, event.shiftKey);
      else if (start.table) penLine(view, start.table, drag);
      else newTable(view, drag);
    };
    layer.el.addEventListener('pointerup', end);
    layer.el.addEventListener('pointercancel', end);
    return { bar, close() { layer.close(); bar.remove(); } };
  }

  const local = (view, table, d) => { const r = table.getBoundingClientRect(); const z = view.zoom; return { x0: (d.x0 - r.left) / z, y0: (d.y0 - r.top) / z, x1: (d.x1 - r.left) / z, y1: (d.y1 - r.top) / z }; };

  /** A rectangle drawn beside the tables: a new one-cell table of that size after the block there. drag: screen px. */
  function newTable(view, drag) {
    const [w, h] = [Math.abs(drag.x1 - drag.x0) / view.zoom, Math.abs(drag.y1 - drag.y0) / view.zoom];
    if (w < 24 || h < 12) return null;
    const y = view.pointToStack({ clientX: 0, clientY: Math.min(drag.y0, drag.y1) }).y;
    const max = view.textWidth(view.body);
    let made = null;
    ctx.edit('table', (root) => {
      const holder = document.createElement('div');
      holder.innerHTML = drawnTable(Math.min(w, max), h);
      made = holder.firstChild;
      let before = null;
      for (const el of view.body.children) if (el.offsetParent !== null && view.yOf(el) + el.offsetHeight / 2 < y) before = el;
      if (before) before.after(made); else view.body.prepend(made);
      if (!made.nextElementSibling || made.nextElementSibling.matches('table, hr')) { const p = document.createElement('p'); p.innerHTML = '<br>'; made.after(p); }
      return root === view.body;
    });
    return made;
  }

  /** A line drawn in a table: along a border it draws the border, across cells it splits them. */
  function penLine(view, table, drag) {
    const d = local(view, table, drag);
    return ctx.edit('table', () => {
      const plan = planOf(table, view.zoom);
      const css = `${pen.width}pt ${pen.style} ${pen.color}`;
      const flat = Math.abs(d.x1 - d.x0) >= Math.abs(d.y1 - d.y0);
      const borders = new Map();
      const n = Math.max(1, Math.ceil(Math.hypot(d.x1 - d.x0, d.y1 - d.y0) / 6));
      for (let i = 0; i <= n; i += 1) {
        const b = borderAt(plan, flat ? d.x0 + ((d.x1 - d.x0) * i) / n : (d.x0 + d.x1) / 2, flat ? (d.y0 + d.y1) / 2 : d.y0 + ((d.y1 - d.y0) * i) / n);
        if (b && b.kind === (flat ? 'h' : 'v')) borders.set(`${plan.cells.indexOf(b.a)}:${plan.cells.indexOf(b.b)}`, b);
      }
      if (borders.size) { for (const b of borders.values()) styleBorder(b, css); return true; }
      const count = plan.cells.length;
      if (!splitAlong(plan, d)) return false;
      // The new line in the pen's style (the plain pen: the table's own line).
      if (pen.style !== 'solid' || pen.width !== 0.5 || pen.color !== '#000000') {
        const y = (d.y0 + d.y1) / 2;
        const x = (d.x0 + d.x1) / 2;
        for (const cell of plan.cells.slice(count)) {
          const b = flat ? borderAt(plan, (plan.xs[cell.c] + plan.xs[cell.c + cell.cs]) / 2, plan.ys[cell.r] ?? y) : borderAt(plan, plan.xs[cell.c] ?? x, (plan.ys[cell.r] + plan.ys[cell.r + cell.rs]) / 2);
          if (b) styleBorder(b, css);
        }
      }
      applyPlan(plan);
      return true;
    });
  }

  /** The borders under the eraser's drag go (screen px; hideOnly: the lines only, the cells stay). */
  function erase(view, table, drag, hideOnly = false) {
    if (!table) return false;
    const d = local(view, table, drag);
    return ctx.edit('table', () => {
      const plan = planOf(table, view.zoom);
      const found = new Map();
      const n = Math.max(1, Math.ceil(Math.hypot(d.x1 - d.x0, d.y1 - d.y0) / 4));
      for (let i = 0; i <= n; i += 1) {
        const b = borderAt(plan, d.x0 + ((d.x1 - d.x0) * i) / n, d.y0 + ((d.y1 - d.y0) * i) / n);
        if (b) found.set(b, [d.x0 + ((d.x1 - d.x0) * i) / n, d.y0 + ((d.y1 - d.y0) * i) / n]);
      }
      let changed = false;
      const done = new Set();
      for (const [border, [x, y]] of found) {
        // (A merge changes the plan: the border is looked up again where the eraser met it.)
        const b = borderAt(plan, x, y);
        const key = b && `${b.kind}:${b.line}:${plan.cells.indexOf(b.a)}:${plan.cells.indexOf(b.b)}`;
        if (!b || b.kind !== border.kind || done.has(key)) continue;
        done.add(key);
        eraseBorder(plan, b, hideOnly);
        changed = true;
      }
      if (changed) applyPlan(plan);
      return changed;
    });
  }

  /** The Draw table bar: pen or eraser, the line's style, width and colour. */
  function tableBar(host) {
    const bar = document.createElement('div');
    bar.className = 'mode-bar table-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', t('cmd.drawTable'));
    const select = (id, value, options, title) => `<select data-pen="${id}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${options.map(([v, label]) => `<option value="${v}" ${String(v) === String(value) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
    const draw = () => {
      bar.innerHTML = `${[['draw', 'tablePen'], ['erase', 'tableEraser']].map(([id, glyph]) => `<button type="button" class="tool-button ${pen.tool === id ? 'active' : ''}" data-pen-tool="${id}" title="${escapeHtml(t(`tablePen.${id}`))}" aria-label="${escapeHtml(t(`tablePen.${id}`))}" aria-pressed="${pen.tool === id}">${icon(glyph)}</button>`).join('')}<span class="mode-sep"></span>
        ${select('style', pen.style, ['solid', 'dashed', 'dotted', 'double'].map((s) => [s, t(`tablePen.${s}`)]), t('tablePen.style'))}
        ${select('width', pen.width, [0.5, 1, 1.5, 2.25, 3].map((w) => [w, `${w} pt`]), t('tablePen.width'))}
        <input type="color" data-pen="color" value="${pen.color}" title="${escapeHtml(t('tablePen.color'))}" aria-label="${escapeHtml(t('tablePen.color'))}"><span class="mode-sep"></span>
        <button type="button" class="mode-choice primary" data-pen-done title="${escapeHtml(t('ink.done'))}">${icon('check')}<span>${escapeHtml(t('ink.done'))}</span></button>`;
    };
    draw();
    bar.addEventListener('click', (event) => {
      const d = event.target.closest('button')?.dataset;
      if (d?.penDone !== undefined) stop();
      if (d?.penTool) { pen.tool = d.penTool; draw(); ctx.onChange?.(); }
    });
    bar.addEventListener('change', (event) => {
      const id = event.target.dataset?.pen;
      if (!id) return;
      event.stopPropagation();
      pen[id] = id === 'width' ? Number(event.target.value) : event.target.value;
      if (pen.tool !== 'draw') { pen.tool = 'draw'; draw(); }
    });
    host.appendChild(bar);
    return bar;
  }

  return { start, stop, active: () => mode?.kind ?? '', tool: () => pen.tool, ink, pen, newTable, penLine, erase, current: () => mode };
}
