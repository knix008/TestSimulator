// The shapes over the cells of a sheet: shapes, text boxes, lines, pictures, diagrams, equations, ink and
// decorative text. It is the presentation's editor (slideeditor.js) without the slide: the same selecting,
// moving, typing and drawing, on a page that is the sheet itself. The sheet's shapes and pictures live in
// the core; every change here goes out as `shapes` and `image` ops (so undo is the sheet's) and what comes
// back is drawn. Lengths are points from the sheet's top left corner, as in the files.
import { SlideEditor, walk, boundsOf, newId } from '../slide/slideeditor.js';
import { elementHtml, fitText, plainText, prepareShapes, SLIDE_CSS } from '../slide/render.js';
import { resolveRef, themeOf } from './misc.js';
import { macroOf, pressed } from './objectmacros.js';
import { t } from '../i18n.js';
import { overturned } from './mirror.js';
import { itemsPicture, tableHtml } from '../slide/htmlio.js';

const PT = 0.75; // points a pixel
/** A picture's data URL as a file. */
const fileOf = (url) => { const [head, body] = url.split(','); const bytes = /;base64/.test(head) ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(body)); return new File([bytes], 'picture', { type: /^data:([^;,]+)/.exec(head)?.[1] ?? 'image/png' }); };
const round = (v) => Math.round(v * 100) / 100;
const clone = (v) => JSON.parse(JSON.stringify(v));

// ───────────────────────── the sheet's data as elements

/** The workbook's theme as a presentation's. */
export function slideThemeOf(e) {
  const th = themeOf(e);
  const colors = Object.fromEntries(['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map((k, i) => [k, th.colors[i]]));
  return { id: 'sheet', name: th.name, colors, fonts: { major: th.major, minor: th.minor, majorLatin: th.major, minorLatin: th.minor } };
}

/** A picture of the sheet as an element (`anchor` as shapes say it: "" moves and sizes, "oneCell" moves, "absolute" stays). */
export const imageElement = (im) => ({ ...im, type: 'image', x: im.x * PT, y: im.y * PT, w: im.w * PT, h: im.h * PT, anchor: im.anchor === 'twoCell' ? '' : im.anchor === 'absolute' ? 'absolute' : 'oneCell' });
function imageOf(el) {
  const { type: _t, anchor, ...rest } = el;
  const im = { ...rest, x: round(el.x / PT), y: round(el.y / PT), w: round(el.w / PT), h: round(el.h / PT) };
  if (anchor !== 'oneCell') im.anchor = anchor || 'twoCell';
  return im;
}

/** The sheet's pictures and shapes in the order they are drawn. */
export function elementsOf(sheet) {
  const list = [...(sheet.images ?? []).map(imageElement), ...(sheet.shapes ?? []).map(clone)];
  return list.map((el, i) => [el, i]).sort(([a, i], [b, j]) => (a.z ?? 0) - (b.z ?? 0) || i - j).map(([el]) => el);
}

/** The element as it is shown: a text taken from a cell is that cell's. */
export function shownElement(e, el, home = e.sheetIndex) {
  if (!el.textLink) return el;
  const ref = resolveRef(e, el.textLink, home);
  const text = ref ? e.cell(ref.r1, ref.c1, ref.sheet)?.d ?? '' : '#REF!';
  const p = el.text?.paragraphs?.[0] ?? { align: 'center' };
  return { ...el, text: { vAlign: 'middle', wrap: true, ...(el.text ?? {}), paragraphs: [{ ...p, runs: [{ size: 11, ...(p.runs?.[0] ?? {}), text }] }] } };
}

/** Everything the layer draws on a sheet, for printing: [{ sheet, x, y, w, h, html }] (px at 100 %). */
export async function printedShapes(e, sheets) {
  const theme = slideThemeOf(e);
  const out = [];
  for (const si of sheets) {
    const list = elementsOf(e.book.sheets[si]).filter((el) => !el.noPrint).map((el) => shownElement(e, el, si));
    if (!list.length) continue;
    await prepareShapes({ slides: [{ elements: list }] });
    for (const el of list) {
      const box = { x: el.x / PT, y: el.y / PT, w: Math.max(1, el.w / PT), h: Math.max(1, el.h / PT) };
      out.push({ sheet: si, ...box, html: `<div class="sp-slide sheet-print" style="width:100%;height:100%">${elementHtml({ ...el, x: 0, y: 0, children: el.children?.map((c) => shifted(c, -el.x, -el.y)) }, 1 / PT, theme, {})}</div>` });
    }
  }
  return out;
}
const shifted = (el, dx, dy) => ({ ...el, x: el.x + dx, y: el.y + dy, ...(el.children ? { children: el.children.map((c) => shifted(c, dx, dy)) } : {}) });
/** The CSS those objects need on the printed page. */
export const PRINT_CSS = `${SLIDE_CSS} .sheet-print { overflow: visible; background: none; } .sp-over .sp-obj { overflow: visible; }`;

// ───────────────────────── the layer

/** Changes that follow each other quickly go out together. */
const TOGETHER = new Set(['nudge', 'ink', 'erase', 'x', 'y', 'w', 'h', 'rot', 'name', 'link', 'alt', 'fillAlpha', 'bright', 'contrast', 'opacity', 'cropL', 'cropT', 'cropR', 'cropB', 'gradAngle', 'lineWidth']);

export class ShapeLayer extends SlideEditor {
  /** `owner`: the sheet editor; `hooks`: the context menu and the double-click dialogs (shapes.js). */
  constructor(owner, hooks = {}) {
    const layer = { current: null };
    super(owner.objects, {
      ...hooks,
      owner,
      core: owner.ctx.core,
      lang: owner.ctx.lang,
      spellcheck: owner.ctx.spellcheck,
      systemSpelling: owner.ctx.systemSpelling,
      openLink: (href) => layer.current.openLink(href),
      writeText: (text, html) => owner.ctx.writeText(text, html),
      writeItems: owner.ctx.writeItems,
      notify: owner.ctx.notify,
      refresh: (_, what) => owner.ctx.refresh(owner, what === 'selection' || what === 'editing' ? 'object' : what === 'slides' || what === 'slide' ? 'object' : what),
      changed: (editor) => editor.commit(),
    }, { slides: [{ id: 'sheet', elements: [] }], width: 960, height: 540 });
    layer.current = this;
    this.type = 'shapes';
    this.owner = owner;
    this.el.className = 'sheet-shapes';
    this.stage.tabIndex = -1;
    this.pane = owner.objects.parentElement;
    this.base = new Map(); // id → what the core has, as JSON
    this.seen = {};
    this.pending = 0;
    this.snapCells = false;
    this.catcher = null;
    this.sync();
  }

  get scale() { return (this.ctx.owner.zoom ?? 1) / PT; }
  get active() { return this.selection.length > 0 || Boolean(this.editing); }

  // ───────────────────────── the sheet → here

  /** Takes over what the sheet has now (called whenever the sheet's objects are placed). */
  sync() {
    const e = this.owner;
    if (!e) return;
    const s = e.sheet;
    const now = { sheet: e.sheetIndex, name: s.name, images: s.images, shapes: s.shapes, theme: e.book.sheets[0]?.bookMisc?.theme, rtl: e.rtl };
    const was = this.seen;
    const moved = now.sheet !== was.sheet;
    if (moved && (this.editing || this.ink || this.tool)) { if (this.editing) this.finishEditing(); this.setInk(false); this.setTool(null); }
    const fresh = moved || now.images !== was.images || now.shapes !== was.shapes || now.theme !== was.theme || now.rtl !== was.rtl;
    if (fresh && (this.pending || this.editing || this.dragging) && !moved) { this.stale = true; return; }
    if (fresh || this.stale) {
      this.seen = now;
      this.stale = false;
      this.sheetIndex = now.sheet;
      this.pres.theme = slideThemeOf(e);
      // Right to left: the places are counted from the right edge, below zero.
      const list = elementsOf(s).map(now.rtl ? overturned : (el) => el);
      this.pres.slides[0].elements = list;
      this.base = new Map(list.map((el) => [el.id, JSON.stringify(el)]));
      const keep = this.selection.filter((id) => this.find(id));
      if (moved) this.selection = [];
      else if (keep.length !== this.selection.length) { this.selection = keep; this.tellOwner(); }
      this.drawnAt = null;
    }
    const links = this.pres.slides[0].elements.some((el) => el.textLink) ? JSON.stringify(this.pres.slides[0].elements.filter((el) => el.textLink).map((el) => shownElement(e, el).text.paragraphs[0].runs[0].text)) : '';
    if (this.drawnAt === `${this.scale}|${links}` || this.editing || this.dragging) return;
    this.drawnAt = `${this.scale}|${links}`;
    this.render();
  }

  /** The part of the sheet in view, in points. */
  viewBox() {
    const e = this.owner;
    const a = e.axes();
    const k = 1 / this.scale;
    const w = Math.max(60, ((e.viewW ?? 800) - e.hw - a.fx - 20) * k);
    return { x: e.rtl ? -a.mx * k - w : Math.max(0, a.mx * k), y: Math.max(0, a.my * k), w, h: Math.max(60, ((e.viewH ?? 500) - e.hh - a.fy - 20) * k) };
  }

  layout() {
    const e = this.ctx.owner;
    if (this.editing) return;
    if (e?.viewW) { const b = this.owner ? this.viewBox() : { w: 960, h: 540 }; this.pres.width = b.w; this.pres.height = b.h; }
    if (this.owner) this.render();
  }

  shown(el) { return shownElement(this.owner, el); }

  render() {
    if (!this.owner) return;
    if (this.editing) this.finishEditing();
    const s = this.scale;
    this.canvas.innerHTML = `<div class="sp-slide sheet-page">${(this.slide?.elements ?? []).map((el) => elementHtml(this.shown(el), s, this.theme, { editable: true, lang: this.ctx.lang() })).join('')}</div>`;
    fitText(this.canvas);
    this.drawSelection();
  }

  // ───────────────────────── here → the sheet

  snapshot() { return ''; }

  /** A change of another kind while strokes (or nudges …) still wait to be sent: those go first, as
   *  their own undo step. */
  change(label, mutate, opts) {
    if (this.waiting && this.waiting !== label && TOGETHER.has(this.waiting)) { clearTimeout(this.timer); this.flush(); }
    return super.change(label, mutate, opts);
  }

  /** Sends what is different from the core's shapes and pictures. */
  commit() {
    const label = this.undoStack[this.undoStack.length - 1]?.label ?? 'shape';
    this.undoStack = this.undoStack.slice(-1);
    this.redoStack = [];
    clearTimeout(this.timer);
    if (TOGETHER.has(label)) { this.waiting = label; this.timer = setTimeout(() => this.flush(), 350); return; }
    this.waiting = label;
    this.flush();
  }

  /** The ops that make the core's sheet what is here. */
  ops() {
    const list = this.slide.elements;
    const sheet = this.seen.sheet;
    // Nothing above or left of the sheet.
    const { rtl } = this.seen;
    for (const el of list) { const dx = rtl ? Math.min(0, -el.x - el.w) : Math.max(0, -el.x); const dy = Math.max(0, -el.y); if ((dx || dy) && !el.rot) walk([el], (x) => { x.x += dx; x.y += dy; }); }
    // The order: pictures first, then shapes, unless their `z` says otherwise.
    const natural = [...list].map((el, i) => [el, i]).sort(([a, i], [b, j]) => (a.z ?? 0) - (b.z ?? 0) || (a.type === 'image' ? 0 : 1) - (b.type === 'image' ? 0 : 1) || i - j);
    const known = [...this.base.keys()].filter((id) => list.some((el) => el.id === id));
    const kept = list.filter((el) => this.base.has(el.id)).map((el) => el.id);
    const same = natural.every(([el], i) => el === list[i]) && known.every((id, i) => id === kept[i]);
    if (!same) list.forEach((el, i) => { el.z = i + 1; });
    const ops = []; const set = []; const remove = [];
    const here = new Set(list.map((el) => el.id));
    for (const [id, json] of this.base) {
      if (here.has(id)) continue;
      if (JSON.parse(json).type === 'image') ops.push({ op: 'image', sheet, id, image: null }); else remove.push(id);
    }
    for (const el of list) {
      const json = JSON.stringify(el);
      const was = this.base.get(el.id);
      if (was === json) continue;
      if (el.type === 'image') ops.push({ op: 'image', sheet, id: el.id, image: imageOf(rtl ? overturned(el) : el) }); else set.push(rtl ? overturned(JSON.parse(json)) : JSON.parse(json));
    }
    if (set.length || remove.length) ops.unshift({ op: 'shapes', sheet, ...(set.length ? { set } : {}), ...(remove.length ? { remove } : {}) });
    return ops;
  }

  async flush() {
    clearTimeout(this.timer);
    this.timer = 0;
    const label = this.waiting;
    if (!label) return;
    this.waiting = '';
    const ops = this.ops();
    if (!ops.length) return;
    this.base = new Map(this.slide.elements.map((el) => [el.id, JSON.stringify(el)]));
    this.pending += 1;
    const done = this.owner.apply(`shape.${label}`, ops);
    this.last = done;
    const ok = await done.catch(() => false);
    this.pending -= 1;
    if (!ok) { this.stale = true; this.selection = this.selection.filter((id) => this.owner.sheet.shapes?.some((x) => x.id === id) || this.owner.sheet.images?.some((x) => x.id === id)); }
    if (!this.pending) this.sync();
  }

  /** Typing ended and every change is in the core. */
  async settled() {
    if (this.editing) this.finishEditing();
    if (this.waiting) await this.flush();
    while (this.pending) await this.last?.catch?.(() => {});
  }

  undo() { return this.owner.undo(); }
  redo() { return this.owner.redo(); }

  // ───────────────────────── selecting

  tellOwner() {
    const e = this.owner;
    const first = this.find(this.selection[0]);
    const was = e.selectedObject;
    const mine = !was || was.kind === 'shape' || was.kind === 'image';
    if (first) { e.selectedObject = { kind: first.type === 'image' ? 'image' : 'shape', id: first.id }; if (!mine) e.placeObjects(); } else if (mine) e.selectedObject = null;
  }
  select(ids, opts) {
    const had = this.selection.length;
    super.select(ids, opts);
    if (this.owner) { this.tellOwner(); if (had || this.selection.length) this.owner.draw(); }
  }
  /** Nothing selected, without asking for the keyboard. */
  drop() {
    if (this.editing) this.finishEditing();
    if (!this.selection.length) return;
    this.selection = [];
    this.drawSelection();
  }
  go() { /* one page */ }

  onPointerDown(event) {
    if (event.button !== 0) return;
    const e = this.owner;
    if (e.mode !== 'ready') e.commitEdit(0, 0, { stay: true });
    this.dragging = true;
    const free = () => { removeEventListener('pointerup', free); removeEventListener('pointercancel', free); setTimeout(() => { this.dragging = false; if (this.stale) this.sync(); }); };
    addEventListener('pointerup', free);
    addEventListener('pointercancel', free);
    if (this.tool?.type === 'select') {
      const tool = this.tool;
      this.tool = null;
      super.onPointerDown(event);
      this.tool = tool;
      return;
    }
    // A shape with a macro runs it.
    const hit = !this.tool && !this.ink && !this.editing && this.hitElement(event);
    if (hit && !this.selection.includes(hit.id) && pressed(e, event, hit)) return;
    super.onPointerDown(event);
  }

  /** The sheet point of a pointer event; a drag that began in a frozen pane goes on in that pane's place. */
  point(event) {
    const p = super.point(event);
    const shift = this.owner?.paneCopies?.shift;
    return shift ? { x: p.x + shift.dx / this.scale, y: p.y + shift.dy / this.scale } : p;
  }

  hitElement(event) {
    if (event.target === this.catcher) {
      // The surface of a tool lies over the shapes: look under it.
      const p = this.point(event);
      return [...this.slide.elements].reverse().find((el) => p.x >= el.x && p.x <= el.x + el.w && p.y >= el.y && p.y <= el.y + el.h) ?? null;
    }
    return super.hitElement(event);
  }

  /** A tool is in hand: a surface over the cells takes the pointer. */
  setTool(tool) {
    super.setTool(tool);
    this.syncCatcher();
    this.ctx.refresh(this, 'mode');
  }
  syncCatcher() {
    if (this.tool && !this.catcher) {
      const c = document.createElement('div');
      c.className = 'sheet-shapes-catch';
      c.addEventListener('pointerdown', (event) => this.onPointerDown(event));
      c.addEventListener('contextmenu', (event) => { event.preventDefault(); this.setTool(null); });
      this.pane.append(c);
      this.catcher = c;
    } else if (!this.tool && this.catcher) { this.catcher.remove(); this.catcher = null; }
    this.catcher?.classList.toggle('select', this.tool?.type === 'select');
  }
  insert(el, opts = {}) {
    const b = this.viewBox();
    const node = { ...el };
    // New shapes write as the cells do, not as slides.
    for (const p of node.text?.paragraphs ?? []) for (const r of p.runs ?? []) if (!r.text && r.size === 18) r.size = 11;
    if (node.x === undefined) { node.x = b.x + Math.max(8, (b.w - node.w) / 2); node.y = b.y + Math.max(8, (b.h - node.h) / 2); } else if (opts.label === 'diagram') walk([node], (x) => { x.x += b.x; x.y += b.y; });
    const made = super.insert(node, opts);
    this.syncCatcher();
    return made;
  }

  inkHost() { return this.pane; }
  inkBarHost() { return this.owner.body; }

  deleteSelected() {
    super.deleteSelected();
    this.tellOwner();
    this.owner.focus();
  }

  startEditing(id, cell, point) {
    const el = this.find(id);
    if (el?.textLink) { this.ctx.notify('info', t('sheet.sp.linkedText', { ref: el.textLink.replace(/^=/, '') })); return; }
    // Typing happens in the main pane: a shape over frozen rows or columns has to be in it.
    const a = this.owner.axes(); const s = this.scale;
    if (el && a.fy && (el.y + el.h) * s <= a.my) this.owner.scroller.scrollTop = 0;
    if (el && a.fx && (this.owner.rtl ? -el.x : el.x + el.w) * s <= a.mx) this.owner.scrollX = 0;
    super.startEditing(id, cell, point);
    if (this.editing) { this.owner.selectedObject = { kind: 'shape', id }; this.editing.box.querySelectorAll('.sp-para').length || this.editing.box.focus(); }
  }
  finishEditing() {
    super.finishEditing();
    if (this.stale && !this.pending) this.sync();
  }

  /** Lines up with the other shapes, and with the cells when they are on (the Snap to cells command). */
  snapTargets(exclude) {
    const xs = []; const ys = [];
    for (const el of this.slide.elements) { if (exclude.has(el.id)) continue; xs.push(el.x, el.x + el.w / 2, el.x + el.w); ys.push(el.y, el.y + el.h / 2, el.y + el.h); }
    if (this.snapCells) {
      const g = this.owner.geo; const b = this.viewBox(); const s = this.scale;
      const { rtl } = this.owner; const from = rtl ? -b.x - b.w : b.x;
      for (let c = g.colAt(from * s); c <= g.colAt((from + b.w) * s) + 1; c += 1) xs.push((rtl ? -g.x(c) : g.x(c)) / s);
      for (let r = g.rowAt(b.y * s); r <= g.rowAt((b.y + b.h) * s) + 1; r += 1) ys.push(g.y(r) / s);
    }
    return { xs, ys };
  }

  align(how) { if (this.selection.length > 1) super.align(how); }

  // ───────────────────────── clipboard, keys

  /** Where a paste goes: the top left corner of the active cell. */
  cellCorner() {
    const e = this.owner; const at = e.sel.active; const s = this.scale;
    return { x: (e.rtl ? -e.geo.x(at.c + 1) : e.geo.x(at.c)) / s, y: e.geo.y(at.r) / s };
  }
  async paste(data = {}) {
    if (this.editing) return false;
    const marker = /<!--myomnidocs-slide:([^>]*)-->/.exec(data.html ?? '');
    const items = marker ? JSON.parse(decodeURIComponent(marker[1])) : !data.text && !data.html && !data.image ? this.clipboard : null;
    if (items?.length) {
      // A table goes into the cells; a chart comes as a picture of itself.
      const tables = items.filter((el) => el.type === 'table');
      for (const el of items) if (el.type === 'chart') { const p = await itemsPicture(this.pres, [el]); Object.assign(el, { type: 'image', src: p.src, x: el.x, y: el.y }); delete el.chart; }
      if (tables.length) {
        await this.owner.pasteText('', tables.map((el) => tableHtml(el.table)).join(''));
        if (tables.length === items.length) return true;
      }
      const list = items.filter((el) => !['media', 'zoom', 'table', 'chart'].includes(el.type)).map((el) => { const { placeholder: _p, anim: _a, master: _m, ...rest } = el; return rest; });
      if (!list.length) return false;
      if (!list.some((el) => this.find(el.id))) {
        const b = boundsOf(list); const at = this.cellCorner();
        walk(list, (el) => { el.x += at.x - b.x; el.y += at.y - b.y; });
      }
      return super.paste({ html: `<!--myomnidocs-slide:${encodeURIComponent(JSON.stringify(list))}-->` });
    }
    if (data.image) { await this.owner.ctx.insertPictureFile(fileOf(data.image)); return true; }
    if (data.text || data.html) { await this.owner.pasteText(data.text ?? '', data.html ?? ''); return true; }
    return false;
  }

  onKey(event) {
    const e = this.owner;
    if (this.editing) { super.onKey(event); return; }
    if (event.key === 'Escape' && !this.ink && !this.tool) { event.preventDefault(); this.select([]); e.focus(); return; }
    if (event.key === 'Escape' && this.tool) { event.preventDefault(); this.setTool(null); if (!this.selection.length) e.focus(); return; }
    if (!this.selection.length && !this.ink && !this.tool) { e.focus(); return; }
    super.onKey(event);
  }

  /** "#Sheet2!B3" and "Sheet2!B3" go to the cell; addresses open. */
  openLink(href) {
    if (macroOf({ link: href })) { this.owner.ctx.runMacro?.(macroOf({ link: href })); return; }
    const place = String(href ?? '').replace(/^#/, '');
    if (!/^[a-z][a-z0-9+.-]*:/i.test(href ?? '') && resolveRef(this.owner, place)) this.owner.goTo(place);
    else this.owner.ctx.openLink(href);
  }

  /** Text in this sheet's shapes. */
  static texts(sheet) {
    const out = [];
    walk(sheet.shapes ?? [], (el) => { if (el.text && !el.textLink) out.push({ el, text: plainText(el.text) }); });
    return out;
  }

  destroy() {
    clearTimeout(this.timer);
    this.catcher?.remove();
    super.destroy();
  }
}
export { newId };
