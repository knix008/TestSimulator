// One open document on screen: the pages (paper with margins, header, footer, page number,
// watermark) and, over them, the text that flows from page to page. The text is one editable
// element (the body) plus one for the notes; what would cross the bottom margin goes on on the next
// page or in the next column: a whole block (its margins grow), or the lines of a paragraph and the
// rows of a table from where they no longer fit (editor/flowlayout.js; kept in a style sheet of its
// own, so it never reaches the saved HTML). A column break starts the next column, and above a
// continuous section break the columns end even. Headers and footers are edited in place
// (double-click on one).
//
//   .doc-scroll > .doc-zoom > .page-stack > .sheets (paper) + .flow (.doc-body, .doc-notes)
//       + .flow-under (the borders of split blocks, the lines between columns)
//
// Sizes: the page is in millimetres, text sizes in points, the screen in CSS pixels (96 dpi). The
// zoom is a transform, so every measurement here is in unzoomed pixels.
import { escapeHtml } from '../ui/dom.js';
import { tableEdgeAt, dragTableEdge } from './tableresize.js';
import { movable, dragPicture, placementOf, OBJECT_SELECTOR } from './placement.js';
import { dragIntoText, dragTable } from './objectmove.js';
import { caretCell, cellBlock, markCells } from './tables.js';
import { markColumns } from './tablestyles.js';
import { icon } from '../icons.js';
import { layoutTabs } from './tabs.js';
import { nextStyle, styleSheetOf } from './styles.js';
import { wordLine, fitTextLines, spacesSheet, standIns, standInSheet } from './format.js';
import { FIT, fitSpaces } from './linespaces.js';
import { EVEN, evenRuns } from './runlines.js';
import { JOIN, LIFT, joinBorders } from './joinborders.js';
import { trueWidths, WIDTH } from './truewidths.js';
import { trimCells } from './celltrim.js';
import { standInParts } from './tableflow.js';
import { paintShape, paintShapes } from './shapes.js';
import { flowLayout } from './flowlayout.js';
import { freshLines, touchLines, dropStale } from './linehints.js';
import { keepSelection, releaseLines, shown, unwrap, FRAG } from './fragments.js';
import { wirePointer } from './pointer.js';
import { settlePrompts } from './controls.js';
import { groupOf, hideAway, objectX, placeByPage, refreshLook, sideBySide, turnOf } from './picturelook.js';
import { enterText, fitGroup, groupHolding, growBox, leaveText, prepareDrawn, pressed, stepInto, typingIn } from './drawnedit.js';
import { flowBoxes, wholeBoxes } from './boxflow.js';
import { BOXED, boxLetters, dressStack, gridSvg, releaseVertical, unbox, verticalMargins, verticalPages } from './papers.js';
import { lockParts, unlockCopy, partMarks } from './master.js';
import { columnsOf, drawLineNumbers, masterOf, setMaster, ownParts, pageInfo, paperHtml, partName, partOf, partOn, setPart, isMarkOwner, markHtml, setMark } from './pagelook.js';
import { numberAll, numberText, leadLists } from './numbers.js';
import { releaseScaled, scaleLetters, SCALED, unscale } from './lettershape.js';

export const MM = 96 / 25.4;
export const PT = 96 / 72;
export const PAGE_GAP = 24;
/** The width of the draft view's style area (px), left of the text. */
export const DRAFT_STYLE_AREA = 110;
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

// (Browsers of the Chromium family pass ::selection on to the elements inside from version 131.)
document.documentElement.classList.toggle('selection-inherits', Number(/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0) >= 131);

/** A page setup (mm, the core's model) in px. */
export function geometry(page = {}) {
  const gutter = (page.x?.gutter || 0) * MM;
  const atTop = Boolean(page.x?.gutterTop);
  return {
    width: (page.width || 210) * MM,
    height: (page.height || 297) * MM,
    top: (page.marginTop ?? 25.4) * MM + (atTop ? gutter : 0),
    bottom: (page.marginBottom ?? 25.4) * MM,
    left: (page.marginLeft ?? 25.4) * MM + (atTop ? 0 : gutter),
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
        <div class="flow-under" aria-hidden="true"></div>
        <button type="button" class="table-move-handle" tabindex="-1" hidden>${icon('moveHandle')}</button>
        <div class="object-frame" hidden>${HANDLES.map((h) => `<span class="object-handle" data-handle="${h}"></span>`).join('')}</div>
      </div></div>`;
    host.appendChild(this.el);
    this.zoomBox = this.el.querySelector('.doc-zoom');
    this.stack = this.el.querySelector('.page-stack');
    this.sheets = this.el.querySelector('.sheets');
    this.flow = this.el.querySelector('.flow');
    this.under = this.el.querySelector('.flow-under');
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
    /** Spaces half a letter wide (LookX half_spaces): what each font's own lack of it. */
    this.fontSheet = document.createElement('style');
    this.fitSheet = document.createElement('style');
    document.head.appendChild(this.fitSheet);
    document.head.appendChild(this.fontSheet);
    this.spaceSheet = document.createElement('style');
    document.head.appendChild(this.spaceSheet);
    this.widthSheet = document.createElement('style');
    document.head.appendChild(this.widthSheet);
    this.layoutQueued = false;
    this.layoutCost = 0;
    this.typedAt = 0;
    this.wire();
    this.flow.addEventListener('compositionstart', () => { this.composing = true; });
    this.flow.addEventListener('compositionend', () => { this.composing = false; if (this.layoutAfterComposing) { this.layoutAfterComposing = false; this.queueLayout(); } });
    // (Pages laid out at this size already: the size the text got from that layout is no reason for another.)
    this.resizeObserver = new ResizeObserver(() => { if (this.laidSize !== this.textSize()) this.queueLayout(); });
    this.resizeObserver.observe(this.body);
    this.resizeObserver.observe(this.notes);
  }

  destroy() {
    this.resizeObserver.disconnect();
    this.pushStyle.remove();
    this.styleSheet.remove();
    this.spaceSheet.remove();
    this.widthSheet.remove();
    this.fontSheet.remove();
    this.fitSheet.remove();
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
    freshLines(this);
    this.lastBody = null;
    this.body.innerHTML = parts.body || '<p><br></p>';
    this.notes.innerHTML = parts.notes || '';
    this.parts = { header: parts.header || '', footer: parts.footer || '', firstHeader: parts.firstHeader || '', firstFooter: parts.firstFooter || '', evenHeader: parts.evenHeader || '', evenFooter: parts.evenFooter || '', own: { ...(parts.own ?? {}) } };
    this.prepare(this.body);
    this.prepare(this.notes);
    this.lockParts();
    this.renumberNotes();
    this.applyLook();
    this.layout();
  }

  /** Marks what must not be edited as text inside the editable roots. */
  prepare(root) {
    for (const el of root.querySelectorAll('.toc, .field, .math, .shape, sup.fn-ref')) el.contentEditable = 'false';
    prepareDrawn(root);
    for (const box of root.querySelectorAll('li > input[type="checkbox"]')) { box.disabled = false; box.contentEditable = 'false'; }
    for (const a of root.querySelectorAll('a[href]')) a.title = a.getAttribute('href');
    this.hooks.prepared?.(root, this);
    if (root === this.body) this.lockParts();
  }

  /** A master document's linked texts: locked, folded, named (editor/master.js). */
  lockParts() {
    lockParts(this.body, this.notes, { all: Boolean(this.hooks.whole) });
  }

  /** The editor's HTML for the core (fromEditor): without the screen's helpers. */
  /**
   * Which header or footer page `index` (0-based) shows: 'header' / 'footer', or the first page's own
   * ('firstHeader'…), or with odd and even pages different, the even pages' own ('evenHeader'…) —
   * even by the page's printed number, as in the DOCX layout.
   */
  partFor(index, kind) {
    const info = (this.info ?? pageInfo(this))[index];
    return info ? partName(this, info, kind) : kind;
  }

  /** The headers and footers section `s` has of its own: { name: html }. */
  ownParts(s) { return ownParts(this, s); }

  /** The number page `index` (0-based) has, and as its section writes it (iv, 가 …). */
  pageNumber(index) { return this.info?.[index]?.number ?? (this.sectionSetups()[0]?.startNumber || 1) + index; }
  pageLabel(index) { return this.info?.[index]?.label || String(this.pageNumber(index)); }

  editorParts() {
    this.finishPartEdit();
    return { body: cleanHtml(this.body, this.staleLines), notes: cleanHtml(this.notes), ...this.parts };
  }

  /** A state for the undo history. */
  snapshot(selection) {
    const body = plainHtml(this.body);
    if (this.lastBody !== null && this.lastBody !== body) touchLines(this);
    this.lastBody = body;
    return {
      body,
      notes: plainHtml(this.notes),
      ...this.parts,
      own: JSON.stringify(this.parts.own ?? {}),
      settings: JSON.stringify(settingsOf(this.doc)),
      selection,
    };
  }

  restore(step) {
    touchLines(this);
    this.lastBody = step.body;
    this.body.innerHTML = step.body;
    this.notes.innerHTML = step.notes;
    markCells(this.body, null);
    this.lockParts();
    this.parts = { header: step.header, footer: step.footer, firstHeader: step.firstHeader, firstFooter: step.firstFooter, evenHeader: step.evenHeader ?? '', evenFooter: step.evenFooter ?? '', own: JSON.parse(step.own || '{}') };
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
    // Draft: the text without pages (as the web view), but as wide as the page's text and with its breaks shown.
    this.el.classList.toggle('web-view', view === 'web' || view === 'draft');
    this.el.classList.toggle('draft-view', view === 'draft');
    this.layout();
  }

  /** Page colour, watermark, border, the Normal font and size, line numbers. */
  applyLook() {
    const look = this.doc?.look ?? {};
    const font = look.font || this.hooks.settings?.().docFont || '';
    const size = look.fontSize || this.hooks.settings?.().docFontSize || 11;
    this.stack.style.setProperty('--doc-font', font ? `'${font.replace(/'/g, '')}', ${standIns(font) || 'var(--doc-fallback)'}` : 'var(--doc-fallback)');
    this.stack.style.setProperty('--doc-size', `${size}pt`);
    // Lines as the DOCX layout sets them in this font (a third taller in an East Asian one): format.js WORD_LINES.
    this.stack.style.setProperty('--font-line', String(wordLine(font)));
    this.stack.style.setProperty('--page-color', (look.x?.backgroundPages !== 'first' && look.pageColor) || '#ffffff');
    // Hyphenation follows the language of the document (the browser's dictionaries).
    this.stack.classList.toggle('hyphenate', Boolean(look.hyphenate));
    this.stack.lang = this.doc?.meta?.language || document.documentElement.lang || 'en';
    this.stack.dataset.columns = String(this.doc?.page?.columns ?? 1);
    this.stack.dataset.styles = this.pushKey;
    // The line above the notes (Note shape): its length and its look.
    const notes = look.x?.notes ?? {};
    for (const [name, v] of [['above', notes.above], ['below', notes.below], ['between', notes.between]]) this.stack.style.setProperty(`--notes-${name}`, v > 0 ? `${v}pt` : '');
    this.stack.style.setProperty('--notes-rule-width', notes.ruleLength > 0 ? `${notes.ruleLength}%` : '');
    this.stack.style.setProperty('--notes-rule', notes.rule ? (notes.rule === 'none' ? '0 none' : notes.rule) : '');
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

  /** Whether the text stands on pages (print layout), not in one long column (web and draft). */
  get paged() { return this.view !== 'web' && this.view !== 'draft'; }

  /** The draft's column: as wide as the page's text, after the style area (px). */
  draftColumn() {
    const g = geometry(this.doc?.page ?? {});
    const area = this.hooks.settings?.().draftStyleArea ? DRAFT_STYLE_AREA : 0;
    return { left: 24 + area, width: Math.max(160, g.width - g.left - g.right) };
  }

  applySize() {
    const p = this.pageSize();
    const lastBox = this.boxes?.[this.boxes.length - 1];
    const column = this.view === 'draft' ? this.draftColumn() : null;
    const width = column ? Math.max(column.left + column.width + 24, this.el.clientWidth / this.zoom - 8) : this.view === 'web' ? Math.max(320, this.el.clientWidth / this.zoom - 48) : (this.stackWidth || p.width);
    const height = !this.paged ? this.flow.offsetHeight + 96 : lastBox ? lastBox.top + lastBox.p.height : p.height;
    this.stack.style.width = `${width}px`;
    this.stack.style.height = `${height}px`;
    this.stack.style.transform = `scale(${this.zoom})`;
    this.zoomBox.style.width = `${width * this.zoom}px`;
    this.zoomBox.style.height = `${height * this.zoom}px`;
    placeByPage(this);
    hideAway(this);
    if (this.object) this.placeFrame();
  }

  /** The size of the text and the notes, to tell whether they changed since the last layout. */
  textSize() { return [this.body, this.notes].map((el) => `${el.offsetWidth}x${el.offsetHeight}`).join(' '); }

  /** Lays the pages out unless nothing happened since they were (a long document takes a second). */
  layoutIfNeeded() {
    if (this.layoutQueued || !this.laidSize || this.laidSize !== this.textSize() || this.laidLook !== this.lookKey()) this.layout();
  }
  lookKey() { return [this.view, this.zoom, this.doc?.page, this.doc?.look, document.documentElement.lang].map((x) => (typeof x === 'object' ? JSON.stringify(x) : x)).join('|'); }

  queueLayout() {
    if (this.layoutQueued) return;
    this.layoutQueued = true;
    const asked = performance.now();
    const turn = () => requestAnimationFrame(() => {
      const now = performance.now();
      // A long document takes long to lay out: while someone types, the pages wait for a pause (3 s at most).
      if (this.layoutCost > 150 && now - this.typedAt < 300 && now - asked < 3000) { setTimeout(turn, 50); return; }
      this.layoutQueued = false;
      if (!this.el.isConnected || this.el.offsetParent === null) return;
      this.layout();
      this.layoutCost = performance.now() - now;
    });
    turn();
  }

  // ───────────────────────── pages

  /** The blocks of the text, in order (the items of a list one by one). */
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

  /** Takes the layout's spans out of the text (before a command changes it); the next layout puts them back. */
  releaseParts() {
    if (this.composing || !this.flow.querySelector(`[${FRAG}], [${BOXED}], [${SCALED}]`)) return;
    // (The browser would scroll to where the caret is without them: the layout puts the view back.)
    this.keptScroll ??= this.el.scrollTop;
    this.typedAt = 0;
    releaseLines(this);
    unboxText(this);
    releaseScaled(this);
    this.queueLayout();
  }

  /** Lays the text out on pages and draws the paper. */
  layout() {
    this.laidSize = null;
    this.layoutPages();
    if (!this.doc || this.layoutAfterComposing || !shown(this.stack)) return;
    this.laidSize = this.textSize();
    this.laidLook = this.lookKey();
  }

  layoutPages() {
    if (!this.doc) return;
    // (Nothing can be measured while the page is not shown, and each style read takes long: it is laid out when it is.)
    if (!shown(this.stack)) return;
    // While a letter is being composed (Korean, Japanese, Chinese) the text's nodes are left alone.
    if (this.composing && this.flow.querySelector(`[${FRAG}], [${BOXED}], [${SCALED}]`)) { this.layoutAfterComposing = true; return; }
    // What the last layout moved stands as it was again, or the borders and margins measured here would be the split tables' ones.
    for (const el of this.flow.querySelectorAll('[data-push]')) el.removeAttribute('data-push');
    this.pushStyle.textContent = '';
    // The numbers of headings and lists, and letters narrower or wider than their font.
    numberAll(this.body, this.doc.look?.x?.outline);
    leadLists(this.stack, this.body, this.doc.look?.x?.listsInText);
    // Fonts that are not on this computer: others of their kind.
    const scope = `.page-stack[data-styles="${this.pushKey}"]`;
    const fonts = standInSheet(this.stack, scope);
    if (this.fontSheet.textContent !== fonts) this.fontSheet.textContent = fonts;
    const spaces = this.doc.look?.x?.halfSpaces ? spacesSheet(this.stack, scope) : '';
    if (this.spaceSheet.textContent !== spaces) this.spaceSheet.textContent = spaces;
    trueWidths(this, [this.body, this.notes], scope);
    for (const root of [this.body, this.notes]) scaleLetters(this, root);
    // Lines as tall as the DOCX layout makes them in the fonts of each paragraph's text.
    fitTextLines(this.el);
    evenRuns(this.el);
    for (const root of [this.body, this.notes]) joinBorders(root);
    for (const root of [this.body, this.notes]) trimCells(root);
    // Spaces that may get narrower, paragraphs on one line.
    fitSpaces(this, scope);
    // Stars, hearts …: their outline drawn behind their text.
    paintShapes(this.el);
    prepareDrawn(this.flow);
    flowBoxes(this.flow);
    this.notesWrap.hidden = !this.notes.children.length;
    this.split = [];
    this.areas = null;
    markColumns(this.flow);
    // Manuscript paper and vertical writing (editor/papers.js).
    const paper = dressStack(this);
    const vertical = this.stack.classList.contains('vertical');
    if (!vertical) releaseVertical(this);
    if (!this.paged) {
      releaseLines(this);
      this.under.innerHTML = '';
      const column = this.view === 'draft' ? this.draftColumn() : null;
      this.flow.style.left = `${column ? column.left : 24}px`;
      this.flow.style.top = column ? '24px' : '48px';
      this.flow.style.width = column ? `${column.width}px` : `calc(100% - 48px)`;
      this.pages = 1;
      this.boxes = [];
      this.info = [];
      this.sectionGeometry = null;
      this.stackWidth = 0;
      this.sheets.innerHTML = '';
      this.layoutTabs();
      this.applySize();
      this.hooks.onLayout?.({ pages: 1 });
      return;
    }
    if (paper) boxLetters(this, [this.body, this.notes], paper, vertical);
    if (vertical) { this.layoutVertical(); return; }
    // Sections side by side: the widest paper sets the stack's width; the flow spans every
    // section's text area and each section's blocks are brought in to their own margins.
    const setups = this.sectionSetups();
    const geo = setups.map(geometry);
    const widest = Math.max(...geo.map((g) => g.width));
    for (const g of geo) g.x = (widest - g.width) / 2;
    // Facing pages: the text of all pages stands in one line, so the paper of an even page, whose
    // margins are the other way round, stands a little to the side.
    const facing = setups.some((s) => s.x?.facing);
    const turned = (g) => (facing ? g.left - g.right : 0);
    const most = Math.min(0, ...geo.map((g) => g.x + turned(g)));
    for (const g of geo) g.x -= most;
    const stackWidth = Math.max(...geo.map((g) => Math.max(g.x, g.x + turned(g)) + g.width));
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
    // (For what is placed from the paper's edge: tablefx.js.)
    this.flow.style.setProperty('--page-left', `${Math.round(geo[0].left * 75) / 100}pt`);
    // Columns: each section's column count, width and gap (px); a continuous section goes on on the
    // page of the one before it. Where every block, line and row goes: editor/flowlayout.js.
    const cols = setups.map((s, i) => columnsOf(s, geo[i].width - geo[i].left - geo[i].right));
    const continuous = setups.map((s, i) => i > 0 && Boolean(s?.continuous));
    sideBySide(this);
    const { boxes, regions, split, decor, areas, notePages } = flowLayout(this, { geo, cols, continuous, setups, flowTop, flowWidth: flowRight - flowLeft, pageGap: PAGE_GAP });
    this.split = split;
    this.areas = areas;
    if (facing) for (const b of boxes) if (b.number % 2 === 0) b.p = { ...b.p, left: b.p.right, right: b.p.left, x: b.p.x + turned(b.p) };
    this.boxes = boxes;
    this.notePages = notePages;
    if (this.doc.look?.x?.notes?.footRestart === 'page') this.renumberNotes();
    this.drawUnder(decor, regions, cols, flowLeft, flowTop);
    const pages = boxes.length;
    const changed = pages !== this.pages;
    this.pages = pages;
    this.drawSheets();
    this.layoutTabs([this.sheets]);
    drawLineNumbers(this, this.info, cols);
    this.applySize();
    if (changed || this.lastLayoutPages === undefined) this.hooks.onLayout?.({ pages });
    this.lastLayoutPages = pages;
    if (this.keptScroll !== undefined) {
      this.el.scrollTop = this.keptScroll;
      this.keptScroll = undefined;
      this.revealCaret();
    }
  }

  /** A vertical text on its pages: columns one under another (papers.js); all sections on the document's paper. */
  layoutVertical() {
    releaseLines(this);
    this.under.innerHTML = '';
    const p = geometry(this.doc.page);
    this.sectionGeometry = this.sectionSetups().map(() => p);
    this.stackWidth = p.width;
    this.flowTop = p.top;
    this.pushStyle.textContent = verticalMargins(this);
    const pages = verticalPages(this, p, PAGE_GAP);
    this.boxes = Array.from({ length: pages }, (_, i) => ({ top: i * (p.height + PAGE_GAP), p, section: 0 }));
    const changed = pages !== this.pages;
    this.pages = pages;
    this.drawSheets();
    this.layoutTabs([this.sheets]);
    this.applySize();
    if (changed || this.lastLayoutPages === undefined) this.hooks.onLayout?.({ pages });
    this.lastLayoutPages = pages;
    if (this.keptScroll !== undefined) { this.el.scrollTop = this.keptScroll; this.keptScroll = undefined; this.revealCaret(); }
  }

  /** Scrolls as little as it takes to see the caret's line (while the text has the focus). */
  revealCaret() {
    const y = this.flow.contains(document.activeElement) ? this.caretY() : null;
    if (y === null) return;
    const top = y * this.zoom + this.zoomBox.offsetTop;
    const { scrollTop, clientHeight } = this.el;
    if (top < scrollTop + 8) this.el.scrollTop = Math.max(0, top - 24);
    else if (top > scrollTop + clientHeight - 40 * this.zoom) this.el.scrollTop = top - clientHeight + 64 * this.zoom;
  }

  /** Under the text: the borders and colours of split blocks, split tables' heading rows, column lines. */
  drawUnder(decor, regions, cols, flowLeft, flowTop) {
    Object.assign(this.under.style, { left: `${flowLeft}px`, top: '0px' });
    const px = (v) => `${Math.round(v * 100) / 100}px`;
    const place = (a) => `left:${px(a.x)};top:${px(a.y)};width:${px(a.w)};height:${px(a.h)};`;
    const out = [];
    const heads = [];
    for (const d of decor) {
      if (d.table) { heads.push(d); out.push(`<div class="doc-body part-head" style="${place(d)}"></div>`); continue; }
      out.push(`<div class="part-box" style="${place(d)}${d.back ? `background:${d.back};` : ''}${(d.image ?? '').replace(/"/g, '&quot;')}${['top', 'right', 'bottom', 'left'].map((s) => (d[s] ? `border-${s}:${d[s]};` : '')).join('')}"></div>`);
    }
    for (const r of regions) {
      const { n, line, xs, ws, rule } = cols[r.section];
      if (!line) continue;
      const x0 = this.sectionGeometry[r.section].inset.left;
      for (let c = 1; c < n; c += 1) out.push(`<div class="column-line" style="left:${px(x0 + (xs[c - 1] + ws[c - 1] + xs[c]) / 2)};top:${px(r.top)};height:${px(r.bottom - r.top)};border-left:${rule ?? '0.5pt solid #000'}"></div>`);
    }
    const html = out.join('') + (this.hooks.whole ? '' : partMarks(this, flowLeft));
    if (html || this.under.firstChild) this.under.innerHTML = html;
    this.under.querySelectorAll('.part-head').forEach((box, i) => {
      const { table, head, widths } = heads[i];
      const copy = table.cloneNode(false);
      for (const name of ['id', 'data-push']) copy.removeAttribute(name);
      copy.style.margin = '0';
      if (/"zones"/.test(copy.dataset.tx ?? '')) copy.style.backgroundImage = 'none'; // (Drawn with those of the parts.)
      copy.style.width = '100%';
      copy.style.tableLayout = 'fixed';
      const body = copy.appendChild(document.createElement('tbody'));
      for (const row of [...table.rows].slice(0, head)) body.appendChild(row.cloneNode(true));
      for (const el of body.querySelectorAll('[id], [data-push]')) { el.removeAttribute('id'); el.removeAttribute('data-push'); }
      [...body.rows[0].cells].forEach((cell, k) => { cell.style.width = px(widths[k] ?? 0); cell.style.boxSizing = 'border-box'; });
      box.appendChild(copy);
    });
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
    if (this.stack.classList.contains('vertical')) return (el.getBoundingClientRect().top - this.stack.getBoundingClientRect().top) / this.zoom;
    return (this.flowTop ?? this.pageSize().top) + topIn(el, this.flow);
  }

  /** Where the caret's line is, in the page stack (null: it has no box of its own, as in an empty paragraph). */
  caretY() {
    const sel = globalThis.getSelection?.();
    if (!sel?.rangeCount) return null;
    const { focusNode: node, focusOffset: at } = sel;
    const range = document.createRange();
    let rect = null;
    if (node.nodeType === 3 && node.length) {
      range.setStart(node, Math.min(at, node.length - 1));
      range.setEnd(node, Math.min(at, node.length - 1) + 1);
      rect = range.getClientRects()[0];
    }
    if (!rect) { range.setStart(node, at); range.collapse(true); [rect] = range.getClientRects(); }
    if (!rect || !rect.height) return null;
    return (rect.top + 1 - this.stack.getBoundingClientRect().top) / this.zoom;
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
    const editing = this.editingPart;
    const sheets = [];
    const paper = gridSvg(doc.page);
    const setups = this.sectionSetups();
    this.info = pageInfo(this);
    const { info } = this;
    const last = info[info.length - 1]?.number ?? 1;
    for (let i = 0; i < this.pages; i += 1) {
      const box = this.boxes?.[i] ?? { top: 0, p: this.pageSize() };
      const p = box.p;
      const me = { index: i, ...(info[i] ?? { section: 0, first: i === 0, number: i + 1, label: String(i + 1), hide: new Set() }) };
      const shown = (kind) => { const name = partName(this, me, kind); const hide = me.blank || me.hide.has(kind); const found = partOn(this, me, name, setups); return { name, owner: found.owner, html: hide ? '' : found.html, hide }; };
      const [header, footer] = [shown('header'), shown('footer')];
      const hideNumber = me.hide.has('page');
      // A hidden page number goes with the dashes around it.
      const bare = (html) => (hideNumber ? html.replace(/[-–—]\s*(<span[^>]*data-field="page"[^>]*>[\s\S]*?<\/span>)\s*[-–—]/g, '$1') : html);
      const fill = (html) => bare(html).replace(/(<span[^>]*data-field="(\w+)"[^>]*>)[\s\S]*?(<\/span>)/g, (m, open, field, close) => `${open}${escapeHtml(field === 'page' && hideNumber ? '' : fieldText(field, { page: me.label, pages: Math.max(this.pages, last), doc, name }))}${close}`);
      sheets.push(`<section class="sheet" data-page="${i}" style="top:${box.top}px;height:${p.height}px;left:${p.x ?? 0}px;width:${p.width}px">${fill(paperHtml(this, me, p))}${paper ? `<div class="ms-paper" style="left:${p.left}px;top:${p.top}px">${paper}</div>` : ''}
        <div class="sheet-part sheet-header ${header.html ? '' : 'empty'}"${header.hide ? ' hidden' : ''} data-part="${header.name}" data-owner="${header.owner}" data-sheet="${i}" style="top:${p.header}px;left:${p.left}px;width:${p.width - p.left - p.right}px">${fill(header.html)}</div>
        <div class="sheet-part sheet-footer ${footer.html ? '' : 'empty'}"${footer.hide ? ' hidden' : ''} data-part="${footer.name}" data-owner="${footer.owner}" data-sheet="${i}" style="bottom:${p.footer}px;left:${p.left}px;width:${p.width - p.left - p.right}px">${fill(footer.html)}</div>
        <span class="sheet-number">${escapeHtml(me.label)}</span></section>`);
    }
    // A header being edited keeps its element (and the caret).
    const keep = editing?.el;
    this.sheets.innerHTML = sheets.join('');
    trueWidths(this, [...this.sheets.querySelectorAll('.sheet-part')], `.page-stack[data-styles="${this.pushKey}"]`);
    for (const el of this.sheets.querySelectorAll('.sheet-part')) if (el !== keep) scaleLetters(this, el);
    if (keep) {
      const slot = this.sheets.querySelector(`.sheet[data-page="${editing.sheet}"] [data-part="${editing.part}"]`);
      if (slot) slot.replaceWith(keep); else this.finishPartEdit();
    }
    trimCells(this.sheets);
    standInParts(this);
  }

  /** The page (0-based) that holds the caret, or the one at the top of the view. */
  currentPage() {
    const sel = globalThis.getSelection?.();
    if (sel?.rangeCount && this.flow.contains(sel.anchorNode)) {
      const node = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
      if (node && node !== this.body) return Math.min(this.pages - 1, this.pageAtY(this.caretY() ?? this.yOf(node)));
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
    if (!this.paged) { el.scrollIntoView({ block: 'center' }); return; }
    this.el.scrollTo({ top: Math.max(0, y - this.el.clientHeight / 3), behavior: 'smooth' });
  }

  // ───────────────────────── headers and footers

  /** Edits a header or footer in place: the part on that sheet becomes editable. */
  editPart(sheetIndex, part) {
    this.finishPartEdit();
    const el = this.sheets.querySelector(`.sheet[data-page="${sheetIndex}"] [data-part="${part}"]`);
    if (!el) return;
    const owner = isMarkOwner(el.dataset.owner) ? el.dataset.owner : Number(el.dataset.owner) || 0;
    if (!this.partHtml(part, owner)) el.innerHTML = '<p><br></p>';
    el.contentEditable = 'true';
    el.classList.add('editing');
    el.classList.remove('empty');
    this.stack.classList.add('editing-part');
    this.editingPart = { el, part, sheet: sheetIndex, owner };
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
    this.keepPart(editing.part, editing.owner, /^<p>(<br>)?<\/p>$/.test(html.trim()) || !editing.el.textContent.trim() && !editing.el.querySelector('img, .field, .shape, table') ? '' : html);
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
    this.keepPart(editing.part, editing.owner, cleanHtml(editing.el));
  }

  /** The HTML of a header, a footer or a master page ("master:all") that belongs to section (or mark) `owner`. */
  partHtml(part, owner = 0) {
    if (isMarkOwner(owner)) return markHtml(this, owner);
    return part.startsWith('master:') ? masterOf(this, owner).master[part.slice(7)] ?? '' : partOf(this, owner, part).html;
  }

  keepPart(part, owner, html) {
    if (isMarkOwner(owner)) { setMark(this, owner, html); return; }
    if (part.startsWith('master:')) setMaster(this, owner, part.slice(7), html); else setPart(this, owner, part, html);
  }

  // ───────────────────────── notes (footnotes and endnotes)

  /** Footnote marks are numbered 1, 2, 3 … and endnotes i, ii, iii … in the order they appear. */
  renumberNotes() {
    const look = this.doc?.look?.x?.notes ?? {};
    const firstFoot = (look.footStart || 1) - 1;
    let foot = firstFoot;
    let end = (look.endStart || 1) - 1;
    // Counted again in each section (Note shape): the breaks stand among the marks.
    const marks = this.body.querySelectorAll(look.footRestart === 'section' ? 'sup.fn-ref[data-note], :scope > hr.section-break, .field[data-field^="newnum:"]' : 'sup.fn-ref[data-note], .field[data-field^="newnum:"]');
    const labels = new Map();
    let page;
    for (const ref of marks) {
      if (ref.tagName === 'HR') { foot = firstFoot; continue; }
      if (ref.matches('.field')) {
        const [, what, n] = ref.dataset.field.split(':');
        if (what === 'footnote') foot = (Number(n) || 1) - 1; else if (what === 'endnote') end = (Number(n) || 1) - 1;
        continue;
      }
      const endnote = ref.dataset.endnote === '1';
      // (Counted again on every page: as the layout placed them.)
      const on = look.footRestart === 'page' && !endnote ? this.notePages?.get(ref.dataset.note) : undefined;
      if (on !== undefined && on !== page) { page = on; foot = firstFoot; }
      const label = ((endnote ? look.endText : look.footText) || '%1').replace('%1', endnote ? numberText(look.endFormat || 'lower-roman', end += 1) : numberText(look.footFormat || 'decimal', foot += 1));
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
   * picked where no letter covers it (or anywhere on it once it is selected), as in the DOCX layout.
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
    // A turned object: the frame turns with it, about the same middle.
    const turn = turnOf(el);
    const [w, h] = turn ? [el.offsetWidth, el.offsetHeight] : [rect.width / z, rect.height / z];
    Object.assign(this.frame.style, { left: `${((rect.left + rect.right) / 2 - stack.left) / z - w / 2}px`, top: `${((rect.top + rect.bottom) / 2 - stack.top) / z - h / 2}px`, width: `${w}px`, height: `${h}px`, rotate: turn ? `${turn}deg` : '' });
    this.hooks.onFrame?.(el);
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
    if (objectX(el).obj?.keepSize || objectX(el).obj?.locked) return;
    const rect = el.getBoundingClientRect();
    const z = this.zoom;
    // A turned one is sized along its own sides.
    const turn = (turnOf(el) * Math.PI) / 180;
    const w0 = turn ? el.offsetWidth : rect.width / z;
    const h0 = turn ? el.offsetHeight : rect.height / z;
    const x0 = event.clientX;
    const y0 = event.clientY;
    const start = placementOf(el);
    const free = movable(el);
    const corner = handle.length === 2;
    const picture = el.tagName === 'IMG' && !objectX(el).unlocked;
    const east = handle.includes('e');
    const west = handle.includes('w');
    const south = handle.includes('s');
    const north = handle.includes('n');
    let moved = false;
    document.documentElement.classList.add('resizing-object');
    document.documentElement.dataset.resize = handle;
    const move = (e) => {
      const [sx, sy] = [(e.clientX - x0) / z, (e.clientY - y0) / z];
      const dx = sx * Math.cos(turn) + sy * Math.sin(turn);
      const dy = sy * Math.cos(turn) - sx * Math.sin(turn);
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
        // (Its middle goes half as far as it grows, along its own sides.)
        const mx = twice === 2 || !(east || west) ? 0 : ((w - w0) / 2) * (west ? -1 : 1);
        const my = twice === 2 || !(south || north) ? 0 : ((h - h0) / 2) * (north ? -1 : 1);
        const x = start.x + ((w0 - w) / 2 + mx * Math.cos(turn) - my * Math.sin(turn)) / PT;
        const y = start.y + ((h0 - h) / 2 + mx * Math.sin(turn) + my * Math.cos(turn)) / PT;
        el.dataset.x = String(Math.round(x * 100) / 100);
        el.dataset.y = String(Math.round(y * 100) / 100);
        el.style.left = `${el.dataset.x}pt`;
        el.style.top = `${el.dataset.y}pt`;
      }
      if (turn) refreshLook(el);
      this.placeFrame();
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      document.documentElement.classList.remove('resizing-object');
      delete document.documentElement.dataset.resize;
      if (!moved) return;
      fitGroup(groupHolding(el));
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
    if (this.stack.classList.contains('vertical')) return p.height - p.top - p.bottom;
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
    for (const one of groupOf(el).filter(movable)) {
      const at = placementOf(one);
      one.dataset.x = String(Math.round((at.x + dx) * 100) / 100);
      one.dataset.y = String(Math.round((at.y + dy) * 100) / 100);
      one.style.left = `${one.dataset.x}pt`;
      one.style.top = `${one.dataset.y}pt`;
    }
    this.placeFrame();
    return true;
  }

  // ───────────────────────── events

  wire() {
    const onInput = (event) => {
      const root = event.currentTarget;
      if (root === this.notes || root === this.body) this.renumberNotesSoon();
      if (event.inputType === 'insertParagraph') nextStyle(this.doc);
      // A text box grows with what is typed in it.
      const typed = event.target.closest?.('.bx') ?? getSelection()?.anchorNode?.parentElement?.closest?.('.bx');
      if (typed && root.contains(typed) && growBox(typed.parentElement) && this.object) this.placeFrame();
      this.typedAt = performance.now();
      touchLines(this);
      this.queueLayout();
      this.hooks.onInput?.(root, event.inputType ?? 'input', event);
    };
    this.body.addEventListener('input', onInput);
    this.notes.addEventListener('input', onInput);
    this.sheets.addEventListener('input', () => { this.syncPart(); this.hooks.onInput?.(this.editingPart?.el, 'header'); });
    for (const root of [this.body, this.notes]) {
      // Anything but plain typing joins, splits or deletes nodes: it meets the text as it is saved.
      root.addEventListener('beforeinput', (event) => { if (!/^insert(Text|CompositionText|FromComposition)$/.test(event.inputType)) this.releaseParts(); });
      root.addEventListener('beforeinput', (event) => { if (root.contentEditable === 'false' && event.target.closest?.('.bx')) event.preventDefault(); });
      root.addEventListener('paste', (event) => this.hooks.onPaste?.(event, root));
      root.addEventListener('drop', (event) => this.hooks.onDrop?.(event, root));
      root.addEventListener('beforeinput', (event) => this.hooks.onBeforeInput?.(event, root));
    }
    wirePointer(this);
    this.sheets.addEventListener('paste', (event) => this.hooks.onPaste?.(event, this.editingPart?.el));
    this.stack.addEventListener('dblclick', (event) => {
      // Into a group: the object of it that was pressed; on a shape: the caret in its text.
      const hit = event.target.closest?.(':is(.doc-body, .doc-notes, .sheet-part.editing) :is(img, .shape, .math)');
      if (hit && !hit.closest('[data-sub]')) {
        const part = stepInto(hit, this.object);
        if (part) { event.stopPropagation(); this.selectObject(part); return; }
        if (hit.matches('.shape') && !typingIn(hit) && this.body.contentEditable !== 'false' && enterText(hit, { x: event.clientX, y: event.clientY })) { this.selectObject(hit); return; }
      }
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
      // A linked document's text is changed in its own file: here it is only selected and copied.
      if (event.target.closest?.('.doc-body > [data-sub], .doc-notes > [data-sub]')) {
        this.finishPartEdit();
        markCells(this.body, null);
        this.selectObject(null);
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
      const hit = event.target.closest?.(':is(.doc-body, .doc-notes, .sheet-part.editing) :is(img, .shape, .math)') ?? this.behindAt(event);
      const object = pressed(hit, this.object);
      this.selectObject(object ?? null);
      if (!object || event.button !== 0) return;
      // (The keys are the object's again, not its text's.)
      if (this.grabbable(object, event)) leaveText(object);
      // One that is protected stays where it is.
      if (objectX(object).obj?.locked && this.grabbable(object, event)) { event.preventDefault(); return; }
      // A picture, shape or equation behind or in front of the text moves freely with the mouse
      // (a text box is typed in: it is taken by its border).
      if (movable(object)) {
        if (!this.grabbable(object, event)) return;
        dragPicture(event, object, this.zoom, () => { fitGroup(groupHolding(object)); this.layout(); this.hooks.onInput?.(this.body, 'move'); }, () => this.placeFrame());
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
      if (table && this.body.contains(table) && !table.closest('.toc, [data-sub]') && table.parentElement?.closest('table') == null) { this.showTableHandle(table); return; }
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
        for (const cell of chosen) if (!/"protect"/.test(cell.dataset.cx ?? '')) cell.innerHTML = '<p><br></p>';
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
      if (box?.closest('[data-sub]')) event.preventDefault();
      else if (box) {
        const li = box.closest('li');
        li.dataset.checked = String(box.checked);
        if (box.checked) box.setAttribute('checked', ''); else box.removeAttribute('checked');
        this.hooks.onInput?.(this.body, 'check');
      }
      const link = event.target.closest?.('a[href]');
      if (link && (event.ctrlKey || event.metaKey)) { event.preventDefault(); this.hooks.onLink?.(link.getAttribute('href')); }
      // The link of a picture or shape (or of the group it is in); with another object taken the press added this one to it.
      else if ((event.ctrlKey || event.metaKey) && (!this.object || this.object.contains(event.target))) {
        for (let one = event.target.closest?.(OBJECT_SELECTOR); one; one = one.parentElement?.closest(OBJECT_SELECTOR)) {
          const href = objectX(one).obj?.href;
          if (href) { event.preventDefault(); this.hooks.onLink?.(href); break; }
        }
      }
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
    // (A drawn shape is typed in once the caret is in it.)
    if (!object.matches('.shape[data-shape="textbox"]') && !typingIn(object)) return true;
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

/** Takes the boxes' spans (manuscript paper) out of the text, the caret where it was. */
function unboxText(view) {
  const blocks = new Set([...view.flow.querySelectorAll(`[${BOXED}]`)].map((el) => el.closest('p, h1, h2, h3, h4, h5, h6, li, dt, dd, blockquote') ?? el.parentElement));
  for (const el of blocks) keepSelection(view, el, () => { unbox(el); el.normalize(); });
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

/** The HTML of an editable root without what the layout put in it (the undo history's steps). */
function plainHtml(root) {
  let from = root;
  if (root.querySelector(`[${FRAG}], [${BOXED}], [${SCALED}], .ctl[data-active], [data-flowed], .shape.drawn[data-next]`)) { from = root.cloneNode(true); wholeBoxes(from); unwrap(from); unbox(from); unscale(from); from.normalize(); settlePrompts(from); }
  return from.innerHTML.replace(/ data-(?:push|hnum|marker|lead|trim|fit|even|lw|side|away|fold)="[^"]*"/g, '').replaceAll('class="ctl ctl-focus"', 'class="ctl"');
}

/** The HTML of an editable root without the screen's helpers (pushes, selection marks, editable flags). */
export function cleanHtml(root, stale = null) {
  const copy = root.cloneNode(true);
  dropStale(copy, stale);
  for (const el of copy.querySelectorAll('[data-push]')) el.removeAttribute('data-push');
  for (const el of copy.querySelectorAll('[data-at]')) el.removeAttribute('data-at');
  for (const el of copy.querySelectorAll('[data-away]')) el.removeAttribute('data-away');
  for (const el of copy.querySelectorAll('[data-trim]')) el.removeAttribute('data-trim');
  for (const el of copy.querySelectorAll(`[${FIT}]`)) el.removeAttribute(FIT);
  for (const el of copy.querySelectorAll(`[${EVEN}]`)) el.removeAttribute(EVEN);
  for (const el of copy.querySelectorAll(`[${JOIN}], [${LIFT}]`)) { el.removeAttribute(JOIN); el.removeAttribute(LIFT); }
  for (const el of copy.querySelectorAll(`[${WIDTH}]`)) el.removeAttribute(WIDTH);
  for (const el of copy.querySelectorAll('[data-lead]')) el.removeAttribute('data-lead');
  // (Hidden under a collapsed heading: the view's, not the document's.)
  for (const el of copy.querySelectorAll('[data-fold], [data-folded]')) { el.removeAttribute('data-fold'); el.removeAttribute('data-folded'); }
  unwrap(copy);
  unlockCopy(copy);
  unbox(copy);
  if (unscale(copy)) copy.normalize();
  for (const el of copy.querySelectorAll('[data-hnum], [data-marker], [data-side]')) { el.removeAttribute('data-hnum'); el.removeAttribute('data-side'); el.removeAttribute('data-marker'); }
  settlePrompts(copy);
  for (const el of copy.querySelectorAll('.ctl')) { el.classList.remove('ctl-focus'); el.removeAttribute('tabindex'); }
  for (const el of copy.querySelectorAll('span[data-tab]')) { el.removeAttribute('style'); el.removeAttribute('data-leader'); }
  wholeBoxes(copy);
  for (const el of copy.querySelectorAll('.bx > .bt')) el.replaceWith(...el.childNodes);
  for (const el of copy.querySelectorAll('[contenteditable]')) el.removeAttribute('contenteditable');
  for (const el of copy.querySelectorAll('.object-selected')) el.classList.remove('object-selected');
  for (const el of copy.querySelectorAll('.cell-selected')) el.classList.remove('cell-selected');
  for (const el of copy.querySelectorAll('li > input[type="checkbox"]')) el.setAttribute('disabled', '');
  for (const el of copy.querySelectorAll('[class=""]')) el.removeAttribute('class');
  for (const el of copy.querySelectorAll('a[title]')) el.removeAttribute('title');
  return copy.innerHTML;
}
