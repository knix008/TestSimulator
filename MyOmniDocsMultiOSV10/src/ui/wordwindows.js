// The word processor's drawing canvas (Insert → Drawing canvas): a sheet to draw on with the pen,
// lines, arrows, rectangles and ellipses in a colour and width; Insert gives the drawing's strokes
// (kept in the document, so it can be drawn on again) and a PNG of it (cut to what was drawn). In the
// browser a dialog in the page; on the desktop a window of its own (dialogwindow.js), like the app's
// other dialogs.
import { openDialog } from './dialog.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

export const DRAWING_SIZE = { width: 760, height: 600 };
const TOOLS = [['pen', 'pencil'], ['line', 'lineTool'], ['arrow', 'arrowEnd'], ['rect', 'rectTool'], ['ellipse', 'ellipseTool'], ['eraser', 'clearFormat']];
const COLORS = ['#000000', '#c00000', '#2f5496', '#00b050', '#ffc000', '#7030a0'];
const WIDTHS = [1, 2, 4, 8];

/** Draws one stroke (a list of points) on a 2D context. */
export function drawStroke(g, s) {
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = s.width;
  g.strokeStyle = s.tool === 'eraser' ? '#ffffff' : s.color;
  if (s.tool === 'eraser') g.lineWidth = s.width * 4;
  const [a, b] = [s.points[0], s.points[s.points.length - 1]];
  g.beginPath();
  if (s.tool === 'pen' || s.tool === 'eraser') {
    g.moveTo(a.x, a.y);
    for (const p of s.points.slice(1)) g.lineTo(p.x, p.y);
    if (s.points.length === 1) g.lineTo(a.x + 0.1, a.y);
  } else if (s.tool === 'line' || s.tool === 'arrow') {
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    if (s.tool === 'arrow') {
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const len = 8 + s.width * 3;
      for (const side of [-1, 1]) { g.moveTo(b.x, b.y); g.lineTo(b.x - len * Math.cos(angle + side * 0.45), b.y - len * Math.sin(angle + side * 0.45)); }
    }
  } else if (s.tool === 'rect') g.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  else if (s.tool === 'ellipse') g.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}

/** The box the strokes cover (plus a margin) inside width × height: [x0, y0, x1, y1], or null when nothing is drawn. */
export function drawingBox(strokes, width, height) {
  const inked = strokes.filter((s) => s.tool !== 'eraser');
  if (!inked.length) return null;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of inked) for (const p of s.points) { x0 = Math.min(x0, p.x - s.width - 12); y0 = Math.min(y0, p.y - s.width - 12); x1 = Math.max(x1, p.x + s.width + 12); y1 = Math.max(y1, p.y + s.width + 12); }
  return [Math.max(0, x0), Math.max(0, y0), Math.min(width, x1), Math.min(height, y1)].map((v) => Math.round(v * 100) / 100);
}

/** The strokes drawn on white, cut to `box` (by default what they cover): a PNG data URL, or null when nothing is drawn. */
export function drawingPng(strokes, width, height, scale = 2, box = null) {
  const cut = box ?? drawingBox(strokes, width, height);
  if (!cut) return null;
  const [x0, y0, x1, y1] = cut;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((x1 - x0) * scale));
  canvas.height = Math.max(1, Math.round((y1 - y0) * scale));
  const g = canvas.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.scale(scale, scale);
  g.translate(-x0, -y0);
  for (const s of strokes) drawStroke(g, s);
  return canvas.toDataURL('image/png');
}

/**
 * The drawing dialog → { png, drawing: { box, strokes } }, or null when cancelled or empty.
 * opts.drawing: a drawing to go on with (its strokes are put back where they were on the sheet).
 */
export async function renderDrawing(opts = {}) {
  const W = 700;
  const H = 420;
  const strokes = (opts?.drawing?.strokes ?? []).filter((s) => s?.points?.length).map((s) => ({ tool: s.tool ?? 'pen', color: s.color ?? '#000000', width: Number(s.width) || 2, points: s.points.map((p) => ({ x: Number(p.x) || 0, y: Number(p.y) || 0 })) }));
  let png = null;
  const state = { tool: 'pen', color: COLORS[0], width: 2 };
  const toolButtons = TOOLS.map(([id, glyph]) => `<button type="button" class="icon-button ${id === 'pen' ? 'active' : ''}" data-draw-tool="${id}" title="${escapeHtml(t(`drawing.${id}`))}" aria-label="${escapeHtml(t(`drawing.${id}`))}">${icon(glyph)}</button>`).join('');
  const colorButtons = COLORS.map((c, i) => `<button type="button" class="draw-color ${i === 0 ? 'active' : ''}" data-draw-color="${c}" style="background:${c}" title="${c}" aria-label="${c}"></button>`).join('');
  const widthSelect = `<select data-draw-width title="${escapeHtml(t('drawing.width'))}">${WIDTHS.map((w) => `<option value="${w}" ${w === 2 ? 'selected' : ''}>${w} pt</option>`).join('')}</select>`;
  const result = await openDialog({
    id: 'drawing', title: t('cmd.drawingCanvas'), icon: 'drawCanvas', width: DRAWING_SIZE.width,
    body: `<div class="draw-tools">${toolButtons}<span class="draw-sep"></span>${colorButtons}<span class="draw-sep"></span>${widthSelect}<span class="grow"></span>
      <button type="button" class="icon-button" data-draw-undo title="${escapeHtml(t('cmd.undo'))}" aria-label="${escapeHtml(t('cmd.undo'))}">${icon('undo')}</button>
      <button type="button" class="icon-button" data-draw-clear title="${escapeHtml(t('drawing.clear'))}" aria-label="${escapeHtml(t('drawing.clear'))}">${icon('trash')}</button></div>
      <canvas class="draw-canvas" width="${W}" height="${H}"></canvas>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('drawing.insert'), icon: 'check', primary: true }],
    onMount: (box) => {
      const canvas = box.querySelector('canvas');
      const g = canvas.getContext('2d');
      const redraw = (extra = null) => {
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, W, H);
        for (const s of strokes) drawStroke(g, s);
        if (extra) drawStroke(g, extra);
      };
      redraw();
      const point = (event) => { const r = canvas.getBoundingClientRect(); return { x: ((event.clientX - r.left) * W) / r.width, y: ((event.clientY - r.top) * H) / r.height }; };
      let current = null;
      canvas.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        canvas.setPointerCapture(event.pointerId);
        current = { ...state, points: [point(event)] };
        redraw(current);
      });
      canvas.addEventListener('pointermove', (event) => {
        if (!current) return;
        if (current.tool === 'pen' || current.tool === 'eraser') current.points.push(point(event)); else current.points[1] = point(event);
        redraw(current);
      });
      const end = () => { if (current) { if (current.points.length > 1 || current.tool === 'pen') strokes.push(current); current = null; redraw(); } };
      canvas.addEventListener('pointerup', end);
      canvas.addEventListener('pointercancel', end);
      box.addEventListener('click', (event) => {
        const tool = event.target.closest('[data-draw-tool]');
        if (tool) { state.tool = tool.dataset.drawTool; for (const b of box.querySelectorAll('[data-draw-tool]')) b.classList.toggle('active', b === tool); }
        const color = event.target.closest('[data-draw-color]');
        if (color) { state.color = color.dataset.drawColor; for (const b of box.querySelectorAll('[data-draw-color]')) b.classList.toggle('active', b === color); }
        if (event.target.closest('[data-draw-undo]')) { strokes.pop(); redraw(); }
        if (event.target.closest('[data-draw-clear]')) { strokes.length = 0; redraw(); }
      });
      box.querySelector('[data-draw-width]').addEventListener('change', (event) => { state.width = Number(event.target.value) || 2; });
      // The checks draw through this (no pointer needed).
      box.drawStrokes = (list) => { strokes.push(...list); redraw(); };
    },
    onButton: (id) => {
      if (id === 'ok') png = drawingPng(strokes, W, H);
      return true;
    },
  });
  if (result !== 'ok' || !png) return null;
  return { png, drawing: { box: drawingBox(strokes, W, H), strokes: strokes.map((s) => ({ tool: s.tool, color: s.color, width: s.width, points: s.points.map((p) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 })) })) } };
}
