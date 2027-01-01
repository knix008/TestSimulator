// The presentation editor: one slide on a stage, elements that can be selected, moved, resized,
// rotated and typed into. The page owns the presentation JSON (`Pres`, see crates/slidecore/API.md)
// and its undo; the core only converts files and builds slides from layouts and templates.
import { uiZoom } from '../uizoom.js';
import { slideHtml, elementHtml, fitText, slideTitle, plainText, onShapesReady, effectCss, todayText } from './render.js';
import { lineEnds, isElbow, nearestSite, sitesOf, canHold, reroute, followShapes, releaseGone } from './connect.js';
import { levelStyle, masterTarget, restyleLevel } from './deck.js';
import { themeOf } from './look.js';
import { insertCol, insertRow, removeCol, removeRow } from './tablemodel.js';
import { NOTES_ID, movedSlides, notesElement, notesPageHtml, outlineKey, pickSlide, pickedSlides, rulerSvg, slidesFor, slidesIn, slidesOut, viewPrefs } from './viewparts.js';
import { editRuns } from '../ui/spell.js';
import { caretElement, markState, toggleMark } from '../editor/format.js';
import { oldPictures, zoomPictures } from './oldpictures.js';
import { fontsToKeep, showFonts } from './slidefonts.js';
import { paintLive, posterOf } from './model3d.js';
import { t } from '../i18n.js';
import { followParas } from './animparas.js';
import { eraseStrokes, inkBar, inkBox, inkData, inkState, inkSurface } from '../ui/ink.js';
import { readInk, textRoom } from '../ui/inktext.js';
import { inkHooks, replaySlideInk } from './inkdraw.js';
import { escapeHtml, pointerDrag, clamp } from '../ui/dom.js';
import { diagramIn } from '../diagram/picture.js';
import { htmlElements, itemsOut, tableElement, tabRows } from './htmlio.js';
import { slidePng } from './picture.js';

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

/** An element by its kind and place: the same decoration on another slide has the same one. */
const placeOf = (el) => [el.type, el.shape ?? '', ...[el.x, el.y, el.w, el.h].map((n) => Math.round(n ?? 0))].join();

export class SlideEditor {
  constructor(host, ctx, pres) {
    this.type = 'slide';
    this.ctx = ctx;
    this.pres = pres;
    // What the deck came with: only this can be a template's decoration, never what is drawn later.
    this.cameWith = new Set(pres.slides.flatMap((s) => s.elements.map(placeOf)));
    showFonts(pres);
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
    this.hideComments = false;
    this.showGrid = false;
    this.showGuides = false;
    this.picks = []; // slides picked together in a list (the one shown is among them)
    this.closedSections = new Set(); // sections folded in the lists (their names)
    this.diagramNode = -1; // the node of the selected diagram last clicked (-1: the last one)
    this.el = document.createElement('div');
    this.el.className = 'slide-editor office-editor';
    this.el.innerHTML = `<div class="slide-stage" tabindex="0"><div class="slide-frame"><div class="slide-canvas"></div><div class="slide-overlay"></div></div></div><div class="slide-view" tabindex="0" hidden></div><div class="slide-ruler h" hidden></div><div class="slide-ruler v" hidden></div>`;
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

  /** The master or layout being edited, as a slide (`masterAt`: which one). */
  masterSlide() { return masterTarget(this.pres, this.masterAt); }

  /** Master view on or off: edit the masters and layouts behind the slides. */
  setMasterMode(on) {
    if (Boolean(on) === this.masterMode) return;
    if (this.editing) this.finishEditing();
    this.masterMode = Boolean(on);
    if (this.masterMode && this.view !== 'normal') this.setView('normal');
    this.selection = [];
    this.cells = null;
    this.el.classList.toggle('master-mode', this.masterMode);
    if (this.masterMode) this.ctx.openMaster?.(this); else this.ctx.closeMaster?.(this);
    this.render();
    this.ctx.refresh(this, 'slides');
  }

  /** Normal, slide sorter or outline view. */
  setView(view) {
    if (this.editing) this.finishEditing();
    this.view = ['sorter', 'outline', 'notes'].includes(view) ? view : 'normal';
    this.selection = this.view === 'notes' ? [NOTES_ID] : [];
    if (this.view !== 'normal') this.masterMode = false;
    this.el.classList.toggle('master-mode', this.masterMode);
    this.stage.hidden = this.view !== 'normal';
    this.viewEl.hidden = this.view === 'normal';
    this.viewEl.className = `slide-view ${this.view}`;
    if (this.view === 'normal') this.layout(); else this.renderView();
    this.ctx.refresh(this, 'slides');
  }
  get theme() { return this.slide?.theme ?? (this.slide ? themeOf(this.pres, this.slide) : this.pres.theme); }
  get scale() { return this.view === 'notes' ? this.notesScale ?? 1 : this.px / this.pres.width; }
  get selected() { return this.selection.map((id) => this.find(id)).filter(Boolean); }

  find(id, list = this.slide?.elements ?? []) {
    if (id === NOTES_ID) return notesElement(this.pres.slides[this.index]);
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
    if (this.view !== 'normal') { this.renderView(); return; }
    const box = this.stage.getBoundingClientRect();
    if (!box.width) return;
    const fit = Math.max(120, Math.min(box.width - 64, (box.height - 64) * (this.pres.width / this.pres.height)));
    this.fitPx = fit;
    const was = this.px;
    this.px = this.zoom ? this.pres.width * this.zoom * (96 / 72) : fit;
    // The window or a panel changed the fitted size: the zoom shown on the tool bar and the status bar follows.
    if (was && was !== this.px) this.ctx.refresh(this, 'mode');
    if (this.editing && was === this.px) return; // (nothing to draw anew: the typing goes on)
    this.frame.style.width = `${this.px}px`;
    this.frame.style.height = `${(this.px * this.pres.height) / this.pres.width}px`;
    this.render();
  }

  render() {
    if (this.view !== 'normal') { this.renderView(); return; }
    if (!this.slide) { this.canvas.innerHTML = ''; this.overlay.innerHTML = ''; return; }
    if (this.editing) this.finishEditing();
    this.canvas.innerHTML = slideHtml(this.pres, this.slide, this.px, { editable: true, placeholders: true, lang: this.ctx.lang(), comments: !this.masterMode && !this.hideComments, master: this.masterMode });
    this.canvas.querySelectorAll('.sp-field[data-field="slidenum"]').forEach((el) => { el.textContent = String(this.index + 1); });
    fitText(this.canvas);
    this.frame.classList.toggle('hidden-slide', Boolean(this.slide.hidden));
    this.drawSelection();
  }

  /** The slide sorter (every slide as a picture, dragged to reorder) or the outline (titles and text, typed into). */
  renderView() {
    const v = this.viewEl;
    this.drawRuler();
    if (this.view === 'notes') { this.renderNotes(); return; }
    if (this.view === 'sorter') {
      const w = 220;
      const sections = this.pres.sections ?? [];
      const picks = new Set(pickedSlides(this));
      let closed = false;
      v.innerHTML = `<div class="sorter-grid">${this.pres.slides.map((s, i) => {
        const sec = sections.find((x) => x.start === i);
        if (sec) closed = this.closedSections.has(sec.name);
        const head = sec ? `<div class="sorter-section ${closed ? 'closed' : ''}" data-fold="${escapeHtml(sec.name)}">${escapeHtml(sec.name)}</div>` : '';
        if (closed) return head;
        return `${head}<div class="sorter-item ${i === this.index ? 'active' : ''} ${picks.has(i) ? 'picked' : ''} ${s.hidden ? 'hidden-slide' : ''}" data-sorter="${i}" draggable="true"><div class="sorter-box">${slideHtml(this.pres, s, w, { number: i + 1 })}</div><span class="sorter-num">${i + 1}</span>${s.transition && s.transition.type !== 'none' ? '<span class="sorter-tr"></span>' : ''}</div>`;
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

  /** The notes page: the slide's picture over its notes, which are typed and formatted like any text. */
  renderNotes() {
    if (this.editing) this.finishEditing();
    const v = this.viewEl;
    this.notesScale = Math.max(0.6, Math.min(1.5, (v.clientWidth - 60) / 560)) * (this.zoom || 1);
    v.innerHTML = notesPageHtml(this.pres, this.pres.slides[this.index], this.index + 1, this.notesScale, { date: todayText(), edit: true });
    v.querySelectorAll('.sp-slide').forEach((x) => fitText(x));
    const box = v.querySelector('[data-notes-text]');
    box.contentEditable = 'true';
    box.spellcheck = Boolean(this.ctx.systemSpelling?.());
    box.addEventListener('focus', () => {
      if (this.editing) return;
      box.querySelectorAll('.sp-para').forEach((p, i) => { p.dataset.pi = String(i); });
      this.editing = { id: NOTES_ID, cell: null, box, before: this.snapshot() };
      this.selection = [NOTES_ID];
      this.ctx.refresh(this, 'editing');
    });
  }

  /** The ruler along the top and the left of the stage. */
  drawRuler() {
    const on = this.isDeck && viewPrefs.ruler && this.view === 'normal';
    const [h, v] = this.el.querySelectorAll('.slide-ruler');
    if (!h) return;
    this.el.classList.toggle('ruled', on);
    h.hidden = v.hidden = !on;
    if (!on) return;
    const st = this.stage.getBoundingClientRect(); const fr = this.frame.getBoundingClientRect();
    const marks = (a, n) => this.selected.filter((el) => el.id !== NOTES_ID).map((el) => [el[a], el[a] + el[n]]);
    h.innerHTML = rulerSvg('h', st.width, fr.left - st.left, this.pres.width, this.scale, marks('x', 'w'));
    v.innerHTML = rulerSvg('v', st.height, fr.top - st.top, this.pres.height, this.scale, marks('y', 'h'));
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
    if (el.id === NOTES_ID) { if (!this.editing) this.renderNotes(); return; }
    const node = this.canvas.querySelector(`.sp-el[data-id="${CSS.escape(el.id)}"]`);
    if (!node) { this.render(); return; }
    const tmp = document.createElement('div');
    tmp.innerHTML = elementHtml(this.shown(el), this.scale, this.theme, { editable: true, placeholders: true, lang: this.ctx.lang() });
    node.replaceWith(tmp.firstElementChild);
    fitText(this.canvas);
  }

  drawSelection() {
    this.drawRuler();
    if (this.view === 'notes') return;
    const s = this.scale;
    const items = this.selected;
    let html = '';
    for (const el of items) {
      const transform = el.rot ? `transform:rotate(${el.rot}deg)` : '';
      const single = items.length === 1 && !el.locked;
      const line = el.type === 'line';
      html += `<div class="sl-sel ${this.editing?.id === el.id ? 'editing' : ''} ${el.locked ? 'locked' : ''}" data-sel="${escapeHtml(el.id)}" style="left:${el.x * s}px;top:${el.y * s}px;width:${Math.max(1, el.w * s)}px;height:${Math.max(1, el.h * s)}px;${transform}">${single && !line ? `${HANDLES.map(([h]) => `<span class="sl-handle h-${h}" data-handle="${h}"></span>`).join('')}<span class="sl-rotate" data-handle="rot"></span>${el.type === 'model3d' ? `<span class="sl-turn3d" data-handle="turn3d" title="${escapeHtml(t('slide.model3d.turnHint'))}"></span>` : ''}` : ''}${single && line ? `<span class="sl-handle h-p1" data-handle="p1" style="left:${el.flipH ? '100%' : '0'};top:${el.flipV ? '100%' : '0'}"></span><span class="sl-handle h-p2" data-handle="p2" style="left:${el.flipH ? '0' : '100%'};top:${el.flipV ? '0' : '100%'}"></span>${/Connector[345]$/.test(el.shape ?? '') ? `<span class="sl-handle h-bend" data-handle="bend" style="${bendStyle(el)}"></span>` : ''}` : ''}</div>`;
    }
    if (this.showGrid) html += `<div class="sl-grid" style="background-size:${viewPrefs.spacing * s}px ${viewPrefs.spacing * s}px"></div>`;
    if (this.showGuides) html += (this.pres.guides ?? []).map((g, i) => `<div class="sl-drawguide ${g.dir === 'h' ? 'h' : 'v'}" data-guide="${i}" style="${g.dir === 'h' ? `top:${g.pos * s}px` : `left:${g.pos * s}px`}" title="${Math.round((g.pos / 72) * 254) / 100} cm"></div>`).join('');
    if (this.guides?.length) html += this.guides.map((g) => (g.v !== undefined ? `<div class="sl-guide v" style="left:${g.v * s}px"></div>` : `<div class="sl-guide h" style="top:${g.h * s}px"></div>`)).join('');
    if (this.marquee) { const m = this.marquee; html += `<div class="sl-marquee" style="left:${m.x * s}px;top:${m.y * s}px;width:${m.w * s}px;height:${m.h * s}px"></div>`; }
    this.overlay.innerHTML = html + (this.ctx.overlay?.(this) ?? '') + marksHtml(this.siteMarks, s);
  }

  // ───────────────────────── history

  snapshot() { return JSON.stringify({ pres: this.pres, index: this.index }); }

  /** Changes the presentation: `mutate` edits it in place; the old state goes on the undo stack. */
  change(label, mutate, { render = true, merge = false } = {}) {
    const before = this.snapshot();
    const held = this.holders();
    const result = mutate();
    this.followHolders(held);
    if (this.masterMode) this.ctx.masterChanged?.(this, before);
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

  /** After a change made while dragging: `before` goes on the undo stack. */
  pushed(label, before) {
    if (this.masterMode) this.ctx.masterChanged?.(this, before);
    this.undoStack.push({ label, state: before, time: Date.now() });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.dirty = true;
    this.ctx.changed(this);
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
    showFonts(pres);
    this.index = clamp(index, 0, pres.slides.length - 1);
    this.selection = [];
    this.cells = null;
    if (this.masterMode && !this.pres.layouts?.length) this.ctx.openMaster?.(this);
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
    this.picks = [next]; this.pickFrom = next;
    if (next === this.index && this.canvas.childElementCount) return;
    this.index = next;
    this.selection = this.view === 'notes' ? [NOTES_ID] : [];
    this.render();
    this.ctx.refresh(this, 'slide');
  }

  async addSlide(layout = null, at = this.index + 1) {
    const chosen = layout ?? (this.slide?.layout === 'title' ? 'titleContent' : this.slide?.layout ?? 'titleContent');
    const pres = await this.ctx.core('slide.addSlide', { pres: this.pres, at, layout: chosen, lang: this.ctx.lang() });
    // Layouts of the presentation's own carry the look themselves.
    const slide = this.pres.layouts?.length ? pres.slides[at] : this.styleLikeDeck(pres.slides[at], at);
    this.change('addSlide', () => { this.pres.slides.splice(at, 0, slide); this.shiftSections(at, 1); this.index = at; }, { render: false });
    this.selection = [];
    this.render();
    this.ctx.refresh(this, 'slides');
  }

  /**
   * A new slide made from a layout takes the look of the deck's slides of that layout (a template's): the
   * placeholders' places and text formatting, the slide's own background and its decoration (shapes and lines
   * without text, such as an accent bar; not what the user drew). With no slide of that layout, a slide whose title sits in the same place lends them.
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
    const plain = (el) => ['shape', 'line'].includes(el.type) && this.cameWith.has(placeOf(el)) && !el.placeholder && !plainText(el.text) && !el.link && !el.anim?.length;
    const decoration = model.elements.filter(plain).map((el) => { const c = clone(el); c.id = newId(); walk(c.children, (k) => { k.id = newId(); }); return c; });
    out.elements = [...out.elements, ...decoration];
    if (model.background) out.background = clone(model.background);
    return out;
  }

  /** A click on a slide in a list (Ctrl: in or out of the picked ones, Shift: all between). */
  pickSlide(i, opts = {}) {
    const { list, at } = pickSlide(this, i, opts);
    if (at !== this.index) this.go(at);
    this.picks = list;
    if (this.view === 'sorter') this.renderView();
    this.ctx.refresh(this, 'slides');
  }

  duplicateSlide(list = pickedSlides(this)) {
    const at = Math.max(...list) + 1;
    this.change('duplicateSlide', () => {
      const copies = list.map((i) => { const copy = clone(this.pres.slides[i]); copy.id = newId('s'); copy.elements = freshCopies(copy.elements); return copy; });
      this.pres.slides.splice(at, 0, ...copies);
      this.shiftSections(at, copies.length);
      this.index = at;
      this.picks = copies.map((_, k) => at + k);
    });
    this.ctx.refresh(this, 'slides');
  }

  deleteSlides(indexes = pickedSlides(this)) {
    if (this.pres.slides.length <= indexes.length) return false;
    this.change('deleteSlide', () => {
      for (const i of [...indexes].sort((a, b) => b - a)) { this.pres.slides.splice(i, 1); this.shiftSections(i, -1); }
      this.index = clamp(Math.min(...indexes), 0, this.pres.slides.length - 1);
      this.picks = [this.index];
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

  /** Moves the picked slides before position `to`. */
  movePicked(to) {
    const list = pickedSlides(this);
    const { slides, at } = movedSlides(this.pres.slides, list, to);
    if (slides.every((s, i) => s === this.pres.slides[i])) return;
    const shown = list.indexOf(this.index);
    this.change('moveSlide', () => { this.pres.slides = slides; this.index = at + Math.max(0, shown); this.picks = list.map((_, k) => at + k); });
    this.ctx.refresh(this, 'slides');
  }

  /** Slides on the clipboard; pasted after the slide shown. */
  copySlides(cut = false) {
    const list = pickedSlides(this);
    this.clipboard = null;
    const titles = list.map((i) => slideTitle(this.pres.slides[i]) || ' ').join('\n');
    this.writeOut(titles, slidesOut(this, list), async () => {
      // For the other editors: a picture of each slide.
      let html = '';
      for (const i of list.slice(0, 40)) html += `<p><img src="${await slidePng(this.pres, this.pres.slides[i], i + 1, 1280)}" width="600" height="${Math.round((600 * this.pres.height) / this.pres.width)}" alt="${escapeHtml(slideTitle(this.pres.slides[i]))}"></p>`;
      return { html, text: titles, img: null };
    });
    if (cut) return this.deleteSlides(list);
    return true;
  }
  /** Writes what was copied: our own data at once, then what the other editors and programs read beside it. */
  writeOut(text, mark, make) {
    if (!this.ctx.writeItems) { this.ctx.writeText?.(text || ' ', mark); return; }
    const turn = this.outTurn = (this.outTurn ?? 0) + 1;
    this.written = make().then((out) => (turn === this.outTurn ? this.ctx.writeItems({ text: out.text || text || ' ', html: mark + out.html, img: out.img }) : null))
      .catch(() => this.ctx.writeText?.(text || ' ', mark));
  }

  pasteSlides(data, keepLook = true) {
    this.deckId ??= Math.random().toString(36).slice(2);
    const copies = slidesFor(this, data, keepLook, { fresh: freshCopies, id: newId });
    const at = this.index + 1;
    this.change('pasteSlides', () => { this.pres.slides.splice(at, 0, ...copies); this.shiftSections(at, copies.length); this.index = at; this.picks = copies.map((_, k) => at + k); });
    this.ctx.refresh(this, 'slides');
  }

  setSlide(label, patch, all = false) {
    const list = this.masterMode ? [this.slide] : all ? this.pres.slides : pickedSlides(this).map((i) => this.pres.slides[i]);
    this.change(label, () => { for (const s of list) Object.assign(s, clone(patch)); });
    this.ctx.refresh(this, 'slides');
  }

  // ───────────────────────── elements

  select(ids, { add = false } = {}) {
    if (this.editing) this.finishEditing();
    const list = Array.isArray(ids) ? ids : [ids];
    if (!add || list.length) this.cells = null;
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
    const items = this.selected.filter((el) => el.id !== NOTES_ID);
    if (!items.length) { if (this.isDeck && !this.masterMode) this.copySlides(cut); return; }
    const cells = this.ctx.cellsText?.(this);
    if (cells !== null && cells !== undefined) { this.clipboard = null; this.ctx.writeText?.(cells, ''); if (cut) this.ctx.cellKey?.(this, { key: 'Delete' }); return; }
    this.clipboard = clone(items);
    const text = items.map((el) => plainText(el.text)).filter(Boolean).join('\n');
    const mark = `<!--myomnidocs-slide:${encodeURIComponent(JSON.stringify(items))}-->`;
    const pres = this.pres;
    this.writeOut(text, mark, () => itemsOut(pres, clone(items)));
    if (cut) this.deleteSelected();
  }

  /** Pastes shapes copied in this app, a picture, or text as a new text box. */
  async paste(data = {}) {
    if (this.editing) return false;
    if (data.text && this.ctx.pasteCells?.(this, data.text)) return true;
    const whole = slidesIn(data.html);
    if (whole?.items?.length && this.isDeck && !this.masterMode) { this.pasteSlides(whole); return true; }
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
    // A diagram (it stays one: a double click edits it), tables, cells, pictures and formatted text of any editor.
    const diagram = diagramIn(data.html);
    if (diagram && !/<(p|h[1-6]|li|td)\b[^>]*>\s*[^<\s]/i.test(data.html)) { await this.insertDiagram(diagram); return true; }
    const onlyLinks = /<img\b/i.test(data.html ?? '') && !/<img\b[^>]*\bsrc=["']?data:/i.test(data.html);
    if (data.html && !(onlyLinks && data.image)) {
      const made = await htmlElements(data.html, this.pres);
      if (made.length) { this.insertAll(made); return true; }
    }
    if (data.image) { await this.insertImage(data.image); return true; }
    const cells = tabRows(data.text);
    if (cells) { this.insertAll([tableElement(cells, this.pres.width * 0.8)]); return true; }
    if (data.text) {
      const lines = data.text.replace(/\r/g, '').split('\n');
      this.insert({ type: 'text', w: Math.min(this.pres.width * 0.7, 40 + Math.max(...lines.map((l) => l.length)) * 9), h: Math.min(this.pres.height * 0.8, 20 + lines.length * 24), text: { paragraphs: lines.map((line) => ({ runs: [{ text: line, size: 18 }] })), vAlign: 'top', wrap: true, autofit: 'resize' } }, { label: 'paste' });
      return true;
    }
    return false;
  }

  /** Elements put in together (those without a place in the middle) and picked. */
  insertAll(list, label = 'paste') {
    const made = list.map((el) => ({ rot: 0, ...el, id: newId() }));
    for (const el of made) if (el.x === undefined) { el.x = (this.pres.width - el.w) / 2; el.y = (this.pres.height - el.h) / 2; }
    this.change(label, () => { this.slide.elements.push(...made); });
    this.select(made.map((el) => el.id));
    return made;
  }

  /** A diagram as a picture that opens again: as large as it was drawn (pictures of diagrams are three times as fine). */
  async insertDiagram(src, { width = 0, height = 0 } = {}) {
    const img = await new Promise((resolve) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => resolve(null); i.src = src; });
    const w = (width || (img?.naturalWidth ?? 900) / 3) * 0.75; const h = (height || (img?.naturalHeight ?? 600) / 3) * 0.75;
    const k = Math.min(1, (this.pres.width * 0.85) / w, (this.pres.height * 0.8) / h);
    return this.insert({ type: 'image', w: Math.round(w * k), h: Math.round(h * k), src }, { label: 'picture' });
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
    // A diagram comes apart into its shapes as well (they are no longer laid out again).
    const groups = this.selected.filter((el) => el.type === 'group' || (el.type === 'diagram' && el.children?.length));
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
      if (editing.cell) el.table.rows[editing.cell[0]][editing.cell[1]].text = body;
      else { followParas(el, el.text, body); el.text = body; }
      this.pushed('typing', editing.before);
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
      if (exec) { toggleMark(exec, { css: true }); this.ctx.refresh(this, 'caret'); return; }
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

  /** Where the selection is in the text being typed: { from: [paragraph, letter], to } (letters as the model counts them). */
  textSpan() {
    const box = this.editing?.box; const sel = getSelection();
    if (!box || !sel.rangeCount || !box.contains(sel.anchorNode)) return null;
    const range = sel.getRangeAt(0);
    const paras = [...box.querySelectorAll('.sp-para')];
    const list = paras.length ? paras : [box];
    const place = (node, offset) => {
      let i = list.findIndex((p) => p === node || p.contains(node));
      if (i < 0) { const before = document.createRange(); before.setStart(box, 0); before.setEnd(node, offset); i = Math.max(0, list.filter((p) => before.intersectsNode(p)).length - 1); return [i, lettersIn(list[i])]; }
      const r = document.createRange(); r.setStart(list[i], 0); r.setEnd(node, offset);
      return [i, lettersIn(r.cloneContents())];
    };
    return { from: place(range.startContainer, range.startOffset), to: place(range.endContainer, range.endOffset) };
  }
  /** Selects letters of the text being typed again (after it was drawn anew). */
  selectSpan(span) {
    const box = this.editing?.box;
    if (!box || !span) return;
    const paras = [...box.querySelectorAll('.sp-para')];
    const find = ([i, n]) => {
      const p = paras[Math.min(i, paras.length - 1)] ?? box; let left = n;
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      let node; let last = null;
      while ((node = walker.nextNode())) { if (node.parentElement.closest('.sp-field, .sp-placeholder')) continue; last = node; if (left <= node.length) return [node, left]; left -= node.length; }
      return last ? [last, last.length] : [p, 0];
    };
    const range = document.createRange(); range.setStart(...find(span.from)); range.setEnd(...find(span.to));
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
  }
  /**
   * Changes the format (or letters) of runs: those selected while typing (the word at the caret when nothing
   * is), else every run of the selected elements. `fn(run, text)`; `whole`: the runs of a paragraph come as one text.
   */
  formatRuns(label, fn, { whole = false } = {}) {
    const all = (body) => { for (const p of body.paragraphs ?? []) eachRun(p, 0, Infinity, fn, whole); };
    if (this.editing) {
      const span = this.textSpan(); const { id, cell } = this.editing;
      this.finishEditing();
      const el = this.find(id); const body = cell ? el.table.rows[cell[0]][cell[1]].text : el.text;
      if (span && span.from[0] === span.to[0] && span.from[1] === span.to[1]) {
        const text = (body.paragraphs[span.from[0]]?.runs ?? []).map((r) => r.text ?? '').join('');
        while (span.from[1] > 0 && /[\p{L}\p{N}_]/u.test(text[span.from[1] - 1])) span.from[1] -= 1;
        while (span.to[1] < text.length && /[\p{L}\p{N}_]/u.test(text[span.to[1]])) span.to[1] += 1;
      }
      this.change(label, () => {
        if (!span) { all(body); return; }
        for (let i = span.from[0]; i <= span.to[0]; i += 1) if (body.paragraphs[i]) eachRun(body.paragraphs[i], i === span.from[0] ? span.from[1] : 0, i === span.to[0] ? span.to[1] : Infinity, fn, whole);
      });
      this.startEditing(id, cell);
      this.selectSpan(span);
      return;
    }
    const items = this.selected.filter((el) => el.text || el.type === 'table' || el.children);
    if (!items.length) return;
    this.change(label, () => items.forEach((el) => eachBody(el, all)));
    this.ctx.refresh(this, 'selection');
  }
  /** A paragraph takes its layout's style of level `p.level` (text cleared of its own format). */
  restyle(el, p) { const s = this.levelStyle?.(el, p.level ?? 0); if (!s) return; for (const r of p.runs ?? []) for (const k of ['size', 'color', 'colorScheme', 'font', 'bold', 'italic']) if (s.r[k] !== undefined) r[k] = clone(s.r[k]); }
  levelStyle(el, level) { return levelStyle(this.pres, this.slide, el, level); }
  /** The format painter: what is clicked (or selected in a text) next gets the format held. */
  setPainter(painter) {
    this.painter = painter;
    this.stage.classList.toggle('painting', Boolean(painter || this.animPainter));
    this.ctx.refresh(this, 'mode');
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
      const inside = sel.rangeCount && this.editing.box.contains(sel.anchorNode);
      const node = inside && caretElement();
      if (node && this.editing.box.contains(node)) {
        const cs = getComputedStyle(node);
        const para = node.closest('.sp-para');
        return {
          font: (node.closest('[data-font]')?.dataset.font) ?? cs.fontFamily.split(',')[0].replace(/["']/g, ''),
          size: Math.round((parseFloat(cs.fontSize) / this.scale) * 2) / 2,
          bold: markState('bold'), italic: markState('italic'), underline: markState('underline'), strike: markState('strikeThrough'),
          baseline: markState('superscript') ? 30 : markState('subscript') ? -25 : 0,
          align: para?.style.textAlign || para?.dataset.align || 'left',
          bullet: para?.dataset.btype ?? 'none',
        };
      }
    }
    const el = this.selected.find((e) => e.text) ?? this.selected[0];
    // (Of a table or a group: the first text in it.)
    const bodies = [];
    this.selected.forEach((e) => eachBody(e, (body) => bodies.push(body)));
    const all = bodies.flatMap((body) => body.paragraphs ?? []);
    const p = all.find((x) => x.runs?.some((run) => run.text)) ?? all[0];
    const r = p?.runs?.find((x) => x.text) ?? p?.runs?.[0] ?? {};
    // A mark is on when all the letters of what is selected have it.
    const runs = all.flatMap((x) => (x.runs ?? []).filter((run) => run.text?.trim()));
    const has = (key) => (runs.length ? runs.every((run) => run[key]) : Boolean(r[key]));
    return { font: r.font ?? (el?.placeholder === 'title' ? this.theme?.fonts?.major : this.theme?.fonts?.minor) ?? '', size: r.size ?? 18, bold: has('bold'), italic: has('italic'), underline: has('underline'), strike: has('strike'), baseline: r.baseline ?? 0, align: p?.align ?? 'left', bullet: p?.bullet?.type ?? 'none', color: r.color, effect: r.effect };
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
      this.pickSlide(Number(item.dataset.sorter), { add: event.ctrlKey || event.metaKey, range: event.shiftKey });
      v.focus({ preventScroll: true });
    });
    v.addEventListener('click', (event) => { const name = event.target.closest('[data-fold]')?.dataset.fold; if (name !== undefined) this.foldSection(name); });
    v.addEventListener('contextmenu', (event) => {
      if (this.editing?.box.contains(event.target)) { this.ctx.editingMenu?.(this, event); return; }
      const item = event.target.closest('[data-sorter]');
      if (!item) return;
      event.preventDefault();
      if (!pickedSlides(this).includes(Number(item.dataset.sorter))) this.pickSlide(Number(item.dataset.sorter));
      this.ctx.slideMenu?.(this, event);
    });
    for (const kind of ['copy', 'cut']) v.addEventListener(kind, (event) => { if (this.view !== 'sorter') return; event.preventDefault(); this.copySlides(kind === 'cut'); });
    v.addEventListener('paste', (event) => { if (this.view === 'sorter' || this.editing) this.onPaste(event); });
    this.stage.addEventListener('scroll', () => this.drawRuler());
    v.addEventListener('dblclick', (event) => { const item = event.target.closest('[data-sorter]'); if (item) { this.index = Number(item.dataset.sorter); this.setView('normal'); } });
    v.addEventListener('dragstart', (event) => { from = Number(event.target.closest('[data-sorter]')?.dataset.sorter ?? -1); if (from >= 0 && !pickedSlides(this).includes(from)) { this.index = from; this.picks = [from]; } if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; });
    v.addEventListener('dragover', (event) => { if (from >= 0) event.preventDefault(); });
    v.addEventListener('drop', (event) => { event.preventDefault(); const over = event.target.closest('[data-sorter]'); if (from >= 0 && over) { const to = Number(over.dataset.sorter); this.movePicked(to > from ? to + 1 : to); } from = -1; });
    v.addEventListener('keydown', (event) => {
      if (this.view !== 'sorter') return;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); this.deleteSlides(); }
      else if (event.key === 'Enter') { event.preventDefault(); this.setView('normal'); }
      else if (step) { event.preventDefault(); this.pickSlide(clamp(this.index + step, 0, this.pres.slides.length - 1), { range: event.shiftKey }); }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); this.picks = this.pres.slides.map((_, i) => i); this.renderView(); }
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
      if (this.outlineKey(event)) return;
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

  foldSection(name, closed = !this.closedSections.has(name)) {
    if (closed) this.closedSections.add(name); else this.closedSections.delete(name);
    if (this.view === 'sorter') this.renderView();
    this.ctx.refresh(this, 'slides');
  }

  /** Enter in a title starts a slide, Shift+Tab makes a first-level line a slide, Tab puts a title in the slide before. */
  outlineKey(event) {
    const el = event.target;
    const title = el.dataset.ot !== undefined;
    if (!['Enter', 'Tab'].includes(event.key) || (!title && el.dataset.ob === undefined) || event.ctrlKey) return false;
    const i = Number(el.dataset.ot ?? el.dataset.ob);
    const item = (n) => this.viewEl.querySelector(`[data-outline="${n}"]`);
    const read = (n) => ({ title: item(n).querySelector('[data-ot]')?.value ?? '', lines: (item(n).querySelector('[data-ob]')?.value ?? '').split('\n').filter((l, k, all) => l || all.length > 1) });
    const at = title ? -1 : el.value.slice(0, el.selectionStart).split('\n').length - 1;
    const step = outlineKey(this.pres.slides.map((_, n) => read(n)), i, at, el.selectionStart, event.key, event.shiftKey);
    if (!step) return false;
    event.preventDefault();
    this.outlineStep(i, step);
    return true;
  }
  async outlineStep(i, step) {
    const write = (n, d) => { this.setOutlineText(n, 'title', d.title); this.setOutlineText(n, 'body', d.lines.join('\n')); };
    let focus = i;
    if (step.change === 'add') { await this.addSlide('titleContent', i + 1); write(i, step.here); write(i + 1, step.after); focus = i + 1; } else {
      write(i - 1, step.here);
      this.change('outline', () => { this.pres.slides.splice(i, 1); this.shiftSections(i, -1); });
      focus = i - 1;
    }
    this.index = focus; this.picks = [focus];
    this.renderView();
    const box = this.viewEl.querySelector(step.change === 'add' ? `[data-ot="${focus}"]` : `[data-ob="${focus}"]`);
    box?.focus(); box?.setSelectionRange?.(step.change === 'add' ? 0 : box.value.length, step.change === 'add' ? 0 : box.value.length);
    this.ctx.refresh(this, 'slides');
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
    if (this.painter && !this.editing) {
      event.preventDefault();
      const to = this.hitElement(event);
      if (to) { this.select(to.id); this.ctx.paintFormat?.(this, to); } else this.setPainter(null);
      return;
    }
    if (this.editing && this.editing.box.contains(event.target)) {
      // The format painter on text: it goes on what is selected.
      if (this.painter) window.addEventListener('pointerup', () => setTimeout(() => { if (this.painter && this.editing) this.ctx.paintFormat?.(this, null); }, 0), { once: true });
      return;
    }
    this.stage.focus({ preventScroll: true });
    const p = this.point(event);
    if (this.tool) { this.drawTool(event, p); return; }
    if (this.ctx.overlayDown?.(this, event)) { event.preventDefault(); return; }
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
    if (hit.type === 'object') { this.ctx.openObject?.(this, hit); return; }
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
    // A picture of a picture diagram says which item it shows.
    const own = /^node:(\d+)$/.exec(shape?.name ?? '');
    if (own) return Number(own[1]);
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
    const g = viewPrefs.spacing;
    if (this.showGrid && viewPrefs.snapGrid) {
      for (let x = g; x < this.pres.width; x += g) xs.push(x);
      for (let y = g; y < this.pres.height; y += g) ys.push(y);
    }
    if (viewPrefs.snapObjects) for (const el of this.slide.elements) {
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
            if (best && viewPrefs.smart) this.guides.push(axis === 'x' ? { v: best.t } : { h: best.t });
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
        this.pushed(duplicated ? 'duplicate' : 'move', before);
        this.render();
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
        if (handle === 'turn3d') {
          // A 3D model turned by dragging: across turns it, up and down tilts it.
          const m = start.model3d ?? {};
          let ry = (m.ry ?? 0) + dx * 0.6; let rx = clamp((m.rx ?? 0) + dy * 0.6, -90, 90);
          if (e.shiftKey) { ry = Math.round(ry / 15) * 15; rx = Math.round(rx / 15) * 15; }
          el.model3d = { ...m, rx: Math.round(rx * 10) / 10, ry: Math.round(ry * 10) / 10, view: '' };
          paintLive(node(), el);
          return;
        }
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
        if (handle === 'turn3d') el.model3d = { ...el.model3d, poster: posterOf(el) ?? el.model3d?.poster };
        if (handle === 'turn3d') { this.pushed('turn3d', before); this.render(); this.ctx.refresh(this, 'selection'); return; }
        this.pushed(handle === 'rot' ? 'rotate' : 'resize', before);
        this.render();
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
      const el = { id: 'ghost', type: 'line', ...(tool.shape ? { shape: tool.shape } : {}), ...lineFromPoints([from?.at ?? [start.x, start.y], to?.at ?? p]), line: { color: theme.accent1 ?? '#4472c4', width: 2 }, arrow: tool.arrow ? { head: tool.arrow === 'start' ? 'none' : 'triangle', tail: ['both', 'double', 'start'].includes(tool.arrow) ? 'triangle' : 'none' } : undefined };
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
        document.dispatchEvent(new CustomEvent('slide-tool-change'));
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
    document.dispatchEvent(new CustomEvent('slide-tool-change'));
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
      // The lasso, the action pen and Ink to shape (inkdraw.js).
      ...inkHooks(this),
    });
    const bar = inkBar(this.inkBarHost(), { state: this.inkState, onChange: () => surface.refresh(), onDone: () => this.setInk(false), onText: () => this.ctx.inkToText?.(this), onReplay: () => replaySlideInk(this), onMath: () => this.ctx.inkToMath?.(this) });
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
        this.setStrokes(this.find(el.id), rest);
      }, { merge: true });
      if (this.ink) this.ink.time = 0;
    }
  }

  /** Handwriting to text: the chosen handwriting, or all on the page, becomes text boxes in its place. → lines read. */
  async inkToText() {
    const slide = this.slide;
    const inks = (list) => list.filter((el) => el.type === 'ink' && !el.locked);
    const chosen = inks(this.selected);
    const from = (chosen.length ? chosen : inks(slide?.elements ?? [])).flatMap((el) => strokesOnPage(el).map((s) => ({ id: el.id, s })));
    const groups = await readInk(from.map((f) => f.s));
    if (!groups.length || this.slide !== slide) return 0;
    const taken = new Set(groups.flatMap((g) => g.strokes));
    const made = groups.map((g) => {
      const [w, h] = textRoom(g);
      return { id: newId(), type: 'text', rot: 0, x: Math.max(0, g.box[0] - 7.2), y: Math.max(0, g.box[1] - 3.6), w: Math.ceil(Math.max(w * 1.08, g.box[2] - g.box[0])) + 14.4, h: Math.ceil(h) + 7.2, shape: 'rect', text: { paragraphs: g.lines.map((text) => ({ runs: [{ text, size: g.size, color: g.color }] })), vAlign: 'top', wrap: true, autofit: 'resize' } };
    });
    this.change('inkText', () => {
      for (const id of new Set(from.map((f) => f.id))) {
        const rest = from.filter((f) => f.id === id && !taken.has(f.s)).map((f) => f.s);
        if (!rest.length) { slide.elements = slide.elements.filter((x) => x.id !== id); continue; }
        if (rest.length < from.filter((f) => f.id === id).length) this.setStrokes(this.find(id), rest);
      }
      slide.elements.push(...made);
    });
    if (this.ink) this.ink.id = null;
    else this.select(made.map((el) => el.id));
    return groups.reduce((n, g) => n + g.lines.length, 0);
  }
  /** Gives a handwriting element other strokes (on the page). */
  setStrokes(el, strokes) {
    const data = inkData(strokes);
    const [x, y, x1, y1] = data.box;
    Object.assign(el, { x, y, w: x1 - x, h: y1 - y, rot: 0, flipH: false, flipV: false, ink: { box: data.box, strokes: data.strokes } });
  }

  setTool(tool) {
    if (this.ink) this.setInk(false);
    if (this.editing) this.finishEditing();
    this.tool = tool;
    this.stage.classList.toggle('drawing', Boolean(tool));
    document.dispatchEvent(new CustomEvent('slide-tool-change'));
    this.stage.focus({ preventScroll: true });
  }

  onKey(event) {
    if (this.editing) {
      if (event.key === 'Escape') { event.preventDefault(); this.finishEditing(); this.stage.focus(); return; }
      if (event.key === 'Tab' && !this.editing.cell) {
        event.preventDefault();
        const dir = event.shiftKey ? -1 : 1;
        const el = this.find(this.editing.id); const slide = this.slide;
        this.formatParagraph((p) => { const from = p.level ?? 0; shiftLevel(p, dir); restyleLevel(this.pres, slide, el, p, from); });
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
    if (this.cells && !mod && this.ctx.cellKey?.(this, event)) { event.preventDefault(); return; }
    if (event.key === 'Escape') { if (this.painter) this.setPainter(null); else if (this.animPainter) this.setAnimPainter(null); else if (this.tool) this.setTool(null); else this.select([]); event.preventDefault(); return; }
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
  zoomPercent() { return Math.round((this.px / this.pres.width) * (72 / 96) * uiZoom() * 100); }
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

  /** The deck with the text being typed in it, as a copy: the typing goes on. */
  withTyping() {
    const { id, cell, box } = this.editing; const el = this.find(id);
    if (!el) return structuredClone(this.pres);
    const holder = cell ? el.table.rows[cell[0]][cell[1]] : el;
    const was = holder.text;
    holder.text = readBody(box, this.scale, was ?? { paragraphs: [] });
    try { return structuredClone(this.pres); } finally { holder.text = was; }
  }

  /** The file. `quiet` (saving by itself, src/suite/session.js): what is being typed is in it, and the typing goes on. */
  async bytes(format) {
    const typed = this.quiet && this.editing ? this.withTyping() : null;
    if (this.editing && !typed) this.finishEditing();
    const deck = typed ?? this.pres;
    const old = ['ppt', 'pps', 'pot'].includes(format) ? { pictures: await oldPictures(deck) } : /^(pptx|pptm|potx|potm|ppsx|ppsm)$/.test(format) ? { pictures: await zoomPictures(deck) } : {};
    // The fonts to keep in the file: read from the computer when saving.
    const pres = deck.embedFonts ? { ...deck, fonts: await fontsToKeep(deck) } : deck;
    return this.ctx.core('slide.export', { pres, format, ...old });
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

/** Letters of a piece of drawn text as the model counts them (a field none, a line break one). */
function lettersIn(root) {
  let n = 0;
  const visit = (node) => { if (node.nodeType === 3) { n += node.length; return; } if (node.classList?.contains('sp-field') || node.classList?.contains('sp-placeholder')) return; if (node.tagName === 'BR') { if (node.nextSibling || node.previousSibling) n += 1; return; } node.childNodes.forEach(visit); };
  visit(root);
  return n;
}
/** Runs of a paragraph from letter `a` to `b`, cut where needed, through `fn(run, text)`. */
function eachRun(p, a, b, fn, whole) {
  const out = []; const inside = []; let n = 0;
  for (const r of p.runs ?? []) {
    const text = r.text ?? ''; const [s, e] = [n, n + text.length]; n = e;
    if (!text) { out.push(r); if (a <= s && s <= b && (r.field || (p.runs.length === 1))) inside.push(r); continue; }
    const [x, y] = [Math.max(a, s), Math.min(b, e)];
    if (x >= y) { out.push(r); continue; }
    const cut = (from, to) => ({ ...clone(r), text: text.slice(from - s, to - s) });
    if (x > s) out.push(cut(s, x));
    const mid = x === s && y === e ? r : cut(x, y);
    out.push(mid); inside.push(mid);
    if (y < e) out.push(cut(y, e));
  }
  p.runs = out;
  if (!whole) { for (const r of inside) fn(r, r.text ?? ''); return; }
  // One text for all of them (a word may go over several runs), dealt out again.
  const all = { text: '' }; fn(all, inside.map((r) => r.text ?? '').join(''));
  let at = 0;
  for (const r of inside) { const len = (r.text ?? '').length; r.text = all.text.slice(at, at + len); at += len; }
}

function eachBody(el, fn) {
  if (el.text) fn(el.text);
  el.table?.rows.forEach((row) => row.forEach((cell) => { if (cell.text) fn(cell.text); }));
  el.children?.forEach((c) => eachBody(c, fn));
}

export const addTableRow = insertRow;
export const addTableCol = insertCol;
export const deleteTableRow = removeRow;
export const deleteTableCol = removeCol;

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
    collectRuns(node, null, para.runs, scale, baseRun, {});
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

/** What a run's own style says again: it is read from the style, so a format taken off while typing is gone. */
const STYLED = ['bold', 'italic', 'underline', 'strike', 'highlight', 'baseline', 'color', 'size', 'font', 'effect', 'caps'];

/** `fmt`: the format so far (null: typed outside every run, then `base` holds), `over`: what wrappers put on by typing commands say. */
function collectRuns(node, fmt0, out, scale, base, over) {
  const fmt = fmt0 ?? base;
  for (const child of node.childNodes) {
    if (child.nodeType === 3) { if (child.textContent) out.push({ ...fmt, text: child.textContent.replace(/\u00a0/g, ' ') }); continue; }
    if (child.nodeType !== 1) continue;
    if (child.classList.contains('sp-placeholder')) continue;
    if (child.tagName === 'BR') { if (child.nextSibling || child.previousSibling) out.push({ ...fmt, text: '\n' }); continue; }
    if (child.classList.contains('sp-field')) { out.push({ ...fmt, ...(child.dataset.format ? { format: child.dataset.format } : {}), field: child.dataset.field, text: '' }); continue; }
    if (/^(DIV|P)$/.test(child.tagName) && out.length) out.push({ ...fmt, text: '\n' });
    let f = { ...fmt };
    const mine = over ?? {};
    let own = null;
    if (child.dataset.run) {
      try { own = JSON.parse(child.dataset.run); } catch { own = {}; }
      const link = f.link;
      f = { ...own };
      for (const key of STYLED) delete f[key];
      Object.assign(f, mine);
      if (link) f.link = link; else delete f.link;
      for (const w of child.querySelectorAll('.sp-w')) { const d = `${w.style.textDecoration} ${w.style.textDecorationLine}`; if (/underline/.test(d)) f.underline = true; if (/line-through/.test(d)) f.strike = true; }
    }
    if (child.classList.contains('sp-w') || child.classList.contains('sp-tab')) { collectRuns(child, f, out, scale, base, mine); continue; }
    const was = { ...f };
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
      if (st.textDecoration === 'none' && !child.querySelector('.sp-w')) { f.underline = false; f.strike = false; }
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
    if (!f.underline) { delete f.underlineKind; delete f.underlineColor; }
    if (!f.strike) delete f.doubleStrike;
    const next = { ...mine };
    if (!own) for (const key of STYLED) if (JSON.stringify(f[key]) !== JSON.stringify(was[key])) next[key] = f[key];
    collectRuns(child, f, out, scale, base, next);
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
