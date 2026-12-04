// Shape drawing tools in the left panel (a section of the left stack, above the image library).
// A tool row (text box, lines and connectors, freeform pen, shape library, My Shapes) and every
// shape by category. Click: draw it on the slide by dragging (or click for the default size);
// double-click: keep drawing that shape until Esc; drag a shape onto the slide to drop it there.
// The pressed tile follows the canvas tool, so it also clears after drawing or on Esc.
import { store } from '../core/store.js';
import { t, getLang, onLang } from '../core/i18n.js';
import { SHAPES, SHAPE_CATS, shapeIconSvg } from '../render/shapes.js';
import { canvas } from './canvas.js';
import { icon } from './uiIcons.js';
import { run, COMMANDS } from './commands.js';
import * as ops from './ops.js';
import { toast } from './dialogs.js';

export const SHAPE_MIME = 'application/x-msm-shape';
const DROP_SIZE = 160;
const $ = (id) => document.getElementById(id);
const name = (o) => (getLang() === 'en' ? o.en : o.ko);

// line kinds get their own small pictures (the command icons are shared by several kinds)
const LN = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const HEAD = (x, y, a) => { const r = (d) => [x + 5 * Math.cos(a + d), y + 5 * Math.sin(a + d)].map((v) => v.toFixed(1)).join(' '); return `<path d="M${r(2.6)} L${x} ${y} L${r(-2.6)}"/>`; };
const TOOLS = [
  { id: 'textBox', tool: 'text', svg: () => icon('text') },
  { id: 'line', tool: 'line:line', svg: () => LN('<path d="M4 20 L20 4"/>') },
  { id: 'arrow', tool: 'line:arrow', svg: () => LN(`<path d="M4 20 L20 4"/>${HEAD(20, 4, Math.PI * 0.75)}`) },
  { id: 'doubleArrow', tool: 'line:doubleArrow', svg: () => LN(`<path d="M4 20 L20 4"/>${HEAD(20, 4, Math.PI * 0.75)}${HEAD(4, 20, -Math.PI * 0.25)}`) },
  { id: 'elbow', tool: 'line:elbow', svg: () => LN(`<path d="M4 19 H12 V5 H19"/>${HEAD(19, 5, Math.PI)}`) },
  { id: 'curved', tool: 'line:curved', svg: () => LN(`<path d="M4 19 C14 19 10 5 19 5"/>${HEAD(19, 5, Math.PI)}`) },
  { id: 'pen', tool: 'pen', svg: () => icon('pen') },
  null,
  { id: 'shapeLibrary', svg: () => icon('flShapeLibrary') },
  { id: 'myShapes', svg: () => icon('flMyShapes') },
];
// the second row: what is inserted most (Insert menu, one click); Chart and Diagram open their galleries
const INSERT = ['image', 'icon', 'table', { id: 'chart', icon: 'chart', label: 'cmd.chart', menu: () => import('./menus.js').then((m) => m.chartMenu()) },
  { id: 'diagram', icon: 'diagram', label: 'cmd.diagram', menu: () => import('./menus.js').then((m) => m.smartMenu()) }, 'video', 'audio', 'equation', 'symbol', 'artText', 'link', 'zoomSlide', 'model3d'];
const toolKey = (tool) => (!tool ? '' : tool.kind === 'shape' ? `shape:${tool.shape}` : tool.kind === 'line' ? `line:${tool.lineKind || 'line'}` : tool.kind);

let body = null, tipTimer = 0;

function render() {
  if (!body) return;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  let html = '<div class="sd-tools" role="toolbar">';
  for (const it of TOOLS) {
    if (!it) { html += '<span class="sd-sep"></span>'; continue; }
    html += `<button type="button" class="sd-tool" data-cmd="${it.id}"${it.tool ? ` data-tool="${it.tool}"` : ''} aria-label="${esc(t(`cmd.${it.id}`))}">${it.svg()}</button>`;
  }
  html += '</div><div class="sd-tools sd-insert" role="toolbar">';
  for (const it of INSERT) {
    const c = typeof it === 'string' ? COMMANDS[it] : it;
    if (!c) continue;
    const id = typeof it === 'string' ? it : it.id;
    html += `<button type="button" class="sd-tool${typeof it === 'string' ? '' : ' sd-menu'}" data-${typeof it === 'string' ? 'cmd' : 'menu'}="${id}" aria-label="${esc(t(c.label))}">${icon(c.icon)}</button>`;
  }
  html += '</div><div class="sd-scroll" id="sd-scroll" tabindex="-1">';
  for (const c of SHAPE_CATS) {
    const list = SHAPES.filter((s) => s.cat === c.id);
    if (!list.length) continue;
    html += `<div class="cl-sec-h sd-sec-h"><span class="cl-sec-ico">${shapeIconSvg(list[0].id, 16)}</span><span class="cl-sec-t">${esc(name(c))}</span><span class="cl-sec-n">${list.length}</span></div><div class="sd-grid" data-cat="${c.id}">`;
    for (const s of list) html += `<button type="button" class="sd-tile" draggable="true" data-shape="${s.id}" data-tool="shape:${s.id}" aria-label="${esc(name(s))}">${shapeIconSvg(s.id, 22)}</button>`;
    html += '</div>';
  }
  html += '</div>';
  body.innerHTML = html;
  mark(canvas.tool);
}

/** Shows the armed tool as pressed. */
function mark(tool) {
  if (!body) return;
  const k = toolKey(tool);
  for (const b of body.querySelectorAll('[data-tool]')) {
    const on = !!k && b.dataset.tool === k;
    b.classList.toggle('active', on);
    b.classList.toggle('sticky', on && !!tool.sticky);
    b.setAttribute('aria-pressed', String(on));
  }
}

function needDoc() {
  if (store.doc) return true;
  toast(t('sd.noDoc'));
  return false;
}
/** Arms a shape (again: disarms). `sticky` keeps it after each drawing, until Esc. */
export function armShape(id, sticky = false) {
  if (!needDoc()) return;
  if (!sticky && toolKey(canvas.tool) === `shape:${id}` && !canvas.tool.sticky) { canvas.setTool(null); return; }
  canvas.setTool({ kind: 'shape', shape: id, ...(sticky ? { sticky: true } : {}) });
  canvas.scroll?.focus?.({ preventScroll: true });
}
/** Inserts a shape centred on `at` (slide px), DROP_SIZE square. */
export function dropShape(id, at) {
  if (!store.doc || !SHAPES.some((s) => s.id === id)) return null;
  return ops.insertShape(id, { x: Math.round(at.x - DROP_SIZE / 2), y: Math.round(at.y - DROP_SIZE / 2), w: DROP_SIZE, h: DROP_SIZE });
}

function wire() {
  body.addEventListener('click', (e) => {
    const tile = e.target.closest('.sd-tile');
    if (tile) { armShape(tile.dataset.shape, e.detail >= 2); return; }
    const mb = e.target.closest('.sd-tool[data-menu]');
    if (mb) {
      if (!needDoc()) return;
      const it = INSERT.find((x) => typeof x !== 'string' && x.id === mb.dataset.menu);
      const r = mb.getBoundingClientRect();
      Promise.resolve(it.menu()).then((items) => window.ContextMenu?.show(r.left, r.bottom + 2, items));
      return;
    }
    const b = e.target.closest('.sd-tool');
    if (!b || !needDoc()) return;
    if (b.dataset.tool && toolKey(canvas.tool) === b.dataset.tool) { canvas.setTool(null); return; }
    run(b.dataset.cmd);
  });
  body.addEventListener('dragstart', (e) => {
    const tile = e.target.closest('.sd-tile');
    if (!tile) return;
    window.Tooltip?.hide();
    e.dataTransfer.setData(SHAPE_MIME, tile.dataset.shape);
    e.dataTransfer.effectAllowed = 'copy';
  });
  body.addEventListener('pointerover', (e) => {
    const b = e.target.closest('.sd-tile, .sd-tool');
    clearTimeout(tipTimer);
    if (!b) return;
    const x = e.clientX, y = e.clientY;
    tipTimer = setTimeout(() => {
      if (b.classList.contains('sd-tool')) { window.Tooltip?.show(b.getAttribute('aria-label'), x, y); return; }
      const s = SHAPES.find((q) => q.id === b.dataset.shape);
      const c = SHAPE_CATS.find((q) => q.id === s.cat);
      window.Tooltip?.show(`${name(s)} · ${name(c)} — ${t('sd.tip')}`, x, y);
    }, 380);
  });
  body.addEventListener('pointerout', (e) => { if (!e.relatedTarget?.closest?.('.sd-tile, .sd-tool')) { clearTimeout(tipTimer); window.Tooltip?.hide(); } });
  canvas.on('tool', mark);
  canvas.on('drop', (e, at) => {
    const id = e.dataTransfer?.getData(SHAPE_MIME);
    if (id && store.doc) dropShape(id, at);
  });
  onLang(render);
}

export function initShapeDock() {
  body = $('shapes-dock');
  if (!body || body._sd) return;
  body._sd = true;
  render();
  wire();
  window.__shapeDock = { render, armShape, dropShape, mark };
}
