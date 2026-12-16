// The text of a shared document on the page: one element per line, drawn from the document (doctext.js)
// and written to through it. What is typed, pasted or formatted becomes a change of the document (sync.js)
// first, and the lines that differ are drawn again. Only while an input method composes (Korean,
// Japanese …) the browser writes into the page itself: the line is then read back, and the changes of
// the others wait until the syllable is finished.
import { diff, insert, keep, linesOf, moved, push, slice, textOf, trim } from './delta.js';
import { lineHtml, numbersOf, readHtml, readText } from './doctext.js';

const COLORS = ['#e5484d', '#3a6cf0', '#30a46c', '#d9822b', '#8e4ec6', '#0a8fa8', '#c2298a', '#6b7a00'];
export const colorOfPerson = (id) => COLORS[Number(id) % COLORS.length];

/** What typing at the start of a line and a space makes of it. */
const SHORTCUTS = [[/^(#{1,3})$/, (m) => ({ h: m[1].length })], [/^[-*]$/, () => ({ list: 'bullet' })], [/^1[.)]$/, () => ({ list: 'number' })], [/^\[ ?\]$/, () => ({ list: 'check' })], [/^>$/, () => ({ quote: true })]];

export class DocEditor {
  /** sync: DocSync. onSelect(looks): the selection or what it looks like changed. */
  constructor(sync, { onSelect = () => {}, onCursor = () => {}, label = '' } = {}) {
    this.sync = sync;
    this.onSelect = onSelect;
    this.onCursor = onCursor;
    this.composing = false;
    this.waiting = [];
    this.sel = [0, 0];
    this.nextLooks = null;
    this.others = new Map();
    this.keys = [];
    this.lines = [];
    this.writable = true;
    this.host = document.createElement('div');
    this.host.className = 'doc-paper';
    this.text = document.createElement('div');
    this.text.className = 'doc-text';
    this.text.setAttribute('role', 'textbox');
    this.text.setAttribute('aria-multiline', 'true');
    this.text.setAttribute('aria-label', label);
    this.text.spellcheck = false;
    this.layer = document.createElement('div');
    this.layer.className = 'doc-cursors';
    this.layer.setAttribute('aria-hidden', 'true');
    this.host.append(this.text, this.layer);
    this.bind();
  }

  bind() {
    const on = (name, fn) => this.text.addEventListener(name, fn);
    on('beforeinput', (e) => this.beforeInput(e));
    on('input', () => {
      if (this.composing) this.read();
      else if (this.readBack) { this.read(); this.keys = []; this.draw(); }
    });
    on('compositionstart', () => {
      // What is composed gets the looks that typing here would have (a key pressed for bold, the end of a link).
      const [from] = this.range();
      this.composeAt = from;
      this.composeLooks = this.nextLooks ?? this.looksAt(from);
      this.composing = true;
    });
    on('compositionend', () => { setTimeout(() => this.composed(), 0); });
    on('paste', (e) => this.paste(e));
    on('cut', (e) => { if (!this.writable) return; this.copy(e); if (this.range()[0] !== this.range()[1]) this.replace([]); });
    on('copy', (e) => this.copy(e));
    on('drop', (e) => e.preventDefault());
    on('dragstart', (e) => e.preventDefault());
    on('keydown', (e) => this.key(e));
    on('click', (e) => this.click(e));
    on('blur', () => { if (this.composing) this.composed(); });
    this.onSelection = () => { if (!this.composing && this.text.contains(document.getSelection()?.anchorNode)) this.selected(); };
    document.addEventListener('selectionchange', this.onSelection);
    this.sizes = new ResizeObserver(() => this.drawCursors());
    this.sizes.observe(this.host);
  }

  destroy() {
    document.removeEventListener('selectionchange', this.onSelection);
    this.sizes.disconnect();
    clearTimeout(this.cursorTimer);
    this.host.remove();
  }

  setWritable(on) {
    this.writable = on;
    this.text.contentEditable = String(on);
    this.text.setAttribute('aria-readonly', String(!on));
    this.text.tabIndex = 0;
  }

  focus() { this.text.focus(); this.showSelection(); }

  // ───────── drawing

  /** The document changed: the lines that differ are drawn again. `delta`: another's change (the selection moves with it). */
  draw(delta = null, { mine = false, all = false } = {}) {
    const doc = this.sync.text;
    this.lines = linesOf(doc);
    const numbers = numbersOf(this.lines);
    const keys = this.lines.map((l, i) => lineHtml(l, numbers[i]));
    const had = document.getSelection()?.rangeCount && this.text.contains(document.getSelection().anchorNode);
    if (delta && !mine) {
      this.sel = this.sel.map((p) => moved(delta, p, false));
    }
    if (delta) for (const o of this.others.values()) o.at = o.at.map((p) => moved(delta, p, false));
    const els = this.text.children;
    const most = els.length === this.keys.length ? Math.min(keys.length, this.keys.length) : 0;
    let head = 0;
    while (head < most && keys[head] === this.keys[head]) head += 1;
    let tail = 0;
    while (tail < most - head && keys[keys.length - 1 - tail] === this.keys[this.keys.length - 1 - tail]) tail += 1;
    if (all || head + tail < keys.length || keys.length !== this.keys.length || !most) {
      const range = document.createRange();
      const old = this.text.childNodes;
      range.setStart(this.text, most ? head : 0);
      range.setEnd(this.text, most ? old.length - tail : old.length);
      range.deleteContents();
      const t = document.createElement('template');
      t.innerHTML = keys.slice(most ? head : 0, keys.length - (most ? tail : 0)).join('');
      this.text.insertBefore(t.content, this.text.childNodes[most ? head : 0] ?? null);
    }
    this.keys = keys;
    const end = this.end;
    this.sel = this.sel.map((p) => Math.max(0, Math.min(p, end)));
    if (had) this.showSelection();
    this.text.classList.toggle('blank', this.lines.length <= 1 && !this.lines[0]?.runs.length && !Object.keys(this.lines[0]?.a ?? {}).length);
    this.drawCursors();
  }

  /** The last place a cursor can be: before the line end that closes the document. */
  get end() { return this.lines.length ? this.lines[this.lines.length - 1].to : 0; }

  /** A change that came from the server (one's own are drawn where they are made). */
  onChanged(delta, how) { if (!this.quiet) this.draw(delta, how); }

  // ───────── places: in the text and on the page

  lineAt(pos) {
    let lo = 0;
    let hi = this.lines.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.lines[mid].to < pos) lo = mid + 1; else hi = mid; }
    return lo;
  }

  /** The place in the document of a point of the page. */
  placeOf(node, offset) {
    if (node === this.text) {
      const l = this.lines[Math.min(offset, this.lines.length - 1)];
      return !l ? 0 : offset >= this.lines.length ? this.end : l.from;
    }
    let el = node;
    while (el && el.parentNode !== this.text) el = el.parentNode;
    const i = el ? [...this.text.children].indexOf(el) : -1;
    if (i < 0 || !this.lines[i]) return this.end;
    const r = document.createRange();
    r.setStart(el, 0);
    try { r.setEnd(node, offset); } catch { return this.lines[i].from; }
    return Math.min(this.lines[i].to, this.lines[i].from + r.toString().replace(/​/g, '').length);
  }

  /** The point of the page of a place in the document. */
  pointOf(pos) {
    const i = this.lineAt(pos);
    const el = this.text.children[i];
    if (!el) return [this.text, 0];
    let left = pos - this.lines[i].from;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let last = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (left <= n.length) return [n, left];
      left -= n.length;
      last = n;
    }
    return last ? [last, last.length] : [el, 0];
  }

  /** The selection [from, to] in the document. */
  range() {
    const s = document.getSelection();
    if (s?.rangeCount && this.text.contains(s.anchorNode) && this.text.contains(s.focusNode)) {
      this.sel = [this.placeOf(s.anchorNode, s.anchorOffset), this.placeOf(s.focusNode, s.focusOffset)];
    }
    return this.sel[0] <= this.sel[1] ? this.sel : [this.sel[1], this.sel[0]];
  }

  select(from, to = from) { this.sync.typing = false; this.sel = [from, to]; this.showSelection(); this.selected(false); }
  showSelection() {
    const [a, b] = this.sel.map((p) => this.pointOf(p));
    const s = document.getSelection();
    if (s.anchorNode === a[0] && s.anchorOffset === a[1] && s.focusNode === b[0] && s.focusOffset === b[1]) return;
    try { s.setBaseAndExtent(a[0], a[1], b[0], b[1]); } catch { /* not on the page any more */ }
  }
  /** The place of the cursor stays in view after writing. */
  reveal() {
    const [node, offset] = this.pointOf(this.sel[1]);
    const r = document.createRange();
    try { r.setStart(node, offset); } catch { return; }
    let box = r.getBoundingClientRect();
    if (!box.height) box = (node.nodeType === 3 ? node.parentElement : node).getBoundingClientRect();
    const pane = this.host.closest('.doc-scroll');
    const view = pane?.getBoundingClientRect();
    if (!view) return;
    if (box.bottom > view.bottom - 24) pane.scrollTop += box.bottom - view.bottom + 48;
    else if (box.top < view.top + 12) pane.scrollTop -= view.top - box.top + 24;
  }

  selected(read = true) {
    const before = this.sel.join();
    const [from, to] = read ? this.range() : this.sel;
    // The cursor was put elsewhere: what is typed there is undone by itself.
    if (read && before !== this.sel.join()) { this.nextLooks = null; this.sync.typing = false; }
    this.onSelect(this.looks(Math.min(from, to), Math.max(from, to)));
    clearTimeout(this.cursorTimer);
    this.cursorTimer = setTimeout(() => {
      const at = this.sel.join();
      if (at === this.saidCursor) return;
      this.saidCursor = at;
      this.onCursor(...this.sel);
    }, 120);
  }

  /** The looks at a place or of a selection (what all of it has), and those of its line. */
  looks(start = null, end = null) {
    const own = this.range();
    const [from, to] = [start ?? own[0], end ?? own[1]];
    const line = this.lines[this.lineAt(from)];
    let inline = null;
    if (from === to) inline = this.nextLooks ?? this.looksAt(from);
    else {
      for (const s of slice(this.sync.text, from, to)) {
        if (s.i === '\n') continue;
        const a = s.a ?? {};
        inline = inline === null ? { ...a } : Object.fromEntries(Object.entries(inline).filter(([k, v]) => a[k] === v));
      }
    }
    return { ...(inline ?? {}), ...(line?.a ?? {}), empty: from === to };
  }
  /** What is written at a place looks like the text before it in its line (or, at its start, after it). A link ends where it ends. */
  looksAt(pos) {
    const l = this.lines[this.lineAt(pos)];
    if (!l) return {};
    const around = pos > l.from ? slice(this.sync.text, pos - 1, pos)[0] : l.runs.length ? slice(this.sync.text, pos, pos + 1)[0] : null;
    const a = { ...(around?.a ?? {}) };
    if (a.link && !(pos > l.from && pos < l.to && slice(this.sync.text, pos, pos + 1)[0]?.a?.link === a.link)) delete a.link;
    return a;
  }

  // ───────── changes

  edit(delta, { typing = false, at = null } = {}) {
    if (!delta.length) return;
    this.quiet = true;
    this.sync.edit(delta, { typing });
    this.quiet = false;
    this.sel = at === null ? this.sel.map((p) => moved(delta, p)) : [at, at];
    this.draw(delta, { mine: true });
    this.showSelection();
    this.reveal();
    this.selected(false);
  }

  /** Puts a piece of a document in the place of a part of it (the selection). */
  replace(piece, where = null, { typing = false } = {}) {
    const [from, to] = where ?? this.range();
    const d = push([], { k: from });
    let n = 0;
    for (const s of piece) { push(d, s); n += s.i.length; }
    push(d, { d: to - from });
    this.joinKeepsLook(d, from, to, piece);
    this.edit(trim(d), { typing, at: from + n });
  }
  /** Lines joined by taking out what is between them: the one above keeps its looks. */
  joinKeepsLook(d, from, to, piece) {
    if (from === to || textOf(piece).includes('\n')) return;
    const first = this.lines[this.lineAt(from)];
    const last = this.lines[this.lineAt(to)];
    if (first === last || !first.runs.length) return;
    const set = { ...Object.fromEntries(Object.keys(last.a).map((k) => [k, null])), ...first.a };
    for (const k of Object.keys(set)) if ((last.a[k] ?? null) === set[k]) delete set[k];
    push(d, { k: last.to - to });
    push(d, keep(1, set));
  }

  type(text) {
    const [from, to] = this.range();
    const looks = this.nextLooks ?? this.looksAt(from);
    if (text === ' ' && from === to && this.shortcut(from)) return;
    this.replace(push([], insert(text, looks)), [from, to], { typing: true });
    this.nextLooks = null;
    if (text === ' ') this.linkify(from);
  }

  /** "# ", "- ", "1. ", "[] ", "> " at the start of a line. */
  shortcut(pos) {
    const l = this.lines[this.lineAt(pos)];
    if (l.a.pre || l.a.list || l.a.h) return false;
    const before = textOf(slice(this.sync.text, l.from, pos));
    for (const [pattern, make] of SHORTCUTS) {
      const m = pattern.exec(before);
      if (!m) continue;
      const d = push([], { k: l.from });
      push(d, { d: pos - l.from });
      push(d, { k: l.to - pos });
      push(d, keep(1, make(m)));
      this.edit(trim(d), { at: l.from });
      return true;
    }
    return false;
  }

  /** An address just written becomes a link. */
  linkify(pos) {
    const l = this.lines[this.lineAt(pos)];
    if (l.a.pre) return;
    const m = /(?:^|\s)(https?:\/\/[^\s<>"]+[^\s<>"'.,;:!?)\]}])$/.exec(textOf(slice(this.sync.text, l.from, pos)));
    if (!m || this.looksAt(pos - 1).link) return;
    const d = push([], { k: pos - m[1].length });
    push(d, keep(m[1].length, { link: m[1].slice(0, 2000) }));
    this.edit(d);
  }

  enter(soft = false) {
    const [from, to] = this.range();
    const l = this.lines[this.lineAt(from)];
    const a = l.a;
    // Enter on an empty item ends the list (or the quote, the code).
    if (from === to && !l.runs.length && (a.list || a.quote || a.pre) && !soft) {
      if (a.list && a.indent) return this.line({ indent: a.indent > 1 ? a.indent - 1 : null });
      return this.line({ list: null, quote: null, pre: null });
    }
    const d = push([], { k: from });
    push(d, insert('\n', a));
    push(d, { d: to - from });
    // A heading is one line; the next item of a checklist is not done yet.
    const last = this.lines[this.lineAt(to)];
    const set = {};
    if (a.h && to === last.to) set.h = null;
    if (last.a.list === 'checked') set.list = 'check';
    if (Object.keys(set).length) { push(d, { k: last.to - to }); push(d, keep(1, set)); }
    this.nextLooks = null;
    return this.edit(trim(d), { at: from + 1 });
  }

  /** Sets attributes of the selected lines (null takes one away). */
  line(set, where = null) {
    const [from, to] = where ?? this.range();
    const first = this.lineAt(from);
    const last = this.lineAt(to);
    const d = [];
    let at = 0;
    for (let i = first; i <= last; i += 1) {
      const l = this.lines[i];
      const want = typeof set === 'function' ? set(l.a) : set;
      const change = Object.fromEntries(Object.entries(want).filter(([k, v]) => (l.a[k] ?? null) !== v));
      if (!Object.keys(change).length) continue;
      push(d, { k: l.to - at });
      push(d, keep(1, change));
      at = l.to + 1;
    }
    this.edit(d);
  }

  /** Sets attributes of the selected text (or of what is written next). */
  inline(set) {
    const [from, to] = this.range();
    if (from === to) {
      const a = { ...(this.nextLooks ?? this.looksAt(from)), ...set };
      for (const k of Object.keys(a)) if (a[k] === null) delete a[k];
      this.nextLooks = a;
      this.onSelect(this.looks(from, to));
      return;
    }
    const d = push([], { k: from });
    for (const s of slice(this.sync.text, from, to)) {
      // (Line ends carry the looks of their line only.)
      s.i.split(/(\n)/).forEach((part) => {
        if (!part) return;
        const change = part === '\n' ? {} : Object.fromEntries(Object.entries(set).filter(([k, v]) => (s.a?.[k] ?? null) !== v));
        push(d, keep(part.length, change));
      });
    }
    this.edit(trim(d));
  }

  /** What a button of the toolbar does. */
  format(name, value = null) {
    if (!this.writable) return;
    const now = this.looks();
    if (['b', 'i', 'u', 's', 'c'].includes(name)) this.inline({ [name]: now[name] ? null : true });
    else if (['fg', 'bg', 'link'].includes(name)) this.inline({ [name]: value || null });
    else if (name === 'h') this.line({ h: value || null, list: null, quote: null, pre: null });
    else if (name === 'list') {
      const on = now.list === value || (value === 'check' && now.list === 'checked');
      this.line({ list: on ? null : value, h: null, pre: null });
    } else if (name === 'quote' || name === 'pre') this.line({ quote: null, pre: null, h: null, list: null, [name]: now[name] ? null : true });
    else if (name === 'align') this.line({ align: value || null });
    else if (name === 'indent') this.line((a) => { const n = Math.max(0, Math.min(6, (a.indent ?? 0) + value)); return { indent: n || null }; });
    else if (name === 'clear') { this.inline({ b: null, i: null, u: null, s: null, c: null, link: null, fg: null, bg: null }); this.line({ h: null, list: null, quote: null, pre: null, align: null, indent: null }); }
    this.text.focus();
    this.showSelection();
  }

  /** The link under the cursor: { from, to, link }. */
  linkAt(place = null) {
    const pos = place ?? this.range()[0];
    let at = 0;
    let found = null;
    for (const s of this.sync.text) {
      const end = at + s.i.length;
      if (s.a?.link) { if (found && found.to === at && found.link === s.a.link) found.to = end; else { if (found && pos <= found.to && pos >= found.from) return found; found = { from: at, to: end, link: s.a.link }; } } else if (found && pos <= found.to && pos >= found.from) return found;
      at = end;
    }
    return found && pos <= found.to && pos >= found.from ? found : null;
  }
  /** Makes the selection (or the link under the cursor, or new words) a link; '' takes it away. */
  link(url, words = '') {
    const [from, to] = this.range();
    const on = from === to ? this.linkAt(from) : null;
    if (on) { this.sel = [on.from, on.to]; this.showSelection(); this.inline({ link: url || null }); } else if (from === to && url) this.replace([insert(words || url, { ...this.looksAt(from), link: url })]); else this.inline({ link: url || null });
  }

  history(way) {
    if (!this.writable || this.composing) return;
    this.quiet = true;
    const d = this.sync[way]();
    this.quiet = false;
    if (!d) return;
    // The cursor goes where the text changed.
    let at = 0;
    let end = 0;
    for (const s of d) { if (s.k !== undefined) { at += s.k; if (s.a) end = at; } else if (s.i !== undefined) { at += s.i.length; end = at; } else end = at; }
    this.sel = [end, end];
    this.draw(d, { mine: true });
    this.text.focus();
    this.showSelection();
    this.reveal();
    this.selected(false);
  }

  // ───────── what the browser is asked to do

  beforeInput(e) {
    if (!this.writable) { e.preventDefault(); return; }
    const type = e.inputType;
    // The key that ended the syllable (Enter, Space) comes before its end was seen here.
    if (this.composing && !e.isComposing && !/Composition/.test(type)) this.composed();
    if (this.composing || type === 'insertCompositionText' || type === 'deleteCompositionText' || type === 'insertFromComposition') return;
    const target = () => {
      const [r] = e.getTargetRanges?.() ?? [];
      const own = this.range();
      if (!r || own[0] !== own[1]) return own;
      const at = [this.placeOf(r.startContainer, r.startOffset), this.placeOf(r.endContainer, r.endOffset)];
      return at[0] <= at[1] ? at : own;
    };
    if (!e.cancelable) { this.readBack = true; return; }
    switch (type) {
      case 'insertText': e.preventDefault(); if (e.data) this.type(e.data.replace(/\r?\n/g, ' ')); return;
      case 'insertReplacementText': {
        // A word the spelling checker or the keyboard puts in another's place.
        e.preventDefault();
        const words = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
        const at = target();
        this.replace(push([], insert(words.replace(/\r?\n/g, ' '), this.looksAt(at[1]))), at);
        return;
      }
      case 'insertParagraph': e.preventDefault(); this.enter(); return;
      case 'insertLineBreak': e.preventDefault(); this.enter(true); return;
      case 'historyUndo': e.preventDefault(); this.history('undo'); return;
      case 'historyRedo': e.preventDefault(); this.history('redo'); return;
      case 'formatBold': e.preventDefault(); this.format('b'); return;
      case 'formatItalic': e.preventDefault(); this.format('i'); return;
      case 'formatUnderline': e.preventDefault(); this.format('u'); return;
      default: break;
    }
    e.preventDefault();
    if (!type.startsWith('delete')) return;
    let [from, to] = target();
    const own = this.range();
    if (own[0] === own[1]) {
      const l = this.lines[this.lineAt(own[0])];
      // Backspace at the start of a line first takes away what the line is.
      if (/Backward$/.test(type) && own[0] === l.from && Object.keys(l.a).some((k) => k !== 'align')) {
        if (l.a.indent) this.line({ indent: l.a.indent > 1 ? l.a.indent - 1 : null }); else this.line({ h: null, list: null, quote: null, pre: null });
        return;
      }
      if (from === to) { if (/Backward$/.test(type)) from = Math.max(0, from - 1); else to = Math.min(this.end, to + 1); }
    }
    if (from < to) this.replace([], [from, Math.min(to, this.end)], { typing: to - from === 1 });
  }

  key(e) {
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.isComposing || this.composing) return;
    if (e.key === 'Tab' && !ctrl && !e.altKey && this.writable) { e.preventDefault(); this.format('indent', e.shiftKey ? -1 : 1); return; }
    if (!ctrl || e.altKey) return;
    const k = e.key.toLowerCase();
    const does = { z: () => this.history(e.shiftKey ? 'redo' : 'undo'), y: () => this.history('redo'), b: () => this.format('b'), i: () => this.format('i'), u: () => this.format('u'), k: () => this.askLink?.() }[k];
    if (!does) return;
    e.preventDefault();
    e.stopPropagation();
    if (this.writable) does();
  }

  click(e) {
    const el = e.target.closest('.dl');
    // The box of a checklist's item stands before its words.
    if (el?.matches('.check, .checked') && this.writable) {
      const box = el.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(el).paddingLeft);
      if (e.clientX < box.left + pad && e.clientX > box.left + pad - 30) {
        const l = this.lines[[...this.text.children].indexOf(el)];
        if (l) this.line({ list: l.a.list === 'checked' ? 'check' : 'checked' }, [l.from, l.from]);
        return;
      }
    }
    const link = e.target.closest('[data-a]');
    if (link && (e.ctrlKey || e.metaKey || !this.writable)) { const url = this.linkAt(this.placeOf(link.firstChild, 1))?.link; if (url) this.openLink?.(url); }
  }

  copy(e) {
    const [from, to] = this.range();
    if (from === to) return;
    const piece = slice(this.sync.text, from, to);
    const lines = linesOf(piece);
    const numbers = numbersOf(lines);
    e.preventDefault();
    e.clipboardData.setData('text/plain', textOf(piece));
    // A part of one line is words only; whole lines stay lines.
    const html = lines.length === 1 && !textOf(piece).endsWith('\n') ? lineHtml(lines[0], 0).replace(/^<div[^>]*>/, '<span data-words="1">').replace(/<\/div>$/, '</span>') : lines.map((l, i) => lineHtml(l, numbers[i])).join('');
    e.clipboardData.setData('text/html', html);
  }

  paste(e) {
    e.preventDefault();
    if (!this.writable) return;
    const html = e.clipboardData.getData('text/html');
    const plain = e.clipboardData.getData('text/plain');
    const here = this.lines[this.lineAt(this.range()[0])];
    let piece;
    if (html && !here.a.pre) {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      piece = readHtml(doc.body, { exact: Boolean(doc.body.querySelector('[data-l], [data-words]')) });
      // One line (words, not a paragraph): into the line here, which stays what it is.
      const words = textOf(piece);
      if (words.indexOf('\n') === words.length - 1 && !/<(p|div|h\d|li|pre|blockquote)\b/i.test(doc.body.innerHTML)) piece = slice(piece, 0, words.length - 1);
      else if (words.indexOf('\n') === words.length - 1 && here.runs.length) piece = slice(piece, 0, words.length - 1);
      else if (words.includes('\n') && this.range()[0] > here.from) {
        // Several lines into the middle of one: what stands before the cursor stays the line it was.
        const at = words.indexOf('\n');
        piece = [...slice(piece, 0, at), insert('\n', here.a), ...slice(piece, at + 1, words.length)];
      }
    } else {
      const looks = this.looksAt(this.range()[0]);
      piece = [];
      for (const s of readText(plain)) for (const part of s.i.split(/(\n)/)) if (part) push(piece, insert(part, part === '\n' ? here.a : looks));
    }
    if (piece.length) this.replace(piece);
  }

  // ───────── an input method writes into the page

  /** The page as it is now becomes the document. */
  read() {
    this.readBack = false;
    const now = readHtml(this.text, { exact: true });
    if (!now.length) push(now, insert('\n'));
    const d = diff(this.sync.text, now);
    if (d.length) {
      this.quiet = true;
      this.sync.edit(d, { typing: true });
      this.quiet = false;
      this.lines = linesOf(this.sync.text);
      for (const o of this.others.values()) o.at = o.at.map((p) => moved(d, p, false));
      // (The browser made or joined lines: all of them are drawn again.)
      if (this.text.children.length !== this.keys.length) this.keys = [];
      this.redraw = true;
    }
    const s = document.getSelection();
    if (s?.rangeCount && this.text.contains(s.focusNode)) this.sel = [this.placeOf(s.anchorNode, s.anchorOffset), this.placeOf(s.focusNode, s.focusOffset)];
  }

  composed() {
    if (!this.composing) return;
    this.read();
    this.composing = false;
    this.nextLooks = null;
    const [from, to] = [this.composeAt, Math.max(...this.sel)];
    if (to > from && this.lineAt(from) === this.lineAt(to)) {
      const d = push([], { k: from });
      for (const x of slice(this.sync.text, from, to)) {
        const set = { ...Object.fromEntries(Object.keys(x.a ?? {}).map((k) => [k, null])), ...this.composeLooks };
        push(d, keep(x.i.length, Object.fromEntries(Object.entries(set).filter(([k, v]) => (x.a?.[k] ?? null) !== v))));
      }
      if (trim(d).length) { this.quiet = true; this.sync.edit(d, { typing: true }); this.quiet = false; this.redraw = true; }
    }
    if (this.redraw) { this.redraw = false; this.draw(); this.reveal(); }
    for (const [fn, msg] of this.waiting.splice(0)) fn(msg);
    this.selected(false);
  }

  /** Messages of the server while a syllable is being written wait for its end. */
  receive(fn, msg) { if (this.composing) this.waiting.push([fn, msg]); else fn(msg); }

  // ───────── the others

  setOther(id, name, at) {
    if (at) this.others.set(id, { name, at: at.map(Number), since: Date.now() }); else this.others.delete(id);
    this.drawCursors();
  }
  drawCursors() {
    if (!this.lines.length || this.composing) return;
    const origin = this.layer.getBoundingClientRect();
    const parts = [];
    for (const [id, o] of this.others) {
      const color = colorOfPerson(id);
      const [a, b] = [Math.min(...o.at), Math.max(...o.at)].map((p) => Math.min(p, this.end));
      if (a !== b) {
        const r = document.createRange();
        try { r.setStart(...this.pointOf(a)); r.setEnd(...this.pointOf(b)); } catch { continue; }
        for (const q of [...r.getClientRects()].slice(0, 400)) if (q.width && q.height) parts.push(`<i class="doc-sel" style="left:${q.left - origin.left}px;top:${q.top - origin.top}px;width:${q.width}px;height:${q.height}px;background:${color}"></i>`);
      }
      const [node, offset] = this.pointOf(Math.min(o.at[1], this.end));
      const r = document.createRange();
      try { r.setStart(node, offset); } catch { continue; }
      let box = r.getClientRects()[0];
      if (!box) { const el = node.nodeType === 3 ? node.parentElement : node; const e = el.getBoundingClientRect(); const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0; box = { left: e.left + pad, top: e.top, height: e.height }; }
      const name = document.createElement('b');
      name.textContent = o.name;
      name.style.background = color;
      parts.push(`<span class="doc-caret" data-who="${Number(id)}" style="left:${box.left - origin.left}px;top:${box.top - origin.top}px;height:${box.height}px;background:${color}">${name.outerHTML}</span>`);
    }
    this.layer.innerHTML = parts.join('');
  }
}
