// The PDF viewer and editor: pages drawn by the core (pdfcore renders them to PNG), a text layer for
// selecting and copying, an annotation layer (highlights, notes, ink, shapes, stamps) and page tools.
// Undo: the core keeps the document's state before each change (pdf.snapshot) and goes back to it.
// Form fields are HTML controls over the page (the page picture is drawn without them); form design,
// links, pictures, text editing and the placing of signatures are tools that draw a box on the page.
import { uiZoom } from '../uizoom.js';
import { escapeHtml, pointerDrag, clamp } from '../ui/dom.js';
import { annotSvg, SIZABLE, moved as shifted } from './annotsvg.js';
import { textSelection } from './pdfselect.js';
import { frameSvg, gripAt, pullFrame, pressShape, shapeKey, dropShapes, pageUnder, localPoint } from './pdfshapes.js';

export { localPoint };
import { drawMedia } from './pdfmedia.js';
import { inkGroups, readInk, textRoom } from '../ui/inktext.js';
import { copyPicked, duplicatePicked, pasteFromSystem, pasteInto } from './pdfclip.js';

export { annotSvg };
/** Pages this far from the view keep their picture; farther ones give it back. */
const KEEP_PAGES = 12;
/** The most pixels a page picture may have (a page zoomed far in is drawn a little softer). */
const MAX_PIXELS = 24e6;
const PT = 96 / 72; // CSS px per point at 100 %
/** Where typing goes to a field, not to the page. */
const TYPING = 'input, textarea, select, [contenteditable="true"]';
let uid = 0;
const newId = () => `a${Date.now().toString(36)}${(uid += 1).toString(36)}`;


export const ANNOT_TOOLS = ['select', 'hand', 'highlight', 'underline', 'strikeout', 'squiggly', 'note', 'freeText', 'ink', 'square', 'circle', 'line', 'arrow', 'stamp', 'redact', 'eraser', 'callout', 'caret', 'replaceText', 'polygon', 'polyLine', 'cloud', 'attachNote', 'measure', 'measureArea', 'redactText', 'measurePerimeter', 'sound'];
/** Tools that work on selected text. */
export const TEXT_TOOLS = ['highlight', 'underline', 'strikeout', 'squiggly', 'caret', 'replaceText', 'redactText'];
/** Tools that set corner after corner (a double click or Enter ends the shape). */
const PATH_TOOLS = { polygon: 'polygon', polyLine: 'polyLine', cloud: 'polygon', measureArea: 'polygon', measurePerimeter: 'polyLine' };
/** Form design tools → the field type they add. */
export const FIELD_TOOLS = { textField: 'text', checkBox: 'checkbox', radioButton: 'radio', dropDown: 'combo', listBox: 'list', pushButton: 'push', signatureField: 'signature' };
/** Editing tools: change the page's text, pick a picture, draw a link. */
export const EDIT_TOOLS = ['editText', 'addText', 'editImage', 'editShape', 'link', 'fieldDesign', 'cropBox', 'copyArea', 'tagBox', 'mediaBox', 'articleBox', 'cropPicture'];
/** Tools that draw a box: fields, links, a picture or signature being placed ("place"), a digital signature ("sign"). */
const BOX_TOOLS = new Set([...Object.keys(FIELD_TOOLS), 'link', 'place', 'sign', 'addText', 'cropBox', 'copyArea', 'tagBox', 'mediaBox', 'articleBox', 'cropPicture']);
/** Tools whose points keep to the grid and the guides. */
const SNAPPING = new Set([...BOX_TOOLS, 'freeText', 'square', 'circle', 'line', 'arrow', 'measure', 'measureArea', 'measurePerimeter', 'polygon', 'polyLine', 'cloud', 'callout', 'note', 'stamp', 'redact', 'editImage', 'editShape', 'fieldDesign']);
/** A box clicked instead of drawn gets this size (points). */
const CLICK_SIZE = { textField: [160, 22], checkBox: [14, 14], radioButton: [14, 14], dropDown: [140, 22], listBox: [140, 60], pushButton: [90, 24], addText: [240, 20], signatureField: [180, 50], sign: [200, 60] };
/** Field ops that leave the page picture as it is (fields are drawn over it). */
const FIELD_OPS = new Set(['setFields', 'resetFields', 'updateField', 'addField', 'removeField', 'moveField', 'copyField', 'tabOrder', 'importData']);

/** Random bytes as base64 (entropy the core mixes into keys, salts and IVs). */
export function randomB64(n = 32) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a));
}

/** Characters the standard PDF fonts have (WinAnsi); the rest needs a font embedded in the file. */
const STANDARD_CHARS = /[\u0000-\u00ff\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u20ac\u2122]/gu;
/** Keys of edit ops whose strings are not drawn on the page. */
const NOT_DRAWN = new Set(['data', 'image', 'p12', 'png', 'id', 'author', 'uri', 'name', 'kind', 'op', 'type', 'color', 'font', 'password', 'seed', 'target', 'kindOf']);

/** Ops whose words are kept in the file but never drawn on a page: bookmarks, properties, names and descriptions. */
const NOT_DRAWN_OPS = new Set(['setOutline', 'setMeta', 'setLabels', 'setView', 'addLayer', 'setLayer', 'addArticle', 'addTag', 'setTag', 'attachFile', 'setPortfolio']);

/** The characters of what `value` (edit ops, sign args) draws that the standard fonts do not have. */
export function foreignText(value) {
  let out = '';
  const walk = (v, key, parent, parentKey) => {
    if (typeof v === 'string') {
      const hidden = parentKey !== 'values' && NOT_DRAWN.has(key);
      // A note's text shows in a pop-up, not on the page; a text box's and a stamp's is drawn.
      const popup = key === 'contents' && parent?.type && !['freeText', 'stamp'].includes(parent.type);
      if (!hidden && !popup) out += v.replace(STANDARD_CHARS, '');
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key, parent, parentKey));
    else if (v && typeof v === 'object' && !NOT_DRAWN_OPS.has(v.op)) for (const [k, x] of Object.entries(v)) walk(x, k, v, key);
  };
  walk(value, '', null, '');
  return [...new Set(out.replace(/\s+/gu, ''))].join('');
}

export const TOOL_COLORS = { highlight: '#ffeb3b', underline: '#1e88e5', strikeout: '#e53935', squiggly: '#43a047', note: '#ffc107', freeText: '#d32f2f', ink: '#1e88e5', square: '#e53935', circle: '#e53935', line: '#e53935', arrow: '#e53935', stamp: '#2e7d32', redact: '#000000', callout: '#d32f2f', caret: '#1e88e5', replaceText: '#e53935', polygon: '#e53935', polyLine: '#e53935', cloud: '#e53935', attachNote: '#1e88e5', measure: '#1565c0', measureArea: '#1565c0', measurePerimeter: '#1565c0', sound: '#1e88e5' };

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
    this.undoLimit = 40; // what the core keeps for a file of this size (pdf.snapshot says)
    this.queue = Promise.resolve(); // edits run one after another
    this.columns = 1; // pages beside each other: 1 | 2
    this.continuous = true; // false: only the current page (or pair) shows
    this.cover = false; // the first page alone, then pairs
    this.paper = ''; // '' | 'dark' | 'sepia'
    this.annotsLoaded = -1; // the edit count the notes of every page were read at
    this.dirty = false;
    this.selectedAnnot = null;
    this.found = [];
    this.foundIndex = -1;
    this.fields = []; // the form's fields (pdf.fields)
    this.fieldsLoaded = false;
    this.showFields = true; // fields tinted so they are easy to find
    this.selectedField = null; // a field's name
    this.selectedImage = null; // { page, name, rect } (the picture tool)
    this.shapes = null; // { page, list, rect }: drawings picked (the drawing tool)
    this.imageLists = new Map(); // page → pictures (pdf.images)
    this.pending = null; // a picture or signature waiting to be placed: { kind: 'image'|'picture', data, type, w, h }
    this.radioGroup = null; // the radio group new buttons join
    this.changes = null; // the result of comparing with another file (pdf.compare)
    this.protection = null; // password protection for saving ({ userPassword, ownerPassword, permissions, method })
    this.compact = false; // save with object streams (smaller)
    this.el = document.createElement('div');
    this.el.className = 'pdf-editor office-editor';
    this.el.innerHTML = '<div class="pdf-scroll" tabindex="0"><div class="pdf-view-pages"></div></div>';
    host.append(this.el);
    this.scroll = this.el.querySelector('.pdf-scroll');
    this.pagesEl = this.el.querySelector('.pdf-view-pages');
    this.observer = new IntersectionObserver((entries) => this.onVisible(entries), { root: this.scroll, rootMargin: '600px 0px' });
    this.resizeObserver = new ResizeObserver(() => requestAnimationFrame(() => this.layout()));
    this.resizeObserver.observe(this.scroll);
    this.wire();
    this.build();
    this.el.classList.toggle('pdf-show-fields', this.showFields);
    // A file opened with a password keeps its protection when it is saved again.
    if (doc.encrypted) {
      ctx.core('pdf.protection', { id: doc.id }).then((p) => {
        if (p) this.protection = { userPassword: p.password, ownerPassword: p.password ? '' : randomB64(12), permissions: p.permissions, method: 'aes256' };
      }).catch(() => {});
    }
  }

  get pageCount() { return this.doc.pages.length; }
  get scale() { return this.zoom * PT; } // px per point

  // ───────────────────────── layout and drawing

  build() {
    this.observer.disconnect();
    // After a change the old picture of a page of the same size stays until the new one is drawn (no flicker).
    const shown = [...this.pagesEl.children].map((node) => [node.style.width, node.style.height, node.querySelector('.pdf-img')?.getAttribute('src')]);
    this.rendered.clear();
    this.pagesEl.innerHTML = this.doc.pages.map((p, i) => `<div class="pdf-page" data-page="${i}"><img class="pdf-img" alt="" draggable="false"/><div class="pdf-text"></div><svg class="pdf-annots"></svg><div class="pdf-form"></div><span class="pdf-page-num">${i + 1}</span></div>`).join('');
    this.applyFit(false);
    this.sizePages();
    this.showMode();
    if (shown.length === this.pageCount) shown.forEach(([w, h, src], i) => { const node = this.pagesEl.children[i]; if (src && node.style.width === w && node.style.height === h) node.querySelector('.pdf-img').src = src; });
    for (const node of this.pagesEl.children) this.observer.observe(node);
    this.drawNear();
  }

  /** The label of a page ("iv", "A-3") when the file has labels, else its number. */
  labelOf(i) { return this.doc.labels?.[i] || String(i + 1); }

  /** Pages shown together with page `i` (one, or two side by side). */
  spread(i = this.page) {
    if (this.columns === 1) return [i];
    const first = this.cover ? (i === 0 ? -1 : i - ((i + 1) % 2)) : i - (i % 2);
    return [first, first + 1].filter((p) => p >= 0 && p < this.pageCount);
  }

  setMode({ columns = this.columns, continuous = this.continuous, cover = this.cover } = {}) {
    Object.assign(this, { columns, continuous, cover });
    this.showMode();
    if (this.fit) { this.zoom = 0; this.applyFit(); } else this.relayout();
  }

  showMode() {
    const on = this.continuous ? null : new Set(this.spread());
    this.pagesEl.classList.toggle('two', this.columns === 2);
    this.pagesEl.classList.toggle('cover', this.columns === 2 && this.cover);
    this.pagesEl.classList.toggle('rtl', this.doc.opening?.rightToLeft === true);
    [...this.pagesEl.children].forEach((node, i) => { node.hidden = Boolean(on) && !on.has(i); });
  }

  setPaper(paper) { this.paper = paper; this.el.dataset.paper = paper; this.split?.el.setAttribute('data-paper', paper); }

  applyFit(redraw = true) {
    if (!this.fit) return;
    const box = this.scroll.getBoundingClientRect();
    if (!box.width) return;
    const page = this.doc.pages[this.page] ?? this.doc.pages[0];
    if (!page) return;
    const wide = this.columns === 2 ? this.spread().reduce((w, p) => w + this.doc.pages[p].width, 0) * (this.spread().length === 1 ? 2 : 1) : page.width;
    const byWidth = (this.scroll.clientWidth - 56 - (this.columns - 1) * 16) / (wide * PT);
    const byPage = Math.min(byWidth, (box.height - 32) / (page.height * PT));
    const next = clamp(this.fit === 'page' ? byPage : byWidth, 0.1, 8);
    if (Math.abs(next - this.zoom) < 0.001) return;
    this.zoom = next;
    if (redraw) this.relayout();
  }

  /** The point of a page now at (x, y) of the view, to bring it back there after the pages are laid out anew. */
  placeAt(x = 0, y = 0) {
    const left = this.scroll.scrollLeft + x; const top = this.scroll.scrollTop + y;
    let best = null; let far = Infinity;
    for (const node of this.pagesEl.children) {
      if (node.hidden) continue;
      const d = Math.hypot(Math.max(0, node.offsetTop - top, top - node.offsetTop - node.offsetHeight), Math.max(0, node.offsetLeft - left, left - node.offsetLeft - node.offsetWidth));
      if (d < far) { far = d; best = node; }
    }
    if (!best?.offsetWidth) return null;
    const fx = clamp((left - best.offsetLeft) / best.offsetWidth, 0, 1); const fy = clamp((top - best.offsetTop) / best.offsetHeight, 0, 1);
    // Beside or above the page the distance is kept, not stretched.
    return { page: Number(best.dataset.page), fx, fy, x: best.offsetLeft + fx * best.offsetWidth - this.scroll.scrollLeft, y: best.offsetTop + fy * best.offsetHeight - this.scroll.scrollTop };
  }
  backTo(place) {
    const node = place && this.pagesEl.children[place.page];
    if (!node) return false;
    this.pinned = true;
    this.scroll.scrollTo({ left: node.offsetLeft + place.fx * node.offsetWidth - place.x, top: node.offsetTop + place.fy * node.offsetHeight - place.y, behavior: 'auto' });
    return true;
  }

  sizePages() {
    this.doc.pages.forEach((p, i) => {
      const node = this.pagesEl.children[i];
      if (!node) return;
      node.style.width = `${p.width * this.scale}px`;
      node.style.height = `${p.height * this.scale}px`;
      // Turned in the view only: the page keeps its own size and takes the room of the turned one.
      const turn = this.viewTurn || 0;
      node.dataset.turn = String(turn);
      node.style.transform = turn ? `rotate(${turn}deg)` : '';
      const side = turn % 180 ? ((p.height - p.width) * this.scale) / 2 : 0;
      node.style.margin = side ? `${-side}px ${side}px` : '';
    });
    this.ctx.drawAids?.(this);
  }

  /** A drag of (dx, dy) screen pixels from a point, on a page that may be turned in the view. */
  turned(start, dx, dy) {
    const a = (-(this.viewTurn || 0) * Math.PI) / 180;
    const ux = dx * Math.cos(a) - dy * Math.sin(a); const uy = dx * Math.sin(a) + dy * Math.cos(a);
    return { x: start.x + ux / this.scale, y: start.y + uy / this.scale };
  }

  /** The pages are shown turned by `deg` (0, 90, 180, 270); the document stays as it is. */
  setViewTurn(deg) {
    this.viewTurn = ((deg % 360) + 360) % 360;
    this.relayout();
  }

  relayout(place = this.placeAt()) {
    const anchor = this.page;
    this.sizePages();
    this.rendered.clear();
    for (const node of this.pagesEl.children) { this.observer.unobserve(node); this.observer.observe(node); }
    if (!this.backTo(place)) this.scrollToPage(anchor, false);
    this.drawNear();
    this.ctx.refresh(this, 'zoom');
  }

  onVisible(entries) {
    for (const entry of entries) {
      const i = Number(entry.target.dataset.page);
      if (entry.isIntersecting) this.drawPage(i);
    }
  }

  /**
   * Draws what is in view (and a little around it) and lets go of pictures far away. The observer does the
   * same when the browser paints; this does not wait for that, so a page shows at once even when the window
   * is covered or the computer is busy.
   */
  drawNear() {
    const h = this.scroll.clientHeight;
    if (!h) return;
    const top = this.scroll.scrollTop - 600; const bottom = this.scroll.scrollTop + h + 600;
    const near = [];
    [...this.pagesEl.children].forEach((node, i) => { if (!node.hidden && node.offsetTop < bottom && node.offsetTop + node.offsetHeight > top) near.push(i); });
    near.sort((a, b) => Math.abs(a - this.page) - Math.abs(b - this.page));
    for (const i of near) this.drawPage(i);
    if (!near.length) return;
    const [lo, hi] = [Math.min(...near) - KEEP_PAGES, Math.max(...near) + KEEP_PAGES];
    for (const i of [...this.rendered.keys()]) {
      if (i >= lo && i <= hi) continue;
      const node = this.pagesEl.children[i];
      this.rendered.delete(i);
      if (!node) continue;
      node.querySelector('.pdf-img').removeAttribute('src');
      for (const k of ['.pdf-text', '.pdf-annots', '.pdf-form']) node.querySelector(k).innerHTML = '';
      this.observer.unobserve(node); this.observer.observe(node);
    }
  }

  async drawPage(i) {
    const node = this.pagesEl.children[i];
    if (!node || this.rendered.get(i) === this.zoom) return;
    const zoom = this.zoom;
    this.rendered.set(i, zoom);
    const size = this.doc.pages[i];
    const most = Math.sqrt(MAX_PIXELS / (size.width * size.height));
    const scale = Math.min(zoom * PT * Math.min(3, window.devicePixelRatio || 1), most);
    try {
      const out = await this.ctx.core('pdf.render', { id: this.doc.id, page: i, scale, annots: false });
      if (!node.isConnected) return;
      // Zoomed meanwhile: a picture of another size is better than none until the right one comes.
      if (this.rendered.get(i) !== zoom && node.querySelector('.pdf-img[src]')) return;
      node.querySelector('.pdf-img').src = `data:image/png;base64,${out.png}`;
      node.classList.remove('failed');
      if (this.rendered.get(i) !== zoom) return;
    } catch (error) { this.rendered.delete(i); node.classList.add('failed'); this.ctx.showError?.(error); return; }
    if (!this.texts.has(i)) this.texts.set(i, (await this.ctx.core('pdf.text', { id: this.doc.id, page: i }).catch(() => ({ items: [] }))).items ?? []);
    if (!this.annots.has(i)) await this.readAnnots(i);
    if (!this.fieldsLoaded) await this.loadFields();
    this.drawText(i);
    this.drawAnnots(i);
    this.drawForm(i);
  }

  async loadFields() {
    this.fieldsLoaded = true;
    this.fields = this.doc.fields ? await this.ctx.core('pdf.fields', { id: this.doc.id }).catch(() => []) : [];
  }

  async reloadFields() {
    this.fieldsLoaded = false;
    await this.loadFields();
    for (const [i] of this.rendered) this.drawForm(i);
    this.ctx.refresh(this, 'fields');
  }

  /** The form's fields on page `i` as HTML controls. */
  drawForm(i) {
    const layer = this.pagesEl.children[i]?.querySelector('.pdf-form');
    if (!layer) return;
    const s = this.scale;
    const out = [];
    // The browser marks misspelt words in text fields when Settings → Typing asks for its checker, unless the field says not to.
    const spellOn = (f) => Boolean(this.ctx.systemSpelling?.() && !f.noSpell);
    for (const f of this.fields) {
      for (const w of f.widgets) {
        if (w.page !== i || f.visibility === 'hidden' || f.visibility === 'print') continue;
        const [x, y, ww, hh] = w.rect;
        const size = (f.fontSize || Math.max(6, Math.min(12, hh * 0.62))) * s;
        const style = `left:${x * s}px;top:${y * s}px;width:${ww * s}px;height:${hh * s}px;font-size:${size}px`;
        const cls = `pdf-field pdf-field-${f.type}${this.selectedField === f.name ? ' selected' : ''}${f.required ? ' required' : ''}`;
        const attrs = `class="${cls}" data-field-name="${escapeHtml(f.name)}" data-widget="${escapeHtml(w.id)}" style="${style}${f.align ? `;text-align:${['left', 'center', 'right'][f.align] ?? 'left'}` : ''}${f.color && f.color !== '#000000' ? `;color:${escapeHtml(f.color)}` : ''}" title="${escapeHtml(f.tooltip || f.name)}" ${w.tab !== undefined ? `tabindex="${w.tab + 1}"` : ''} ${f.readOnly ? 'disabled' : ''}`;
        const opts = (f.options ?? []).map((o) => `<option value="${escapeHtml(o.value)}" ${[].concat(f.value).includes(o.value) ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('');
        switch (f.type) {
          case 'text': out.push(f.multiline ? `<textarea ${attrs} spellcheck="${spellOn(f)}">${escapeHtml(f.value ?? '')}</textarea>` : `<input type="${f.password ? 'password' : 'text'}" ${attrs} value="${escapeHtml(f.value ?? '')}" ${f.maxLen ? `maxlength="${f.maxLen}"` : ''} spellcheck="${spellOn(f)}"/>`); break;
          case 'checkbox': out.push(`<input type="checkbox" ${attrs} data-on="${escapeHtml(w.on ?? 'Yes')}" ${f.value && f.value !== 'Off' ? 'checked' : ''}/>`); break;
          case 'radio': out.push(`<input type="radio" ${attrs} name="pdf-${this.doc.id}-${escapeHtml(f.name)}" data-on="${escapeHtml(w.on ?? '')}" ${f.value === w.on ? 'checked' : ''}/>`); break;
          case 'combo':
            if (f.editable) { const id = `pdfopt-${this.doc.id}-${escapeHtml(w.id)}`; out.push(`<input type="text" list="${id}" ${attrs} value="${escapeHtml(f.value ?? '')}" spellcheck="${spellOn(f)}"/><datalist id="${id}">${opts}</datalist>`); }
            else out.push(`<select ${attrs}><option value=""></option>${opts}</select>`);
            break;
          case 'list': out.push(`<select ${attrs} size="2" ${f.multiSelect ? 'multiple' : ''}>${opts}</select>`); break;
          case 'push': out.push(`<button type="button" ${attrs.replace('class="', 'class="pdf-push ')} aria-label="${escapeHtml(f.caption || f.name)}"></button>`); break;
          case 'signature': out.push(`<button type="button" ${attrs.replace('class="', `class="pdf-sig-field ${f.signed ? 'signed ' : ''}`)}>${f.signed ? '' : `<span>${escapeHtml(this.ctx.signLabel?.() ?? '')}</span>`}</button>`); break;
          default: break;
        }
      }
    }
    // Drawn anew while the person types in a field: the place (and what is not written yet) stays.
    const on = layer.contains(document.activeElement) ? document.activeElement : null;
    const kept = on && { id: on.dataset.widget, value: on.value, was: on.defaultValue, a: on.selectionStart, b: on.selectionEnd };
    layer.innerHTML = out.join('');
    const again = kept && [...layer.children].find((x) => x.dataset.widget === kept.id);
    if (!again) return;
    again.focus({ preventScroll: true });
    if (!again.matches('input[type="text"], textarea')) return;
    if (kept.value !== kept.was) again.value = kept.value;
    try { again.setSelectionRange(kept.a, kept.b); } catch { /* a field without a text cursor */ }
  }

  /** A control's value went in: written to the file (with its appearance). */
  fieldChanged(el) {
    const f = this.fields.find((x) => x.name === el.dataset.fieldName);
    if (!f || f.readOnly) return;
    let value;
    if (f.type === 'checkbox') value = el.checked;
    else if (f.type === 'radio') { if (!el.checked) return; value = el.dataset.on; }
    else if (f.type === 'list' && f.multiSelect) value = [...el.selectedOptions].map((o) => o.value);
    else value = el.value;
    if (f.format?.kind || f.validate?.kind) return this.checkedValue(f, el, value);
    return this.setFieldValues({ [f.name]: value });
  }

  /** A value typed into a field with a format or limits: refused with the reason when it does not suit. */
  async checkedValue(f, el, value) {
    const r = await this.ctx.core('pdf.fieldCheck', { id: this.doc.id, name: f.name, value }).catch(() => null);
    if (r && !r.ok) { el.value = f.value ?? ''; el.classList.add('wrong'); setTimeout(() => el.classList.remove('wrong'), 1200); this.ctx.fieldWrong?.(this, f, r); return undefined; }
    return this.setFieldValues({ [f.name]: r?.value ?? value });
  }

  setFieldValues(values) { return this.edit('fill', [{ op: 'setFields', values }]); }

  selectField(name) {
    this.selectedField = name;
    for (const [i] of this.rendered) this.drawForm(i);
    const f = this.fields.find((x) => x.name === name);
    if (f?.widgets[0]) {
      const w = f.widgets[0];
      const node = this.pagesEl.children[w.page];
      const top = node ? node.offsetTop + w.rect[1] * this.scale : 0;
      // A field in view stays where it is.
      if (node && (node.hidden || top < this.scroll.scrollTop || top + w.rect[3] * this.scale > this.scroll.scrollTop + this.scroll.clientHeight)) { this.pinned = true; this.scroll.scrollTo({ top: top - this.scroll.clientHeight / 3, behavior: 'auto' }); }
      if (node) this.page = w.page;
    }
    this.ctx.refresh(this, 'selection');
  }

  /** Tab goes through the fields page by page in the form's own order. */
  async nextField(event) {
    const all = this.fields.filter((f) => !f.readOnly && !['hidden', 'print'].includes(f.visibility)).flatMap((f) => f.widgets.map((w) => ({ name: f.name, id: String(w.id), page: w.page, tab: w.tab ?? 0 }))).sort((a, b) => a.page - b.page || a.tab - b.tab);
    const at = all.findIndex((w) => w.id === event.target.dataset.widget);
    // From the last field on to the first: Tab must not end on the buttons of the window (Alt leads to the menus).
    const to = all[(at + (event.shiftKey ? -1 : 1) + all.length) % all.length];
    if (at < 0 || !to) return;
    event.preventDefault();
    event.target.blur(); // writes what was typed
    const find = () => [...this.pagesEl.querySelectorAll('.pdf-field')].find((el) => el.dataset.widget === to.id);
    // What was typed may change other fields (a total), which are then drawn anew.
    await this.fieldWork;
    if (!find()) { this.scrollToPage(to.page, false); await this.drawPage(to.page); }
    const el = find();
    el?.focus();
    if (el?.matches('input[type="text"], textarea')) el.select();
    this.selectedWidget = to.id; this.selectedField = to.name;
  }

  setShowFields(on) { this.showFields = on; this.el.classList.toggle('pdf-show-fields', on); }

  /** A field of type `kind` drawn at `rect` on `page` (form design). */
  async addField(kind, page, rect, extra = {}) {
    const op = { op: 'addField', type: kind, page, rect, ...extra };
    if (kind === 'radio' && !op.name) {
      if (!this.radioGroup) { let n = 1; while (this.fields.some((f) => f.name === `Group${n}`)) n += 1; this.radioGroup = `Group${n}`; }
      op.name = this.radioGroup;
    }
    if ((kind === 'combo' || kind === 'list') && !op.options) op.options = this.ctx.defaultOptions?.() ?? ['1', '2', '3'];
    await this.edit('addField', [op]);
    const added = this.fields.filter((f) => f.widgets.some((w) => w.page === page && Math.abs(w.rect[0] - rect[0]) < 1 && Math.abs(w.rect[1] - rect[1]) < 1));
    if (added.length) this.selectField(added[added.length - 1].name);
  }

  drawText(i) {
    const node = this.pagesEl.children[i];
    const layer = node?.querySelector('.pdf-text');
    if (!layer) return;
    const s = this.scale;
    layer.innerHTML = (this.texts.get(i) ?? []).map((it, k) => `<span data-k="${k}" style="left:${it.x * s}px;top:${it.y * s}px;font-size:${(it.size || it.h) * s}px;width:${it.w * s}px;height:${it.h * s}px;${it.dir === 'ttb' ? 'writing-mode:vertical-rl;' : it.dir === 'rtl' ? 'direction:rtl;' : ''}">${escapeHtml(it.str)}</span>`).join('');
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
    drawMedia(this, i);
    const found = this.found.filter((f) => f.page === i);
    svg.innerHTML = (this.annots.get(i) ?? []).filter(onPage).map((a) => annotSvg(a, a.id === this.selectedAnnot?.id)).join('')
      + found.map((f) => f.rects.map((r) => `<rect class="pdf-found ${this.found[this.foundIndex] === f ? 'current' : ''}" x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}"/>`).join('')).join('')
      + (this.changes?.changes ?? []).filter((c) => c.page === i).map((c) => (c.rects ?? []).map((r) => `<rect class="pdf-change ${escapeHtml(c.kind)}" x="${r[0] - 1}" y="${r[1] - 1}" width="${r[2] + 2}" height="${r[3] + 2}"/>`).join('')).join('')
      + (this.selectedImage?.page === i ? frameSvg(this.selectedImage.rect, this.tool === 'editImage', 'pdf-picture-sel') : '')
      + (this.shapes?.page === i ? frameSvg(this.shapes.rect, true, 'pdf-shape-sel') : '')
      + (this.speaking?.page === i ? `<rect class="pdf-speaking" x="${this.speaking.rect[0]}" y="${this.speaking.rect[1]}" width="${this.speaking.rect[2]}" height="${this.speaking.rect[3]}"/>` : '');
  }

  scrollToPage(i, smooth = true) {
    const node = this.pagesEl.children[clamp(i, 0, this.pageCount - 1)];
    if (!node) return;
    this.page = clamp(i, 0, this.pageCount - 1);
    if (!this.continuous) { this.showMode(); smooth = false; }
    // The page asked for stays current while the view scrolls there (and at the end, where the
    // last pages may never reach the top).
    this.pinned = true;
    this.scroll.scrollTo({ top: node.offsetTop - 12, behavior: smooth ? 'smooth' : 'auto' });
    this.ctx.refresh(this, 'page');
    this.drawNear();
  }

  go(i) { const at = this.page; this.scrollToPage(i); if (this.page !== at) this.visited(at); }

  /** Back and forward among the places jumped from (links, bookmarks, a page typed). */
  visited(page) { this.back = [...(this.back ?? []), page].slice(-100); this.forth = []; }
  goBack() { const p = this.back?.pop(); if (p === undefined) return; (this.forth ??= []).push(this.page); this.scrollToPage(p); }
  goForth() { const p = this.forth?.pop(); if (p === undefined) return; (this.back ??= []).push(this.page); this.scrollToPage(p); }

  currentPageFromScroll() {
    const mid = this.scroll.scrollTop + this.scroll.clientHeight / 3;
    let page = this.continuous ? 0 : this.page;
    let row = -1;
    for (const node of this.pagesEl.children) {
      if (node.hidden) continue;
      if (node.offsetTop > mid) break;
      // Of two pages beside each other the first counts, unless the other was asked for.
      const i = Number(node.dataset.page);
      if (node.offsetTop !== row || i === this.page) page = i;
      row = node.offsetTop;
    }
    return page;
  }

  setZoom(zoom, place = undefined) {
    if (zoom === 'width' || zoom === 'page') { this.fit = zoom; this.zoom = 0; this.applyFit(); return; }
    this.fit = null;
    this.zoom = clamp(zoom, 0.1, 8);
    this.relayout(place);
  }

  zoomPercent() { return Math.round(this.zoom * uiZoom() * 100); }

  // ───────────────────────── events

  wire() {
    this.scroll.addEventListener('scroll', () => {
      if (!this.drawTimer) this.drawTimer = setTimeout(() => { this.drawTimer = 0; this.drawNear(); }, 60);
      if (this.pinned) return;
      const page = this.currentPageFromScroll();
      if (page !== this.page) { this.page = page; this.ctx.refresh(this, 'page'); }
    }, { passive: true });
    // A page asked for stays current until the reader scrolls (wheel, scroll bar, keys, touch): a layout that
    // settles after the jump (pages sized, fit width) must not move the current page.
    const unpin = () => { this.pinned = false; };
    for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart']) this.scroll.addEventListener(type, unpin, { passive: true });
    this.scroll.addEventListener('wheel', (event) => {
      if (!event.ctrlKey) { this.turnAtEnd(event); return; }
      event.preventDefault();
      const box = this.scroll.getBoundingClientRect();
      this.setZoom(this.zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1), this.placeAt(event.clientX - box.left, event.clientY - box.top));
    }, { passive: false });
    this.scroll.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    textSelection(this, {
      wants: () => this.tool === 'select' || TEXT_TOOLS.includes(this.tool),
      done: () => { if (TEXT_TOOLS.includes(this.tool)) this.markSelection(this.tool); },
    });
    this.scroll.addEventListener('dblclick', (event) => {
      if (this.path) { this.endPath(); return; }
      const hit = this.annotAt(event);
      if (hit?.annot.type === 'file') this.ctx.openAttached?.(this, hit.annot);
      else if (hit && !['link', 'image'].includes(hit.annot.type)) this.ctx.editAnnot?.(this, hit.annot);
    });
    this.scroll.addEventListener('keydown', (event) => this.onKey(event));
    this.scroll.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const field = event.target.closest?.('.pdf-field');
      if (field) { this.selectedField = field.dataset.fieldName; this.selectedWidget = field.dataset.widget; this.ctx.fieldMenu?.(this, event, field.dataset.fieldName); return; }
      const hit = this.annotAt(event);
      if (hit) this.selectAnnot(hit.annot);
      this.ctx.contextMenu?.(this, event, hit?.annot ?? null);
    });
    this.pagesEl.addEventListener('change', (event) => { const el = event.target.closest?.('.pdf-field'); if (el && !el.matches('.pdf-sig-field')) this.fieldWork = this.fieldChanged(el); });
    this.pagesEl.addEventListener('click', (event) => {
      const el = event.target.closest?.('.pdf-field');
      if (!el) return;
      this.selectedWidget = el.dataset.widget;
      if (this.selectedField !== el.dataset.fieldName) { this.selectedField = el.dataset.fieldName; this.ctx.refresh(this, 'selection'); }
      if (el.matches('.pdf-push') && this.tool === 'select') { const f = this.fields.find((x) => x.name === el.dataset.fieldName); if (f?.action) this.ctx.fieldAction?.(this, f); }
      if (el.matches('.pdf-sig-field') && !el.matches('.signed') && this.tool === 'select') this.ctx.signAt?.(this, { field: el.dataset.fieldName });
    });
    this.pagesEl.addEventListener('keydown', (event) => {
      // Enter in a one-line field writes it (as leaving it does).
      if (event.key === 'Enter' && event.target.matches?.('input.pdf-field')) { event.preventDefault(); event.target.blur(); }
      if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && event.target.matches?.('.pdf-field')) this.nextField(event);
    });
    for (const kind of ['copy', 'cut', 'paste']) document.addEventListener(kind, this.onClipboard);
    this.scroll.addEventListener('copy', (event) => {
      const text = this.selectedText();
      if (!text) return;
      event.preventDefault();
      event.clipboardData.setData('text/plain', text.replace(/\n{3,}/g, '\n\n'));
    });
  }

  /** Copy, cut and paste by the keys: with the page in focus, or nothing at all (a menu was just closed). */
  onClipboard = (event) => {
    const here = this.scroll.contains(event.target) || (event.target === document.body && this.scroll.getClientRects().length && !document.querySelector('.dialog-overlay'));
    if (!here || event.defaultPrevented || event.target.closest?.(TYPING)) return;
    if (event.type === 'paste') {
      event.preventDefault();
      const data = event.clipboardData;
      const file = [...(data?.files ?? [])].find((f) => f.type.startsWith('image/'));
      pasteInto(this, { html: data?.getData('text/html') ?? '', text: data?.getData('text/plain') ?? '', picture: file ? URL.createObjectURL(file) : '' }).catch((error) => this.ctx.showError?.(error));
    } else if (!this.selectedText() && this.pickedHere()) {
      event.preventDefault();
      this.copy(event.type === 'cut');
    }
  };

  pageAt(event) {
    const node = event.target.closest?.('.pdf-page');
    if (!node) return null;
    const [px, py] = localPoint(node, event.clientX, event.clientY);
    const at = { page: Number(node.dataset.page), x: px / this.scale, y: py / this.scale, node };
    return SNAPPING.has(this.tool) ? this.snapPoint(at) : at;
  }

  /** A point moved onto the nearest guide or grid line, when those are on and near enough (a few pixels). */
  snapPoint(at) {
    const snap = this.snapTo?.(at.page);
    if (!snap) return at;
    const near = 6 / this.scale;
    const fit = (v, lines, step) => {
      let best = v; let far = near;
      for (const l of lines) if (Math.abs(l - v) < far) { far = Math.abs(l - v); best = l; }
      if (step > 0) { const g = Math.round(v / step) * step; if (Math.abs(g - v) < far) best = g; }
      return best;
    };
    return { ...at, x: fit(at.x, snap.xs ?? [], snap.step ?? 0), y: fit(at.y, snap.ys ?? [], snap.step ?? 0) };
  }

  annotAt(event) {
    const at = this.pageAt(event);
    if (!at) return null;
    const list = (this.annots.get(at.page) ?? []).filter(onPage);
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
    if (tool === 'fieldDesign') { const el = event.target.closest('.pdf-field'); if (el) { event.preventDefault(); this.dragField(event, el); } return; }
    if (event.target.closest('.pdf-field, .pdf-text-edit, .pdf-text-box') && !BOX_TOOLS.has(tool)) return; // the control takes the click
    if (tool === 'editText') { const span = event.target.closest('.pdf-text span'); if (span) { event.preventDefault(); this.ctx.editParagraph?.(this, at, Number(span.dataset.k)); } return; }
    if (tool === 'editImage') { event.preventDefault(); this.dragImage(event, at); return; }
    if (tool === 'editShape') { event.preventDefault(); pressShape(this, event, at); return; }
    if (BOX_TOOLS.has(tool)) { event.preventDefault(); this.drawBox(event, at, tool); return; }
    if (tool === 'select') {
      const hit = this.annotAt(event);
      if (hit?.annot.type === 'link' && !event.altKey) { event.preventDefault(); this.ctx.followLink?.(this, hit.annot); return; }
      if (hit && (!event.target.closest('.pdf-text span') || ['text', 'caret', 'file', 'stamp', 'freeText', 'redact'].includes(hit.annot.type))) { event.preventDefault(); this.selectAnnot(hit.annot); this.dragAnnot(event, hit.annot); return; }
      if (this.selectedAnnot) this.selectAnnot(null);
      if (this.selectedImage) { const p = this.selectedImage.page; this.selectedImage = null; this.drawAnnots(p); this.ctx.refresh(this, 'selection'); }
      return;
    }
    if (TEXT_TOOLS.includes(tool)) return; // text selection, finished on pointerup
    event.preventDefault();
    if (tool === 'eraser') { const hit = this.annotAt(event); if (hit) this.removeAnnot(hit.annot); return; }
    if (tool === 'note') { this.addAnnot({ type: 'text', page: at.page, rect: [at.x - 10, at.y - 10, 20, 20], contents: '' }, { edit: true }); return; }
    if (tool === 'stamp') { this.ctx.chooseStamp?.(this, at); return; }
    if (tool === 'attachNote') { this.ctx.attachAt?.(this, at); return; }
    if (tool === 'sound') { this.ctx.recordSound?.(this, at); return; }
    if (PATH_TOOLS[tool]) { this.addCorner(at, tool); return; }
    if (tool === 'ink') { this.drawInk(event, at); return; }
    this.drawBox(event, at, tool);
  }

  /** The selected text page by page: [{ page, rect, quads, contents }] in page space. */
  selectedParts() {
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed || !this.pagesEl.contains(sel.anchorNode)) return [];
    const whole = sel.getRangeAt(0);
    const s = this.scale;
    const parts = [];
    for (const node of this.pagesEl.children) {
      const layer = node.querySelector('.pdf-text');
      if (!layer?.firstChild || !whole.intersectsNode(layer)) continue;
      const range = document.createRange();
      range.selectNodeContents(layer);
      if (layer.contains(whole.startContainer)) range.setStart(whole.startContainer, whole.startOffset);
      if (layer.contains(whole.endContainer)) range.setEnd(whole.endContainer, whole.endOffset);
      const box = node.getBoundingClientRect();
      const onPage = (r) => {
        const pts = [[r.left, r.top], [r.right, r.top], [r.left, r.bottom], [r.right, r.bottom]].map(([cx, cy]) => localPoint(node, cx, cy));
        const xs = pts.map((p) => p[0] / s); const ys = pts.map((p) => p[1] / s);
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
      };
      const quads = mergeRects([...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1 && r.top >= box.top - 2 && r.bottom <= box.bottom + 2).map(onPage));
      if (!quads.length) continue;
      const x1 = Math.min(...quads.map((q) => q[0])); const y1 = Math.min(...quads.map((q) => q[1]));
      const x2 = Math.max(...quads.map((q) => q[0] + q[2])); const y2 = Math.max(...quads.map((q) => q[1] + q[3]));
      // Runs side by side (cells of a table) keep a space between them, runs under each other a line end.
      let words = ''; let before = null;
      for (const x of layer.children) {
        if (!range.intersectsNode(x)) continue;
        const piece = x.textContent.slice(x.contains(range.startContainer) ? range.startOffset : 0, x.contains(range.endContainer) ? range.endOffset : undefined);
        const it = this.texts.get(Number(node.dataset.page))?.[Number(x.dataset.k)];
        if (!piece) continue;
        const beside = before && it && Math.abs(it.y + it.h / 2 - before.y - before.h / 2) < 0.4 * Math.min(it.h, before.h);
        words += `${words ? (beside ? (/\s$/.test(words) || /^\s/.test(piece) ? '' : ' ') : '\n') : ''}${piece}`;
        before = it;
      }
      parts.push({ page: Number(node.dataset.page), rect: [x1, y1, x2 - x1, y2 - y1], quads, contents: words });
    }
    return parts;
  }

  /** The selected text, line by line. */
  selectedText() { return this.selectedParts().map((p) => p.contents).join('\n\n') || getSelection().toString(); }

  /** Marks the selected text (highlight, underline, strikeout, squiggly, …), on every page it reaches. */
  markSelection(tool) {
    const parts = this.selectedParts();
    if (!parts.length) return;
    getSelection().removeAllRanges();
    if (tool === 'redactText') { this.edit('redactMark', parts.flatMap((p) => p.quads.map((q) => ({ op: 'addAnnot', annot: this.stampOf({ type: 'redact', page: p.page, rect: q, color: '#e53935', fill: '#000000' }) })))); return; }
    if (tool === 'caret' || tool === 'replaceText') {
      // Text to put in: a mark after the last letter; for a replacement the old text is struck out too.
      const end = parts[parts.length - 1];
      const last = end.quads[end.quads.length - 1];
      const mark = { type: 'caret', page: end.page, rect: [last[0] + last[2] - 4, last[1] + last[3] - 4, 8, 8], contents: '' };
      if (tool === 'caret') this.addAnnot(mark, { edit: true });
      else this.addReplacement({ type: 'strikeout', ...end }, mark);
      return;
    }
    const marks = parts.map((p) => ({ type: tool, ...p, opacity: tool === 'highlight' ? 0.4 : 1 }));
    if (marks.length === 1) this.addAnnot(marks[0]);
    else this.edit('annot', marks.map((annot) => ({ op: 'addAnnot', annot: this.stampOf(annot) })));
  }

  pan(event) {
    const top = this.scroll.scrollTop; const left = this.scroll.scrollLeft;
    this.scroll.classList.add('panning');
    pointerDrag(event, { threshold: 0, move: (dx, dy) => { this.scroll.scrollTop = top - dy; this.scroll.scrollLeft = left - dx; }, end: () => this.scroll.classList.remove('panning') });
  }

  drawBox(event, start, tool) {
    const svg = start.node.querySelector('.pdf-annots');
    const ghost = document.createElementNS('http://www.w3.org/2000/svg', tool === 'circle' ? 'ellipse' : ['line', 'arrow', 'measure', 'callout'].includes(tool) ? 'line' : 'rect');
    ghost.setAttribute('class', 'pdf-ghost');
    svg.append(ghost);
    let end = start;
    pointerDrag(event, {
      threshold: 0,
      move: (dx, dy) => {
        end = this.turned(start, dx, dy);
        if (SNAPPING.has(tool)) end = this.snapPoint({ page: start.page, ...end });
        const x = Math.min(start.x, end.x); const y = Math.min(start.y, end.y); const w = Math.abs(end.x - start.x); const h = Math.abs(end.y - start.y);
        if (tool === 'circle') { ghost.setAttribute('cx', x + w / 2); ghost.setAttribute('cy', y + h / 2); ghost.setAttribute('rx', w / 2); ghost.setAttribute('ry', h / 2); }
        else if (['line', 'arrow', 'measure', 'callout'].includes(tool)) { ghost.setAttribute('x1', start.x); ghost.setAttribute('y1', start.y); ghost.setAttribute('x2', end.x); ghost.setAttribute('y2', end.y); }
        else { ghost.setAttribute('x', x); ghost.setAttribute('y', y); ghost.setAttribute('width', w); ghost.setAttribute('height', h); }
      },
      end: (e, moved) => {
        ghost.remove();
        let x = Math.min(start.x, end.x); let y = Math.min(start.y, end.y); let w = Math.abs(end.x - start.x); let h = Math.abs(end.y - start.y);
        if (!moved || (w < 3 && h < 3)) {
          const size = tool === 'place' ? [this.pending?.w ?? 150, this.pending?.h ?? 50] : CLICK_SIZE[tool];
          if (size) { [w, h] = size; x = start.x - (tool === 'place' ? w / 2 : 0); y = start.y - (tool === 'place' ? h / 2 : 0); }
          else if (tool !== 'freeText') return;
          else { w = 180; h = 28; x = start.x; y = start.y; }
        }
        if (BOX_TOOLS.has(tool)) { this.placeBox(tool, start.page, [x, y, w, h]); return; }
        const color = this.toolColor[tool];
        if (tool === 'line' || tool === 'arrow') { this.addAnnot({ type: tool, page: start.page, rect: [x, y, Math.max(w, 1), Math.max(h, 1)], points: [[[start.x, start.y], [end.x, end.y]]], color, width: this.strokeWidth }); return; }
        if (tool === 'measure') { this.addAnnot({ type: 'line', measure: true, page: start.page, rect: [x, y, Math.max(w, 1), Math.max(h, 1)], points: [[[start.x, start.y], [end.x, end.y]]], color, width: 1, ends: ['OpenArrow', 'OpenArrow'], contents: this.lengthText([[start.x, start.y], [end.x, end.y]]) }); return; }
        if (tool === 'callout') { const bx = [Math.max(0, start.x < end.x ? end.x : end.x - 150), end.y - 14, 150, 28]; const side = start.x < end.x ? bx[0] : bx[0] + 150; this.addAnnot({ type: 'freeText', page: start.page, rect: bx, callout: [[start.x, start.y], [side, bx[1] + 14]], color, fill: '#ffffff', width: 1, contents: '', fontSize: 12 }, { edit: true }); return; }
        if (tool === 'redact') { this.addAnnot({ type: 'redact', page: start.page, rect: [x, y, w, h], color: '#e53935', fill: '#000000' }); return; }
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
    if (annot.locked) return;
    const corner = this.cornerAt(event, annot);
    if (corner) { this.resizeAnnot(event, annot, corner); return; }
    const start = JSON.parse(JSON.stringify(annot));
    const from = this.pageAt(event);
    let moved = false;
    if (from) from.node.style.zIndex = '3'; // seen over the pages it is pulled across
    pointerDrag(event, {
      move: (dx, dy) => {
        moved = true;
        const mx = dx / this.scale; const my = dy / this.scale;
        annot.rect = [start.rect[0] + mx, start.rect[1] + my, start.rect[2], start.rect[3]];
        if (start.quads) annot.quads = start.quads.map((q) => [q[0] + mx, q[1] + my, q[2], q[3]]);
        if (start.callout) annot.callout = start.callout.map(([x, y]) => [x + mx, y + my]);
        if (start.points) annot.points = start.points.map((list) => list.map(([x, y]) => [x + mx, y + my]));
        this.drawAnnots(annot.page);
      },
      end: (ev) => {
        if (from) from.node.style.zIndex = '';
        if (!moved) return;
        const to = from && pageUnder(this, ev);
        this.edit('moveAnnot', [{ op: 'updateAnnot', annot: to && to.page !== start.page ? { ...shifted(start, to.x - from.x, to.y - from.y), page: to.page } : annot, from: start.page }]);
      },
    });
  }

  onKey(event) {
    if ((event.key === 'Delete' || event.key === 'Backspace') && this.selectedAnnot) { event.preventDefault(); this.removeAnnot(this.selectedAnnot); return; }
    const typing = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
    if (!typing && shapeKey(this, event)) { event.preventDefault(); return; }
    if (!typing && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'd' && this.pickedHere()) { event.preventDefault(); this.duplicate(); return; }
    if (event.key === 'Delete' && !typing && this.tool === 'editImage' && this.selectedImage) { event.preventDefault(); this.ctx.run?.('pdf.deleteImage'); return; }
    if (event.key === 'Delete' && this.tool === 'fieldDesign' && this.selectedField) { event.preventDefault(); this.ctx.run?.('pdf.deleteField'); return; }
    if (this.path && (event.key === 'Enter' || event.key === 'Escape')) { event.preventDefault(); if (event.key === 'Enter') this.endPath(); else this.dropPath(); return; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[event.key] && !event.altKey && this.selectedAnnot && !this.selectedAnnot.locked && !event.target.closest?.('input, textarea, select')) { event.preventDefault(); const [x, y] = arrows[event.key]; this.nudge(this.selectedAnnot, x * (event.shiftKey ? 10 : 1), y * (event.shiftKey ? 10 : 1)); return; }
    if (arrows[event.key] && !event.altKey && !event.ctrlKey && !typing && this.tool === 'editImage' && this.selectedImage) {
      event.preventDefault();
      if (this.imageMoving) return;
      this.imageMoving = true;
      const im = this.selectedImage; const step = event.shiftKey ? 10 : 1;
      this.moveImage(im, [im.rect[0] + arrows[event.key][0] * step, im.rect[1] + arrows[event.key][1] * step, im.rect[2], im.rect[3]]).finally(() => { this.imageMoving = false; });
      return;
    }
    if (event.key === 'Escape') { if (this.tool !== 'select') this.ctx.setTool?.(this, 'select'); else this.selectAnnot(null); return; }
    const pageKeys = { PageDown: 1, PageUp: -1 };
    if (pageKeys[event.key] && (this.fit === 'page' || !this.continuous)) { event.preventDefault(); this.turn(pageKeys[event.key]); return; }
    if (event.key === 'Home' && event.ctrlKey) { event.preventDefault(); this.go(0); }
    if (event.key === 'End' && event.ctrlKey) { event.preventDefault(); this.go(this.pageCount - 1); }
  }

  setTool(tool) {
    if (tool !== this.tool && tool === 'radioButton') this.radioGroup = null;
    this.dropPath();
    if (tool !== 'place') this.pending = tool === 'place' ? this.pending : null;
    if (tool !== 'editImage' && tool !== 'cropPicture' && this.selectedImage) { const p = this.selectedImage.page; this.selectedImage = null; this.drawAnnots(p); }
    dropShapes(this);
    this.tool = tool;
    this.el.dataset.tool = tool;
    getSelection().removeAllRanges();
    this.scroll.focus({ preventScroll: true });
  }

  // ───────────────────────── editing

  /** One change after another: what `run` does sees the document as the one before it left it. */
  inTurn(run) {
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  /** Keeps the state as it is now for undo, runs `change` (which answers with the document) and takes the step. */
  async step(label, change) {
    const { id } = this.doc;
    const kept = await this.ctx.core('pdf.snapshot', { id });
    this.undoLimit = kept.limit ?? this.undoLimit;
    let doc;
    try { doc = await change(); } catch (error) { await this.ctx.core('pdf.snapshotDrop', { id, snapshots: [kept.snapshot] }).catch(() => {}); throw error; }
    if (!doc) { await this.ctx.core('pdf.snapshotDrop', { id, snapshots: [kept.snapshot] }).catch(() => {}); return null; }
    const gone = this.redoStack.map((s) => s.snapshot);
    this.undoStack.push({ label, snapshot: kept.snapshot });
    while (this.undoStack.length > this.undoLimit) gone.push(this.undoStack.shift().snapshot);
    this.redoStack = [];
    if (gone.length) this.ctx.core('pdf.snapshotDrop', { id, snapshots: gone }).catch(() => {});
    return doc;
  }

  /** Runs ops on the document as one undo step. → whether it worked. */
  async edit(label, ops, { keepView = true } = {}) {
    // Text in other scripts (Korean…) is written with a font embedded in the file: make sure there is one.
    const foreign = foreignText(ops);
    if (foreign) await this.ctx.needFont?.(this, foreign);
    return this.inTurn(async () => {
      try {
        const doc = await this.step(label, () => this.ctx.core('pdf.edit', { id: this.doc.id, ops }));
        this.afterChange(doc, ops, keepView);
        return true;
      } catch (error) { this.ctx.showError?.(error); return false; }
    });
  }

  afterChange(doc, ops, keepView = true) {
    const structural = !ops || ops.some((o) => !['addAnnot', 'updateAnnot', 'removeAnnot', 'setMeta'].includes(o.op) && !FIELD_OPS.has(o.op));
    const old = this.doc;
    this.doc = { ...doc, id: doc.id ?? this.doc.id };
    this.dirty = true;
    this.editCount = (this.editCount ?? 0) + 1; // page pictures (thumbnails) made before are stale
    this.imageLists.clear();
    this.selectedImage = null;
    this.shapes = null;
    if (structural) {
      this.texts.clear(); this.annots.clear(); this.found = []; this.fieldsLoaded = false;
      const page = this.page;
      const size = ({ pages }) => pages.map((p) => `${Math.round(p.width)}x${Math.round(p.height)}`).join();
      const place = keepView && size(old) === size(this.doc) ? this.placeAt() : null;
      this.build();
      if (place) { this.backTo(place); this.page = page; this.drawNear(); } else if (keepView) this.scrollToPage(Math.min(page, this.pageCount - 1), false);
    } else {
      const pages = new Set(ops.map((o) => o.annot?.page ?? o.page).filter((p) => p !== undefined));
      // Notes with a look of their own are in the page picture: those pages are drawn again.
      const looks = new Set([...this.annots].filter(([, list]) => list.some((a) => a.drawn && ops.some((o) => (o.annot?.id ?? o.id) === a.id))).map(([p]) => p));
      for (const p of looks) { this.rendered.delete(p); this.drawPage(p); }
      if (ops.some((o) => o.op === 'removeAnnot')) this.annots.clear();
      for (const p of pages) this.annots.delete(p);
      for (const [i] of this.rendered) this.refreshAnnots(i);
      if (ops.some((o) => FIELD_OPS.has(o.op))) this.reloadFields();
      // Placed pictures are drawn in the page picture: those pages are drawn again.
      for (const o of ops) {
        if (o.annot?.type !== 'image' && !o.redraw) continue;
        for (const p of new Set([o.annot?.page ?? o.page, ...(o.from !== undefined ? [o.from] : [])])) if (p !== undefined) { this.rendered.delete(p); this.drawPage(p); }
      }
    }
    this.split?.refresh();
    this.ctx.changed(this);
  }

  /** The annotations of a page from the core; read again when an edit came in meanwhile. */
  async readAnnots(i) {
    let list;
    let count;
    do {
      count = this.editCount;
      list = await this.ctx.core('pdf.annots', { id: this.doc.id, page: i }).catch(() => []);
    } while (count !== this.editCount);
    this.annots.set(i, list);
  }

  async refreshAnnots(i) {
    await this.readAnnots(i);
    this.drawAnnots(i);
  }

  async addAnnot(annot, { edit = false } = {}) {
    const full = this.stampOf(annot);
    await this.edit('annot', [{ op: 'addAnnot', annot: full }]);
    const list = this.annots.get(full.page) ?? [];
    const placed = list.find((a) => a.id === full.id) ?? full;
    this.selectAnnot(placed);
    if (edit) this.ctx.editAnnot?.(this, placed, true);
  }

  /** A new annotation with its id, author, colour and time. */
  stampOf(annot) {
    const now = isoNow();
    return { id: newId(), color: this.toolColor[this.tool] ?? this.toolColor[annot.type] ?? '#ffeb3b', opacity: 1, author: this.ctx.author?.() ?? '', created: now, modified: now, ...annot };
  }

  /** Text struck out with a mark for what comes in its place, as one step. */
  async addReplacement(old, mark) {
    const strike = this.stampOf({ ...old, color: this.toolColor.replaceText });
    const put = this.stampOf({ ...mark, color: this.toolColor.replaceText, subject: 'Replace' });
    await this.edit('annot', [{ op: 'addAnnot', annot: put }, { op: 'addAnnot', annot: { ...strike, replyTo: put.id, group: true } }]);
    const placed = (this.annots.get(put.page) ?? []).find((a) => a.id === put.id) ?? put;
    this.selectAnnot(placed);
    this.ctx.editAnnot?.(this, placed, true);
  }

  updateAnnot(annot, label = 'annot') {
    const next = { ...annot, modified: isoNow() };
    if (this.selectedAnnot?.id === annot.id) this.selectedAnnot = next;
    return this.edit(label, [{ op: 'updateAnnot', annot: next }]);
  }

  nudge(annot, dx, dy) {
    const a = shifted(annot, dx, dy);
    return this.updateAnnot(a, 'moveAnnot');
  }

  /** The notes of every page (for the list, filters and summaries). */
  async loadAllAnnots() {
    if (this.annotsLoaded === (this.editCount ?? 0)) return;
    const count = this.editCount ?? 0;
    const all = await this.ctx.core('pdf.annots', { id: this.doc.id }).catch(() => []);
    if (count !== (this.editCount ?? 0)) return;
    this.annotsLoaded = count;
    for (let p = 0; p < this.pageCount; p += 1) this.annots.set(p, []);
    for (const a of all) this.annots.get(a.page)?.push(a);
  }

  allAnnots() { return [...this.annots].sort((a, b) => a[0] - b[0]).flatMap(([page, list]) => list.map((a) => ({ ...a, page }))); }

  /** The corner of the selected annotation under the pointer. */
  cornerAt(event, annot) {
    const at = this.pageAt(event);
    if (!at || !SIZABLE.has(annot.type)) return null;
    const [x, y, w, h] = annot.rect;
    const near = 6 / Math.min(1, this.scale);
    const c = { nw: [x, y], ne: [x + w, y], sw: [x, y + h], se: [x + w, y + h] };
    return Object.keys(c).find((k) => Math.abs(at.x - c[k][0]) < near && Math.abs(at.y - c[k][1]) < near) ?? null;
  }

  resizeAnnot(event, annot, corner) {
    const start = JSON.parse(JSON.stringify(annot));
    const [x, y, w, h] = start.rect;
    const keep = ['stamp', 'image', 'text', 'file'].includes(annot.type);
    let done = false;
    pointerDrag(event, {
      move: (dx, dy) => {
        done = true;
        const mx = dx / this.scale; const my = dy / this.scale;
        let nw = Math.max(4, corner.includes('e') ? w + mx : w - mx);
        let nh = Math.max(4, corner.includes('s') ? h + my : h - my);
        if (keep && w > 0 && h > 0) { const k = Math.max(nw / w, nh / h); nw = w * k; nh = h * k; }
        const nx = corner.includes('e') ? x : x + w - nw;
        const ny = corner.includes('s') ? y : y + h - nh;
        annot.rect = [nx, ny, nw, nh];
        if (start.points) annot.points = start.points.map((list) => list.map(([px, py]) => [nx + ((px - x) * nw) / (w || 1), ny + ((py - y) * nh) / (h || 1)]));
        this.drawAnnots(annot.page);
      },
      end: () => { if (done) this.edit('resizeAnnot', [{ op: 'updateAnnot', annot: { ...annot, modified: isoNow() }, from: start.page }]); },
    });
  }

  // ── shapes set corner by corner

  addCorner(at, tool) {
    if (this.path && this.path.page !== at.page) this.dropPath();
    if (!this.path) {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      line.setAttribute('class', 'pdf-ghost');
      at.node.querySelector('.pdf-annots').append(line);
      const move = (event) => { const p = this.pageAt(event); if (p?.page === this.path?.page) this.drawPath([p.x, p.y]); };
      this.path = { page: at.page, tool, points: [], line, move };
      this.scroll.addEventListener('pointermove', move);
      this.ctx.hint?.('path');
    }
    const last = this.path.points[this.path.points.length - 1];
    if (!last || Math.hypot(last[0] - at.x, last[1] - at.y) > 2) this.path.points.push([at.x, at.y]);
    this.drawPath();
  }

  drawPath(next = null) { if (this.path) this.path.line.setAttribute('points', [...this.path.points, ...(next ? [next] : [])].map((p) => p.join(',')).join(' ')); }

  dropPath() {
    if (!this.path) return;
    this.scroll.removeEventListener('pointermove', this.path.move);
    this.path.line.remove();
    this.path = null;
  }

  endPath() {
    const { page, tool, points } = this.path;
    this.dropPath();
    if (points.length < (PATH_TOOLS[tool] === 'polygon' ? 3 : 2)) return undefined;
    const area = tool === 'measureArea'; const around = tool === 'measurePerimeter';
    return this.addAnnot({ type: PATH_TOOLS[tool], page, rect: boxOf(points), points: [points], color: this.toolColor[tool], width: area || around ? 1 : this.strokeWidth, ...(tool === 'cloud' ? { cloud: true } : {}), ...(area ? { measure: true, contents: this.areaText(points) } : {}), ...(around ? { measure: true, contents: this.lengthText(points) } : {}) });
  }

  /** Real lengths: how many units a point on the page stands for (a plan's scale). */
  get measureScale() { return this.ctx.measureScale?.() ?? { factor: 25.4 / 72, unit: 'mm' }; }
  lengthText(points) {
    let d = 0;
    for (let i = 1; i < points.length; i += 1) d += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    const { factor, unit } = this.measureScale;
    return `${neat(d * factor)} ${unit}`;
  }
  areaText(points) {
    let a = 0;
    points.forEach((p, i) => { const q = points[(i + 1) % points.length]; a += p[0] * q[1] - q[0] * p[1]; });
    const { factor, unit } = this.measureScale;
    return `${neat(Math.abs(a / 2) * factor * factor)} ${unit}²`;
  }

  // ── turning pages

  turn(dir) {
    const at = this.spread();
    const to = dir > 0 ? at[at.length - 1] + 1 : at[0] - 1;
    if (to < 0 || to >= this.pageCount) return false;
    this.scrollToPage(this.spread(to)[0], false);
    return true;
  }

  /** One page at a time: the wheel goes on to the next page at the end of this one. */
  turnAtEnd(event) {
    if (this.continuous || !event.deltaY) return;
    const s = this.scroll;
    const end = event.deltaY > 0 ? s.scrollTop + s.clientHeight >= s.scrollHeight - 2 : s.scrollTop <= 1;
    if (!end || performance.now() - (this.turned ?? 0) < 250) return;
    this.turned = performance.now();
    event.preventDefault();
    if (this.turn(event.deltaY > 0 ? 1 : -1) && event.deltaY < 0) s.scrollTop = s.scrollHeight;
  }

  // ── form design: fields pulled to another place or size

  dragField(event, el) {
    const f = this.fields.find((x) => x.name === el.dataset.fieldName);
    const w = f?.widgets.find((x) => String(x.id) === el.dataset.widget);
    if (!w) return;
    this.selectedWidget = String(w.id);
    if (this.selectedField !== f.name) { this.selectedField = f.name; this.ctx.refresh(this, 'selection'); for (const n of this.pagesEl.querySelectorAll('.pdf-field')) n.classList.toggle('selected', n.dataset.fieldName === f.name); }
    const box = el.getBoundingClientRect();
    const grow = event.clientX > box.right - 9 && event.clientY > box.bottom - 9;
    const [x, y, ww, hh] = w.rect;
    let rect = null;
    pointerDrag(event, {
      move: (dx, dy) => {
        const mx = dx / this.scale; const my = dy / this.scale;
        rect = grow ? [x, y, Math.max(6, ww + mx), Math.max(6, hh + my)] : [x + mx, y + my, ww, hh];
        el.style.left = `${rect[0] * this.scale}px`; el.style.top = `${rect[1] * this.scale}px`;
        el.style.width = `${rect[2] * this.scale}px`; el.style.height = `${rect[3] * this.scale}px`;
      },
      end: () => { if (rect) this.edit('moveField', [{ op: 'moveField', name: f.name, widget: w.id, page: w.page, rect }]); },
    });
  }


  async removeAnnot(annot) {
    if (this.selectedAnnot?.id === annot.id) this.selectedAnnot = null;
    await this.edit('removeAnnot', [{ op: 'removeAnnot', id: annot.id, page: annot.page, redraw: annot.type === 'image' }]);
  }

  redact(page, rects, look = {}) { return this.edit('redact', [{ op: 'redact', page, rects, ...look }]); }

  /** The marked areas lose what is under them. */
  async applyRedactions() {
    await this.loadAllAnnots();
    if (!this.allAnnots().some((a) => a.type === 'redact')) return false;
    return this.edit('redact', [{ op: 'applyRedactions' }]);
  }

  /** What a box drawn with `tool` does: a field, a link, a picture or signature put down, a digital signature. */
  async placeBox(tool, page, rect) {
    if (FIELD_TOOLS[tool]) return this.addField(FIELD_TOOLS[tool], page, rect);
    if (tool === 'link') return this.ctx.linkAt?.(this, page, rect);
    if (tool === 'addText') return this.ctx.newText?.(this, page, rect);
    if (tool === 'copyArea') { this.ctx.setTool?.(this, 'select'); return this.ctx.copyArea?.(this, page, rect); }
    if (tool === 'cropBox') return this.ctx.cropTo?.(this, page, rect);
    if (tool === 'sign') return this.ctx.signAt?.(this, { page, rect });
    if (tool === 'place') {
      const p = this.pending;
      if (!p) return undefined;
      this.pending = null;
      this.ctx.setTool?.(this, 'select');
      if (p.kind === 'image') return this.edit('addImage', [{ op: 'addImage', page, rect, data: p.data, kind: p.type }]);
      return this.addAnnot({ type: 'image', page, rect, image: p.data, contents: p.label ?? '', color: '#000000' });
    }
    return this.ctx.boxTool?.(this, tool, page, rect);
  }

  /** A picture (or a drawn signature) to put on the page: the next click or box places it. */
  placePicture(pending) {
    this.pending = pending;
    this.tool = 'place';
    this.el.dataset.tool = 'place';
    this.ctx.refresh(this, 'tool');
  }

  /** The text run `k` of page `page` becomes a text box to type in; Enter writes it into the page. */
  startTextEdit(page, k) {
    const it = this.texts.get(page)?.[k];
    const layer = this.pagesEl.children[page]?.querySelector('.pdf-form');
    if (!it || !layer) return;
    layer.querySelector('.pdf-text-edit')?.remove();
    const s = this.scale;
    const input = document.createElement('input');
    input.className = 'pdf-text-edit';
    input.value = it.str;
    input.spellcheck = Boolean(this.ctx.systemSpelling?.());
    input.style.cssText = `left:${it.x * s - 2}px;top:${it.y * s - 2}px;width:${Math.max(it.w * s + 40, 80)}px;height:${it.h * s + 4}px;font-size:${(it.size || it.h) * s * 0.9}px`;
    layer.append(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      input.remove();
      if (save && input.value !== it.str) this.editTextAt(page, k, input.value);
    };
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); finish(true); } if (event.key === 'Escape') { event.preventDefault(); finish(false); } });
    input.addEventListener('blur', () => finish(true));
  }

  editTextAt(page, k, value) {
    const it = this.texts.get(page)?.[k];
    if (!it) return undefined;
    return this.edit('editText', [{ op: 'editText', page, old: it.str, new: value, x: it.x, y: it.y, w: it.w, h: it.h, size: it.size }]);
  }

  async imagesOf(page) {
    if (!this.imageLists.has(page)) this.imageLists.set(page, await this.ctx.core('pdf.images', { id: this.doc.id, page }).catch(() => []));
    return this.imageLists.get(page);
  }

  /** The picture tool: a press picks a picture, pulling moves it, a corner sizes it (Shift: without keeping its shape). */
  dragImage(event, at) {
    const im = this.selectedImage?.page === at.page ? this.selectedImage : null;
    const [x, y, w, h] = im?.rect ?? [0, 0, 0, 0];
    if (!im || (!gripAt(this, at, im.rect) && (at.x < x || at.y < y || at.x > x + w || at.y > y + h))) { this.pickImage(at); return; }
    // A press without pulling picks again: another picture may lie under this one.
    pullFrame(this, event, at, im.rect, 'pdf-picture-sel', (rect) => { if (rect) this.moveImage(im, rect); else this.pickImage(at); });
  }

  async moveImage(im, rect, angle = 0) {
    const r = rect.map((v) => Math.round(v * 100) / 100);
    if (!(await this.edit('moveImage', [{ op: 'moveImage', page: im.page, name: im.name, from: im.rect, rect: r, angle }]))) return;
    const list = await this.imagesOf(im.page);
    const mid = [r[0] + r[2] / 2, r[1] + r[3] / 2];
    const off = (q) => Math.abs(q.rect[0] + q.rect[2] / 2 - mid[0]) + Math.abs(q.rect[1] + q.rect[3] / 2 - mid[1]);
    const now = list.filter((q) => q.name === im.name).sort((a, b) => off(a) - off(b))[0];
    this.selectedImage = now ? { page: im.page, ...now } : null;
    this.drawAnnots(im.page);
    this.ctx.refresh(this, 'selection');
  }

  /** The picture under the click (`small`: not one that covers the page, as a scan does). */
  async pickImage(at, small = false) {
    const list = await this.imagesOf(at.page);
    const old = this.selectedImage?.page;
    const hit = [...list].reverse().find((im) => at.x >= im.rect[0] && at.x <= im.rect[0] + im.rect[2] && at.y >= im.rect[1] && at.y <= im.rect[1] + im.rect[3]);
    const p = this.doc.pages[at.page];
    this.selectedImage = hit && !(small && hit.rect[2] * hit.rect[3] > 0.85 * p.width * p.height) ? { page: at.page, ...hit } : null;
    if (old !== undefined && old !== at.page) this.drawAnnots(old);
    this.drawAnnots(at.page);
    this.ctx.refresh(this, 'selection');
  }

  /**
   * Signs with a certificate (pdf.sign args); the signed file is an addition to the old one.
   * fetchStamp(request): gets a time stamp in the web build; finish(id): adds to the signed file.
   */
  async sign(args, { fetchStamp, finish } = {}) {
    const request = { id: this.doc.id, time: Math.floor(Date.now() / 1000), tzOffset: -new Date().getTimezoneOffset(), seed: randomB64(), ...args };
    return this.inTurn(async () => {
      const doc = await this.step('sign', async () => {
        // The web build asks the time-stamp server itself: the core says what to send, then signs with the answer.
        const ask = request.timestampAsk ? await this.ctx.core('pdf.sign', request) : null;
        const signed = ask ? await this.ctx.core('pdf.sign', { ...request, timestampAsk: undefined, timestampReply: await fetchStamp(ask.timestampRequest) }) : await this.ctx.core('pdf.sign', request);
        // The certificates and their status go into the file too, when there are any to keep.
        return (finish && (await finish(this.doc.id).catch(() => null))?.doc) || signed;
      });
      this.afterChange(doc, null);
      return doc;
    });
  }

  /** Adds what the signatures' checks rest on to the file, so that they can be checked later without a network. */
  keepValidation(add) {
    return this.inTurn(async () => {
      let added = 0;
      const doc = await this.step('ltv', async () => { const out = await add(this.doc.id); added = out.added; return added ? out.doc : null; });
      if (doc) this.afterChange(doc, null);
      return added;
    });
  }

  /**
   * Handwriting to text: the pen strokes chosen with those written beside them, or all on the page, become
   * text in their place, as one undo step. → lines read; null: there are none.
   */
  async inkToText(annot = this.selectedAnnot) {
    const page = annot?.type === 'ink' ? annot.page : this.page;
    if (!this.annots.has(page)) await this.readAnnots(page);
    const inks = (this.annots.get(page) ?? []).filter((a) => a.type === 'ink' && !a.locked);
    if (!inks.length) return null;
    const strokes = inks.flatMap((a) => (a.points ?? []).map((points) => ({ a, color: a.color, width: a.width, points: points.map(([x, y]) => ({ x, y })) })));
    const chosen = annot?.type === 'ink' ? inkGroups(strokes).find((g) => g.strokes.some((s) => s.a.id === annot.id))?.strokes : strokes;
    const groups = await readInk(chosen ?? strokes);
    const taken = new Set(groups.flatMap((g) => g.strokes));
    // An annotation goes when all its strokes were read; one read in part keeps the others.
    const ops = inks.flatMap((a) => {
      const left = strokes.filter((s) => s.a === a && !taken.has(s));
      if (left.length === a.points.length) return [];
      return left.length ? [{ op: 'updateAnnot', annot: { ...a, points: left.map((s) => s.points.map((p) => [p.x, p.y])), modified: isoNow() } }] : [{ op: 'removeAnnot', id: a.id, page }];
    });
    if (!groups.length) return 0;
    const { width } = this.doc.pages[page];
    for (const g of groups) {
      const [w, h] = textRoom(g);
      const x = Math.max(0, g.box[0] - 2);
      ops.push({ op: 'addAnnot', annot: this.stampOf({ type: 'freeText', page, rect: [x, Math.max(0, g.box[1] - 2), Math.min(Math.max(w * 1.1 + 8, g.box[2] - g.box[0] + 4), Math.max(40, width - x)), h * 1.05 + 6], color: g.color ?? '#000000', contents: g.lines.join('\n'), fontSize: g.size }) });
    }
    if (inks.some((a) => a.id === this.selectedAnnot?.id)) this.selectedAnnot = null;
    if (!await this.edit('inkText', ops)) return 0;
    return groups.reduce((n, g) => n + g.lines.length, 0);
  }

  /** Text recognition on `pages`: an invisible text layer where a page is only a picture. */
  async recognize(pages, progress, lang = 'auto') {
    const ops = [];
    let skipped = 0;
    for (const [n, page] of pages.entries()) {
      progress?.(n, pages.length);
      const r = await this.ctx.core('pdf.ocr', { id: this.doc.id, page, lang });
      if (r.skipped || !r.words.length) { skipped += 1; continue; }
      ops.push({ op: 'textLayer', page, words: r.words });
    }
    if (ops.length) await this.edit('ocr', ops);
    return { done: ops.length, skipped, words: ops.reduce((n, o) => n + o.words.length, 0) };
  }

  setChanges(changes) {
    this.changes = changes;
    for (const [i] of this.rendered) this.drawAnnots(i);
    this.ctx.refresh(this, 'found');
  }

  /** Goes back (or forward again) to a kept state; the one left joins the other stack. */
  travel(from, to) {
    return this.inTurn(async () => {
      const step = from.pop();
      if (!step) return;
      const { id } = this.doc;
      const now = (await this.ctx.core('pdf.snapshot', { id })).snapshot;
      const doc = await this.ctx.core('pdf.restore', { id, snapshot: step.snapshot });
      this.ctx.core('pdf.snapshotDrop', { id, snapshots: [step.snapshot] }).catch(() => {});
      to.push({ label: step.label, snapshot: now });
      this.selectedAnnot = null;
      this.afterChange(doc, null);
    });
  }

  undo() { return this.travel(this.undoStack, this.redoStack); }
  redo() { return this.travel(this.redoStack, this.undoStack); }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }

  // ───────────────────────── search, text, files

  async search(query, opts = {}) {
    this.found = query ? await this.ctx.core('pdf.search', { id: this.doc.id, query, matchCase: Boolean(opts.caseSensitive), wholeWord: Boolean(opts.wholeWord), regex: Boolean(opts.regex) }) : [];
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

  /** Whether a drawing or a note is picked: copy, cut and duplicate are about it. */
  pickedHere() { return Boolean(this.shapes || this.selectedAnnot); }
  /** The drawings, the note or the text picked, to the clipboard. */
  async copy(cut = false) {
    if (this.selectedText() || !this.pickedHere()) { document.execCommand('copy'); return; }
    try { this.focus(); await copyPicked(this, cut); } catch (error) { this.ctx.showError?.(error); }
  }
  async paste(at = null) { try { this.focus(); return await pasteFromSystem(this, at); } catch (error) { this.ctx.showError?.(error); return false; } }
  async duplicate() { try { this.focus(); return await duplicatePicked(this); } catch (error) { this.ctx.showError?.(error); return false; } }

  async bytes(format = 'pdf') {
    if (format === 'txt') {
      const pages = await this.ctx.core('pdf.toText', { id: this.doc.id });
      return btoa(unescape(encodeURIComponent(pages.join('\n\f\n'))));
    }
    // Password protection and the compact form apply to the saved file; undo keeps plain snapshots.
    // A signed file is saved as it is (rewriting it would break the signatures).
    const signed = (this.doc.signatures ?? 0) > 0;
    if (!this.protection && !(this.compact && !signed)) return this.ctx.core('pdf.bytes', { id: this.doc.id });
    return this.ctx.core('pdf.save', { id: this.doc.id, protect: this.protection ?? undefined, compact: this.compact && !signed && !this.protection, seed: randomB64() });
  }

  /** A page as a PNG data URL (for "export as picture"). */
  async pagePng(i, scale = 2) {
    const out = await this.ctx.core('pdf.render', { id: this.doc.id, page: i, scale, annots: true });
    return out.png;
  }

  focus() { this.scroll.focus({ preventScroll: true }); }
  /** The window or a panel changed size, or the tab came to the front. */
  layout() { if (this.fit) this.applyFit(); this.drawNear(); this.split?.layout(); }

  destroy() {
    this.observer.disconnect();
    this.resizeObserver.disconnect();
    for (const kind of ['copy', 'cut', 'paste']) document.removeEventListener(kind, this.onClipboard);
    clearTimeout(this.drawTimer);
    this.split?.close();
    this.closed = true;
    this.ctx.core('pdf.close', { id: this.doc.id }).catch(() => {});
    this.el.remove();
  }
}

// ───────────────────────── helpers

/** Whether an annotation shows on the page (answers and states belong to the note they are about). */
export const onPage = (a) => !a.hidden && (!a.replyTo || a.group) && !a.state;

const isoNow = () => { const d = new Date(); const o = -d.getTimezoneOffset(); const p = (n) => String(n).padStart(2, '0'); return `${new Date(d.getTime() + o * 60000).toISOString().slice(0, 19)}${o < 0 ? '-' : '+'}${p(Math.floor(Math.abs(o) / 60))}:${p(Math.abs(o) % 60)}`; };
const neat = (v) => (v >= 100 ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
const boxOf = (points) => { const xs = points.map((p) => p[0]); const ys = points.map((p) => p[1]); const x = Math.min(...xs); const y = Math.min(...ys); return [x, y, Math.max(1, Math.max(...xs) - x), Math.max(1, Math.max(...ys) - y)]; };

/** An annotation moved by (dx, dy) points. */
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
