// One open document on screen: the pages (paper with margins, header, footer, page number,
// watermark) and, over them, the text that flows from page to page. The text is one editable
// element (the body) plus one for the notes; a block that would cross the bottom margin starts on
// the next page (its top margin grows: the pushes, kept in a style sheet of their own so they never
// reach the saved HTML). Headers and footers are edited in place (double-click on one).
//
//   .doc-scroll > .doc-zoom > .page-stack > .sheets (paper) + .flow (.doc-body, .doc-notes)
//
// Sizes: the page is in millimetres, text sizes in points, the screen in CSS pixels (96 dpi). The
// zoom is a transform, so every measurement here is in unzoomed pixels.
import { escapeHtml } from '../ui/dom.js';

export const MM = 96 / 25.4;
export const PT = 96 / 72;
export const PAGE_GAP = 24;

const FIELDS = ['page', 'pages', 'date', 'time', 'title', 'author', 'filename'];

/** The text a field shows (`page` and `pages` per sheet). */
export function fieldText(field, { page = 1, pages = 1, doc = null, name = '' } = {}) {
  const now = new Date();
  switch (field) {
    case 'page': return String(page);
    case 'pages': return String(pages);
    case 'date': return now.toLocaleDateString();
    case 'time': return now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    case 'title': return doc?.meta?.title || name;
    case 'author': return doc?.meta?.author ?? '';
    case 'filename': return name;
    default: return '';
  }
}

export { FIELDS };

let pushStyleId = 0;

export class DocView {
  /**
   * hooks: onInput(root), onSelection(), onLayout({ pages }), onObject(el|null), onHeaderEdit(part|null),
   *        name() → file name, settings() → app settings, onPaste(event, root), onDropFiles(files, range)
   */
  constructor(host, hooks) {
    this.hooks = hooks;
    this.doc = null;
    this.zoom = 1;
    this.view = 'print';
    this.pages = 1;
    this.parts = { header: '', footer: '', firstHeader: '', firstFooter: '' };
    this.editingPart = null;
    this.object = null;
    this.el = document.createElement('div');
    this.el.className = 'doc-scroll';
    this.el.innerHTML = `<div class="doc-zoom"><div class="page-stack">
        <div class="sheets" aria-hidden="false"></div>
        <div class="flow">
          <div class="doc-body" contenteditable="true" role="textbox" aria-multiline="true" spellcheck="true"></div>
          <div class="doc-notes-wrap" hidden><div class="notes-rule" contenteditable="false"></div><div class="doc-notes" contenteditable="true" spellcheck="true"></div></div>
        </div>
        <div class="object-frame" hidden><span class="object-handle" data-handle="se"></span><span class="object-handle" data-handle="e"></span><span class="object-handle" data-handle="s"></span></div>
      </div></div>`;
    host.appendChild(this.el);
    this.zoomBox = this.el.querySelector('.doc-zoom');
    this.stack = this.el.querySelector('.page-stack');
    this.sheets = this.el.querySelector('.sheets');
    this.flow = this.el.querySelector('.flow');
    this.body = this.el.querySelector('.doc-body');
    this.notesWrap = this.el.querySelector('.doc-notes-wrap');
    this.notes = this.el.querySelector('.doc-notes');
    this.frame = this.el.querySelector('.object-frame');
    this.pushStyle = document.createElement('style');
    this.pushStyle.dataset.pushes = String(pushStyleId += 1);
    this.pushKey = `p${pushStyleId}-`;
    document.head.appendChild(this.pushStyle);
    this.layoutQueued = false;
    this.wire();
    this.resizeObserver = new ResizeObserver(() => this.queueLayout());
    this.resizeObserver.observe(this.body);
    this.resizeObserver.observe(this.notes);
  }

  destroy() {
    this.resizeObserver.disconnect();
    this.pushStyle.remove();
    this.el.remove();
  }

  /** The editable roots by name (history keeps the caret per root). */
  roots() {
    const roots = { body: this.body, notes: this.notes };
    if (this.editingPart) roots[this.editingPart.part] = this.editingPart.el;
    return roots;
  }

  // ───────────────────────── loading and saving

  /** Shows `doc` (the core's model) with the editor's HTML `parts` (core toEditor). */
  load(doc, parts) {
    this.doc = doc;
    this.body.innerHTML = parts.body || '<p><br></p>';
    this.notes.innerHTML = parts.notes || '';
    this.parts = { header: parts.header || '', footer: parts.footer || '', firstHeader: parts.firstHeader || '', firstFooter: parts.firstFooter || '' };
    this.prepare(this.body);
    this.prepare(this.notes);
    this.renumberNotes();
    this.applyLook();
    this.layout();
  }

  /** Marks what must not be edited as text inside the editable roots. */
  prepare(root) {
    for (const el of root.querySelectorAll('.toc, .field, .math, .shape, sup.fn-ref')) el.contentEditable = 'false';
    for (const box of root.querySelectorAll('li > input[type="checkbox"]')) { box.disabled = false; box.contentEditable = 'false'; }
    for (const a of root.querySelectorAll('a[href]')) a.title = a.getAttribute('href');
  }

  /** The editor's HTML for the core (fromEditor): without the screen's helpers. */
  editorParts() {
    this.finishPartEdit();
    return { body: cleanHtml(this.body), notes: cleanHtml(this.notes), ...this.parts };
  }

  /** A state for the undo history. */
  snapshot(selection) {
    return {
      body: this.body.innerHTML,
      notes: this.notes.innerHTML,
      ...this.parts,
      settings: JSON.stringify(settingsOf(this.doc)),
      selection,
    };
  }

  restore(step) {
    this.body.innerHTML = step.body;
    this.notes.innerHTML = step.notes;
    this.parts = { header: step.header, footer: step.footer, firstHeader: step.firstHeader, firstFooter: step.firstFooter };
    Object.assign(this.doc, JSON.parse(step.settings));
    this.selectObject(null);
    this.applyLook();
    this.layout();
  }

  // ───────────────────────── look and size

  setZoom(zoom) {
    this.zoom = Math.min(5, Math.max(0.1, zoom));
    this.applySize();
  }

  setView(view) {
    this.view = view;
    this.el.classList.toggle('web-view', view === 'web');
    this.layout();
  }

  /** Page colour, watermark, border, the Normal font and size, line numbers. */
  applyLook() {
    const look = this.doc?.look ?? {};
    const font = look.font || this.hooks.settings?.().docFont || '';
    const size = look.fontSize || this.hooks.settings?.().docFontSize || 11;
    this.stack.style.setProperty('--doc-font', font ? `'${font.replace(/'/g, '')}', var(--doc-fallback)` : 'var(--doc-fallback)');
    this.stack.style.setProperty('--doc-size', `${size}pt`);
    this.stack.style.setProperty('--page-color', look.pageColor || '#ffffff');
    this.stack.classList.toggle('line-numbers', Boolean(look.lineNumbers));
    this.stack.dataset.columns = String(this.doc?.page?.columns ?? 1);
  }

  pageSize() {
    const page = this.doc?.page ?? {};
    return {
      width: (page.width || 210) * MM,
      height: (page.height || 297) * MM,
      top: (page.marginTop ?? 25.4) * MM,
      bottom: (page.marginBottom ?? 25.4) * MM,
      left: (page.marginLeft ?? 25.4) * MM,
      right: (page.marginRight ?? 25.4) * MM,
      header: (page.headerDistance ?? 12.7) * MM,
      footer: (page.footerDistance ?? 12.7) * MM,
    };
  }

  applySize() {
    const p = this.pageSize();
    const width = this.view === 'web' ? Math.max(320, this.el.clientWidth / this.zoom - 48) : p.width;
    const height = this.view === 'web' ? this.flow.offsetHeight + 96 : this.pages * (p.height + PAGE_GAP) - PAGE_GAP;
    this.stack.style.width = `${width}px`;
    this.stack.style.height = `${height}px`;
    this.stack.style.transform = `scale(${this.zoom})`;
    this.zoomBox.style.width = `${width * this.zoom}px`;
    this.zoomBox.style.height = `${height * this.zoom}px`;
    if (this.object) this.placeFrame();
  }

  queueLayout() {
    if (this.layoutQueued) return;
    this.layoutQueued = true;
    requestAnimationFrame(() => { this.layoutQueued = false; if (this.el.isConnected && this.el.offsetParent !== null) this.layout(); });
  }

  // ───────────────────────── pages

  /** The blocks that can move to the next page, in order. */
  blocks() {
    const out = [];
    const add = (el) => {
      if (el.matches('ul, ol')) { for (const li of el.children) if (li.tagName === 'LI') out.push(li); return; }
      out.push(el);
    };
    for (const el of this.body.children) add(el);
    if (!this.notesWrap.hidden) { out.push(this.notesWrap.querySelector('.notes-rule')); for (const el of this.notes.children) out.push(el); }
    return out;
  }

  /** Lays the text out on pages and draws the paper. */
  layout() {
    if (!this.doc) return;
    const p = this.pageSize();
    this.notesWrap.hidden = !this.notes.children.length;
    for (const el of this.flow.querySelectorAll('[data-push]')) el.removeAttribute('data-push');
    this.pushStyle.textContent = '';
    if (this.view === 'web') {
      this.flow.style.left = '24px';
      this.flow.style.top = '48px';
      this.flow.style.width = `calc(100% - 48px)`;
      this.pages = 1;
      this.sheets.innerHTML = '';
      this.applySize();
      this.hooks.onLayout?.({ pages: 1 });
      return;
    }
    const contentWidth = p.width - p.left - p.right;
    const contentHeight = p.height - p.top - p.bottom;
    this.flow.style.left = `${p.left}px`;
    this.flow.style.top = `${p.top}px`;
    this.flow.style.width = `${contentWidth}px`;
    const pitch = p.height + PAGE_GAP;
    const contentTop = (page) => page * pitch + p.top;
    const contentBottom = (page) => page * pitch + p.height - p.bottom;
    let rules = '';
    let count = 0;
    let forceNext = false;
    let last = 0;
    for (const el of this.blocks()) {
      if (!el.isConnected || el.offsetParent === null) continue;
      let top = p.top + topIn(el, this.flow);
      const height = el.offsetHeight;
      const page = Math.max(0, Math.floor(top / pitch));
      const breakBefore = forceNext || el.style?.breakBefore === 'page' || el.style?.pageBreakBefore === 'always';
      let target = null;
      if (breakBefore && top > contentTop(page) + 1) target = contentTop(page + 1);
      else if (top > contentBottom(page) - 0.5) target = contentTop(page + 1);
      else if (top + height > contentBottom(page) + 0.5 && height <= contentHeight && top > contentTop(page) + 1) target = contentTop(page + 1);
      if (target !== null) {
        const own = parseFloat(getComputedStyle(el).marginTop) || 0;
        const prev = el.previousElementSibling;
        const prevMargin = prev ? parseFloat(getComputedStyle(prev).marginBottom) || 0 : 0;
        let margin = Math.max(own, prevMargin) + (target - top);
        count += 1;
        const key = `${this.pushKey}${count}`;
        el.setAttribute('data-push', key);
        rules += `[data-push="${key}"] { margin-top: ${margin}px !important; }\n`;
        this.pushStyle.textContent = rules;
        // Margins can collapse in ways the sum above misses: measure once and correct.
        const now = p.top + topIn(el, this.flow);
        if (Math.abs(now - target) > 0.5) {
          margin += target - now;
          rules = rules.replace(new RegExp(`\\[data-push="${key}"\\] \\{ margin-top: [^p]+px`), `[data-push="${key}"] { margin-top: ${margin}px`);
          this.pushStyle.textContent = rules;
        }
        top = target;
      }
      last = Math.max(last, top + height);
      forceNext = el.tagName === 'HR' && el.classList.contains('page-break');
    }
    last = Math.max(last, p.top + this.flow.offsetHeight);
    const pages = Math.max(1, Math.floor((last - 1) / pitch) + 1 + (forceNext ? 1 : 0));
    const changed = pages !== this.pages;
    this.pages = pages;
    this.drawSheets();
    this.applySize();
    if (changed || this.lastLayoutPages === undefined) this.hooks.onLayout?.({ pages });
    this.lastLayoutPages = pages;
  }

  /** The paper: one sheet per page with its header, footer, page number and watermark. */
  drawSheets() {
    const p = this.pageSize();
    const doc = this.doc;
    const look = doc.look ?? {};
    const name = this.hooks.name?.() ?? '';
    const start = doc.page?.startNumber || 1;
    const editing = this.editingPart;
    const sheets = [];
    for (let i = 0; i < this.pages; i += 1) {
      const first = i === 0 && doc.differentFirst;
      const headerPart = first ? 'firstHeader' : 'header';
      const footerPart = first ? 'firstFooter' : 'footer';
      const fill = (html) => html.replace(/(<span[^>]*data-field="(\w+)"[^>]*>)[\s\S]*?(<\/span>)/g, (m, open, field, close) => `${open}${escapeHtml(fieldText(field, { page: start + i, pages: this.pages + start - 1, doc, name }))}${close}`);
      const border = look.pageBorder ? `<div class="sheet-border" style="border:${escapeHtml(look.pageBorder)}"></div>` : '';
      const watermark = look.watermark ? `<div class="sheet-watermark"><span>${escapeHtml(look.watermark)}</span></div>` : '';
      sheets.push(`<section class="sheet" data-page="${i}" style="top:${i * (p.height + PAGE_GAP)}px;height:${p.height}px">${border}${watermark}
        <div class="sheet-part sheet-header ${this.parts[headerPart] ? '' : 'empty'}" data-part="${headerPart}" data-sheet="${i}" style="top:${p.header}px;left:${p.left}px;width:${p.width - p.left - p.right}px">${fill(this.parts[headerPart])}</div>
        <div class="sheet-part sheet-footer ${this.parts[footerPart] ? '' : 'empty'}" data-part="${footerPart}" data-sheet="${i}" style="bottom:${p.footer}px;left:${p.left}px;width:${p.width - p.left - p.right}px">${fill(this.parts[footerPart])}</div>
        <span class="sheet-number">${start + i}</span></section>`);
    }
    // A header being edited keeps its element (and the caret).
    const keep = editing?.el;
    this.sheets.innerHTML = sheets.join('');
    if (keep) {
      const slot = this.sheets.querySelector(`.sheet[data-page="${editing.sheet}"] [data-part="${editing.part}"]`);
      if (slot) slot.replaceWith(keep); else this.finishPartEdit();
    }
  }

  /** The page (0-based) that holds the caret, or the one at the top of the view. */
  currentPage() {
    const sel = globalThis.getSelection?.();
    const pitch = this.pageSize().height + PAGE_GAP;
    if (sel?.rangeCount && this.flow.contains(sel.anchorNode)) {
      const node = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
      if (node && node !== this.body) return Math.min(this.pages - 1, Math.floor((this.pageSize().top + topIn(node, this.flow)) / pitch));
    }
    return Math.min(this.pages - 1, Math.max(0, Math.floor(this.el.scrollTop / this.zoom / pitch)));
  }

  /** Puts the caret at the start of the first block on page `index` (0-based). */
  caretToPage(index) {
    const p = this.pageSize();
    const pitch = p.height + PAGE_GAP;
    const block = [...this.blocks()].find((el) => el.offsetParent !== null && !el.matches('hr') && Math.floor((p.top + topIn(el, this.flow)) / pitch) >= index);
    if (!block) return false;
    const range = document.createRange();
    range.selectNodeContents(block);
    range.collapse(true);
    const sel = globalThis.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  }

  scrollToPage(index) {
    const pitch = this.pageSize().height + PAGE_GAP;
    this.el.scrollTo({ top: index * pitch * this.zoom, behavior: 'smooth' });
  }

  /** Brings an element of the text into view. */
  reveal(el) {
    if (!el) return;
    const y = (this.pageSize().top + topIn(el, this.flow)) * this.zoom;
    if (this.view === 'web') { el.scrollIntoView({ block: 'center' }); return; }
    this.el.scrollTo({ top: Math.max(0, y - this.el.clientHeight / 3), behavior: 'smooth' });
  }

  // ───────────────────────── headers and footers

  /** Edits a header or footer in place: the part on that sheet becomes editable. */
  editPart(sheetIndex, part) {
    this.finishPartEdit();
    const el = this.sheets.querySelector(`.sheet[data-page="${sheetIndex}"] [data-part="${part}"]`);
    if (!el) return;
    if (!this.parts[part]) el.innerHTML = '<p><br></p>';
    el.contentEditable = 'true';
    el.classList.add('editing');
    el.classList.remove('empty');
    this.stack.classList.add('editing-part');
    this.editingPart = { el, part, sheet: sheetIndex };
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    this.hooks.onHeaderEdit?.(part);
  }

  /** Takes the edited header or footer back into the document. */
  finishPartEdit() {
    const editing = this.editingPart;
    if (!editing) return false;
    this.editingPart = null;
    const html = cleanHtml(editing.el);
    this.parts[editing.part] = /^<p>(<br>)?<\/p>$/.test(html.trim()) || !editing.el.textContent.trim() && !editing.el.querySelector('img, .field, .shape') ? '' : html;
    editing.el.contentEditable = 'false';
    this.stack.classList.remove('editing-part');
    this.drawSheets();
    this.hooks.onHeaderEdit?.(null);
    return true;
  }

  /** Called while a header is edited: the other sheets show the same text. */
  syncPart() {
    const editing = this.editingPart;
    if (!editing) return;
    this.parts[editing.part] = cleanHtml(editing.el);
  }

  // ───────────────────────── notes (footnotes and endnotes)

  /** Footnote marks are numbered 1, 2, 3 … and endnotes i, ii, iii … in the order they appear. */
  renumberNotes() {
    let foot = 0;
    let end = 0;
    const roman = (n) => ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx'][n - 1] ?? String(n);
    const labels = new Map();
    for (const ref of this.body.querySelectorAll('sup.fn-ref[data-note]')) {
      const endnote = ref.dataset.endnote === '1';
      const label = endnote ? roman(end += 1) : String(foot += 1);
      labels.set(ref.dataset.note, label);
      const a = ref.querySelector('a') ?? ref;
      if (a.textContent !== label) a.textContent = label;
      ref.contentEditable = 'false';
    }
    // Notes in the order of their marks; a note without a mark is dropped.
    const order = [...labels.keys()];
    const notes = [...this.notes.querySelectorAll(':scope > .note[data-note-body]')];
    for (const note of notes) {
      if (!labels.has(note.dataset.noteBody)) { note.remove(); continue; }
      note.dataset.label = labels.get(note.dataset.noteBody);
    }
    const sorted = [...this.notes.querySelectorAll(':scope > .note[data-note-body]')].sort((a, b) => order.indexOf(a.dataset.noteBody) - order.indexOf(b.dataset.noteBody));
    sorted.forEach((note, i) => { if (this.notes.children[i] !== note) this.notes.insertBefore(note, this.notes.children[i] ?? null); });
    this.notesWrap.hidden = !this.notes.children.length;
  }

  // ───────────────────────── pictures and shapes

  selectObject(el) {
    if (this.object === el) return;
    this.object?.classList.remove('object-selected');
    this.object = el;
    el?.classList.add('object-selected');
    this.frame.hidden = !el;
    if (el) this.placeFrame();
    this.hooks.onObject?.(el);
  }

  placeFrame() {
    const el = this.object;
    if (!el?.isConnected) { this.selectObject(null); return; }
    const rect = el.getBoundingClientRect();
    const stack = this.stack.getBoundingClientRect();
    const z = this.zoom;
    Object.assign(this.frame.style, { left: `${(rect.left - stack.left) / z}px`, top: `${(rect.top - stack.top) / z}px`, width: `${rect.width / z}px`, height: `${rect.height / z}px` });
  }

  /** Drags a corner of the selected picture or shape: the size changes (Shift: free ratio). */
  startResize(event, handle) {
    const el = this.object;
    if (!el) return;
    event.preventDefault();
    const rect = el.getBoundingClientRect();
    const w0 = rect.width / this.zoom;
    const h0 = rect.height / this.zoom;
    const x0 = event.clientX;
    const y0 = event.clientY;
    const keep = el.tagName === 'IMG';
    const move = (e) => {
      let w = handle === 's' ? w0 : Math.max(12, w0 + (e.clientX - x0) / this.zoom);
      let h = handle === 'e' ? h0 : Math.max(12, h0 + (e.clientY - y0) / this.zoom);
      if (keep && !e.shiftKey && handle === 'se') h = w * (h0 / w0);
      if (keep && !e.shiftKey && handle === 'e') h = w * (h0 / w0);
      if (keep && !e.shiftKey && handle === 's') w = h * (w0 / h0);
      el.style.width = `${(w / PT).toFixed(1)}pt`;
      el.style.height = `${(h / PT).toFixed(1)}pt`;
      if (el.classList.contains('shape')) { el.dataset.w = (w / PT).toFixed(1); el.dataset.h = (h / PT).toFixed(1); }
      this.placeFrame();
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      this.layout();
      this.hooks.onInput?.(this.body, 'resize');
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  // ───────────────────────── events

  wire() {
    const onInput = (event) => {
      const root = event.currentTarget;
      if (root === this.notes || root === this.body) this.renumberNotesSoon();
      this.queueLayout();
      this.hooks.onInput?.(root, event.inputType ?? 'input');
    };
    this.body.addEventListener('input', onInput);
    this.notes.addEventListener('input', onInput);
    this.sheets.addEventListener('input', () => { this.syncPart(); this.hooks.onInput?.(this.editingPart?.el, 'header'); });
    for (const root of [this.body, this.notes]) {
      root.addEventListener('paste', (event) => this.hooks.onPaste?.(event, root));
      root.addEventListener('drop', (event) => this.hooks.onDrop?.(event, root));
      root.addEventListener('beforeinput', (event) => this.hooks.onBeforeInput?.(event, root));
    }
    this.sheets.addEventListener('paste', (event) => this.hooks.onPaste?.(event, this.editingPart?.el));
    this.stack.addEventListener('dblclick', (event) => {
      const part = event.target.closest?.('.sheet-part');
      if (part && !part.isContentEditable) { this.editPart(Number(part.dataset.sheet), part.dataset.part); return; }
      // A double-click in the top or bottom margin of a page edits its header or footer.
      if (!event.target.closest?.('.doc-body, .doc-notes, .sheet-part.editing') && this.view === 'print') {
        const p = this.pageSize();
        const y = this.pointToStack(event).y;
        const pitch = p.height + PAGE_GAP;
        const page = Math.floor(y / pitch);
        const inPage = y - page * pitch;
        const first = page === 0 && this.doc.differentFirst;
        if (inPage < p.top) this.editPart(page, first ? 'firstHeader' : 'header');
        else if (inPage > p.height - p.bottom) this.editPart(page, first ? 'firstFooter' : 'footer');
      }
    });
    this.stack.addEventListener('pointerdown', (event) => {
      const handle = event.target.closest('.object-handle');
      if (handle) { this.startResize(event, handle.dataset.handle); return; }
      if (this.editingPart && !this.editingPart.el.contains(event.target)) { this.finishPartEdit(); }
      const object = event.target.closest?.('.doc-body img, .doc-notes img, .doc-body .shape, .doc-body .math, .sheet-part.editing img');
      this.selectObject(object ?? null);
    });
    // A tick in a check list.
    this.body.addEventListener('click', (event) => {
      const box = event.target.closest?.('li > input[type="checkbox"]');
      if (box) {
        const li = box.closest('li');
        li.dataset.checked = String(box.checked);
        if (box.checked) box.setAttribute('checked', ''); else box.removeAttribute('checked');
        this.hooks.onInput?.(this.body, 'check');
      }
      const link = event.target.closest?.('a[href]');
      if (link && (event.ctrlKey || event.metaKey)) { event.preventDefault(); this.hooks.onLink?.(link.getAttribute('href')); }
    });
    this.el.addEventListener('scroll', () => this.hooks.onScroll?.(), { passive: true });
    this.el.addEventListener('wheel', (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      this.hooks.onZoom?.(event.deltaY < 0 ? 1.1 : 1 / 1.1);
    }, { passive: false });
  }

  renumberNotesSoon() {
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => this.renumberNotes(), 150);
  }

  pointToStack(event) {
    const rect = this.stack.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / this.zoom, y: (event.clientY - rect.top) / this.zoom };
  }
}

/** The document's settings (everything but its text): kept in the undo steps. */
export function settingsOf(doc) {
  if (!doc) return {};
  const { blocks, header, footer, firstHeader, firstFooter, footnotes, endnotes, comments, ...rest } = doc;
  return rest;
}

/** The top of `el` inside `container` (layout pixels, the zoom left out). */
export function topIn(el, container) {
  let y = 0;
  let node = el;
  while (node && node !== container) {
    y += node.offsetTop;
    node = node.offsetParent;
    if (node && node !== container && !container.contains(node)) return y;
  }
  return y;
}

/** The HTML of an editable root without the screen's helpers (pushes, selection marks, editable flags). */
export function cleanHtml(root) {
  const copy = root.cloneNode(true);
  for (const el of copy.querySelectorAll('[data-push]')) el.removeAttribute('data-push');
  for (const el of copy.querySelectorAll('[contenteditable]')) el.removeAttribute('contenteditable');
  for (const el of copy.querySelectorAll('.object-selected')) el.classList.remove('object-selected');
  for (const el of copy.querySelectorAll('li > input[type="checkbox"]')) el.setAttribute('disabled', '');
  for (const el of copy.querySelectorAll('[class=""]')) el.removeAttribute('class');
  for (const el of copy.querySelectorAll('a[title]')) el.removeAttribute('title');
  return copy.innerHTML;
}
