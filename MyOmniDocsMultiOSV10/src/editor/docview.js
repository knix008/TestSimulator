// One open document on screen: the pages (paper with margins, header, footer, page number,
// watermark) and, over them, the text that flows from page to page. The text is one editable
// element (the body) plus one for the notes; a block that would cross the bottom margin starts on
// the next page (its top margin grows: the pushes, kept in a style sheet of their own so they never
// reach the saved HTML). In a section of columns the blocks are as wide as a column and one that
// does not fit goes to the top of the next column (its top margin below zero, its side margins put
// it in its column); a column break starts the next column, and above a continuous section break
// the columns end even. Headers and footers are edited in place (double-click on one).
//
//   .doc-scroll > .doc-zoom > .page-stack > .sheets (paper) + .flow (.doc-body, .doc-notes)
//
// Sizes: the page is in millimetres, text sizes in points, the screen in CSS pixels (96 dpi). The
// zoom is a transform, so every measurement here is in unzoomed pixels.
import { escapeHtml } from '../ui/dom.js';
import { tableEdgeAt, dragTableEdge } from './tableresize.js';
import { movable, dragPicture, placementOf, OBJECT_SELECTOR } from './placement.js';
import { dragIntoText, dragTable } from './objectmove.js';
import { caretCell, cellBlock, markCells } from './tables.js';
import { icon } from '../icons.js';
import { layoutTabs } from './tabs.js';
import { styleSheetOf } from './styles.js';
import { wordLine, fitTextLines } from './format.js';
import { paintShape, paintShapes } from './shapes.js';

export const MM = 96 / 25.4;
export const PT = 96 / 72;
export const PAGE_GAP = 24;
/** The handles round a selected picture or shape: corners and sides (compass points). */
export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const MIN_SIDE = 12;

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

/** A page setup (mm, the core's model) in px. */
export function geometry(page = {}) {
  return {
    width: (page.width || 210) * MM,
    height: (page.height || 297) * MM,
    top: (page.marginTop ?? 25.4) * MM,
    bottom: (page.marginBottom ?? 25.4) * MM,
    left: (page.marginLeft ?? 25.4) * MM,
    right: (page.marginRight ?? 25.4) * MM,
    header: (page.headerDistance ?? 12.7) * MM,
    footer: (page.footerDistance ?? 12.7) * MM,
    x: 0,
    inset: { left: 0, right: 0 },
  };
}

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
    this.parts = { header: '', footer: '', firstHeader: '', firstFooter: '', evenHeader: '', evenFooter: '' };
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
        <button type="button" class="table-move-handle" tabindex="-1" hidden>${icon('moveHandle')}</button>
        <div class="object-frame" hidden>${HANDLES.map((h) => `<span class="object-handle" data-handle="${h}"></span>`).join('')}</div>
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
    // A table is moved by the handle at its top-left corner (shown while the pointer is over the table).
    this.tableHandle = this.el.querySelector('.table-move-handle');
    this.tableHandle.title = hooks.text?.('tableMove') ?? '';
    this.handleTable = null;
    this.pushStyle = document.createElement('style');
    this.pushStyle.dataset.pushes = String(pushStyleId += 1);
    this.pushKey = `p${pushStyleId}-`;
    document.head.appendChild(this.pushStyle);
    // The document's changed styles (Modify style), scoped to this view's pages.
    this.styleSheet = document.createElement('style');
    this.styleSheet.dataset.docStyles = String(pushStyleId);
    document.head.appendChild(this.styleSheet);
    this.layoutQueued = false;
    this.wire();
    this.resizeObserver = new ResizeObserver(() => this.queueLayout());
    this.resizeObserver.observe(this.body);
    this.resizeObserver.observe(this.notes);
  }

  destroy() {
    this.resizeObserver.disconnect();
    this.pushStyle.remove();
    this.styleSheet.remove();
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
    this.parts = { header: parts.header || '', footer: parts.footer || '', firstHeader: parts.firstHeader || '', firstFooter: parts.firstFooter || '', evenHeader: parts.evenHeader || '', evenFooter: parts.evenFooter || '' };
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
  /**
   * Which header or footer page `index` (0-based) shows: 'header' / 'footer', or the first page's own
   * ('firstHeader'…), or with odd and even pages different, the even pages' own ('evenHeader'…) —
   * even by the page's printed number, as in Word.
   */
  partFor(index, kind) {
    const doc = this.doc ?? {};
    const cap = kind === 'header' ? 'Header' : 'Footer';
    if (index === 0 && doc.differentFirst) return `first${cap}`;
    const number = (doc.page?.startNumber || 1) + index;
    if (doc.differentOddEven && number % 2 === 0) return `even${cap}`;
    return kind;
  }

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
    markCells(this.body, null);
    this.parts = { header: step.header, footer: step.footer, firstHeader: step.firstHeader, firstFooter: step.firstFooter, evenHeader: step.evenHeader ?? '', evenFooter: step.evenFooter ?? '' };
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
    // Lines as Word sets them in this font (a third taller in an East Asian one): format.js WORD_LINES.
    this.stack.style.setProperty('--font-line', String(wordLine(font)));
    this.stack.style.setProperty('--page-color', look.pageColor || '#ffffff');
    this.stack.classList.toggle('line-numbers', Boolean(look.lineNumbers));
    // Hyphenation follows the language of the document (the browser's dictionaries).
    this.stack.classList.toggle('hyphenate', Boolean(look.hyphenate));
    this.stack.lang = this.doc?.meta?.language || document.documentElement.lang || 'en';
    this.stack.dataset.columns = String(this.doc?.page?.columns ?? 1);
    this.stack.dataset.styles = this.pushKey;
    this.styleSheet.textContent = styleSheetOf(this.doc?.styles, this.pushKey);
  }

  // ───────────────────────── sections
  //
  // A section break (<hr class="section-break" data-section="{…}">) carries the page setup of the
  // section that ends there; the last section's is the document's own (doc.page). Each section's
  // pages have its paper and margins; pages of different widths are centred on one another.

  /** The page setup of every section, in order. */
  sectionSetups() {
    const out = [];
    for (const hr of this.body.querySelectorAll(':scope > hr.section-break')) {
      let setup = null;
      try { setup = JSON.parse(hr.dataset.section || 'null'); } catch { setup = null; }
      out.push(setup && typeof setup === 'object' ? setup : { ...(this.doc?.page ?? {}) });
    }
    out.push(this.doc?.page ?? {});
    return out;
  }

  /** The section (0-based) a node of the body belongs to; notes belong to the last. */
  sectionOf(node) {
    let el = node?.nodeType === 1 ? node : node?.parentElement;
    if (!el || !this.body.contains(el)) return this.body.querySelectorAll(':scope > hr.section-break').length;
    while (el.parentElement && el.parentElement !== this.body) el = el.parentElement;
    if (el === this.body) return 0;
    let index = 0;
    for (let prev = el.previousElementSibling; prev; prev = prev.previousElementSibling) if (prev.matches('hr.section-break')) index += 1;
    return index;
  }

  /** The section break that ends section `index` (null: the last section, the document's own). */
  sectionBreak(index) {
    return this.body.querySelectorAll(':scope > hr.section-break')[index] ?? null;
  }

  /**
   * The section that holds the caret. While the focus is elsewhere (the right panel), the one the
   * caret was last in; with no caret yet, the one at the top of the view.
   */
  caretSection() {
    const sel = globalThis.getSelection?.();
    const count = this.body.querySelectorAll(':scope > hr.section-break').length;
    if (sel?.rangeCount && this.body.contains(sel.anchorNode)) this.lastSection = this.sectionOf(sel.anchorNode);
    else if (this.lastSection === undefined) return Math.min(count, this.boxes?.[this.pageAtY(this.el.scrollTop / this.zoom)]?.section ?? 0);
    return Math.min(count, this.lastSection);
  }

  /**
   * A page's size and margins in px. `index`: that page; none: the section that holds the caret.
   * `x` is the page's left edge in the page stack; `inset` how far its text area is in from the
   * flow (the text column every section shares).
   */
  pageSize(index) {
    if (index !== undefined && this.boxes?.[index]) return this.boxes[index].p;
    const section = index === undefined && this.doc ? this.caretSection() : 0;
    return this.sectionGeometry?.[section] ?? geometry(this.doc?.page ?? {});
  }

  applySize() {
    const p = this.pageSize();
    const lastBox = this.boxes?.[this.boxes.length - 1];
    const width = this.view === 'web' ? Math.max(320, this.el.clientWidth / this.zoom - 48) : (this.stackWidth || p.width);
    const height = this.view === 'web' ? this.flow.offsetHeight + 96 : lastBox ? lastBox.top + lastBox.p.height : p.height;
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
    // Lines as tall as Word makes them in the fonts of each paragraph's text.
    fitTextLines(this.el);
    // Stars, hearts …: their outline drawn behind their text.
    paintShapes(this.el);
    this.notesWrap.hidden = !this.notes.children.length;
    for (const el of this.flow.querySelectorAll('[data-push]')) el.removeAttribute('data-push');
    for (const el of this.body.querySelectorAll(':scope > [data-sect]')) el.removeAttribute('data-sect');
    this.pushStyle.textContent = '';
    if (this.view === 'web') {
      this.flow.style.left = '24px';
      this.flow.style.top = '48px';
      this.flow.style.width = `calc(100% - 48px)`;
      this.pages = 1;
      this.boxes = [];
      this.sectionGeometry = null;
      this.stackWidth = 0;
      this.sheets.innerHTML = '';
      this.layoutTabs();
      this.applySize();
      this.hooks.onLayout?.({ pages: 1 });
      return;
    }
    // Sections side by side: the widest paper sets the stack's width; the flow spans every
    // section's text area and each section's blocks are brought in to their own margins.
    const geo = this.sectionSetups().map(geometry);
    const stackWidth = Math.max(...geo.map((g) => g.width));
    for (const g of geo) g.x = (stackWidth - g.width) / 2;
    const flowLeft = Math.min(...geo.map((g) => g.x + g.left));
    const flowRight = Math.max(...geo.map((g) => g.x + g.width - g.right));
    for (const g of geo) g.inset = { left: g.x + g.left - flowLeft, right: flowRight - (g.x + g.width - g.right) };
    this.sectionGeometry = geo;
    this.stackWidth = stackWidth;
    const flowTop = geo[0].top;
    this.flowTop = flowTop;
    this.flow.style.left = `${flowLeft}px`;
    this.flow.style.top = `${flowTop}px`;
    this.flow.style.width = `${flowRight - flowLeft}px`;
    // Columns: each section's column count, width and gap (px); a continuous section goes on on the
    // page of the one before it.
    const setups = this.sectionSetups();
    const flowW = flowRight - flowLeft;
    const cols = setups.map((s, i) => {
      const n = Math.max(1, Math.min(6, Math.round(Number(s?.columns) || 1)));
      const area = geo[i].width - geo[i].left - geo[i].right;
      const gap = Math.max(0, Number(s?.columnGap ?? 12.7)) * MM;
      return { n, gap, w: n > 1 ? Math.max(24, (area - gap * (n - 1)) / n) : area };
    });
    const continuous = setups.map((s, i) => i > 0 && Boolean(s?.continuous));
    let sectRules = '';
    const pushes = new Map();
    let count = 0;
    const keyOf = (el) => {
      let key = el.getAttribute('data-push');
      if (!key) { count += 1; key = `${this.pushKey}${count}`; el.setAttribute('data-push', key); }
      return key;
    };
    const setPush = (el, props) => { const key = keyOf(el); pushes.set(key, { ...(pushes.get(key) ?? {}), ...props }); };
    const px = (v) => `${Math.round(v * 100) / 100}px !important;`;
    const flush = () => {
      let css = sectRules;
      for (const [key, s] of pushes) {
        css += `[data-push="${key}"] { ${s.mt !== undefined ? `margin-top: ${px(s.mt)} ` : ''}${s.ml !== undefined ? `margin-left: ${px(s.ml)} ` : ''}${s.mr !== undefined ? `margin-right: ${px(s.mr)} ` : ''}${s.w !== undefined ? `width: ${px(s.w)} max-width: ${px(s.w)} ` : ''}}\n`;
      }
      this.pushStyle.textContent = css;
    };
    const multiSection = cols.some((c) => c.n > 1);
    if (geo.length > 1) {
      let section = 0;
      let n = 0;
      const own = [];
      for (const el of this.body.children) {
        const g = geo[section];
        if ((g.inset.left > 0.01 || g.inset.right > 0.01) && cols[section].n < 2) {
          const cs = getComputedStyle(el);
          own.push([el, (parseFloat(cs.marginLeft) || 0) + g.inset.left, (parseFloat(cs.marginRight) || 0) + g.inset.right]);
        }
        if (el.matches('hr.section-break')) section += 1;
      }
      for (const [el, left, right] of own) {
        n += 1;
        const key = `${this.pushKey}s${n}`;
        el.setAttribute('data-sect', key);
        sectRules += `[data-sect="${key}"] { margin-left: ${left}px !important; margin-right: ${right}px !important; }\n`;
      }
      this.pushStyle.textContent = sectRules;
    }
    this.layoutTabs([this.body, this.notes]);
    const list = this.blocks().filter((el) => el.isConnected && el.offsetParent !== null);
    const sectionOfBlock = (el) => (this.body.contains(el) ? this.sectionOf(el) : geo.length - 1);
    // A block in a section of columns: as wide as a column, in column `c`.
    const base = new Map();
    const inColumns = (el, section) => cols[section].n > 1 && this.body.contains(el);
    const placeColumn = (el, section, c) => {
      const { w, gap } = cols[section];
      const x = geo[section].inset.left + c * (w + gap);
      const b = base.get(el);
      if (el.tagName === 'TABLE') setPush(el, { ml: x, mr: flowW - x - w, w });
      else setPush(el, { ml: b.ml + x, mr: b.mr + (flowW - x - w) });
    };
    if (multiSection) {
      for (const el of list) {
        const section = sectionOfBlock(el);
        if (!inColumns(el, section)) continue;
        const cs = getComputedStyle(el);
        base.set(el, { ml: parseFloat(cs.marginLeft) || 0, mr: parseFloat(cs.marginRight) || 0, mt: parseFloat(cs.marginTop) || 0, mb: parseFloat(cs.marginBottom) || 0 });
      }
      for (const el of base.keys()) placeColumn(el, sectionOfBlock(el), 0);
      flush();
    }
    // The pages, one after another: a page break or a new section starts a new page (a continuous
    // section goes on below the one before it); in a section of columns a block that does not fit
    // goes to the top of the next column, after the last one to the next page.
    const boxes = [{ top: 0, p: geo[0], section: 0 }];
    const addPage = (section) => {
      const prev = boxes[boxes.length - 1];
      boxes.push({ top: prev.top + prev.p.height + PAGE_GAP, p: geo[section], section });
      return boxes.length - 1;
    };
    const contentTop = (page) => boxes[page].top + boxes[page].p.top;
    const contentBottom = (page) => boxes[page].top + boxes[page].p.height - boxes[page].p.bottom;
    // Moves a block to `target` (its top margin grows, or shrinks below zero to go up a column).
    const moveTo = (el, top, target) => {
      const own = base.get(el)?.mt ?? (parseFloat(getComputedStyle(el).marginTop) || 0);
      const prev = el.previousElementSibling;
      const prevMargin = prev ? parseFloat(getComputedStyle(prev).marginBottom) || 0 : 0;
      let margin = (target >= top ? Math.max(own, prevMargin) : own) + (target - top);
      setPush(el, { mt: margin });
      flush();
      // Margins can collapse in ways the sum above misses: measure and correct.
      for (let k = 0; k < 3; k += 1) {
        const now = flowTop + topIn(el, this.flow);
        if (Math.abs(now - target) <= 0.5) break;
        margin += target - now;
        setPush(el, { mt: margin });
        flush();
      }
    };
    // Spreads the blocks first…end of a section's last page over its columns evenly (above a continuous
    // section break): the shortest column height that holds them all.
    const balance = (first, end, section, colTop) => {
      const { n } = cols[section];
      const items = list.slice(first, end);
      if (n < 2 || items.length < 2) return null;
      const adv = items.map((el, k) => {
        const b = base.get(el) ?? { mt: 0, mb: 0 };
        const next = items[k + 1] ? base.get(items[k + 1])?.mt ?? 0 : 0;
        return el.offsetHeight + Math.max(b.mb, next);
      });
      // (A column break still starts a column.)
      const forced = items.map((el, k) => k > 0 && items[k - 1].matches('hr.column-break'));
      const fits = (limit) => {
        let c = 0;
        let y = 0;
        const at = [];
        for (let k = 0; k < items.length; k += 1) {
          if ((y > 0 && y + items[k].offsetHeight > limit + 0.5) || forced[k]) { c += 1; y = 0; if (c >= n) return null; }
          at.push(c);
          y += adv[k];
        }
        return at;
      };
      let lo = Math.max(...items.map((el) => el.offsetHeight));
      let hi = adv.reduce((a, v) => a + v, 0);
      if (!fits(hi)) return null;
      while (hi - lo > 1) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
      const at = fits(hi);
      if (!at) return null;
      let bottom = colTop;
      // (The first keeps its place; the others flow, and each column's first goes up to its top.)
      items.forEach((el, k) => {
        placeColumn(el, section, at[k]);
        if (k > 0) pushes.get(el.getAttribute('data-push')).mt = undefined;
      });
      flush();
      items.forEach((el, k) => { if (k > 0 && at[k] !== at[k - 1]) moveTo(el, flowTop + topIn(el, this.flow), colTop); });
      for (const el of items) bottom = Math.max(bottom, flowTop + topIn(el, this.flow) + el.offsetHeight);
      return bottom;
    };
    let cur = 0;
    let curSection = 0;
    let col = 0;
    let colTop = contentTop(0);
    let pageFirst = 0;
    let sectionBottom = colTop;
    let forceNext = false;
    let forceColumn = false;
    let last = 0;
    // "Keep with next" (and every heading): the block goes to the next page with the one after it.
    const keeps = (el) => el.style?.breakAfter === 'avoid' || /^H[1-6]$/.test(el.tagName);
    for (let i = 0; i < list.length; i += 1) {
      const el = list[i];
      const section = sectionOfBlock(el);
      const multi = inColumns(el, section);
      // A continuous section after a section of columns: those columns end even.
      if (section !== curSection && continuous[section] && cols[curSection].n > 1) {
        const bottom = balance(pageFirst, i, curSection, colTop);
        if (bottom !== null) sectionBottom = bottom;
      }
      let top = flowTop + topIn(el, this.flow);
      const height = el.offsetHeight;
      // A block that ran over the end of a page: the text goes on on the pages after it.
      while (top >= boxes[cur].top + boxes[cur].p.height + PAGE_GAP / 2) {
        cur = cur + 1 < boxes.length ? cur + 1 : addPage(boxes[cur].section);
        col = 0;
        colTop = contentTop(cur);
        sectionBottom = colTop;
        pageFirst = i;
      }
      const contentHeight = boxes[cur].p.height - boxes[cur].p.top - boxes[cur].p.bottom;
      let span = height;
      if (keeps(el)) {
        let j = i;
        while (j + 1 < list.length && keeps(list[j])) j += 1;
        if (j > i) span = topIn(list[j], this.flow) + list[j].offsetHeight - topIn(el, this.flow);
        if (span > contentHeight) span = height;
      }
      const breakBefore = forceNext || el.style?.breakBefore === 'page' || el.style?.pageBreakBefore === 'always';
      const newPage = () => { cur = addPage(section); col = 0; colTop = contentTop(cur); sectionBottom = colTop; pageFirst = i; return colTop; };
      // The next column, or the next page after the last.
      const nextColumn = () => { if (col + 1 < cols[section].n) { col += 1; return colTop; } return newPage(); };
      let target = null;
      if (section !== curSection) {
        curSection = section;
        col = 0;
        pageFirst = i;
        if (continuous[section]) {
          // Below the tallest column of the section before (on this page while there is room).
          const startAt = Math.max(top, sectionBottom);
          colTop = startAt;
          if (startAt > contentBottom(cur) - 0.5) target = newPage();
          else if (startAt > top + 0.5) target = startAt;
        } else target = newPage();
      } else if (breakBefore && top > contentTop(cur) + 1) target = newPage();
      else if (multi && forceColumn) target = nextColumn();
      else if (top > contentBottom(cur) - 0.5) target = multi ? nextColumn() : newPage();
      else if (top + span > contentBottom(cur) + 0.5 && span <= contentHeight && top > colTop + 1) target = multi ? nextColumn() : newPage();
      if (multi && col > 0) placeColumn(el, section, col);
      if (target !== null && Math.abs(target - top) > 0.5) {
        moveTo(el, top, target);
        top = target;
      } else if (multi && col > 0) flush();
      last = Math.max(last, top + height);
      sectionBottom = Math.max(sectionBottom, top + height);
      forceNext = el.tagName === 'HR' && el.classList.contains('page-break') && !el.classList.contains('section-break');
      forceColumn = el.tagName === 'HR' && el.classList.contains('column-break');
      // A section break at the very end: the new section has a page of its own (unless it goes on).
      if (el.matches?.('hr.section-break') && i === list.length - 1 && !continuous[section + 1]) addPage(section + 1);
    }
    last = Math.max(last, flowTop + (multiSection ? 0 : this.flow.offsetHeight));
    while (last > boxes[boxes.length - 1].top + boxes[boxes.length - 1].p.height) addPage(boxes[boxes.length - 1].section);
    if (forceNext) addPage(boxes[boxes.length - 1].section);
    this.boxes = boxes;
    const pages = boxes.length;
    const changed = pages !== this.pages;
    this.pages = pages;
    this.drawSheets();
    this.layoutTabs([this.sheets]);
    this.applySize();
    if (changed || this.lastLayoutPages === undefined) this.hooks.onLayout?.({ pages });
    this.lastLayoutPages = pages;
  }

  /**
   * Brings the text after each tab to its stop (editor/tabs.js). Stops are measured from the text
   * area's left edge: the section's, a table cell's or a header's.
   */
  layoutTabs(roots = [this.body, this.notes, this.sheets]) {
    const z = this.zoom || 1;
    const geo = this.sectionGeometry;
    const flowLeft = this.flow.getBoundingClientRect().left;
    const originOf = (block) => {
      const cell = block.closest('td, th');
      if (cell) return cell.getBoundingClientRect().left + (parseFloat(getComputedStyle(cell).paddingLeft) || 0) * z;
      const part = block.closest('.sheet-part');
      if (part) return part.getBoundingClientRect().left;
      const section = geo ? geo[this.body.contains(block) ? this.sectionOf(block) : geo.length - 1] : null;
      return flowLeft + (section?.inset.left ?? 0) * z;
    };
    for (const root of roots) layoutTabs(root, originOf, z);
  }

  /** The page (0-based) at height `y` of the page stack. */
  pageAtY(y) {
    const boxes = this.boxes ?? [];
    let page = 0;
    for (let i = 0; i < boxes.length; i += 1) if (boxes[i].top <= y) page = i;
    return page;
  }

  /** Where an element of the text is, in the page stack. */
  yOf(el) {
    return (this.flowTop ?? this.pageSize().top) + topIn(el, this.flow);
  }

  /** The page (0-based) an element of the text is on. */
  pageOf(el) {
    return this.pageAtY(this.yOf(el));
  }

  /** The paper: one sheet per page with its header, footer, page number and watermark. */
  drawSheets() {
    const doc = this.doc;
    const look = doc.look ?? {};
    const name = this.hooks.name?.() ?? '';
    const start = doc.page?.startNumber || 1;
    const editing = this.editingPart;
    const sheets = [];
    for (let i = 0; i < this.pages; i += 1) {
      const box = this.boxes?.[i] ?? { top: 0, p: this.pageSize() };
      const p = box.p;
      const headerPart = this.partFor(i, 'header');
      const footerPart = this.partFor(i, 'footer');
      const fill = (html) => html.replace(/(<span[^>]*data-field="(\w+)"[^>]*>)[\s\S]*?(<\/span>)/g, (m, open, field, close) => `${open}${escapeHtml(fieldText(field, { page: start + i, pages: this.pages + start - 1, doc, name }))}${close}`);
      const border = look.pageBorder ? `<div class="sheet-border" style="border:${escapeHtml(look.pageBorder)}"></div>` : '';
      const watermark = look.watermark ? `<div class="sheet-watermark"><span>${escapeHtml(look.watermark)}</span></div>` : '';
      sheets.push(`<section class="sheet" data-page="${i}" style="top:${box.top}px;height:${p.height}px;left:${p.x ?? 0}px;width:${p.width}px">${border}${watermark}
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
    if (sel?.rangeCount && this.flow.contains(sel.anchorNode)) {
      const node = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
      if (node && node !== this.body) return Math.min(this.pages - 1, this.pageOf(node));
    }
    return Math.min(this.pages - 1, this.pageAtY(this.el.scrollTop / this.zoom));
  }

  /** Puts the caret at the start of the first block on page `index` (0-based). */
  caretToPage(index) {
    const block = [...this.blocks()].find((el) => el.offsetParent !== null && !el.matches('hr') && this.pageOf(el) >= index);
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
    this.el.scrollTo({ top: (this.boxes?.[index]?.top ?? 0) * this.zoom, behavior: 'smooth' });
  }

  /** Brings an element of the text into view. */
  reveal(el) {
    if (!el) return;
    const y = this.yOf(el) * this.zoom;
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

  /**
   * A picture behind the text under the pointer: the text above it takes the clicks, so it is
   * picked where no letter covers it (or anywhere on it once it is selected), as in Word.
   */
  behindAt(event) {
    const x = event.clientX;
    const y = event.clientY;
    const inside = (el) => { const r = el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
    const hits = [...this.body.querySelectorAll(':is(img, .shape, .math)[data-wrap="behind"]')].filter(inside);
    if (!hits.length) return null;
    if (hits.includes(this.object)) return this.object;
    const range = document.caretRangeFromPoint?.(x, y);
    const node = range?.startContainer;
    if (node?.nodeType === 3 && node.length) {
      const at = document.createRange();
      const i = Math.min(range.startOffset, node.length - 1);
      at.setStart(node, Math.max(0, i));
      at.setEnd(node, Math.max(0, i) + 1);
      if ([...at.getClientRects()].some((r) => x >= r.left - 1 && x <= r.right + 1 && y >= r.top && y <= r.bottom)) return null;
    }
    return hits[hits.length - 1];
  }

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
    this.frame.classList.toggle('small', rect.width < 30 || rect.height < 30);
  }

  /**
   * Drags a handle of the selected picture or shape: a corner changes both sides, a side handle
   * one. The opposite side stays where it is: one behind or in front of the text moves by as much
   * as it grows to the left or up. A picture's corners keep its proportions, a shape's are free
   * (Shift: the other way round); Alt: from the centre.
   */
  startResize(event, handle) {
    const el = this.object;
    if (!el || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = el.getBoundingClientRect();
    const z = this.zoom;
    const w0 = rect.width / z;
    const h0 = rect.height / z;
    const x0 = event.clientX;
    const y0 = event.clientY;
    const start = placementOf(el);
    const free = movable(el);
    const corner = handle.length === 2;
    const picture = el.tagName === 'IMG';
    const east = handle.includes('e');
    const west = handle.includes('w');
    const south = handle.includes('s');
    const north = handle.includes('n');
    let moved = false;
    document.documentElement.classList.add('resizing-object');
    document.documentElement.dataset.resize = handle;
    const move = (e) => {
      const dx = (e.clientX - x0) / z;
      const dy = (e.clientY - y0) / z;
      if (!moved && Math.hypot(dx, dy) * z < 2) return;
      moved = true;
      const twice = e.altKey && free ? 2 : 1;
      let w = east ? w0 + dx * twice : west ? w0 - dx * twice : w0;
      let h = south ? h0 + dy * twice : north ? h0 - dy * twice : h0;
      w = Math.max(MIN_SIDE, w);
      h = Math.max(el.dataset.shape === 'line' ? 1 : MIN_SIDE, h);
      if (corner && picture !== e.shiftKey && w0 > 0 && h0 > 0) {
        // Keep the proportions: the side dragged further decides.
        if (Math.abs(w / w0) > Math.abs(h / h0)) h = Math.max(MIN_SIDE, w * (h0 / w0)); else w = Math.max(MIN_SIDE, h * (w0 / h0));
      }
      el.style.width = `${(w / PT).toFixed(1)}pt`;
      el.style.height = `${(h / PT).toFixed(1)}pt`;
      if (el.classList.contains('shape')) { el.dataset.w = (w / PT).toFixed(1); el.dataset.h = (h / PT).toFixed(1); paintShape(el); }
      if (free) {
        // The side held still stays put (from the centre: the centre stays).
        const x = start.x + (twice === 2 ? (w0 - w) / 2 : west ? w0 - w : 0) / PT;
        const y = start.y + (twice === 2 ? (h0 - h) / 2 : north ? h0 - h : 0) / PT;
        el.dataset.x = String(Math.round(x * 100) / 100);
        el.dataset.y = String(Math.round(y * 100) / 100);
        el.style.left = `${el.dataset.x}pt`;
        el.style.top = `${el.dataset.y}pt`;
      }
      this.placeFrame();
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      document.documentElement.classList.remove('resizing-object');
      delete document.documentElement.dataset.resize;
      if (!moved) return;
      this.layout();
      this.placeFrame();
      this.hooks.onInput?.(this.body, 'resize');
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  /**
   * The width (px) a block at `el` has: the page's text column (the page less its margins), or a
   * narrower box it sits in (a cell, a text box).
   */
  textWidth(el) {
    const p = this.pageSize();
    let width = p.width - p.left - p.right - (p.inset?.left ?? 0) - (p.inset?.right ?? 0);
    const holder = el?.parentElement;
    if (holder && holder !== this.body && holder !== this.notes) {
      const cs = getComputedStyle(holder);
      const inner = holder.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      if (inner > 0) width = Math.min(width, inner);
    }
    return width;
  }

  /** Chooses the block of cells of `table` from cell `a` to cell `b`; the caret stays in `a`. */
  chooseCells(table, a, b) {
    const block = cellBlock(table, a, b);
    markCells(this.body, block.cells);
    const range = document.createRange();
    range.selectNodeContents(a.querySelector('p') ?? a);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return block;
  }

  /** After a press in `start`: as the pointer goes over other cells of its table, they are chosen. */
  dragCells(table, start) {
    let over = start;
    const move = (e) => {
      if (!(e.buttons & 1)) return;
      const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('td, th');
      if (!cell || cell.closest('table') !== table || cell === over) return;
      over = cell;
      document.documentElement.classList.add('choosing-cells');
      if (cell === start) { markCells(this.body, null); return; }
      this.chooseCells(table, start, cell);
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      if (!document.documentElement.classList.contains('choosing-cells')) return;
      document.documentElement.classList.remove('choosing-cells');
      if (over !== start) this.chooseCells(table, start, over);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  /** Moves the selected object behind or in front of the text by (dx, dy) pt (the arrow keys). */
  nudgeObject(dx, dy) {
    const el = this.object;
    if (!movable(el)) return false;
    const at = placementOf(el);
    el.dataset.x = String(Math.round((at.x + dx) * 100) / 100);
    el.dataset.y = String(Math.round((at.y + dy) * 100) / 100);
    el.style.left = `${el.dataset.x}pt`;
    el.style.top = `${el.dataset.y}pt`;
    this.placeFrame();
    return true;
  }

  // ───────────────────────── events

  wire() {
    const onInput = (event) => {
      const root = event.currentTarget;
      if (root === this.notes || root === this.body) this.renumberNotesSoon();
      this.queueLayout();
      this.hooks.onInput?.(root, event.inputType ?? 'input', event);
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
        const y = this.pointToStack(event).y;
        const page = this.pageAtY(y);
        const p = this.pageSize(page);
        const inPage = y - (this.boxes?.[page]?.top ?? 0);
        if (inPage < p.top) this.editPart(page, this.partFor(page, 'header'));
        else if (inPage > p.height - p.bottom) this.editPart(page, this.partFor(page, 'footer'));
      }
    });
    this.stack.addEventListener('pointerdown', (event) => {
      const handle = event.target.closest('.object-handle');
      if (handle) { this.startResize(event, handle.dataset.handle); return; }
      // The table's move handle: drag the table between the blocks (a click selects the whole table).
      if (event.target.closest('.table-move-handle') && this.handleTable?.isConnected) {
        if (event.button !== 0) return;
        const table = this.handleTable;
        this.selectObject(null);
        dragTable(event, table, () => { this.showTableHandle(null); this.layout(); this.hooks.onInput?.(this.body, 'move'); }, () => {
          const range = document.createRange();
          range.selectNode(table);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
        });
        return;
      }
      // A table's column or row border: drag it to resize.
      const edge = event.button === 0 ? tableEdgeAt(event, this.body) : null;
      if (edge) {
        dragTableEdge(event, edge, this, () => { this.layout(); this.hooks.onInput?.(this.body, 'table'); });
        return;
      }
      if (this.editingPart && !this.editingPart.el.contains(event.target)) { this.finishPartEdit(); }
      // Cells: a drag from one cell to another chooses the block of cells between them, and so
      // does Shift+click from the caret's cell (a new press lets them go).
      if (event.button === 0) {
        markCells(this.body, null);
        const cell = event.target.closest?.('td, th');
        if (cell && this.body.contains(cell) && !event.target.closest('img, .shape, .math')) {
          const table = cell.closest('table');
          const from = event.shiftKey ? caretCell(this.body) : null;
          if (from && from.table === table && from.cell !== cell) {
            event.preventDefault();
            this.chooseCells(table, from.cell, cell);
            return;
          }
          this.dragCells(table, cell);
        }
      }
      const object = event.target.closest?.('.doc-body img, .doc-notes img, .doc-body .shape, .doc-body .math, .sheet-part.editing img') ?? this.behindAt(event);
      this.selectObject(object ?? null);
      if (!object || event.button !== 0) return;
      // A picture, shape or equation behind or in front of the text moves freely with the mouse
      // (a text box is typed in: it is taken by its border).
      if (movable(object)) {
        if (!this.grabbable(object, event)) return;
        dragPicture(event, object, this.zoom, () => { this.layout(); this.hooks.onInput?.(this.body, 'move'); }, () => this.placeFrame());
        return;
      }
      // One in the text is dragged to another place in it (a caret shows where it goes). A text box
      // is typed in: it is taken by its border.
      if (this.body.contains(object) && this.grabbable(object, event)) {
        event.preventDefault();
        this.body.focus({ preventScroll: true });
        dragIntoText(event, object, this.body, () => { this.layout(); this.placeFrame(); this.hooks.onInput?.(this.body, 'move'); });
      }
    });
    // Over a table's border the pointer becomes a resize arrow; over a text box's border, a move arrow.
    this.body.addEventListener('pointermove', (event) => {
      if (event.buttons) return;
      const box = event.target.closest?.('.shape[data-shape="textbox"]');
      if (box) box.classList.toggle('grab-edge', this.grabbable(box, event));
      const edge = event.target.closest?.('table') ? tableEdgeAt(event, this.body) : null;
      this.body.classList.toggle('edge-col', edge?.kind === 'col');
      this.body.classList.toggle('edge-row', edge?.kind === 'row');
      this.body.classList.toggle('edge-corner', edge?.kind === 'corner');
    });
    // The table move handle follows the pointer from table to table.
    this.stack.addEventListener('pointermove', (event) => {
      if (event.buttons || event.target.closest('.table-move-handle')) return;
      const table = event.target.closest?.('table');
      if (table && this.body.contains(table) && !table.closest('.toc') && table.parentElement?.closest('table') == null) { this.showTableHandle(table); return; }
      if (this.handleTable && !this.near(this.handleTable, event, 24)) this.showTableHandle(null);
    });
    this.el.addEventListener('pointerleave', () => this.showTableHandle(null));
    this.body.addEventListener('input', () => this.showTableHandle(null));
    // Typing lets chosen cells go; Delete or Backspace empties them.
    this.body.addEventListener('keydown', (event) => {
      if (['Shift', 'Control', 'Alt', 'Meta', 'ContextMenu'].includes(event.key) || event.ctrlKey || event.metaKey) return;
      const chosen = [...this.body.querySelectorAll('.cell-selected')];
      if (!chosen.length) return;
      if ((event.key === 'Delete' || event.key === 'Backspace') && chosen.length > 1) {
        event.preventDefault();
        for (const cell of chosen) cell.innerHTML = '<p><br></p>';
        this.hooks.onInput?.(this.body, 'table');
        return;
      }
      markCells(this.body, null);
    });
    // Objects are moved by the editor's own drag (above), never the browser's.
    this.body.addEventListener('dragstart', (event) => { if (event.target.closest?.(OBJECT_SELECTOR)) event.preventDefault(); });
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

  /** Whether a press on `object` takes it (a text box only by its border: inside, it is typed in). */
  grabbable(object, event) {
    if (!object.matches('.shape[data-shape="textbox"]')) return true;
    const r = object.getBoundingClientRect();
    const edge = 6;
    return event.clientX - r.left < edge || r.right - event.clientX < edge || event.clientY - r.top < edge || r.bottom - event.clientY < edge;
  }

  /** Whether the pointer is within `pad` screen pixels of `el`. */
  near(el, event, pad) {
    const r = el.getBoundingClientRect();
    return event.clientX >= r.left - pad && event.clientX <= r.right + pad && event.clientY >= r.top - pad && event.clientY <= r.bottom + pad;
  }

  /** Shows the move handle at the top-left corner of `table` (null hides it). */
  showTableHandle(table) {
    this.handleTable = table;
    this.tableHandle.hidden = !table;
    if (!table) return;
    const rect = table.getBoundingClientRect();
    const stack = this.stack.getBoundingClientRect();
    const z = this.zoom;
    Object.assign(this.tableHandle.style, { left: `${(rect.left - stack.left) / z - 18}px`, top: `${(rect.top - stack.top) / z - 18}px` });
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
  for (const el of copy.querySelectorAll('[data-sect]')) el.removeAttribute('data-sect');
  for (const el of copy.querySelectorAll('span[data-tab]')) { el.removeAttribute('style'); el.removeAttribute('data-leader'); }
  for (const el of copy.querySelectorAll('[contenteditable]')) el.removeAttribute('contenteditable');
  for (const el of copy.querySelectorAll('.object-selected')) el.classList.remove('object-selected');
  for (const el of copy.querySelectorAll('.cell-selected')) el.classList.remove('cell-selected');
  for (const el of copy.querySelectorAll('li > input[type="checkbox"]')) el.setAttribute('disabled', '');
  for (const el of copy.querySelectorAll('[class=""]')) el.removeAttribute('class');
  for (const el of copy.querySelectorAll('a[title]')) el.removeAttribute('title');
  return copy.innerHTML;
}
