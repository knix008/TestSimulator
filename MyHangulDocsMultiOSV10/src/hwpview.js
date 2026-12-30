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
    this.pictures = new Pictures(id, () => { this.arrived = (this.arrived ?? 0) + 1; clearTimeout(this.later); this.later = setTimeout(() => { for (const s of this.shown.values()) s.key = ''; this.update(); if (this.state) this.hooks.changed('select'); }, 20); });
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
    this.grips = Object.assign(document.createElement('div'), { className: 'tbl-grips' });
    this.ghost = Object.assign(document.createElement('div'), { className: 'tbl-ghost', hidden: true });
    this.stack.append(this.sel, this.frame, this.guide, this.grips, this.ghost, this.caret, this.input);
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
    if ((method === 'break' || method === 'new_page') && reveal && this.spotted) { const a = this.at[this.spotted.page]; if (a && this.spotted.y - a.y < this.el.clientHeight * 0.8 && a.y > this.el.scrollTop) { this.el.scrollTop = a.y - 12; this.update(); this.overlay(); } }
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
    this.drawGrips();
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
    this.frame.classList.toggle('plain', quads.length > 1 || !o || o.protect || o.type === 'equation');
    this.frame.classList.toggle('of-table', o?.type === 'table');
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
    const grip = event.target.closest?.('.tg');
    if (grip) { this.el.style.cursor = this.gripLine(event, grip) >= 0 ? (grip.dataset.t === 'col' ? 'col-resize' : 'row-resize') : ''; return; }
    const p = this.pointAt(event.clientX, event.clientY);
    if (!p) return;
    const near = p.off ? null : this.call('edge', { page: p.page, x: p.x, y: p.y, near: 6 / this.k });
    let over = near?.obj ?? null;
    let cursor = 'text';
    if (near) cursor = near.rim && near.index < 0 ? 'move' : near.col ? 'col-resize' : 'row-resize';
    else if (p.off > 4) cursor = 'default';
    else {
      const h = this.call('hit', { page: p.page, x: p.x, y: p.y, things: event.altKey });
      over = h?.cell?.obj ?? null;
      if (h?.obj) cursor = 'move';
      if (h?.link) { cursor = event.ctrlKey ? 'pointer' : 'text'; }
      const tip = h?.link ? `${h.link}\n${T('Ctrl+누르기: 열기', 'Ctrl+click: open')}` : '';
      if (this.el.title !== tip) this.el.title = tip;
    }
    this.el.style.cursor = cursor;
    this.hoverTable(over, event);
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
    // With Alt what lies behind the words is chosen, not the words.
    const at = { page: p.page, x: p.x, y: p.y, ...(event.altKey ? { things: true } : {}) };
    this.call('set_view', { page: p.page });
    const grip = event.target.closest?.('.tg');
    if (grip && (event.button === 0 || event.button === 2)) { this.takeGrip(event, grip); return; }
    if (event.button === 2) {
      // The menu is for what is under the pointer: what is chosen stays when the pointer is on it.
      if (!this.within(event)) this.run('click', at, { quiet: true, reveal: false });
      return;
    }
    if (event.button !== 0) return;
    if (this.drawing) { this.drawFree(event, p); return; }
    if (this.placing) { this.drawBox(event, p); return; }
    const near = p.off || event.detail > 1 || event.shiftKey ? null : this.call('edge', { ...at, near: 6 / this.k });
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
    const anchor = this.state.anchor; let cells = false;
    this.follow((e) => {
      const q = this.pointAt(e.clientX, e.clientY);
      if (q) this.run('click', { page: q.page, x: q.x, y: q.y, mode: 'drag', anchor, ...(cells ? { cells } : {}) }, { quiet: true, reveal: false });
      cells ||= Boolean(this.state.cells);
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
      // A quick release: the last place still counts.
      if (queued && last) move(last);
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
    if (o.type === 'table') { this.sizeTable(event, h, o.obj ?? this.state.objs[0], f); return; }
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
  // ───────────────────────── tables
  /** The table under the pointer shows its grips too; they stay while the pointer is close to it. */
  hoverTable(obj, event) {
    if (!obj && this.overTable && this.gripAt) {
      const r = this.stack.getBoundingClientRect(); const [x, y] = [event.clientX - r.left, event.clientY - r.top];
      if (this.gripAt.parts.some((p) => x > p.left - 22 && x < p.left + p.wide + 22 && y > p.top - 22 && y < p.top + p.high + 22)) return;
    }
    if (JSON.stringify(obj) === JSON.stringify(this.overTable ?? null)) return;
    this.overTable = obj; this.drawGrips();
  }
  /** Where the columns and rows of a table are, in pixels of the stack. */
  tableAt(obj) {
    const [from, to] = this.range();
    let t;
    try { t = this.call('table_lines', { obj, from: Math.max(0, from), to: to + 1 }); } catch { return null; }
    const k = this.k;
    const parts = t.parts.map((p) => { const [left, top] = this.spot(p.page, p.x, p.y); let x = left; return { page: p.page, left, top, wide: p.w * k, high: p.h * k, cols: t.cols.map((w) => { const a = x; x += w * k; return [a, x]; }), rows: p.rows.map(([r, n, y0, y1]) => [r, n, this.spot(p.page, 0, y0)[1], this.spot(p.page, 0, y1)[1]]) }; });
    return { obj, count: t.rows, sizes: t.cols, parts };
  }
  /** Bars above the columns and beside the rows (press or drag: choose them; their edges: the size), a corner for the whole table and one for its size. */
  drawGrips() {
    const st = this.state;
    const obj = st.read_only || st.form_mode || st.objs.length > 1 ? null : this.overTable ?? st.table?.obj;
    this.gripAt = obj ? this.tableAt(obj) : null;
    const t = this.gripAt;
    if (!t?.parts.length) { if (this.grips.firstChild) this.grips.replaceChildren(); return; }
    const area = st.cells && JSON.stringify(st.table?.obj) === JSON.stringify(obj) ? st.cells : null;
    const at = (l, y, w, h) => `left:${l.toFixed(1)}px;top:${y.toFixed(1)}px;width:${Math.max(3, w).toFixed(1)}px;height:${Math.max(3, h).toFixed(1)}px`;
    const say = [T('누르거나 끌어서 칸 선택, 경계를 끌면 폭 조절', 'Press or drag to choose columns; drag an edge for the width'), T('누르거나 끌어서 줄 선택, 경계를 끌면 높이 조절', 'Press or drag to choose rows; drag an edge for the height'), T('표 전체 선택, 끌면 옮기기', 'Choose the whole table; drag to move it'), T('끌어서 표의 폭과 높이 조절', 'Drag for the width and height of the table')];
    this.grips.innerHTML = t.parts.map((p, n) => [
      ...p.cols.map(([a, b], i) => `<i class="tg${area && i >= area[2] && i <= area[3] && area[0] === 0 && area[1] === t.count - 1 ? ' on' : ''}" data-t="col" data-p="${n}" data-i="${i}" title="${say[0]}" style="${at(a, p.top - 13, b - a, 10)}"></i>`),
      ...p.rows.map(([r, c, a, b]) => `<i class="tg${area && r >= area[0] && r + c - 1 <= area[1] && area[2] === 0 && area[3] === t.sizes.length - 1 ? ' on' : ''}" data-t="row" data-p="${n}" data-i="${r}" data-n="${c}" title="${say[1]}" style="${at(p.left - 13, a, 10, b - a)}"></i>`),
      `<i class="tg all" data-t="all" data-p="${n}" title="${say[2]}" style="${at(p.left - 15, p.top - 15, 12, 12)}"></i>`,
      n === t.parts.length - 1 ? `<i class="tg size" data-t="size" data-p="${n}" title="${say[3]}" style="${at(p.left + p.wide + 2, p.top + p.high + 2, 10, 10)}"></i>` : '',
    ].join('')).join('');
  }
  /** The line at the edge of a grip under the pointer: the column (row) before it, or -1. */
  gripLine(event, g) {
    const { t, i, n } = g.dataset;
    if (t !== 'col' && t !== 'row') return -1;
    const r = g.getBoundingClientRect(); const near = Math.min(5, (t === 'col' ? r.width : r.height) / 3);
    const [a, b, v] = t === 'col' ? [r.left, r.right, event.clientX] : [r.top, r.bottom, event.clientY];
    return b - v <= near ? Number(i) + Number(n ?? 1) - 1 : v - a <= near ? Number(i) - 1 : -1;
  }
  takeGrip(event, g) {
    const table = this.gripAt; const { obj } = table; const kind = g.dataset.t; const part = table.parts[g.dataset.p]; const i = Number(g.dataset.i);
    if (event.button === 2 && g.classList.contains('on')) return;
    if (kind === 'size') { this.sizeTable(event, 'se', obj, { x: part.left, y: part.top, w: part.wide, h: part.high }); return; }
    if (kind === 'all') { this.run('select_objects', { objs: [obj] }, { reveal: false }); if (event.button === 0) this.drag(event); return; }
    const col = kind === 'col';
    const choose = (a, b) => { const [x, y] = [Math.min(a, b), Math.max(a, b)]; this.run('select_cells', { obj, from: col ? [0, x] : [x, 0], to: col ? [table.count - 1, y] : [y, table.sizes.length - 1] }, { quiet: true, reveal: false }); };
    const line = event.button === 0 && !event.shiftKey ? this.gripLine(event, g) : -1;
    if (line >= 0) { this.moveLine(event, { col, index: line, obj }, () => choose(i, i)); return; }
    const old = this.state.cells;
    const from = event.shiftKey && old ? (col ? (i < old[2] ? old[3] : old[2]) : i < old[0] ? old[1] : old[0]) : i;
    choose(from, i);
    if (event.button !== 0) return;
    let last = i;
    this.follow((e) => {
      const r = this.stack.getBoundingClientRect(); const v = col ? e.clientX - r.left : e.clientY - r.top;
      const now = this.gripAt; if (!now) return;
      let to = last;
      if (col) { const c = now.parts[0].cols; to = c.findIndex(([, b]) => v < b); if (to < 0) to = c.length - 1; } else { const rows = now.parts.flatMap((p) => p.rows); const hit = rows.find(([,, , b]) => v < b) ?? rows.at(-1); to = hit[0] + hit[1] - 1; }
      if (to !== last) { last = to; choose(from, to); }
    }, () => this.hooks.selected?.(), true);
  }
  /** A line of a table is moved. Chosen columns (rows) change together, in proportion; else the one before the line, and the
   *  next column gives the room (Ctrl: the table grows instead). `pressed`: what a press without moving does. */
  moveLine(event, near, pressed = null) {
    const { col, obj, index } = near;
    if (index < 0) { this.run('select_objects', { objs: [obj] }, { reveal: false }); this.drag(event); return; }
    const start = col ? event.clientX : event.clientY;
    const page = this.pointAt(event.clientX, event.clientY).page;
    const at = this.tableAt(obj);
    const st = this.state; const a = st.cells && JSON.stringify(st.table?.obj) === JSON.stringify(obj) ? (col ? [st.cells[2], st.cells[3]] : [st.cells[0], st.cells[1]]) : null;
    const many = a && a[1] > a[0] && index >= a[0] && index <= a[1] ? a : null;
    const op = (d, e) => ({ obj, index, by: +(d / this.k / MM).toFixed(3), ...(col && e.ctrlKey ? { keep: false } : {}) });
    let d = 0; let args = null;
    this.follow((e) => {
      d = (col ? e.clientX : e.clientY) - start;
      if (!args && Math.abs(d) < 3) return;
      args = op(d, e);
      const { old, new: now } = this.call('table_lines', { ...args, col });
      this.ghost.hidden = false;
      let html = '';
      const mark = (l, t, w, h, on) => { html += `<i${on ? ' class="now"' : ''} style="left:${l.toFixed(1)}px;top:${t.toFixed(1)}px;width:${w.toFixed(1)}px;height:${h.toFixed(1)}px"></i>`; };
      for (const p of at?.parts ?? []) {
        if (col) { let by = 0; p.cols.forEach(([, x], i) => { by += (now[i] - old[i]) * this.k; if (Math.abs(by) > 0.3 || i === index) mark(x + by, p.top, 1, p.high, i === index); }); continue; }
        if (p.page !== page) continue;
        const here = p.rows.map(([r]) => r); let by = 0; const done = new Set();
        for (const [r, n,, y] of p.rows) { for (let j = r; j < r + n; j += 1) if (!done.has(j) && here[0] <= j) { done.add(j); by += (now[j] - old[j]) * this.k; } if (Math.abs(by) > 0.3 || r + n - 1 === index) mark(p.left, y + by, p.wide, 1, r + n - 1 === index); }
      }
      const mm = (v) => (v / MM).toFixed(1);
      const sum = (l) => l.reduce((x, y) => x + y, 0);
      const tight = !col && now[index] > old[index] + args.by * MM + 30 && !many;
      const words = many ? `${col ? T(`칸 ${many[1] - many[0] + 1}개`, `${many[1] - many[0] + 1} columns`) : T(`줄 ${many[1] - many[0] + 1}개`, `${many[1] - many[0] + 1} rows`)} · ${mm(sum(now.slice(many[0], many[1] + 1)))} mm` : `${mm(now[index])} mm${tight ? ` · ${T('글이 들어갈 만큼', 'room for the text')}` : ''}`;
      const r = this.stack.getBoundingClientRect();
      this.ghost.innerHTML = `${html}<output style="left:${(e.clientX - r.left + 14).toFixed(0)}px;top:${(e.clientY - r.top + 14).toFixed(0)}px">${words}</output>`;
    }, () => {
      this.ghost.hidden = true; this.ghost.replaceChildren();
      if (!args) {
        // Pointed at only: the edge of a table chooses it, a line inside is a place in the text.
        const p = this.pointAt(event.clientX, event.clientY);
        if (pressed) pressed(); else if (near.rim) this.run('select_objects', { objs: [obj] }, { reveal: false }); else this.run('click', { page: p.page, x: p.x, y: p.y }, { reveal: false });
        return;
      }
      this.run('table', { op: col ? 'move_col' : 'move_row', ...args }, { reveal: false });
    });
  }
  /** The whole table wider or higher, its columns and rows in proportion. `f`: the part of it that is seen. */
  sizeTable(event, h, obj, f) {
    const [x0, y0] = [event.clientX, event.clientY]; const mm = (v) => v / this.k / MM;
    let dw = 0; let dh = 0;
    this.follow((e) => {
      if (h.includes('e')) dw = Math.max(20 - f.w, e.clientX - x0);
      if (h.includes('s')) dh = Math.max(10 - f.h, e.clientY - y0);
      this.ghost.hidden = false;
      this.ghost.innerHTML = `<b style="left:${f.x}px;top:${f.y}px;width:${f.w + dw}px;height:${f.h + dh}px"></b><output style="left:${f.x + f.w + dw + 14}px;top:${f.y + f.h + dh + 14}px">${mm(f.w + dw).toFixed(1)} × ${mm(f.h + dh).toFixed(1)} mm</output>`;
    }, () => {
      this.ghost.hidden = true; this.ghost.replaceChildren();
      if (Math.abs(dw) > 1 || Math.abs(dh) > 1) this.run('table', { op: 'grow', obj, dw: +mm(dw).toFixed(3), dh: +mm(dh).toFixed(3) }, { reveal: false });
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
