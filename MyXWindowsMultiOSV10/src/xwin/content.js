// The inside of one X window: its picture on a canvas, and the mouse, the keys, the input method and the
// clipboard for it. Used by the floating windows of a browser page (desk.js) and by a window of the
// system that holds one X window (single.js).
import { keyCode, otherText } from './keys.js';
import { hear, say } from './link.js';

/** One X pixel is one pixel of the screen. */
export const ratio = () => globalThis.devicePixelRatio || 1;

/** One hidden field takes the text of input methods for whichever window is active. */
let typing = null;
let active = null;
const down = new Set();
let composing = false;

function letGo() {
  for (const code of down) if (active) say({ t: 'key', d: active.d, code, on: false });
  down.clear();
}

function makeTyping() {
  typing = document.createElement('textarea');
  typing.className = 'xw-typing';
  typing.setAttribute('aria-hidden', 'true');
  typing.tabIndex = -1;
  typing.autocapitalize = 'off';
  typing.spellcheck = false;
  document.body.append(typing);
  const text = (s) => { if (s && active) say({ t: 'text', d: active.d, text: s }); };
  typing.addEventListener('keydown', (e) => {
    // These belong to the input method; what it makes of them arrives as text.
    if (!active || e.isComposing || e.keyCode === 229) return;
    if (e.ctrlKey && e.altKey && e.key === 'Enter' && active.onFull) { e.preventDefault(); active.onFull(); return; }
    const paste = (e.ctrlKey || e.metaKey) && e.code === 'KeyV';
    const other = otherText(e);
    if (other) { e.preventDefault(); text(other); return; }
    const code = keyCode(e.code);
    if (!code) return;
    const press = () => { down.add(code); say({ t: 'locks', d: active.d, caps: e.getModifierState('CapsLock'), num: e.getModifierState('NumLock') }); say({ t: 'key', d: active.d, code, on: true }); };
    if (!paste) { e.preventDefault(); press(); return; }
    // The browser gives the clipboard only with its own paste event, which follows this one: the key goes after it.
    const at = active;
    setTimeout(() => { if (at === active) press(); }, 40);
  });
  typing.addEventListener('keyup', (e) => {
    const code = keyCode(e.code);
    if (!code || !active) return;
    const up = () => { if (down.delete(code)) say({ t: 'key', d: active?.d ?? 0, code, on: false }); };
    if (e.code === 'KeyV') setTimeout(up, 60); else up();
  });
  typing.addEventListener('paste', (e) => {
    e.preventDefault();
    const s = e.clipboardData.getData('text/plain');
    if (s) { say({ t: 'copied', text: s.replace(/\r\n/g, '\n') }); return; }
    const file = [...e.clipboardData.files].find((f) => f.type === 'image/png');
    file?.arrayBuffer().then((b) => { let t = ''; for (const c of new Uint8Array(b)) t += String.fromCharCode(c); say({ t: 'copied', png: btoa(t) }); });
  });
  typing.addEventListener('compositionstart', () => { composing = true; typing.classList.add('composing'); });
  typing.addEventListener('compositionend', (e) => { composing = false; typing.classList.remove('composing'); text(e.data); typing.value = ''; });
  // Text that comes without a key or a composition (an emoji picker, an input method that gives it at once).
  typing.addEventListener('input', () => { if (!composing) { text(typing.value); typing.value = ''; } });
  typing.addEventListener('blur', () => { letGo(); if (active) { say({ t: 'focus', d: active.d, w: 0 }); active.blurred(); active = null; } });
}

/** Pictures and text copied by X programs go to the clipboard of this computer (a page may, right after a click or key). */
hear((m) => {
  // A window of the system leaves this to the program around it (src-tauri/src/xwin.rs).
  if (m.t !== 'clip' || document.body.classList.contains('xw-single')) return;
  const write = () => {
    if (m.text != null) return navigator.clipboard?.writeText(m.text);
    if (m.png) return navigator.clipboard?.write([new ClipboardItem({ 'image/png': new Blob([Uint8Array.from(atob(m.png), (c) => c.charCodeAt(0))], { type: 'image/png' }) })]);
    return undefined;
  };
  Promise.resolve(write()).catch(() => {});
});

export class XContent {
  /** `origin()` gives the window's place in X coordinates. */
  constructor(show, origin) {
    Object.assign(this, { d: show.d, win: show.w, origin, root: show.root });
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'xw-canvas';
    this.paper = this.canvas.getContext('2d');
    this.onFull = null;
    this.blurred = () => {};
    this.resize(show.at[2], show.at[3]);
    this.shape(show.shape);
    if (!typing) makeTyping();
    this.listen();
  }

  /** The picture keeps what it shows when the size changes; the rest arrives soon. */
  resize(w, h) {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      const old = this.canvas.width && this.canvas.height ? this.paper.getImageData(0, 0, Math.min(w, this.canvas.width), Math.min(h, this.canvas.height)) : null;
      this.canvas.width = w;
      this.canvas.height = h;
      if (old && this.drawn) this.paper.putImageData(old, 0, 0);
    }
    this.canvas.style.width = `${w / ratio()}px`;
    this.canvas.style.height = `${h / ratio()}px`;
  }

  shape(list) {
    this.canvas.style.clipPath = list ? `path('${list.map(([x, y, w, h]) => `M${x / ratio()} ${y / ratio()}h${w / ratio()}v${h / ratio()}h${-w / ratio()}z`).join('')}')` : '';
  }

  draw(p) {
    this.drawn = true;
    this.paper.putImageData(p.image, p.x, p.y);
  }

  cursor(c) {
    const r = ratio();
    this.canvas.style.cursor = c.name ?? (r === 1 ? `url(${c.url}) ${c.x} ${c.y}, default` : `image-set(url(${c.url}) ${r}x) ${Math.round(c.x / r)} ${Math.round(c.y / r)}, default`);
  }

  focus() {
    if (active === this && document.activeElement === typing) return;
    if (active && active !== this) letGo();
    const before = active;
    active = this;
    typing.focus({ preventScroll: true });
    if (before && before !== this) before.blurred();
    say({ t: 'focus', d: this.d, w: this.win });
  }

  place(e) {
    const r = this.canvas.getBoundingClientRect();
    const [x, y] = this.root ? [0, 0] : this.origin();
    return { x: Math.floor((e.clientX - r.left) * ratio()) + x, y: Math.floor((e.clientY - r.top) * ratio()) + y };
  }

  listen() {
    const c = this.canvas;
    let pending = null;
    const move = () => { if (pending) { say(pending); pending = null; } };
    const button = (e, on) => {
      move();
      const n = [1, 2, 3, 8, 9][e.button];
      if (n) say({ t: 'button', d: this.d, w: this.win, n, on, ...this.place(e) });
    };
    c.addEventListener('pointermove', (e) => {
      if (!pending) requestAnimationFrame(move);
      pending = { t: 'motion', d: this.d, w: this.win, ...this.place(e) };
    });
    c.addEventListener('pointerleave', (e) => { if (!e.buttons) { move(); say({ t: 'motion', d: this.d, w: 0, ...this.place(e) }); } });
    // A second mouse button while the first is held has no pointer event of its own: the mouse is heard by its
    // own events, fingers and pens by the pointer's.
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      if (e.pointerType !== 'mouse') { e.preventDefault(); press(e); }
    });
    c.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') button(e, false); });
    const press = (e) => {
      const at = { left: `${e.clientX}px`, top: `${e.clientY}px` };
      Object.assign(typing.style, at);
      if (!this.popup) this.focus();
      button(e, true);
    };
    c.addEventListener('mousedown', (e) => { e.preventDefault(); press(e); });
    c.addEventListener('mouseup', (e) => { e.preventDefault(); button(e, false); });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    let turned = { x: 0, y: 0 };
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      move();
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      turned = { x: turned.x + e.deltaX * unit, y: turned.y + e.deltaY * unit };
      for (const [axis, less, more] of [['y', 4, 5], ['x', 6, 7]]) {
        let steps = Math.trunc(turned[axis] / 60);
        turned[axis] -= steps * 60;
        for (steps = Math.max(-10, Math.min(10, steps)); steps; steps -= Math.sign(steps)) for (const on of [true, false]) say({ t: 'button', d: this.d, w: this.win, n: steps < 0 ? less : more, on, ...this.place(e) });
      }
    }, { passive: false });
  }

  close() {
    if (active === this) { letGo(); active = null; }
    this.canvas.remove();
  }
}
