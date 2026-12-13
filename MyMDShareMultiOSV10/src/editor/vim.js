// Vim key bindings for the Markdown editor (Settings › Editor › Vim key bindings).
//
// Modes: normal (a block cursor), insert, visual, visual line. In normal and visual mode every key is
// a command, read from `buf` as it grows: [count] command, where a command is a motion, an operator
// (d c y > < g~ gu gU) with a motion, a text object or itself (dd, cc, yy, >>), or one of the other
// commands below. ":" and "/" open a command line under the note. The text model is the editor's:
// every change goes through it, so undo, the reading view and saving work as always.
//
// Motions   h j k l  w W b B e E ge gE  0 ^ $ _ |  gg G  { }  %  f F t T ; ,  H M L  + - Enter
// Objects   iw aw iW aW  i" a" i' a' i` a`  i( a( ib ab  i[ a[  i{ a{ iB aB  i< a<  ip ap
// Changes   x X s S D C Y p P r J ~ o O i a I A u Ctrl+R .  Ctrl+A Ctrl+X
// Others    v V  n N * #  zz zt zb  za zc zo zR zM  Ctrl+D Ctrl+U Ctrl+F Ctrl+B Ctrl+E Ctrl+Y  ZZ ZQ
// Ex        :w :q :wq :x :q! :e name :<line> :s/a/b/g :%s/a/b/g :noh :sp :vs :tabnew :bn :bp :set nu/nonu

const PENDING = Symbol('pending');
const WORDCH = /[\p{L}\p{N}_]/u;
const posCmp = (a, b) => a.line - b.line || a.ch - b.ch;
const minPos = (a, b) => (posCmp(a, b) <= 0 ? a : b);
const maxPos = (a, b) => (posCmp(a, b) <= 0 ? b : a);

/** 0: space or line break, 1: a word, 2: punctuation (W, B, E: every non-space is 1). */
const cls = (c, big) => (c === undefined || /\s/.test(c) ? 0 : big || WORDCH.test(c) ? 1 : 2);

export function wordForward(t, o, big) {
  const n = t.length;
  if (o >= n) return n;
  const c = cls(t[o], big);
  if (c) while (o < n && cls(t[o], big) === c) o++;
  while (o < n && cls(t[o], big) === 0) {
    if (t[o] === '\n') { o++; if (o >= n || t[o] === '\n') return o; continue; }
    o++;
  }
  return o;
}

export function wordEnd(t, o, big) {
  const n = t.length;
  o++;
  while (o < n && cls(t[o], big) === 0) o++;
  if (o >= n) return n - 1;
  const c = cls(t[o], big);
  while (o + 1 < n && cls(t[o + 1], big) === c) o++;
  return o;
}

export function wordBack(t, o, big) {
  if (o <= 0) return 0;
  o--;
  while (o > 0 && cls(t[o], big) === 0) {
    if (t[o] === '\n' && t[o - 1] === '\n') return o;
    o--;
  }
  const c = cls(t[o], big);
  while (o > 0 && cls(t[o - 1], big) === c && c !== 0) o--;
  return o;
}

export function wordEndBack(t, o, big) {
  const c = cls(t[o], big);
  if (c) while (o > 0 && cls(t[o], big) === c) o--;
  while (o > 0 && cls(t[o], big) === 0) {
    if (t[o] === '\n' && t[o - 1] === '\n') return o;
    o--;
  }
  return Math.max(0, o);
}

const PAIRS = { '(': ')', '[': ']', '{': '}', '<': '>' };
const CLOSERS = { ')': '(', ']': '[', '}': '{', '>': '<' };

export class Vim {
  constructor(editor) {
    this.ed = editor;
    this.buf = '';
    this.reg = { text: '', linewise: false };
    this.lastFind = null;
    this.search = null;
    this.lastChange = null;
    this.recording = null;
    this.vAnchor = null;
    this.vHead = null;
    this.mode = 'normal';
    this.setMode('normal');
  }

  destroy() {
    this.closeLine();
    this.ed.el.classList.remove('vim-normal', 'vim-visual');
    delete this.ed.el.dataset.vim;
    this.ed.host.onVimMode?.(null);
  }

  blocksInput() { return this.mode !== 'insert'; }
  blockCaret() { return this.mode === 'normal'; }

  setMode(mode, message = '') {
    this.mode = mode;
    const el = this.ed.el;
    el.classList.toggle('vim-normal', mode === 'normal');
    el.classList.toggle('vim-visual', mode === 'visual' || mode === 'vline');
    el.dataset.vim = mode;
    this.ed.host.onVimMode?.(mode, message);
    this.ed.drawCursors?.();
  }

  // ───────────────────────── positions

  get lines() { return this.ed.lines; }
  cur() { return this.mode === 'visual' || this.mode === 'vline' ? { ...this.vHead } : { ...this.ed.sel.head }; }
  lastLine() { return this.lines.length - 1; }
  lineLen(l) { return this.lines[l]?.length ?? 0; }
  /** In normal mode the cursor sits on a character: never after the last one. */
  clampN(p) {
    const line = Math.max(0, Math.min(this.lastLine(), p.line));
    const len = this.lineLen(line);
    return { line, ch: Math.max(0, Math.min(p.ch, Math.max(0, len - 1))) };
  }
  text() { return this.ed.value; }
  toOff(p) { let o = 0; for (let l = 0; l < p.line; l++) o += this.lines[l].length + 1; return o + p.ch; }
  toPos(o) {
    let l = 0;
    while (l < this.lines.length - 1 && o > this.lines[l].length) { o -= this.lines[l].length + 1; l++; }
    return { line: l, ch: Math.max(0, Math.min(o, this.lines[l].length)) };
  }
  firstNonBlank(l) { return { line: l, ch: /^\s*/.exec(this.lines[l] ?? '')[0].length }; }

  put(p) {
    const at = this.clampN(p);
    this.ed.setSelection(at, at);
    this.ed.drawCursors?.();
  }

  showVisual() {
    const a = this.vAnchor;
    const h = this.vHead;
    if (this.mode === 'vline') {
      const top = Math.min(a.line, h.line);
      const bottom = Math.max(a.line, h.line);
      const start = { line: top, ch: 0 };
      const end = { line: bottom, ch: this.lineLen(bottom) };
      if (posCmp(h, a) >= 0) this.ed.setSelection(start, end); else this.ed.setSelection(end, start);
      return;
    }
    // The character under the far end is in the selection too.
    if (posCmp(h, a) >= 0) this.ed.setSelection(a, { line: h.line, ch: Math.min(h.ch + 1, this.lineLen(h.line)) });
    else this.ed.setSelection({ line: a.line, ch: Math.min(a.ch + 1, this.lineLen(a.line)) }, h);
  }

  /** A selection made with the mouse in normal mode starts visual mode. */
  selectionChanged() {
    if (this.mode !== 'normal' || this.ed.settingSelection) return;
    const { anchor, head } = this.ed.sel;
    if (!posCmp(anchor, head)) {
      // A click after the end of a line: on its last character.
      const c = this.clampN(head);
      if (posCmp(c, head)) this.put(c); else this.ed.drawCursors?.();
      return;
    }
    this.vAnchor = { ...anchor };
    this.vHead = posCmp(head, anchor) > 0 ? { line: head.line, ch: Math.max(0, head.ch - 1) } : { ...head };
    this.setMode('visual');
  }

  // ───────────────────────── keys

  /** The key as Vim reads it; with a Korean (or other) input method on, the key of the same place. */
  keyOf(e) {
    let k = e.key;
    if (k === 'Process' || k === 'Unidentified' || (k && k.length === 1 && /[ㄱ-힝]/.test(k))) {
      const code = e.code ?? '';
      if (/^Key[A-Z]$/.test(code)) k = e.shiftKey ? code.slice(3) : code.slice(3).toLowerCase();
      else if (/^Digit\d$/.test(code)) k = code.slice(5);
      else return null;
    }
    return k;
  }

  /** A key in the editor; true when Vim used it (the editor then does nothing more). */
  onKey(e) {
    if (this.lineEl && this.lineEl.contains(e.target)) return false;
    const key = this.keyOf(e);
    if (!key) return this.mode !== 'insert';
    const ctrl = e.ctrlKey || e.metaKey;
    if (this.mode === 'insert') {
      if (key === 'Escape' || (ctrl && key === '[')) { e.preventDefault(); this.leaveInsert(); return true; }
      return false;
    }
    if (e.altKey) return false;
    if (ctrl) {
      const handled = this.ctrlKey(key.toLowerCase());
      if (handled) { e.preventDefault(); e.stopPropagation(); }
      return handled;
    }
    if (/^F\d+$/.test(key)) return false;
    e.preventDefault();
    if (key === 'Escape') {
      if (this.buf) { this.buf = ''; return true; }
      if (this.mode !== 'normal') { this.leaveVisual(); return true; }
      return true;
    }
    const named = { ArrowLeft: 'h', ArrowRight: 'l', ArrowUp: 'k', ArrowDown: 'j', Backspace: 'h', Enter: '+', Home: '0', End: '$', ' ': 'l', Delete: 'x' };
    const k = key.length === 1 ? key : named[key];
    if (!k) return true;
    this.feed(k);
    return true;
  }

  ctrlKey(k) {
    const half = () => Math.max(1, Math.floor(this.visibleLines() / 2));
    if (k === 'r') { this.redo(); return true; }
    if (k === 'd' || k === 'u') { this.scrollBy(k === 'd' ? half() : -half(), true); return true; }
    if (k === 'f' || k === 'b') { this.scrollBy((k === 'f' ? 1 : -1) * Math.max(1, this.visibleLines() - 2), true); return true; }
    if (k === 'e' || k === 'y') { this.ed.scroller.scrollTop += (k === 'e' ? 1 : -1) * this.lineHeight(); return true; }
    if (k === 'a' || k === 'x') { this.increment(k === 'a' ? 1 : -1); return true; }
    if (k === '[') { if (this.mode !== 'normal') this.leaveVisual(); this.buf = ''; return true; }
    return false;
  }

  lineHeight() { return this.ed.lineEls?.[0]?.offsetHeight || 24; }
  visibleLines() { return Math.max(1, Math.floor(this.ed.scroller.clientHeight / this.lineHeight())); }

  scrollBy(lines, moveCursor) {
    this.ed.scroller.scrollTop += lines * this.lineHeight();
    if (moveCursor) {
      const c = this.cur();
      this.moveTo({ line: Math.max(0, Math.min(this.lastLine(), c.line + lines)), ch: c.ch });
    }
  }

  feed(k) {
    this.buf += k;
    let result;
    try { result = this.exec(this.buf); } catch (error) {
      if (error === PENDING) return;
      this.buf = '';
      throw error;
    }
    if (result !== PENDING) this.buf = '';
  }

  // ───────────────────────── reading a command

  exec(buf) {
    let i = 0;
    const next = () => { if (i >= buf.length) throw PENDING; return buf[i++]; };
    const peek = () => buf[i];
    const readCount = () => {
      let s = '';
      while (i < buf.length && /[0-9]/.test(buf[i]) && !(s === '' && buf[i] === '0')) s += buf[i++];
      return s ? Number(s) : null;
    };
    const count1 = readCount();
    this.countGiven = count1 != null;
    const c = next();
    const visual = this.mode === 'visual' || this.mode === 'vline';
    const n = count1 ?? 1;

    // Operators: d c y > < g~ gu gU (in visual mode they act on the selection at once).
    let op = null;
    if ('dcy<>'.includes(c)) op = c;
    else if (c === 'g') {
      const g = next();
      if ('~uU'.includes(g)) op = `g${g}`;
      else return this.gCommand(g, count1, visual);
    }
    if (op) {
      if (visual) { this.visualOp(op); return true; }
      const count2 = readCount();
      this.countGiven = count1 != null || count2 != null;
      const m = next();
      const times = n * (count2 ?? 1);
      const keep = () => { if (op !== 'y') this.remember(buf); };
      // The operator twice: whole lines.
      if (m === op || (op.startsWith('g') && (m === op[1] || (m === 'g' && next() === op[1])))) {
        const cur = this.cur();
        const last = Math.min(this.lastLine(), cur.line + times - 1);
        this.operate(op, { line: cur.line, ch: 0 }, { line: last, ch: this.lineLen(last) }, true, false);
        keep();
        return true;
      }
      if (m === 'i' || m === 'a') {
        const obj = this.textObject(m, next(), times);
        if (obj) { this.operate(op, obj.from, obj.to, obj.linewise, false); keep(); }
        return true;
      }
      i--;
      const motion = this.motion(next, peek, times, true);
      if (motion) {
        const cur = this.cur();
        let to = motion.to;
        // cw on a word works like ce.
        if (op === 'c' && (m === 'w' || m === 'W') && cls(this.lines[cur.line][cur.ch], m === 'W')) {
          const t = this.text();
          let o = this.toOff(cur);
          for (let k = 0; k < times; k++) o = wordEnd(t, o - (k ? 0 : 1), m === 'W');
          to = this.toPos(o);
          this.operate(op, cur, to, false, true);
        } else {
          // dw at the end of a line keeps the line break.
          if ((m === 'w' || m === 'W') && to.line > cur.line) to = { line: cur.line, ch: this.lineLen(cur.line) };
          this.operate(op, cur, to, motion.linewise, motion.inclusive);
        }
        keep();
      }
      return true;
    }

    // Text objects in visual mode: the selection grows to the object.
    if (visual && (c === 'i' || c === 'a')) {
      const obj = this.textObject(c, next(), n);
      if (obj) { this.vAnchor = obj.from; this.vHead = obj.linewise ? { line: obj.to.line, ch: 0 } : { line: obj.to.line, ch: Math.max(0, obj.to.ch - 1) }; if (obj.linewise) this.mode = 'vline'; this.showVisual(); }
      return true;
    }

    // Commands of their own.
    switch (c) {
      case 'i': case 'a': case 'I': case 'A': case 'o': case 'O':
        if (visual) {
          // o and O: to the other end of the selection.
          if (c === 'o' || c === 'O') { [this.vAnchor, this.vHead] = [this.vHead, this.vAnchor]; this.showVisual(); }
          return true;
        }
        this.startInsert(c, buf);
        return true;
      case 'v': case 'V': this.toggleVisual(c === 'v' ? 'visual' : 'vline'); return true;
      case 'x': case 'X': case 's': case 'S': case 'D': case 'C': case 'Y': case 'p': case 'P': case 'J': case '~': case 'r':
        return this.simple(c, n, count1, next, buf, visual);
      case 'u': if (visual) { this.visualOp('gu'); return true; } this.undo(); return true;
      case 'U': if (visual) { this.visualOp('gU'); return true; } return true;
      case '.': this.repeat(n); return true;
      case ':': this.openLine(':', visual ? "'<,'>" : ''); return true;
      case '/': case '?': this.openLine(c); return true;
      case 'n': case 'N': this.searchNext(c === 'N', n); return true;
      case '*': case '#': this.searchWord(c === '#'); return true;
      case 'z': return this.zCommand(next());
      case 'Z': { const z = next(); if (z === 'Z') this.ex('x'); else if (z === 'Q') this.ex('q!'); return true; }
      default: {
        i--;
        const motion = this.motion(next, peek, n, false);
        if (motion) this.moveTo(motion.to, motion.keepCh);
        return true;
      }
    }
  }

  gCommand(g, count, visual) {
    const n = count ?? 1;
    if (g === 'g') { this.moveTo(this.firstNonBlank(count ? Math.min(this.lastLine(), count - 1) : 0)); return true; }
    if (g === 'e' || g === 'E') {
      const t = this.text();
      let o = this.toOff(this.cur());
      for (let k = 0; k < n; k++) o = wordEndBack(t, o, g === 'E');
      this.moveTo(this.toPos(o));
      return true;
    }
    if (g === 'J') { this.join(n, false); return true; }
    if (g === 'v') { if (this.lastVisual) { ({ anchor: this.vAnchor, head: this.vHead } = this.lastVisual); this.setMode(this.lastVisual.mode); this.showVisual(); } return true; }
    if (g === 'i') { if (this.lastInsert) { this.put(this.lastInsert); this.startInsert('i', 'gi', true); } return true; }
    if (g === '_') { const l = Math.min(this.lastLine(), this.cur().line + n - 1); const s = this.lines[l]; this.moveTo({ line: l, ch: Math.max(0, s.replace(/\s+$/, '').length - 1) }); return true; }
    if (g === 'x') { this.ed.host.vimCommand?.('follow'); return true; }
    if (g === 'f') { this.ed.host.vimCommand?.('follow'); return true; }
    if (g === 't' || g === 'T') { this.ed.host.vimCommand?.(g === 't' ? 'bn' : 'bp'); return true; }
    if (visual) return true;
    return true;
  }

  zCommand(z) {
    const sc = this.ed.scroller;
    const el = this.ed.lineEls[this.cur().line];
    if (z === 'z' && el) sc.scrollTop = el.offsetTop - sc.clientHeight / 2;
    else if (z === 't' && el) sc.scrollTop = el.offsetTop - 20;
    else if (z === 'b' && el) sc.scrollTop = el.offsetTop - sc.clientHeight + el.offsetHeight + 20;
    else if (z === 'a' || z === 'c' || z === 'o') {
      const line = this.cur().line;
      const folded = [...this.ed.folded].some((f) => f === line);
      if (z === 'a' || (z === 'c' && !folded) || (z === 'o' && folded)) this.ed.toggleFold(line);
    } else if (z === 'R') this.ed.foldAll(false);
    else if (z === 'M') this.ed.foldAll(true);
    this.ed.drawCursors?.();
    return true;
  }

  // ───────────────────────── motions

  /** Reads a motion (keys from next()); { to, linewise, inclusive, keepCh } or null. */
  motion(next, peek, n, forOp) {
    const c = next();
    const cur = this.cur();
    const t = () => this.text();
    const line = this.lines[cur.line];
    const vert = (to) => ({ to: { line: to, ch: this.goal ?? cur.ch }, linewise: true, keepCh: true });
    switch (c) {
      case 'h': return { to: { line: cur.line, ch: Math.max(0, cur.ch - n) } };
      case 'l': return { to: { line: cur.line, ch: Math.min(cur.ch + n, forOp ? line.length : Math.max(0, line.length - 1)) } };
      case 'j': return vert(Math.min(this.lastLine(), cur.line + n));
      case 'k': return vert(Math.max(0, cur.line - n));
      case '+': return { to: this.firstNonBlank(Math.min(this.lastLine(), cur.line + n)), linewise: true };
      case '-': return { to: this.firstNonBlank(Math.max(0, cur.line - n)), linewise: true };
      case '0': return { to: { line: cur.line, ch: 0 } };
      case '^': return { to: this.firstNonBlank(cur.line) };
      case '_': return { to: this.firstNonBlank(Math.min(this.lastLine(), cur.line + n - 1)), linewise: true };
      case '$': { const l = Math.min(this.lastLine(), cur.line + n - 1); return { to: { line: l, ch: Math.max(0, this.lineLen(l) - (forOp ? 1 : 1)) }, inclusive: true, keepCh: false, eol: true }; }
      case '|': return { to: { line: cur.line, ch: Math.min(n - 1, Math.max(0, line.length - 1)) } };
      case 'w': case 'W': { let o = this.toOff(cur); const s = t(); for (let k = 0; k < n; k++) o = wordForward(s, o, c === 'W'); return { to: this.toPos(Math.min(o, s.length)) }; }
      case 'b': case 'B': { let o = this.toOff(cur); const s = t(); for (let k = 0; k < n; k++) o = wordBack(s, o, c === 'B'); return { to: this.toPos(o) }; }
      case 'e': case 'E': { let o = this.toOff(cur); const s = t(); for (let k = 0; k < n; k++) o = wordEnd(s, o, c === 'E'); return { to: this.toPos(o), inclusive: true }; }
      case 'G': return { to: this.firstNonBlank(this.countGiven ? Math.min(this.lastLine(), n - 1) : this.lastLine()), linewise: true };
      case '{': case '}': {
        let l = cur.line;
        const step = c === '}' ? 1 : -1;
        for (let k = 0; k < n; k++) {
          l += step;
          while (l > 0 && l < this.lastLine() && this.lines[l].trim() !== '') l += step;
        }
        l = Math.max(0, Math.min(this.lastLine(), l));
        return { to: { line: l, ch: step > 0 && l === this.lastLine() ? this.lineLen(l) : 0 } };
      }
      case '%': { const p = this.matchBracket(cur); return p ? { to: p, inclusive: true } : null; }
      case 'f': case 'F': case 't': case 'T': {
        const ch = next();
        this.lastFind = { kind: c, ch };
        const p = this.findChar(cur, c, ch, n);
        return p ? { to: p, inclusive: c === 'f' || c === 't' } : null;
      }
      case ';': case ',': {
        if (!this.lastFind) return null;
        const flip = { f: 'F', F: 'f', t: 'T', T: 't' };
        const kind = c === ';' ? this.lastFind.kind : flip[this.lastFind.kind];
        const p = this.findChar(cur, kind, this.lastFind.ch, n, true);
        return p ? { to: p, inclusive: kind === 'f' || kind === 't' } : null;
      }
      case 'H': case 'M': case 'L': {
        const sc = this.ed.scroller;
        const els = this.ed.lineEls;
        const top = els.findIndex((el) => el.offsetTop + el.offsetHeight > sc.scrollTop);
        let bottom = els.findIndex((el) => el.offsetTop + el.offsetHeight > sc.scrollTop + sc.clientHeight);
        if (bottom < 0) bottom = this.lastLine();
        const l = c === 'H' ? Math.min(bottom, top + n - 1) : c === 'L' ? Math.max(top, bottom - n + 1) : Math.floor((top + bottom) / 2);
        return { to: this.firstNonBlank(Math.max(0, l)), linewise: true };
      }
      case 'g': {
        const g = next();
        if (g === 'g') return { to: this.firstNonBlank(this.countGiven ? Math.min(this.lastLine(), n - 1) : 0), linewise: true };
        if (g === 'e' || g === 'E') { let o = this.toOff(cur); const s = t(); for (let k = 0; k < n; k++) o = wordEndBack(s, o, g === 'E'); return { to: this.toPos(o), inclusive: true }; }
        return null;
      }
      default: return null;
    }
  }

  findChar(cur, kind, ch, n, again = false) {
    const line = this.lines[cur.line];
    let at = cur.ch;
    for (let k = 0; k < n; k++) {
      if (kind === 'f' || kind === 't') {
        const from = at + 1 + (again && kind === 't' && k === 0 ? 1 : 0);
        const found = line.indexOf(ch, from);
        if (found < 0) return null;
        at = found;
      } else {
        const from = at - 1 - (again && kind === 'T' && k === 0 ? 1 : 0);
        const found = from < 0 ? -1 : line.lastIndexOf(ch, from);
        if (found < 0) return null;
        at = found;
      }
    }
    if (kind === 't') at--;
    if (kind === 'T') at++;
    return { line: cur.line, ch: at };
  }

  matchBracket(cur) {
    const line = this.lines[cur.line];
    let k = cur.ch;
    while (k < line.length && !'()[]{}'.includes(line[k])) k++;
    if (k >= line.length) return null;
    const t = this.text();
    const start = this.toOff({ line: cur.line, ch: k });
    const c = t[start];
    const open = PAIRS[c] ? c : CLOSERS[c];
    const close = PAIRS[open];
    const step = PAIRS[c] ? 1 : -1;
    let depth = 0;
    for (let o = start; o >= 0 && o < t.length; o += step) {
      if (t[o] === open) depth += step;
      else if (t[o] === close) depth -= step;
      if (depth === 0) return this.toPos(o);
    }
    return null;
  }

  /** Text objects: { from, to (exclusive), linewise } or null. */
  textObject(kind, c, n) {
    const cur = this.cur();
    const inner = kind === 'i';
    const line = this.lines[cur.line];
    if (c === 'w' || c === 'W') {
      const big = c === 'W';
      let s = cur.ch;
      let e = cur.ch;
      const k = cls(line[cur.ch], big);
      while (s > 0 && cls(line[s - 1], big) === k) s--;
      while (e < line.length && cls(line[e], big) === k) e++;
      for (let r = 1; r < n; r++) { const kk = cls(line[e], big); while (e < line.length && cls(line[e], big) === kk) e++; }
      if (!inner) {
        if (e < line.length && /\s/.test(line[e])) while (e < line.length && /\s/.test(line[e])) e++;
        else while (s > 0 && /\s/.test(line[s - 1])) s--;
      }
      return { from: { line: cur.line, ch: s }, to: { line: cur.line, ch: e } };
    }
    if (c === '"' || c === "'" || c === '`') {
      const idx = [];
      for (let k = 0; k < line.length; k++) if (line[k] === c && line[k - 1] !== '\\') idx.push(k);
      let a = -1;
      let b = -1;
      for (let k = 0; k + 1 < idx.length; k += 2) if (idx[k] <= cur.ch && cur.ch <= idx[k + 1]) { a = idx[k]; b = idx[k + 1]; break; }
      if (a < 0) { const f = idx.find((x) => x > cur.ch); const g = f != null ? idx[idx.indexOf(f) + 1] : null; if (f != null && g != null) { a = f; b = g; } }
      if (a < 0) return null;
      return inner ? { from: { line: cur.line, ch: a + 1 }, to: { line: cur.line, ch: b } } : { from: { line: cur.line, ch: a }, to: { line: cur.line, ch: b + 1 } };
    }
    const map = { '(': '(', ')': '(', b: '(', '[': '[', ']': '[', '{': '{', '}': '{', B: '{', '<': '<', '>': '<' };
    if (map[c]) {
      const open = map[c];
      const close = PAIRS[open];
      const t = this.text();
      let o = this.toOff(cur);
      let start = -1;
      let depth = 0;
      for (let k = o; k >= 0; k--) {
        if (t[k] === close && k !== o) depth++;
        else if (t[k] === open) { if (depth === 0) { start = k; break; } depth--; }
      }
      if (start < 0) return null;
      depth = 0;
      let end = -1;
      for (let k = start + 1; k < t.length; k++) {
        if (t[k] === open) depth++;
        else if (t[k] === close) { if (depth === 0) { end = k; break; } depth--; }
      }
      if (end < 0) return null;
      return inner ? { from: this.toPos(start + 1), to: this.toPos(end) } : { from: this.toPos(start), to: this.toPos(end + 1) };
    }
    if (c === 'p') {
      const blank = (l) => (this.lines[l] ?? '').trim() === '';
      let a = cur.line;
      let b = cur.line;
      const kind0 = blank(cur.line);
      while (a > 0 && blank(a - 1) === kind0) a--;
      while (b < this.lastLine() && blank(b + 1) === kind0) b++;
      if (!inner) while (b < this.lastLine() && blank(b + 1)) b++;
      return { from: { line: a, ch: 0 }, to: { line: b, ch: this.lineLen(b) }, linewise: true };
    }
    return null;
  }

  // ───────────────────────── moving and changing

  moveTo(p, keepCh = false) {
    if (!keepCh) this.goal = null; else if (this.goal == null) this.goal = this.cur().ch;
    if (this.mode === 'visual' || this.mode === 'vline') {
      this.vHead = { line: p.line, ch: Math.max(0, Math.min(p.ch, Math.max(0, this.lineLen(p.line) - 1))) };
      this.showVisual();
      this.scrollTo(this.vHead);
      return;
    }
    this.put(p);
    this.ed.scrollToCursor();
  }

  scrollTo() { this.ed.scrollToCursor(); }

  /** The text of from…to (to exclusive; linewise: whole lines with their line break). */
  operate(op, from, to, linewise, inclusive) {
    const ed = this.ed;
    let a = minPos(from, to);
    let b = maxPos(from, to);
    if (linewise) { a = { line: a.line, ch: 0 }; b = { line: b.line, ch: this.lineLen(b.line) }; } else if (inclusive) b = { line: b.line, ch: Math.min(b.ch + 1, this.lineLen(b.line)) };
    const text = ed.textBetween(a, b);
    if (op === 'y') { this.yank(text, linewise, true); this.put(a); return; }
    if (op === 'd' || op === 'c') {
      this.yank(text, linewise);
      if (linewise && op === 'd') { this.deleteLines(a.line, b.line); return; }
      if (linewise && op === 'c') {
        const indent = /^\s*/.exec(this.lines[a.line])[0];
        ed.replaceRange(indent, a, b, { kind: 'vim' });
        this.enterInsert({ line: a.line, ch: indent.length });
        return;
      }
      ed.replaceRange('', a, b, { kind: 'vim' });
      if (op === 'c') this.enterInsert(a); else this.put(a);
      return;
    }
    if (op === '>' || op === '<') {
      const unit = ed.options.useTab ? '\t' : ' '.repeat(ed.options.tabSize);
      ed.mapLines(a.line, b.line, (s) => {
        if (op === '>') return s.trim() ? unit + s : s;
        if (s.startsWith('\t')) return s.slice(1);
        return s.slice(Math.min(/^ */.exec(s)[0].length, ed.options.tabSize));
      }, 'vim');
      this.put(this.firstNonBlank(a.line));
      return;
    }
    if (op === 'g~' || op === 'gu' || op === 'gU') {
      const f = op === 'gu' ? (s) => s.toLowerCase() : op === 'gU' ? (s) => s.toUpperCase() : (s) => [...s].map((ch) => (ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase())).join('');
      ed.replaceRange(f(text), a, b, { kind: 'vim', select: 'keep' });
      this.put(a);
    }
  }

  deleteLines(first, last) {
    const ed = this.ed;
    if (last < this.lastLine()) ed.replaceRange('', { line: first, ch: 0 }, { line: last + 1, ch: 0 }, { kind: 'vim' });
    else if (first > 0) ed.replaceRange('', { line: first - 1, ch: this.lineLen(first - 1) }, { line: last, ch: this.lineLen(last) }, { kind: 'vim' });
    else ed.replaceRange('', { line: 0, ch: 0 }, { line: last, ch: this.lineLen(last) }, { kind: 'vim' });
    this.put(this.firstNonBlank(Math.min(first, this.lastLine())));
  }

  /** The register gets the text; a yank also goes to the system clipboard (deleting does not). */
  yank(text, linewise, clipboard = false) {
    this.reg = { text, linewise };
    if (clipboard) this.ed.win.navigator?.clipboard?.writeText(text).catch(() => {});
  }

  simple(c, n, count1, next, buf, visual) {
    const ed = this.ed;
    const cur = this.cur();
    const line = this.lines[cur.line];
    if (visual) {
      if (c === 'x' || c === 'X' || c === 'D') this.visualOp('d', c !== 'x');
      else if (c === 's' || c === 'S' || c === 'C') this.visualOp('c', c !== 's');
      else if (c === 'Y') this.visualOp('y', true);
      else if (c === '~') this.visualOp('g~');
      else if (c === 'J') { const a = Math.min(this.vAnchor.line, this.vHead.line); const b = Math.max(this.vAnchor.line, this.vHead.line); this.leaveVisual(); this.put({ line: a, ch: 0 }); this.join(Math.max(2, b - a + 1), true); }
      else if (c === 'p' || c === 'P') { const reg = { ...this.reg }; this.visualOp('d'); if (reg.linewise) this.pasteText(reg, false); else { this.reg = reg; this.pasteText(reg, false); } }
      else if (c === 'r') { const ch = next(); this.visualReplace(ch); }
      return true;
    }
    switch (c) {
      case 'x': if (line.length) this.operate('d', cur, { line: cur.line, ch: Math.min(line.length, cur.ch + n) }, false, false); break;
      case 'X': if (cur.ch) this.operate('d', { line: cur.line, ch: Math.max(0, cur.ch - n) }, cur, false, false); break;
      case 's': this.operate('c', cur, { line: cur.line, ch: Math.min(line.length, cur.ch + n) }, false, false); break;
      case 'S': { const last = Math.min(this.lastLine(), cur.line + n - 1); this.operate('c', { line: cur.line, ch: 0 }, { line: last, ch: 0 }, true, false); break; }
      case 'D': { const last = Math.min(this.lastLine(), cur.line + n - 1); this.operate('d', cur, { line: last, ch: this.lineLen(last) }, false, false); this.put({ line: cur.line, ch: cur.ch - 1 }); break; }
      case 'C': { const last = Math.min(this.lastLine(), cur.line + n - 1); this.operate('c', cur, { line: last, ch: this.lineLen(last) }, false, false); break; }
      case 'Y': { const last = Math.min(this.lastLine(), cur.line + n - 1); this.operate('y', { line: cur.line, ch: 0 }, { line: last, ch: 0 }, true, false); this.put(cur); return true; }
      case 'p': case 'P': for (let k = 0; k < n; k++) this.pasteText(this.reg, c === 'p'); break;
      case 'J': this.join(Math.max(2, n), true); break;
      case '~': {
        const end = Math.min(line.length, cur.ch + n);
        const part = line.slice(cur.ch, end);
        ed.replaceRange([...part].map((ch) => (ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase())).join(''), cur, { line: cur.line, ch: end }, { kind: 'vim' });
        this.put({ line: cur.line, ch: end });
        break;
      }
      case 'r': {
        const ch = next();
        if (cur.ch + n > line.length) return true;
        if (ch === '+') { ed.replaceRange('\n', cur, { line: cur.line, ch: cur.ch + n }, { kind: 'vim' }); this.put({ line: cur.line + 1, ch: 0 }); break; }
        ed.replaceRange(ch.repeat(n), cur, { line: cur.line, ch: cur.ch + n }, { kind: 'vim' });
        this.put({ line: cur.line, ch: cur.ch + n - 1 });
        break;
      }
      default: return true;
    }
    this.remember(buf);
    return true;
  }

  pasteText(reg, after) {
    if (!reg?.text && !reg?.linewise) return;
    const ed = this.ed;
    const cur = this.cur();
    if (reg.linewise) {
      const body = reg.text.replace(/\n$/, '');
      if (after) {
        ed.replaceRange(`\n${body}`, { line: cur.line, ch: this.lineLen(cur.line) }, { line: cur.line, ch: this.lineLen(cur.line) }, { kind: 'vim' });
        this.put(this.firstNonBlank(cur.line + 1));
      } else {
        ed.replaceRange(`${body}\n`, { line: cur.line, ch: 0 }, { line: cur.line, ch: 0 }, { kind: 'vim' });
        this.put(this.firstNonBlank(cur.line));
      }
      return;
    }
    const at = after && this.lineLen(cur.line) ? { line: cur.line, ch: cur.ch + 1 } : cur;
    const end = ed.replaceRange(reg.text, at, at, { kind: 'vim' });
    this.put({ line: end.line, ch: Math.max(0, end.ch - 1) });
  }

  join(count, spaces) {
    const ed = this.ed;
    const cur = this.cur();
    const last = Math.min(this.lastLine(), cur.line + count - 1);
    if (last === cur.line) return;
    let text = this.lines[cur.line];
    let at = 0;
    for (let l = cur.line + 1; l <= last; l++) {
      const next = spaces ? this.lines[l].replace(/^\s+/, '').replace(/^([-+*]|\d+[.)])\s+(\[.\]\s+)?/, '') : this.lines[l];
      const sep = spaces && text.length && next.length && !/\s$/.test(text) && !next.startsWith(')') ? ' ' : '';
      at = text.length;
      text += sep + next;
    }
    ed.replaceRange(text, { line: cur.line, ch: 0 }, { line: last, ch: this.lineLen(last) }, { kind: 'vim' });
    this.put({ line: cur.line, ch: at });
  }

  increment(delta) {
    const cur = this.cur();
    const line = this.lines[cur.line];
    const re = /-?\d+/g;
    let m;
    while ((m = re.exec(line))) {
      if (m.index + m[0].length > cur.ch) {
        const value = String(Number(m[0]) + delta);
        this.ed.replaceRange(value, { line: cur.line, ch: m.index }, { line: cur.line, ch: m.index + m[0].length }, { kind: 'vim' });
        this.put({ line: cur.line, ch: m.index + value.length - 1 });
        this.remember(delta > 0 ? '\u0001' : '\u0018');
        return;
      }
    }
  }

  // ───────────────────────── visual mode

  toggleVisual(kind) {
    if (this.mode === kind) { this.leaveVisual(); return; }
    if (this.mode === 'normal') { this.vAnchor = this.cur(); this.vHead = this.cur(); }
    this.setMode(kind);
    this.showVisual();
  }

  leaveVisual(to = null) {
    if (this.mode === 'visual' || this.mode === 'vline') this.lastVisual = { anchor: this.vAnchor, head: this.vHead, mode: this.mode };
    const head = to ?? this.vHead ?? this.cur();
    this.setMode('normal');
    this.put(head);
  }

  visualRange() {
    const a = minPos(this.vAnchor, this.vHead);
    const b = maxPos(this.vAnchor, this.vHead);
    return { a, b, linewise: this.mode === 'vline' };
  }

  visualOp(op, linewise = false) {
    const { a, b, linewise: lw } = this.visualRange();
    const whole = lw || linewise;
    this.lastVisual = { anchor: this.vAnchor, head: this.vHead, mode: this.mode };
    this.setMode('normal');
    if (whole) this.operate(op, { line: a.line, ch: 0 }, { line: b.line, ch: this.lineLen(b.line) }, true, false);
    else this.operate(op, a, b, false, true);
  }

  visualReplace(ch) {
    const { a, b, linewise } = this.visualRange();
    const from = linewise ? { line: a.line, ch: 0 } : a;
    const to = linewise ? { line: b.line, ch: this.lineLen(b.line) } : { line: b.line, ch: Math.min(this.lineLen(b.line), b.ch + 1) };
    const text = this.ed.textBetween(from, to).replace(/[^\n]/g, ch);
    this.setMode('normal');
    this.ed.replaceRange(text, from, to, { kind: 'vim' });
    this.put(from);
  }

  // ───────────────────────── insert mode

  startInsert(c, buf, keep = false) {
    const ed = this.ed;
    const cur = this.cur();
    let at = cur;
    if (!keep) {
      if (c === 'a') at = { line: cur.line, ch: Math.min(this.lineLen(cur.line), cur.ch + (this.lineLen(cur.line) ? 1 : 0)) };
      else if (c === 'I') at = this.firstNonBlank(cur.line);
      else if (c === 'A') at = { line: cur.line, ch: this.lineLen(cur.line) };
      else if (c === 'o' || c === 'O') {
        const indent = /^\s*/.exec(this.lines[cur.line])[0];
        if (c === 'o') { ed.replaceRange(`\n${indent}`, { line: cur.line, ch: this.lineLen(cur.line) }, { line: cur.line, ch: this.lineLen(cur.line) }, { kind: 'vim' }); at = { line: cur.line + 1, ch: indent.length }; } else { ed.replaceRange(`${indent}\n`, { line: cur.line, ch: 0 }, { line: cur.line, ch: 0 }, { kind: 'vim' }); at = { line: cur.line, ch: indent.length }; }
      }
    }
    this.recording = { keys: buf };
    this.enterInsert(at, true);
  }

  enterInsert(at, recording = false) {
    if (!recording) this.recording = { keys: '' };
    this.ed.setSelection(at, at);
    this.insertStart = { ...at };
    this.setMode('insert');
  }

  leaveInsert() {
    const head = this.ed.sel.head;
    // What was typed since insert mode began (for "."): the text between where it began and the cursor.
    if (this.recording && this.insertStart && posCmp(head, this.insertStart) >= 0) {
      this.lastChange = { keys: this.recording.keys, text: this.ed.textBetween(this.insertStart, head) };
    }
    this.lastInsert = { ...head };
    this.recording = null;
    this.insertStart = null;
    this.ed.clearCursors?.();
    this.setMode('normal');
    this.put({ line: head.line, ch: Math.max(0, head.ch - 1) });
  }

  // ───────────────────────── repeat, undo

  /** Remembers the last change (".") — the keys of a change that stayed in normal mode. */
  remember(keys) {
    if (this.replaying) return;
    if (this.mode === 'insert') { this.recording = { keys }; return; }
    this.lastChange = { keys, text: null };
  }

  repeat(times) {
    const change = this.lastChange;
    if (!change) return;
    this.replaying = true;
    try {
      for (let k = 0; k < times; k++) {
        this.buf = '';
        for (const ch of change.keys) {
          if (ch === '\u0001' || ch === '\u0018') { this.increment(ch === '\u0001' ? 1 : -1); continue; }
          this.feed(ch);
        }
        if (this.mode === 'insert') {
          if (change.text) this.ed.replaceSelection(change.text);
          this.leaveInsert();
          this.lastChange = change;
        }
      }
    } finally { this.replaying = false; this.buf = ''; }
  }

  undo() { this.ed.undo(); this.put(this.ed.sel.head); }
  redo() { this.ed.redo(); this.put(this.ed.sel.head); }

  // ───────────────────────── search

  searchFor(text, back, n = 1, from = this.cur()) {
    if (!text) return false;
    let matches;
    try { matches = this.ed.findAll(text, { regex: true, matchCase: /[A-Z]/.test(text) }); } catch { matches = []; }
    if (!matches.length) { this.message(this.tr('vim.notFound', { text })); return false; }
    let at = from;
    let hit = null;
    for (let k = 0; k < n; k++) {
      hit = back ? [...matches].reverse().find((m) => posCmp(m.from, at) < 0) ?? matches[matches.length - 1] : matches.find((m) => posCmp(m.from, at) > 0) ?? matches[0];
      at = hit.from;
    }
    this.ed.highlightMatches(matches, matches.indexOf(hit));
    this.moveTo(hit.from);
    return true;
  }

  searchNext(reverse, n) {
    if (!this.search) return;
    this.searchFor(this.search.text, this.search.back !== reverse, n);
  }

  searchWord(back) {
    const w = this.ed.wordAt?.(this.cur());
    if (!w) return;
    const word = this.ed.textBetween(w.from, w.to).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    this.search = { text: `(?<![\\p{L}\\p{N}_])${word}(?![\\p{L}\\p{N}_])`, back };
    this.searchFor(this.search.text, back, 1, back ? w.from : { line: w.to.line, ch: w.to.ch - 1 });
  }

  // ───────────────────────── the command line (":" and "/")

  openLine(kind, initial = '') {
    this.closeLine();
    const doc = this.ed.doc;
    const bar = doc.createElement('div');
    bar.className = 'vim-cmdline';
    bar.innerHTML = '<span class="vim-cmd-kind"></span><input class="vim-cmd-input" spellcheck="false" autocomplete="off">';
    bar.querySelector('.vim-cmd-kind').textContent = kind;
    const input = bar.querySelector('input');
    input.value = initial;
    const parent = this.ed.scroller.parentElement ?? this.ed.scroller;
    parent.append(bar);
    this.lineEl = bar;
    const start = this.cur();
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' || (e.key === 'Backspace' && !input.value)) { e.preventDefault(); this.closeLine(); this.ed.focus(); return; }
      if (e.key === 'Enter') {
        e.preventDefault();
        const value = input.value;
        this.closeLine();
        this.ed.focus();
        if (kind === ':') this.ex(value);
        else { this.search = { text: value || this.search?.text || '', back: kind === '?' }; this.searchFor(this.search.text, kind === '?', 1, start); }
      }
    });
    input.addEventListener('blur', () => setTimeout(() => { if (this.lineEl === bar) this.closeLine(); }, 0));
    input.focus();
  }

  closeLine() {
    this.lineEl?.remove();
    this.lineEl = null;
  }

  tr(key, values) { return this.ed.host.t?.(key, values) ?? key; }

  message(text) {
    this.ed.host.onVimMode?.(this.mode, text);
  }

  /** An Ex command (without its ":"). */
  ex(raw) {
    const cmd = raw.trim();
    const host = this.ed.host;
    if (!cmd) return;
    if (/^\d+$/.test(cmd)) { this.moveTo(this.firstNonBlank(Math.max(0, Math.min(this.lastLine(), Number(cmd) - 1)))); return; }
    if (cmd === '$') { this.moveTo(this.firstNonBlank(this.lastLine())); return; }
    const sub = /^(%|'<,'>|\d+,\d+)?s(.)(.*?)\2(.*?)(?:\2([gi]*))?$/.exec(cmd);
    if (sub) { this.substitute(sub[1], sub[3], sub[4], sub[5] ?? ''); return; }
    const [name, ...rest] = cmd.split(/\s+/);
    const arg = rest.join(' ');
    switch (name) {
      case 'w': case 'write': host.vimCommand?.('save'); return;
      case 'q': case 'quit': case 'q!': case 'quit!': case 'bd': host.vimCommand?.('close'); return;
      case 'wq': case 'x': case 'xit': host.vimCommand?.('save'); host.vimCommand?.('close'); return;
      case 'wa': case 'wall': host.vimCommand?.('saveAll'); return;
      case 'e': case 'edit': if (arg) host.vimCommand?.('open', arg); return;
      case 'sp': case 'split': host.vimCommand?.('split'); return;
      case 'vs': case 'vsp': case 'vsplit': host.vimCommand?.('vsplit'); return;
      case 'tabnew': case 'tabe': host.vimCommand?.('tabnew', arg); return;
      case 'bn': case 'bnext': case 'tabn': case 'tabnext': host.vimCommand?.('bn'); return;
      case 'bp': case 'bprev': case 'tabp': case 'tabprevious': host.vimCommand?.('bp'); return;
      case 'noh': case 'nohlsearch': this.ed.clearHighlights(); return;
      case 'set': {
        if (/^(nu|number)$/.test(arg)) this.ed.setOptions({ lineNumbers: true });
        else if (/^(nonu|nonumber)$/.test(arg)) this.ed.setOptions({ lineNumbers: false });
        return;
      }
      case 'd': case 'delete': { const c = this.cur(); this.deleteLines(c.line, c.line); return; }
      default: this.message(this.tr('vim.unknown', { cmd }));
    }
  }

  substitute(range, pattern, replacement, flags) {
    let re;
    try { re = new RegExp(pattern, `${flags.includes('g') ? 'g' : ''}${flags.includes('i') ? 'i' : ''}u`); } catch { this.message(`E486: ${pattern}`); return; }
    let first = this.cur().line;
    let last = first;
    if (range === '%') { first = 0; last = this.lastLine(); } else if (range === "'<,'>" && this.lastVisual) { first = Math.min(this.lastVisual.anchor.line, this.lastVisual.head.line); last = Math.max(this.lastVisual.anchor.line, this.lastVisual.head.line); } else if (range && /^\d+,\d+$/.test(range)) { const [a, b] = range.split(',').map(Number); first = Math.max(0, a - 1); last = Math.min(this.lastLine(), b - 1); }
    const rep = replacement.replace(/\\n/g, '\n').replace(/&/g, '$&').replace(/\\(\d)/g, '$$$1');
    let count = 0;
    this.ed.mapLines(first, last, (s) => {
      const next = s.replace(re, (...m) => { count++; return m[0].replace(new RegExp(re.source, re.flags.replace('g', '')), rep); });
      return next === s ? null : next;
    }, 'vim');
    if (!count) this.message(this.tr('vim.notFound', { text: pattern }));
    this.put(this.firstNonBlank(last));
  }
}
