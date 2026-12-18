// The PDF viewer and editor: pages drawn by the core (pdfcore renders them to PNG), a text layer for
// selecting and copying, an annotation layer (highlights, notes, ink, shapes, stamps) and page tools.
// Undo keeps the document's bytes before each change and opens them again.
import { escapeHtml, pointerDrag, clamp } from '../ui/dom.js';

const UNDO_LIMIT = 40;
const PT = 96 / 72; // CSS px per point at 100 %
let uid = 0;
const newId = () => `a${Date.now().toString(36)}${(uid += 1).toString(36)}`;

export const ANNOT_TOOLS = ['select', 'hand', 'highlight', 'underline', 'strikeout', 'squiggly', 'note', 'freeText', 'ink', 'square', 'circle', 'line', 'arrow', 'stamp', 'redact', 'eraser'];
export const TOOL_COLORS = { highlight: '#ffeb3b', underline: '#1e88e5', strikeout: '#e53935', squiggly: '#43a047', note: '#ffc107', freeText: '#d32f2f', ink: '#1e88e5', square: '#e53935', circle: '#e53935', line: '#e53935', arrow: '#e53935', stamp: '#2e7d32', redact: '#000000' };

export class PdfEditor {
  constructor(host, ctx, doc) {
    this.type = 'pdf';
    this.ctx = ctx;
    this.doc = doc;
    this.zoom = 1; // 1 = 100 %
    this.fit = 'width'; // width | page | null
    this.page = 0;
    this.tool = 'select';
    this.toolColor = { ...TOOL_COLORS };
    this.strokeWidth = 2;
    this.annots = new Map(); // page → [Annot]
    this.texts = new Map(); // page → items
    this.rendered = new Map(); // page → zoom it was drawn at
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;
    this.selectedAnnot = null;
    this.found = [];
    this.foundIndex = -1;
    this.el = document.createElement('div');
    this.el.className = 'pdf-editor office-editor';
    this.el.innerHTML = '<div class="pdf-scroll" tabindex="0"><div class="pdf-pages"></div></div>';
    host.append(this.el);
    this.scroll = this.el.querySelector('.pdf-scroll');
    this.pagesEl = this.el.querySelector('.pdf-pages');
    this.observer = new IntersectionObserver((entries) => this.onVisible(entries), { root: this.scroll, rootMargin: '600px 0px' });
    this.resizeObserver = new ResizeObserver(() => { if (this.fit) requestAnimationFrame(() => this.applyFit()); });
    this.resizeObserver.observe(this.scroll);
    this.wire();
    this.build();
  }

  get pageCount() { return this.doc.pages.length; }
  get scale() { return this.zoom * PT; } // px per point

  // ───────────────────────── layout and drawing

  build() {
    this.observer.disconnect();
    this.rendered.clear();
    this.pagesEl.innerHTML = this.doc.pages.map((p, i) => `<div class="pdf-page" data-page="${i}"><img class="pdf-img" alt="" draggable="false"/><div class="pdf-text"></div><svg class="pdf-annots"></svg><span class="pdf-page-num">${i + 1}</span></div>`).join('');
    this.applyFit(false);
    this.sizePages();
    for (const node of this.pagesEl.children) this.observer.observe(node);
  }

  applyFit(redraw = true) {
    if (!this.fit) return;
    const box = this.scroll.getBoundingClientRect();
    if (!box.width) return;
    const page = this.doc.pages[this.page] ?? this.doc.pages[0];
    if (!page) return;
    const byWidth = (this.scroll.clientWidth - 56) / (page.width * PT);
    const byPage = Math.min(byWidth, (box.height - 32) / (page.height * PT));
    const next = clamp(this.fit === 'page' ? byPage : byWidth, 0.1, 8);
    if (Math.abs(next - this.zoom) < 0.001) return;
    this.zoom = next;
    if (redraw) this.relayout();
  }

  sizePages() {
    this.doc.pages.forEach((p, i) => {
      const node = this.pagesEl.children[i];
      if (!node) return;
      node.style.width = `${p.width * this.scale}px`;
      node.style.height = `${p.height * this.scale}px`;
    });
  }

  relayout() {
    const anchor = this.page;
    this.sizePages();
    this.rendered.clear();
    for (const node of this.pagesEl.children) { this.observer.unobserve(node); this.observer.observe(node); }
    this.scrollToPage(anchor, false);
    this.ctx.refresh(this, 'zoom');
  }

  onVisible(entries) {
    for (const entry of entries) {
      const i = Number(entry.target.dataset.page);
      if (entry.isIntersecting) this.drawPage(i);
    }
  }

  async drawPage(i) {
    const node = this.pagesEl.children[i];
    if (!node || this.rendered.get(i) === this.zoom) return;
    const zoom = this.zoom;
    this.rendered.set(i, zoom);
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    try {
      const out = await this.ctx.core('pdf.render', { id: this.doc.id, page: i, scale: zoom * PT * dpr, annots: false });
      if (this.rendered.get(i) !== zoom) return;
      node.querySelector('.pdf-img').src = `data:image/png;base64,${out.png}`;
    } catch (error) { this.rendered.delete(i); node.classList.add('failed'); this.ctx.showError?.(error); return; }
    if (!this.texts.has(i)) this.texts.set(i, (await this.ctx.core('pdf.text', { id: this.doc.id, page: i }).catch(() => ({ items: [] }))).items ?? []);
    if (!this.annots.has(i)) this.annots.set(i, await this.ctx.core('pdf.annots', { id: this.doc.id, page: i }).catch(() => []));
    this.drawText(i);
    this.drawAnnots(i);
  }

  drawText(i) {
    const node = this.pagesEl.children[i];
    const layer = node?.querySelector('.pdf-text');
    if (!layer) return;
    const s = this.scale;
    layer.innerHTML = (this.texts.get(i) ?? []).map((it, k) => `<span data-k="${k}" style="left:${it.x * s}px;top:${it.y * s}px;font-size:${(it.size || it.h) * s}px;width:${it.w * s}px;height:${it.h * s}px;${it.dir === 'ttb' ? 'writing-mode:vertical-rl;' : ''}">${escapeHtml(it.str)}</span>`).join('');
    // Stretch each run to its real width so selections line up with the picture.
    for (const span of layer.children) {
      const it = this.texts.get(i)[Number(span.dataset.k)];
      const natural = span.scrollWidth;
      if (natural > 0 && it.dir !== 'ttb') span.style.transform = `scaleX(${(it.w * s) / natural})`;
    }
  }

  drawAnnots(i) {
    const node = this.pagesEl.children[i];
    const svg = node?.querySelector('.pdf-annots');
    if (!svg) return;
    const s = this.scale;
    const p = this.doc.pages[i];
    svg.setAttribute('width', p.width * s);
    svg.setAttribute('height', p.height * s);
    svg.setAttribute('viewBox', `0 0 ${p.width} ${p.height}`);
    const found = this.found.filter((f) => f.page === i);
    svg.innerHTML = (this.annots.get(i) ?? []).map((a) => annotSvg(a, a.id === this.selectedAnnot?.id)).join('')
      + found.map((f) => f.rects.map((r) => `<rect class="pdf-found ${this.found[this.foundIndex] === f ? 'current' : ''}" x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}"/>`).join('')).join('');
  }

  scrollToPage(i, smooth = true) {
    const node = this.pagesEl.children[clamp(i, 0, this.pageCount - 1)];
    if (!node) return;
    // The page asked for stays current while the view scrolls there (and at the end, where the
    // last pages may never reach the top).
    this.pinned = true;
    this.scroll.scrollTo({ top: node.offsetTop - 12, behavior: smooth ? 'smooth' : 'auto' });
    this.page = clamp(i, 0, this.pageCount - 1);
    this.ctx.refresh(this, 'page');
  }

  go(i) { this.scrollToPage(i); }

  currentPageFromScroll() {
    const mid = this.scroll.scrollTop + this.scroll.clientHeight / 3;
    let page = 0;
    for (const node of this.pagesEl.children) { if (node.offsetTop <= mid) page = Number(node.dataset.page); else break; }
    return page;
  }

  setZoom(zoom) {
    if (zoom === 'width' || zoom === 'page') { this.fit = zoom; this.zoom = 0; this.applyFit(); return; }
    this.fit = null;
    this.zoom = clamp(zoom, 0.1, 8);
    this.relayout();
  }

  zoomPercent() { return Math.round(this.zoom * 100); }

  // ───────────────────────── events

  wire() {
    this.scroll.addEventListener('scroll', () => {
      if (this.pinned) return;
      const page = this.currentPageFromScroll();
      if (page !== this.page) { this.page = page; this.ctx.refresh(this, 'page'); }
    }, { passive: true });
    // A page asked for stays current until the reader scrolls (wheel, scroll bar, keys, touch): a layout that
    // settles after the jump (pages sized, fit width) must not move the current page.
    const unpin = () => { this.pinned = false; };
    for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart']) this.scroll.addEventListener(type, unpin, { passive: true });
    this.scroll.addEventListener('wheel', (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      this.setZoom(this.zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
    }, { passive: false });
    this.scroll.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    this.scroll.addEventListener('pointerup', (event) => this.onPointerUp(event));
    this.scroll.addEventListener('dblclick', (event) => {
      const hit = this.annotAt(event);
      if (hit && ['note', 'text', 'freeText'].includes(hit.annot.type)) this.ctx.editAnnot?.(this, hit.annot);
    });
    this.scroll.addEventListener('keydown', (event) => this.onKey(event));
    this.scroll.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const hit = this.annotAt(event);
      if (hit) this.selectAnnot(hit.annot);
      this.ctx.contextMenu?.(this, event, hit?.annot ?? null);
    });
    this.scroll.addEventListener('copy', (event) => {
      const text = getSelection().toString();
      if (!text) return;
      event.preventDefault();
      event.clipboardData.setData('text/plain', text.replace(/\n{3,}/g, '\n\n'));
    });
  }

  pageAt(event) {
    const node = event.target.closest?.('.pdf-page');
    if (!node) return null;
    const box = node.getBoundingClientRect();
    return { page: Number(node.dataset.page), x: (event.clientX - box.left) / this.scale, y: (event.clientY - box.top) / this.scale, node };
  }

  annotAt(event) {
    const at = this.pageAt(event);
    if (!at) return null;
    const list = this.annots.get(at.page) ?? [];
    for (let k = list.length - 1; k >= 0; k -= 1) {
      const a = list[k];
      const [x, y, w, h] = a.rect;
      const pad = 3;
      if (at.x >= x - pad && at.x <= x + w + pad && at.y >= y - pad && at.y <= y + h + pad) return { annot: a, at };
    }
    return null;
  }

  selectAnnot(annot) {
    const pages = new Set([this.selectedAnnot?.page, annot?.page]);
    this.selectedAnnot = annot;
    for (const p of pages) if (p !== undefined && p !== null) this.drawAnnots(p);
    this.ctx.refresh(this, 'selection');
  }

  onPointerDown(event) {
    if (event.button !== 0) return;
    const at = this.pageAt(event);
    const tool = this.tool;
    if (tool === 'hand' || (event.button === 1)) { this.pan(event); return; }
    if (!at) return;
    if (tool === 'select') {
      const hit = this.annotAt(event);
      if (hit && !event.target.closest('.pdf-text span')) { event.preventDefault(); this.selectAnnot(hit.annot); this.dragAnnot(event, hit.annot); return; }
      if (this.selectedAnnot) this.selectAnnot(null);
      return;
    }
    if (['highlight', 'underline', 'strikeout', 'squiggly'].includes(tool)) return; // text selection, finished on pointerup
    event.preventDefault();
    if (tool === 'eraser') { const hit = this.annotAt(event); if (hit) this.removeAnnot(hit.annot); return; }
    if (tool === 'note') { this.addAnnot({ type: 'text', page: at.page, rect: [at.x - 10, at.y - 10, 20, 20], contents: '' }, { edit: true }); return; }
    if (tool === 'stamp') { this.ctx.chooseStamp?.(this, at); return; }
    if (tool === 'ink') { this.drawInk(event, at); return; }
    this.drawBox(event, at, tool);
  }

  onPointerUp(event) {
    const tool = this.tool;
    if (!['highlight', 'underline', 'strikeout', 'squiggly'].includes(tool)) return;
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return;
    const at = this.pageAt(event) ?? this.pageAt({ target: sel.anchorNode?.parentElement, clientX: 0, clientY: 0 });
    if (!at) return;
    const node = this.pagesEl.children[at.page];
    const box = node.getBoundingClientRect();
    const s = this.scale;
    const quads = mergeRects([...sel.getRangeAt(0).getClientRects()].filter((r) => r.width > 1 && r.height > 1 && r.top >= box.top - 2 && r.bottom <= box.bottom + 2).map((r) => [(r.left - box.left) / s, (r.top - box.top) / s, r.width / s, r.height / s]));
    if (!quads.length) return;
    const text = sel.toString();
    sel.removeAllRanges();
    const x1 = Math.min(...quads.map((q) => q[0])); const y1 = Math.min(...quads.map((q) => q[1]));
    const x2 = Math.max(...quads.map((q) => q[0] + q[2])); const y2 = Math.max(...quads.map((q) => q[1] + q[3]));
    this.addAnnot({ type: tool, page: at.page, rect: [x1, y1, x2 - x1, y2 - y1], quads, contents: text, opacity: tool === 'highlight' ? 0.4 : 1 });
  }

  pan(event) {
    const top = this.scroll.scrollTop; const left = this.scroll.scrollLeft;
    this.scroll.classList.add('panning');
    pointerDrag(event, { threshold: 0, move: (dx, dy) => { this.scroll.scrollTop = top - dy; this.scroll.scrollLeft = left - dx; }, end: () => this.scroll.classList.remove('panning') });
  }

  drawBox(event, start, tool) {
    const svg = start.node.querySelector('.pdf-annots');
    const ghost = document.createElementNS('http://www.w3.org/2000/svg', tool === 'circle' ? 'ellipse' : tool === 'line' || tool === 'arrow' ? 'line' : 'rect');
    ghost.setAttribute('class', 'pdf-ghost');
    svg.append(ghost);
    let end = start;
    pointerDrag(event, {
      threshold: 0,
      move: (dx, dy) => {
        end = { x: start.x + dx / this.scale, y: start.y + dy / this.scale };
        const x = Math.min(start.x, end.x); const y = Math.min(start.y, end.y); const w = Math.abs(end.x - start.x); const h = Math.abs(end.y - start.y);
        if (tool === 'circle') { ghost.setAttribute('cx', x + w / 2); ghost.setAttribute('cy', y + h / 2); ghost.setAttribute('rx', w / 2); ghost.setAttribute('ry', h / 2); }
        else if (tool === 'line' || tool === 'arrow') { ghost.setAttribute('x1', start.x); ghost.setAttribute('y1', start.y); ghost.setAttribute('x2', end.x); ghost.setAttribute('y2', end.y); }
        else { ghost.setAttribute('x', x); ghost.setAttribute('y', y); ghost.setAttribute('width', w); ghost.setAttribute('height', h); }
      },
      end: (e, moved) => {
        ghost.remove();
        let x = Math.min(start.x, end.x); let y = Math.min(start.y, end.y); let w = Math.abs(end.x - start.x); let h = Math.abs(end.y - start.y);
        if (!moved || (w < 3 && h < 3)) {
          if (tool !== 'freeText') return;
          w = 180; h = 28; x = start.x; y = start.y;
        }
        const color = this.toolColor[tool];
        if (tool === 'line' || tool === 'arrow') { this.addAnnot({ type: tool, page: start.page, rect: [x, y, Math.max(w, 1), Math.max(h, 1)], points: [[[start.x, start.y], [end.x, end.y]]], color, width: this.strokeWidth }); return; }
        if (tool === 'redact') { this.redact(start.page, [[x, y, w, h]]); return; }
        if (tool === 'freeText') { this.addAnnot({ type: 'freeText', page: start.page, rect: [x, y, w, h], color, contents: '', fontSize: 14 }, { edit: true }); return; }
        this.addAnnot({ type: tool, page: start.page, rect: [x, y, w, h], color, width: this.strokeWidth });
      },
    });
  }

  drawInk(event, start) {
    const svg = start.node.querySelector('.pdf-annots');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    path.setAttribute('class', 'pdf-ink-ghost');
    path.setAttribute('stroke', this.toolColor.ink);
    path.setAttribute('stroke-width', this.strokeWidth);
    svg.append(path);
    const pts = [[start.x, start.y]];
    pointerDrag(event, {
      threshold: 0,
      move: (dx, dy) => { pts.push([start.x + dx / this.scale, start.y + dy / this.scale]); path.setAttribute('points', pts.map((p) => p.join(',')).join(' ')); },
      end: () => {
        path.remove();
        if (pts.length < 2) return;
        const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
        const x = Math.min(...xs); const y = Math.min(...ys);
        this.addAnnot({ type: 'ink', page: start.page, rect: [x, y, Math.max(1, Math.max(...xs) - x), Math.max(1, Math.max(...ys) - y)], points: [simplify(pts, 0.6)], color: this.toolColor.ink, width: this.strokeWidth });
      },
    });
  }

  dragAnnot(event, annot) {
    const start = JSON.parse(JSON.stringify(annot));
    let moved = false;
    pointerDrag(event, {
      move: (dx, dy) => {
        moved = true;
        const mx = dx / this.scale; const my = dy / this.scale;
        annot.rect = [start.rect[0] + mx, start.rect[1] + my, start.rect[2], start.rect[3]];
        if (start.quads) annot.quads = start.quads.map((q) => [q[0] + mx, q[1] + my, q[2], q[3]]);
        if (start.points) annot.points = start.points.map((list) => list.map(([x, y]) => [x + mx, y + my]));
        this.drawAnnots(annot.page);
      },
      end: () => { if (moved) this.edit('moveAnnot', [{ op: 'updateAnnot', annot }]); },
    });
  }

  onKey(event) {
    if ((event.key === 'Delete' || event.key === 'Backspace') && this.selectedAnnot) { event.preventDefault(); this.removeAnnot(this.selectedAnnot); return; }
    if (event.key === 'Escape') { if (this.tool !== 'select') this.ctx.setTool?.(this, 'select'); else this.selectAnnot(null); return; }
    const pageKeys = { PageDown: 1, PageUp: -1 };
    if (pageKeys[event.key] && this.fit === 'page') { event.preventDefault(); this.go(this.page + pageKeys[event.key]); return; }
    if (event.key === 'Home' && event.ctrlKey) { event.preventDefault(); this.go(0); }
    if (event.key === 'End' && event.ctrlKey) { event.preventDefault(); this.go(this.pageCount - 1); }
  }

  setTool(tool) {
    this.tool = tool;
    this.el.dataset.tool = tool;
    getSelection().removeAllRanges();
    this.scroll.focus({ preventScroll: true });
  }

  // ───────────────────────── editing

  /** Runs ops on the document; the bytes before go on the undo stack. */
  async edit(label, ops, { keepView = true } = {}) {
    const before = await this.ctx.core('pdf.bytes', { id: this.doc.id });
    try {
      const doc = await this.ctx.core('pdf.edit', { id: this.doc.id, ops });
      this.undoStack.push({ label, bytes: before });
      if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
      this.redoStack = [];
      this.afterChange(doc, ops, keepView);
    } catch (error) { this.ctx.showError?.(error); }
  }

  afterChange(doc, ops, keepView = true) {
    const structural = !ops || ops.some((o) => !['addAnnot', 'updateAnnot', 'removeAnnot', 'setMeta'].includes(o.op));
    this.doc = { ...doc, id: doc.id ?? this.doc.id };
    this.dirty = true;
    this.editCount = (this.editCount ?? 0) + 1; // page pictures (thumbnails) made before are stale
    if (structural) {
      this.texts.clear(); this.annots.clear(); this.found = [];
      const page = this.page;
      this.build();
      if (keepView) this.scrollToPage(Math.min(page, this.pageCount - 1), false);
    } else {
      const pages = new Set(ops.map((o) => o.annot?.page ?? o.page).filter((p) => p !== undefined));
      if (ops.some((o) => o.op === 'removeAnnot')) this.annots.clear();
      for (const p of pages) this.annots.delete(p);
      for (const [i] of this.rendered) this.refreshAnnots(i);
    }
    this.ctx.changed(this);
  }

  async refreshAnnots(i) {
    this.annots.set(i, await this.ctx.core('pdf.annots', { id: this.doc.id, page: i }).catch(() => []));
    this.drawAnnots(i);
  }

  async addAnnot(annot, { edit = false } = {}) {
    const full = { id: newId(), color: this.toolColor[annot.type] ?? '#ffeb3b', opacity: 1, author: this.ctx.author?.() ?? '', ...annot };
    await this.edit('annot', [{ op: 'addAnnot', annot: full }]);
    const list = this.annots.get(full.page) ?? [];
    const placed = list.find((a) => a.id === full.id) ?? full;
    this.selectAnnot(placed);
    if (edit) this.ctx.editAnnot?.(this, placed, true);
  }

  updateAnnot(annot, label = 'annot') { return this.edit(label, [{ op: 'updateAnnot', annot }]); }

  async removeAnnot(annot) {
    if (this.selectedAnnot?.id === annot.id) this.selectedAnnot = null;
    await this.edit('removeAnnot', [{ op: 'removeAnnot', id: annot.id }]);
  }

  redact(page, rects) { return this.edit('redact', [{ op: 'redact', page, rects }]); }

  async reopen(bytes) {
    const old = this.doc.id;
    const doc = await this.ctx.core('pdf.open', { name: this.doc.name ?? 'document.pdf', data: bytes });
    await this.ctx.core('pdf.close', { id: old }).catch(() => {});
    this.doc = doc;
    this.texts.clear(); this.annots.clear(); this.found = []; this.selectedAnnot = null;
    const page = this.page;
    this.build();
    this.scrollToPage(Math.min(page, this.pageCount - 1), false);
    this.ctx.changed(this);
  }

  async undo() {
    const step = this.undoStack.pop();
    if (!step) return;
    this.redoStack.push({ label: step.label, bytes: await this.ctx.core('pdf.bytes', { id: this.doc.id }) });
    await this.reopen(step.bytes);
    this.dirty = true;
  }

  async redo() {
    const step = this.redoStack.pop();
    if (!step) return;
    this.undoStack.push({ label: step.label, bytes: await this.ctx.core('pdf.bytes', { id: this.doc.id }) });
    await this.reopen(step.bytes);
    this.dirty = true;
  }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }

  // ───────────────────────── search, text, files

  async search(query, opts = {}) {
    this.found = query ? await this.ctx.core('pdf.search', { id: this.doc.id, query, matchCase: Boolean(opts.caseSensitive), wholeWord: Boolean(opts.wholeWord) }).catch(() => []) : [];
    this.foundIndex = this.found.length ? 0 : -1;
    for (const [i] of this.rendered) this.drawAnnots(i);
    if (this.found.length) this.showFound(0);
    return this.found;
  }

  showFound(index) {
    if (!this.found.length) return;
    this.foundIndex = (index + this.found.length) % this.found.length;
    const f = this.found[this.foundIndex];
    const node = this.pagesEl.children[f.page];
    if (node) {
      const y = node.offsetTop + (f.rects[0]?.[1] ?? 0) * this.scale - this.scroll.clientHeight / 3;
      this.pinned = true;
      this.scroll.scrollTo({ top: y, behavior: 'smooth' });
    }
    this.page = f.page;
    for (const [i] of this.rendered) this.drawAnnots(i);
    this.ctx.refresh(this, 'found');
  }

  selectAll() {
    const layer = this.pagesEl.children[this.page]?.querySelector('.pdf-text');
    if (!layer) return;
    const range = document.createRange(); range.selectNodeContents(layer);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
  }

  copy() { document.execCommand('copy'); }

  async bytes(format = 'pdf') {
    if (format === 'txt') {
      const pages = await this.ctx.core('pdf.toText', { id: this.doc.id });
      return btoa(unescape(encodeURIComponent(pages.join('\n\f\n'))));
    }
    return this.ctx.core('pdf.bytes', { id: this.doc.id });
  }

  /** A page as a PNG data URL (for "export as picture"). */
  async pagePng(i, scale = 2) {
    const out = await this.ctx.core('pdf.render', { id: this.doc.id, page: i, scale, annots: true });
    return out.png;
  }

  focus() { this.scroll.focus({ preventScroll: true }); }
  layout() { if (this.fit) this.applyFit(); }

  destroy() {
    this.observer.disconnect();
    this.resizeObserver.disconnect();
    this.ctx.core('pdf.close', { id: this.doc.id }).catch(() => {});
    this.el.remove();
  }
}

// ───────────────────────── helpers

/** One annotation as SVG (in page points). */
export function annotSvg(a, selected) {
  const [x, y, w, h] = a.rect ?? [0, 0, 0, 0];
  const color = escapeHtml(a.color ?? '#ffeb3b');
  const op = a.opacity ?? 1;
  const sw = a.width ?? 2;
  const sel = selected ? `<rect class="pdf-annot-sel" x="${x - 3}" y="${y - 3}" width="${w + 6}" height="${h + 6}"/>` : '';
  const quads = a.quads?.length ? a.quads : [a.rect];
  let body = '';
  switch (a.type) {
    case 'highlight': body = quads.map((q) => `<rect x="${q[0]}" y="${q[1]}" width="${q[2]}" height="${q[3]}" fill="${color}" fill-opacity="${op}" style="mix-blend-mode:multiply"/>`).join(''); break;
    case 'underline': body = quads.map((q) => `<line x1="${q[0]}" y1="${q[1] + q[3] - 0.8}" x2="${q[0] + q[2]}" y2="${q[1] + q[3] - 0.8}" stroke="${color}" stroke-width="1.2"/>`).join(''); break;
    case 'strikeout': body = quads.map((q) => `<line x1="${q[0]}" y1="${q[1] + q[3] / 2}" x2="${q[0] + q[2]}" y2="${q[1] + q[3] / 2}" stroke="${color}" stroke-width="1.2"/>`).join(''); break;
    case 'squiggly': body = quads.map((q) => { let d = `M${q[0]} ${q[1] + q[3] - 1}`; for (let k = 0, X = q[0]; X < q[0] + q[2]; X += 2, k += 1) d += ` L${X + 2} ${q[1] + q[3] - (k % 2 ? 1 : 2.5)}`; return `<path d="${d}" fill="none" stroke="${color}" stroke-width="0.9"/>`; }).join(''); break;
    case 'text': body = `<g transform="translate(${x} ${y}) scale(${w / 20} ${h / 20})"><path d="M2 2h16v12H9l-4 4v-4H2z" fill="${color}" stroke="#5d4037" stroke-width="1"/><path d="M5 6h10M5 9h8" stroke="#5d4037" stroke-width="1"/></g>`; break;
    case 'freeText': body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${selected ? color : 'none'}" stroke-dasharray="3 2" stroke-width="0.6"/><foreignObject x="${x}" y="${y}" width="${w}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml" class="pdf-freetext" style="color:${color};font-size:${a.fontSize ?? 14}px">${escapeHtml(a.contents ?? '')}</div></foreignObject>`; break;
    case 'ink': body = (a.points ?? []).map((list) => `<polyline points="${list.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="${op}"/>`).join(''); break;
    case 'square': body = `<rect x="${x + sw / 2}" y="${y + sw / 2}" width="${Math.max(0, w - sw)}" height="${Math.max(0, h - sw)}" fill="${a.fill ?? 'none'}" stroke="${color}" stroke-width="${sw}" stroke-opacity="${op}"/>`; break;
    case 'circle': body = `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${Math.max(0, w / 2 - sw / 2)}" ry="${Math.max(0, h / 2 - sw / 2)}" fill="${a.fill ?? 'none'}" stroke="${color}" stroke-width="${sw}" stroke-opacity="${op}"/>`; break;
    case 'line': case 'arrow': {
      const [[x1, y1], [x2, y2]] = a.points?.[0] ?? [[x, y], [x + w, y + h]];
      const head = a.type === 'arrow' ? (() => { const ang = Math.atan2(y2 - y1, x2 - x1); const L = 6 + sw * 2; return `<path d="M${x2} ${y2} L${x2 - L * Math.cos(ang - 0.45)} ${y2 - L * Math.sin(ang - 0.45)} L${x2 - L * Math.cos(ang + 0.45)} ${y2 - L * Math.sin(ang + 0.45)}Z" fill="${color}"/>`; })() : '';
      body = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round"/>${head}`;
      break;
    }
    case 'stamp': body = `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="none" stroke="${color}" stroke-width="2.5"/><text x="${x + w / 2}" y="${y + h / 2}" fill="${color}" font-size="${Math.min(h * 0.55, w / Math.max(3, (a.contents ?? '').length) * 1.6)}" font-weight="700" text-anchor="middle" dominant-baseline="central" font-family="sans-serif">${escapeHtml(a.contents ?? '')}</text></g>`; break;
    case 'link': body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="transparent" class="pdf-link"/>`; break;
    default: body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${color}"/>`;
  }
  return `<g class="pdf-annot" data-annot="${escapeHtml(a.id ?? '')}">${body}${sel}</g>`;
}

/** Joins selection rectangles on the same line. */
function mergeRects(rects) {
  const out = [];
  for (const r of rects.sort((a, b) => a[1] - b[1] || a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - r[1]) < 2 && Math.abs(last[3] - r[3]) < 3 && r[0] <= last[0] + last[2] + 3) {
      const x2 = Math.max(last[0] + last[2], r[0] + r[2]);
      last[2] = x2 - last[0];
    } else out.push([...r]);
  }
  return out;
}

/** Fewer points along a pen stroke (Ramer–Douglas–Peucker). */
function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points[points.length - 1]];
  let max = 0; let index = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i];
    const d = Math.abs((b[1] - a[1]) * p[0] - (b[0] - a[0]) * p[1] + b[0] * a[1] - b[1] * a[0]) / (Math.hypot(b[1] - a[1], b[0] - a[0]) || 1);
    if (d > max) { max = d; index = i; }
  }
  if (max <= tolerance) return [a, b];
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)];
}
