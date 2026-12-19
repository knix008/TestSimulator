// The presentation editor: one slide on a stage, elements that can be selected, moved, resized,
// rotated and typed into. The page owns the presentation JSON (`Pres`, see crates/slidecore/API.md)
// and its undo; the core only converts files and builds slides from layouts and templates.
import { slideHtml, elementHtml, fitText, slideTitle, plainText, onShapesReady, effectCss } from './render.js';
import { lineEnds, isElbow, nearestSite, sitesOf, canHold, reroute, followShapes, releaseGone } from './connect.js';
import { editRuns } from '../ui/spell.js';
import { eraseStrokes, inkBar, inkBox, inkData, inkState, inkSurface } from '../ui/ink.js';
import { escapeHtml, pointerDrag, clamp } from '../ui/dom.js';

const HISTORY_LIMIT = 200;
/** The grid's spacing (points): half a centimetre. */
export const GRID = 72 / 2.54 / 2;
const HANDLES = [['nw', -1, -1], ['n', 0, -1], ['ne', 1, -1], ['e', 1, 0], ['se', 1, 1], ['s', 0, 1], ['sw', -1, 1], ['w', -1, 0]];
let uid = 0;
export const newId = (prefix = 'e') => `${prefix}${Date.now().toString(36)}${(uid += 1).toString(36)}`;
const clone = (value) => JSON.parse(JSON.stringify(value));
const rad = (deg) => (deg * Math.PI) / 180;

/** Every element in a slide, groups opened (for search and ids). */
export function walk(elements, fn) {
  for (const el of elements ?? []) { fn(el); if (el.children) walk(el.children, fn); }
}

/** Copies of elements with new ids; connectors among them hold on to the copies (others let go). */
export function freshCopies(list, { dx = 0, dy = 0, id = newId } = {}) {
  const copies = clone(list);
  const ids = new Map();
  walk(copies, (el) => { const next = id(el); ids.set(el.id, next); el.id = next; el.x += dx; el.y += dy; });
  walk(copies, (el) => {
    if (!el.conn) return;
    for (const k of ['start', 'end']) if (el.conn[k]) { if (ids.has(el.conn[k].id)) el.conn[k].id = ids.get(el.conn[k].id); else delete el.conn[k]; }
    if (!el.conn.start && !el.conn.end) delete el.conn;
  });
  return copies;
}

/** A group's members as they stand on the page (the group's own turn and flips passed on to them). */
export function ungrouped(g) {
  const list = g.children ?? [];
  const cx = g.x + g.w / 2; const cy = g.y + g.h / 2;
  if (!g.rot && !g.flipH && !g.flipV) return list;
  for (const c of list) {
    let mx = c.x + c.w / 2 - cx; let my = c.y + c.h / 2 - cy;
    let rot = c.rot ?? 0;
    if (g.flipH) { mx = -mx; c.flipH = !c.flipH; rot = -rot; }
    if (g.flipV) { my = -my; c.flipV = !c.flipV; rot = -rot; }
    const a = rad(g.rot ?? 0);
    const x = cx + mx * Math.cos(a) - my * Math.sin(a) - c.w / 2; const y = cy + mx * Math.sin(a) + my * Math.cos(a) - c.h / 2;
    moveBy(c, x - c.x, y - c.y);
    c.rot = (((rot + (g.rot ?? 0)) % 360) + 360) % 360;
  }
  return list;
}

/** The bounding box (points) of elements, rotation ignored. */
export function boundsOf(list) {
  if (!list.length) return null;
  const x1 = Math.min(...list.map((e) => e.x)); const y1 = Math.min(...list.map((e) => e.y));
  const x2 = Math.max(...list.map((e) => e.x + e.w)); const y2 = Math.max(...list.map((e) => e.y + e.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export class SlideEditor {
  constructor(host, ctx, pres) {
    this.type = 'slide';
    this.ctx = ctx;
    this.pres = pres;
    this.index = 0;
    this.selection = [];
    this.editing = null; // { id, cell?: [r, c], box }
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;
    this.zoom = 0; // 0 = fit
    this.tool = null; // drawing tool: { type: 'shape', shape } | { type: 'text' } | { type: 'line', arrow }
    this.clipboard = null;
    this.masterMode = false; // editing the master's drawing (shown behind every slide)
    this.view = 'normal'; // 'normal' | 'sorter' (all slides as pictures) | 'outline' (titles and text)
    this.showGrid = false;
    this.showGuides = false;
    this.diagramNode = -1; // the node of the selected diagram last clicked (-1: the last one)
    this.el = document.createElement('div');
    this.el.className = 'slide-editor office-editor';
    this.el.innerHTML = `<div class="slide-stage" tabindex="0"><div class="slide-frame"><div class="slide-canvas"></div><div class="slide-overlay"></div></div></div><div class="slide-view" hidden></div>`;
    host.append(this.el);
    this.stage = this.el.querySelector('.slide-stage');
    this.frame = this.el.querySelector('.slide-frame');
    this.canvas = this.el.querySelector('.slide-canvas');
    this.overlay = this.el.querySelector('.slide-overlay');
    this.viewEl = this.el.querySelector('.slide-view');
    this.wire();
    this.resizeObserver = new ResizeObserver(() => requestAnimationFrame(() => this.layout()));
    this.resizeObserver.observe(this.stage);
    // Shapes drawn with a stand-in outline get their own when the core's answer arrives (not while typing).
    this.offShapes = onShapesReady(() => { if (!this.editing && this.el.isConnected) this.render(); });
    this.layout();
  }

  get slide() { return this.masterMode ? this.masterSlide() : this.pres.slides[this.index]; }

  /** The master's drawing as a slide (its elements are the presentation's `master.elements`). */
  masterSlide() {
    if (!this.pres.master) this.pres.master = { elements: [] };
    const ed = this;
    return {
      id: 'master', layout: 'blank', hideMaster: true, comments: [], notes: '',
      get elements() { return ed.pres.master.elements; },
      set elements(v) { ed.pres.master.elements = v; },
    };
  }

  /** Master view on or off: insert and edit the drawing behind every slide. */
  setMasterMode(on) {
    if (this.editing) this.finishEditing();
    this.masterMode = Boolean(on);
    if (this.masterMode && this.view !== 'normal') this.setView('normal');
    this.selection = [];
    this.el.classList.toggle('master-mode', this.masterMode);
    this.render();
    this.ctx.refresh(this, 'slides');
  }

  /** Normal, slide sorter or outline view. */
  setView(view) {
    if (this.editing) this.finishEditing();
    this.view = ['sorter', 'outline'].includes(view) ? view : 'normal';
    if (this.view !== 'normal') this.masterMode = false;
    this.el.classList.toggle('master-mode', this.masterMode);
    this.stage.hidden = this.view !== 'normal';
    this.viewEl.hidden = this.view === 'normal';
    this.viewEl.className = `slide-view ${this.view}`;
    if (this.view === 'normal') this.layout(); else this.renderView();
    this.ctx.refresh(this, 'slides');
  }
  get theme() { return this.pres.theme; }
  get scale() { return this.px / this.pres.width; }
  get selected() { return this.selection.map((id) => this.find(id)).filter(Boolean); }

  find(id, list = this.slide?.elements ?? []) {
    for (const el of list) {
      if (el.id === id) return el;
      if (el.children) { const hit = this.find(id, el.children); if (hit) return hit; }
    }
    return null;
  }

  /** The element's index in its slide (top level). */
  indexOf(id) { return (this.slide?.elements ?? []).findIndex((el) => el.id === id); }

  // ───────────────────────── drawing

  layout() {
    const box = this.stage.getBoundingClientRect();
    if (!box.width) return;
    const fit = Math.max(120, Math.min(box.width - 64, (box.height - 64) * (this.pres.width / this.pres.height)));
    this.fitPx = fit;
    const was = this.px;
    this.px = this.zoom ? this.pres.width * this.zoom * (96 / 72) : fit;
    // The window or a panel changed the fitted size: the zoom shown on the tool bar and the status bar follows.
    if (was && was !== this.px) this.ctx.refresh(this, 'mode');
    this.frame.style.width = `${this.px}px`;
    this.frame.style.height = `${(this.px * this.pres.height) / this.pres.width}px`;
    this.render();
  }

  render() {
    if (this.view !== 'normal') { this.renderView(); return; }
    if (!this.slide) { this.canvas.innerHTML = ''; this.overlay.innerHTML = ''; return; }
    if (this.editing) this.finishEditing();
    this.canvas.innerHTML = slideHtml(this.pres, this.slide, this.px, { editable: true, placeholders: true, lang: this.ctx.lang(), comments: !this.masterMode, master: this.masterMode });
    this.canvas.querySelectorAll('.sp-field[data-field="slidenum"]').forEach((el) => { el.textContent = String(this.index + 1); });
    fitText(this.canvas);
    this.frame.classList.toggle('hidden-slide', Boolean(this.slide.hidden));
    this.drawSelection();
  }

  /** The slide sorter (every slide as a picture, dragged to reorder) or the outline (titles and text, typed into). */
  renderView() {
    const v = this.viewEl;
    if (this.view === 'sorter') {
      const w = 220;
      const sections = this.pres.sections ?? [];
      v.innerHTML = `<div class="sorter-grid">${this.pres.slides.map((s, i) => {
        const sec = sections.find((x) => x.start === i);
        return `${sec ? `<div class="sorter-section">${escapeHtml(sec.name)}</div>` : ''}<div class="sorter-item ${i === this.index ? 'active' : ''} ${s.hidden ? 'hidden-slide' : ''}" data-sorter="${i}" draggable="true"><div class="sorter-box">${slideHtml(this.pres, s, w, { number: i + 1 })}</div><span class="sorter-num">${i + 1}</span>${s.transition && s.transition.type !== 'none' ? '<span class="sorter-tr"></span>' : ''}</div>`;
      }).join('')}</div>`;
      v.querySelectorAll('.sorter-box .sp-slide').forEach((x) => fitText(x));
      return;
    }
    if (this.view === 'outline') {
      const bodyOf = (s) => s.elements.find((el) => el.placeholder === 'body' || el.placeholder === 'subtitle');
      v.innerHTML = `<div class="outline-view">${this.pres.slides.map((s, i) => {
        const title = s.elements.find((el) => el.placeholder === 'title');
        const body = bodyOf(s);
        const lines = (body?.text?.paragraphs ?? []).map((p) => `${'\t'.repeat(p.level ?? 0)}${(p.runs ?? []).map((r) => r.text ?? '').join('')}`).join('\n');
        return `<div class="outline-item ${i === this.index ? 'active' : ''}" data-outline="${i}"><span class="outline-num">${i + 1}</span><div class="outline-fields"><input type="text" class="outline-title" data-ot="${i}" value="${escapeHtml(title ? plainText(title.text) : '')}" ${title ? '' : 'disabled'}/>${body ? `<textarea class="outline-body" data-ob="${i}" rows="${Math.max(1, lines.split('\n').length)}">${escapeHtml(lines)}</textarea>` : ''}</div></div>`;
      }).join('')}</div>`;
      const spell = Boolean(this.ctx.spellcheck?.());
      v.querySelectorAll('input, textarea').forEach((x) => { x.spellcheck = spell; });
    }
  }

  /** Typed in the outline view: the slide's title or body text. */
  setOutlineText(index, which, value) {
    const s = this.pres.slides[index];
    if (!s) return;
    const el = which === 'title' ? s.elements.find((x) => x.placeholder === 'title') : s.elements.find((x) => x.placeholder === 'body' || x.placeholder === 'subtitle');
    if (!el) return;
    this.change('outline', () => {
      const old = el.text?.paragraphs ?? [];
      const base = old[0] ?? { runs: [{ text: '' }] };
      const run0 = { ...(base.runs?.[0] ?? {}) };
      const lines = which === 'title' ? [value.replace(/\n/g, ' ')] : value.replace(/\r/g, '').split('\n');
      el.text = { ...(el.text ?? {}), paragraphs: lines.map((line, k) => {
        const level = which === 'title' ? 0 : (/^\t*/.exec(line)?.[0].length ?? 0);
        const like = old.find((p) => (p.level ?? 0) === level) ?? old[k] ?? base;
        return { ...like, level: level || undefined, runs: [{ ...(like.runs?.[0] ?? run0), text: line.replace(/^\t+/, '') }] };
      }) };
    }, { render: false, merge: true });
  }

  /** The element as it is drawn (the sheet's layer puts a cell's text in). */
  shown(el) { return el; }

  /** Redraws one element (after a property change) without rebuilding the slide. */
  renderElement(el) {
    const node = this.canvas.querySelector(`.sp-el[data-id="${CSS.escape(el.id)}"]`);
    if (!node) { this.render(); return; }
    const tmp = document.createElement('div');
    tmp.innerHTML = elementHtml(this.shown(el), this.scale, this.theme, { editable: true, placeholders: true, lang: this.ctx.lang() });
    node.replaceWith(tmp.firstElementChild);
    fitText(this.canvas);
  }

  drawSelection() {
    const s = this.scale;
    const items = this.selected;
    let html = '';
    for (const el of items) {
      const transform = el.rot ? `transform:rotate(${el.rot}deg)` : '';
      const single = items.length === 1 && !el.locked;
      const line = el.type === 'line';
      html += `<div class="sl-sel ${this.editing?.id === el.id ? 'editing' : ''} ${el.locked ? 'locked' : ''}" data-sel="${escapeHtml(el.id)}" style="left:${el.x * s}px;top:${el.y * s}px;width:${Math.max(1, el.w * s)}px;height:${Math.max(1, el.h * s)}px;${transform}">${single && !line ? `${HANDLES.map(([h]) => `<span class="sl-handle h-${h}" data-handle="${h}"></span>`).join('')}<span class="sl-rotate" data-handle="rot"></span>` : ''}${single && line ? `<span class="sl-handle h-p1" data-handle="p1" style="left:${el.flipH ? '100%' : '0'};top:${el.flipV ? '100%' : '0'}"></span><span class="sl-handle h-p2" data-handle="p2" style="left:${el.flipH ? '0' : '100%'};top:${el.flipV ? '0' : '100%'}"></span>${/Connector[345]$/.test(el.shape ?? '') ? `<span class="sl-handle h-bend" data-handle="bend" style="${bendStyle(el)}"></span>` : ''}` : ''}</div>`;
    }
    if (this.showGrid) html += `<div class="sl-grid" style="background-size:${GRID * s}px ${GRID * s}px"></div>`;
    if (this.showGuides) html += (this.pres.guides ?? []).map((g, i) => `<div class="sl-drawguide ${g.dir === 'h' ? 'h' : 'v'}" data-guide="${i}" style="${g.dir === 'h' ? `top:${g.pos * s}px` : `left:${g.pos * s}px`}" title="${Math.round((g.pos / 72) * 254) / 100} cm"></div>`).join('');
    if (this.guides?.length) html += this.guides.map((g) => (g.v !== undefined ? `<div class="sl-guide v" style="left:${g.v * s}px"></div>` : `<div class="sl-guide h" style="top:${g.h * s}px"></div>`)).join('');
    if (this.marquee) { const m = this.marquee; html += `<div class="sl-marquee" style="left:${m.x * s}px;top:${m.y * s}px;width:${m.w * s}px;height:${m.h * s}px"></div>`; }
    this.overlay.innerHTML = html + marksHtml(this.siteMarks, s);
  }

  // ───────────────────────── history

  snapshot() { return JSON.stringify({ pres: this.pres, index: this.index }); }

  /** Changes the presentation: `mutate` edits it in place; the old state goes on the undo stack. */
  change(label, mutate, { render = true, merge = false } = {}) {
    const before = this.snapshot();
    const held = this.holders();
    const result = mutate();
    this.followHolders(held);
    const last = this.undoStack[this.undoStack.length - 1];
    if (merge && last?.label === label && Date.now() - last.time < 800) last.time = Date.now();
    else {
      this.undoStack.push({ label, state: before, time: Date.now() });
      if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    }
    this.redoStack = [];
    this.dirty = true;
    if (render) this.render();
    this.ctx.changed(this);
    return result;
  }

  /** Where the shapes are that connectors of this slide hold on to: id → place (null: no connector is glued). */
  holders() {
    const list = this.slide?.elements ?? [];
    const ids = new Set();
    walk(list, (el) => { if (el.conn) { ids.add(el.conn.start?.id); ids.add(el.conn.end?.id); } });
    if (!ids.size) return null;
    const places = new Map();
    walk(list, (el) => { if (ids.has(el.id)) places.set(el.id, JSON.stringify([el.x, el.y, el.w, el.h, el.rot ?? 0])); });
    return places;
  }
  /** Connectors follow the shapes that moved, and let go of the ones that are gone. */
  followHolders(before) {
    if (!before) return;
    const list = this.slide?.elements ?? [];
    const moved = new Set(); const here = new Set();
    walk(list, (el) => { if (before.has(el.id)) { here.add(el.id); if (before.get(el.id) !== JSON.stringify([el.x, el.y, el.w, el.h, el.rot ?? 0])) moved.add(el.id); } });
    if (moved.size) followShapes(list, moved);
    if (here.size < before.size) releaseGone(list);
  }

  restore(state) {
    const { pres, index } = JSON.parse(state);
    this.pres = pres;
    this.index = clamp(index, 0, pres.slides.length - 1);
    this.selection = [];
    this.layout();
  }

  undo() {
    if (this.editing) { this.finishEditing(); }
    const step = this.undoStack.pop();
    if (!step) return;
    this.redoStack.push({ label: step.label, state: this.snapshot() });
    this.restore(step.state);
    this.dirty = true;
    this.ctx.changed(this);
  }

  redo() {
    const step = this.redoStack.pop();
    if (!step) return;
    this.undoStack.push({ label: step.label, state: this.snapshot(), time: 0 });
    this.restore(step.state);
    this.dirty = true;
    this.ctx.changed(this);
  }

  canUndo() { return Boolean(this.editing) || this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undoLabel() { return this.undoStack[this.undoStack.length - 1]?.label ?? ''; }

  /** Replaces the whole presentation (theme change, template, size): one undo step. */
  replace(label, pres) { this.change(label, () => { this.pres = pres; this.index = clamp(this.index, 0, pres.slides.length - 1); }, { render: false }); this.selection = []; this.layout(); }

  // ───────────────────────── slides

  go(index) {
    if (this.editing) this.finishEditing();
    const next = clamp(index, 0, this.pres.slides.length - 1);
    if (next === this.index && this.canvas.childElementCount) return;
    this.index = next;
    this.selection = [];
    this.render();
    this.ctx.refresh(this, 'slide');
  }

  async addSlide(layout = null, at = this.index + 1) {
    const chosen = layout ?? (this.slide?.layout === 'title' ? 'titleContent' : this.slide?.layout ?? 'titleContent');
    const pres = await this.ctx.core('slide.addSlide', { pres: this.pres, at, layout: chosen, lang: this.ctx.lang() });
    const slide = this.styleLikeDeck(pres.slides[at], at);
    this.change('addSlide', () => { this.pres.slides.splice(at, 0, slide); this.shiftSections(at, 1); this.index = at; }, { render: false });
    this.selection = [];
    this.render();
    this.ctx.refresh(this, 'slides');
  }

  /**
   * A new slide made from a layout takes the look of the deck's slides of that layout (a template's): the
   * placeholders' places and text formatting, the slide's own background and its decoration (shapes and lines
   * without text, such as an accent bar). With no slide of that layout, a slide whose title sits in the same place lends them.
   */
  styleLikeDeck(slide, at) {
    const others = this.pres.slides.map((s, i) => ({ s, d: Math.abs(i - (at - 0.5)) })).sort((p, q) => p.d - q.d).map(({ s }) => s);
    const titleOf = (s) => s.elements.find((el) => el.placeholder === 'title');
    const fresh = titleOf(slide);
    const model = others.find((s) => s.layout === slide.layout)
      ?? (fresh ? others.find((s) => { const t = titleOf(s); return t && Math.abs(t.x - fresh.x) < 2 && Math.abs(t.y - fresh.y) < 2 && Math.abs(t.w - fresh.w) < 2; }) : null);
    if (!model) return slide;
    const out = clone(slide);
    const used = new Set();
    for (const el of out.elements) {
      if (!el.placeholder) continue;
      const like = model.elements.find((m) => m.placeholder === el.placeholder && !used.has(m));
      if (!like) continue;
      used.add(like);
      Object.assign(el, { x: like.x, y: like.y, w: like.w, h: like.h });
      if (like.text && el.text) {
        const { paragraphs, ...props } = clone(like.text);
        const levels = new Map();
        for (const p of paragraphs ?? []) if (!levels.has(p.level ?? 0)) levels.set(p.level ?? 0, p);
        el.text = { ...el.text, ...props, paragraphs: el.text.paragraphs.map((p) => {
          const src = levels.get(p.level ?? 0) ?? paragraphs?.[0];
          if (!src) return p;
          const { runs, ...pprops } = clone(src);
          return { ...p, ...pprops, runs: [{ ...(runs?.find((r) => r.text) ?? runs?.[0] ?? {}), text: '' }] };
        }) };
        delete el.text.fontScale;
      }
      for (const key of ['fill', 'line', 'shadow']) if (like[key] !== undefined) el[key] = clone(like[key]);
    }
    const plain = (el) => ['shape', 'line'].includes(el.type) && !el.placeholder && !plainText(el.text) && !el.link && !el.anim?.length;
    const decoration = model.elements.filter(plain).map((el) => { const c = clone(el); c.id = newId(); walk(c.children, (k) => { k.id = newId(); }); return c; });
    out.elements = [...out.elements, ...decoration];
    if (model.background) out.background = clone(model.background);
    return out;
  }

  duplicateSlide(index = this.index) {
    this.change('duplicateSlide', () => {
      const copy = clone(this.pres.slides[index]);
      copy.id = newId('s');
      copy.elements = freshCopies(copy.elements);
      this.pres.slides.splice(index + 1, 0, copy);
      this.shiftSections(index + 1, 1);
      this.index = index + 1;
    });
    this.ctx.refresh(this, 'slides');
  }

  deleteSlides(indexes = [this.index]) {
    if (this.pres.slides.length <= indexes.length) return false;
    this.change('deleteSlide', () => {
      for (const i of [...indexes].sort((a, b) => b - a)) { this.pres.slides.splice(i, 1); this.shiftSections(i, -1); }
      this.index = clamp(Math.min(...indexes), 0, this.pres.slides.length - 1);
    });
    this.selection = [];
    this.ctx.refresh(this, 'slides');
    return true;
  }

  /** Sections start at slide numbers: a slide added at `at` (+1) or taken away there (-1) moves the later starts.
   *  A slide added where a section starts belongs to the section before (it follows that section's last slide). */
  shiftSections(at, delta) {
    for (const section of this.pres.sections ?? []) {
      if (section.start > at || (delta > 0 && section.start === at && at > 0)) section.start = clamp(section.start + delta, 0, this.pres.slides.length);
    }
  }

  moveSlide(from, to) {
    to = clamp(to, 0, this.pres.slides.length - 1);
    if (from === to) return;
    this.change('moveSlide', () => {
      const [s] = this.pres.slides.splice(from, 1);
      this.pres.slides.splice(to, 0, s);
      this.index = to;
    });
    this.ctx.refresh(this, 'slides');
  }

  setSlide(label, patch, all = false) {
    this.change(label, () => { for (const s of all ? this.pres.slides : [this.slide]) Object.assign(s, clone(patch)); });
    this.ctx.refresh(this, 'slides');
  }

  // ───────────────────────── elements

  select(ids, { add = false } = {}) {
    if (this.editing) this.finishEditing();
    const list = Array.isArray(ids) ? ids : [ids];
    this.selection = add ? [...new Set([...this.selection.filter((id) => !list.includes(id) || list.length > 1), ...list.filter((id) => !this.selection.includes(id) || list.length > 1)])] : list.filter(Boolean);
    this.drawSelection();
    this.ctx.refresh(this, 'selection');
  }

  selectAll() {
    if (this.editing) { const range = document.createRange(); range.selectNodeContents(this.editing.box); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); return; }
    this.select(this.slide.elements.filter((el) => !el.master).map((el) => el.id));
  }

  /** Adds an element to the slide (centred if it has no position) and selects it. */
  insert(el, { label = 'insert', edit = false } = {}) {
    const node = { id: newId(), rot: 0, ...el };
    if (node.x === undefined) { node.x = (this.pres.width - node.w) / 2; node.y = (this.pres.height - node.h) / 2; }
    this.change(label, () => { this.slide.elements.push(node); });
    this.select(node.id);
    if (edit) this.startEditing(node.id);
    return node;
  }

  updateSelected(label, fn, { merge = false } = {}) {
    const items = this.selected;
    if (!items.length) return;
    this.change(label, () => items.forEach((el) => fn(el)), { merge });
    this.ctx.refresh(this, 'selection');
  }

  deleteSelected() {
    if (!this.selection.length) return;
    const ids = new Set(this.selection);
    this.change('delete', () => { this.slide.elements = this.slide.elements.filter((el) => !ids.has(el.id) || el.locked); });
    this.selection = [];
    this.drawSelection();
    this.ctx.refresh(this, 'selection');
  }

  duplicateSelected(offset = 12) {
    const items = this.selected;
    if (!items.length) return;
    const copies = freshCopies(items, { dx: offset, dy: offset });
    this.change('duplicate', () => { this.slide.elements.push(...copies); });
    this.select(copies.map((c) => c.id));
  }

  copy(cut = false) {
    if (this.editing) { document.execCommand(cut ? 'cut' : 'copy'); return; }
    const items = this.selected;
    if (!items.length) return;
    this.clipboard = clone(items);
    const text = items.map((el) => plainText(el.text)).filter(Boolean).join('\n');
    this.ctx.writeText?.(text || ' ', `<!--myomnidocs-slide:${encodeURIComponent(JSON.stringify(items))}-->`);
    if (cut) this.deleteSelected();
  }

  /** Pastes shapes copied in this app, a picture, or text as a new text box. */
  async paste(data = {}) {
    if (this.editing) return false;
    const marker = /<!--myomnidocs-slide:([^>]*)-->/.exec(data.html ?? '');
    let items = marker ? JSON.parse(decodeURIComponent(marker[1])) : null;
    if (!items && this.clipboard && !data.text && !data.image) items = this.clipboard;
    if (items) {
      const d = items.some((el) => this.find(el.id)) ? 12 : 0;
      const copies = freshCopies(items, { dx: d, dy: d });
      this.change('paste', () => { this.slide.elements.push(...copies); });
      this.select(copies.map((c) => c.id));
      return true;
    }
    if (data.image) { await this.insertImage(data.image); return true; }
    if (data.text) {
      const lines = data.text.replace(/\r/g, '').split('\n');
      this.insert({ type: 'text', w: Math.min(this.pres.width * 0.7, 40 + Math.max(...lines.map((l) => l.length)) * 9), h: Math.min(this.pres.height * 0.8, 20 + lines.length * 24), text: { paragraphs: lines.map((line) => ({ runs: [{ text: line, size: 18 }] })), vAlign: 'top', wrap: true, autofit: 'resize' } }, { label: 'paste' });
      return true;
    }
    return false;
  }

  async insertImage(src) {
    const size = await new Promise((resolve) => { const img = new Image(); img.onload = () => resolve([img.naturalWidth, img.naturalHeight]); img.onerror = () => resolve([400, 300]); img.src = src; });
    const k = Math.min(1, (this.pres.width * 0.6) / size[0], (this.pres.height * 0.6) / size[1]);
    return this.insert({ type: 'image', w: Math.round(size[0] * k), h: Math.round(size[1] * k), src }, { label: 'picture' });
  }

  arrange(how) {
    const ids = new Set(this.selection);
    if (!ids.size) return;
    this.change(`arrange.${how}`, () => {
      const list = this.slide.elements;
      const picked = list.filter((el) => ids.has(el.id));
      const rest = list.filter((el) => !ids.has(el.id));
      if (how === 'front') this.slide.elements = [...rest, ...picked];
      else if (how === 'back') this.slide.elements = [...picked, ...rest];
      else {
        const arr = [...list];
        const order = how === 'forward' ? [...arr.keys()].reverse() : [...arr.keys()];
        for (const i of order) {
          if (!ids.has(arr[i].id)) continue;
          const j = how === 'forward' ? i + 1 : i - 1;
          if (j < 0 || j >= arr.length || ids.has(arr[j].id)) continue;
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        this.slide.elements = arr;
      }
    });
  }

  /** Lines up the selection (or one element with the slide). */
  align(how) {
    const items = this.selected;
    if (!items.length) return;
    const area = items.length > 1 ? boundsOf(items) : { x: 0, y: 0, w: this.pres.width, h: this.pres.height };
    this.change(`align.${how}`, () => {
      if (how === 'distributeH' || how === 'distributeV') {
        const horizontal = how === 'distributeH';
        const sorted = [...items].sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y));
        if (sorted.length < 3) return;
        const total = sorted.reduce((s, el) => s + (horizontal ? el.w : el.h), 0);
        const span = horizontal ? area.w : area.h;
        const gap = (span - total) / (sorted.length - 1);
        let pos = horizontal ? area.x : area.y;
        for (const el of sorted) { if (horizontal) { moveBy(el, pos - el.x, 0); pos += el.w + gap; } else { moveBy(el, 0, pos - el.y); pos += el.h + gap; } }
        return;
      }
      for (const el of items) {
        const dx = { left: area.x - el.x, center: area.x + area.w / 2 - (el.x + el.w / 2), right: area.x + area.w - (el.x + el.w) }[how] ?? 0;
        const dy = { top: area.y - el.y, middle: area.y + area.h / 2 - (el.y + el.h / 2), bottom: area.y + area.h - (el.y + el.h) }[how] ?? 0;
        moveBy(el, dx, dy);
      }
    });
    this.ctx.refresh(this, 'selection');
  }

  group() {
    const items = this.selected;
    if (items.length < 2) return;
    const box = boundsOf(items);
    const ids = new Set(items.map((el) => el.id));
    const group = { id: newId('g'), type: 'group', ...box, rot: 0, children: clone(this.slide.elements.filter((el) => ids.has(el.id))) };
    this.change('group', () => {
      const at = this.slide.elements.findIndex((el) => ids.has(el.id));
      this.slide.elements = this.slide.elements.filter((el) => !ids.has(el.id));
      this.slide.elements.splice(at, 0, group);
    });
    this.select(group.id);
  }

  ungroup() {
    const groups = this.selected.filter((el) => el.type === 'group');
    if (!groups.length) return;
    const ids = [];
    this.change('ungroup', () => {
      for (const g of groups) {
        const at = this.slide.elements.indexOf(g);
        this.slide.elements.splice(at, 1, ...ungrouped(g));
        ids.push(...g.children.map((c) => c.id));
      }
    });
    this.select(ids);
  }

  // ───────────────────────── text editing

  startEditing(id, cell = null, point = null) {
    const el = this.find(id);
    if (!el || el.locked || !['text', 'shape'].includes(el.type) && !(el.type === 'table' && cell)) return;
    if (this.editing) this.finishEditing();
    if (el.type !== 'table' && !el.text) el.text = { paragraphs: [{ runs: [{ text: '' }], align: el.type === 'shape' ? 'center' : 'left' }], vAlign: el.type === 'shape' ? 'middle' : 'top', wrap: true };
    this.renderElement(el);
    const node = this.canvas.querySelector(`.sp-el[data-id="${CSS.escape(id)}"]`);
    const box = cell ? node.querySelector(`td[data-r="${cell[0]}"][data-c="${cell[1]}"]`) : node.querySelector('.sp-text-inner');
    if (!box) return;
    box.querySelector('.sp-placeholder')?.remove();
    box.querySelectorAll('.sp-para').forEach((p, i) => { p.dataset.pi = String(i); });
    box.contentEditable = 'true';
    box.spellcheck = Boolean(this.ctx.systemSpelling?.());
    node.classList.add('editing');
    this.editing = { id, cell, box, before: this.snapshot() };
    this.selection = [id];
    this.drawSelection();
    box.focus();
    const sel = getSelection();
    let range = null;
    if (point && document.caretRangeFromPoint) range = document.caretRangeFromPoint(point.x, point.y);
    if (!range || !box.contains(range.startContainer)) { range = document.createRange(); range.selectNodeContents(box); range.collapse(false); }
    sel.removeAllRanges();
    sel.addRange(range);
    box.addEventListener('input', () => { if (el.text?.autofit === 'resize' || el.type === 'text') this.growToText(el, node, box); this.dirty = true; });
    this.ctx.refresh(this, 'editing');
  }

  /** A text box grows down as its text gets longer. */
  growToText(el, node, box) {
    const needed = box.scrollHeight / this.scale + (el.text?.insets?.[1] ?? 3.6) + (el.text?.insets?.[3] ?? 3.6);
    if (needed > el.h + 0.5) { el.h = needed; node.style.height = `${el.h * this.scale}px`; this.drawSelection(); }
  }

  finishEditing() {
    const editing = this.editing;
    if (!editing) return;
    this.editing = null;
    const el = this.find(editing.id);
    if (!el) return;
    const body = readBody(editing.box, this.scale, editing.cell ? (el.table.rows[editing.cell[0]][editing.cell[1]].text ?? { paragraphs: [] }) : el.text);
    const before = JSON.stringify(editing.cell ? el.table.rows[editing.cell[0]][editing.cell[1]].text : el.text);
    if (JSON.stringify(body) !== before) {
      this.undoStack.push({ label: 'typing', state: editing.before, time: Date.now() });
      this.redoStack = [];
      if (editing.cell) el.table.rows[editing.cell[0]][editing.cell[1]].text = body;
      else el.text = body;
      this.dirty = true;
      this.ctx.changed(this);
    }
    this.renderElement(el);
    this.drawSelection();
    this.ctx.refresh(this, 'selection');
  }

  /** Text formatting: inside the text being typed (selection) or on whole selected elements. */
  formatText(prop, value) {
    if (this.editing) {
      const box = this.editing.box;
      box.focus();
      const sel = getSelection();
      if (!sel.rangeCount || !box.contains(sel.anchorNode)) return;
      document.execCommand('styleWithCSS', false, true);
      const exec = { bold: 'bold', italic: 'italic', underline: 'underline', strike: 'strikeThrough', baseline: value > 0 ? 'superscript' : 'subscript' }[prop];
      if (exec) { document.execCommand(exec); return; }
      if (prop === 'color') { document.execCommand('foreColor', false, value); return; }
      if (prop === 'effect') {
        const range = sel.getRangeAt(0);
        if (range.collapsed) return;
        const span = document.createElement('span');
        span.className = 'sp-run';
        span.dataset.fx = value ?? '';
        span.style.cssText = value ? effectCss(value, this.scale) : 'text-shadow:none;-webkit-text-stroke:0';
        span.append(range.extractContents());
        span.querySelectorAll('[data-fx]').forEach((n) => { delete n.dataset.fx; n.style.textShadow = ''; n.style.webkitTextStroke = ''; n.style.paintOrder = ''; });
        range.insertNode(span);
        sel.removeAllRanges();
        const after = document.createRange(); after.selectNodeContents(span); sel.addRange(after);
        return;
      }
      if (prop === 'highlight') { document.execCommand('hiliteColor', false, value ?? 'transparent'); return; }
      if (prop === 'font') { document.execCommand('fontName', false, value); return; }
      if (prop === 'size' || prop === 'sizeStep') {
        const range = sel.getRangeAt(0);
        if (range.collapsed) return;
        const span = document.createElement('span');
        const current = parseFloat(getComputedStyle(range.startContainer.parentElement).fontSize) / this.scale;
        const pt = prop === 'size' ? value : stepSize(current, value);
        span.style.fontSize = `${pt * this.scale}px`;
        span.dataset.size = String(pt);
        span.append(range.extractContents());
        span.querySelectorAll('[style*="font-size"]').forEach((n) => { n.style.fontSize = ''; });
        range.insertNode(span);
        sel.removeAllRanges();
        const after = document.createRange(); after.selectNodeContents(span); sel.addRange(after);
        return;
      }
      if (prop === 'align') { document.execCommand({ left: 'justifyLeft', center: 'justifyCenter', right: 'justifyRight', justify: 'justifyFull' }[value]); return; }
      return;
    }
    const items = this.selected.filter((el) => el.text || el.type === 'table' || el.type === 'group');
    if (!items.length) return;
    this.change(`format.${prop}`, () => items.forEach((el) => eachBody(el, (body) => {
      for (const p of body.paragraphs ?? []) {
        if (prop === 'align') { p.align = value; continue; }
        for (const r of p.runs ?? []) {
          if (['bold', 'italic', 'underline', 'strike'].includes(prop)) r[prop] = value;
          else if (prop === 'sizeStep') r.size = stepSize(r.size ?? 18, value);
          else if (value === null) delete r[prop];
          else r[prop] = value;
        }
      }
    })));
    this.ctx.refresh(this, 'selection');
  }

  /** Paragraph settings (bullets, levels, spacing) for the paragraphs being typed in or whole elements. */
  formatParagraph(fn) {
    if (this.editing) {
      const el = this.find(this.editing.id);
      const sel = getSelection();
      const box = this.editing.box;
      const paras = [...box.querySelectorAll('.sp-para')].filter((p) => sel.rangeCount && sel.getRangeAt(0).intersectsNode(p));
      // Commit the typed text first so the change is a normal undo step, then edit the paragraphs.
      const indexes = paras.map((p) => [...box.querySelectorAll('.sp-para')].indexOf(p));
      const cell = this.editing.cell;
      this.finishEditing();
      const body = cell ? el.table.rows[cell[0]][cell[1]].text : el.text;
      this.change('paragraph', () => indexes.forEach((i) => body.paragraphs[i] && fn(body.paragraphs[i])));
      this.startEditing(el.id, cell);
      return;
    }
    const items = this.selected;
    if (!items.length) return;
    this.change('paragraph', () => items.forEach((el) => eachBody(el, (body) => body.paragraphs.forEach(fn))));
    this.ctx.refresh(this, 'selection');
  }

  /** The formatting at the caret (or of the first selected element) for the tool bars. */
  textState() {
    if (this.editing) {
      const sel = getSelection();
      const node = sel.anchorNode?.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
      if (node && this.editing.box.contains(node)) {
        const cs = getComputedStyle(node);
        const para = node.closest('.sp-para');
        return {
          font: (node.closest('[data-font]')?.dataset.font) ?? cs.fontFamily.split(',')[0].replace(/["']/g, ''),
          size: Math.round((parseFloat(cs.fontSize) / this.scale) * 2) / 2,
          bold: document.queryCommandState('bold'), italic: document.queryCommandState('italic'), underline: document.queryCommandState('underline'), strike: document.queryCommandState('strikeThrough'),
          baseline: document.queryCommandState('superscript') ? 30 : document.queryCommandState('subscript') ? -25 : 0,
          align: para?.style.textAlign || para?.dataset.align || 'left',
          bullet: para?.dataset.btype ?? 'none',
        };
      }
    }
    const el = this.selected.find((e) => e.text) ?? this.selected[0];
    const p = el?.text?.paragraphs?.[0];
    const r = p?.runs?.find((x) => x.text) ?? p?.runs?.[0] ?? {};
    return { font: r.font ?? (el?.placeholder === 'title' ? this.theme?.fonts?.major : this.theme?.fonts?.minor) ?? '', size: r.size ?? 18, bold: Boolean(r.bold), italic: Boolean(r.italic), underline: Boolean(r.underline), strike: Boolean(r.strike), baseline: r.baseline ?? 0, align: p?.align ?? 'left', bullet: p?.bullet?.type ?? 'none', color: r.color, effect: r.effect };
  }

  // ───────────────────────── pointer and keys

  wire() {
    this.stage.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    this.stage.addEventListener('dblclick', (event) => this.onDoubleClick(event));
    this.stage.addEventListener('contextmenu', (event) => {
      // While typing: the corrections of a marked word, else the system's own menu.
      if (this.editing && this.editing.box.contains(event.target)) { this.ctx.editingMenu?.(this, event); return; }
      event.preventDefault();
      const hit = this.hitElement(event);
      if (hit && !this.selection.includes(hit.id)) this.select(hit.id);
      if (!hit && this.selection.length) this.select([]);
      this.ctx.contextMenu?.(this, event, hit);
    });
    this.stage.addEventListener('keydown', (event) => this.onKey(event));
    this.stage.addEventListener('copy', (event) => { if (this.editing) return; event.preventDefault(); this.copy(false); });
    this.stage.addEventListener('cut', (event) => { if (this.editing) return; event.preventDefault(); this.copy(true); });
    this.stage.addEventListener('paste', (event) => this.onPaste(event));
    this.stage.addEventListener('click', (event) => {
      const link = event.target.closest('.sp-link');
      const go = (href) => { const at = this.jumpTarget(href); if (at !== null) this.go(at); else this.ctx.openLink?.(href); };
      if (link && (event.ctrlKey || event.metaKey)) { event.preventDefault(); go(link.dataset.link); }
      else if (link) event.preventDefault();
      else if (event.ctrlKey || event.metaKey) {
        const hit = this.hitElement(event);
        const href = hit?.type === 'zoom' ? `#slide=${hit.zoom}` : hit?.link;
        if (href) { event.preventDefault(); go(href); }
      }
    });
    document.addEventListener('selectionchange', this.onSelectionChange = () => { if (this.editing) this.ctx.refresh(this, 'caret'); });
    // The slide sorter: a click picks a slide, a double click opens it, a drag moves it.
    let from = -1;
    const v = this.viewEl;
    v.addEventListener('click', (event) => {
      const item = event.target.closest('[data-sorter]');
      if (!item) return;
      this.index = Number(item.dataset.sorter);
      v.querySelectorAll('.sorter-item').forEach((x) => x.classList.toggle('active', x === item));
      this.ctx.refresh(this, 'slide');
    });
    v.addEventListener('dblclick', (event) => { const item = event.target.closest('[data-sorter]'); if (item) { this.index = Number(item.dataset.sorter); this.setView('normal'); } });
    v.addEventListener('dragstart', (event) => { from = Number(event.target.closest('[data-sorter]')?.dataset.sorter ?? -1); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; });
    v.addEventListener('dragover', (event) => { if (from >= 0) event.preventDefault(); });
    v.addEventListener('drop', (event) => { event.preventDefault(); const over = event.target.closest('[data-sorter]'); if (from >= 0 && over) this.moveSlide(from, Number(over.dataset.sorter)); from = -1; });
    v.addEventListener('keydown', (event) => {
      if (this.view !== 'sorter') return;
      if (event.key === 'Delete') { event.preventDefault(); this.deleteSlides([this.index]); }
      else if (event.key === 'Enter') { event.preventDefault(); this.setView('normal'); }
    });
    // The outline view: typing changes the slide's title or text.
    v.addEventListener('input', (event) => {
      const t = event.target;
      if (t.dataset.ot !== undefined) this.setOutlineText(Number(t.dataset.ot), 'title', t.value);
      else if (t.dataset.ob !== undefined) { this.setOutlineText(Number(t.dataset.ob), 'body', t.value); t.rows = Math.max(1, t.value.split('\n').length); }
    });
    v.addEventListener('focusin', (event) => {
      const item = event.target.closest('[data-outline]');
      if (item && Number(item.dataset.outline) !== this.index) { this.index = Number(item.dataset.outline); v.querySelectorAll('.outline-item').forEach((x) => x.classList.toggle('active', x === item)); this.ctx.refresh(this, 'slide'); }
    });
    v.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab' || event.target.dataset.ob === undefined) return;
      // Tab and Shift+Tab: the line's level.
      event.preventDefault();
      const t = event.target;
      const start = t.value.lastIndexOf('\n', t.selectionStart - 1) + 1;
      if (event.shiftKey) { if (t.value[start] === '\t') { t.setRangeText('', start, start + 1, 'end'); } }
      else t.setRangeText('\t', start, start, 'end');
      t.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  async onPaste(event) {
    const data = event.clipboardData;
    if (this.editing) {
      // Plain text only inside a text box: the paste keeps the box's formatting.
      event.preventDefault();
      document.execCommand('insertText', false, data.getData('text/plain'));
      return;
    }
    event.preventDefault();
    const file = [...(data?.files ?? [])].find((f) => f.type.startsWith('image/'));
    const image = file ? await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(file); }) : null;
    await this.paste({ html: data?.getData('text/html'), text: data?.getData('text/plain'), image });
  }

  point(event) {
    const box = this.frame.getBoundingClientRect();
    return { x: (event.clientX - box.left) / this.scale, y: (event.clientY - box.top) / this.scale };
  }

  hitElement(event) {
    const node = event.target.closest?.('.sp-el');
    if (node && this.canvas.contains(node)) {
      // The top-level element (groups select as one).
      let top = node;
      while (top.parentElement?.closest('.sp-el') && this.canvas.contains(top.parentElement.closest('.sp-el'))) top = top.parentElement.closest('.sp-el');
      // The master's decoration (an imported file's) is part of the background.
      const hit = this.find(top.dataset.id);
      return hit?.master ? null : hit;
    }
    const sel = event.target.closest?.('[data-sel]');
    return sel ? this.find(sel.dataset.sel) : null;
  }

  /** The animation painter: the next elements clicked get these animations (Ctrl goes on, Escape ends). */
  setAnimPainter(anim) {
    this.animPainter = anim;
    this.stage.classList.toggle('painting', Boolean(anim));
    this.ctx.refresh(this, 'mode');
    if (anim) this.focus();
  }

  onPointerDown(event) {
    if (event.button !== 0) return;
    if (this.animPainter) {
      event.preventDefault();
      const to = this.hitElement(event);
      if (to) this.change('animationPainter', () => { to.anim = clone(this.animPainter).map(({ order: _order, ...a }) => a); });
      if (to) this.select(to.id);
      if (!event.ctrlKey) this.setAnimPainter(null);
      return;
    }
    if (this.editing && this.editing.box.contains(event.target)) return;
    this.stage.focus({ preventScroll: true });
    const p = this.point(event);
    if (this.tool) { this.drawTool(event, p); return; }
    const handle = event.target.closest('[data-handle]');
    if (handle) { event.preventDefault(); this.dragHandle(event, handle.dataset.handle); return; }
    const guide = event.target.closest('[data-guide]');
    if (guide) { event.preventDefault(); this.dragGuide(event, Number(guide.dataset.guide)); return; }
    const comment = event.target.closest('.sp-comment');
    if (comment) { event.preventDefault(); this.ctx.showComment?.(this, Number(comment.dataset.comment)); return; }
    const hit = this.hitElement(event);
    if (hit?.type === 'diagram') this.diagramNode = this.nodeAt(hit, event);
    if (this.editing) this.finishEditing();
    if (!hit) {
      if (!event.shiftKey && !event.ctrlKey) this.select([]);
      this.dragMarquee(event, p);
      return;
    }
    event.preventDefault();
    if (event.shiftKey || event.ctrlKey) { this.select(hit.id, { add: true }); return; }
    if (!this.selection.includes(hit.id)) this.select(hit.id);
    this.dragMove(event, hit);
  }

  onDoubleClick(event) {
    const hit = this.hitElement(event);
    if (!hit) return;
    if (hit.type === 'table') {
      const td = event.target.closest('td[data-r]');
      if (td) this.startEditing(hit.id, [Number(td.dataset.r), Number(td.dataset.c)], { x: event.clientX, y: event.clientY });
      return;
    }
    if (hit.type === 'chart') { this.ctx.editChart?.(this, hit); return; }
    if (hit.type === 'diagram') { this.ctx.editDiagram?.(this, hit); return; }
    if (hit.type === 'math') { this.ctx.editMath?.(this, hit); return; }
    if (hit.type === 'wordart') { this.ctx.editArt?.(this, hit); return; }
    if (hit.type === 'ink') return;
    if (hit.type === 'zoom' || hit.type === 'media') return;
    if (hit.type === 'image') { this.ctx.pictureMenu?.(this, hit, event); return; }
    this.startEditing(hit.id, null, { x: event.clientX, y: event.clientY });
  }

  /** The diagram node under the pointer (by the text of the shape clicked), else -1. */
  nodeAt(diagram, event) {
    const node = event.target.closest?.('.sp-el');
    const shape = node && node.dataset.id !== diagram.id ? diagram.children?.find((c) => c.id === node.dataset.id) : null;
    const text = shape ? plainText(shape.text).split('\n')[0].trim() : '';
    return text ? (diagram.diagram?.nodes ?? []).findIndex((n) => n.text.trim() === text) : -1;
  }

  /** A drawing guide dragged along; dragged off the slide it goes away. */
  dragGuide(event, i) {
    const before = this.snapshot();
    const g = this.pres.guides?.[i];
    if (!g) return;
    pointerDrag(event, {
      threshold: 0,
      move: (dx, dy, e) => {
        const p = this.point(e);
        g.pos = Math.round((g.dir === 'h' ? p.y : p.x) * 4) / 4;
        this.drawSelection();
      },
      end: (e, moved) => {
        if (!moved) return;
        const max = g.dir === 'h' ? this.pres.height : this.pres.width;
        if (g.pos < 0 || g.pos > max) this.pres.guides.splice(i, 1);
        this.undoStack.push({ label: 'guide', state: before, time: Date.now() });
        this.redoStack = [];
        this.dirty = true;
        this.drawSelection();
        this.ctx.changed(this);
      },
    });
  }

  dragMarquee(event, start) {
    const base = event.shiftKey || event.ctrlKey ? [...this.selection] : [];
    pointerDrag(event, {
      move: (dx, dy) => {
        const s = this.scale;
        this.marquee = { x: Math.min(start.x, start.x + dx / s), y: Math.min(start.y, start.y + dy / s), w: Math.abs(dx / s), h: Math.abs(dy / s) };
        const m = this.marquee;
        const inside = this.slide.elements.filter((el) => !el.master && el.x >= m.x && el.y >= m.y && el.x + el.w <= m.x + m.w && el.y + el.h <= m.y + m.h).map((el) => el.id);
        this.selection = [...new Set([...base, ...inside])];
        this.drawSelection();
      },
      end: () => { this.marquee = null; this.drawSelection(); this.ctx.refresh(this, 'selection'); },
    });
  }

  /** Snap lines: slide edges and centre, other elements' edges and centres. */
  snapTargets(exclude) {
    const xs = [0, this.pres.width / 2, this.pres.width]; const ys = [0, this.pres.height / 2, this.pres.height];
    if (this.showGuides) for (const g of this.pres.guides ?? []) (g.dir === 'h' ? ys : xs).push(g.pos);
    if (this.showGrid) {
      for (let x = GRID; x < this.pres.width; x += GRID) xs.push(x);
      for (let y = GRID; y < this.pres.height; y += GRID) ys.push(y);
    }
    for (const el of this.slide.elements) {
      if (exclude.has(el.id)) continue;
      xs.push(el.x, el.x + el.w / 2, el.x + el.w); ys.push(el.y, el.y + el.h / 2, el.y + el.h);
    }
    return { xs, ys };
  }

  dragMove(event, hit) {
    const items = this.selected.filter((el) => !el.locked);
    if (!items.length) return;
    const starts = items.map((el) => clone(el));
    const movedIds = new Set();
    walk(items, (el) => movedIds.add(el.id));
    const box0 = boundsOf(items);
    const targets = this.snapTargets(new Set(items.map((el) => el.id)));
    const before = this.snapshot();
    let duplicated = false;
    pointerDrag(event, {
      move: (dx, dy, e) => {
        if (e.ctrlKey && !duplicated) duplicated = true;
        let mx = dx / this.scale; let my = dy / this.scale;
        if (e.shiftKey) { if (Math.abs(mx) > Math.abs(my)) my = 0; else mx = 0; }
        this.guides = [];
        if (!e.altKey) {
          const tol = 6 / this.scale;
          const snap = (vals, edges, axis) => {
            let best = null;
            for (const t of vals) for (const edge of edges) { const d = t - edge; if (Math.abs(d) < tol && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, t }; }
            if (best) this.guides.push(axis === 'x' ? { v: best.t } : { h: best.t });
            return best?.d ?? 0;
          };
          mx += snap(targets.xs, [box0.x + mx, box0.x + mx + box0.w / 2, box0.x + mx + box0.w], 'x');
          my += snap(targets.ys, [box0.y + my, box0.y + my + box0.h / 2, box0.y + my + box0.h], 'y');
        }
        items.forEach((el, i) => { const s = starts[i]; moveTo(el, s, s.x + mx, s.y + my); });
        for (const el of items) {
          const node = this.canvas.querySelector(`.sp-el[data-id="${CSS.escape(el.id)}"]`);
          if (node) { node.style.left = `${el.x * this.scale}px`; node.style.top = `${el.y * this.scale}px`; }
        }
        // Connectors stay with the shapes; one dragged away itself lets go of what stayed behind.
        for (const el of items) {
          if (!el.conn) continue;
          for (const k of ['start', 'end']) if (el.conn[k] && !movedIds.has(el.conn[k].id)) delete el.conn[k];
          if (!el.conn.start && !el.conn.end) delete el.conn;
        }
        for (const el of followShapes(this.slide.elements, movedIds)) if (!movedIds.has(el.id)) this.renderElement(el);
        this.drawSelection();
      },
      end: (e, moved) => {
        this.guides = [];
        if (!moved) { this.drawSelection(); return; }
        // Ctrl+drag leaves a copy where the elements were.
        if (duplicated) this.slide.elements.push(...freshCopies(starts));
        this.undoStack.push({ label: duplicated ? 'duplicate' : 'move', state: before, time: Date.now() });
        this.redoStack = [];
        this.dirty = true;
        this.render();
        this.ctx.changed(this);
        this.ctx.refresh(this, 'selection');
        void hit;
      },
    });
  }

  dragHandle(event, handle) {
    const el = this.selected[0];
    if (!el || el.locked) return;
    const start = clone(el);
    const before = this.snapshot();
    const keepRatio = el.type === 'image';
    const node = () => this.canvas.querySelector(`.sp-el[data-id="${CSS.escape(el.id)}"]`);
    pointerDrag(event, {
      threshold: 1,
      move: (dx, dy, e) => {
        const s = this.scale;
        if (handle === 'rot') {
          const box = this.frame.getBoundingClientRect();
          const cx = box.left + (start.x + start.w / 2) * s; const cy = box.top + (start.y + start.h / 2) * s;
          let angle = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI + 90;
          if (e.shiftKey) angle = Math.round(angle / 15) * 15;
          el.rot = ((Math.round(angle) % 360) + 360) % 360;
        } else if (handle === 'p1' || handle === 'p2') {
          // Line ends: near a shape's side they hold on to it (Alt: they do not).
          const pts = lineEnds(start);
          const p = this.point(e);
          const i = handle === 'p1' ? 0 : 1;
          const site = e.altKey ? null : nearestSite(this.slide.elements, [p.x, p.y], 10 / s, el.id);
          pts[i] = site?.at ?? [p.x, p.y];
          if (e.shiftKey && !site) { const o = pts[1 - i]; if (Math.abs(p.x - o[0]) > Math.abs(p.y - o[1])) pts[i][1] = o[1]; else pts[i][0] = o[0]; }
          el.conn = { ...(start.conn ?? {}) };
          const end = i ? 'end' : 'start';
          if (site) el.conn[end] = { id: site.id, site: site.site }; else delete el.conn[end];
          reroute(el, (id) => this.find(id), pts);
          if (!el.conn.start && !el.conn.end) delete el.conn;
          this.siteMarks = this.sitesNear(p, el.id);
        } else if (handle === 'bend') {
          const a = rad(start.rot ?? 0);
          const lx = ((dx / s) * Math.cos(a) + (dy / s) * Math.sin(a)) * (start.flipH ? -1 : 1);
          el.adj = { ...(start.adj ?? {}), adj1: Math.round((start.adj?.adj1 ?? 50000) + (lx / Math.max(1, start.w)) * 100000) };
        } else {
          const [, fx, fy] = HANDLES.find(([h]) => h === handle);
          const a = rad(start.rot ?? 0);
          const lx = (dx / s) * Math.cos(a) + (dy / s) * Math.sin(a);
          const ly = -(dx / s) * Math.sin(a) + (dy / s) * Math.cos(a);
          let w = Math.max(4, start.w + fx * lx);
          let h = Math.max(4, start.h + fy * ly);
          if ((keepRatio !== e.shiftKey) && fx && fy) { const k = Math.max(w / start.w, h / start.h); w = start.w * k; h = start.h * k; }
          const dw = (w - start.w) * fx; const dh = (h - start.h) * fy;
          const cxl = fx ? dw / 2 : 0; const cyl = fy ? dh / 2 : 0;
          const cx = start.x + start.w / 2 + cxl * Math.cos(a) - cyl * Math.sin(a);
          const cy = start.y + start.h / 2 + cxl * Math.sin(a) + cyl * Math.cos(a);
          if (e.altKey) { w = Math.max(4, start.w + 2 * fx * lx); h = Math.max(4, start.h + 2 * fy * ly); Object.assign(el, { x: start.x + start.w / 2 - w / 2, y: start.y + start.h / 2 - h / 2, w, h }); }
          else Object.assign(el, { x: cx - w / 2, y: cy - h / 2, w, h });
          if (el.type === 'group' || el.type === 'diagram') scaleChildren(el, start);
        }
        if (el.type !== 'line') { const ids = new Set(); walk([el], (x) => ids.add(x.id)); for (const c of followShapes(this.slide.elements, ids)) this.renderElement(c); }
        const n = node();
        if (n) {
          const tmp = document.createElement('div');
          tmp.innerHTML = elementHtml(this.shown(el), s, this.theme, { editable: true, placeholders: true, lang: this.ctx.lang() });
          n.replaceWith(tmp.firstElementChild);
        }
        this.drawSelection();
      },
      end: (e, moved) => {
        this.siteMarks = null;
        if (!moved) { this.drawSelection(); return; }
        this.undoStack.push({ label: handle === 'rot' ? 'rotate' : 'resize', state: before, time: Date.now() });
        this.redoStack = [];
        this.dirty = true;
        this.render();
        this.ctx.changed(this);
        this.ctx.refresh(this, 'selection');
        // A diagram is laid out again in its new box (text sizes follow).
        if (el.type === 'diagram' && handle !== 'rot') this.ctx.relayoutDiagram?.(this, el);
      },
    });
  }

  /** Drawing a new shape, text box or line by dragging (a click makes a default size). */
  drawTool(event, start) {
    event.preventDefault();
    const tool = this.tool;
    const line = tool.type === 'line';
    const ghost = document.createElement('div');
    ghost.className = line ? 'sl-ghost' : 'sl-marquee draw';
    this.overlay.append(ghost);
    const theme = this.theme?.colors ?? {};
    // A line drawn from or to a shape's side holds on to it.
    const from = line ? nearestSite(this.slide.elements, [start.x, start.y], 10 / this.scale) : null;
    let to = null;
    const drawn = (p) => {
      const el = { id: 'ghost', type: 'line', ...(tool.shape ? { shape: tool.shape } : {}), ...lineFromPoints([from?.at ?? [start.x, start.y], to?.at ?? p]), line: { color: theme.accent1 ?? '#4472c4', width: 2 }, arrow: tool.arrow ? { head: 'triangle', tail: tool.arrow === 'both' || tool.arrow === 'double' ? 'triangle' : 'none' } : undefined };
      if (from || to) el.conn = { ...(from ? { start: { id: from.id, site: from.site } } : {}), ...(to ? { end: { id: to.id, site: to.site } } : {}) };
      return reroute(el, (id) => this.find(id), [from?.at ?? [start.x, start.y], to?.at ?? p]);
    };
    let end = start;
    pointerDrag(event, {
      threshold: 0,
      move: (dx, dy, e) => {
        end = this.point(e);
        if (e.shiftKey && tool.type !== 'line') { const d = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y)); end = { x: start.x + Math.sign(end.x - start.x || 1) * d, y: start.y + Math.sign(end.y - start.y || 1) * d }; }
        const s = this.scale;
        if (line) {
          to = e.altKey ? null : nearestSite(this.slide.elements, [end.x, end.y], 10 / s, from?.id);
          if (e.shiftKey && !to) { if (Math.abs(end.x - start.x) > Math.abs(end.y - start.y)) end = { x: end.x, y: start.y }; else end = { x: start.x, y: end.y }; }
          ghost.innerHTML = elementHtml(drawn([end.x, end.y]), s, this.theme) + marksHtml(this.sitesNear(end), s);
          return;
        }
        Object.assign(ghost.style, { left: `${Math.min(start.x, end.x) * s}px`, top: `${Math.min(start.y, end.y) * s}px`, width: `${Math.abs(end.x - start.x) * s}px`, height: `${Math.abs(end.y - start.y) * s}px` });
      },
      end: (e, moved) => {
        ghost.remove();
        const keep = e.ctrlKey;
        if (!keep) this.tool = null;
        this.stage.classList.toggle('drawing', Boolean(this.tool));
        if (line) {
          const { id: _ghost, ...el } = drawn(moved ? [end.x, end.y] : [start.x + 160, start.y + (tool.shape && isElbow(tool) ? 60 : 0)]);
          this.insert(el, { label: 'line' });
          return;
        }
        let x = Math.min(start.x, end.x); let y = Math.min(start.y, end.y);
        let w = Math.abs(end.x - start.x); let h = Math.abs(end.y - start.y);
        if (!moved || w < 4 || h < 4) { w = tool.type === 'text' ? 240 : 120; h = tool.type === 'text' ? 40 : 120; x = start.x; y = start.y; }
        if (tool.type === 'text') {
          this.insert({ type: 'text', x, y, w, h, shape: 'rect', text: { paragraphs: [{ runs: [{ text: '', size: 18 }] }], vAlign: 'top', wrap: true, autofit: 'resize' } }, { label: 'textBox', edit: true });
          return;
        }
        this.insert({ type: 'shape', x, y, w, h, shape: tool.shape, fill: { type: 'solid', color: theme.accent1 ?? '#4472c4' }, line: { color: darker(theme.accent1 ?? '#4472c4'), width: 1 }, text: { paragraphs: [{ align: 'center', runs: [{ text: '', size: 18, color: '#ffffff' }] }], vAlign: 'middle', wrap: true } }, { label: 'shape' });
      },
    });
  }

  /** The sides of the shapes near a point (shown while a line is drawn). */
  sitesNear(p, not = '') {
    const r = 40 / this.scale;
    return (this.slide?.elements ?? []).filter((el) => el.id !== not && canHold(el) && p.x >= el.x - r && p.x <= el.x + el.w + r && p.y >= el.y - r && p.y <= el.y + el.h + r).flatMap((el) => sitesOf(el));
  }

  // ───────────────────────── ink

  /** Drawing by hand on or off: a surface over the page takes the pen, a finger or the mouse. */
  setInk(on) {
    if (!on) {
      if (!this.ink) return;
      this.ink.surface.close();
      this.ink.bar.close();
      this.ink = null;
      this.el.classList.remove('inking');
      this.focus();
      this.ctx.refresh(this, 'mode');
      return;
    }
    if (this.ink) return;
    if (this.editing) this.finishEditing();
    this.tool = null;
    this.select([]);
    this.inkState ??= inkState();
    const s = () => this.scale;
    const host = this.inkHost();
    const origin = () => { const a = this.frame.getBoundingClientRect(); const b = host.getBoundingClientRect(); return [a.left - b.left, a.top - b.top]; };
    const surface = inkSurface(host, {
      tool: () => this.inkState,
      toPoint: (event) => this.point(event),
      toScreen: (p) => { const [x, y] = origin(); return { x: x + p.x * s(), y: y + p.y * s() }; },
      scale: s,
      onStroke: (stroke) => this.addStroke(stroke),
      onErase: (at, radius) => this.eraseInk(at, radius / s()),
      onDone: () => { if (this.ink?.erasing) { this.ink.erasing = false; this.ctx.changed(this); } },
    });
    const bar = inkBar(this.inkBarHost(), { state: this.inkState, onChange: () => {}, onDone: () => this.setInk(false) });
    this.ink = { surface, bar, id: null };
    this.el.classList.add('inking');
    this.ctx.refresh(this, 'mode');
  }
  inkHost() { return this.frame; }
  inkBarHost() { return this.el; }

  /** A stroke goes into the drawing begun in this turn of drawing (strokes written together stay together). */
  addStroke(stroke) {
    const now = Date.now();
    const last = this.ink && now - (this.ink.time ?? 0) < 1500 ? this.find(this.ink.id) : null;
    const apart = last && (() => { const b = inkBox([stroke]); const m = 24; return !b || b[0] > last.x + last.w + m || b[2] < last.x - m || b[1] > last.y + last.h + m || b[3] < last.y - m; })();
    const strokes = last && !apart ? [...strokesOnPage(last), stroke] : [stroke];
    const data = inkData(strokes);
    const [x, y, x1, y1] = data.box;
    const look = { x, y, w: x1 - x, h: y1 - y, ink: { box: data.box, strokes: data.strokes } };
    if (last && !apart) this.change('ink', () => Object.assign(this.find(last.id), look), { merge: true });
    else {
      const id = newId('k');
      this.change('ink', () => { this.slide.elements.push({ id, type: 'ink', rot: 0, ...look }); });
      if (this.ink) this.ink.id = id;
    }
    if (this.ink) this.ink.time = Date.now();
  }
  eraseInk(at, radius) {
    for (const el of [...this.slide.elements]) {
      if (el.type !== 'ink' || el.locked) continue;
      const rest = eraseStrokes(strokesOnPage(el), at, radius, this.inkState?.erase);
      if (!rest) continue;
      this.change('erase', () => {
        if (!rest.length) { this.slide.elements = this.slide.elements.filter((x) => x.id !== el.id); return; }
        const data = inkData(rest);
        const [x, y, x1, y1] = data.box;
        Object.assign(this.find(el.id), { x, y, w: x1 - x, h: y1 - y, rot: 0, flipH: false, flipV: false, ink: { box: data.box, strokes: data.strokes } });
      }, { merge: true });
      if (this.ink) this.ink.time = 0;
    }
  }

  setTool(tool) {
    if (this.ink) this.setInk(false);
    if (this.editing) this.finishEditing();
    this.tool = tool;
    this.stage.classList.toggle('drawing', Boolean(tool));
    this.stage.focus({ preventScroll: true });
  }

  onKey(event) {
    if (this.editing) {
      if (event.key === 'Escape') { event.preventDefault(); this.finishEditing(); this.stage.focus(); return; }
      if (event.key === 'Tab' && !this.editing.cell) {
        event.preventDefault();
        const dir = event.shiftKey ? -1 : 1;
        this.formatParagraph((p) => shiftLevel(p, dir));
        return;
      }
      if (event.key === 'Tab' && this.editing.cell) {
        event.preventDefault();
        const el = this.find(this.editing.id);
        const [r, c] = this.editing.cell;
        const cols = el.table.rows[0].length;
        let n = r * cols + c + (event.shiftKey ? -1 : 1);
        if (n >= el.table.rows.length * cols) { this.finishEditing(); this.change('tableRow', () => addTableRow(el, el.table.rows.length)); n = r * cols + c + 1; }
        n = clamp(n, 0, el.table.rows.length * cols - 1);
        this.startEditing(el.id, [Math.floor(n / cols), n % cols]);
      }
      return;
    }
    if (this.ink && event.key === 'Escape') { event.preventDefault(); this.setInk(false); return; }
    if (event.target !== this.stage) return;
    const mod = event.ctrlKey || event.metaKey;
    if (event.key === 'Escape') { if (this.animPainter) this.setAnimPainter(null); else if (this.tool) this.setTool(null); else this.select([]); event.preventDefault(); return; }
    if ((event.key === 'Delete' || event.key === 'Backspace') && this.selection.length) { event.preventDefault(); this.deleteSelected(); return; }
    if (event.key.startsWith('Arrow') && this.selection.length) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : mod ? 0.75 : 2;
      const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
      this.updateSelected('nudge', (el) => { if (!el.locked) moveBy(el, dx, dy); }, { merge: true });
      return;
    }
    if (event.key.startsWith('Arrow') || event.key === 'PageDown' || event.key === 'PageUp') {
      event.preventDefault();
      this.go(this.index + (['ArrowDown', 'ArrowRight', 'PageDown'].includes(event.key) ? 1 : -1));
      return;
    }
    if ((event.key === 'Enter' || event.key === 'F2') && this.selection.length === 1) { event.preventDefault(); this.startEditing(this.selection[0]); return; }
    if (event.key === 'Tab') {
      event.preventDefault();
      const list = this.slide.elements.filter((el) => !el.master);
      if (!list.length) return;
      const i = list.findIndex((el) => el.id === this.selection[0]);
      this.select(list[(i + (event.shiftKey ? -1 : 1) + list.length) % list.length].id);
      return;
    }
    if (mod && event.key.toLowerCase() === 'd') { event.preventDefault(); this.duplicateSelected(); return; }
    if (mod && event.key.toLowerCase() === 'g') { event.preventDefault(); if (event.shiftKey) this.ungroup(); else this.group(); return; }
    // Typing on a selected shape replaces its text (as in the common presentation programs).
    if (!mod && !event.altKey && event.key.length === 1 && this.selection.length === 1) {
      const el = this.find(this.selection[0]);
      if (el && ['text', 'shape'].includes(el.type) && !el.locked) {
        event.preventDefault();
        this.startEditing(el.id);
        const box = this.editing?.box;
        if (box) {
          const range = document.createRange(); range.selectNodeContents(box);
          const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
          document.execCommand('insertText', false, event.key);
        }
      }
    }
  }

  // ───────────────────────── zoom, find, files

  setZoom(zoom) { this.zoom = zoom; this.layout(); }
  zoomPercent() { return Math.round((this.px / this.pres.width) * (72 / 96) * 100); }
  focus() { if (this.editing) this.editing.box.focus(); else this.stage.focus({ preventScroll: true }); }

  /** Text matches in every slide: [{ slide, id, cell?, text }]. */
  findAll(query, { caseSensitive = false, wholeWord = false, regex = false } = {}) {
    if (!query) return [];
    let re;
    try { re = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi'); } catch { return []; }
    if (wholeWord) re = new RegExp(`\\b(?:${re.source})\\b`, re.flags);
    const found = [];
    this.pres.slides.forEach((slide, si) => {
      walk(slide.elements, (el) => {
        const textOf = el.text ? [plainText(el.text)] : [];
        if (el.table) el.table.rows.forEach((row) => row.forEach((cell) => textOf.push(plainText(cell.text))));
        for (const text of textOf) { re.lastIndex = 0; let m; while ((m = re.exec(text))) { found.push({ slide: si, id: el.id, text: text.slice(Math.max(0, m.index - 20), m.index + m[0].length + 30), at: m.index }); if (!m[0]) re.lastIndex += 1; } }
      });
      if (slide.notes) { re.lastIndex = 0; if (re.test(slide.notes)) found.push({ slide: si, id: null, text: slide.notes.slice(0, 60), notes: true }); }
    });
    return found;
  }

  replaceAll(query, replacement, opts = {}) {
    if (!query) return 0;
    let re;
    try { re = new RegExp(opts.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), opts.caseSensitive ? 'g' : 'gi'); } catch { return 0; }
    if (opts.wholeWord) re = new RegExp(`\\b(?:${re.source})\\b`, re.flags);
    let count = 0;
    const fix = (body) => { for (const p of body?.paragraphs ?? []) for (const r of p.runs ?? []) if (r.text) r.text = r.text.replace(re, () => { count += 1; return replacement; }); };
    this.change('replace', () => this.pres.slides.forEach((slide) => {
      walk(slide.elements, (el) => { fix(el.text); el.table?.rows.forEach((row) => row.forEach((cell) => fix(cell.text))); if (el.diagram) for (const n of el.diagram.nodes ?? []) n.text = n.text.replace(re, () => { count += 1; return replacement; }); });
      if (slide.notes) slide.notes = slide.notes.replace(re, () => { count += 1; return replacement; });
    }));
    this.ctx.refresh(this, 'slides');
    return count;
  }

  /** Writes a correction over a piece of text on the slide (a Range in one paragraph). */
  correct(range, text) {
    const para = range.startContainer.parentElement?.closest('.sp-para');
    if (!para) return;
    if (this.editing?.box.contains(para)) {
      range.deleteContents();
      range.insertNode(document.createTextNode(text));
      para.normalize();
      this.editing.box.dispatchEvent(new InputEvent('input', { bubbles: true }));
      return;
    }
    const before = document.createRange();
    before.setStart(para, 0);
    before.setEnd(range.startContainer, range.startOffset);
    const at = before.toString().length;
    const len = range.toString().length;
    const cell = para.closest('td[data-r]');
    const id = para.closest('.sp-el[data-id]')?.dataset.id;
    const index = [...para.parentElement.querySelectorAll(':scope > .sp-para')].indexOf(para);
    this.change('spelling', () => {
      const el = this.find(id);
      const body = cell ? el?.table?.rows[Number(cell.dataset.r)]?.[Number(cell.dataset.c)]?.text : el?.text;
      const runs = body?.paragraphs?.[index]?.runs;
      if (runs) editRuns(runs, { at, len, to: text });
    });
  }

  async bytes(format) {
    if (this.editing) this.finishEditing();
    return this.ctx.core('slide.export', { pres: this.pres, format });
  }

  /** Each slide as HTML of the given width (printing, PDF, thumbnails). */
  slidesHtml(width, { hidden = true } = {}) {
    return this.pres.slides.filter((s) => hidden || !s.hidden).map((slide, i) => slideHtml(this.pres, slide, width).replace(/<span class="sp-field" data-field="slidenum">#<\/span>/g, String(i + 1)));
  }

  outline() { return this.pres.slides.map((s, i) => ({ index: i, title: slideTitle(s), hidden: s.hidden })); }

  /** The slide index a link inside the presentation goes to ("#next", "#slide=ID", …), else null. */
  jumpTarget(href, from = this.index) {
    const n = this.pres.slides.length;
    if (href === '#next') return Math.min(n - 1, from + 1);
    if (href === '#prev') return Math.max(0, from - 1);
    if (href === '#first') return 0;
    if (href === '#last') return n - 1;
    const id = /^#slide=(.+)$/.exec(href ?? '')?.[1];
    if (id) { const i = this.pres.slides.findIndex((s) => s.id === id); return i >= 0 ? i : null; }
    return null;
  }

  destroy() {
    this.setInk(false);
    this.resizeObserver.disconnect();
    this.offShapes?.();
    document.removeEventListener('selectionchange', this.onSelectionChange);
    this.el.remove();
  }
}

// ───────────────────────── helpers

/** Where the handle of a connector's first bend is in its box. */
function bendStyle(el) {
  const a1 = (el.adj?.adj1 ?? 50000) / 1000;
  const y = el.shape.endsWith('3') ? 50 : (el.adj?.adj2 ?? 50000) / 2000;
  return `left:${el.flipH ? 100 - a1 : a1}%;top:${el.flipV ? 100 - y : y}%`;
}

/** Round marks on the sides lines can hold on to. */
const marksHtml = (marks, s) => (marks ?? []).map(([x, y]) => `<i class="sl-site" style="left:${x * s}px;top:${y * s}px"></i>`).join('');

/** The strokes of an ink element where they lie on the page. */
export function strokesOnPage(el) {
  const b = el.ink?.box;
  if (!b) return [];
  const kx = el.w / Math.max(0.01, b[2] - b[0]); const ky = el.h / Math.max(0.01, b[3] - b[1]);
  const a = rad(el.rot ?? 0); const cx = el.x + el.w / 2; const cy = el.y + el.h / 2;
  return (el.ink.strokes ?? []).map((s) => ({ ...s, width: s.width * Math.sqrt(kx * ky), points: s.points.map((p) => {
    let x = (p.x - b[0]) * kx - el.w / 2; let y = (p.y - b[1]) * ky - el.h / 2;
    if (el.flipH) x = -x; if (el.flipV) y = -y;
    return { ...p, x: cx + x * Math.cos(a) - y * Math.sin(a), y: cy + x * Math.sin(a) + y * Math.cos(a) };
  }) }));
}

function moveBy(el, dx, dy) {
  el.x += dx; el.y += dy;
  walk(el.children, (c) => { c.x += dx; c.y += dy; });
}

function moveTo(el, start, x, y) {
  el.x = x; el.y = y;
  if (el.children) el.children.forEach((c, i) => { const s = start.children[i]; moveTo(c, s, s.x + (x - start.x), s.y + (y - start.y)); });
}

function scaleChildren(group, start) {
  const kx = group.w / start.w; const ky = group.h / start.h;
  group.children.forEach((c, i) => {
    const s = start.children[i];
    c.x = group.x + (s.x - start.x) * kx; c.y = group.y + (s.y - start.y) * ky; c.w = s.w * kx; c.h = s.h * ky;
    if (c.children) scaleChildren(c, s);
  });
}

/** The two end points of a line element. */
export const linePoints = (el) => lineEnds(el);

export function lineFromPoints([[x1, y1], [x2, y2]]) {
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.max(0.01, Math.abs(x2 - x1)), h: Math.max(0.01, Math.abs(y2 - y1)), flipH: x2 < x1, flipV: y2 < y1 };
}

const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96];
export function stepSize(size, dir) {
  if (dir > 0) return SIZES.find((s) => s > size + 0.01) ?? Math.round(size * 1.1);
  return [...SIZES].reverse().find((s) => s < size - 0.01) ?? Math.max(1, Math.round(size * 0.9));
}

/** A paragraph one list level in (dir 1) or out (-1); a paragraph with its own left margin moves with it (36 pt a level). */
export function shiftLevel(p, dir) {
  const level = clamp((p.level ?? 0) + dir, 0, 8);
  if (level === (p.level ?? 0)) return;
  if (p.marginLeft !== undefined) p.marginLeft = Math.max(0, p.marginLeft + (level - (p.level ?? 0)) * 36);
  p.level = level;
}

function eachBody(el, fn) {
  if (el.text) fn(el.text);
  el.table?.rows.forEach((row) => row.forEach((cell) => { if (cell.text) fn(cell.text); }));
  el.children?.forEach((c) => eachBody(c, fn));
}

export function addTableRow(el, at) {
  const t = el.table;
  const cols = t.rows[0]?.length ?? 1;
  t.rows.splice(at, 0, Array.from({ length: cols }, () => ({ text: { paragraphs: [{ runs: [{ text: '', size: 14 }] }] } })));
  const h = t.rowHeights?.[Math.max(0, at - 1)] ?? 30;
  t.rowHeights = t.rowHeights ?? t.rows.map(() => h);
  t.rowHeights.splice(at, 0, h);
  el.h += h;
}

export function addTableCol(el, at) {
  const t = el.table;
  t.rows.forEach((row) => row.splice(at, 0, { text: { paragraphs: [{ runs: [{ text: '', size: 14 }] }] } }));
  const n = t.rows[0].length;
  t.colWidths = Array.from({ length: n }, () => el.w / n);
}

export function deleteTableRow(el, at) {
  const t = el.table;
  if (t.rows.length <= 1) return;
  const h = t.rowHeights?.[at] ?? el.h / t.rows.length;
  t.rows.splice(at, 1);
  t.rowHeights?.splice(at, 1);
  el.h = Math.max(10, el.h - h);
}

export function deleteTableCol(el, at) {
  const t = el.table;
  if (t.rows[0].length <= 1) return;
  t.rows.forEach((row) => row.splice(at, 1));
  const n = t.rows[0].length;
  t.colWidths = Array.from({ length: n }, () => el.w / n);
}

export function darker(hex, k = 0.75) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return '#2f528f';
  const n = parseInt(m[1], 16);
  const f = (v) => Math.round(v * k).toString(16).padStart(2, '0');
  return `#${f((n >> 16) & 255)}${f((n >> 8) & 255)}${f(n & 255)}`;
}

/** Reads the typed HTML back into a text body: paragraphs keep their bullet and level, runs their formatting. */
export function readBody(box, scale, original) {
  const base = original ?? { paragraphs: [] };
  const paragraphs = [];
  const paraNodes = [...box.children].filter((n) => !n.classList?.contains('sp-placeholder'));
  const blocks = paraNodes.length && paraNodes.every((n) => n.nodeType === 1 && /^(DIV|P)$/.test(n.tagName)) ? paraNodes : [box];
  for (const node of blocks) {
    const source = base.paragraphs[Number(node.dataset?.pi ?? paragraphs.length)] ?? base.paragraphs[base.paragraphs.length - 1] ?? {};
    const { runs: _runs, ...props } = clone(source);
    void _runs;
    const para = { ...props, runs: [] };
    if (node.dataset?.level !== undefined && node !== box) para.level = Number(node.dataset.level) || 0;
    const align = node.style?.textAlign;
    if (align && node !== box) para.align = align === 'start' ? 'left' : align === 'end' ? 'right' : align;
    const baseRun = clone(source.runs?.find((r) => r.text) ?? source.runs?.[0] ?? {});
    delete baseRun.text; delete baseRun.field;
    collectRuns(node, { ...baseRun }, para.runs, scale);
    // Merge runs with the same formatting.
    const merged = [];
    for (const r of para.runs) {
      const last = merged[merged.length - 1];
      const { text, ...fmt } = r;
      if (last && !last.field && !r.field && JSON.stringify((({ text: _t, ...f }) => f)(last)) === JSON.stringify(fmt)) last.text += text;
      else merged.push(r);
    }
    para.runs = merged.length ? merged : [{ ...baseRun, text: '' }];
    paragraphs.push(para);
  }
  return { ...clone(base), paragraphs: paragraphs.length ? paragraphs : [{ runs: [{ text: '' }] }] };
}

function collectRuns(node, fmt, out, scale) {
  for (const child of node.childNodes) {
    if (child.nodeType === 3) { if (child.textContent) out.push({ ...fmt, text: child.textContent.replace(/\u00a0/g, ' ') }); continue; }
    if (child.nodeType !== 1) continue;
    if (child.classList.contains('sp-placeholder')) continue;
    if (child.tagName === 'BR') { if (child.nextSibling || child.previousSibling) out.push({ ...fmt, text: '\n' }); continue; }
    if (child.classList.contains('sp-field')) { out.push({ ...fmt, field: child.dataset.field, text: '' }); continue; }
    if (/^(DIV|P)$/.test(child.tagName) && out.length) out.push({ ...fmt, text: '\n' });
    const f = { ...fmt };
    const st = child.style;
    const tag = child.tagName;
    if (tag === 'B' || tag === 'STRONG') f.bold = true;
    if (tag === 'I' || tag === 'EM') f.italic = true;
    if (tag === 'U') f.underline = true;
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') f.strike = true;
    if (tag === 'SUP') f.baseline = 30;
    if (tag === 'SUB') f.baseline = -25;
    if (tag === 'FONT') { if (child.getAttribute('color')) f.color = toHex(child.getAttribute('color')); if (child.getAttribute('face')) f.font = child.getAttribute('face').replace(/["']/g, ''); }
    if (tag === 'A') f.link = child.dataset.link ?? child.getAttribute('href');
    if (st) {
      if (st.fontWeight) f.bold = st.fontWeight === 'bold' || Number(st.fontWeight) >= 600;
      if (st.fontStyle) f.italic = st.fontStyle === 'italic';
      const deco = `${st.textDecoration} ${st.textDecorationLine}`;
      if (/underline/.test(deco)) f.underline = true;
      if (/line-through/.test(deco)) f.strike = true;
      if (st.textDecoration === 'none') { f.underline = false; f.strike = false; }
      if (st.color) f.color = toHex(st.color);
      if (st.backgroundColor) f.highlight = st.backgroundColor === 'transparent' ? undefined : toHex(st.backgroundColor);
      if (child.dataset.fx !== undefined) f.effect = child.dataset.fx || undefined;
      if (child.dataset.size) f.size = Number(child.dataset.size);
      else if (st.fontSize && /px$/.test(st.fontSize) && !st.verticalAlign) f.size = Math.round((parseFloat(st.fontSize) / scale) * 2) / 2;
      if (st.fontFamily) f.font = st.fontFamily.split(',')[0].replace(/["']/g, '').trim();
      if (st.verticalAlign === 'super') f.baseline = 30;
      if (st.verticalAlign === 'sub') f.baseline = -25;
      if (st.textTransform === 'uppercase') f.caps = true;
    }
    for (const key of Object.keys(f)) if (f[key] === undefined || f[key] === false) delete f[key];
    collectRuns(child, f, out, scale);
  }
}

function toHex(color) {
  if (!color) return undefined;
  if (color.startsWith('#')) return color.length === 4 ? `#${[...color.slice(1)].map((c) => c + c).join('')}` : color.toLowerCase();
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(color);
  if (!m) return color;
  if (m[4] !== undefined && Number(m[4]) === 0) return undefined;
  return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
}
