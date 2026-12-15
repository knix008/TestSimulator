// The shared whiteboard: a 1600×900 board everyone in the meeting draws on (pen, line, arrow,
// rectangle, ellipse, text, sticky note, eraser) on one or more pages, with undo, clear and export as a
// picture.
// Every drawing is one operation the server numbers and keeps (`wb {op}`), so people who come later
// see the board as it is. Also the drawing on a shared screen (annotate), which is not kept.
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as h } from '../ui/dom.js';

export const BOARD_W = 1600;
export const BOARD_H = 900;
export const COLORS = ['#1f2328', '#e5484d', '#f76b15', '#f5d90a', '#30a46c', '#0090ff', '#8e4ec6', '#ffffff'];
export const WIDTHS = [2, 4, 8, 16];
const TOOLS = [['pen', 'pencil'], ['line', 'lineTool'], ['arrow', 'arrowTool'], ['rect', 'rectTool'], ['ellipse', 'ellipseTool'], ['text', 'textTool'], ['sticky', 'sticky'], ['eraser', 'eraser']];

/** Draws one operation on a 2D context whose units are board units. */
export function drawOp(ctx, op, { selected = false } = {}) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = op.color ?? '#1f2328';
  ctx.fillStyle = op.color ?? '#1f2328';
  ctx.lineWidth = op.w ?? 4;
  switch (op.k) {
    case 'stroke': {
      const p = op.pts ?? [];
      if (p.length < 2) break;
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      if (p.length === 2) ctx.lineTo(p[0] + 0.1, p[1] + 0.1);
      for (let i = 2; i < p.length - 2; i += 2) {
        const mx = (p[i] + p[i + 2]) / 2;
        const my = (p[i + 1] + p[i + 3]) / 2;
        ctx.quadraticCurveTo(p[i], p[i + 1], mx, my);
      }
      if (p.length > 2) ctx.lineTo(p[p.length - 2], p[p.length - 1]);
      ctx.stroke();
      break;
    }
    case 'line': case 'arrow': {
      ctx.beginPath();
      ctx.moveTo(op.x1, op.y1);
      ctx.lineTo(op.x2, op.y2);
      ctx.stroke();
      if (op.k === 'arrow') {
        const angle = Math.atan2(op.y2 - op.y1, op.x2 - op.x1);
        const size = 10 + (op.w ?? 4) * 2.2;
        ctx.beginPath();
        ctx.moveTo(op.x2, op.y2);
        ctx.lineTo(op.x2 - size * Math.cos(angle - 0.45), op.y2 - size * Math.sin(angle - 0.45));
        ctx.lineTo(op.x2 - size * Math.cos(angle + 0.45), op.y2 - size * Math.sin(angle + 0.45));
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'rect':
      if (op.fill) { ctx.globalAlpha = 0.18; ctx.fillRect(op.x, op.y, op.ww, op.hh); ctx.globalAlpha = 1; }
      ctx.strokeRect(op.x, op.y, op.ww, op.hh);
      break;
    case 'ellipse':
      ctx.beginPath();
      ctx.ellipse(op.x + op.ww / 2, op.y + op.hh / 2, Math.abs(op.ww / 2), Math.abs(op.hh / 2), 0, 0, Math.PI * 2);
      if (op.fill) { ctx.globalAlpha = 0.18; ctx.fill(); ctx.globalAlpha = 1; }
      ctx.stroke();
      break;
    case 'text': {
      const size = op.size ?? 28;
      ctx.font = `${size}px "Segoe UI", "Malgun Gothic", sans-serif`;
      ctx.textBaseline = 'top';
      String(op.text ?? '').split('\n').forEach((line, i) => ctx.fillText(line, op.x, op.y + i * size * 1.25));
      break;
    }
    case 'sticky': {
      const w = 220;
      const lines = wrap(ctx, String(op.text ?? ''), w - 24, 22);
      const hgt = Math.max(140, 30 + lines.length * 28);
      ctx.shadowColor = 'rgba(0,0,0,0.25)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
      ctx.fillStyle = op.color === '#ffffff' || !op.color ? '#fff3a0' : mixLight(op.color);
      ctx.fillRect(op.x, op.y, w, hgt);
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#1f2328';
      ctx.font = '22px "Segoe UI", "Malgun Gothic", sans-serif';
      ctx.textBaseline = 'top';
      lines.forEach((line, i) => ctx.fillText(line, op.x + 12, op.y + 14 + i * 28));
      break;
    }
    case 'image': {
      const img = imageOf(op.src);
      if (img) ctx.drawImage(img, op.x, op.y, op.ww, op.hh);
      break;
    }
    default: break;
  }
  if (selected) {
    const b = bounds(op);
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#0090ff';
    ctx.strokeRect(b.x - 6, b.y - 6, b.w + 12, b.h + 12);
  }
  ctx.restore();
}

function mixLight(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const m = (c) => Math.round(c + (255 - c) * 0.6);
  return `rgb(${m(r)},${m(g)},${m(b)})`;
}

function wrap(ctx, text, width, size) {
  ctx.font = `${size}px "Segoe UI", "Malgun Gothic", sans-serif`;
  const out = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const ch of para) {
      if (ctx.measureText(line + ch).width > width && line) { out.push(line); line = ch; } else line += ch;
    }
    out.push(line);
  }
  return out.slice(0, 12);
}

const images = new Map();
function imageOf(src) {
  if (!src) return null;
  let img = images.get(src);
  if (!img) {
    img = new Image();
    img.src = src;
    images.set(src, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

/** The box an operation covers (for the eraser and the selection mark). */
export function bounds(op) {
  switch (op.k) {
    case 'stroke': {
      const p = op.pts ?? [];
      let x1 = Infinity; let y1 = Infinity; let x2 = -Infinity; let y2 = -Infinity;
      for (let i = 0; i < p.length; i += 2) { x1 = Math.min(x1, p[i]); x2 = Math.max(x2, p[i]); y1 = Math.min(y1, p[i + 1]); y2 = Math.max(y2, p[i + 1]); }
      return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }
    case 'line': case 'arrow': return { x: Math.min(op.x1, op.x2), y: Math.min(op.y1, op.y2), w: Math.abs(op.x2 - op.x1), h: Math.abs(op.y2 - op.y1) };
    case 'text': { const lines = String(op.text ?? '').split('\n'); const size = op.size ?? 28; return { x: op.x, y: op.y, w: Math.max(...lines.map((l) => l.length)) * size * 0.6, h: lines.length * size * 1.25 }; }
    case 'sticky': return { x: op.x, y: op.y, w: 220, h: 140 };
    default: return { x: Math.min(op.x, op.x + op.ww), y: Math.min(op.y, op.y + op.hh), w: Math.abs(op.ww), h: Math.abs(op.hh) };
  }
}

/** The operation under a point, newest first (the eraser). */
export function hitTest(ops, x, y, slack = 10) {
  for (let i = ops.length - 1; i >= 0; i -= 1) {
    const op = ops[i];
    if (op.k === 'stroke') {
      const p = op.pts ?? [];
      for (let j = 0; j < p.length; j += 2) if (Math.hypot(p[j] - x, p[j + 1] - y) <= slack + (op.w ?? 4)) return op;
      continue;
    }
    if (op.k === 'line' || op.k === 'arrow') {
      if (distanceToSegment(x, y, op.x1, op.y1, op.x2, op.y2) <= slack + (op.w ?? 4)) return op;
      continue;
    }
    const b = bounds(op);
    if (x >= b.x - slack && x <= b.x + b.w + slack && y >= b.y - slack && y <= b.y + b.h + slack) return op;
  }
  return null;
}

function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = dx * dx + dy * dy;
  const k = len ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len)) : 0;
  return Math.hypot(px - (x1 + k * dx), py - (y1 + k * dy));
}

/** Simplifies a pen line (fewer points for the same look; keeps messages small). */
export function simplify(points, tolerance = 1.2) {
  if (points.length <= 4) return points.map((v) => Math.round(v * 10) / 10);
  const out = [points[0], points[1]];
  let lx = points[0];
  let ly = points[1];
  for (let i = 2; i < points.length; i += 2) {
    if (Math.hypot(points[i] - lx, points[i + 1] - ly) >= tolerance || i === points.length - 2) {
      out.push(points[i], points[i + 1]);
      lx = points[i];
      ly = points[i + 1];
    }
  }
  return out.map((v) => Math.round(v * 10) / 10);
}

/**
 * The board in an element. `send(op)` puts an operation on the server; `canDraw()` says whether this
 * person may draw now; `onExport(blob)` saves the picture. `pages()` → [{ id, name }], `page()` → the one
 * shown here, `setPage(id)`; `isMod()`: may take everyone to a page; `onBoards(anchor)`: the kept boards.
 */
export class Whiteboard {
  constructor(host, { send, canDraw, onExport, prompt, pages, page, setPage, isMod = () => false, onBoards = null, confirm = async () => true }) {
    this.host = host;
    this.pages = pages ?? (() => [{ id: 1, name: '' }]);
    this.page = page ?? (() => 1);
    this.setPage = setPage ?? (() => {});
    this.isMod = isMod;
    this.onBoards = onBoards;
    this.confirm = confirm;
    this.put = send;
    this.send = (op) => send({ ...op, page: this.page() });
    this.canDraw = canDraw;
    this.onExport = onExport;
    this.prompt = prompt;
    this.all = [];
    this.tool = 'pen';
    this.color = COLORS[0];
    this.width = 4;
    this.fill = false;
    this.draft = null;
    this.cursors = new Map();
    this.host.innerHTML = `<div class="wb">
      <div class="wb-tools" role="toolbar" aria-label="${h(t('wb.title'))}">
        ${TOOLS.map(([id, glyph]) => `<button class="icon-button wb-tool" data-wb-tool="${id}" title="${h(t(`wb.tool.${id}`))}" aria-label="${h(t(`wb.tool.${id}`))}">${icon(glyph)}</button>`).join('')}
        <span class="tool-sep"></span>
        ${COLORS.map((c) => `<button class="wb-color" data-wb-color="${c}" style="--c:${c}" title="${h(c)}" aria-label="${h(c)}"></button>`).join('')}
        <span class="tool-sep"></span>
        ${WIDTHS.map((w) => `<button class="icon-button wb-width" data-wb-width="${w}" title="${h(t('wb.width', { n: w }))}" aria-label="${h(t('wb.width', { n: w }))}"><i style="--w:${w}px"></i></button>`).join('')}
        <button class="icon-button" data-wb-fill title="${h(t('wb.fill'))}" aria-label="${h(t('wb.fill'))}">${icon('fillColor')}</button>
        <span class="grow"></span>
        <button class="icon-button" data-wb-action="image" title="${h(t('wb.image'))}" aria-label="${h(t('wb.image'))}">${icon('pictureAdd')}</button>
        <button class="icon-button" data-wb-action="undo" title="${h(t('wb.undo'))}" aria-label="${h(t('wb.undo'))}">${icon('undo')}</button>
        <button class="icon-button danger" data-wb-action="clear" title="${h(t('wb.clear'))}" aria-label="${h(t('wb.clear'))}">${icon('trash')}</button>
        <button class="icon-button" data-wb-action="export" title="${h(t('wb.export'))}" aria-label="${h(t('wb.export'))}">${icon('exportImage')}</button>
      </div>
      <div class="wb-stage"><canvas class="wb-canvas"></canvas><div class="wb-cursors"></div><p class="wb-readonly" hidden>${icon('lock')}<span>${h(t('wb.readonly'))}</span></p></div>
      <div class="wb-pages" role="tablist" aria-label="${h(t('wb.pages'))}"></div>
    </div>`;
    this.canvas = host.querySelector('.wb-canvas');
    this.stage = host.querySelector('.wb-stage');
    this.ctx = this.canvas.getContext('2d');
    this.bind();
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(this.stage);
    this.markTools();
    this.renderPages();
  }

  destroy() { this.observer.disconnect(); this.host.innerHTML = ''; }

  /** Everything on every page (the session keeps it); what is drawn is the page shown. */
  setOps(list) { this.all = list; this.renderPages(); this.redraw(); }

  get ops() {
    const first = this.pages()[0]?.id;
    const page = this.page();
    return (this.all ?? []).filter((o) => (o.page || first) === page);
  }

  /** Something another drew, or I did: the session has put it in the list already. */
  apply(op, from, myId, all) {
    if (op.k === 'cursor') { if (from !== myId && (op.page || this.pages()[0]?.id) === this.page()) this.cursor(from, op); return; }
    this.setOps(all);
  }

  /** The pages below the board: their tabs, a new one, and what can be done with the one shown. */
  renderPages() {
    const bar = this.host.querySelector('.wb-pages');
    if (!bar) return;
    const list = this.pages();
    const now = this.page();
    const can = this.canDraw();
    const button = (id, glyph, label, on = true) => `<button class="icon-button" data-wb-page-action="${id}" title="${h(t(label))}" aria-label="${h(t(label))}" ${on ? '' : 'disabled'}>${icon(glyph)}</button>`;
    const html = `<span class="wb-page-tabs">${list.map((p, i) => `<button class="wb-page ${p.id === now ? 'active' : ''}" role="tab" aria-selected="${p.id === now}" data-wb-page="${p.id}" title="${h(p.name || t('wb.pageN', { n: i + 1 }))}">${h(p.name || String(i + 1))}</button>`).join('')}</span>
      ${button('add', 'plus', 'wb.pageAdd', can)}${button('rename', 'rename', 'wb.pageRename', can)}${button('remove', 'trash', 'wb.pageRemove', can)}
      <span class="grow"></span>
      ${this.isMod() ? button('everyone', 'users', 'wb.pageEveryone', list.length > 1) : ''}${this.onBoards ? button('boards', 'folder', 'wb.boards') : ''}`;
    if (bar.dataset.html === html) return;
    bar.dataset.html = html;
    bar.innerHTML = html;
    bar.querySelector('.wb-page.active')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  async pageAction(id, anchor) {
    const page = this.page();
    const list = this.pages();
    const at = list.findIndex((p) => p.id === page);
    if (id === 'boards') { this.onBoards?.(anchor); return; }
    if (id === 'everyone') { this.put({ k: 'go', page }); return; }
    if (!this.canDraw()) return;
    if (id === 'add') this.put({ k: 'addPage', page, name: '' });
    if (id === 'rename') {
      const name = await this.prompt(t('wb.pageName'), list[at]?.name || '');
      if (name !== null && name !== undefined) this.put({ k: 'renamePage', page, name });
    }
    if (id === 'remove' && (!this.ops.length || await this.confirm(t('wb.pageRemoveAsk')))) this.put({ k: 'removePage', page });
  }

  cursor(from, op) {
    const box = this.host.querySelector('.wb-cursors');
    let el = box.querySelector(`[data-cursor="${from}"]`);
    if (!el) { el = document.createElement('span'); el.className = 'wb-cursor'; el.dataset.cursor = String(from); box.append(el); }
    el.textContent = op.name ?? '';
    el.style.left = `${this.offset.x + op.x * this.scale}px`;
    el.style.top = `${this.offset.y + op.y * this.scale}px`;
    clearTimeout(this.cursors.get(from));
    this.cursors.set(from, setTimeout(() => el.remove(), 3000));
  }

  layout() {
    const r = this.stage.getBoundingClientRect();
    const dpr = devicePixelRatio || 1;
    this.scale = Math.min(r.width / BOARD_W, r.height / BOARD_H);
    this.offset = { x: (r.width - BOARD_W * this.scale) / 2, y: (r.height - BOARD_H * this.scale) / 2 };
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.canvas.style.width = `${r.width}px`;
    this.canvas.style.height = `${r.height}px`;
    this.dpr = dpr;
    this.redraw();
  }

  redraw() {
    if (!this.scale) return;
    const { ctx } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.scale * this.dpr, 0, 0, this.scale * this.dpr, this.offset.x * this.dpr, this.offset.y * this.dpr);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, BOARD_W, BOARD_H);
    for (const op of this.ops) drawOp(ctx, op);
    if (this.draft) drawOp(ctx, this.draft);
    const readonly = !this.canDraw();
    this.host.querySelector('.wb-readonly').hidden = !readonly;
    this.host.querySelector('.wb').classList.toggle('readonly', readonly);
  }

  point(event) {
    const r = this.canvas.getBoundingClientRect();
    return { x: (event.clientX - r.left - this.offset.x) / this.scale, y: (event.clientY - r.top - this.offset.y) / this.scale };
  }

  markTools() {
    for (const b of this.host.querySelectorAll('[data-wb-tool]')) b.classList.toggle('active', b.dataset.wbTool === this.tool);
    for (const b of this.host.querySelectorAll('[data-wb-color]')) b.classList.toggle('active', b.dataset.wbColor === this.color);
    for (const b of this.host.querySelectorAll('[data-wb-width]')) b.classList.toggle('active', Number(b.dataset.wbWidth) === this.width);
    this.host.querySelector('[data-wb-fill]').classList.toggle('active', this.fill);
    this.canvas.style.cursor = this.tool === 'eraser' ? 'cell' : this.tool === 'text' || this.tool === 'sticky' ? 'text' : 'crosshair';
  }

  bind() {
    this.host.addEventListener('click', async (event) => {
      const tool = event.target.closest('[data-wb-tool]');
      if (tool) { this.tool = tool.dataset.wbTool; this.markTools(); return; }
      const color = event.target.closest('[data-wb-color]');
      if (color) { this.color = color.dataset.wbColor; this.markTools(); return; }
      const width = event.target.closest('[data-wb-width]');
      if (width) { this.width = Number(width.dataset.wbWidth); this.markTools(); return; }
      if (event.target.closest('[data-wb-fill]')) { this.fill = !this.fill; this.markTools(); return; }
      const tab = event.target.closest('[data-wb-page]');
      if (tab) { this.setPage(Number(tab.dataset.wbPage)); this.renderPages(); this.redraw(); return; }
      const pageAction = event.target.closest('[data-wb-page-action]');
      if (pageAction) { this.pageAction(pageAction.dataset.wbPageAction, pageAction); return; }
      const action = event.target.closest('[data-wb-action]')?.dataset.wbAction;
      if (action === 'undo' && this.canDraw()) this.send({ k: 'undo' });
      if (action === 'clear' && this.canDraw()) this.send({ k: 'clear' });
      if (action === 'export') this.exportPicture();
      if (action === 'image' && this.canDraw()) this.addImage();
    });
    let lastCursor = 0;
    this.canvas.addEventListener('pointerdown', async (event) => {
      if (event.button !== 0 || !this.canDraw()) return;
      const p = this.point(event);
      if (this.tool === 'eraser') {
        const hit = hitTest(this.ops, p.x, p.y);
        if (hit) this.send({ k: 'remove', id: hit.id });
        return;
      }
      if (this.tool === 'text' || this.tool === 'sticky') {
        const text = await this.prompt(t(this.tool === 'text' ? 'wb.textPrompt' : 'wb.stickyPrompt'));
        if (text) this.send(this.tool === 'text' ? { k: 'text', x: p.x, y: p.y, text, color: this.color, size: 16 + this.width * 3 } : { k: 'sticky', x: p.x, y: p.y, text, color: this.color });
        return;
      }
      this.canvas.setPointerCapture(event.pointerId);
      const base = { color: this.color, w: this.width };
      if (this.tool === 'pen') this.draft = { k: 'stroke', pts: [p.x, p.y], ...base };
      else if (this.tool === 'line' || this.tool === 'arrow') this.draft = { k: this.tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, ...base };
      else this.draft = { k: this.tool, x: p.x, y: p.y, ww: 0, hh: 0, fill: this.fill, ...base };
      this.start = p;
    });
    this.canvas.addEventListener('pointermove', (event) => {
      const p = this.point(event);
      const now = performance.now();
      if (now - lastCursor > 120 && this.canDraw()) { lastCursor = now; this.send({ k: 'cursor', x: Math.round(p.x), y: Math.round(p.y) }); }
      if (!this.draft) return;
      const d = this.draft;
      if (d.k === 'stroke') d.pts.push(p.x, p.y);
      else if (d.k === 'line' || d.k === 'arrow') { d.x2 = p.x; d.y2 = p.y; } else {
        let w = p.x - this.start.x;
        let hh = p.y - this.start.y;
        if (event.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(hh)); w = Math.sign(w || 1) * m; hh = Math.sign(hh || 1) * m; }
        d.x = Math.min(this.start.x, this.start.x + w);
        d.y = Math.min(this.start.y, this.start.y + hh);
        d.ww = Math.abs(w);
        d.hh = Math.abs(hh);
      }
      this.redraw();
    });
    const finish = () => {
      const d = this.draft;
      this.draft = null;
      if (!d) return;
      if (d.k === 'stroke') d.pts = simplify(d.pts);
      const tiny = (d.k === 'rect' || d.k === 'ellipse') && d.ww < 3 && d.hh < 3;
      if (!tiny) this.send(d);
      this.redraw();
    };
    this.canvas.addEventListener('pointerup', finish);
    this.canvas.addEventListener('pointercancel', finish);
  }

  addImage() {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      const img = new Image();
      img.onload = () => {
        const max = 640;
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const src = c.toDataURL('image/jpeg', 0.82);
        const ww = Math.min(BOARD_W * 0.5, c.width);
        const hh = (ww / c.width) * c.height;
        this.send({ k: 'image', x: (BOARD_W - ww) / 2, y: (BOARD_H - hh) / 2, ww, hh, src });
        URL.revokeObjectURL(img.src);
      };
      img.src = URL.createObjectURL(file);
    });
    input.click();
  }

  /** The board as a PNG, at full size. */
  picture() {
    const c = document.createElement('canvas');
    c.width = BOARD_W;
    c.height = BOARD_H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, BOARD_W, BOARD_H);
    for (const op of this.ops) drawOp(ctx, op);
    return new Promise((resolve) => c.toBlob(resolve, 'image/png'));
  }

  async exportPicture() { this.onExport(await this.picture()); }
}

// ───────────────────────── drawing on a shared screen

/**
 * The drawing layer over a shared screen: lines that stay until cleared, and a laser dot that fades.
 * Coordinates are 0…1 of the shared picture, so every screen size agrees.
 */
export class Annotation {
  constructor(canvas, { send, target }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.send = send;
    this.target = target;
    this.strokes = [];
    this.lasers = new Map();
    this.on = false;
    this.mode = 'pen';
    this.color = '#e5484d';
    this.draft = null;
    this.raf = 0;
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', () => this.up());
    canvas.addEventListener('pointercancel', () => this.up());
  }

  setOn(on, mode = this.mode) {
    this.on = on;
    this.mode = mode;
    this.canvas.classList.toggle('drawing', on);
  }

  rel(e) {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }

  down(e) {
    if (!this.on || e.button !== 0) return;
    e.stopPropagation();
    this.canvas.setPointerCapture(e.pointerId);
    const [x, y] = this.rel(e);
    if (this.mode === 'laser') { this.laserAt(x, y); return; }
    this.draft = { k: 'stroke', target: this.target, pts: [x, y], color: this.color, w: 3 };
  }

  move(e) {
    if (!this.on) return;
    const [x, y] = this.rel(e);
    if (this.mode === 'laser' && e.buttons) { this.laserAt(x, y); return; }
    if (!this.draft) return;
    this.draft.pts.push(x, y);
    this.draw();
  }

  laserAt(x, y) {
    const now = performance.now();
    if (now - (this.lastLaser ?? 0) < 50) return;
    this.lastLaser = now;
    const op = { k: 'laser', target: this.target, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
    this.send(op);
    this.apply(op, 'me');
  }

  up() {
    if (!this.draft) return;
    const d = this.draft;
    this.draft = null;
    d.pts = d.pts.map((v) => Math.round(v * 1000) / 1000);
    this.strokes.push(d);
    this.send(d);
    this.draw();
  }

  apply(op, from) {
    if (op.k === 'clear') this.strokes = [];
    else if (op.k === 'stroke') this.strokes.push(op);
    else if (op.k === 'laser') this.lasers.set(from, { x: op.x, y: op.y, at: performance.now() });
    this.draw();
  }

  clear() {
    this.strokes = [];
    this.send({ k: 'clear', target: this.target });
    this.draw();
  }

  draw() {
    cancelAnimationFrame(this.raf);
    const c = this.canvas;
    const r = c.getBoundingClientRect();
    const dpr = devicePixelRatio || 1;
    if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of this.draft ? [...this.strokes, this.draft] : this.strokes) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = (s.w ?? 3) * dpr;
      ctx.beginPath();
      for (let i = 0; i < s.pts.length; i += 2) {
        const x = s.pts[i] * c.width;
        const y = s.pts[i + 1] * c.height;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    const now = performance.now();
    let alive = false;
    for (const [from, l] of this.lasers) {
      const age = (now - l.at) / 1200;
      if (age >= 1) { this.lasers.delete(from); continue; }
      alive = true;
      ctx.globalAlpha = 1 - age;
      ctx.fillStyle = '#ff2d2d';
      ctx.shadowColor = '#ff2d2d';
      ctx.shadowBlur = 14 * dpr;
      ctx.beginPath();
      ctx.arc(l.x * c.width, l.y * c.height, 7 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    }
    if (alive) this.raf = requestAnimationFrame(() => this.draw());
  }
}
