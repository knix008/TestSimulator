// A canvas (.canvas, the open JSON Canvas format): cards of text, notes, pictures and web pages,
// groups around them, and arrows between them, on an endless board.
//
// Wheel scrolls, Ctrl+wheel zooms, Space-drag or the middle button pans; dragging the empty board
// selects with a box; a double click on the board makes a text card; a double click on a card edits
// it (a note card opens the note). Drag a dot on a card's side to another card to connect them.
import { escapeHtml, renderMarkdown } from '../domain/markdown.js';
import { isImage, isNote, isAudio, isVideo, isPdf, stem, basename } from '../domain/paths.js';
import { embedHtml, hydrateMedia, renderOptions } from './render.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const SAVE_DELAY = 500;
const SIDES = ['top', 'right', 'bottom', 'left'];
/** The six preset colours of the format ("1" … "6"). */
export const CANVAS_COLORS = { 1: '#e5484d', 2: '#f76b15', 3: '#ffc53d', 4: '#30a46c', 5: '#0bd8b6', 6: '#8e4ec6' };
const colorOf = (c) => (c ? CANVAS_COLORS[c] ?? c : null);
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Reads canvas JSON, repairing what is missing. */
export function parseCanvas(text) {
  let data;
  try { data = JSON.parse(text || '{}'); } catch { data = {}; }
  const nodes = (Array.isArray(data.nodes) ? data.nodes : []).filter((n) => n && n.id && ['text', 'file', 'link', 'group'].includes(n.type))
    .map((n) => ({ ...n, x: Number(n.x) || 0, y: Number(n.y) || 0, width: Math.max(40, Number(n.width) || 250), height: Math.max(30, Number(n.height) || 60) }));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = (Array.isArray(data.edges) ? data.edges : []).filter((e) => e && e.id && ids.has(e.fromNode) && ids.has(e.toNode));
  return { nodes, edges };
}

export const stringifyCanvas = (data) => JSON.stringify({ nodes: data.nodes, edges: data.edges }, null, '\t');

export class CanvasView {
  constructor(app, state = {}) {
    this.app = app;
    this.type = 'canvas';
    this.path = state.path;
    this.data = { nodes: [], edges: [] };
    this.view = { x: 0, y: 0, k: 1 };
    this.selection = new Set();
    this.undoStack = [];
    this.redoStack = [];
    this.saveTimer = 0;
    this.el = document.createElement('div');
    this.el.className = 'view canvas-view';
    this.el.tabIndex = 0;
    this.el.innerHTML = `<div class="canvas-board">
        <div class="canvas-layer"><svg class="canvas-edges" aria-hidden="true"></svg><div class="canvas-nodes"></div></div>
        <div class="canvas-marquee" hidden></div>
      </div>
      <div class="canvas-toolbar" role="toolbar">
        ${this.toolButton('addText', 'cardText', 'canvas.addText')}${this.toolButton('addNote', 'cardNote', 'canvas.addNote')}
        ${this.toolButton('addMedia', 'imageNote', 'canvas.addMedia')}${this.toolButton('addLink', 'cardLink', 'canvas.addLink')}
        ${this.toolButton('addGroup', 'group', 'canvas.addGroup')}<span class="tool-sep"></span>
        ${this.toolButton('zoomOut', 'zoomOut', 'canvas.zoomOut')}<span class="canvas-zoom" data-canvas-zoom>100%</span>${this.toolButton('zoomIn', 'zoomIn', 'canvas.zoomIn')}
        ${this.toolButton('fit', 'zoomFit', 'canvas.fit')}<span class="tool-sep"></span>
        ${this.toolButton('undo', 'undo', 'canvas.undo')}${this.toolButton('redo', 'redo', 'canvas.redo')}
      </div>
      <div class="canvas-selbar" hidden></div>`;
    this.board = this.el.querySelector('.canvas-board');
    this.layer = this.el.querySelector('.canvas-layer');
    this.svg = this.el.querySelector('.canvas-edges');
    this.nodesEl = this.el.querySelector('.canvas-nodes');
    this.bind();
  }

  toolButton(id, glyph, key) { return `<button class="tool-button" data-canvas="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`; }
  title() { return stem(this.path); }
  icon() { return 'canvas'; }
  get session() { return this.app.session; }
  state() { return { type: 'canvas', path: this.path, view: { ...this.view } }; }

  async load(state = {}) {
    const text = await this.session.read(this.path);
    this.saved = text;
    this.data = parseCanvas(text);
    this.render();
    requestAnimationFrame(() => { if (state.view) { this.view = state.view; this.applyView(); } else this.fit(); });
  }

  externalChange() {
    this.session.read(this.path).then((text) => {
      if (text === this.saved || this.saveTimer) return;
      this.saved = text;
      this.data = parseCanvas(text);
      this.render();
    }).catch(() => {});
  }

  renamed(path) { this.path = path; }

  // ───────────────────────── changes, undo, saving

  change(mutate) {
    this.undoStack.push(JSON.stringify(this.data));
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    mutate(this.data);
    this.render();
    this.scheduleSave();
  }

  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), SAVE_DELAY);
  }

  async save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    const text = stringifyCanvas(this.data);
    if (text === this.saved) return;
    try { await this.session.write(this.path, text); this.saved = text; } catch (error) { this.app.showError('error.save', error, this.path); }
  }

  undo() { const prev = this.undoStack.pop(); if (!prev) return; this.redoStack.push(JSON.stringify(this.data)); this.data = JSON.parse(prev); this.render(); this.scheduleSave(); }
  redo() { const next = this.redoStack.pop(); if (!next) return; this.undoStack.push(JSON.stringify(this.data)); this.data = JSON.parse(next); this.render(); this.scheduleSave(); }

  // ───────────────────────── drawing

  applyView() {
    this.layer.style.transform = `translate(${this.view.x}px, ${this.view.y}px) scale(${this.view.k})`;
    this.board.style.backgroundPosition = `${this.view.x}px ${this.view.y}px`;
    this.board.style.backgroundSize = `${24 * this.view.k}px ${24 * this.view.k}px`;
    const zoom = this.el.querySelector('[data-canvas-zoom]');
    if (zoom) zoom.textContent = `${Math.round(this.view.k * 100)}%`;
  }

  nodeById(id) { return this.data.nodes.find((n) => n.id === id); }

  render() {
    const groups = this.data.nodes.filter((n) => n.type === 'group');
    const others = this.data.nodes.filter((n) => n.type !== 'group');
    this.nodesEl.innerHTML = [...groups, ...others].map((n) => this.nodeHtml(n)).join('');
    hydrateMedia(this.session, this.nodesEl);
    this.drawEdges();
    this.applyView();
    this.drawSelectionBar();
    this.app.selectionChanged?.(this);
  }

  /** The one selected card or connection as an inspector element (right panel). */
  inspect() {
    const one = this.selection.size === 1 ? [...this.selection][0] : null;
    const node = one ? this.nodeById(one) : null;
    const edge = one && !node ? this.data.edges.find((e) => e.id === one) : null;
    const colors = { key: 'color', type: 'select', options: ['', '1', '2', '3', '4', '5', '6'] };
    if (node) {
      const main = { text: [{ key: 'text', type: 'textarea', value: node.text ?? '' }], file: [{ key: 'file', type: 'text', value: node.file ?? '' }], link: [{ key: 'url', type: 'text', value: node.url ?? '' }], group: [{ key: 'label', type: 'text', value: node.label ?? '' }] }[node.type] ?? [];
      const box = ['x', 'y', 'width', 'height'].map((key) => ({ key, type: 'number', value: Math.round(node[key] ?? 0), min: key === 'width' || key === 'height' ? 40 : -100000, max: 100000 }));
      return { elements: [{ kind: `canvas.${node.type}`, id: node.id, fields: [...main, { ...colors, value: node.color ?? '' }, ...box], actions: ['bringFront', 'delete'] }] };
    }
    if (edge) {
      return { elements: [{ kind: 'canvas.edge', id: edge.id, fields: [{ key: 'label', type: 'text', value: edge.label ?? '' }, { ...colors, value: edge.color ?? '' }, { key: 'fromEnd', type: 'select', value: edge.fromEnd ?? 'none', options: ['none', 'arrow'] }, { key: 'toEnd', type: 'select', value: edge.toEnd ?? 'arrow', options: ['none', 'arrow'] }], actions: ['delete'] }] };
    }
    return { hint: this.selection.size > 1 ? 'inspect.many' : 'inspect.canvasEmpty' };
  }

  applyInspect(index, values, action = null) {
    const id = this.selection.size === 1 ? [...this.selection][0] : null;
    if (!id) return false;
    if (action === 'delete') { this.deleteSelection(); return true; }
    this.change((d) => {
      const node = d.nodes.find((n) => n.id === id);
      const edge = node ? null : d.edges.find((e) => e.id === id);
      const target = node ?? edge;
      if (!target) return;
      if (action === 'bringFront' && node) { d.nodes.splice(d.nodes.indexOf(node), 1); d.nodes.push(node); return; }
      for (const [key, value] of Object.entries(values)) {
        if (['x', 'y', 'width', 'height'].includes(key)) { const n = Number(value); if (Number.isFinite(n)) target[key] = key === 'width' || key === 'height' ? Math.max(40, n) : n; }
        else if (value === '' && ['color', 'label'].includes(key)) delete target[key];
        else target[key] = value;
      }
    });
    return true;
  }

  nodeHtml(n) {
    const color = colorOf(n.color);
    const selected = this.selection.has(n.id);
    const style = `left:${n.x}px;top:${n.y}px;width:${n.width}px;height:${n.height}px;${color ? `--card-color:${color};` : ''}`;
    let body = '';
    if (n.type === 'text') body = `<div class="canvas-card-text markdown-reading">${renderMarkdown(n.text ?? '', renderOptions(this.session, this.path, { depth: 1 })).html}</div>`;
    else if (n.type === 'file') {
      const path = n.file ?? '';
      const exists = this.session.exists(path);
      if (!exists) body = `<div class="canvas-card-missing">${icon('unresolved')}<span>${escapeHtml(path)}</span></div>`;
      else if (isNote(path)) body = `<div class="canvas-card-title">${icon('note')}<span>${escapeHtml(stem(path))}</span></div><div class="canvas-card-text markdown-reading">${embedHtml(this.session, this.path, { path, sub: n.subpath?.replace(/^#/, '') ?? '', alias: '' }, { depth: 1 }) ?? ''}</div>`;
      else if (isImage(path)) body = `<img class="canvas-card-image" data-vault-src="${escapeHtml(path)}" alt="${escapeHtml(basename(path))}" draggable="false">`;
      else if (isAudio(path)) body = `<div class="canvas-card-title">${icon('audioFile')}<span>${escapeHtml(basename(path))}</span></div><audio controls data-vault-src="${escapeHtml(path)}"></audio>`;
      else if (isVideo(path)) body = `<video controls data-vault-src="${escapeHtml(path)}"></video>`;
      else if (isPdf(path)) body = `<iframe data-vault-src="${escapeHtml(path)}" title="${escapeHtml(basename(path))}"></iframe>`;
      else body = `<div class="canvas-card-title">${icon('attach')}<span>${escapeHtml(basename(path))}</span></div>`;
    } else if (n.type === 'link') {
      body = `<div class="canvas-card-title">${icon('website')}<a class="external-link" href="${escapeHtml(n.url ?? '')}" target="_blank" rel="noopener">${escapeHtml(n.url ?? '')}</a></div>`
        + (/^https?:/i.test(n.url ?? '') ? `<iframe class="canvas-card-web" src="${escapeHtml(n.url)}" sandbox="allow-scripts allow-same-origin allow-popups" referrerpolicy="no-referrer" loading="lazy" title="${escapeHtml(n.url)}"></iframe>` : '');
    } else if (n.type === 'group') body = `<div class="canvas-group-label" data-group-label>${escapeHtml(n.label ?? '')}</div>`;
    const handles = SIDES.map((side) => `<span class="canvas-handle ${side}" data-handle="${side}" title="${escapeHtml(t('canvas.connect'))}"></span>`).join('');
    return `<div class="canvas-node type-${n.type}${selected ? ' is-selected' : ''}${color ? ' has-color' : ''}" data-node="${escapeHtml(n.id)}" style="${style}">
      <div class="canvas-card">${body}</div>${handles}<span class="canvas-resize" data-resize title="${escapeHtml(t('canvas.resize'))}"></span></div>`;
  }

  anchor(n, side) {
    switch (side) {
      case 'top': return { x: n.x + n.width / 2, y: n.y };
      case 'bottom': return { x: n.x + n.width / 2, y: n.y + n.height };
      case 'left': return { x: n.x, y: n.y + n.height / 2 };
      default: return { x: n.x + n.width, y: n.y + n.height / 2 };
    }
  }

  /** The side of `n` facing `other` (edges without sides). */
  facing(n, other) {
    const dx = other.x + other.width / 2 - (n.x + n.width / 2);
    const dy = other.y + other.height / 2 - (n.y + n.height / 2);
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'bottom' : 'top');
  }

  edgePath(a, aSide, b, bSide) {
    const out = (side, d) => ({ top: [0, -d], bottom: [0, d], left: [-d, 0], right: [d, 0] }[side]);
    const d = Math.max(40, Math.hypot(b.x - a.x, b.y - a.y) * 0.4);
    const [ax, ay] = out(aSide, d);
    const [bx, by] = out(bSide, d);
    return `M${a.x},${a.y} C${a.x + ax},${a.y + ay} ${b.x + bx},${b.y + by} ${b.x},${b.y}`;
  }

  drawEdges() {
    let minX = 0; let minY = 0; let maxX = 0; let maxY = 0;
    for (const n of this.data.nodes) { minX = Math.min(minX, n.x); minY = Math.min(minY, n.y); maxX = Math.max(maxX, n.x + n.width); maxY = Math.max(maxY, n.y + n.height); }
    minX -= 400; minY -= 400; maxX += 400; maxY += 400;
    Object.assign(this.svg.style, { left: `${minX}px`, top: `${minY}px`, width: `${maxX - minX}px`, height: `${maxY - minY}px` });
    this.svg.setAttribute('viewBox', `${minX} ${minY} ${maxX - minX} ${maxY - minY}`);
    const defs = `<defs><marker id="cv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="context-stroke"/></marker></defs>`;
    this.svg.innerHTML = defs + this.data.edges.map((e) => {
      const a = this.nodeById(e.fromNode);
      const b = this.nodeById(e.toNode);
      if (!a || !b) return '';
      const aSide = e.fromSide ?? this.facing(a, b);
      const bSide = e.toSide ?? this.facing(b, a);
      const p1 = this.anchor(a, aSide);
      const p2 = this.anchor(b, bSide);
      const d = this.edgePath(p1, aSide, p2, bSide);
      const color = colorOf(e.color) ?? 'var(--canvas-edge, #8a8f98)';
      const end = (e.toEnd ?? 'arrow') === 'arrow' ? ' marker-end="url(#cv-arrow)"' : '';
      const start = e.fromEnd === 'arrow' ? ' marker-start="url(#cv-arrow)"' : '';
      const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      const label = e.label ? `<foreignObject x="${mid.x - 80}" y="${mid.y - 14}" width="160" height="28"><div class="canvas-edge-label">${escapeHtml(e.label)}</div></foreignObject>` : '';
      return `<g class="canvas-edge${this.selection.has(e.id) ? ' is-selected' : ''}" data-edge="${escapeHtml(e.id)}"><path class="hit" d="${d}"/><path class="line" d="${d}" stroke="${color}"${end}${start}/>${label}</g>`;
    }).join('');
  }

  drawSelectionBar() {
    const bar = this.el.querySelector('.canvas-selbar');
    if (!this.selection.size) { bar.hidden = true; return; }
    bar.hidden = false;
    const one = this.selection.size === 1 ? [...this.selection][0] : null;
    const node = one ? this.nodeById(one) : null;
    const edge = one && !node ? this.data.edges.find((e) => e.id === one) : null;
    const colors = ['', ...Object.keys(CANVAS_COLORS)].map((c) => `<button class="canvas-swatch${c ? '' : ' none'}" data-color="${c}" style="${c ? `background:${CANVAS_COLORS[c]}` : ''}" title="${escapeHtml(c ? t('canvas.color', { n: c }) : t('canvas.noColor'))}"></button>`).join('');
    bar.innerHTML = `${colors}<span class="tool-sep"></span>
      ${node && (node.type === 'text' || node.type === 'group' || node.type === 'link') ? this.toolButton('edit', 'edit', 'canvas.edit') : ''}
      ${node?.type === 'file' ? this.toolButton('openFile', 'openExternal', 'canvas.openFile') : ''}
      ${edge ? this.toolButton('edgeLabel', 'edit', 'canvas.edgeLabel') + this.toolButton('edgeDirection', 'edgeTool', 'canvas.edgeDirection') : ''}
      ${this.toolButton('delete', 'trash', 'canvas.delete')}`;
  }

  // ───────────────────────── coordinates

  toBoard(clientX, clientY) {
    const r = this.board.getBoundingClientRect();
    return { x: (clientX - r.left - this.view.x) / this.view.k, y: (clientY - r.top - this.view.y) / this.view.k };
  }

  center() {
    const r = this.board.getBoundingClientRect();
    return this.toBoard(r.left + r.width / 2, r.top + r.height / 2);
  }

  zoomAt(factor, clientX, clientY) {
    const r = this.board.getBoundingClientRect();
    const mx = (clientX ?? r.left + r.width / 2) - r.left;
    const my = (clientY ?? r.top + r.height / 2) - r.top;
    const k = Math.max(0.1, Math.min(4, this.view.k * factor));
    this.view.x = mx - ((mx - this.view.x) * k) / this.view.k;
    this.view.y = my - ((my - this.view.y) * k) / this.view.k;
    this.view.k = k;
    this.applyView();
  }

  fit() {
    const r = this.board.getBoundingClientRect();
    if (!this.data.nodes.length || !r.width) { this.view = { x: r.width / 2, y: r.height / 2, k: 1 }; this.applyView(); return; }
    const minX = Math.min(...this.data.nodes.map((n) => n.x));
    const minY = Math.min(...this.data.nodes.map((n) => n.y));
    const maxX = Math.max(...this.data.nodes.map((n) => n.x + n.width));
    const maxY = Math.max(...this.data.nodes.map((n) => n.y + n.height));
    const k = Math.max(0.1, Math.min(1.5, Math.min((r.width - 80) / (maxX - minX), (r.height - 120) / (maxY - minY))));
    this.view = { k, x: r.width / 2 - ((minX + maxX) / 2) * k, y: (r.height - 50) / 2 - ((minY + maxY) / 2) * k };
    this.applyView();
  }

  // ───────────────────────── adding

  addNode(node, at = null) {
    const c = at ?? this.center();
    const n = { id: newId(), x: Math.round(c.x - (node.width ?? 250) / 2), y: Math.round(c.y - (node.height ?? 60) / 2), width: 250, height: 60, ...node };
    this.change((d) => { if (n.type === 'group') d.nodes.unshift(n); else d.nodes.push(n); });
    this.selection = new Set([n.id]);
    this.render();
    return n;
  }

  async command(id) {
    if (id === 'addText') { const n = this.addNode({ type: 'text', text: '', width: 260, height: 80 }); this.editNode(n.id); return; }
    if (id === 'addNote') { const path = await this.app.pickFile({ notes: true }); if (path) this.addNode({ type: 'file', file: path, width: 400, height: 400 }); return; }
    if (id === 'addMedia') { const path = await this.app.pickFile({ media: true }); if (path) this.addNode({ type: 'file', file: path, width: 400, height: 300 }); return; }
    if (id === 'addLink') { const url = await this.app.prompt(t('canvas.linkPrompt'), 'https://'); if (url) this.addNode({ type: 'link', url, width: 400, height: 300 }); return; }
    if (id === 'addGroup') {
      const picked = this.data.nodes.filter((n) => this.selection.has(n.id));
      if (picked.length) {
        const minX = Math.min(...picked.map((n) => n.x)) - 30; const minY = Math.min(...picked.map((n) => n.y)) - 50;
        const maxX = Math.max(...picked.map((n) => n.x + n.width)) + 30; const maxY = Math.max(...picked.map((n) => n.y + n.height)) + 30;
        this.addNode({ type: 'group', label: t('canvas.groupName'), x: minX, y: minY, width: maxX - minX, height: maxY - minY }, { x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
      } else this.addNode({ type: 'group', label: t('canvas.groupName'), width: 500, height: 360 });
      return;
    }
    if (id === 'zoomIn') return this.zoomAt(1.2);
    if (id === 'zoomOut') return this.zoomAt(1 / 1.2);
    if (id === 'fit') return this.fit();
    if (id === 'undo') return this.undo();
    if (id === 'redo') return this.redo();
    if (id === 'delete') return this.deleteSelection();
    if (id === 'edit') { const one = [...this.selection][0]; if (one) this.editNode(one); return; }
    if (id === 'openFile') { const n = this.nodeById([...this.selection][0]); if (n?.file) this.app.openFile(n.file, { newLeaf: true }); return; }
    if (id === 'edgeLabel') {
      const e = this.data.edges.find((x) => this.selection.has(x.id));
      if (!e) return;
      const label = await this.app.prompt(t('canvas.edgeLabel'), e.label ?? '');
      if (label != null) this.change(() => { e.label = label || undefined; });
      return;
    }
    if (id === 'edgeDirection') {
      const e = this.data.edges.find((x) => this.selection.has(x.id));
      if (!e) return;
      const order = [['none', 'arrow'], ['arrow', 'arrow'], ['none', 'none'], ['arrow', 'none']];
      const at = order.findIndex(([a, b]) => (e.fromEnd ?? 'none') === a && (e.toEnd ?? 'arrow') === b);
      const [fromEnd, toEnd] = order[(at + 1) % order.length];
      this.change(() => { e.fromEnd = fromEnd; e.toEnd = toEnd; });
    }
  }

  deleteSelection() {
    if (!this.selection.size) return;
    const ids = this.selection;
    this.change((d) => {
      d.nodes = d.nodes.filter((n) => !ids.has(n.id));
      d.edges = d.edges.filter((e) => !ids.has(e.id) && !ids.has(e.fromNode) && !ids.has(e.toNode));
    });
    this.selection = new Set();
    this.render();
  }

  setColor(color) {
    const ids = this.selection;
    this.change((d) => {
      for (const n of d.nodes) if (ids.has(n.id)) { if (color) n.color = color; else delete n.color; }
      for (const e of d.edges) if (ids.has(e.id)) { if (color) e.color = color; else delete e.color; }
    });
  }

  /** A text card's Markdown in a text box (Escape or a click outside ends it); a group's label; a link's URL. */
  async editNode(id) {
    const n = this.nodeById(id);
    if (!n) return;
    if (n.type === 'file') { if (n.file) this.app.openFile(n.file, { newLeaf: true }); return; }
    if (n.type === 'link') { const url = await this.app.prompt(t('canvas.linkPrompt'), n.url ?? ''); if (url) this.change(() => { n.url = url; }); return; }
    if (n.type === 'group') { const label = await this.app.prompt(t('canvas.groupLabel'), n.label ?? ''); if (label != null) this.change(() => { n.label = label; }); return; }
    const el = this.nodesEl.querySelector(`[data-node="${CSS.escape(id)}"] .canvas-card`);
    if (!el) return;
    el.innerHTML = '<textarea class="canvas-card-editor" spellcheck="false"></textarea>';
    const area = el.querySelector('textarea');
    area.value = n.text ?? '';
    area.focus();
    const done = () => {
      area.removeEventListener('blur', done);
      if (area.value !== (n.text ?? '')) this.change(() => { n.text = area.value; }); else this.render();
    };
    area.addEventListener('blur', done);
    area.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') area.blur(); });
    area.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  // ───────────────────────── pointer and keys

  bind() {
    const board = this.board;
    board.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) this.zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX, e.clientY);
      else { this.view.x -= e.shiftKey ? e.deltaY : e.deltaX; this.view.y -= e.shiftKey ? 0 : e.deltaY; this.applyView(); }
    }, { passive: false });
    board.addEventListener('dblclick', (e) => {
      const nodeEl = e.target.closest('[data-node]');
      if (nodeEl) { this.editNode(nodeEl.dataset.node); return; }
      if (e.target.closest('[data-edge]')) { this.command('edgeLabel'); return; }
      const p = this.toBoard(e.clientX, e.clientY);
      const n = this.addNode({ type: 'text', text: '', width: 260, height: 80 }, p);
      this.editNode(n.id);
    });
    board.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    board.addEventListener('click', (e) => {
      const link = e.target.closest('a.internal-link');
      if (link) { e.preventDefault(); this.app.openLink(link.dataset.href, this.path, { newLeaf: true }); }
      const ext = e.target.closest('a.external-link');
      if (ext) { e.preventDefault(); this.app.openExternal(ext.getAttribute('href')); }
    });
    board.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const nodeEl = e.target.closest('[data-node]');
      if (nodeEl && !this.selection.has(nodeEl.dataset.node)) { this.selection = new Set([nodeEl.dataset.node]); this.render(); }
      this.app.contextMenu(e, 'canvas', { view: this, point: this.toBoard(e.clientX, e.clientY) });
    });
    this.el.querySelector('.canvas-toolbar').addEventListener('click', (e) => { const b = e.target.closest('[data-canvas]'); if (b) this.command(b.dataset.canvas); });
    this.el.querySelector('.canvas-selbar').addEventListener('click', (e) => {
      const sw = e.target.closest('[data-color]');
      if (sw) { this.setColor(sw.dataset.color); return; }
      const b = e.target.closest('[data-canvas]');
      if (b) this.command(b.dataset.canvas);
    });
    this.el.addEventListener('keydown', (e) => {
      if (e.target.closest('textarea, input')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === ' ') { this.space = true; board.classList.add('panning'); e.preventDefault(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.deleteSelection(); }
      else if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); this.redo(); }
      else if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); this.selection = new Set(this.data.nodes.map((n) => n.id)); this.render(); }
      else if (e.key === 'Escape') { this.selection = new Set(); this.render(); }
      else if (e.key === 'Enter' && this.selection.size === 1) { e.preventDefault(); this.editNode([...this.selection][0]); }
      else if (e.key.startsWith('Arrow') && this.selection.size) {
        e.preventDefault();
        const step = e.shiftKey ? 50 : 10;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        this.change((d) => { for (const n of d.nodes) if (this.selection.has(n.id)) { n.x += dx; n.y += dy; } });
      }
    });
    this.el.addEventListener('keyup', (e) => { if (e.key === ' ') { this.space = false; board.classList.remove('panning'); } });
    // Files dropped from the file list or the computer become cards.
    board.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('text/x-mymdshare-path') || e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
    board.addEventListener('drop', async (e) => {
      const p = this.toBoard(e.clientX, e.clientY);
      const vaultPath = e.dataTransfer?.getData('text/x-mymdshare-path');
      e.preventDefault();
      e.stopPropagation();
      if (vaultPath) { this.addNode({ type: 'file', file: vaultPath, width: 400, height: isNote(vaultPath) ? 400 : 300 }, p); return; }
      const files = [...(e.dataTransfer?.files ?? [])];
      for (const [k, file] of files.entries()) {
        const path = await this.app.saveAttachmentFile(file, this.path);
        if (path) this.addNode({ type: 'file', file: path, width: 400, height: 300 }, { x: p.x + k * 30, y: p.y + k * 30 });
      }
    });
  }

  onPointerDown(e) {
    if (e.target.closest('textarea, audio, video, iframe, a')) return;
    this.el.focus({ preventScroll: true });
    const start = { x: e.clientX, y: e.clientY };
    // Pan: Space, the middle button, or the right button dragged.
    if (this.space || e.button === 1) {
      e.preventDefault();
      const vx = this.view.x; const vy = this.view.y;
      this.drag(e, (ev) => { this.view.x = vx + ev.clientX - start.x; this.view.y = vy + ev.clientY - start.y; this.applyView(); });
      return;
    }
    if (e.button !== 0) return;
    const handle = e.target.closest('[data-handle]');
    const nodeEl = e.target.closest('[data-node]');
    if (handle && nodeEl) { e.preventDefault(); this.connectFrom(nodeEl.dataset.node, handle.dataset.handle, e); return; }
    const resize = e.target.closest('[data-resize]');
    if (resize && nodeEl) {
      e.preventDefault();
      const n = this.nodeById(nodeEl.dataset.node);
      const w0 = n.width; const h0 = n.height;
      const before = JSON.stringify(this.data);
      this.drag(e, (ev) => {
        n.width = Math.max(60, Math.round(w0 + (ev.clientX - start.x) / this.view.k));
        n.height = Math.max(40, Math.round(h0 + (ev.clientY - start.y) / this.view.k));
        Object.assign(nodeEl.style, { width: `${n.width}px`, height: `${n.height}px` });
        this.drawEdges();
      }, (moved) => { if (moved) { this.undoStack.push(before); this.redoStack = []; this.render(); this.scheduleSave(); } });
      return;
    }
    const edgeEl = e.target.closest('[data-edge]');
    if (edgeEl) { this.selection = new Set([edgeEl.dataset.edge]); this.render(); return; }
    if (nodeEl) {
      const id = nodeEl.dataset.node;
      if (e.shiftKey) { if (this.selection.has(id)) this.selection.delete(id); else this.selection.add(id); } else if (!this.selection.has(id)) this.selection = new Set([id]);
      this.render();
      // Moving a group moves what is inside it.
      const moving = new Set(this.selection);
      for (const g of this.data.nodes.filter((n) => n.type === 'group' && moving.has(n.id))) {
        for (const n of this.data.nodes) if (n !== g && n.x >= g.x && n.y >= g.y && n.x + n.width <= g.x + g.width && n.y + n.height <= g.y + g.height) moving.add(n.id);
      }
      const startPos = new Map(this.data.nodes.filter((n) => moving.has(n.id)).map((n) => [n.id, { x: n.x, y: n.y }]));
      const before = JSON.stringify(this.data);
      this.drag(e, (ev) => {
        const dx = (ev.clientX - start.x) / this.view.k;
        const dy = (ev.clientY - start.y) / this.view.k;
        for (const n of this.data.nodes) {
          const p = startPos.get(n.id);
          if (!p) continue;
          n.x = Math.round(p.x + dx); n.y = Math.round(p.y + dy);
          const el = this.nodesEl.querySelector(`[data-node="${CSS.escape(n.id)}"]`);
          if (el) { el.style.left = `${n.x}px`; el.style.top = `${n.y}px`; }
        }
        this.drawEdges();
      }, (moved) => { if (moved) { this.undoStack.push(before); this.redoStack = []; this.scheduleSave(); } });
      return;
    }
    // Box selection on the empty board.
    const marquee = this.el.querySelector('.canvas-marquee');
    const rect = this.board.getBoundingClientRect();
    if (!e.shiftKey) { this.selection = new Set(); this.render(); }
    const base = new Set(this.selection);
    this.drag(e, (ev) => {
      const x1 = Math.min(start.x, ev.clientX); const y1 = Math.min(start.y, ev.clientY);
      const x2 = Math.max(start.x, ev.clientX); const y2 = Math.max(start.y, ev.clientY);
      Object.assign(marquee.style, { left: `${x1 - rect.left}px`, top: `${y1 - rect.top}px`, width: `${x2 - x1}px`, height: `${y2 - y1}px` });
      marquee.hidden = false;
      const a = this.toBoard(x1, y1); const b = this.toBoard(x2, y2);
      this.selection = new Set(base);
      for (const n of this.data.nodes) if (n.x < b.x && n.x + n.width > a.x && n.y < b.y && n.y + n.height > a.y) this.selection.add(n.id);
      for (const el of this.nodesEl.querySelectorAll('[data-node]')) el.classList.toggle('is-selected', this.selection.has(el.dataset.node));
    }, () => { marquee.hidden = true; this.drawSelectionBar(); });
  }

  /** Drags a new arrow from a card's side; dropped on another card it connects them. */
  connectFrom(fromId, fromSide, e) {
    const from = this.nodeById(fromId);
    const a = this.anchor(from, fromSide);
    const ghost = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    ghost.setAttribute('class', 'line ghost');
    this.svg.append(ghost);
    this.drag(e, (ev) => {
      const p = this.toBoard(ev.clientX, ev.clientY);
      ghost.setAttribute('d', `M${a.x},${a.y} L${p.x},${p.y}`);
    }, () => {
      ghost.remove();
    }, (ev) => {
      const target = this.el.ownerDocument.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-node]');
      if (!target || target.dataset.node === fromId) return;
      const to = this.nodeById(target.dataset.node);
      const p = this.toBoard(ev.clientX, ev.clientY);
      const toSide = SIDES.map((side) => [side, Math.hypot(this.anchor(to, side).x - p.x, this.anchor(to, side).y - p.y)]).sort((x, y) => x[1] - y[1])[0][0];
      this.change((d) => d.edges.push({ id: newId(), fromNode: fromId, fromSide, toNode: to.id, toSide, toEnd: 'arrow' }));
    });
  }

  drag(e, move, end = () => {}, drop = null) {
    const target = e.target;
    target.setPointerCapture?.(e.pointerId);
    let moved = false;
    const onMove = (ev) => { if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return; moved = true; move(ev); };
    const win = this.el.ownerDocument.defaultView ?? window;
    const onUp = (ev) => {
      win.removeEventListener('pointermove', onMove, true);
      win.removeEventListener('pointerup', onUp, true);
      end(moved, ev);
      if (moved) drop?.(ev);
    };
    win.addEventListener('pointermove', onMove, true);
    win.addEventListener('pointerup', onUp, true);
  }

  vaultChanged() { this.render(); }
  settingsChanged() {}
  focus() { this.el.focus({ preventScroll: true }); }
  destroy() { if (this.saveTimer) this.save(); this.el.remove(); }
}
