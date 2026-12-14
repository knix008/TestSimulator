// Several cursors at once in the Markdown editor.
//
// The main selection is the page's own (the browser draws it and moves it); the others live in
// `editor.extra` and are drawn here: a thin caret for each, their selected text painted with the CSS
// highlight API. Typing, deleting, Enter, Tab, paste, cut and the arrow keys then act on every one of
// them in one step (one undo). Added with Alt+click (Alt+drag: the same columns on several lines),
// Ctrl+Alt+Up/Down, Ctrl+D (the next match of the selection) and Ctrl+Shift+D (every match); Esc or a
// plain click leaves the main one only.

const WORD = /[\p{L}\p{N}_]/u;
export const posCmp = (a, b) => a.line - b.line || a.ch - b.ch;
const minPos = (a, b) => (posCmp(a, b) <= 0 ? a : b);
const maxPos = (a, b) => (posCmp(a, b) <= 0 ? b : a);

/** Where a position ends up after the text from…oldEnd became text ending at newEnd. */
export function shiftPos(p, oldEnd, newEnd) {
  if (posCmp(p, oldEnd) < 0) return p;
  if (p.line === oldEnd.line) return { line: newEnd.line, ch: newEnd.ch + (p.ch - oldEnd.ch) };
  return { line: p.line + (newEnd.line - oldEnd.line), ch: p.ch };
}

/** The start of the word before ch (Ctrl+Left, Ctrl+Backspace). */
export function wordLeft(line, ch) {
  let k = ch;
  while (k > 0 && /\s/.test(line[k - 1])) k--;
  const word = WORD.test(line[k - 1] ?? '');
  while (k > 0 && !/\s/.test(line[k - 1]) && WORD.test(line[k - 1]) === word) k--;
  return k;
}

/** The end of the word after ch (Ctrl+Right, Ctrl+Delete). */
export function wordRight(line, ch) {
  let k = ch;
  while (k < line.length && /\s/.test(line[k])) k++;
  const word = WORD.test(line[k] ?? '');
  while (k < line.length && !/\s/.test(line[k]) && WORD.test(line[k]) === word) k++;
  return k;
}

const cursorMethods = {
  /** Every selection, the main one first: [{ anchor, head }]. */
  selections() {
    return [this.getSelection(), ...this.extra.map((s) => ({ anchor: { ...s.anchor }, head: { ...s.head } }))];
  },

  hasCursors() { return this.extra.length > 0; },

  /** Sets the selections (`primary`: the index of the main one); overlapping ones become one. */
  normalizeSelections(list, primary = 0) {
    const items = list.map((s, i) => {
      const sel = this.clampSel(s);
      return { sel, i, from: minPos(sel.anchor, sel.head), to: maxPos(sel.anchor, sel.head) };
    }).sort((a, b) => posCmp(a.from, b.from));
    const kept = [];
    for (const it of items) {
      const last = kept[kept.length - 1];
      const overlaps = last && (posCmp(it.from, last.to) < 0 || (!posCmp(it.from, last.to) && (!posCmp(it.from, it.to) || !posCmp(last.from, last.to))));
      if (overlaps) {
        const to = maxPos(last.to, it.to);
        if (posCmp(last.from, last.to) || posCmp(it.from, it.to)) last.sel = { anchor: last.from, head: to };
        last.to = to;
        last.main = last.main || it.i === primary;
      } else kept.push({ ...it, main: it.i === primary });
    }
    const main = kept.find((k) => k.main) ?? kept[kept.length - 1];
    this.sel = main.sel;
    this.extra = kept.filter((k) => k !== main).map((k) => k.sel);
    if (!this.extra.length) this.cursorGoal = null;
  },

  /** Sets several selections and shows them. */
  setSelections(list, primary = 0, { scroll = true } = {}) {
    if (!list.length) return;
    this.normalizeSelections(list, primary);
    this.unfoldAround(this.sel.head.line);
    this.updateActive();
    this.applySelection();
    if (scroll) this.scrollToCursor();
    this.host.onSelection?.(this);
  },

  /** Back to the main cursor only. */
  clearCursors() {
    if (!this.extra.length) return;
    this.extra = [];
    this.cursorGoal = null;
    this.updateActive();
    this.drawCursors();
  },

  /**
   * One edit at every selection: fn({ from, to, anchor, head }, index, rank) → { from, to, text,
   * select?(from, end) } or null (that selection stays). Applied from the bottom up in one undo step.
   */
  multiEdit(fn, kind = 'edit') {
    const sels = this.selections();
    const ranked = sels.map((s, k) => ({ k, from: minPos(s.anchor, s.head) })).sort((a, b) => posCmp(a.from, b.from));
    const rank = new Map(ranked.map((r, n) => [r.k, n]));
    const items = sels.map((s, k) => {
      const from = minPos(s.anchor, s.head);
      const to = maxPos(s.anchor, s.head);
      const r = fn({ from, to, anchor: s.anchor, head: s.head }, k, rank.get(k));
      return r ? { k, ...r } : { k, keep: s, from, to };
    }).sort((a, b) => posCmp(b.from, a.from) || posCmp(b.to, a.to));
    this.inMulti = true;
    // Deleting key after key is one undo step, as with one cursor (typing merges in pushHistory).
    this.pushHistory(kind, kind === 'delete' && this.lastEdit.kind === 'delete' && Date.now() - this.lastEdit.at < 900);
    const results = new Array(sels.length);
    let limit = null;
    for (const it of items) {
      if (it.keep) { results[it.k] = { anchor: { ...it.keep.anchor }, head: { ...it.keep.head } }; limit = it.from; continue; }
      let to = this.clampPos(it.to);
      if (limit && posCmp(to, limit) > 0) to = limit;
      const from = posCmp(it.from, to) > 0 ? to : this.clampPos(it.from);
      const end = this.applyReplace(from, to, it.text);
      for (const r of results) if (r) { r.anchor = shiftPos(r.anchor, to, end); r.head = shiftPos(r.head, to, end); }
      results[it.k] = it.select ? it.select(from, end) : { anchor: end, head: end };
      limit = from;
    }
    this.inMulti = false;
    this.normalizeSelections(results, 0);
    this.afterEdit();
  },

  /** beforeinput while there are several cursors; true when handled. */
  multiInput(e) {
    const type = e.inputType;
    if (type === 'insertText' || type === 'insertReplacementText') {
      e.preventDefault();
      const data = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
      if (data) this.multiEdit((s) => ({ from: s.from, to: s.to, text: data }), data === ' ' ? 'space' : 'type');
      return true;
    }
    if (type === 'insertParagraph' || type === 'insertLineBreak') {
      e.preventDefault();
      this.multiEdit((s) => ({ from: s.from, to: s.to, text: '\n' }), 'newline');
      return true;
    }
    if (type.startsWith('delete')) {
      e.preventDefault();
      this.multiEdit((s) => {
        if (posCmp(s.from, s.to)) return { from: s.from, to: s.to, text: '' };
        const r = this.deletionAt(type, s.from, { simple: true });
        return r ? { from: r.a, to: r.b, text: '' } : null;
      }, 'delete');
      return true;
    }
    if (type === 'insertFromPaste' || type === 'insertFromDrop' || type.startsWith('format')) { e.preventDefault(); return true; }
    return false;
  },

  /** Keys while there are several cursors; true when handled. */
  multiKey(e) {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') { e.preventDefault(); this.clearCursors(); return true; }
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) && !e.altKey) {
      e.preventDefault();
      this.moveCursors(e.key, e.shiftKey, mod);
      return true;
    }
    if (e.key === 'Tab' && !mod && !e.altKey) {
      e.preventDefault();
      const unit = this.options.useTab ? '\t' : ' '.repeat(this.options.tabSize);
      if (e.shiftKey) {
        this.multiEdit((s) => {
          const text = this.lines[s.head.line];
          const n = text.startsWith('\t') ? 1 : Math.min(this.options.tabSize, /^ */.exec(text)[0].length);
          return n ? { from: { line: s.head.line, ch: 0 }, to: { line: s.head.line, ch: n }, text: '', select: () => ({ anchor: { line: s.head.line, ch: Math.max(0, s.head.ch - n) }, head: { line: s.head.line, ch: Math.max(0, s.head.ch - n) } }) } : null;
        }, 'indent');
      } else this.multiEdit((s) => ({ from: s.from, to: s.to, text: unit }), 'type');
      return true;
    }
    return false;
  },

  /** Moves every cursor by a key (Shift: extends its selection; Ctrl: by words). */
  moveCursors(key, extend, word) {
    const list = this.selections().map((s) => {
      const from = minPos(s.anchor, s.head);
      const to = maxPos(s.anchor, s.head);
      let h;
      if (!extend && posCmp(from, to) && (key === 'ArrowLeft' || key === 'ArrowRight')) h = key === 'ArrowLeft' ? from : to;
      else h = this.stepPos(s.head, key, word);
      return { anchor: extend ? s.anchor : h, head: h };
    });
    this.setSelections(list, 0);
  },

  /** A position moved by one key. */
  stepPos(p, key, word) {
    const line = this.lines[p.line];
    const last = this.lines.length - 1;
    switch (key) {
      case 'ArrowLeft':
        if (p.ch === 0) return p.line ? { line: p.line - 1, ch: this.lines[p.line - 1].length } : p;
        return { line: p.line, ch: word ? wordLeft(line, p.ch) : p.ch - (/[\uDC00-\uDFFF]/.test(line[p.ch - 1]) ? 2 : 1) };
      case 'ArrowRight':
        if (p.ch >= line.length) return p.line < last ? { line: p.line + 1, ch: 0 } : p;
        return { line: p.line, ch: word ? wordRight(line, p.ch) : p.ch + (/[\uD800-\uDBFF]/.test(line[p.ch]) ? 2 : 1) };
      case 'ArrowUp':
        return p.line ? { line: p.line - 1, ch: Math.min(p.ch, this.lines[p.line - 1].length) } : { line: 0, ch: 0 };
      case 'ArrowDown':
        return p.line < last ? { line: p.line + 1, ch: Math.min(p.ch, this.lines[p.line + 1].length) } : { line: last, ch: this.lines[last].length };
      case 'Home': {
        // The first character after the indentation, then the very start.
        const indent = /^\s*/.exec(line)[0].length;
        return { line: p.line, ch: p.ch === indent ? 0 : indent };
      }
      case 'End': return { line: p.line, ch: line.length };
      default: return p;
    }
  },

  /** A cursor on the line above (-1) or below (1) the topmost or lowest one. */
  addCursor(direction) {
    const list = this.selections();
    if (this.cursorGoal == null) this.cursorGoal = this.sel.head.ch;
    const heads = list.map((s) => s.head);
    const edge = heads.reduce((m, h) => ((direction < 0 ? posCmp(h, m) < 0 : posCmp(h, m) > 0) ? h : m));
    const line = edge.line + direction;
    if (line < 0 || line >= this.lines.length) return;
    const p = { line, ch: Math.min(this.cursorGoal, this.lines[line].length) };
    const goal = this.cursorGoal;
    this.setSelections([{ anchor: p, head: p }, ...list], 0);
    this.cursorGoal = goal;
  },

  /** The word at a position: { from, to } or null. */
  wordAt(p) {
    const line = this.lines[p.line] ?? '';
    let s = p.ch;
    let t = p.ch;
    while (s > 0 && WORD.test(line[s - 1])) s--;
    while (t < line.length && WORD.test(line[t])) t++;
    return s === t ? null : { from: { line: p.line, ch: s }, to: { line: p.line, ch: t } };
  },

  /** Ctrl+D: the word at the cursor, then each next match of the selected text gets a cursor too. */
  selectNextOccurrence() {
    const { from, to } = this.selectionRange();
    if (!posCmp(from, to)) {
      const w = this.wordAt(from);
      if (!w) return;
      this.occurrenceWhole = true;
      this.setSelections([{ anchor: w.from, head: w.to }, ...this.extra], 0);
      return;
    }
    const needle = this.textBetween(from, to);
    if (needle.includes('\n')) return;
    const matches = this.findAll(needle, { matchCase: true, wholeWord: Boolean(this.occurrenceWhole) });
    const taken = this.selections();
    const isTaken = (m) => taken.some((s) => !posCmp(minPos(s.anchor, s.head), m.from) && !posCmp(maxPos(s.anchor, s.head), m.to));
    const after = maxPos(this.sel.anchor, this.sel.head);
    const next = matches.find((m) => posCmp(m.from, after) >= 0 && !isTaken(m)) ?? matches.find((m) => !isTaken(m));
    if (!next) return;
    this.setSelections([{ anchor: next.from, head: next.to }, ...taken], 0);
  },

  /** Ctrl+Shift+D: every match of the selection (or the word at the cursor) gets a cursor. */
  selectAllOccurrences() {
    let { from, to } = this.selectionRange();
    // A word Ctrl+D picked matches whole words; text selected by hand matches anywhere.
    let whole = Boolean(this.occurrenceWhole);
    if (!posCmp(from, to)) {
      const w = this.wordAt(from);
      if (!w) return;
      ({ from, to } = w);
      whole = true;
    }
    const needle = this.textBetween(from, to);
    if (needle.includes('\n')) return;
    const matches = this.findAll(needle, { matchCase: true, wholeWord: whole });
    if (!matches.length) return;
    const main = Math.max(0, matches.findIndex((m) => !posCmp(m.from, from)));
    this.setSelections(matches.map((m) => ({ anchor: m.from, head: m.to })), main);
  },

  /** The text position under a point of the window, or null. */
  posAt(x, y) {
    const range = this.doc.caretRangeFromPoint?.(x, y);
    if (!range || !this.el.contains(range.startContainer)) return null;
    return this.domToPos(range.startContainer, range.startOffset);
  },

  /** Alt+click adds (or takes away) a cursor; Alt+drag selects the same columns on several lines. */
  altMouseDown(e) {
    const at = this.posAt(e.clientX, e.clientY);
    if (!at) return false;
    e.preventDefault();
    this.el.focus({ preventScroll: true });
    const before = this.selections();
    const doc = this.doc;
    let moved = false;
    const move = (ev) => {
      const to = this.posAt(ev.clientX, ev.clientY);
      if (!to) return;
      if (!moved && to.line === at.line && Math.abs(ev.clientX - e.clientX) < 4) return;
      moved = true;
      const a = Math.min(at.line, to.line);
      const b = Math.max(at.line, to.line);
      const list = [];
      for (let l = a; l <= b; l++) {
        const len = this.lines[l].length;
        list.push({ anchor: { line: l, ch: Math.min(at.ch, len) }, head: { line: l, ch: Math.min(to.ch, len) } });
      }
      this.setSelections(list, to.line >= at.line ? list.length - 1 : 0, { scroll: false });
    };
    const up = () => {
      doc.removeEventListener('mousemove', move, true);
      doc.removeEventListener('mouseup', up, true);
      if (moved) return;
      const same = before.findIndex((s) => !posCmp(s.head, at) && !posCmp(s.anchor, at));
      if (same >= 0 && before.length > 1) { before.splice(same, 1); this.setSelections(before, 0); } else this.setSelections([{ anchor: at, head: at }, ...before], 0);
    };
    doc.addEventListener('mousemove', move, true);
    doc.addEventListener('mouseup', up, true);
    return true;
  },

  /** Copy / cut with several selections: their texts, one per line. */
  multiCopy(e, cut) {
    e.preventDefault();
    const sels = this.selections().map((s) => ({ from: minPos(s.anchor, s.head), to: maxPos(s.anchor, s.head) })).sort((a, b) => posCmp(a.from, b.from));
    const empty = sels.every((s) => !posCmp(s.from, s.to));
    const texts = empty ? [...new Set(sels.map((s) => s.from.line))].map((l) => this.lines[l]) : sels.map((s) => this.textBetween(s.from, s.to));
    e.clipboardData?.setData('text/plain', texts.join('\n'));
    if (cut && !empty) this.multiEdit((s) => (posCmp(s.from, s.to) ? { from: s.from, to: s.to, text: '' } : null), 'cut');
  },

  /** Paste with several cursors: one line each when the counts match, else the whole text at each. */
  multiPaste(text) {
    const parts = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
    const count = this.extra.length + 1;
    this.multiEdit((s, k, rank) => ({ from: s.from, to: s.to, text: parts.length === count ? parts[rank] : text }), 'paste');
  },

  // ───────────────────────── drawing the other cursors (and the block cursor of Vim's normal mode)

  /** The rectangle of a position on screen. */
  rectAt(pos) {
    const p = this.posToDom(pos);
    if (!p) return null;
    const range = this.doc.createRange();
    try { range.setStart(p.node, p.offset); range.collapse(true); } catch { return null; }
    const rects = range.getClientRects();
    if (rects.length) return rects[rects.length - 1];
    const el = p.node.nodeType === 1 ? p.node : p.node.parentElement;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.left, top: r.top, bottom: r.bottom, height: r.height };
  },

  drawCursors() {
    const block = Boolean(this.vim?.blockCaret()) && this.hasFocus();
    const paint = this.win.CSS?.highlights;
    if (!this.extra.length && !block) {
      if (this.caretLayer?.childElementCount) this.caretLayer.replaceChildren();
      if (this.paintedMulti) { paint?.delete('md-multi'); this.paintedMulti = false; }
      return;
    }
    if (!this.caretLayer || this.caretLayer.ownerDocument !== this.doc) {
      this.caretLayer?.remove();
      this.caretLayer = this.doc.createElement('div');
      this.caretLayer.className = 'md-carets';
      this.caretLayer.setAttribute('aria-hidden', 'true');
    }
    if (this.caretLayer.parentNode !== this.scroller) this.scroller.append(this.caretLayer);
    const base = this.scroller.getBoundingClientRect();
    const place = (rect, cls, width) => {
      const c = this.doc.createElement('div');
      c.className = cls;
      Object.assign(c.style, {
        left: `${rect.left - base.left + this.scroller.scrollLeft}px`,
        top: `${rect.top - base.top + this.scroller.scrollTop}px`,
        height: `${rect.height || (rect.bottom - rect.top)}px`,
        ...(width ? { width: `${width}px` } : {}),
      });
      return c;
    };
    const parts = [];
    for (const s of this.extra) {
      const rect = this.rectAt(s.head);
      if (rect) parts.push(place(rect, 'md-caret'));
    }
    if (block) {
      const head = this.sel.head;
      const rect = this.rectAt(head);
      if (rect) {
        const next = this.lines[head.line].length > head.ch ? this.rectAt({ line: head.line, ch: head.ch + 1 }) : null;
        const width = next && next.top === rect.top && next.left > rect.left ? next.left - rect.left : Math.max(7, (rect.height || 16) * 0.5);
        parts.push(place(rect, 'md-caret is-block', width));
      }
    }
    this.caretLayer.replaceChildren(...parts);
    // The selected text of the other selections.
    if (paint && typeof this.win.Highlight !== 'undefined') {
      const ranges = [];
      for (const s of this.extra) {
        if (!posCmp(s.anchor, s.head)) continue;
        const a = this.posToDom(minPos(s.anchor, s.head));
        const b = this.posToDom(maxPos(s.anchor, s.head));
        if (!a || !b) continue;
        const r = this.doc.createRange();
        try { r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset); ranges.push(r); } catch { /* hidden line */ }
      }
      paint.set('md-multi', new this.win.Highlight(...ranges));
      this.paintedMulti = true;
    }
  },
};

/** Adds the methods above to the editor class. */
export function installCursors(EditorClass) {
  for (const [name, fn] of Object.entries(cursorMethods)) EditorClass.prototype[name] = fn;
}
