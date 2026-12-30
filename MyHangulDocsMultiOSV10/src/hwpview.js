// A document in its pages: draws what the engine laid out, shows the selection, the caret and the frames
// of chosen objects, and turns the mouse and the keyboard (Hangul composed in place too) into commands.
import { ask, call } from './engine.js';
import { draw, Pictures } from './paint.js';
import { Pages } from './pages.js';
import { T } from './i18n.js';

const SVG = 'http://www.w3.org/2000/svg';
const MM = 7200 / 25.4;
const same = (a, b) => { if (!a || !b || a.length !== b.length) return false; const x = new Uint32Array(a.buffer, a.byteOffset, a.length >> 2); const y = new Uint32Array(b.buffer, b.byteOffset, b.length >> 2); for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return false; return true; };

export class HwpView extends Pages {
  /**
   * hooks: changed(what) after a command ('edit' | 'select'), failed(error), menu(event, hit), keydown(event) → true when it
   * was a command's key, dropped(files, at), openLink(url), editObject(info), zoom(), scroll().
   */
  constructor(host, id, hooks) {
    super(host, { onScroll: hooks.scroll, onZoom: () => { this.overlay(); hooks.zoom?.(); } });
    this.id = id; this.hooks = hooks;
    this.ops = new Map(); // page → { bytes, version }
    this.pictures = new Pictures(id, () => { clearTimeout(this.later); this.later = setTimeout(() => { for (const s of this.shown.values()) s.key = ''; this.update(); }, 20); });
    this.version = -1;
    this.stamp = 0;
    this.state = null;
    this.sel = document.createElementNS(SVG, 'svg');
    this.sel.setAttribute('class', 'page-sel');
    this.caret = Object.assign(document.createElement('div'), { className: 'page-caret' });
    this.guide = Object.assign(document.createElement('div'), { className: 'page-guide', hidden: true });
    this.frame = Object.assign(document.createElement('div'), { className: 'obj-frame', hidden: true });
    this.frame.innerHTML = `${['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => `<i data-h="${h}"></i>`).join('')}<b data-h="turn" title="${T('돌리기', 'Turn')}"></b><output></output>`;
    this.input = Object.assign(document.createElement('textarea'), { className: 'page-input', spellcheck: false, autocapitalize: 'off', autocomplete: 'off', rows: 1 });
    this.input.setAttribute('aria-label', T('본문', 'Text of the document'));
    this.stack.append(this.sel, this.frame, this.guide, this.caret, this.input);
    this.listen();
  }
  call(method, args = {}, data = null) { return call(method, { doc: this.id, ...args }, data); }
  /** Whether something changed since the last saving. */
  changedSince() { return Boolean(this.state?.changed); }
  saved() { this.call('saved'); this.refresh(false); }
  /** The page of the caret when it is in sight, else the page in the window. */
  home() { const s = this.spotted; const e = this.el; return s && s.y + s.h > e.scrollTop && s.y < e.scrollTop + e.clientHeight ? s.page : this.current ?? 0; }
  hasSelection() { const s = this.state; return Boolean(s && (s.range || s.cells || s.objs.length)); }

  /** A command of the user; the page, the caret and the panels follow. Returns its value, or null when it could not be done. */
  run(method, args = {}, { quiet = false, reveal = true, data = null } = {}) {
    let r;
    try { r = this.call(method, args, data); } catch (error) { if (!quiet) this.hooks.failed(error, method); this.refresh(false); return null; }
    this.refresh(reveal);
    // After a break the new page stands at the top: what moved there is seen at once.
    if (method === 'break' && reveal && this.spotted) { const a = this.at[this.spotted.page]; if (a && this.spotted.y - a.y < this.el.clientHeight * 0.8 && a.y > this.el.scrollTop) { this.el.scrollTop = a.y - 12; this.update(); this.overlay(); } }
    return r ?? true;
  }
  /** Draws again what a command changed. */
  refresh(reveal = true) {
    const was = this.version;
    this.state = this.call('state');
    this.version = this.state.version;
    if (was !== this.version) { this.stamp += 1; this.setSizes(this.call('pages').map((p) => [p[0], p[1]])); }
    this.update();
    this.overlay();
    if (reveal) this.showCaret();
    this.hooks.changed(was === this.version ? 'select' : 'edit');
  }
  /** Everything anew (fonts arrived, another way of showing). */
  redraw() { this.version = -1; this.ops.clear(); for (const s of this.shown.values()) s.key = ''; this.refresh(false); }

  paint(i, s) {
    let o = this.ops.get(i);
    if (!o || o.stamp !== this.stamp) {
      const data = ask('ops', { doc: this.id, page: i }).data ?? new Uint8Array(0);
      if (o && same(o.bytes, data)) o.stamp = this.stamp; else { o = { bytes: data, stamp: this.stamp, n: (o?.n ?? 0) + 1 }; this.ops.set(i, o); }
      if (this.ops.size > 60) for (const k of this.ops.keys()) if (!this.shown.has(k)) { this.ops.delete(k); break; }
    }
    const c = this.sheet(i, s, o.n);
    if (c) { draw(c.ctx, o.bytes, c.k, this.pictures); this.hooks.painted?.(i); }
  }

  // ───────────────────────── selection, caret and frames
  overlay() {
    const st = this.state;
    if (!st || !this.at.length) return;
    this.sel.setAttribute('width', this.stack.style.width);
    this.sel.setAttribute('height', this.stack.style.height);
    const [from, to] = this.range();
    let html = '';
    if (st.range || st.cells) for (const [p, q] of this.call('quads', { from: Math.max(0, from), to: to + 1 })) {
      const pts = [0, 2, 4, 6].map((n) => this.spot(p, q[n], q[n + 1]).map((v) => v.toFixed(1)).join(','));
      html += `<polygon points="${pts.join(' ')}"${st.cells ? ' class="cells"' : ''}/>`;
    }
    this.sel.innerHTML = html;
    this.frames();
    this.place_caret();
  }
  place_caret() {
    const st = this.state;
    const at = st.objs.length || st.cells ? null : this.call('caret_place');
    this.caret.hidden = !at || st.range || this.blurred || st.read_only;
    if (!at) { this.spotted = null; return; }
    const [p, [x0, y0, x1, y1]] = at;
    const [ax, ay] = this.spot(p, x0, y0); const [bx, by] = this.spot(p, x1, y1);
    const high = Math.hypot(bx - ax, by - ay);
    this.spotted = { page: p, x: ax, y: Math.min(ay, by), h: Math.abs(by - ay) || high, w: Math.abs(bx - ax) };
    Object.assign(this.caret.style, { left: `${ax}px`, top: `${ay}px`, height: `${high}px`, transform: `rotate(${Math.atan2(by - ay, bx - ax) - Math.PI / 2}rad)` });
    // The caret starts its blink anew: it is seen where it went.
    this.caret.style.animation = 'none'; void this.caret.offsetWidth; this.caret.style.animation = '';
    Object.assign(this.input.style, { left: `${ax}px`, top: `${ay}px`, height: `${high}px` });
  }
  showCaret() {
    const s = this.spotted;
    if (s) this.reveal(s.x, s.y, Math.max(2, s.w), s.h);
    else if (this.framed) { const f = this.framed; if (f.y + f.h < this.el.scrollTop || f.y > this.el.scrollTop + this.el.clientHeight) this.reveal(f.x, f.y, f.w, Math.min(f.h, 200)); }
  }
  frames() {
    const st = this.state;
    this.framed = null;
    for (const e of this.stack.querySelectorAll('.obj-frame.more')) e.remove();
    const quads = st.objs.length ? this.call('object_quads') : [];
    this.frame.hidden = !quads.length;
    quads.forEach(([p, q], i) => {
      const [x0, y0] = this.spot(p, q[0], q[1]); const [x1, y1] = this.spot(p, q[4], q[5]);
      const box = { page: p, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      const el = i ? Object.assign(document.createElement('div'), { className: 'obj-frame more' }) : this.frame;
      if (i) this.stack.append(el); else this.framed = box;
      Object.assign(el.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
    });
    const o = st.object;
    this.frame.classList.toggle('plain', quads.length > 1 || !o || o.protect || o.type === 'equation' || o.type === 'table');
    this.frame.classList.toggle('turns', Boolean(o) && !['table', 'equation', 'form'].includes(o.type) && !o.inline);
  }
  focus() { this.input.focus({ preventScroll: true }); }

  // ───────────────────────── mouse
  listen() {
    const el = this.el;
    this.on = (target, type, fn, options) => { target.addEventListener(type, fn, options); };
    this.on(el, 'mousedown', (event) => this.press(event));
    this.on(el, 'mousemove', (event) => { if (!event.buttons) this.hover(event); });
    this.on(el, 'contextmenu', (event) => { event.preventDefault(); this.hooks.menu(event); });
    this.on(this.frame, 'dblclick', (event) => { event.stopPropagation(); this.hooks.editObject?.(this.state.object); });
    const box = this.input;
    this.on(box, 'keydown', (event) => { if (event.isComposing || event.keyCode === 229) return; if (this.hooks.keydown(event)) { event.preventDefault(); event.stopPropagation(); } });
    this.on(box, 'compositionstart', () => { this.composing = true; });
    this.on(box, 'compositionupdate', (event) => { this.run('compose', { text: event.data }); });
    this.on(box, 'compositionend', (event) => {
      this.composing = false;
      this.run('compose', { text: event.data, done: true });
      box.value = '';
    });
    this.on(box, 'input', () => {
      if (this.composing) return;
      const text = box.value;
      box.value = '';
      if (text) this.hooks.typed ? this.hooks.typed(text) : this.run('insert_text', { text });
    });
    for (const kind of ['copy', 'cut', 'paste']) this.on(box, kind, (event) => { event.preventDefault(); this.hooks.clipboard(kind, event.clipboardData); });
    this.on(box, 'focus', () => { this.blurred = false; if (this.state) this.place_caret(); });
    this.on(box, 'blur', () => { this.blurred = true; this.caret.hidden = true; });
  }
  hover(event) {
    if (event.target.closest?.('.obj-frame')) return;
    const p = this.pointAt(event.clientX, event.clientY);
    if (!p) return;
    const near = p.off ? null : this.call('edge', { page: p.page, x: p.x, y: p.y, near: 4 / this.k });
    let cursor = 'text';
    if (near) cursor = near.rim && near.index < 0 ? 'default' : near.col ? 'col-resize' : 'row-resize';
    else if (p.off > 4) cursor = 'default';
    else {
      const h = this.call('hit', { page: p.page, x: p.x, y: p.y });
      if (h?.obj && !['textbox', 'shape'].includes(h.kind)) cursor = 'move';
      else if (h?.obj) cursor = 'move';
      if (h?.link) { cursor = event.ctrlKey ? 'pointer' : 'text'; }
      const tip = h?.link ? `${h.link}\n${T('Ctrl+누르기: 열기', 'Ctrl+click: open')}` : '';
      if (this.el.title !== tip) this.el.title = tip;
    }
    this.el.style.cursor = cursor;
  }
  press(event) {
    // The scroll bars are not the page.
    const r = this.el.getBoundingClientRect();
    if (event.clientX > r.left + this.el.clientWidth || event.clientY > r.top + this.el.clientHeight) return;
    const handle = event.target.closest?.('.obj-frame [data-h]');
    event.preventDefault();
    this.focus();
    if (this.composing) { this.input.blur(); this.focus(); }
    if (handle && event.button === 0) { this.size(event, handle.dataset.h); return; }
    const p = this.pointAt(event.clientX, event.clientY);
    if (!p) return;
    const at = { page: p.page, x: p.x, y: p.y };
    this.call('set_view', { page: p.page });
    if (event.button === 2) {
      // The menu is for what is under the pointer: what is chosen stays when the pointer is on it.
      if (!this.within(event)) this.run('click', at, { quiet: true, reveal: false });
      return;
    }
    if (event.button !== 0) return;
    if (this.drawing) { this.drawFree(event, p); return; }
    if (this.placing) { this.drawBox(event, p); return; }
    const near = p.off || event.detail > 1 ? null : this.call('edge', { ...at, near: 4 / this.k });
    if (near) { this.moveLine(event, near); return; }
    const hit = this.call('hit', at);
    if ((event.ctrlKey || event.metaKey) && hit?.link) { this.hooks.openLink(hit.link); return; }
    if (event.detail === 2) {
      if (hit?.zone === 'header' || hit?.zone === 'footer') if (this.hooks.header?.(hit.zone === 'footer', p.page)) return;
      if (hit?.obj && !['textbox'].includes(hit.kind)) { const had = this.state.object; this.run('click', { ...at, mode: 'word' }, { reveal: false }); if (had && !this.state.objs.length) return; if (this.state.object) { this.hooks.editObject?.(this.state.object); return; } return; }
      this.run('click', { ...at, mode: 'word' }, { reveal: false });
      return;
    }
    if (event.detail > 2) { this.run('click', { ...at, mode: 'para' }, { reveal: false }); return; }
    const add = event.shiftKey ? (hit?.obj && this.state.objs.length ? 'add' : 'extend') : 'down';
    this.run('click', { ...at, mode: add }, { reveal: false });
    if (this.state.objs.length) { this.drag(event); return; }
    // Selecting with the button held; beyond the edge of the window it scrolls on.
    const anchor = this.state.anchor;
    this.follow((e) => {
      const q = this.pointAt(e.clientX, e.clientY);
      if (q) this.run('click', { page: q.page, x: q.x, y: q.y, mode: 'drag', anchor }, { quiet: true, reveal: false });
    }, () => this.hooks.selected?.(), true);
  }
  /** Whether a place lies in the selection. */
  within(event) {
    const st = this.state;
    if (event.target.closest?.('.obj-frame')) return true;
    if (!st.range && !st.cells) return false;
    const r = this.stack.getBoundingClientRect();
    const x = event.clientX - r.left; const y = event.clientY - r.top;
    return [...this.sel.querySelectorAll('polygon')].some((p) => { const b = p.getBBox(); return x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height; });
  }
  /** Follows the pointer until the button is let go. */
  follow(move, done, scrolls = false) {
    let last = null; let timer = 0;
    const step = () => {
      const r = this.el.getBoundingClientRect();
      const over = (v, a, b) => (v < a ? v - a : v > b ? v - b : 0);
      const dy = over(last.clientY, r.top + 6, r.top + this.el.clientHeight - 6); const dx = over(last.clientX, r.left + 6, r.left + this.el.clientWidth - 6);
      if (!dx && !dy) { timer = 0; return; }
      this.el.scrollTop += dy / 2; this.el.scrollLeft += dx / 2;
      move(last);
      timer = requestAnimationFrame(step);
    };
    let queued = false;
    const onMove = (e) => {
      last = e;
      if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; if (last) move(last); }); }
      if (scrolls && !timer) timer = requestAnimationFrame(step);
    };
    const onUp = (e) => {
      window.removeEventListener('mousemove', onMove, true); window.removeEventListener('mouseup', onUp, true);
      cancelAnimationFrame(timer);
      const at = last; last = null;
      done?.(e, at);
    };
    window.addEventListener('mousemove', onMove, true); window.addEventListener('mouseup', onUp, true);
  }
  /** Moves the chosen objects with the pointer. */
  drag(event) {
    const o = this.state.object;
    const f = this.framed;
    if (!f || (o && (o.inline || o.protect))) return;
    const [x0, y0] = [event.clientX, event.clientY];
    let dx = 0; let dy = 0;
    this.follow((e) => {
      dx = e.clientX - x0; dy = e.clientY - y0;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      if (Math.hypot(dx, dy) < 3) return;
      for (const el of this.stack.querySelectorAll('.obj-frame')) el.style.translate = `${dx}px ${dy}px`;
      this.frame.classList.add('moving');
    }, () => {
      for (const el of this.stack.querySelectorAll('.obj-frame')) el.style.translate = '';
      this.frame.classList.remove('moving');
      if (Math.hypot(dx, dy) < 3) return;
      const mm = (v) => v / this.k / MM;
      this.run('move_object', { dx: mm(dx), dy: mm(dy) }, { reveal: false });
    }, true);
  }
  /** The corners and edges of a frame change the size, the knob above turns. */
  size(event, h) {
    const f = { ...this.framed }; const o = this.state.object;
    if (!f || !o) return;
    const out = this.frame.querySelector('output');
    const [x0, y0] = [event.clientX, event.clientY];
    const mm = (v) => v / this.k / MM;
    let b = null; let angle = null;
    this.frame.classList.add('moving');
    this.follow((e) => {
      if (h === 'turn') {
        const r = this.stack.getBoundingClientRect();
        angle = Math.round(Math.atan2(e.clientY - r.top - f.y - f.h / 2, e.clientX - r.left - f.x - f.w / 2) * 180 / Math.PI + 90);
        if (!e.altKey) angle = Math.round(angle / 5) * 5;
        angle = (angle + 360) % 360;
        this.frame.style.transform = `rotate(${angle - (o.angle ?? 0)}deg)`;
        out.textContent = `${angle}°`;
        return;
      }
      let dx = e.clientX - x0; let dy = e.clientY - y0;
      let { x, y, w, h: hi } = f;
      if (h.includes('e')) w = f.w + dx;
      if (h.includes('s')) hi = f.h + dy;
      if (h.includes('w')) w = f.w - dx;
      if (h.includes('n')) hi = f.h - dy;
      // The corners of a picture keep its shape (Shift: the other way round).
      if (h.length === 2 && (o.type === 'picture') !== e.shiftKey) { const s = Math.max(w / f.w, hi / f.h); w = f.w * s; hi = f.h * s; }
      w = Math.max(4, w); hi = Math.max(4, hi);
      dx = f.w - w; dy = f.h - hi;
      if (h.includes('w')) x = f.x + dx;
      if (h.includes('n')) y = f.y + dy;
      b = { x, y, w, h: hi };
      Object.assign(this.frame.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hi}px` });
      out.textContent = `${mm(w).toFixed(1)} × ${mm(hi).toFixed(1)} mm`;
    }, () => {
      this.frame.classList.remove('moving');
      this.frame.style.transform = ''; out.textContent = '';
      if (angle !== null) { this.run('set_object', { angle }, { reveal: false }); return; }
      if (!b) return;
      const args = { width: +mm(b.w).toFixed(2), height: +mm(b.h).toFixed(2) };
      const list = [{ method: 'set_object', args }];
      if (!o.inline && (b.x !== f.x || b.y !== f.y)) list.push({ method: 'move_object', args: { dx: mm(b.x - f.x), dy: mm(b.y - f.y) } });
      if (list.length > 1) this.run('batch', { commands: list }, { reveal: false }); else this.run('set_object', args, { reveal: false });
    });
  }
  /** A line of a table is moved: the columns (rows) beside it change; Ctrl moves the whole rest along. */
  moveLine(event, near) {
    const col = near.col;
    const start = col ? event.clientX : event.clientY;
    const [x0, y0] = [near.line[0], near.line[1]];
    const page = this.pointAt(event.clientX, event.clientY).page;
    const [px, py] = this.spot(page, x0, y0); const [, qy] = this.spot(page, near.line[2], near.line[3]);
    let d = 0;
    this.follow((e) => {
      d = (col ? e.clientX : e.clientY) - start;
      if (Math.abs(d) < 3 || near.index < 0) return;
      const g = this.guide.style;
      this.guide.hidden = false;
      const a = this.at[page];
      if (col) Object.assign(g, { left: `${px + d}px`, top: `${a.y}px`, width: '1px', height: `${a.h}px` });
      else Object.assign(g, { left: `${a.x}px`, top: `${Math.max(py, qy) + d}px`, width: `${a.w}px`, height: '1px' });
    }, () => {
      this.guide.hidden = true;
      if (Math.abs(d) < 3 || near.index < 0) {
        // Pointed at only: the edge of a table chooses it, a line inside is a place in the text.
        const p = this.pointAt(event.clientX, event.clientY);
        if (near.rim) this.run('select_objects', { objs: [near.obj] }, { reveal: false }); else this.run('click', { page: p.page, x: p.x, y: p.y }, { reveal: false });
        return;
      }
      this.run('table', { op: col ? 'move_col' : 'move_row', obj: near.obj, index: near.index, by: d / this.k / MM, ...(event.ctrlKey ? { keep: false } : {}) }, { reveal: false });
    });
  }
  /** The next press draws a box for something new: `done({ page, x, y, width, height })` in mm (a plain click: no size). */
  beginPlacing(done) { this.placing = done; this.el.classList.add('placing'); }
  stopPlacing() { this.placing = null; if (this.drawing) { this.drawing.line?.remove(); this.drawing.off?.(); this.drawing = null; } this.el.classList.remove('placing'); this.guide.hidden = true; this.guide.classList.remove('box'); }
  drawBox(event, p) {
    const done = this.placing;
    const [x0, y0] = this.spot(p.page, p.x, p.y);
    let w = 0; let h = 0; let x = x0; let y = y0;
    this.guide.classList.add('box');
    this.follow((e) => {
      const r = this.stack.getBoundingClientRect();
      const [ex, ey] = [e.clientX - r.left, e.clientY - r.top];
      w = Math.abs(ex - x0); h = Math.abs(ey - y0);
      if (e.shiftKey) w = h = Math.max(w, h);
      x = ex < x0 ? x0 - w : x0; y = ey < y0 ? y0 - h : y0;
      this.guide.hidden = false;
      Object.assign(this.guide.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    }, () => {
      this.stopPlacing();
      const a = this.at[p.page];
      const mm = (v) => v / this.k / MM;
      done({ page: p.page, x: mm(x - a.x), y: mm(y - a.y), ...(w > 5 || h > 5 ? { width: mm(Math.max(w, 2)), height: mm(Math.max(h, 1)) } : {}) });
    });
  }
  /** A line drawn by hand (button held), or a polygon or curve pressed point by point (double click or Enter ends it). */
  beginDrawing(kind, done) { this.stopPlacing(); this.drawing = { kind, done, points: [] }; this.el.classList.add('placing'); }
  drawFree(event, p) {
    const d = this.drawing;
    const at = (e) => { const r = this.stack.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const show = (more = []) => { d.line.setAttribute('points', [...d.points, ...more].map((q) => q.join(',')).join(' ')); };
    if (!d.line) { d.page = p.page; d.line = document.createElementNS(SVG, 'polyline'); d.line.setAttribute('class', 'drawn'); this.sel.append(d.line); }
    if (event.detail > 1) { this.endDrawing(); return; }
    d.points.push(at(event));
    if (d.kind === 'freehand') {
      this.follow((e) => { const q = at(e); const l = d.points[d.points.length - 1]; if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 3) { d.points.push(q); show(); } }, () => this.endDrawing());
      return;
    }
    show();
    if (!d.off) { const move = (e) => show([at(e)]); this.el.addEventListener('mousemove', move); d.off = () => this.el.removeEventListener('mousemove', move); }
  }
  endDrawing() {
    const d = this.drawing;
    if (!d) return;
    this.stopPlacing();
    if (d.points.length < 2) return;
    const a = this.at[d.page]; const mm = (v) => +(v / this.k / MM).toFixed(2);
    const x = Math.min(...d.points.map((q) => q[0])); const y = Math.min(...d.points.map((q) => q[1]));
    const far = Math.hypot(d.points[0][0] - d.points.at(-1)[0], d.points[0][1] - d.points.at(-1)[1]);
    d.done({ kind: d.kind === 'freehand' ? 'polygon' : d.kind, page: d.page, x: mm(x - a.x), y: mm(y - a.y), points: d.points.map((q) => [mm(q[0] - x), mm(q[1] - y)]), closed: d.kind === 'polygon' || (d.kind === 'freehand' && far < 12) });
  }
  /** The width of the page's text in screen pixels and where it begins (the ruler). */
  ruler(info) {
    const page = this.state?.page ?? 0;
    const a = this.at[page];
    if (!a) return null;
    return { x: a.x - this.el.scrollLeft, mm: MM * this.k, width: a.w, info };
  }
}
