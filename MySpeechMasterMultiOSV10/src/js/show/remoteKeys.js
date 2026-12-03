// Package remote — presenter remotes ("USB pointers"): the key map, its normalisation, key tokens
// and the input filter (held-button repeat debounce, long / double press gestures). Pure: no DOM,
// so tests/unit/remote.test.mjs runs it in Node. The glue that feeds a running show (inline web
// show, the desktop audience window, the presenter view) and the editor is show/remote.js; the
// settings tab is editor/remoteSettings.js. Stored as settings 'remote'.
//
// A presenter remote is a HID keyboard (and often a mouse): its buttons send PageDown / PageUp,
// arrows, Space, Enter, F5 / Shift+F5 / Esc (start-stop button), '.' or B (black screen), and on
// some models Tab, media keys or volume keys. A token names a key the way it was pressed:
// modifiers + KeyboardEvent.code ('PageDown', 'KeyB', 'Period', 'Shift+F5', 'Ctrl+KeyL').

/** Actions a remote button can run, in the order of the settings list. icon = UI icon name. */
export const REMOTE_ACTIONS = [
  { id: 'next', icon: 'chevronRight', keys: ['PageDown', 'ArrowRight', 'ArrowDown', 'Space', 'Enter', 'NumpadEnter', 'Tab', 'KeyN'] },
  { id: 'prev', icon: 'chevronLeft', keys: ['PageUp', 'ArrowLeft', 'ArrowUp', 'Backspace', 'Shift+Tab', 'KeyP'] },
  { id: 'black', icon: 'blackScreen', keys: ['Period', 'KeyB'] },
  { id: 'white', icon: 'whiteScreen', keys: ['Comma', 'KeyW'] },
  { id: 'start', icon: 'play', keys: ['F5'] },
  { id: 'startCurrent', icon: 'playCurrent', keys: ['Shift+F5'] },
  { id: 'end', icon: 'stop', keys: ['Escape'] },
  { id: 'laser', icon: 'laser', keys: ['KeyL', 'Ctrl+KeyL'] },
  { id: 'pen', icon: 'pen', keys: ['KeyD', 'Ctrl+KeyP'] },
  { id: 'eraseInk', icon: 'eraser', keys: ['KeyE'] },
  { id: 'first', icon: 'first', keys: ['Home'] },
  { id: 'last', icon: 'last', keys: ['End'] },
  { id: 'pause', icon: 'pause', keys: [] },
];
export const ACTION_IDS = REMOTE_ACTIONS.map((a) => a.id);

/** Media keys (option mediaKeys) and volume keys (option volumeKeys) — fixed, not in the list. */
export const MEDIA_KEYS = { MediaTrackNext: 'next', MediaTrackPrevious: 'prev', MediaPlayPause: 'pause', MediaStop: 'end' };
export const VOLUME_KEYS = { AudioVolumeDown: 'next', AudioVolumeUp: 'prev', AudioVolumeMute: 'black' };

export const GESTURES = ['off', 'long', 'double'];
/** Actions whose button may carry the laser gesture (the others make no sense held down). */
export const GESTURE_ACTIONS = ['black', 'white', 'next', 'prev', 'start', 'end', 'pause'];

export const REMOTE_DEFAULTS = Object.freeze({
  enabled: true,
  repeatMs: 600,       // a held button (key auto-repeat) runs its action at most once per this window
  mediaKeys: true,
  volumeKeys: false,
  wheel: true,         // mouse wheel advances (air-mouse pointers); throttled by repeatMs
  gesture: 'off',      // 'long' | 'double': the gesture button toggles the laser pointer
  gestureAction: 'black',
  holdMs: 700,
  doubleMs: 350,
  keys: null,          // { action: [token…] }; null = defaults
});

export const defaultKeys = () => Object.fromEntries(REMOTE_ACTIONS.map((a) => [a.id, a.keys.slice()]));

const clampNum = (v, lo, hi, def) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : def; };

/** A complete, valid configuration from whatever was saved (missing, old or broken values → defaults). */
export function remoteConfig(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  const keys = defaultKeys();
  if (s.keys && typeof s.keys === 'object') {
    for (const id of ACTION_IDS) if (Array.isArray(s.keys[id])) keys[id] = [...new Set(s.keys[id].filter((k) => typeof k === 'string' && k).map(canonToken))];
  }
  return {
    enabled: s.enabled !== false,
    repeatMs: clampNum(s.repeatMs, 0, 5000, REMOTE_DEFAULTS.repeatMs),
    mediaKeys: s.mediaKeys !== false,
    volumeKeys: !!s.volumeKeys,
    wheel: s.wheel !== false,
    gesture: GESTURES.includes(s.gesture) ? s.gesture : 'off',
    gestureAction: GESTURE_ACTIONS.includes(s.gestureAction) ? s.gestureAction : REMOTE_DEFAULTS.gestureAction,
    holdMs: clampNum(s.holdMs, 200, 3000, REMOTE_DEFAULTS.holdMs),
    doubleMs: clampNum(s.doubleMs, 150, 1000, REMOTE_DEFAULTS.doubleMs),
    keys,
  };
}

const MOD_ONLY = /^(Shift|Control|Alt|AltGraph|Meta|OS|CapsLock|NumLock|ScrollLock|Fn|FnLock|Hyper|Super|Process|Unidentified|Dead)$/;
const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];
const CHAR_CODE = { ' ': 'Space', '.': 'Period', ',': 'Comma', '/': 'Slash', ';': 'Semicolon', "'": 'Quote', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', '-': 'Minus', '=': 'Equal', '`': 'Backquote' };
const CODE_CHAR = Object.fromEntries(Object.entries(CHAR_CODE).map(([k, v]) => [v, k]));

/** 'shift+ctrl+keyb' → 'Ctrl+Shift+KeyB' (modifier order and spelling fixed). */
export function canonToken(tok) {
  const parts = String(tok).split('+');
  let base = parts.pop();
  if (base === '' && parts.length) { parts.pop(); base = '+'; }   // 'Ctrl++'
  const mods = new Set(parts.map((m) => ({ control: 'Ctrl', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Meta', cmd: 'Meta' }[m.toLowerCase()] || m)));
  return [...MOD_ORDER.filter((m) => mods.has(m)), base].join('+');
}

const modsOf = (e) => MOD_ORDER.filter((m) => (m === 'Ctrl' ? e.ctrlKey : m === 'Alt' ? e.altKey : m === 'Shift' ? e.shiftKey : e.metaKey));
const join = (mods, base) => [...mods, base].join('+');

/** A key name from KeyboardEvent.key in code form ('b' → 'KeyB', '.' → 'Period', ' ' → 'Space'). */
function keyAsCode(k) {
  if (!k) return null;
  if (k.length === 1) {
    if (/[a-z]/i.test(k)) return `Key${k.toUpperCase()}`;
    if (/\d/.test(k)) return `Digit${k}`;
    return CHAR_CODE[k] || k;
  }
  return k === 'Spacebar' ? 'Space' : k === 'Esc' ? 'Escape' : k;
}

/**
 * The token to store for a pressed key (learning), or null for a lone modifier / unknown key.
 * The physical code wins (it survives keyboard layouts and the Korean IME); a numeric-pad key with
 * Num Lock off keeps its meaning (Numpad3 → PageDown), as many receivers report it that way.
 */
export function keyToken(e) {
  const k = e.key || '';
  if (MOD_ONLY.test(k) && !(k === 'Process' && e.code)) return null;
  let base = e.code && e.code !== 'Unidentified' ? e.code : keyAsCode(k);
  if (!base || MOD_ONLY.test(base) || /^(Shift|Control|Alt|Meta)(Left|Right)$/.test(base)) return null;
  if (/^Numpad(\d|Decimal)$/.test(base) && k.length > 1 && k !== 'Process') base = keyAsCode(k);
  return join(modsOf(e), base);
}

/** Every token the event may stand for: its code and its key (so 'KeyB' still matches 'b' typed on another layout). */
export function eventTokens(e) {
  const mods = modsOf(e);
  const out = new Set();
  const t = keyToken(e);
  if (t) out.add(t);
  const k = keyAsCode(e.key || '');
  if (k && !MOD_ONLY.test(k)) {
    out.add(join(mods, k));
    if ((e.key || '').length === 1 && mods.includes('Shift')) out.add(join(mods.filter((m) => m !== 'Shift'), k));   // '?' / ':' carry their Shift
  }
  return out;
}

/** The action an event runs, or null. */
export function matchAction(cfg, e) {
  if (!cfg?.enabled) return null;
  const toks = eventTokens(e);
  for (const a of ACTION_IDS) for (const tk of cfg.keys[a] || []) if (toks.has(tk)) return a;
  const k = e.key || e.code;
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
  if (cfg.mediaKeys && plain && (MEDIA_KEYS[k] || MEDIA_KEYS[e.code])) return MEDIA_KEYS[k] || MEDIA_KEYS[e.code];
  if (cfg.volumeKeys && plain && (VOLUME_KEYS[k] || VOLUME_KEYS[e.code])) return VOLUME_KEYS[k] || VOLUME_KEYS[e.code];
  return null;
}

/** How a token reads on screen: 'KeyB' → 'B', 'Period' → '.', 'Shift+F5' → 'Shift+F5'. */
export function tokenLabel(tok) {
  const parts = String(tok).split('+');
  const base = parts.pop();
  const NAMES = { Space: 'Space', ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', PageDown: 'Page Down', PageUp: 'Page Up', NumpadEnter: 'Enter (Num)', Backspace: 'Backspace',
    MediaTrackNext: '⏭', MediaTrackPrevious: '⏮', MediaPlayPause: '⏯', MediaStop: '⏹', AudioVolumeUp: 'Vol +', AudioVolumeDown: 'Vol −', AudioVolumeMute: 'Mute' };
  let b = NAMES[base] || CODE_CHAR[base] || base;
  if (/^Key[A-Z]$/.test(base)) b = base.slice(3);
  else if (/^Digit\d$/.test(base)) b = base.slice(5);
  else if (/^Numpad\d$/.test(base)) b = `Num ${base.slice(6)}`;
  return [...parts, b].join('+');
}

/** Bind token to action: it leaves every other action (one button, one meaning). Returns the new keys map. */
export function assignKey(keys, action, token) {
  const tok = canonToken(token);
  const out = {};
  for (const id of ACTION_IDS) out[id] = (keys[id] || []).filter((k) => k !== tok);
  if (!out[action].includes(tok)) out[action].push(tok);
  return out;
}
export function removeKey(keys, action, token) { return { ...keys, [action]: (keys[action] || []).filter((k) => k !== token) }; }

/**
 * Remote input filter. keydown(e) → { action, handled } or null (not a remote key: let it through).
 * handled = the caller swallows the event (preventDefault + stopImmediatePropagation); the action
 * runs through run(action) — at once, or later for a gesture button.
 *  - held button: the key repeats; repeats run the action at most once per cfg.repeatMs
 *  - gesture 'long': the gesture button runs on release; held ≥ holdMs it toggles the laser instead
 *  - gesture 'double': two presses within doubleMs toggle the laser; one press runs after doubleMs
 * accept(action, e) may refuse an action in some state (kiosk: only End) → null.
 */
export class RemoteInput {
  constructor(cfg, { run, accept = () => true, now = () => Date.now(), setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (h) => clearTimeout(h) } = {}) {
    this.cfg = cfg;
    this.run = run;
    this.accept = accept;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.last = new Map();
    this.held = null;
    this.pending = null;
    this.wheelAt = -Infinity;
  }
  gesture(action) { return this.cfg.gesture !== 'off' && action === this.cfg.gestureAction ? this.cfg.gesture : null; }
  keydown(e) {
    const action = matchAction(this.cfg, e);
    if (!action || !this.accept(action, e)) return null;
    const g = this.gesture(action);
    if (g === 'long') {
      if (e.repeat || this.held) return { action, handled: true };
      const held = { action, code: e.code || e.key, fired: false };
      held.timer = this.setTimer(() => { if (this.held === held) { held.fired = true; this.run('laser'); } }, this.cfg.holdMs);
      this.held = held;
      return { action, handled: true };
    }
    if (g === 'double') {
      if (e.repeat) return { action, handled: true };
      if (this.pending?.action === action) {
        this.clearTimer(this.pending.timer);
        this.pending = null;
        this.run('laser');
        return { action: 'laser', handled: true };
      }
      const p = { action };
      p.timer = this.setTimer(() => { if (this.pending === p) { this.pending = null; this.run(action); } }, this.cfg.doubleMs);
      this.pending = p;
      return { action, handled: true };
    }
    const t = this.now();
    if (e.repeat && t - (this.last.get(action) ?? -Infinity) < this.cfg.repeatMs) return { action, handled: true, skipped: true };
    this.last.set(action, t);
    this.run(action);
    return { action, handled: true };
  }
  keyup(e) {
    const h = this.held;
    if (!h) return false;
    if ((e.code || e.key) !== h.code && matchAction(this.cfg, e) !== h.action) return false;
    this.clearTimer(h.timer);
    this.held = null;
    if (!h.fired) this.run(h.action);
    return true;
  }
  /** A wheel turn: true = let it advance, false = swallow (throttled, or wheel advance off). */
  wheel() {
    if (!this.cfg.enabled) return true;
    if (!this.cfg.wheel) return false;
    const t = this.now();
    if (t - this.wheelAt < Math.max(this.cfg.repeatMs, 150)) return false;
    this.wheelAt = t;
    return true;
  }
  reset() {
    if (this.held) this.clearTimer(this.held.timer);
    if (this.pending) this.clearTimer(this.pending.timer);
    this.held = null; this.pending = null; this.last.clear();
  }
}
