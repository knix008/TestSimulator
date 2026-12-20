// Ink: strokes written with a pen, a finger or the mouse, on any page (the shared stroke engine).
//
// How to use it (word processor pages, sheets, slides):
//   import { inkSurface, inkBox, inkPng, eraseStrokes, hitStroke, inkBar } from '../ui/ink.js';
//   const surface = inkSurface(host, { tool: () => state, toPoint: (e) => ({ x, y }), onStroke, onErase, onDone });
//     host      a positioned element: a transparent canvas is laid over it and takes the pointer
//     tool()    → { tool: 'pen' | 'highlighter' | 'eraser', color, width, erase: 'stroke' | 'point' }
//     toPoint   the pointer event → the page's own units (points); they are what strokes are kept in
//     toScreen  ({ x, y }) → px in the host, and scale() → px a unit: for drawing the stroke under way
//     onStroke(stroke) after each stroke; onErase({ x, y }, radius) while the eraser moves
//   surface.close() takes the canvas away.
//   inkBar(host, { state, onChange, onDone, onText }) is the floating bar (pen, highlighter, eraser, colours,
//   widths; with onText a button that turns the writing into text: inktext.js).
//
// A stroke is { tool, color, width, points: [{ x, y, p }] } (p: the pen's pressure 0–1; none: even).
// A picture of strokes keeps its data as a drawing: { ink: true, box: [x0, y0, x1, y1], strokes } — the
// same data as the drawing canvas's, so .docx and .odt get real shapes (docscore graphics.rs).
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

export const INK_COLORS = ['#000000', '#1f4e9c', '#c00000', '#00803c', '#7030a0', '#e07a00'];
export const HIGHLIGHT_COLORS = ['#ffe600', '#7dff6b', '#6be4ff', '#ff9ad5', '#ffb35c', '#c9b6ff'];
export const INK_WIDTHS = [1, 2, 3, 5];
export const HIGHLIGHT_WIDTHS = [8, 12, 16, 24];
/** How much of the page shows through a highlighter (the core writes the same opacity). */
export const HIGHLIGHT_OPACITY = 0.45;
export const inkState = () => ({ tool: 'pen', color: INK_COLORS[0], width: 2, highlight: HIGHLIGHT_COLORS[0], highlightWidth: 12, erase: 'stroke' });

const round = (v) => Math.round(v * 100) / 100;
/** How wide a pen of `width` is at pressure p: 0.4 to 1.4 times. (The core's graphics.rs takes the same.) */
export const pressureWidth = (width, p) => (p === undefined ? width : width * (0.4 + Math.min(1, Math.max(0, p))));

/** Draws one stroke on a 2D context (its units are the stroke's). */
export function drawInk(g, s) {
  const pts = s.points;
  if (!pts?.length) return;
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = s.color;
  g.fillStyle = s.color;
  if (s.tool === 'highlighter') { g.globalAlpha *= HIGHLIGHT_OPACITY; g.lineCap = 'butt'; }
  const pressed = s.tool === 'pen' && pts.some((p) => p.p !== undefined);
  if (pts.length === 1) {
    g.beginPath();
    g.arc(pts[0].x, pts[0].y, pressureWidth(s.width, pts[0].p) / 2, 0, Math.PI * 2);
    g.fill();
  } else if (!pressed) {
    // Through the middles of the points: a smooth line.
    g.lineWidth = s.width;
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i += 1) g.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2);
    g.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    g.stroke();
  } else {
    let from = pts[0];
    for (let i = 1; i < pts.length; i += 1) {
      const last = i === pts.length - 1;
      const to = last ? pts[i] : { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 };
      g.lineWidth = pressureWidth(s.width, ((pts[i - 1].p ?? 0.5) + (pts[i].p ?? 0.5)) / 2);
      g.beginPath();
      g.moveTo(from.x, from.y);
      g.quadraticCurveTo(pts[i].x, pts[i].y, to.x, to.y);
      g.stroke();
      from = to;
    }
  }
  g.restore();
}

/** The box the strokes cover: [x0, y0, x1, y1], or null when there are none. */
export function inkBox(strokes) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of strokes) {
    const r = (s.width * 1.4) / 2 + 1;
    for (const p of s.points) { x0 = Math.min(x0, p.x - r); y0 = Math.min(y0, p.y - r); x1 = Math.max(x1, p.x + r); y1 = Math.max(y1, p.y + r); }
  }
  return x1 > x0 ? [x0, y0, x1, y1].map(round) : null;
}

/** The strokes as a transparent PNG (data URL) cut to `box`, `scale` pixels a unit. */
export function inkPng(strokes, box = inkBox(strokes), scale = 3) {
  if (!box) return '';
  const [w, h] = [box[2] - box[0], box[3] - box[1]];
  const k = Math.min(scale, 6000 / Math.max(w, h, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const g = canvas.getContext('2d');
  g.scale(canvas.width / w, canvas.height / h);
  g.translate(-box[0], -box[1]);
  for (const s of strokes) drawInk(g, s);
  return canvas.toDataURL('image/png');
}

/** The data kept with the picture (points rounded, so the file stays small). */
export const inkData = (strokes, box = inkBox(strokes)) => ({ ink: true, box, strokes: strokes.map((s) => ({ tool: s.tool, color: s.color, width: s.width, points: s.points.map((p) => ({ x: round(p.x), y: round(p.y), ...(p.p === undefined ? {} : { p: round(p.p) }) })) })) });

const segment = (p, a, b) => {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const len = dx * dx + dy * dy;
  const u = len ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy);
};
/** Whether the eraser at `at` (radius r) touches the stroke. */
export const hitStroke = (s, at, r) => (s.points.length === 1 ? Math.hypot(at.x - s.points[0].x, at.y - s.points[0].y) <= r + s.width / 2 : s.points.some((p, i) => i > 0 && segment(at, s.points[i - 1], p) <= r + s.width / 2));

/** The strokes without what the eraser touches: whole strokes, or ('point') only the part under it. null: nothing touched. */
export function eraseStrokes(strokes, at, r, mode = 'stroke') {
  if (!strokes.some((s) => hitStroke(s, at, r))) return null;
  if (mode !== 'point') return strokes.filter((s) => !hitStroke(s, at, r));
  const out = [];
  for (const s of strokes) {
    if (!hitStroke(s, at, r)) { out.push(s); continue; }
    // Long segments get points on the way, so the cut is where the eraser is.
    const dense = [];
    s.points.forEach((p, i) => {
      const a = s.points[i - 1];
      if (a) { const n = Math.min(200, Math.ceil(Math.hypot(p.x - a.x, p.y - a.y) / Math.max(0.5, r / 3))); for (let k = 1; k < n; k += 1) dense.push({ x: a.x + ((p.x - a.x) * k) / n, y: a.y + ((p.y - a.y) * k) / n, ...(p.p === undefined ? {} : { p: p.p }) }); }
      dense.push(p);
    });
    let part = [];
    const keep = () => { if (part.length > 1) out.push({ ...s, points: part }); part = []; };
    for (const p of dense) { if (Math.hypot(p.x - at.x, p.y - at.y) <= r + s.width / 2) keep(); else part.push(p); }
    keep();
  }
  return out;
}

/** A transparent canvas over `host` that turns the pointer into strokes (see the top of this file). */
export function inkSurface(host, { tool, toPoint, toScreen, scale = () => 1, onStroke, onErase, onDone }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'ink-surface';
  canvas.setAttribute('aria-label', t('ink.surface'));
  host.appendChild(canvas);
  const g = canvas.getContext('2d');
  const ratio = globalThis.devicePixelRatio || 1;
  const fit = () => {
    const [w, h] = [host.clientWidth, host.clientHeight];
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); canvas.style.width = `${w}px`; canvas.style.height = `${h}px`; }
  };
  const sizes = new ResizeObserver(fit);
  sizes.observe(host);
  fit();
  let current = null;
  const clear = () => { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); };
  const show = () => {
    clear();
    if (!current?.stroke) return;
    const k = scale();
    g.scale(ratio, ratio);
    drawInk(g, { ...current.stroke, width: current.stroke.width * k, points: current.stroke.points.map((p) => ({ ...toScreen(p), p: p.p })) });
  };
  const radius = () => (tool().erase === 'point' ? 5 : 3);
  const pointOf = (event) => { const p = toPoint(event); return event.pointerType === 'pen' && event.pressure > 0 ? { ...p, p: event.pressure } : p; };
  const down = (event) => {
    if (event.button !== 0 && event.button !== 5) return;
    event.preventDefault();
    event.stopPropagation();
    try { canvas.setPointerCapture(event.pointerId); } catch { /* a pointer made by a test */ }
    const s = tool();
    // The eraser end of a pen erases with any tool.
    const erasing = s.tool === 'eraser' || (event.buttons & 32) !== 0;
    if (erasing) { const at = toPoint(event); current = { id: event.pointerId, erasing, at }; onErase?.(at, radius()); return; }
    current = { id: event.pointerId, stroke: { tool: s.tool, color: s.tool === 'highlighter' ? s.highlight ?? s.color : s.color, width: s.tool === 'highlighter' ? s.highlightWidth ?? s.width : s.width, points: [pointOf(event)] } };
    show();
  };
  const move = (event) => {
    if (!current || event.pointerId !== current.id) return;
    event.preventDefault();
    const list = event.getCoalescedEvents?.() ?? [];
    for (const e of list.length ? list : [event]) {
      if (current.erasing) {
        // A quick move leaves gaps between the events: the way between them is erased too.
        const [a, b] = [current.at, toPoint(e)];
        const n = Math.max(1, Math.min(400, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / radius())));
        for (let i = 1; i <= n; i += 1) onErase?.({ ...b, x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }, radius());
        current.at = b;
        continue;
      }
      const p = pointOf(e);
      const last = current.stroke.points[current.stroke.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) * scale() >= 0.7) current.stroke.points.push(p);
      // A highlighter runs straight along a line of text with Shift down.
      if (event.shiftKey) current.stroke.points = [current.stroke.points[0], { ...p, y: current.stroke.tool === 'highlighter' ? current.stroke.points[0].y : p.y }];
    }
    show();
  };
  const up = (event) => {
    if (!current || event.pointerId !== current.id) return;
    const done = current;
    current = null;
    clear();
    if (done.stroke) onStroke?.(done.stroke); else onDone?.();
  };
  const cancel = () => { current = null; clear(); };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  return { canvas, close() { sizes.disconnect(); canvas.remove(); } };
}

const TOOLS = [['pen', 'inkPen'], ['highlighter', 'inkHighlighter'], ['eraser', 'inkEraser']];

/** The floating bar of a drawing mode: tools, colours, widths, To text and Done. state: inkState(); onChange() after a choice. */
export function inkBar(host, { state, onChange, onDone, onText }) {
  const bar = document.createElement('div');
  bar.className = 'mode-bar ink-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', t('cmd.ink'));
  const draw = () => {
    const mark = state.tool === 'highlighter';
    const button = (attr, on, title, body, cls = 'tool-button', style = '') => `<button type="button" class="${cls} ${on ? 'active' : ''}"${style ? ` style="${style}"` : ''} ${attr} title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}" aria-pressed="${on}">${body}</button>`;
    const colors = mark ? HIGHLIGHT_COLORS : INK_COLORS;
    const widths = mark ? HIGHLIGHT_WIDTHS : INK_WIDTHS;
    const extra = state.tool === 'eraser'
      ? ['stroke', 'point'].map((id) => button(`data-ink-erase="${id}"`, state.erase === id, t(`ink.erase.${id}`), `<span>${escapeHtml(t(`ink.erase.${id}`))}</span>`, 'mode-choice')).join('')
      : `${colors.map((c) => button(`data-ink-color="${c}"`, (mark ? state.highlight : state.color) === c, c, '', 'mode-color', `--mode-color:${c}`)).join('')}<span class="mode-sep"></span>${widths.map((w) => button(`data-ink-width="${w}"`, (mark ? state.highlightWidth : state.width) === w, t('ink.width', { n: w }), `<i style="height:${Math.min(14, Math.max(1, mark ? w / 2 : w))}px"></i>`, 'mode-width')).join('')}`;
    bar.innerHTML = `${TOOLS.map(([id, glyph]) => button(`data-ink-tool="${id}"`, state.tool === id, t(`ink.${id}`), icon(glyph))).join('')}<span class="mode-sep"></span>${extra}<span class="mode-sep"></span>${onText ? button('data-ink-text', false, t('ink.text.hint'), `${icon('inkText')}<span>${escapeHtml(t('ink.text.bar'))}</span>`, 'mode-choice') : ''}<button type="button" class="mode-choice primary" data-ink-done title="${escapeHtml(t('ink.done'))}">${icon('check')}<span>${escapeHtml(t('ink.done'))}</span></button>`;
  };
  draw();
  bar.addEventListener('mousedown', (event) => event.preventDefault());
  bar.addEventListener('click', (event) => {
    const d = event.target.closest('button')?.dataset;
    if (!d) return;
    event.stopPropagation();
    if (d.inkDone !== undefined) { onDone?.(); return; }
    if (d.inkText !== undefined) { onText?.(); return; }
    if (d.inkTool) state.tool = d.inkTool;
    if (d.inkErase) state.erase = d.inkErase;
    if (d.inkColor) { if (state.tool === 'highlighter') state.highlight = d.inkColor; else state.color = d.inkColor; }
    if (d.inkWidth) { if (state.tool === 'highlighter') state.highlightWidth = Number(d.inkWidth); else state.width = Number(d.inkWidth); }
    draw();
    onChange?.(state);
  });
  host.appendChild(bar);
  return { el: bar, draw, close: () => bar.remove() };
}
