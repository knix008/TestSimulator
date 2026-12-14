// The Markdown editor: one contenteditable element showing the note line by line (lines.js).
//
// The note's text lives in `this.lines`; the page only shows it. Typing, deleting, pasting, Enter and
// Tab are applied to the text first and the changed lines are drawn again (beforeinput is cancelled),
// so the page never drifts from the note. Only IME composition (Korean, Japanese, Chinese …) is left
// to the browser: the composed line is read back when the composition ends.
//
// Live preview: lines the selection does not touch hide their syntax (class "mk") and show widgets
// instead; regions (tables, math, front matter, callouts, diagrams) show as one rendered block until the
// cursor enters them. Source mode shows every character. The reading view is not this editor.
//
// Several cursors at once (cursors.js) and Vim key bindings (vim.js, the `vim` option) work on the
// same text model.
import { blockStates, renderLine } from './lines.js';
import { attachResizers, embedAt, sizedEmbed } from './resize.js';
import { installCursors, wordLeft, wordRight } from './cursors.js';
import { Vim } from './vim.js';

const PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', '`': '`' };
const WRAP = new Set(['*', '_', '`', '=', '~', '$', '"', '(', '[', '{']);
const WORD = /[\p{L}\p{N}_]/u;

export const posCmp = (a, b) => a.line - b.line || a.ch - b.ch;
const minPos = (a, b) => (posCmp(a, b) <= 0 ? a : b);
const maxPos = (a, b) => (posCmp(a, b) <= 0 ? b : a);

export class MarkdownEditor {
  /**
   * host: { onChange(editor), onSelection(editor), widgets: { math, embed, image, exists }, renderRegion(kind, text, region) → html,
   *         hydrate(element), openLink(href, event), hoverLink(href, element, event), toggleTag(tag, event), suggest(kind, query) → items,
   *         pasteFiles(files) → Promise<string>, pasteHtml(html) → string | null }
   */
  constructor(parent, host, options = {}) {
    this.host = host;
    this.options = { livePreview: true, spellcheck: false, autoPair: true, tabSize: 4, useTab: true, lineNumbers: false, readableWidth: true, smartLists: true, vim: false, ...options };
    this.lines = [''];
    this.sel = { anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } };
    /** The other cursors (cursors.js): [{ anchor, head }]. */
    this.extra = [];
    this.undoStack = [];
    this.redoStack = [];
    this.lastEdit = { at: 0, kind: '' };
    this.folded = new Set();
    this.activeLines = new Set();
    this.composing = false;

    this.scroller = document.createElement('div');
    this.scroller.className = 'md-editor-scroller';
    this.el = document.createElement('div');
    this.el.className = 'md-editor';
    this.el.contentEditable = 'true';
    this.el.setAttribute('role', 'textbox');
    this.el.setAttribute('aria-multiline', 'true');
    this.el.spellcheck = this.options.spellcheck;
    this.el.autocapitalize = 'off';
    this.el.setAttribute('autocorrect', 'off');
    this.scroller.append(this.el);
    parent.append(this.scroller);
    this.applyOptions();
    this.bind();
    this.applyVim();
  }

  /** Vim key bindings on or off (the `vim` option). */
  applyVim() {
    if (this.options.vim && !this.vim) this.vim = new Vim(this);
    else if (!this.options.vim && this.vim) { this.vim.destroy(); this.vim = null; this.drawCursors(); }
  }

  // ───────────────────────── public API

  get value() { return this.lines.join('\n'); }

  setValue(text, { keepHistory = false, selection = null } = {}) {
    this.lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
    if (!keepHistory) { this.undoStack = []; this.redoStack = []; }
    this.folded = new Set([...this.folded].filter((l) => l < this.lines.length));
    this.sel = selection ? this.clampSel(selection) : { anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } };
    this.extra = [];
    this.renderAll();
  }

  setOptions(options) {
    this.options = { ...this.options, ...options };
    this.el.spellcheck = this.options.spellcheck;
    this.applyOptions();
    this.applyVim();
    this.renderAll();
  }

  applyOptions() {
    this.el.classList.toggle('lp', Boolean(this.options.livePreview));
    this.el.classList.toggle('source', !this.options.livePreview);
    this.el.classList.toggle('show-line-numbers', Boolean(this.options.lineNumbers));
    this.scroller.classList.toggle('readable', Boolean(this.options.readableWidth));
    this.el.style.tabSize = String(this.options.tabSize);
  }

  focus() { this.el.focus({ preventScroll: true }); this.applySelection(); }
  hasFocus() { return this.doc.activeElement === this.el; }

  /** The document and window the editor is in now: a tab moved to a window of its own takes it along. */
  get doc() { return this.el.ownerDocument ?? document; }
  get win() { return this.doc.defaultView ?? window; }

  /** Listens for selection changes in the document the editor is in (again after it moved). */
  watchDocument() {
    if (this.boundDoc === this.doc) return;
    this.boundDoc?.removeEventListener('selectionchange', this.selectionHandler);
    this.boundDoc = this.doc;
    this.boundDoc.addEventListener('selectionchange', this.selectionHandler);
  }

  getSelection() { return { anchor: { ...this.sel.anchor }, head: { ...this.sel.head } }; }
  selectionRange() { return { from: minPos(this.sel.anchor, this.sel.head), to: maxPos(this.sel.anchor, this.sel.head) }; }
  selectedText() { const { from, to } = this.selectionRange(); return this.textBetween(from, to); }
  cursor() { return { ...this.sel.head }; }

  setSelection(anchor, head = anchor, { scroll = true } = {}) {
    this.extra = [];
    this.occurrenceWhole = false;
    this.sel = this.clampSel({ anchor, head });
    this.unfoldAround(this.sel.head.line);
    this.updateActive();
    this.applySelection();
    if (scroll) this.scrollToCursor();
    this.host.onSelection?.(this);
  }

  textBetween(from, to) {
    if (from.line === to.line) return this.lines[from.line].slice(from.ch, to.ch);
    return [this.lines[from.line].slice(from.ch), ...this.lines.slice(from.line + 1, to.line), this.lines[to.line].slice(0, to.ch)].join('\n');
  }

  /** Replaces from…to with text (one undo step unless `merge`). Returns the position after the text. */
  replaceRange(text, from, to = from, { select = 'end', kind = 'edit', merge = false } = {}) {
    this.pushHistory(kind, merge);
    const end = this.applyReplace(from, to, text);
    if (select === 'end') this.sel = { anchor: end, head: end };
    else if (select === 'around') this.sel = { anchor: from, head: end };
    this.afterEdit();
    return end;
  }

  replaceSelection(text, select = 'end') {
    const { from, to } = this.selectionRange();
    return this.replaceRange(text, from, to, { select });
  }

  /** Changes whole lines: fn(lineText, index) → new text (or null to keep); keeps the selection on the same lines. */
  mapLines(fromLine, toLine, fn, kind = 'lines') {
    this.pushHistory(kind, false);
    let changed = false;
    for (let l = fromLine; l <= toLine; l++) {
      const next = fn(this.lines[l], l);
      if (next != null && next !== this.lines[l]) {
        const delta = next.length - this.lines[l].length;
        this.lines[l] = next;
        changed = true;
        for (const p of [this.sel.anchor, this.sel.head]) if (p.line === l) p.ch = Math.max(0, Math.min(next.length, p.ch + delta));
      }
    }
    if (changed) this.afterEdit();
    else this.undoStack.pop();
  }

  undo() { this.history(this.undoStack, this.redoStack); }
  redo() { this.history(this.redoStack, this.undoStack); }

  history(from, to) {
    const entry = from.pop();
    if (!entry) return;
    to.push({ text: this.value, sel: this.getSelection() });
    this.lines = entry.text.split('\n');
    this.sel = this.clampSel(entry.sel);
    this.extra = [];
    this.lastEdit = { at: 0, kind: '' };
    this.renderAll();
    this.scrollToCursor();
    this.host.onChange?.(this);
  }

  // ───────────────────────── text model

  clampPos(p) {
    const line = Math.max(0, Math.min(this.lines.length - 1, p?.line ?? 0));
    return { line, ch: Math.max(0, Math.min(this.lines[line].length, p?.ch ?? 0)) };
  }

  clampSel(sel) { return { anchor: this.clampPos(sel.anchor), head: this.clampPos(sel.head ?? sel.anchor) }; }

  applyReplace(from, to, text) {
    const a = this.clampPos(minPos(from, to));
    const b = this.clampPos(maxPos(from, to));
    const before = this.lines[a.line].slice(0, a.ch);
    const after = this.lines[b.line].slice(b.ch);
    const parts = String(text).replace(/\r\n?/g, '\n').split('\n');
    const replaced = parts.map((p, k) => (k === 0 ? before : '') + p + (k === parts.length - 1 ? after : ''));
    this.lines.splice(a.line, b.line - a.line + 1, ...replaced);
    // Folded lines below move with the text.
    const shift = parts.length - 1 - (b.line - a.line);
    if (shift) this.folded = new Set([...this.folded].map((l) => (l > a.line ? l + shift : l)).filter((l) => l >= 0 && l < this.lines.length));
    return { line: a.line + parts.length - 1, ch: (parts.length === 1 ? before.length : 0) + parts[parts.length - 1].length };
  }

  pushHistory(kind, merge) {
    // An edit of the main selection alone (a command, a format): the other cursors go.
    if (!this.inMulti && this.extra.length) this.extra = [];
    const now = Date.now();
    const typing = kind === 'type' && this.lastEdit.kind === 'type' && now - this.lastEdit.at < 900;
    if (!(merge || typing)) {
      this.undoStack.push({ text: this.value, sel: this.getSelection() });
      if (this.undoStack.length > 500) this.undoStack.shift();
    }
    this.redoStack = [];
    this.lastEdit = { at: now, kind };
  }

  afterEdit() {
    this.renderChanged();
    this.applySelection();
    this.scrollToCursor();
    this.host.onChange?.(this);
    this.host.onSelection?.(this);
  }

  // ───────────────────────── drawing

  widgets() { return this.host.widgets ?? { math: (t) => t, embed: (t) => t, image: (s) => s, exists: () => true }; }

  lineHtml(index) {
    const { html, cls } = renderLine(this.lines[index], this.blocks.states[index], this.widgets());
    const state = this.blocks.states[index];
    const classes = ['ln', ...cls];
    if (state.region >= 0) classes.push('rg');
    if (this.activeLines.has(index)) classes.push('act');
    if (this.hiddenByFold(index)) classes.push('fold-hid');
    const fold = this.foldable(index) ? `<span class="w w-fold${this.folded.has(index) ? ' is-folded' : ''}" contenteditable="false" data-fold="${index}"></span>` : '';
    return `<div class="${classes.join(' ')}" data-i="${index}"${state.region >= 0 ? ` data-r="${state.region}"` : ''}>${fold}${html || '<br>'}</div>`;
  }

  regionHtml(r) {
    const region = this.blocks.regions[r];
    const text = this.lines.slice(region.from, region.to + 1).join('\n');
    const inner = this.host.renderRegion?.(region.kind, text, region) ?? '';
    return `<div class="w w-region w-region-${region.kind} markdown-body" contenteditable="false" data-region="${r}" data-from="${region.from}">${inner}</div>`;
  }

  renderAll() {
    this.blocks = blockStates(this.lines);
    this.computeActive();
    const parts = [];
    for (let i = 0; i < this.lines.length; i++) {
      const r = this.blocks.states[i].region;
      if (r >= 0 && this.blocks.regions[r].from === i) parts.push(this.regionHtml(r));
      parts.push(this.lineHtml(i));
    }
    this.el.innerHTML = parts.join('');
    this.collect();
    this.markRegions();
    this.rendered = this.lines.map((l, i) => this.signature(i));
    this.regionSig = this.blocks.regions.map((r) => this.regionSignature(r));
    this.host.hydrate?.(this.el);
    this.applySelection();
  }

  signature(i) { const s = this.blocks.states[i]; return `${s.kind}|${s.region}|${s.lang ?? ''}|${this.lines[i]}`; }
  regionSignature(region) { return `${region.kind}:${region.from}:${region.to}:${this.lines.slice(region.from, region.to + 1).join('\n')}`; }

  /** After an edit: redraw only the lines that changed, or everything when lines came or went. */
  renderChanged() {
    const old = this.blocks;
    this.blocks = blockStates(this.lines);
    const regionSig = this.blocks.regions.map((r) => this.regionSignature(r));
    if (this.lines.length !== this.lineEls.length || regionSig.length !== this.regionSig.length || regionSig.some((s, k) => s !== this.regionSig[k] && !this.isRegionActive(k))) {
      this.renderAll();
      return;
    }
    this.computeActive();
    for (let i = 0; i < this.lines.length; i++) {
      const sig = this.signature(i);
      if (sig !== this.rendered[i]) {
        const holder = document.createElement('div');
        holder.innerHTML = this.lineHtml(i);
        const next = holder.firstElementChild;
        this.lineEls[i].replaceWith(next);
        this.lineEls[i] = next;
        this.rendered[i] = sig;
        this.host.hydrate?.(next);
      }
    }
    // Regions whose text changed while the cursor is in them: their widget is redrawn on leaving.
    this.regionSig = regionSig;
    this.staleRegions = this.blocks.regions.map((_, k) => k).filter((k) => old.regions[k] && this.regionSignature(this.blocks.regions[k]) !== this.regionSig[k]);
    this.markActive();
  }

  collect() {
    this.lineEls = [...this.el.children].filter((c) => c.classList.contains('ln'));
    this.regionEls = new Map([...this.el.querySelectorAll(':scope > .w-region')].map((el) => [Number(el.dataset.region), el]));
  }

  isRegionActive(r) {
    const region = this.blocks.regions[r];
    if (!region) return false;
    for (let l = region.from; l <= region.to; l++) if (this.activeLines.has(l)) return true;
    return false;
  }

  computeActive() {
    const active = new Set();
    // An editor without focus has no active line: every line shows rendered.
    if (!this.el.contains(this.doc.activeElement)) { this.activeLines = active; return; }
    const { from, to } = this.selectionRange();
    for (let l = from.line; l <= Math.min(to.line, this.lines.length - 1); l++) active.add(l);
    for (const s of this.extra) for (let l = Math.min(s.anchor.line, s.head.line); l <= Math.max(s.anchor.line, s.head.line); l++) active.add(l);
    // A region is active as a whole.
    for (const region of this.blocks?.regions ?? []) {
      if ([...active].some((l) => l >= region.from && l <= region.to)) for (let l = region.from; l <= region.to; l++) active.add(l);
    }
    this.activeLines = active;
  }

  /** Class changes only: the DOM text stays, so the caret and an IME composition are not disturbed. */
  markActive() {
    for (let i = 0; i < this.lineEls.length; i++) this.lineEls[i].classList.toggle('act', this.activeLines.has(i));
    this.markRegions();
  }

  markRegions() {
    for (const [r, el] of this.regionEls ?? []) {
      const active = this.isRegionActive(r);
      el.classList.toggle('act', active);
      if (!active && el.dataset.sig !== this.regionSig?.[r]) {
        el.outerHTML = this.regionHtml(r);
        this.collect();
        const fresh = this.regionEls.get(r);
        if (fresh) { fresh.dataset.sig = this.regionSig[r]; this.host.hydrate?.(fresh); }
      } else el.dataset.sig = this.regionSig?.[r] ?? '';
    }
  }

  updateActive() {
    const before = [...this.activeLines].join(',');
    this.computeActive();
    if ([...this.activeLines].join(',') !== before) this.markActive();
  }

  // ───────────────────────── folding (headings and indented lists)

  headingLevel(i) { const m = /^(#{1,6})\s/.exec(this.lines[i] ?? ''); return m && this.blocks?.states[i]?.kind == null ? m[1].length : 0; }
  indentOf(i) { return /^\s*/.exec(this.lines[i])[0].replace(/\t/g, '    ').length; }

  foldEnd(i) {
    const level = this.headingLevel(i);
    if (level) {
      let k = i + 1;
      while (k < this.lines.length && !(this.headingLevel(k) && this.headingLevel(k) <= level)) k++;
      return k - 1;
    }
    if (/^\s*([-+*]|\d+[.)])\s/.test(this.lines[i])) {
      const base = this.indentOf(i);
      let k = i + 1;
      while (k < this.lines.length && (this.lines[k].trim() === '' ? k + 1 < this.lines.length && this.indentOf(k + 1) > base : this.indentOf(k) > base)) k++;
      return k - 1;
    }
    return i;
  }

  foldable(i) { return this.options.foldHeading !== false && this.foldEnd(i) > i; }

  hiddenByFold(i) {
    for (const f of this.folded) if (i > f && i <= this.foldEnd(f)) return true;
    return false;
  }

  toggleFold(line = this.sel.head.line) {
    let target = line;
    if (!this.foldable(target)) {
      // The heading or list item the line is under.
      for (let k = line - 1; k >= 0; k--) if (this.foldable(k) && this.foldEnd(k) >= line) { target = k; break; }
    }
    if (!this.foldable(target)) return;
    if (this.folded.has(target)) this.folded.delete(target);
    else {
      this.folded.add(target);
      if (this.sel.head.line > target && this.sel.head.line <= this.foldEnd(target)) this.sel = { anchor: { line: target, ch: 0 }, head: { line: target, ch: 0 } };
    }
    this.renderAll();
  }

  foldAll(fold) {
    this.folded = new Set();
    if (fold) for (let i = 0; i < this.lines.length; i++) if (this.headingLevel(i) && this.foldable(i)) this.folded.add(i);
    this.renderAll();
  }

  unfoldAround(line) {
    let changed = false;
    for (const f of [...this.folded]) if (line > f && line <= this.foldEnd(f)) { this.folded.delete(f); changed = true; }
    if (changed) this.renderAll();
  }

  // ───────────────────────── DOM ⇄ text positions

  lineIndexOf(node) {
    let n = node;
    while (n && n !== this.el) {
      if (n.nodeType === 1 && n.classList.contains('ln')) return Number(n.dataset.i);
      n = n.parentNode;
    }
    return -1;
  }

  isWidget(node) { return node.nodeType === 1 && node.classList.contains('w'); }

  /** Text nodes of a line in order, without widgets. */
  textNodes(lineEl) {
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) out.push(child);
        else if (child.nodeType === 1 && !this.isWidget(child)) walk(child);
      }
    };
    walk(lineEl);
    return out;
  }

  domText(lineEl) { return this.textNodes(lineEl).map((n) => n.data).join(''); }

  domToPos(node, offset) {
    let line = this.lineIndexOf(node);
    if (line < 0) {
      if (node === this.el) {
        const child = this.el.childNodes[Math.min(offset, this.el.childNodes.length - 1)];
        const i = child ? this.lineIndexOf(child.classList?.contains('ln') ? child : child.nextElementSibling ?? child) : -1;
        return i >= 0 ? { line: i, ch: 0 } : null;
      }
      // Inside a widget region: the region's first line.
      const region = node.nodeType === 1 ? node.closest?.('.w-region') : node.parentElement?.closest('.w-region');
      return region ? { line: Number(region.dataset.from), ch: 0 } : null;
    }
    const lineEl = this.lineEls[line];
    const nodes = this.textNodes(lineEl);
    // Inside a widget: the position just before the widget.
    const widget = (node.nodeType === 1 ? node : node.parentElement)?.closest?.('.w');
    if (widget && lineEl.contains(widget)) { node = widget.parentNode; offset = [...node.childNodes].indexOf(widget); }
    let ch = 0;
    if (node.nodeType === 3) {
      for (const t of nodes) {
        if (t === node) return { line, ch: Math.min(ch + offset, this.lines[line].length) };
        ch += t.data.length;
      }
      return { line, ch: Math.min(ch, this.lines[line].length) };
    }
    const boundary = node.childNodes[offset] ?? null;
    const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
    for (const t of nodes) {
      if (boundary) { if (boundary === t || boundary.contains(t) || (boundary.compareDocumentPosition(t) & FOLLOWING)) break; }
      else if (!node.contains(t) && (node.compareDocumentPosition(t) & FOLLOWING)) break;
      ch += t.data.length;
    }
    return { line, ch: Math.min(ch, this.lines[line]?.length ?? 0) };
  }

  posToDom(pos) {
    const lineEl = this.lineEls[pos.line];
    if (!lineEl) return null;
    let left = pos.ch;
    const nodes = this.textNodes(lineEl);
    // Prefer a node that is shown (live preview hides syntax with display:none).
    for (let k = 0; k < nodes.length; k++) {
      const t = nodes[k];
      if (left <= t.data.length) {
        if (left === t.data.length && k + 1 < nodes.length && this.hidden(t) && !this.hidden(nodes[k + 1])) return { node: nodes[k + 1], offset: 0 };
        if (left === 0 && k > 0 && this.hidden(t) && !this.hidden(nodes[k - 1])) return { node: nodes[k - 1], offset: nodes[k - 1].data.length };
        return { node: t, offset: left };
      }
      left -= t.data.length;
    }
    const last = nodes[nodes.length - 1];
    if (last) return { node: last, offset: last.data.length };
    const lastChild = lineEl.lastChild;
    return { node: lineEl, offset: lastChild?.nodeName === 'BR' ? [...lineEl.childNodes].indexOf(lastChild) : lineEl.childNodes.length };
  }

  hidden(textNode) { const el = textNode.parentElement; return el && el !== this.el && getComputedStyle(el).display === 'none'; }

  readSelection() {
    const s = this.el.ownerDocument.getSelection();
    if (!s || !s.rangeCount || !this.el.contains(s.anchorNode)) return null;
    const anchor = this.domToPos(s.anchorNode, s.anchorOffset);
    const head = this.domToPos(s.focusNode, s.focusOffset);
    if (!anchor || !head) return null;
    return { anchor, head };
  }

  applySelection() {
    this.drawCursors();
    if (this.composing || this.doc.activeElement !== this.el) return;
    const a = this.posToDom(this.sel.anchor);
    const h = this.posToDom(this.sel.head);
    if (!a || !h) return;
    const s = this.el.ownerDocument.getSelection();
    this.settingSelection = true;
    try { s.setBaseAndExtent(a.node, a.offset, h.node, h.offset); } catch { /* the line was hidden */ }
    queueMicrotask(() => { this.settingSelection = false; });
  }

  caretRect() { return this.rectAt(this.sel.head); }

  scrollToCursor() {
    const rect = this.caretRect();
    if (!rect) return;
    const box = this.scroller.getBoundingClientRect();
    if (rect.bottom > box.bottom - 20) this.scroller.scrollTop += rect.bottom - box.bottom + 40;
    else if (rect.top < box.top + 10) this.scroller.scrollTop -= box.top - rect.top + 40;
  }

  /** Scrolls a line to the top part of the view (outline, search results, links to headings). */
  revealLine(line, ch = 0, { select = true, length = 0 } = {}) {
    this.unfoldAround(line);
    const el = this.lineEls[Math.min(line, this.lineEls.length - 1)];
    if (select) this.setSelection({ line, ch: ch + length }, { line, ch }, { scroll: false });
    const target = el?.classList.contains('rg') && !el.classList.contains('act') ? this.regionEls.get(Number(el.dataset.r)) ?? el : el;
    if (target) this.scroller.scrollTop = Math.max(0, target.offsetTop - 60);
    el?.classList.add('flash');
    setTimeout(() => el?.classList.remove('flash'), 1200);
  }

  /** The first line shown at the top (scroll sync with the reading view). */
  topLine() {
    const top = this.scroller.scrollTop;
    return Math.max(0, this.lineEls.findIndex((el) => el.offsetTop + el.offsetHeight > top));
  }

  // ───────────────────────── events

  bind() {
    const el = this.el;
    el.addEventListener('beforeinput', (e) => this.onBeforeInput(e));
    el.addEventListener('input', (e) => this.onInput(e));
    el.addEventListener('compositionstart', () => this.beginComposition());
    el.addEventListener('compositionend', () => this.endComposition());
    el.addEventListener('keydown', (e) => this.onKeyDown(e));
    el.addEventListener('copy', (e) => this.onCopy(e, false));
    el.addEventListener('cut', (e) => this.onCopy(e, true));
    el.addEventListener('paste', (e) => this.onPaste(e));
    el.addEventListener('drop', (e) => this.onDrop(e));
    el.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files') || e.dataTransfer?.types?.includes('text/x-mymdshare-path')) { e.preventDefault(); } });
    el.addEventListener('mousedown', (e) => this.onMouseDown(e));
    el.addEventListener('click', (e) => this.onClick(e));
    el.addEventListener('mouseover', (e) => this.onHover(e));
    el.addEventListener('focus', () => { this.watchDocument(); this.updateActive(); this.host.onFocus?.(this); });
    el.addEventListener('blur', () => { this.updateActive(); this.drawCursors(); });
    this.selectionHandler = () => {
      if (this.settingSelection || this.composing) return;
      const sel = this.readSelection();
      if (!sel) return;
      if (posCmp(sel.anchor, this.sel.anchor) || posCmp(sel.head, this.sel.head)) {
        this.sel = sel;
        this.occurrenceWhole = false;
        this.updateActive();
        this.drawCursors();
        this.vim?.selectionChanged();
        this.host.onSelection?.(this);
      }
    };
    this.watchDocument();
    this.detachResizers = attachResizers(this);
  }

  // ───────────────────────── pictures and tables changed with the mouse (resize.js)

  /** Puts the caret at a point of the page (a drop); false when the point is not on the text. */
  placeAt(x, y) {
    const box = this.el.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
    const range = this.doc.caretRangeFromPoint?.(x, y);
    if (!range || !this.el.contains(range.startContainer)) return false;
    const at = this.domToPos(range.startContainer, range.startOffset);
    if (!at) return false;
    this.sel = { anchor: at, head: at };
    return true;
  }

  /** Sets the width of the picture whose syntax starts at ch `from` of `line`. */
  resizeEmbed(line, from, width) {
    const embed = embedAt(this.lines[line] ?? '', from);
    if (!embed || !(width > 0)) return;
    const text = sizedEmbed(embed, width);
    this.replaceRange(text, { line, ch: embed.from }, { line, ch: embed.to }, { select: 'keep', kind: 'resize' });
  }

  /** Moves the picture at line/from to its own line before or after `target` (a line index). */
  moveEmbed(line, from, target, after) {
    const embed = embedAt(this.lines[line] ?? '', from);
    if (!embed) return;
    const text = this.lines[line].slice(embed.from, embed.to);
    const whole = this.lines[line].trim() === text;
    const insertAt = after ? target + 1 : target;
    if (insertAt === line || (whole && insertAt === line + 1)) return;
    this.pushHistory('move', false);
    // A picture on its own line between two blank lines takes one of them along.
    const blank = (i) => i >= 0 && i < this.lines.length && !this.lines[i].trim();
    const remove = () => {
      if (whole && blank(line - 1) && blank(line + 1) && line + 1 < this.lines.length - 1) { this.applyReplace({ line, ch: 0 }, { line: line + 2, ch: 0 }, ''); return 2; }
      if (!whole) {
        // Also one of the spaces around it.
        const s = this.lines[line];
        const a = embed.from > 0 && s[embed.from - 1] === ' ' ? embed.from - 1 : embed.from;
        const b = a === embed.from && s[embed.to] === ' ' ? embed.to + 1 : embed.to;
        this.applyReplace({ line, ch: a }, { line, ch: b }, '');
      } else if (line < this.lines.length - 1) this.applyReplace({ line, ch: 0 }, { line: line + 1, ch: 0 }, '');
      else if (line > 0) this.applyReplace({ line: line - 1, ch: this.lines[line - 1].length }, { line, ch: this.lines[line].length }, '');
      else this.applyReplace({ line, ch: 0 }, { line, ch: this.lines[line].length }, '');
      return whole ? 1 : 0;
    };
    const insert = (at) => {
      if (at >= this.lines.length) { const last = this.lines.length - 1; this.applyReplace({ line: last, ch: this.lines[last].length }, { line: last, ch: this.lines[last].length }, `\n${text}`); return last + 1; }
      this.applyReplace({ line: at, ch: 0 }, { line: at, ch: 0 }, `${text}\n`);
      return at;
    };
    let landed;
    if (insertAt > line) { landed = insert(insertAt); landed -= remove(); } else { remove(); landed = insert(insertAt); }
    this.sel = { anchor: { line: landed, ch: text.length }, head: { line: landed, ch: text.length } };
    this.afterEdit();
  }

  /** Writes a table's size line (above the table, or in place of the one it has). */
  setTableSize(region, line) {
    if (region.sized) this.replaceRange(line, { line: region.from, ch: 0 }, { line: region.from, ch: this.lines[region.from].length }, { select: 'keep', kind: 'resize' });
    else {
      for (const p of [this.sel.anchor, this.sel.head]) if (p.line >= region.from) p.line++;
      this.replaceRange(`${line}\n`, { line: region.from, ch: 0 }, { line: region.from, ch: 0 }, { select: 'keep', kind: 'resize' });
    }
  }

  destroy() {
    this.boundDoc?.removeEventListener('selectionchange', this.selectionHandler);
    this.vim?.destroy();
    this.vim = null;
    if (this.paintedMulti) this.win.CSS?.highlights?.delete('md-multi');
    this.detachResizers?.();
    this.scroller.remove();
  }

  /**
   * An input method starts composing (Korean, Japanese …). With several cursors, or in Vim's normal mode,
   * what it writes is taken back at the end and then typed at every cursor (or dropped).
   */
  beginComposition() {
    this.composing = true;
    const sel = this.readSelection() ?? this.getSelection();
    this.compStart = { sel, line: this.lines[sel.head.line] ?? '', extra: this.extra.map((s) => ({ anchor: { ...s.anchor }, head: { ...s.head } })) };
  }

  endComposition() {
    this.composing = false;
    const c = this.compStart;
    this.compStart = null;
    if (c && (c.extra.length || this.vim?.blocksInput())) {
      const lineEl = this.lineEls[c.sel.head.line];
      const now = lineEl ? this.domText(lineEl) : c.line;
      const at = Math.min(c.sel.anchor.ch, c.sel.head.ch);
      const inserted = now.length > c.line.length - Math.abs(c.sel.head.ch - c.sel.anchor.ch) ? now.slice(at, at + now.length - (c.line.length - Math.abs(c.sel.head.ch - c.sel.anchor.ch))) : '';
      // The page goes back to the text model.
      this.renderAll();
      if (this.vim?.blocksInput()) { this.applySelection(); return; }
      this.sel = c.sel;
      this.extra = c.extra;
      if (inserted) this.multiEdit((s) => ({ from: s.from, to: s.to, text: inserted }), 'type');
      return;
    }
    this.readBack('type');
  }

  /** Reads the page's text back after the browser changed it (IME composition) and redraws. */
  readBack(kind) {
    const before = this.value;
    const fresh = [];
    let structural = false;
    for (const child of this.el.children) {
      if (child.classList.contains('ln')) fresh.push(this.domText(child));
      else if (!child.classList.contains('w')) { structural = true; fresh.push(child.textContent ?? ''); }
    }
    const text = fresh.join('\n');
    const sel = this.readSelection();
    if (text === before && !structural) return;
    this.extra = [];
    this.undoStack.push({ text: before, sel: this.getSelection() });
    this.redoStack = [];
    this.lastEdit = { at: Date.now(), kind };
    this.lines = text.split('\n');
    if (sel) this.sel = this.clampSel(sel);
    if (structural) this.renderAll(); else this.renderChanged();
    this.applySelection();
    this.host.onChange?.(this);
    this.suggestCheck();
  }

  onInput(e) {
    if (e.isComposing || this.composing) return;
    // Anything the browser did on its own (spelling fixes, drag inside the editor).
    this.readBack('type');
  }

  onBeforeInput(e) {
    if (e.isComposing || e.inputType === 'insertCompositionText') return;
    // Vim's normal and visual modes: keys are commands, never text.
    if (this.vim?.blocksInput()) { e.preventDefault(); return; }
    if (this.extra.length && this.multiInput(e)) return;
    const sel = this.readSelection();
    if (sel) this.sel = sel;
    const { from, to } = this.selectionRange();
    const collapsed = !posCmp(from, to);
    const type = e.inputType;
    if (type === 'insertText' || type === 'insertReplacementText') {
      e.preventDefault();
      let data = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
      if (type === 'insertReplacementText') {
        const range = e.getTargetRanges?.()[0];
        if (range) {
          const a = this.domToPos(range.startContainer, range.startOffset);
          const b = this.domToPos(range.endContainer, range.endOffset);
          if (a && b) { this.replaceRange(data, a, b, { kind: 'replace' }); return; }
        }
      }
      this.typeText(data, from, to, collapsed);
      return;
    }
    if (type === 'insertParagraph' || type === 'insertLineBreak') { e.preventDefault(); this.newline(type === 'insertLineBreak'); return; }
    if (type.startsWith('delete')) { e.preventDefault(); this.deleteBy(type, from, to, collapsed); return; }
    if (type === 'historyUndo') { e.preventDefault(); this.undo(); return; }
    if (type === 'historyRedo') { e.preventDefault(); this.redo(); return; }
    if (type.startsWith('format')) { e.preventDefault(); return; }
    if (type === 'insertFromPaste' || type === 'insertFromDrop' || type === 'insertFromYank') { e.preventDefault(); return; }
  }

  typeText(data, from, to, collapsed) {
    if (!data) return;
    // Wrap a selection in a pair of marks: "**", "==", "[[ ]]" …
    if (!collapsed && data.length === 1 && WRAP.has(data) && this.options.autoPair && from.line === to.line) {
      const close = PAIRS[data] ?? data;
      const inner = this.textBetween(from, to);
      this.replaceRange(data + inner + close, from, to, { kind: 'wrap' });
      this.setSelection({ line: from.line, ch: from.ch + 1 }, { line: from.line, ch: from.ch + 1 + inner.length });
      return;
    }
    const line = this.lines[from.line];
    const next = line[from.ch];
    // Typing the closing character that is already there steps over it.
    if (collapsed && this.options.autoPair && data.length === 1 && next === data && (')]}"`'.includes(data)) && this.autoClosed?.line === from.line) {
      this.setSelection({ line: from.line, ch: from.ch + 1 });
      return;
    }
    if (collapsed && this.options.autoPair && PAIRS[data] && (!next || /[\s)\]}.,;:!?]/.test(next))) {
      const prev = line[from.ch - 1];
      if (!((data === '"' || data === '`') && prev && WORD.test(prev))) {
        this.replaceRange(data + PAIRS[data], from, to, { kind: 'type' });
        this.sel = { anchor: { line: from.line, ch: from.ch + 1 }, head: { line: from.line, ch: from.ch + 1 } };
        this.autoClosed = { line: from.line };
        this.applySelection();
        this.suggestCheck();
        return;
      }
    }
    this.replaceRange(data, from, to, { kind: data === ' ' ? 'space' : 'type' });
    this.suggestCheck();
  }

  newline(plain) {
    if (this.suggestion && this.acceptSuggestion()) return;
    const { from, to } = this.selectionRange();
    const line = this.lines[from.line];
    if (!plain && this.options.smartLists && posCmp(from, to) === 0 && this.blocks.states[from.line].kind == null) {
      const m = /^(\s*(?:>\s?)*)(\s*)([-+*]|(\d+)([.)]))(\s+)(\[.\]\s+)?/.exec(line);
      if (m) {
        const content = line.slice(m[0].length);
        if (!content.trim() && from.ch >= m[0].length) {
          // An empty item ends the list (or outdents a nested one).
          const indent = m[2];
          if (indent.length) {
            const less = indent.slice(0, Math.max(0, indent.length - (indent.startsWith('\t') ? 1 : this.options.tabSize)));
            const marker = m[0].slice(m[1].length + m[2].length);
            this.replaceRange(m[1] + less + marker, { line: from.line, ch: 0 }, { line: from.line, ch: line.length });
          } else this.replaceRange(m[1], { line: from.line, ch: 0 }, { line: from.line, ch: line.length });
          return;
        }
        const number = m[4] ? `${Number(m[4]) + 1}${m[5]}` : m[3];
        const task = m[7] ? '[ ] ' : '';
        this.replaceRange(`\n${m[1]}${m[2]}${number}${m[6]}${task}`, from, to, { kind: 'newline' });
        if (m[4]) this.renumberFrom(from.line + 1);
        return;
      }
      const q = /^(\s*(?:>\s?)+)/.exec(line);
      if (q) {
        if (!line.slice(q[0].length).trim()) { this.replaceRange('', { line: from.line, ch: 0 }, { line: from.line, ch: line.length }); return; }
        this.replaceRange(`\n${q[1]}`, from, to, { kind: 'newline' });
        return;
      }
    }
    // Keep the indentation of code and plain indented lines.
    const indent = this.blocks.states[from.line].kind === 'code' ? /^\s*/.exec(line)[0] : '';
    this.replaceRange(`\n${indent}`, from, to, { kind: 'newline' });
  }

  /** Numbers of an ordered list counted again after a change. */
  renumberFrom(lineIndex) {
    const m0 = /^(\s*)(\d+)([.)])\s/.exec(this.lines[lineIndex]);
    if (!m0) return;
    let start = lineIndex;
    while (start > 0 && new RegExp(`^${m0[1]}\\d+[.)]\\s`).test(this.lines[start - 1])) start--;
    let n = Number(/^\s*(\d+)/.exec(this.lines[start])[1]);
    for (let l = start; l < this.lines.length; l++) {
      const m = new RegExp(`^(${m0[1]})(\\d+)([.)]\\s)`).exec(this.lines[l]);
      if (!m) { if (this.indentOf(l) > m0[1].length && this.lines[l].trim()) continue; break; }
      const next = `${m[1]}${n}${m[3]}${this.lines[l].slice(m[0].length)}`;
      if (next !== this.lines[l]) {
        const delta = next.length - this.lines[l].length;
        this.lines[l] = next;
        for (const p of [this.sel.anchor, this.sel.head]) if (p.line === l) p.ch = Math.max(0, p.ch + delta);
      }
      n++;
    }
    this.renderChanged();
    this.applySelection();
  }

  deleteBy(type, from, to, collapsed) {
    if (!collapsed) { this.replaceRange('', from, to, { kind: 'delete' }); return; }
    const r = this.deletionAt(type, from);
    if (!r) return;
    this.replaceRange('', r.a, r.b, { kind: 'delete', merge: this.lastEdit.kind === 'delete' && Date.now() - this.lastEdit.at < 900 });
    this.suggestCheck();
  }

  /** What a delete key takes away at a cursor: { a, b } or null. `simple`: without the list and pair rules. */
  deletionAt(type, p, { simple = false } = {}) {
    const line = this.lines[p.line];
    let a = p;
    let b = p;
    const back = type.includes('Backward');
    if (type === 'deleteContentBackward') {
      if (p.ch === 0) {
        if (p.line === 0) return null;
        a = { line: p.line - 1, ch: this.lines[p.line - 1].length };
      } else {
        // Backspace right after a list item's marker first removes the marker.
        const m = simple ? null : /^(\s*)([-+*]|\d+[.)])\s(\[.\]\s)?$/.exec(line.slice(0, p.ch));
        if (m && this.options.smartLists) a = { line: p.line, ch: m[1].length };
        else {
          // A whole surrogate pair or an empty auto-closed pair.
          const size = /[\uDC00-\uDFFF]/.test(line[p.ch - 1]) ? 2 : 1;
          a = { line: p.line, ch: p.ch - size };
          if (!simple && this.options.autoPair && PAIRS[line[p.ch - 1]] && line[p.ch] === PAIRS[line[p.ch - 1]]) b = { line: p.line, ch: p.ch + 1 };
        }
      }
    } else if (type === 'deleteContentForward') {
      if (p.ch >= line.length) { if (p.line >= this.lines.length - 1) return null; b = { line: p.line + 1, ch: 0 }; } else b = { line: p.line, ch: p.ch + (/[\uD800-\uDBFF]/.test(line[p.ch]) ? 2 : 1) };
    } else if (type === 'deleteWordBackward' || type === 'deleteWordForward') {
      if (back) {
        if (p.ch === 0) a = p.line ? { line: p.line - 1, ch: this.lines[p.line - 1].length } : p;
        else a = { line: p.line, ch: wordLeft(line, p.ch) };
      } else if (p.ch >= line.length) b = p.line < this.lines.length - 1 ? { line: p.line + 1, ch: 0 } : p;
      else b = { line: p.line, ch: wordRight(line, p.ch) };
    } else if (type === 'deleteSoftLineBackward' || type === 'deleteHardLineBackward') a = { line: p.line, ch: 0 };
    else if (type === 'deleteSoftLineForward' || type === 'deleteHardLineForward') b = { line: p.line, ch: line.length };
    else return null;
    return posCmp(a, b) ? { a, b } : null;
  }

  onCopy(e, cut) {
    if (this.extra.length) { this.multiCopy(e, cut); return; }
    if (cut && this.vim?.blocksInput()) { e.preventDefault(); return; }
    const sel = this.readSelection();
    if (sel) this.sel = sel;
    const { from, to } = this.selectionRange();
    let text = this.textBetween(from, to);
    if (!posCmp(from, to)) {
      // Nothing selected: the whole line.
      text = `${this.lines[from.line]}\n`;
      if (cut) { e.preventDefault(); e.clipboardData.setData('text/plain', text); this.replaceRange('', { line: from.line, ch: 0 }, from.line + 1 < this.lines.length ? { line: from.line + 1, ch: 0 } : { line: from.line, ch: this.lines[from.line].length }, { kind: 'cut' }); return; }
    }
    e.preventDefault();
    e.clipboardData.setData('text/plain', text);
    if (cut) this.replaceRange('', from, to, { kind: 'cut' });
  }

  async onPaste(e) {
    e.preventDefault();
    const data = e.clipboardData;
    const files = [...(data?.files ?? [])];
    if (files.length && this.host.pasteFiles) {
      const text = await this.host.pasteFiles(files);
      if (text) this.replaceSelection(text);
      return;
    }
    if (this.vim?.blocksInput()) return;
    let text = data?.getData('text/plain') ?? '';
    const html = data?.getData('text/html');
    if (html && this.host.pasteHtml && !e.shiftKey) text = this.host.pasteHtml(html) ?? text;
    if (this.extra.length) { this.multiPaste(text); return; }
    // A URL pasted over selected text makes a link.
    const { from, to } = this.selectionRange();
    if (/^https?:\/\/\S+$/.test(text.trim()) && posCmp(from, to) && from.line === to.line) text = `[${this.textBetween(from, to)}](${text.trim()})`;
    this.replaceSelection(text);
  }

  async onDrop(e) {
    const dt = e.dataTransfer;
    if (!dt) return;
    const range = this.doc.caretRangeFromPoint?.(e.clientX, e.clientY);
    const at = range ? this.domToPos(range.startContainer, range.startOffset) : null;
    const vaultPath = dt.getData('text/x-mymdshare-path');
    if (vaultPath || dt.files?.length) {
      e.preventDefault();
      if (at) this.sel = { anchor: at, head: at };
      const text = vaultPath ? this.host.linkFor?.(vaultPath) : await this.host.pasteFiles?.([...dt.files]);
      if (text) this.replaceSelection(text);
      return;
    }
    const text = dt.getData('text/plain');
    if (text && at) {
      e.preventDefault();
      const { from, to } = this.selectionRange();
      const inside = posCmp(at, from) >= 0 && posCmp(at, to) <= 0;
      if (inside) return;
      this.pushHistory('drop', false);
      const moving = dt.effectAllowed !== 'copy' && this.doc.activeElement === this.el && this.selectedText() === text;
      let target = at;
      if (moving) {
        // Remove the dragged text first; the drop point moves if it was after it.
        if (posCmp(at, to) > 0) {
          if (at.line === to.line) target = { line: from.line, ch: at.ch - (to.ch - (from.line === to.line ? from.ch : 0)) + (from.line === to.line ? 0 : from.ch) };
          else target = { line: at.line - (to.line - from.line), ch: at.ch };
        }
        this.applyReplace(from, to, '');
      }
      const end = this.applyReplace(target, target, text);
      this.sel = { anchor: target, head: end };
      this.afterEdit();
    }
  }

  onMouseDown(e) {
    // Alt+click: one more cursor (Alt+drag: the same columns on several lines); a plain click: one cursor.
    if (e.button === 0 && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.target.closest?.('.w-region, .w-fold, .w-task')) {
      if (this.altMouseDown(e)) return;
    }
    if (e.button === 0 && this.extra.length) this.clearCursors();
    const fold = e.target.closest?.('.w-fold');
    if (fold) { e.preventDefault(); this.toggleFold(Number(fold.dataset.fold)); return; }
    const box = e.target.closest?.('.w-task input');
    if (box) { e.preventDefault(); this.toggleTask(this.lineIndexOf(box)); return; }
    const region = e.target.closest?.('.w-region');
    if (region && !region.classList.contains('act')) {
      if (e.target.closest('a, input, button, .internal-link, summary')) return;
      e.preventDefault();
      const from = Number(region.dataset.from);
      const kind = this.blocks.regions[Number(region.dataset.region)]?.kind;
      // Into the region's text: the first line of a table's cells, after the opening of others.
      const line = kind === 'frontmatter' || kind === 'code' || kind === 'math' ? from + 1 : from;
      this.focus();
      this.setSelection({ line: Math.min(line, this.lines.length - 1), ch: kind === 'table' || kind === 'callout' ? this.lines[from].length : 0 });
      return;
    }
    const link = e.target.closest?.('.cm-link, .w-embed .internal-link, .w-region .internal-link, .w-region a.external-link, .cm-tag');
    if (link) {
      const line = this.lineIndexOf(link);
      const active = line >= 0 && this.activeLines.has(line) && !e.target.closest('.w');
      // A link is followed by a click where its syntax is hidden, or with Ctrl/⌘ anywhere.
      if (!active || e.ctrlKey || e.metaKey) {
        e.preventDefault();
        this.pendingLink = link;
      }
    }
  }

  onClick(e) {
    const link = this.pendingLink;
    this.pendingLink = null;
    if (!link) return;
    e.preventDefault();
    if (link.classList.contains('cm-tag')) { this.host.openTag?.(link.dataset.tag, e); return; }
    const href = link.dataset.href ?? link.getAttribute('href');
    if (href) this.host.openLink?.(href, e);
  }

  onHover(e) {
    const link = e.target.closest?.('.cm-wikilink, .cm-mdlink, .w-embed .internal-link, .w-region .internal-link');
    if (link && link !== this.hovered) {
      this.hovered = link;
      this.host.hoverLink?.(link.dataset.href, link, e);
    } else if (!link) this.hovered = null;
  }

  toggleTask(line) {
    if (line < 0) return;
    this.mapLines(line, line, (text) => text.replace(/^(\s*(?:>\s?)*\s*(?:[-+*]|\d+[.)])\s+)\[(.)\]/, (_, pre, mark) => `${pre}[${mark === ' ' ? 'x' : ' '}]`), 'task');
  }

  onKeyDown(e) {
    if (this.suggestion && this.suggestKey(e)) return;
    if (this.vim && !e.isComposing && this.vim.onKey(e)) return;
    if (this.extra.length && !e.isComposing && this.multiKey(e)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.keyCode === 229 && !e.isComposing) {
      // An IME is about to compose: the selected text goes first, through the text model.
      const sel = this.readSelection();
      if (sel && (posCmp(sel.anchor, sel.head))) { this.sel = sel; const { from, to } = this.selectionRange(); this.replaceRange('', from, to, { kind: 'delete' }); }
      return;
    }
    if (e.isComposing) return;
    if (e.key === 'Tab' && !mod && !e.altKey) { e.preventDefault(); this.indent(e.shiftKey ? -1 : 1); return; }
    if (mod && !e.altKey && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (mod && !e.altKey && e.key === 'y') { e.preventDefault(); this.redo(); return; }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !mod && !e.altKey) {
      // Step into a region drawn as one block, or over folded lines.
      const sel = this.readSelection();
      if (sel) this.sel = sel;
      const head = this.sel.head;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      let target = head.line + step;
      const el = this.lineEls[target];
      if (el && el.classList.contains('rg') && !el.classList.contains('act')) {
        e.preventDefault();
        const region = this.blocks.regions[Number(el.dataset.r)];
        const line = step > 0 ? region.from : region.to;
        const p = { line, ch: Math.min(head.ch, this.lines[line].length) };
        this.setSelection(e.shiftKey ? this.sel.anchor : p, p);
      } else if (el && el.classList.contains('fold-hid')) {
        while (this.lineEls[target]?.classList.contains('fold-hid')) target += step;
        if (target >= 0 && target < this.lines.length) {
          e.preventDefault();
          const p = { line: target, ch: Math.min(head.ch, this.lines[target].length) };
          this.setSelection(e.shiftKey ? this.sel.anchor : p, p);
        }
      }
      return;
    }
    if (e.altKey && !mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); this.moveLines(e.key === 'ArrowUp' ? -1 : 1); return; }
    if (mod && !e.altKey && e.key === 'Enter') { e.preventDefault(); this.toggleTask(this.sel.head.line); return; }
    this.host.onKey?.(e, this);
  }

  // ───────────────────────── commands

  indent(direction) {
    const { from, to } = this.selectionRange();
    const unit = this.options.useTab ? '\t' : ' '.repeat(this.options.tabSize);
    const inList = /^\s*([-+*]|\d+[.)])\s/.test(this.lines[from.line]);
    if (from.line === to.line && posCmp(from, to) === 0 && direction > 0 && !inList) {
      this.replaceRange(unit, from, to, { kind: 'type' });
      return;
    }
    this.mapLines(from.line, to.line === from.line || to.ch > 0 ? to.line : to.line - 1, (text) => {
      if (direction > 0) return text.trim() ? unit + text : text;
      if (text.startsWith('\t')) return text.slice(1);
      const spaces = /^ */.exec(text)[0].length;
      return text.slice(Math.min(spaces, this.options.tabSize));
    }, 'indent');
  }

  moveLines(direction) {
    const { from, to } = this.selectionRange();
    const last = to.ch === 0 && to.line > from.line ? to.line - 1 : to.line;
    if ((direction < 0 && from.line === 0) || (direction > 0 && last >= this.lines.length - 1)) return;
    this.pushHistory('move', false);
    const block = this.lines.splice(from.line, last - from.line + 1);
    this.lines.splice(from.line + direction, 0, ...block);
    this.sel = { anchor: { line: this.sel.anchor.line + direction, ch: this.sel.anchor.ch }, head: { line: this.sel.head.line + direction, ch: this.sel.head.ch } };
    this.afterEdit();
  }

  duplicateLines() {
    const { from, to } = this.selectionRange();
    const block = this.lines.slice(from.line, to.line + 1);
    this.pushHistory('dup', false);
    this.lines.splice(to.line + 1, 0, ...block);
    const shift = block.length;
    this.sel = { anchor: { line: this.sel.anchor.line + shift, ch: this.sel.anchor.ch }, head: { line: this.sel.head.line + shift, ch: this.sel.head.ch } };
    this.afterEdit();
  }

  deleteLines() {
    const { from, to } = this.selectionRange();
    this.pushHistory('dellines', false);
    this.lines.splice(from.line, to.line - from.line + 1);
    if (!this.lines.length) this.lines = [''];
    const line = Math.min(from.line, this.lines.length - 1);
    this.sel = { anchor: { line, ch: 0 }, head: { line, ch: 0 } };
    this.afterEdit();
  }

  /** Puts `before`/`after` around the selection, or takes them away when already there. */
  toggleWrap(before, after = before) {
    const { from, to } = this.selectionRange();
    if (from.line !== to.line) return;
    const line = this.lines[from.line];
    if (line.slice(from.ch - before.length, from.ch) === before && line.slice(to.ch, to.ch + after.length) === after) {
      this.replaceRange(this.textBetween(from, to), { line: from.line, ch: from.ch - before.length }, { line: to.line, ch: to.ch + after.length }, { select: 'around', kind: 'format' });
      return;
    }
    let a = from;
    let b = to;
    if (!posCmp(a, b)) {
      // No selection: the word at the cursor.
      let s = a.ch;
      let t = a.ch;
      while (s > 0 && WORD.test(line[s - 1])) s--;
      while (t < line.length && WORD.test(line[t])) t++;
      a = { line: a.line, ch: s };
      b = { line: a.line, ch: t };
    }
    const inner = this.textBetween(a, b);
    this.replaceRange(before + inner + after, a, b, { kind: 'format' });
    this.setSelection({ line: a.line, ch: a.ch + before.length }, { line: a.line, ch: a.ch + before.length + inner.length });
  }

  /** Sets every selected line's prefix: heading level, list, quote, task. `kind`: 'h1'…'h6', 'h0', 'bullet', 'number', 'task', 'quote'. */
  setLinePrefix(kind) {
    const { from, to } = this.selectionRange();
    let n = 1;
    this.mapLines(from.line, to.line, (text) => {
      const body = text.replace(/^(\s*)(#{1,6}\s+|>\s?|(?:[-+*]|\d+[.)])\s+(?:\[.\]\s+)?)/, '$1');
      const indent = /^\s*/.exec(body)[0];
      const rest = body.slice(indent.length);
      if (kind.startsWith('h')) { const level = Number(kind.slice(1)); const has = new RegExp(`^#{${level}}\\s`).test(text); return level && !has ? `${'#'.repeat(level)} ${rest}` : rest; }
      if (kind === 'bullet') return /^\s*[-+*]\s(?!\[)/.test(text) ? indent + rest : `${indent}- ${rest}`;
      if (kind === 'number') return /^\s*\d+[.)]\s/.test(text) ? indent + rest : `${indent}${n++}. ${rest}`;
      if (kind === 'task') return /^\s*[-+*]\s\[.\]\s/.test(text) ? indent + rest : `${indent}- [ ] ${rest}`;
      if (kind === 'quote') return /^\s*>/.test(text) ? indent + rest : `> ${text}`;
      return text;
    }, 'prefix');
  }

  insertAtLineStart(text) {
    const { from } = this.selectionRange();
    this.replaceRange(text, { line: from.line, ch: 0 }, { line: from.line, ch: 0 });
  }

  selectAll() { this.setSelection({ line: 0, ch: 0 }, { line: this.lines.length - 1, ch: this.lines[this.lines.length - 1].length }); }

  /** Every match of a search in the note: [{ from, to }]. */
  findAll(query, { regex = false, matchCase = false, wholeWord = false } = {}) {
    if (!query) return [];
    let re;
    try {
      const source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      re = new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}_])${source}(?![\\p{L}\\p{N}_])` : source, `g${matchCase ? '' : 'i'}u`);
    } catch { return []; }
    const out = [];
    this.lines.forEach((line, l) => {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line))) {
        if (!m[0].length) { re.lastIndex++; continue; }
        out.push({ from: { line: l, ch: m.index }, to: { line: l, ch: m.index + m[0].length } });
      }
    });
    return out;
  }

  /** Paints search matches with the CSS highlight API (no DOM change). */
  highlightMatches(matches, current = -1) {
    const { CSS: css, Highlight: Paint } = this.win;
    if (!css?.highlights || typeof Paint === 'undefined') return;
    const toRange = (m) => {
      const a = this.posToDom(m.from);
      const b = this.posToDom(m.to);
      if (!a || !b) return null;
      const r = this.doc.createRange();
      try { r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset); } catch { return null; }
      return r;
    };
    css.highlights.set('md-find', new Paint(...matches.map(toRange).filter(Boolean)));
    const cur = matches[current] ? toRange(matches[current]) : null;
    css.highlights.set('md-find-current', cur ? new Paint(cur) : new Paint());
  }

  clearHighlights() { this.win.CSS?.highlights?.delete('md-find'); this.win.CSS?.highlights?.delete('md-find-current'); }

  // ───────────────────────── suggestions ([[links]], #tags, /commands)

  suggestCheck() {
    if (!this.host.suggest) return;
    const { head } = this.sel;
    const before = this.lines[head.line].slice(0, head.ch);
    const state = this.blocks.states[head.line];
    if (state.kind === 'code' || state.kind === 'fence' || state.kind === 'math') { this.closeSuggestion(); return; }
    let m;
    let found = null;
    if ((m = /!?\[\[([^\]\n]*)$/.exec(before))) found = { kind: 'link', query: m[1], from: { line: head.line, ch: m.index + (m[0].startsWith('!') ? 3 : 2) }, embed: m[0].startsWith('!') };
    else if ((m = /(^|\s)#([\p{L}\p{N}_/-]*)$/u.exec(before)) && !/^#+$/.test(before.trim())) found = { kind: 'tag', query: m[2], from: { line: head.line, ch: m.index + m[1].length } };
    else if ((m = /(^|\s)\/([\p{L}\p{N} -]{0,24})$/u.exec(before)) && this.options.slashCommands !== false && !/\S\/$/.test(before)) found = { kind: 'command', query: m[2], from: { line: head.line, ch: m.index + m[1].length } };
    if (!found) { this.closeSuggestion(); return; }
    const items = this.host.suggest(found.kind, found.query, found) ?? [];
    if (!items.length) { this.closeSuggestion(); return; }
    this.suggestion = { ...found, items, index: 0 };
    this.drawSuggestion();
  }

  drawSuggestion() {
    const s = this.suggestion;
    if (!this.suggestEl) {
      this.suggestEl = document.createElement('div');
      this.suggestEl.className = 'md-suggest';
      this.suggestEl.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const item = e.target.closest('[data-k]');
        if (item) { this.suggestion.index = Number(item.dataset.k); this.acceptSuggestion(); }
      });
    }
    if (this.suggestEl.ownerDocument !== this.doc || !this.suggestEl.isConnected) this.doc.body.append(this.suggestEl);
    this.suggestEl.innerHTML = s.items.slice(0, 50).map((item, k) => `<div class="md-suggest-item${k === s.index ? ' is-selected' : ''}" data-k="${k}">${item.icon ?? ''}<span class="md-suggest-label">${item.html ?? escapeText(item.label)}</span>${item.detail ? `<span class="md-suggest-detail">${escapeText(item.detail)}</span>` : ''}</div>`).join('');
    const rect = this.caretRect();
    if (rect) {
      const below = rect.bottom + 4;
      const height = Math.min(320, s.items.length * 32 + 8);
      const top = below + height > this.win.innerHeight ? Math.max(4, rect.top - height - 4) : below;
      Object.assign(this.suggestEl.style, { left: `${Math.min(rect.left, this.win.innerWidth - 380)}px`, top: `${top}px`, display: 'block' });
    }
    this.suggestEl.querySelector('.is-selected')?.scrollIntoView({ block: 'nearest' });
  }

  suggestKey(e) {
    const s = this.suggestion;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      s.index = (s.index + (e.key === 'ArrowDown' ? 1 : -1) + Math.min(50, s.items.length)) % Math.min(50, s.items.length);
      this.drawSuggestion();
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); this.acceptSuggestion(); return true; }
    if (e.key === 'Escape') { e.preventDefault(); this.closeSuggestion(); return true; }
    return false;
  }

  acceptSuggestion() {
    const s = this.suggestion;
    const item = s?.items[s.index];
    if (!item) return false;
    this.closeSuggestion();
    const { head } = this.sel;
    if (s.kind === 'command') {
      this.replaceRange('', s.from, head, { kind: 'suggest' });
      item.run?.(this);
      return true;
    }
    let to = head;
    const rest = this.lines[head.line].slice(head.ch);
    if (s.kind === 'link' && rest.startsWith(']]')) to = { line: head.line, ch: head.ch + 2 };
    const text = s.kind === 'link' ? `${item.insert}]]` : `#${item.insert} `;
    this.replaceRange(text, s.kind === 'link' ? s.from : s.from, to, { kind: 'suggest' });
    if (s.kind === 'link' && item.cursorBack) this.setSelection({ line: head.line, ch: this.sel.head.ch - item.cursorBack });
    return true;
  }

  closeSuggestion() {
    this.suggestion = null;
    if (this.suggestEl) this.suggestEl.style.display = 'none';
  }
}

installCursors(MarkdownEditor);

const escapeText = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
