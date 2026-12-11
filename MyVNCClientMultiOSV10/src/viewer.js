// One remote screen in the window: the canvas (drawn from the frames the engine hands over, or the
// browser engine's own canvas), scaling (fit, 1:1, zoom), the pointer shape, and the keyboard,
// mouse, wheel and clipboard going to the server.
import { call, frame, webCanvas } from './platform/api.js';
import { keysymOf, scancodeOf } from './keys.js';

const POINTER_INTERVAL = 16;
const LOCAL_CURSOR_CSS = {
  dot: `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><circle cx="5" cy="5" r="3" fill="white" stroke="black" stroke-width="1.5"/></svg>')}") 5 5, crosshair`,
  arrow: 'default',
  crosshair: 'crosshair',
  none: 'none',
};

/** Parses vnc_frame's bytes: u32 count, then per rectangle x, y, w, h (u32 LE) and RGBA. */
export function parseFrame(buffer) {
  const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(buffer?.buffer ?? buffer ?? [], buffer?.byteOffset ?? 0, buffer?.byteLength);
  if (bytes.length < 4) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(0, true);
  const out = [];
  let o = 4;
  for (let i = 0; i < count && o + 16 <= bytes.length; i += 1) {
    const x = view.getUint32(o, true);
    const y = view.getUint32(o + 4, true);
    const w = view.getUint32(o + 8, true);
    const h = view.getUint32(o + 12, true);
    o += 16;
    const n = w * h * 4;
    if (o + n > bytes.length) break;
    out.push({ x, y, w, h, rgba: bytes.subarray(o, o + n) });
    o += n;
  }
  return out;
}

/** The size the screen is drawn at in a box, for a scale mode. */
export function fitSize(mode, zoom, screenW, screenH, boxW, boxH) {
  if (!screenW || !screenH) return { width: 0, height: 0, scale: 1 };
  let scale = 1;
  if (mode === 'fit') scale = Math.min(boxW / screenW, boxH / screenH);
  else if (mode === 'zoom') scale = zoom / 100;
  if (!(scale > 0)) scale = 1;
  return { width: Math.max(1, Math.round(screenW * scale)), height: Math.max(1, Math.round(screenH * scale)), scale };
}

/** The mouse buttons of a pointer event as the RFB mask (1 left, 2 middle, 4 right, 128/256 back/forward ignored). */
export const buttonMask = (buttons) => ((buttons & 1) ? 1 : 0) | ((buttons & 4) ? 2 : 0) | ((buttons & 2) ? 4 : 0);

/** The middle and right buttons trade places (a left-handed or a two-button habit on the remote side). */
export const swapMiddleRight = (mask) => (mask & ~6) | ((mask & 2) ? 4 : 0) | ((mask & 4) ? 2 : 0);

/** How long a left or right press waits for the other one before it counts on its own (3-button emulation). */
export const EMULATE_MS = 100;

/**
 * Three buttons from two: left and right pressed together are the middle button, held until both are
 * up. `state` keeps the chord between events. Returns the mask to send, or null to wait a moment.
 */
export function emulateMiddle(mask, state, waited = false) {
  const both = (mask & 1) && (mask & 4);
  if (both || (state.chord && (mask & 5))) {
    state.chord = true;
    return (mask & ~5) | 2;
  }
  state.chord = false;
  const pressed = mask & ~state.last & 5;
  if (pressed && !waited) return null;
  return mask;
}

export class SessionView {
  /**
   * session: { id, title, ... } as the app keeps it; hooks: { settings(), view(), viewOnly(),
   * onSize(w, h), onLocalKey(event) → true when the window handles the key (shortcuts) }.
   */
  constructor(session, hooks) {
    this.session = session;
    this.hooks = hooks;
    this.width = 0;
    this.height = 0;
    this.element = document.createElement('div');
    this.element.className = 'session-view';
    this.element.dataset.session = String(session.id);
    this.element.innerHTML = '<div class="screen-scroll"><div class="screen-stage"></div></div><div class="session-overlay" hidden></div>';
    this.scroll = this.element.querySelector('.screen-scroll');
    this.stage = this.element.querySelector('.screen-stage');
    this.overlay = this.element.querySelector('.session-overlay');
    const own = webCanvas(session.id);
    this.canvas = own ?? document.createElement('canvas');
    this.canvas.classList.add('remote-canvas');
    this.canvas.tabIndex = 0;
    this.ctx = own ? null : this.canvas.getContext('2d', { alpha: false });
    this.stage.append(this.canvas);
    this.pending = false;
    this.fetching = false;
    this.cursorCss = '';
    this.pressed = new Map();
    this.lastPointer = { x: 0, y: 0, mask: 0 };
    this.chord = { chord: false, last: 0 };
    this.chordTimer = 0;
    this.pointerAt = 0;
    this.pointerTimer = 0;
    this.wheelX = 0;
    this.wheelY = 0;
    this.lastClip = null;
    this.sticky = new Set();
    this.bind();
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(this.scroll);
  }

  get viewOnly() { return this.hooks.viewOnly(); }

  bind() {
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      c.focus({ preventScroll: true });
      c.setPointerCapture?.(e.pointerId);
      this.sendPointer(e, true);
      e.preventDefault();
    });
    c.addEventListener('pointerup', (e) => { this.sendPointer(e, true); e.preventDefault(); });
    c.addEventListener('pointermove', (e) => this.sendPointer(e, false));
    c.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    c.addEventListener('keydown', (e) => this.onKey(e, true));
    c.addEventListener('keyup', (e) => this.onKey(e, false));
    c.addEventListener('blur', () => this.releaseAll());
    c.addEventListener('focus', () => this.syncClipboardOut());
    c.addEventListener('paste', (e) => {
      const text = e.clipboardData?.getData('text/plain');
      if (text && !this.viewOnly) call('vnc_clipboard', { id: this.session.id, text }).catch(() => {});
    });
  }

  /** Remote coordinates of a pointer event. */
  remotePoint(e) {
    const r = this.canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * this.width;
    const y = ((e.clientY - r.top) / r.height) * this.height;
    return { x: Math.max(0, Math.min(this.width - 1, Math.floor(x))), y: Math.max(0, Math.min(this.height - 1, Math.floor(y))) };
  }

  sendPointer(e, now) {
    if (this.viewOnly || !this.width) return;
    const { x, y } = this.remotePoint(e);
    const view = this.hooks.view();
    let mask = buttonMask(e.buttons);
    if (view.emulate3) {
      clearTimeout(this.chordTimer);
      const raw = mask;
      const emulated = emulateMiddle(raw, this.chord);
      if (emulated == null) {
        // A first left or right press: wait whether the other one follows.
        this.chordTimer = setTimeout(() => {
          const late = emulateMiddle(raw, this.chord, true);
          this.chord.last = raw;
          this.lastPointer = { x, y, mask: view.swapButtons ? swapMiddleRight(late) : late };
          this.pointerAt = performance.now();
          call('vnc_pointer', { id: this.session.id, x, y, mask: this.lastPointer.mask }).catch(() => {});
        }, EMULATE_MS);
        return;
      }
      this.chord.last = raw;
      mask = emulated;
    }
    if (view.swapButtons) mask = swapMiddleRight(mask);
    this.lastPointer = { x, y, mask };
    const send = () => {
      this.pointerAt = performance.now();
      const p = this.lastPointer;
      call('vnc_pointer', { id: this.session.id, x: p.x, y: p.y, mask: p.mask }).catch(() => {});
    };
    clearTimeout(this.pointerTimer);
    const wait = POINTER_INTERVAL - (performance.now() - this.pointerAt);
    if (now || wait <= 0) send(); else this.pointerTimer = setTimeout(send, wait);
  }

  onWheel(e) {
    e.preventDefault();
    if (this.viewOnly || !this.width) return;
    const unit = e.deltaMode === 0 ? 1 / 50 : e.deltaMode === 1 ? 1 / 3 : 1;
    this.wheelX += e.deltaX * unit;
    this.wheelY += e.deltaY * unit;
    const dx = Math.trunc(this.wheelX);
    const dy = Math.trunc(this.wheelY);
    if (!dx && !dy) return;
    this.wheelX -= dx;
    this.wheelY -= dy;
    const { x, y } = this.remotePoint(e);
    call('vnc_wheel', { id: this.session.id, x, y, dx: Math.max(-10, Math.min(10, dx)), dy: Math.max(-10, Math.min(10, dy)) }).catch(() => {});
  }

  onKey(e, down) {
    if (down && this.hooks.onLocalKey?.(e)) { e.preventDefault(); return; }
    if (this.viewOnly) return;
    // Text typed through an input method arrives composed: send each character.
    if (e.isComposing || e.key === 'Process') return;
    const keysym = keysymOf(e);
    const code = scancodeOf(e);
    if (!keysym && !code) return;
    e.preventDefault();
    e.stopPropagation();
    const id = this.session.id;
    if (down) this.pressed.set(e.code || String(keysym), { keysym, code });
    else {
      const was = this.pressed.get(e.code || String(keysym));
      this.pressed.delete(e.code || String(keysym));
      // The key may print another character on release (Shift let go first): release what was pressed.
      if (was) { call('vnc_key', { id, keysym: was.keysym, code: was.code, down: false }).catch(() => {}); return; }
    }
    call('vnc_key', { id, keysym, code, down }).catch(() => {});
  }

  releaseAll() {
    if (!this.pressed.size) return;
    const id = this.session.id;
    for (const k of this.pressed.values()) call('vnc_key', { id, keysym: k.keysym, code: k.code, down: false }).catch(() => {});
    this.pressed.clear();
    call('vnc_release_keys', { id }).catch(() => {});
  }

  /** A modifier held from the toolbar (Ctrl, Alt, Shift, Win) stays down until pressed again. */
  toggleSticky(keysym) {
    const id = this.session.id;
    const down = !this.sticky.has(keysym);
    if (down) this.sticky.add(keysym); else this.sticky.delete(keysym);
    call('vnc_key', { id, keysym, code: 0, down }).catch(() => {});
    return down;
  }

  releaseSticky() {
    for (const k of this.sticky) call('vnc_key', { id: this.session.id, keysym: k, code: 0, down: false }).catch(() => {});
    this.sticky.clear();
  }

  /** The local clipboard goes to the server when the screen gets the focus (when it changed). */
  async syncClipboardOut() {
    const s = this.hooks.settings();
    if (!s.autoClipboard || this.viewOnly || this.session.options?.clipboard === false) return;
    const text = await call('clipboard_get').catch(() => null);
    if (typeof text === 'string' && text && text !== this.lastClip) {
      this.lastClip = text;
      call('vnc_clipboard', { id: this.session.id, text }).catch(() => {});
    }
  }

  /** The server's clipboard: onto this computer's (when the setting says so). */
  clipboardIn(text) {
    this.lastClip = text;
    if (this.hooks.settings().autoClipboard && this.session.options?.clipboard !== false) call('clipboard_set', { text }).catch(() => {});
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    if (this.ctx) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.ctx.fillStyle = '#000';
      this.ctx.fillRect(0, 0, width, height);
      call('vnc_redraw', { id: this.session.id }).catch(() => {});
    }
    this.layout();
  }

  /** Something changed: fetch it on the next frame (one fetch at a time). */
  update() {
    if (!this.ctx) return;
    this.pending = true;
    if (this.fetching) return;
    this.fetching = true;
    requestAnimationFrame(() => this.pull());
  }

  async pull() {
    while (this.pending) {
      this.pending = false;
      let buffer = null;
      try { buffer = await frame(this.session.id); } catch { buffer = null; }
      if (!buffer) break;
      for (const r of parseFrame(buffer)) {
        if (r.x + r.w > this.canvas.width || r.y + r.h > this.canvas.height) continue;
        this.ctx.putImageData(new ImageData(new Uint8ClampedArray(r.rgba.buffer, r.rgba.byteOffset, r.rgba.length), r.w, r.h), r.x, r.y);
      }
    }
    this.fetching = false;
  }

  /** The pointer shape from the server: desktop (RGBA, base64) or the browser engine (a data URL). */
  setCursor(e) {
    let url = e.url ?? null;
    if (!url && e.rgba && e.width && e.height) {
      const raw = atob(e.rgba);
      const bytes = new Uint8ClampedArray(raw.length);
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
      const c = document.createElement('canvas');
      c.width = e.width;
      c.height = e.height;
      c.getContext('2d').putImageData(new ImageData(bytes, e.width, e.height), 0, 0);
      url = c.toDataURL();
    }
    this.cursorCss = url ? `url("${url}") ${e.hotX ?? 0} ${e.hotY ?? 0}, auto` : (e.width === 0 ? 'none' : '');
    this.applyCursor();
  }

  applyCursor() {
    const view = this.hooks.view();
    // A scaled screen draws the shape at its real size: a big one may be off by the scale, still the best there is.
    this.canvas.style.cursor = this.viewOnly ? 'not-allowed' : this.cursorCss || LOCAL_CURSOR_CSS[view.localCursor] || 'default';
  }

  /** Lays the canvas out for the scale mode. */
  layout() {
    const view = this.hooks.view();
    const boxW = this.scroll.clientWidth;
    const boxH = this.scroll.clientHeight;
    const size = fitSize(view.scale, view.zoom, this.width, this.height, boxW, boxH);
    this.scale = size.scale;
    this.canvas.style.width = `${size.width}px`;
    this.canvas.style.height = `${size.height}px`;
    this.canvas.classList.toggle('pixelated', !view.smooth || size.scale >= 2 || Math.abs(size.scale - 1) < 0.001);
    this.element.classList.toggle('scrolls', view.scale !== 'fit');
    this.stage.style.width = `${Math.max(boxW, size.width)}px`;
    this.stage.style.height = `${Math.max(boxH, size.height)}px`;
    this.applyCursor();
    this.hooks.onSize?.(boxW, boxH);
  }

  /** A text over the screen (connecting, closed) with buttons; empty html hides it. */
  setOverlay(html) {
    this.overlay.hidden = !html;
    this.overlay.innerHTML = html || '';
  }

  focus() { this.canvas.focus({ preventScroll: true }); }

  /** A small JPEG of the screen (data URL) for the address book. */
  thumbnail(maxWidth = 320) {
    if (!this.width) return '';
    const scale = Math.min(1, maxWidth / this.width);
    const c = document.createElement('canvas');
    c.width = Math.round(this.width * scale);
    c.height = Math.round(this.height * scale);
    c.getContext('2d').drawImage(this.canvas, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.7).split(',')[1] ?? '';
  }

  destroy() {
    this.releaseAll();
    this.releaseSticky();
    clearTimeout(this.pointerTimer);
    this.observer.disconnect();
    this.element.remove();
  }
}

