// Browser keyboard events → what RFB sends: the X11 keysym (KeyEvent) and, for servers that take
// key positions too (QEMU extended key events), the PC/XT scancode of the key, extended keys with
// their high bit set (E0 48 → 0xC8).
const NAMED = {
  Backspace: 0xff08, Tab: 0xff09, Enter: 0xff0d, Escape: 0xff1b, Delete: 0xffff, Home: 0xff50, End: 0xff57,
  PageUp: 0xff55, PageDown: 0xff56, ArrowLeft: 0xff51, ArrowUp: 0xff52, ArrowRight: 0xff53, ArrowDown: 0xff54,
  Insert: 0xff63, Pause: 0xff13, ScrollLock: 0xff14, PrintScreen: 0xff61, CapsLock: 0xffe5, NumLock: 0xff7f,
  ContextMenu: 0xff67, Help: 0xff6a, HangulMode: 0xff31, HanjaMode: 0xff34, KanaMode: 0xff2d, Convert: 0xff23, NonConvert: 0xff22,
  F1: 0xffbe, F2: 0xffbf, F3: 0xffc0, F4: 0xffc1, F5: 0xffc2, F6: 0xffc3, F7: 0xffc4, F8: 0xffc5, F9: 0xffc6, F10: 0xffc7, F11: 0xffc8, F12: 0xffc9,
  F13: 0xffca, F14: 0xffcb, F15: 0xffcc, F16: 0xffcd, F17: 0xffce, F18: 0xffcf, F19: 0xffd0, F20: 0xffd1,
  Dead: 0, Unidentified: 0, Process: 0,
};
const BY_CODE = {
  ShiftLeft: 0xffe1, ShiftRight: 0xffe2, ControlLeft: 0xffe3, ControlRight: 0xffe4, AltLeft: 0xffe9, AltRight: 0xffea,
  MetaLeft: 0xffeb, MetaRight: 0xffec, OSLeft: 0xffeb, OSRight: 0xffec,
  NumpadEnter: 0xff8d, NumpadMultiply: 0xffaa, NumpadAdd: 0xffab, NumpadSubtract: 0xffad, NumpadDecimal: 0xffae, NumpadDivide: 0xffaf,
  Numpad0: 0xffb0, Numpad1: 0xffb1, Numpad2: 0xffb2, Numpad3: 0xffb3, Numpad4: 0xffb4, Numpad5: 0xffb5, Numpad6: 0xffb6, Numpad7: 0xffb7, Numpad8: 0xffb8, Numpad9: 0xffb9,
  Lang1: 0xff31, Lang2: 0xff34,
};
/** Numpad keys without NumLock: the moving keys. */
const NUMPAD_NAV = { Numpad0: 0xff9e, Numpad1: 0xff9c, Numpad2: 0xff99, Numpad3: 0xff9b, Numpad4: 0xff96, Numpad5: 0xff9d, Numpad6: 0xff98, Numpad7: 0xff95, Numpad8: 0xff97, Numpad9: 0xff9a, NumpadDecimal: 0xff9f };

/** The X11 keysym of a keydown/keyup, or 0 when the key has none. */
export function keysymOf(event) {
  const code = event.code ?? '';
  if (code.startsWith('Numpad') && /^Numpad[0-9]$|^NumpadDecimal$/.test(code)) {
    if (/^[0-9.,]$/.test(event.key)) return event.key === ',' ? 0xffae : event.key === '.' ? 0xffae : 0xffb0 + Number(event.key);
    return NUMPAD_NAV[code] ?? 0;
  }
  if (BY_CODE[code]) return BY_CODE[code];
  if (event.key in NAMED) return NAMED[event.key];
  const key = event.key ?? '';
  if ([...key].length === 1) {
    const cp = key.codePointAt(0);
    if (cp >= 0x20 && cp < 0x7f) return cp;
    if (cp >= 0xa0 && cp < 0x100) return cp;
    return 0x01000000 | cp;
  }
  return 0;
}

// PC/XT scancodes (set 1) by DOM key position.
const SCAN = {
  Escape: 0x01, Digit1: 0x02, Digit2: 0x03, Digit3: 0x04, Digit4: 0x05, Digit5: 0x06, Digit6: 0x07, Digit7: 0x08, Digit8: 0x09, Digit9: 0x0a, Digit0: 0x0b,
  Minus: 0x0c, Equal: 0x0d, Backspace: 0x0e, Tab: 0x0f, KeyQ: 0x10, KeyW: 0x11, KeyE: 0x12, KeyR: 0x13, KeyT: 0x14, KeyY: 0x15, KeyU: 0x16, KeyI: 0x17,
  KeyO: 0x18, KeyP: 0x19, BracketLeft: 0x1a, BracketRight: 0x1b, Enter: 0x1c, ControlLeft: 0x1d, KeyA: 0x1e, KeyS: 0x1f, KeyD: 0x20, KeyF: 0x21,
  KeyG: 0x22, KeyH: 0x23, KeyJ: 0x24, KeyK: 0x25, KeyL: 0x26, Semicolon: 0x27, Quote: 0x28, Backquote: 0x29, ShiftLeft: 0x2a, Backslash: 0x2b,
  KeyZ: 0x2c, KeyX: 0x2d, KeyC: 0x2e, KeyV: 0x2f, KeyB: 0x30, KeyN: 0x31, KeyM: 0x32, Comma: 0x33, Period: 0x34, Slash: 0x35, ShiftRight: 0x36,
  NumpadMultiply: 0x37, AltLeft: 0x38, Space: 0x39, CapsLock: 0x3a, F1: 0x3b, F2: 0x3c, F3: 0x3d, F4: 0x3e, F5: 0x3f, F6: 0x40, F7: 0x41, F8: 0x42,
  F9: 0x43, F10: 0x44, NumLock: 0x45, ScrollLock: 0x46, Numpad7: 0x47, Numpad8: 0x48, Numpad9: 0x49, NumpadSubtract: 0x4a, Numpad4: 0x4b,
  Numpad5: 0x4c, Numpad6: 0x4d, NumpadAdd: 0x4e, Numpad1: 0x4f, Numpad2: 0x50, Numpad3: 0x51, Numpad0: 0x52, NumpadDecimal: 0x53,
  IntlBackslash: 0x56, F11: 0x57, F12: 0x58, IntlRo: 0x73, Convert: 0x79, NonConvert: 0x7b, IntlYen: 0x7d, Lang1: 0x72, Lang2: 0x71,
  // Extended (E0 xx) keys.
  NumpadEnter: 0x9c, ControlRight: 0x9d, NumpadDivide: 0xb5, PrintScreen: 0xb7, AltRight: 0xb8, Home: 0xc7, ArrowUp: 0xc8, PageUp: 0xc9,
  ArrowLeft: 0xcb, ArrowRight: 0xcd, End: 0xcf, ArrowDown: 0xd0, PageDown: 0xd1, Insert: 0xd2, Delete: 0xd3, MetaLeft: 0xdb, MetaRight: 0xdc,
  OSLeft: 0xdb, OSRight: 0xdc, ContextMenu: 0xdd, Pause: 0xc6,
};

/** The key's scancode, or 0 when unknown. */
export const scancodeOf = (event) => SCAN[event.code] ?? 0;

export const KEYSYM = {
  ControlLeft: 0xffe3, ControlRight: 0xffe4, ShiftLeft: 0xffe1, AltLeft: 0xffe9, AltRight: 0xffea, MetaLeft: 0xffeb, Delete: 0xffff, Escape: 0xff1b, Tab: 0xff09,
  Enter: 0xff0d, Backspace: 0xff08, PrintScreen: 0xff61, Pause: 0xff13, Home: 0xff50, End: 0xff57, Insert: 0xff63, ContextMenu: 0xff67,
  F1: 0xffbe, F2: 0xffbf, F3: 0xffc0, F4: 0xffc1, F5: 0xffc2, F6: 0xffc3, F7: 0xffc4, F8: 0xffc5, F9: 0xffc6, F10: 0xffc7, F11: 0xffc8, F12: 0xffc9,
};

/**
 * The special keys a person can send from the menu: each a list of keysyms pressed in order and
 * released in reverse (the engine's send_keys does the same).
 */
export const SPECIAL_KEYS = [
  { id: 'ctrlAltDel', glyph: 'ctrlAltDel', keys: [KEYSYM.ControlLeft, KEYSYM.AltLeft, KEYSYM.Delete] },
  { id: 'ctrlShiftEsc', glyph: 'stats', keys: [KEYSYM.ControlLeft, KEYSYM.ShiftLeft, KEYSYM.Escape] },
  { id: 'altTab', glyph: 'viewSwitch', keys: [KEYSYM.AltLeft, KEYSYM.Tab] },
  { id: 'altF4', glyph: 'winClose', keys: [KEYSYM.AltLeft, KEYSYM.F4] },
  { id: 'win', glyph: 'launcher', keys: [KEYSYM.MetaLeft] },
  { id: 'winL', glyph: 'lockScreen', keys: [KEYSYM.MetaLeft, 0x6c] },
  { id: 'winD', glyph: 'monitor', keys: [KEYSYM.MetaLeft, 0x64] },
  { id: 'winR', glyph: 'play', keys: [KEYSYM.MetaLeft, 0x72] },
  { id: 'escape', glyph: 'close', keys: [KEYSYM.Escape] },
  { id: 'printScreen', glyph: 'exportImage', keys: [KEYSYM.PrintScreen] },
  { id: 'ctrlEsc', glyph: 'menu', keys: [KEYSYM.ControlLeft, KEYSYM.Escape] },
  { id: 'menuKey', glyph: 'list', keys: [KEYSYM.ContextMenu] },
];

/** Function keys F1–F12, for the key picker. */
export const FUNCTION_KEYS = Array.from({ length: 12 }, (_, i) => ({ id: `F${i + 1}`, keys: [0xffbe + i] }));

/** Modifier keysyms that can be held down from the toolbar (sticky). */
export const MODIFIERS = [
  { id: 'ctrl', keysym: KEYSYM.ControlLeft },
  { id: 'alt', keysym: KEYSYM.AltLeft },
  { id: 'shift', keysym: KEYSYM.ShiftLeft },
  { id: 'win', keysym: KEYSYM.MetaLeft },
];

/** "Ctrl+Alt+Delete" style names → keysyms, for typed key combinations in the send-keys popup. */
export function parseCombo(text) {
  const parts = String(text ?? '').split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const NAMES = {
    ctrl: KEYSYM.ControlLeft, control: KEYSYM.ControlLeft, alt: KEYSYM.AltLeft, shift: KEYSYM.ShiftLeft, win: KEYSYM.MetaLeft, meta: KEYSYM.MetaLeft, super: KEYSYM.MetaLeft, cmd: KEYSYM.MetaLeft,
    del: KEYSYM.Delete, delete: KEYSYM.Delete, esc: KEYSYM.Escape, escape: KEYSYM.Escape, tab: KEYSYM.Tab, enter: KEYSYM.Enter, return: KEYSYM.Enter,
    backspace: KEYSYM.Backspace, space: 0x20, home: KEYSYM.Home, end: KEYSYM.End, insert: KEYSYM.Insert, ins: KEYSYM.Insert, prtsc: KEYSYM.PrintScreen, printscreen: KEYSYM.PrintScreen,
    pause: KEYSYM.Pause, menu: KEYSYM.ContextMenu, up: 0xff52, down: 0xff54, left: 0xff51, right: 0xff53, pgup: 0xff55, pageup: 0xff55, pgdn: 0xff56, pagedown: 0xff56,
  };
  const out = [];
  for (const p of parts) {
    const l = p.toLowerCase();
    if (NAMES[l]) out.push(NAMES[l]);
    else if (/^f([1-9]|1[0-9]|2[0-4])$/.test(l)) out.push(0xffbe + Number(l.slice(1)) - 1);
    else if ([...p].length === 1) out.push(l.codePointAt(0) < 0x100 ? l.codePointAt(0) : 0x01000000 | l.codePointAt(0));
    else return null;
  }
  return out;
}
