// Popup windows (settings, about, confirmation, error, progress, recent files,
// print preview, menus, find, validation results, code generation, text import …).
//
// Desktop: each popup is its own OS window (label "popup-<kind>") owned by the
// main window — it can sit outside the main window, is moved on its own, and
// closes with the main window (lib.rs). Web: the same popup page runs in a
// floating frame inside the page. While the tutorial runs, the desktop app also
// uses frames so that a screen recording of the main window shows the popups.
//
// Opening parameters go through localStorage (`myproductionflow.popup.<kind>`), which
// every window of the app shares. Popups answer with messages:
//
// The print windows ('print' for the report, 'print-guide' and 'print-tutorial' for the documents) are windows of
// their own: desktop — an ordinary OS window with the system title bar and a taskbar button, not owned by the main
// window (lib.rs open_print_window); web — a browser window. Only the tutorial shows them as frames.
//   { kind, type: 'result' | 'action' | 'ready' | 'place' | 'close' | 'hide' | 'drag', data }
import { emitTo, invoke, isDesktop, listen } from './native.js';

const PRINT_SIZE = { width: 1240, height: 900 };

/** Logical size of each popup, measured to fit its content (Korean and English, full lists) without scrolling
 * or empty space. Fixed; confirm, about, welcome and prompt then follow their content height (fitHeight). */
export const POPUPS = {
  settings: { width: 1100, height: 700 },
  about: { width: 740, height: 600 },
  confirm: { width: 540, height: 270 },
  error: { width: 720, height: 500 },
  progress: { width: 520, height: 220 },
  recent: { width: 800, height: 510 },
  menu: { width: 300, height: 200 },
  theme: { width: 360, height: 668 },
  welcome: { width: 640, height: 470 },
  color: { width: 300, height: 300 },
  prompt: { width: 520, height: 230 },
  experiment: { width: 960, height: 600 },
  report: { width: 1180, height: 800 },
  print: PRINT_SIZE,
  'print-guide': PRINT_SIZE,
  'print-tutorial': PRINT_SIZE,
};

/** A print window: a window of its own, not a popup of the main window. */
export const isPrintKind = (kind) => /^print(-|$)/.test(kind);

export const popupKey = (kind) => `myproductionflow.popup.${kind}`;

export function popupParams(kind) {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(popupKey(kind)) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

/**
 * Opens a print window — from the main window or from a document window — or brings the one already open to the
 * front with the new content. Desktop: resolves once the OS window exists; web: with the browser window, or null
 * when the browser refused to open one.
 */
export async function openPrintWindow(kind, params, { title = '', dark = false } = {}) {
  globalThis.localStorage?.setItem(popupKey(kind), JSON.stringify({ ...params, at: Date.now() }));
  const { width, height } = POPUPS[kind];
  if (isDesktop()) return invoke('open_print_window', { kind, title, width, height, dark });
  const w = Math.min(width, screen.availWidth); const h = Math.min(height, screen.availHeight);
  const left = Math.max(0, Math.round((screen.availLeft ?? 0) + (screen.availWidth - w) / 2)); const top = Math.max(0, Math.round((screen.availTop ?? 0) + (screen.availHeight - h) / 2));
  const win = globalThis.open(`${location.pathname}?popup=${kind}`, `myproductionflow-${kind}`, `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
  win?.focus?.();
  return win ?? null;
}

export class PopupHost {
  constructor() {
    this.actions = new Map();
    this.pending = new Map();
    this.frames = new Map();
    // Web: hidden frames kept loaded for the next time (progress) — the page cannot load a frame while a long job holds it.
    this.parked = new Map();
    /** Frames instead of OS windows on the desktop (tutorial recording). */
    this.inline = false;
    /** Web: the print windows opened from here (browser windows). */
    this.windows = new Map();
    this.opened = [];
    this.drawn = new Map();
    /** When each kind last sent its result: its window closes right after that. */
    this.answeredTime = new Map();
    this.open = this.open.bind(this);
  }

  /**
   * Resolves once the popup `kind` has drawn itself (it sends 'drawn'; the progress window does), or after
   * `timeout` ms at the latest — a long computation starts after it, so the window is on screen with its text.
   */
  whenDrawn(kind, timeout = 1500) {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); this.drawn.delete(kind); resolve(); };
      const timer = setTimeout(done, timeout);
      this.drawn.set(kind, done);
    });
  }

  get useFrames() {
    return !isDesktop() || this.inline;
  }

  async init() {
    if (isDesktop()) {
      await listen('popup-message', (message) => this.receive(message, false));
      await listen('popup-hidden', (kind) => { if (!this.reopenedSinceResult(kind)) this.settle(kind, null); });
    }
    window.addEventListener('message', (event) => {
      if (event.origin === location.origin && event.data?.myproductionflow) this.receive(event.data, true);
    });
  }

  /** Registers a handler for `action` messages (e.g. settings asking for a background image). */
  on(action, handler) {
    this.actions.set(action, handler);
  }

  /**
   * A popup hides itself right after sending its result. When the host has
   * opened the same popup again in between (a submenu reusing the menu), that
   * late "hidden" belongs to the old request and must not cancel the new one.
   */
  reopenedSinceResult(kind) {
    const answered = this.answeredAt?.[kind];
    if (answered == null) return false;
    this.answeredAt[kind] = null;
    return (this.openCount?.[kind] ?? 0) > answered;
  }

  settle(kind, value) {
    const resolve = this.pending.get(kind);
    if (resolve) {
      this.pending.delete(kind);
      resolve(value);
    }
  }

  receive({ kind, type, data, open }, fromFrame) {
    if (type === 'drawn') { this.drawn.get(kind)?.(); return; }
    if (type === 'result') {
      this.answeredAt = { ...this.answeredAt, [kind]: this.openCount?.[kind] ?? 0 };
      this.answeredTime.set(kind, Date.now());
      this.settle(kind, data ?? null);
    }
    else if (type === 'action') {
      const handler = this.actions.get(data?.action);
      if (handler) Promise.resolve(handler(data, kind)).catch((error) => this.actions.get('error')?.(error));
    } else if (fromFrame) this.frameMessage(kind, type, data, open);
  }

  /**
   * Opens a popup. `anchor` = { x, y, flipY } in screen CSS pixels (menus), or
   * nothing to centre it over the main window. Resolves with the popup's result
   * (null when it closes without one).
   */
  open(kind, params = {}, { anchor = null, delay = 0 } = {}) {
    const size = POPUPS[kind];
    this.settle(kind, null);
    this.openCount = { ...this.openCount, [kind]: (this.openCount?.[kind] ?? 0) + 1 };
    try {
      globalThis.localStorage?.setItem(popupKey(kind), JSON.stringify({ ...params, anchor, at: Date.now(), open: this.openCount[kind] }));
    } catch { /* the popup falls back to its defaults */ }
    this.opened.push({ kind, at: Date.now() });
    const result = new Promise((resolve) => this.pending.set(kind, resolve));
    if (!this.useFrames) {
      const x = anchor ? anchor.x : window.screenX + (window.outerWidth - size.width) / 2;
      const y = anchor ? anchor.y : window.screenY + Math.max(40, (window.outerHeight - size.height) / 2);
      // delay (progress): the window is shown by the backend after that long, unless hidden before.
      const show = () => invoke('open_popup', { kind, x: Math.round(x), y: Math.round(y), width: size.width, height: size.height, show: true, delay: Math.max(0, Math.round(delay)) });
      // One question right after another: the window of the first is still closing and would take the new one with it.
      const wait = kind === 'menu' ? 0 : (this.answeredTime.get(kind) ?? 0) + 250 - Date.now();
      (wait > 0 ? new Promise((go) => setTimeout(go, wait)).then(() => (this.pending.has(kind) ? show() : null)) : show())
        .catch((error) => { this.settle(kind, null); this.actions.get('error')?.(error); });
    } else {
      this.openFrame(kind, anchor, delay);
    }
    return result;
  }

  /** Opens a print window (openPrintWindow); a frame in the page during the tutorial or when the browser blocks windows. */
  async openPrint(kind, params, look) {
    if (!this.inline) {
      const win = await openPrintWindow(kind, params, look);
      if (isDesktop()) return;
      if (win) { this.windows.set(kind, win); return; }
    }
    this.open(kind, params);
  }

  /** Creates a hidden popup ahead of time so it opens instantly later (menus). */
  prewarm(kind, { warm = false } = {}) {
    // Never touches the popup's parameters (a menu opened meanwhile keeps its items) — except `warm`: the
    // page then draws nothing and does not show itself (progress, which shows only when asked).
    if (this.useFrames) {
      // Web: only the progress frame is made ahead of time (loaded and drawn while the page is idle), then parked.
      // A kept frame taken out of the page meanwhile (the tutorial's clean-up removes the page's popups) no longer
      // counts: it is made again, as openFrame does — before, the progress window then opened late, unprepared.
      if (this.parked.has(kind) && !this.parked.get(kind).isConnected) this.parked.delete(kind);
      if (this.frames.has(kind) && !this.frames.get(kind).isConnected) this.frames.delete(kind);
      if (!warm || this.frames.has(kind) || this.parked.has(kind)) return Promise.resolve();
      try { globalThis.localStorage?.setItem(popupKey(kind), JSON.stringify({ warm: true })); } catch { /* defaults */ }
      this.openFrame(kind, null);
      this.park(kind);
      return Promise.resolve();
    }
    if (this.pending.has(kind)) return Promise.resolve();
    if (warm) {
      try { globalThis.localStorage?.setItem(popupKey(kind), JSON.stringify({ warm: true })); } catch { /* defaults */ }
    }
    const size = POPUPS[kind];
    return invoke('open_popup', { kind, x: -32000, y: -32000, width: size.width, height: size.height, show: false }).catch(() => {});
  }

  /** Sends a message to an open popup. */
  post(kind, message) {
    const frame = this.frames.get(kind);
    if (frame) {
      frame.querySelector('iframe')?.contentWindow?.postMessage({ myproductionflowHost: true, ...message }, location.origin);
      return Promise.resolve();
    }
    if (isDesktop()) return emitTo(`popup-${kind}`, 'popup-message', message).catch(() => {});
    const win = this.windows.get(kind);
    if (win && !win.closed) win.postMessage({ myproductionflowHost: true, ...message }, location.origin);
    return Promise.resolve();
  }

  close(kind) {
    this.settle(kind, null);
    if (this.frames.has(kind)) {
      this.removeFrame(kind);
      return Promise.resolve();
    }
    if (isDesktop()) return invoke('close_popup', { kind }).catch(() => {});
    this.windows.get(kind)?.close();
    this.windows.delete(kind);
    return Promise.resolve();
  }

  /** Closes the popups of the main window. Print windows stay: they are windows of their own. */
  closeAll() {
    return Promise.all(Object.keys(POPUPS).filter((kind) => !isPrintKind(kind) || this.frames.has(kind)).map((kind) => (kind === 'menu' ? this.hideMenu() : this.close(kind))));
  }

  /** Hides a popup but keeps its window for the next time (progress: opening it again is then instant). */
  hide(kind) {
    this.settle(kind, null);
    if (this.frames.has(kind)) { if (kind === 'progress') this.park(kind); else this.removeFrame(kind); return Promise.resolve(); }
    return isDesktop() ? invoke('hide_popup', { kind }).catch(() => {}) : Promise.resolve();
  }

  hideMenu() {
    this.settle('menu', null);
    if (this.frames.has('menu')) { this.removeFrame('menu'); return Promise.resolve(); }
    return isDesktop() ? invoke('hide_popup', { kind: 'menu' }).catch(() => {}) : Promise.resolve();
  }

  isOpen(kind) {
    return this.pending.has(kind) || this.frames.has(kind);
  }

  // ───────────────────────── frames (web, tutorial)

  /** Hides a frame but keeps it loaded (web progress): the next open shows it at once. */
  park(kind) {
    const frame = this.frames.get(kind);
    if (!frame) return;
    frame.style.visibility = 'hidden';
    frame.classList.remove('web-popup-delayed');
    this.frames.delete(kind);
    this.parked.set(kind, frame);
  }

  /** `delay` (ms): the frame fades in that late by a CSS animation — it runs even while a long job holds the page. */
  openFrame(kind, anchor, delay = 0) {
    const size = POPUPS[kind];
    let frame = this.frames.get(kind);
    // A kept frame taken out of the page meanwhile (a reset of the page's popups) is made again, not reused unseen.
    if (this.parked.has(kind) && !this.parked.get(kind).isConnected) this.parked.delete(kind);
    if (frame && !frame.isConnected) { this.frames.delete(kind); frame = null; }
    if (!frame && this.parked.has(kind)) {
      frame = this.parked.get(kind);
      this.parked.delete(kind);
      this.frames.set(kind, frame);
      this.post(kind, { type: 'refresh' });
    } else if (!frame) {
      frame = document.createElement('div');
      frame.className = `web-popup web-popup-${kind}`;
      frame.dataset.kind = kind;
      frame.innerHTML = `<iframe title="popup-${kind}" src="${location.pathname}?popup=${kind}"></iframe>`;
      frame.style.visibility = 'hidden';
      document.body.append(frame);
      this.frames.set(kind, frame);
      if (kind === 'menu') this.addMenuShield(frame);
    } else {
      this.post(kind, { type: 'refresh' });
    }
    frame.style.width = `${size.width}px`;
    frame.style.height = `${size.height}px`;
    const left = anchor ? anchor.x - window.screenX : (window.innerWidth - size.width) / 2;
    const top = anchor ? anchor.y - window.screenY : Math.max(20, (window.innerHeight - size.height) / 2);
    this.placeFrame(frame, left, top, size.width, size.height);
    frame.classList.toggle('web-popup-delayed', delay > 0);
    if (delay > 0) frame.style.setProperty('--popup-delay', `${Math.round(delay)}ms`);
    if (kind !== 'menu') frame.style.visibility = '';
  }

  /** A transparent layer behind a menu frame: clicking outside closes it. */
  addMenuShield(frame) {
    const shield = document.createElement('div');
    shield.className = 'web-popup-shield';
    shield.addEventListener('pointerdown', () => this.hideMenu());
    shield.addEventListener('contextmenu', (event) => { event.preventDefault(); this.hideMenu(); });
    frame.before(shield);
    frame.shield = shield;
  }

  placeFrame(frame, left, top, width, height, flipTop = null) {
    let x = Math.min(left, window.innerWidth - width - 4);
    let y = top;
    if (y + height > window.innerHeight - 4) y = flipTop != null && flipTop - height >= 0 ? flipTop - height : window.innerHeight - height - 4;
    x = Math.max(4, x);
    y = Math.max(4, y);
    Object.assign(frame.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  }

  removeFrame(kind) {
    const frame = this.frames.get(kind);
    if (!frame) return;
    frame.shield?.remove();
    frame.remove();
    this.frames.delete(kind);
  }

  frameMessage(kind, type, data = {}, open = undefined) {
    const frame = this.frames.get(kind);
    if (!frame) return;
    if (type === 'ready') frame.style.visibility = '';
    else if (type === 'place') {
      const left = data.x - window.screenX;
      const top = data.y - window.screenY;
      this.placeFrame(frame, left, top, data.width, data.height, data.flipY != null ? data.flipY - window.screenY : null);
      frame.style.visibility = '';
      frame.querySelector('iframe')?.focus();
    } else if (type === 'resize') {
      frame.style.height = `${data.height}px`;
    } else if (type === 'drag') {
      frame.style.left = `${parseFloat(frame.style.left) + data.dx}px`;
      frame.style.top = `${parseFloat(frame.style.top) + data.dy}px`;
    } else if (type === 'close' || type === 'hide') {
      // A late goodbye of the opening before this one.
      if (open != null && open !== this.openCount?.[kind]) return;
      this.settle(kind, null);
      this.removeFrame(kind);
    }
  }
}
