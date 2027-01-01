// The diagram editor: a drawing (core/document.js) on a canvas (canvas.js), with the interface the app
// expects of every office editor. It is also what the canvas talks to: selection, tools, live changes and
// everything a drag, a key or a click on the canvas changes, each as one undo step.
import { CanvasView } from './canvas.js';
import { DiagramDocument } from './core/document.js';
import { normalizeDocument, serialize, parseDiagram } from './core/format.js';
import * as D from './core/diagram.js';
import { center, shapeBounds, unionBounds } from './core/geometry.js';
import { masterById, hasMaster } from './core/stencils.js';
import { resolveConnectorStyle, resolveShapeStyle } from './core/designs.js';
import { shapesFromText } from './core/interop.js';
import { CANVAS_ZOOM, measure } from './dom.js';
import { diagramIn, diagramPicture, isDiagramPicture, readDiagram } from './picture.js';
import { fromElements, htmlBlocks, slideItems, tableShapes, tabRows } from './exchange.js';
import { slidesIn } from '../slide/viewparts.js';
import { t, getLanguage } from '../i18n.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const SETTINGS_KEY = 'myomnidocs.diagram';
const DEFAULTS = {
  showRulers: true, showGrid: true, showGuides: true, showPageBreaks: true, showMinimap: false, showConnectionPoints: true,
  snapToGrid: true, snapToShapes: true, smartGuides: true, autoConnect: true, gridSize: 'normal', wheelZoom: false, defaultRoute: 'orthogonal',
};

let settings = null;
/** The canvas options (kept for the next time; every open diagram shares them). */
export function diagramSettings() {
  if (!settings) { try { settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') }; } catch { settings = { ...DEFAULTS }; } }
  return settings;
}
export function setDiagramSetting(key, value) {
  diagramSettings()[key] = value;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* private mode */ }
}

const MY_SHAPES = 'myomnidocs.diagramShapes';
export function myShapes() { try { return JSON.parse(localStorage.getItem(MY_SHAPES) ?? '[]'); } catch { return []; } }
export function storeMyShapes(list) { localStorage.setItem(MY_SHAPES, JSON.stringify(list)); }

/** A picture's size in px. */
const pictureSize = (src) => new Promise((resolve) => { const img = new Image(); img.onload = () => resolve([img.naturalWidth || 320, img.naturalHeight || 240]); img.onerror = () => resolve([320, 240]); img.src = src; });

export class DiagramEditor {
  constructor(host, ctx, data) {
    this.type = 'diagram';
    this.ctx = ctx;
    this.measure = measure;
    this.t = (key) => t(`diagram.${key}`);
    const { shown, ...doc } = data ?? {};
    this.file = new DiagramDocument(normalizeDocument(doc.pages ? doc : D.createDocument({ language: getLanguage() }), getLanguage()));
    if (shown && this.file.doc.pages.some((p) => p.id === shown)) this.file.view.pageId = shown;
    this.state = { guide: null };
    this.picked = { ids: [], primary: null };
    this.toolId = 'pointer';
    this.painter = null;
    this.paintSource = null;
    this.changedByHand = false;
    this.el = document.createElement('div');
    this.el.className = 'office-editor dg-editor';
    host.append(this.el);
    this.view = new CanvasView(this, this.el);
    this.el.addEventListener('keydown', (event) => this.onKey(event));
    this.el.addEventListener('paste', (event) => this.onPaste(event));
    this.el.addEventListener('copy', (event) => { if (this.view.editing) return; event.preventDefault(); this.copy(false); });
    this.el.addEventListener('cut', (event) => { if (this.view.editing) return; event.preventDefault(); this.copy(true); });
    this.themeWatch = new MutationObserver(() => { if (!this.el.hidden) this.draw(); });
    this.themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
    this.drawn = false;
  }

  // ───────────────────────── what the app asks of an editor

  get drawing() { return this.file.doc; }
  /** The text being written in a shape (the app leaves its keys alone), or null. */
  get editing() { return this.view?.editing ?? null; }
  get dirty() { return this.changedByHand || this.file.dirty; }
  set dirty(value) { this.changedByHand = Boolean(value); if (!value) this.file.markSaved(null); }
  get zoom() { return (this.file.view.zoom ?? 100) / 100; }
  zoomPercent() { return Math.round(this.file.view.zoom ?? 100); }
  setZoom(zoom) {
    if (zoom === 'page' || zoom === 0) this.view.fitPage();
    else if (zoom === 'width') this.view.fitWidth();
    else this.view.zoomTo(Math.max(CANVAS_ZOOM.min, Math.min(CANVAS_ZOOM.max, zoom * 100)));
  }

  layout() {
    if (this.el.hidden || !this.el.clientWidth) return;
    if (this.drawn) { this.draw(); return; }
    this.drawn = true;
    this.view.render();
  }
  /** Draws again what shows (the drawing, the marks, the tabs). */
  draw() { if (this.el.clientWidth && this.drawn) this.view.update(); }
  focus() { if (!this.el.hidden && !this.view.editing) this.view.scroll.focus({ preventScroll: true }); }
  destroy() { this.themeWatch.disconnect(); this.view.destroy(); this.el.remove(); }

  canUndo() { return Boolean(this.file.history.canUndo); }
  canRedo() { return Boolean(this.file.history.canRedo); }
  undo() { this.step('undo'); }
  redo() { this.step('redo'); }
  step(way) {
    this.view.finishTextEdit();
    if (this.file[way]() === null) return;
    this.afterChange();
  }
  history() { return this.file.history; }

  /** The file's bytes (base64) in one of the kind's formats: made by the kind (exports.js). */
  async bytes(format) { this.view.finishTextEdit(); return this.ctx.writeFormat(this, format); }
  text(template = false) { return serialize(this.drawing, { template }); }

  selectAll() { this.select(this.page().shapes.filter((s) => !s.groupId && D.layerState(this.page(), s).visible && !D.layerState(this.page(), s).locked).map((s) => s.id)); }

  // ───────────────────────── what the canvas asks for

  doc() { return this.file; }
  tab() { return this.file; }
  page() { return this.file.page; }
  settings() { return diagramSettings(); }
  tool() { return this.toolId; }
  selection() { return this.picked; }
  language() { return getLanguage() === 'en' ? 'en' : 'ko'; }
  formatPainter() { return this.painter; }
  run(id) { this.ctx.run({ pageNew: 'dia.pageNew', pagePrev: 'dia.pagePrev', pageNext: 'dia.pageNext', pointer: 'dia.tool.pointer' }[id] ?? id); }
  contextMenu(event, kind, payload) { this.ctx.diagramMenu?.(this, event, kind, payload); }
  pointerAt(p) { this.view?.setPointer(p); }
  liveStatus(text) { this.live = text; this.ctx.refresh(this, 'caret'); }
  zoomChanged() { if (this.drawn) this.ctx.refresh(this, 'zoom'); }
  showComments() { this.ctx.showComments?.(this); }
  openAttachment(id) { const a = D.findShape(this.page(), id)?.attachment; if (a) this.ctx.openAttachment?.(a); }

  // ───────────────────────── changes

  /** One undo step: change(doc, page). */
  change(label, mutate) {
    const pageId = this.page().id;
    const result = this.file.apply(t(`diagram.op.${label}`, null, label), (doc) => mutate(doc, doc.pages.find((p) => p.id === pageId) ?? doc.pages[0]));
    this.afterChange();
    return result;
  }
  afterChange() {
    const page = this.page();
    this.picked.ids = this.picked.ids.filter((id) => D.findShape(page, id));
    if (!this.picked.ids.includes(this.picked.primary)) this.picked.primary = this.picked.ids[0] ?? null;
    this.draw();
    this.ctx.changed(this);
  }

  // ───────────────────────── selection and tools

  get shapes() { const page = this.page(); return this.picked.ids.map((id) => D.findShape(page, id)).filter(Boolean); }
  get boxes() { return this.shapes.filter((s) => !D.isConnector(s)); }
  get connectors() { return this.shapes.filter(D.isConnector); }

  select(ids, { primary = null } = {}) {
    const list = [...new Set(ids)].filter(Boolean);
    this.picked = { ids: list, primary: primary && list.includes(primary) ? primary : list[0] ?? null };
    if (this.drawn) this.view.selectionChanged();
    this.ctx.refresh(this, 'selection');
  }
  selectWhere(test) { this.select(this.page().shapes.filter((s) => !s.groupId && D.layerState(this.page(), s).visible && !D.layerState(this.page(), s).locked && test(s)).map((s) => s.id)); }

  setTool(id) {
    this.view.cancelTool();
    this.paintSource = id === 'paint' && this.shapes[0] ? this.formatOf(this.shapes[0]) : null;
    this.toolId = id;
    this.view.hover = null; this.view.auto = null;
    if (this.drawn) this.view.renderOverlay();
    document.dispatchEvent(new CustomEvent('diagram-tool-change'));
    this.ctx.refresh(this, 'mode');
  }

  // ───────────────────────── shapes

  viewCenter() { const page = this.page(); return this.drawn && this.el.clientWidth ? this.view.viewCenter() : { x: page.width / 2, y: page.height / 2 }; }

  /** A shape of a stencil (or one of the user's own, "my:id") at a page point. */
  dropMaster(id, point = null) {
    const at = point ?? this.freePlace(id);
    if (id.startsWith('my:')) {
      const item = myShapes().find((x) => x.id === id.slice(3));
      if (!item) return null;
      const ids = this.change('addShape', (doc, page) => D.pasteShapes(page, item.clip, { at }));
      this.select(ids);
      return ids[0];
    }
    if (!hasMaster(id)) return null;
    const master = masterById(id);
    const step = this.settings().snapToGrid && this.drawn ? this.view.gridStep() : 0;
    const snap = (v, half) => (step ? Math.round((v - half) / step) * step + half : v);
    const shape = this.change('addShape', (doc, page) => D.addShape(page, D.createShape(master.id, { cx: snap(at.x, master.w / 2), cy: snap(at.y, master.h / 2) })));
    this.select([shape.id]);
    return shape.id;
  }

  /** Where a shape put in by a click goes: the middle of the view, a little further when something is there. */
  freePlace(id) {
    const c = this.viewCenter();
    const master = masterById(id);
    const taken = (p) => this.page().shapes.some((s) => !D.isConnector(s) && !D.isGroup(s) && Math.abs(center(s).x - p.x) < Math.min(20, master.w / 2) && Math.abs(center(s).y - p.y) < Math.min(20, master.h / 2));
    let p = c;
    for (let i = 0; i < 40 && taken(p); i += 1) p = { x: p.x + 24, y: p.y + 24 };
    return p;
  }

  addShapeAt(master, rect) {
    const shape = this.change('addShape', (doc, page) => D.addShape(page, D.createShape(master, { x: rect.x, y: rect.y, w: Math.max(4, rect.w), h: Math.max(4, rect.h) })));
    this.select([shape.id]);
    return shape;
  }

  addFreeform(points, closed) {
    const box = unionBounds(points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })));
    const w = Math.max(1, box.w); const h = Math.max(1, box.h);
    const n = (v) => Math.round(v * 1e4) / 1e4;
    const shape = this.change('draw', (doc, page) => {
      const made = D.createShape('freeform', { x: box.x, y: box.y, w, h });
      made.params = { points: points.map((p) => [n((p.x - box.x) / w), n((p.y - box.y) / h)]), closed };
      if (!closed) made.style = { fill: 'none' };
      return D.addShape(page, made);
    });
    this.select([shape.id]);
  }

  connectShapes(from, to, extra = {}) {
    const route = extra.route ?? this.drawing.options.connectorRoute ?? this.settings().defaultRoute;
    const line = this.change('connect', (doc, page) => D.addShape(page, D.createConnector(from, to, { ...extra, route })));
    this.select([line.id]);
    return line;
  }

  /** A copy of the shape on that side, joined to it — or a line to the shape already there. */
  autoConnect(id, side) {
    const page = this.page();
    const shape = D.findShape(page, id);
    if (!shape) return;
    const dir = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] }[side];
    const b = shapeBounds(shape); const c = center(shape);
    const target = { x: c.x + dir[0] * (b.w + 60), y: c.y + dir[1] * (b.h + 60) };
    const there = page.shapes.find((o) => o.id !== id && !D.isConnector(o) && !D.isGroup(o) && !o.groupId && Math.abs(center(o).x - target.x) < b.w * 0.6 && Math.abs(center(o).y - target.y) < b.h * 0.6);
    const made = this.change('autoConnect', (doc, pg) => {
      const other = there ?? D.addShape(pg, Object.assign(D.createShape(shape.master, { cx: target.x, cy: target.y, w: shape.w, h: shape.h }), { style: clone(shape.style ?? {}), qs: { ...(shape.qs ?? {}) }, params: clone(shape.params ?? {}), layers: [...(shape.layers ?? [])] }));
      D.addShape(pg, D.createConnector({ id, pt: 'auto' }, { id: other.id, pt: 'auto' }, { route: doc.options.connectorRoute ?? 'orthogonal' }));
      return other;
    });
    this.select([made.id]);
  }

  moveSelection(ids, dx, dy, { straighten = [] } = {}) {
    this.change('move', (doc, page) => {
      D.moveShapes(page, ids, dx, dy);
      for (const id of straighten) {
        const line = D.findShape(page, id);
        if (!line) continue;
        line.waypoints = [];
        if (line.from.id) line.from.pt = 'auto';
        if (line.to.id) line.to.pt = 'auto';
      }
    });
  }
  duplicateMoved(ids, dx, dy) { this.select(this.change('duplicate', (doc, page) => D.pasteShapes(page, D.copyShapes(page, ids), { dx, dy }))); }
  duplicate() { if (this.picked.ids.length) this.duplicateMoved(this.picked.ids, 20, 20); }

  /** Shapes changed by a drag (Map id → shape) become one step. (labels of the canvas: 'op.move' …) */
  commitShapes(label, after) {
    this.change(String(label).replace(/^op\./, ''), (doc, page) => {
      for (const [id, shape] of after) { const i = page.shapes.findIndex((s) => s.id === id); if (i >= 0) page.shapes[i] = shape; }
      D.refreshGroups(page);
    });
  }
  setBoxLive(id, box) { D.setBox(this.page(), id, box); }
  scaleLive(ids, box, origin, sx, sy) {
    const page = this.page();
    const at = (p) => ({ x: origin.x + (p.x - box.x) * sx, y: origin.y + (p.y - box.y) * sy });
    for (const id of ids) {
      const shape = D.findShape(page, id);
      if (!shape) continue;
      if (D.isConnector(shape)) {
        for (const key of ['from', 'to']) if (!shape[key].id) Object.assign(shape[key], at(shape[key]));
        shape.waypoints = (shape.waypoints ?? []).map(at);
      } else D.setBox(page, id, { ...at(shape), w: shape.w * sx, h: shape.h * sy });
    }
  }
  rotateLive(ids, deg, pivot) { D.rotateShapes(this.page(), ids, deg, pivot); }
  setShapeText(id, text) { this.change('text', (doc, page) => D.setText(page, id, text)); }

  setStyle(patch, ids = this.picked.ids) { if (ids.length) this.change('format', (doc, page) => D.setStyle(page, ids, patch)); }
  /** The complete look of the first selected shape. */
  styleOf(shape = this.shapes[0]) { return !shape ? null : D.isConnector(shape) ? resolveConnectorStyle(this.drawing, shape) : resolveShapeStyle(this.drawing, shape); }
  styleAll(key) { const list = this.shapes; return list.length > 0 && list.every((s) => Boolean(this.styleOf(s)[key])); }

  deleteSelected() {
    if (this.state.guide) {
      const id = this.state.guide;
      this.state.guide = null;
      this.change('guide', (doc, page) => { page.guides = page.guides.filter((g) => g.id !== id); });
      return;
    }
    const ids = this.picked.ids.filter((id) => !D.findShape(this.page(), id)?.locked?.delete);
    if (!ids.length) return;
    this.change('delete', (doc, page) => D.deleteShapes(page, ids));
    this.select([]);
  }
  eraseShapes(ids) {
    const list = ids.filter((id) => D.findShape(this.page(), id) && !D.findShape(this.page(), id).locked?.delete);
    if (!list.length) return;
    this.change('erase', (doc, page) => D.deleteShapes(page, list));
    this.select([]);
  }

  // ───────────────────────── the format painter

  formatOf(shape) { return shape ? { style: clone(shape.style ?? {}), qs: { ...(shape.qs ?? {}) } } : null; }
  giveFormat(id, source) {
    this.change('paintFormat', (doc, page) => {
      for (const target of D.withMembers(page, [id])) {
        const shape = D.findShape(page, target);
        if (!shape || D.isGroup(shape)) continue;
        shape.style = clone(source.style);
        if (!D.isConnector(shape)) shape.qs = { ...source.qs };
      }
    });
    this.select([id]);
  }
  startPainter() { this.painter = this.painter ? null : this.formatOf(this.shapes[0]); this.el.classList.toggle('painting', Boolean(this.painter)); this.ctx.refresh(this, 'mode'); }
  paintFormat(id) { const source = this.painter; this.painter = null; this.el.classList.remove('painting'); if (source) this.giveFormat(id, source); }
  paintWithTool(id) {
    const shape = D.findShape(this.page(), id);
    if (!shape) return;
    if (!this.paintSource) { this.paintSource = this.formatOf(shape); this.select([id]); this.ctx.notify('info', t('diagram.notice.paintTaken')); return; }
    this.giveFormat(id, this.paintSource);
  }

  removeBend(id, index) { this.change('bend', (doc, page) => { const c = D.findShape(page, id); if (c) c.waypoints = c.waypoints.filter((_, i) => i !== index); }); }

  // ───────────────────────── pages, guides, links

  goToPage(id) {
    if (this.page().id === id || !this.drawing.pages.some((p) => p.id === id)) return;
    this.view.finishTextEdit();
    const v = this.file.view;
    (v.kept ??= {})[v.pageId ?? this.page().id] = { zoom: v.zoom, scrollX: v.scrollX, scrollY: v.scrollY };
    v.pageId = id;
    const was = v.kept[id];
    Object.assign(v, was ?? { zoom: null, scrollX: null, scrollY: null });
    this.picked = { ids: [], primary: null };
    this.state.guide = null;
    if (this.drawn) this.view.render();
    this.ctx.refresh(this, 'page');
  }
  stepPage(dir) { const pages = this.drawing.pages; const i = pages.indexOf(this.page()); this.goToPage(pages[(i + dir + pages.length) % pages.length].id); }
  addPage(background = false) {
    const at = background ? this.drawing.pages.length : this.drawing.pages.indexOf(this.page()) + 1;
    const page = this.change('addPage', (doc) => D.addPage(doc, { name: D.uniquePageName(doc, t(background ? 'diagram.page.defaultBackground' : 'diagram.page.defaultName')), background }, at));
    this.goToPage(page.id);
  }
  duplicatePage() { const page = this.change('duplicatePage', (doc) => D.duplicatePage(doc, this.page().id)); if (page) this.goToPage(page.id); }
  deletePage() {
    const { pages } = this.drawing;
    if (pages.length < 2) return;
    const i = pages.indexOf(this.page());
    const next = pages[i + 1] ?? pages[i - 1];
    const gone = this.page().id;
    this.goToPage(next.id);
    this.change('deletePage', (doc) => D.deletePage(doc, gone));
  }
  renamePage(id, name) { this.change('renamePage', (doc) => { const page = D.pageById(doc, id); if (page) page.name = D.uniquePageName({ pages: doc.pages.filter((p) => p.id !== id) }, name); }); }
  movePageTo(id, index) { this.change('movePage', (doc) => D.movePage(doc, id, index)); }
  addGuide(orient, pos) { this.change('guide', (doc, page) => D.addGuide(page, orient, Math.round(pos * 10) / 10)); }
  setGuide(id, pos) {
    this.change('guide', (doc, page) => {
      if (pos === null || pos === undefined) page.guides = page.guides.filter((g) => g.id !== id);
      else { const g = page.guides.find((x) => x.id === id); if (g) g.pos = Math.round(pos * 10) / 10; }
    });
  }
  openGuide(id) { this.state.guide = id; this.draw(); }
  followHyperlink(shape) {
    const link = String(shape?.hyperlink ?? '').trim();
    if (!link) return;
    if (!link.startsWith('page:')) { this.ctx.openLink(link); return; }
    const page = this.drawing.pages.find((p) => p.id === link.slice(5) || p.name === link.slice(5));
    if (page) this.goToPage(page.id);
  }

  // ───────────────────────── the clipboard, shared with every other editor

  /** Copies the selection: a picture that carries its shapes (so any editor takes it, and a diagram gets the shapes). */
  async copy(cut = false) {
    if (this.view.editing) { document.execCommand(cut ? 'cut' : 'copy'); return; }
    const page = this.page();
    const ids = this.picked.ids.length ? [...this.picked.ids] : [];
    if (!ids.length) return;
    const clip = D.copyShapes(page, ids);
    this.clip = { clip, at: 0 };
    const text = clip.shapes.map((s) => s.text).filter(Boolean).join('\n') || ' ';
    this.clip.text = text;
    const { backgroundId: _b, guides: _g, comments: _c, ...rest } = page;
    const only = { ...this.drawing, pages: [{ ...clone(rest), backgroundId: null, guides: [], comments: [], shapes: clone(clip.shapes) }] };
    const picture = diagramPicture(only, only.pages[0], { language: this.language() });
    if (cut) this.deleteSelected();
    const made = await picture;
    this.clip.src = made.src;
    await this.ctx.writePicture({ src: made.src, width: made.width, height: made.height, svg: made.svg, text });
  }

  onPaste(event) {
    if (this.view.editing) return;
    event.preventDefault();
    event.stopPropagation();
    const html = event.clipboardData?.getData('text/html') ?? '';
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
    if (!file) { this.paste({ html, text }); return; }
    const reader = new FileReader();
    reader.onload = () => this.paste({ html, text, image: reader.result });
    reader.readAsDataURL(file);
  }

  /**
   * Pastes what any editor copied: shapes of a diagram, of slides or of a sheet, tables and cells, pictures,
   * formatted or plain text. Lists become shapes one under another.
   */
  async paste({ html = '', text = '', image = '', at = null } = {}) {
    const own = diagramIn(html) || (isDiagramPicture(image) ? image : '');
    const mine = this.clip && (own ? own === this.clip.src : !html && !image && text === this.clip.text);
    if (mine || own) {
      const doc = mine ? null : await readDiagram(own);
      if (mine || doc) {
        if (mine) this.clip.at += 20;
        const shift = mine ? this.clip.at : 20;
        const from = doc?.pages.find((p) => p.id === doc.shown) ?? doc?.pages[0];
        const clip = mine ? this.clip.clip : D.copyShapes(from, from.shapes.map((s) => s.id));
        const here = mine ? clip.shapes.some((s) => D.findShape(this.page(), s.id)) || this.clip.at > 20 : false;
        const ids = this.change('paste', (d, page) => D.pasteShapes(page, clip, at ? { at } : here ? { dx: shift, dy: shift } : { at: this.viewCenter() }));
        this.select(ids);
        return true;
      }
    }
    const items = slideItems(html) ?? slidesIn(html)?.items?.flatMap((x) => (x.slide ?? x).elements ?? []);
    if (items?.length) return this.insertElements(items, at);
    // A picture that lives elsewhere: the picture itself is on the clipboard too.
    const blocks = htmlBlocks(html).filter((b) => b.type !== 'image' || /^data:|^blob:/.test(b.src));
    if (blocks.some((b) => b.type !== 'text') || (blocks.length && !image && !tabRows(text))) return this.insertBlocks(blocks, at);
    const rows = tabRows(text);
    if (rows && !image) return this.insertBlocks([{ type: 'table', rows: rows.map((row) => row.map((value) => ({ text: value }))) }], at);
    if (image) return this.insertPicture(image, at);
    if (!text.trim()) return false;
    const point = at ?? this.viewCenter();
    this.select(this.change('paste', (doc, page) => shapesFromText(page, text, { at: point, list: false })));
    return true;
  }

  /** Moves new shapes so their middle is at `at` (the middle of the view) and selects them. */
  place(ids, at = null) {
    if (!ids.length) return false;
    const page = this.page();
    const box = D.contentBounds(page, ids);
    const p = at ?? this.viewCenter();
    if (box) D.moveShapes(page, ids, Math.round(p.x - box.x - box.w / 2), Math.round(p.y - box.y - box.h / 2));
    return true;
  }
  insertElements(items, at = null) {
    const ids = this.change('paste', (doc, page) => { const list = fromElements(page, items); this.place(list, at); return list; });
    this.select(ids);
    return ids.length > 0;
  }

  /** Blocks of a document (exchange.js htmlBlocks): text boxes, tables as boxes, pictures, one under another. */
  async insertBlocks(blocks, at = null) {
    const sizes = new Map();
    for (const b of blocks) if (b.type === 'image') { const [w, h] = b.w && b.h ? [b.w, b.h] : await pictureSize(b.src); const k = Math.min(1, 480 / w, 480 / h); sizes.set(b, [w * k, h * k]); }
    const diagrams = new Map();
    for (const b of blocks) if (b.type === 'image' && isDiagramPicture(b.src)) diagrams.set(b, await readDiagram(b.src));
    const ids = this.change('paste', (doc, page) => {
      const all = [];
      let y = 0;
      let text = [];
      const flush = () => {
        if (!text.length) return;
        const first = text[0].runs[0] ?? {};
        const px = (first.size ?? (text[0].head ? 16 : 10)) / 0.75;
        const lines = text.map((b) => `${b.list ? `${'  '.repeat(b.level ?? 0)}• ` : ''}${b.runs.map((r) => r.text).join('').trim()}`);
        const w = Math.min(520, Math.max(120, ...lines.map((l) => measure(l, { fontSize: px, bold: first.bold }) + 20)));
        const rows = lines.reduce((n, l) => n + Math.max(1, Math.ceil(measure(l, { fontSize: px }) / (w - 12))), 0);
        const shape = D.addShape(page, D.createShape('textBox', { x: 0, y, w: Math.round(w), h: Math.round(rows * px * 1.25 + 12), text: lines.join('\n'), style: { fontSize: Math.round(px * 10) / 10, align: text[0].align === 'center' || text[0].align === 'right' ? text[0].align : 'left', ...(first.bold || text[0].head ? { bold: true } : {}), ...(first.italic ? { italic: true } : {}), ...(first.underline ? { underline: true } : {}), ...(first.color ? { textColor: first.color } : {}) } }));
        all.push(shape.id);
        y += shape.h + 16;
        text = [];
      };
      for (const b of blocks) {
        if (b.type === 'text') { if (b.head && text.length) flush(); text.push(b); if (b.head) flush(); continue; }
        flush();
        let made;
        if (b.type === 'table') made = tableShapes(page, b.rows, { x: 0, y });
        else if (diagrams.get(b)) {
          const d = diagrams.get(b); const from = d.pages.find((p) => p.id === d.shown) ?? d.pages.find((p) => !p.background) ?? d.pages[0];
          made = D.pasteShapes(page, D.copyShapes(from, from.shapes.map((s) => s.id)), { dx: 0, dy: 0 });
          const box = D.contentBounds(page, made);
          if (box) D.moveShapes(page, made, -box.x, y - box.y);
        } else { const [w, h] = sizes.get(b); made = [D.addShape(page, Object.assign(D.createShape('image', { x: 0, y, w, h, name: b.alt }), { src: b.src })).id]; }
        all.push(...made);
        const box = D.contentBounds(page, made);
        if (box) y = box.y + box.h + 24;
      }
      flush();
      this.place(all, at);
      return all;
    });
    this.select(ids);
    return ids.length > 0;
  }

  async insertPicture(src, at = null) {
    const diagram = await readDiagram(src);
    if (diagram) return this.insertDiagram(diagram, at);
    const [w, h] = await pictureSize(src);
    const page = this.page();
    const k = Math.min(1, (page.width * 0.6) / w, (page.height * 0.6) / h);
    const p = at ?? this.viewCenter();
    const shape = this.change('picture', (doc, pg) => D.addShape(pg, Object.assign(D.createShape('image', { cx: p.x, cy: p.y, w: Math.round(w * k), h: Math.round(h * k) }), { src })));
    this.select([shape.id]);
    return true;
  }
  insertImage(src) { return this.insertPicture(src); }

  /** Another diagram in this one: a drawing with one page as shapes here, more pages as pages of their own. */
  insertDiagram(other, at = null, { pages = other.pages.length > 1 } = {}) {
    if (!pages) {
      const from = other.pages.find((p) => p.id === other.shown) ?? other.pages[0];
      const ids = this.change('paste', (doc, page) => D.pasteShapes(page, D.copyShapes(from, from.shapes.map((s) => s.id)), { at: at ?? this.viewCenter() }));
      this.select(ids);
      return ids.length > 0;
    }
    const first = this.change('addPage', (doc) => {
      const names = new Map();
      const added = other.pages.map((p) => {
        const page = clone(p);
        page.id = D.newId('page');
        names.set(p.id, page.id);
        return page;
      });
      for (const page of added) { page.name = D.uniquePageName(doc, page.name); page.backgroundId = page.backgroundId ? names.get(page.backgroundId) ?? null : null; doc.pages.push(page); }
      return added.find((p) => !p.background) ?? added[0];
    });
    this.goToPage(first.id);
    return true;
  }

  /** The whole drawing replaced (a template, a sample, a drawing made from data) as one undo step. */
  replaceDrawing(next, label = 'template') {
    const doc = normalizeDocument(next, getLanguage());
    this.change(label, (d) => { for (const key of Object.keys(d)) delete d[key]; Object.assign(d, clone(doc)); });
    this.file.view.pageId = null;
    Object.assign(this.file.view, { zoom: null, scrollX: null, scrollY: null, kept: {} });
    this.picked = { ids: [], primary: null };
    if (this.drawn) this.view.render();
    this.ctx.refresh(this, 'page');
  }
  loadText(text) { return parseDiagram(text, getLanguage()).doc; }

  // ───────────────────────── keys on the canvas

  onKey(event) {
    if (this.view.editing || event.target.closest?.('input, textarea')) return;
    const mod = event.ctrlKey || event.metaKey;
    const done = () => { event.preventDefault(); event.stopPropagation(); };
    if (event.key === ' ' && !mod) { this.view.spaceDown = true; done(); return; }
    if (event.key === 'Escape') {
      done();
      if (this.view.cancelTool()) return;
      if (this.painter) { this.startPainter(); return; }
      if (this.toolId !== 'pointer') { this.setTool('pointer'); return; }
      this.select([]);
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') { done(); this.deleteSelected(); return; }
    if (event.key === 'F2' || (event.key === 'Enter' && !mod && !this.view.poly)) { if (this.picked.ids.length === 1) { done(); this.view.startTextEdit(this.picked.ids[0]); } return; }
    if (event.key === 'Enter' && this.view.poly) { done(); this.view.finishPolyline(false); return; }
    if (event.key === 'Tab') {
      const list = this.page().shapes.filter((s) => !s.groupId);
      if (!list.length) return;
      done();
      const i = list.findIndex((s) => s.id === this.picked.ids[0]);
      const next = list[(i + (event.shiftKey ? -1 : 1) + list.length) % list.length];
      this.select([next.id]);
      this.view.scrollToShape(next.id);
      return;
    }
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (arrow && !event.altKey && this.picked.ids.length) {
      done();
      const step = mod || !this.settings().snapToGrid ? 1 : event.shiftKey ? this.view.gridStep() * 5 : this.view.gridStep();
      const ids = this.picked.ids.filter((id) => !D.findShape(this.page(), id)?.locked?.move);
      if (ids.length) this.moveSelection(ids, arrow[0] * step, arrow[1] * step);
      return;
    }
    // Typing on one selected shape writes in it.
    if (!mod && !event.altKey && !event.isComposing && event.key.length === 1 && this.picked.ids.length === 1) { done(); this.view.startTextEdit(this.picked.ids[0], event.key); }
  }
}
