// Browser keyboard events → X11 keysyms (what RFB KeyEvent carries).
const NAMED = {
  Backspace: 0xff08, Tab: 0xff09, Enter: 0xff0d, Escape: 0xff1b, Delete: 0xffff, Home: 0xff50, End: 0xff57,
  PageUp: 0xff55, PageDown: 0xff56, ArrowLeft: 0xff51, ArrowUp: 0xff52, ArrowRight: 0xff53, ArrowDown: 0xff54,
  Insert: 0xff63, Pause: 0xff13, ScrollLock: 0xff14, PrintScreen: 0xff61, CapsLock: 0xffe5, NumLock: 0xff7f,
  ContextMenu: 0xff67, Help: 0xff6a, HangulMode: 0xff31, HanjaMode: 0xff34, KanaMode: 0xff2d, Convert: 0xff23, NonConvert: 0xff22,
  F1: 0xffbe, F2: 0xffbf, F3: 0xffc0, F4: 0xffc1, F5: 0xffc2, F6: 0xffc3, F7: 0xffc4, F8: 0xffc5, F9: 0xffc6, F10: 0xffc7, F11: 0xffc8, F12: 0xffc9,
};
const BY_CODE = {
  ShiftLeft: 0xffe1, ShiftRight: 0xffe2, ControlLeft: 0xffe3, ControlRight: 0xffe4, AltLeft: 0xffe9, AltRight: 0xffea,
  MetaLeft: 0xffeb, MetaRight: 0xffec, OSLeft: 0xffeb, OSRight: 0xffec,
  NumpadEnter: 0xff8d, NumpadMultiply: 0xffaa, NumpadAdd: 0xffab, NumpadSubtract: 0xffad, NumpadDecimal: 0xffae, NumpadDivide: 0xffaf,
  Numpad0: 0xffb0, Numpad1: 0xffb1, Numpad2: 0xffb2, Numpad3: 0xffb3, Numpad4: 0xffb4, Numpad5: 0xffb5, Numpad6: 0xffb6, Numpad7: 0xffb7, Numpad8: 0xffb8, Numpad9: 0xffb9,
  Lang1: 0xff31, Lang2: 0xff34,
};

/** The keysym of a keydown/keyup, or 0 when the key has none. */
export function keysymOf(event) {
  if (BY_CODE[event.code] && !(event.code.startsWith('Numpad') && event.code !== 'NumpadEnter' && event.getModifierState?.('NumLock') && /^[0-9.]$/.test(event.key))) {
    if (event.code.startsWith('Numpad') && /^[0-9.]$/.test(event.key)) return event.key.codePointAt(0);
    return BY_CODE[event.code];
  }
  if (NAMED[event.key]) return NAMED[event.key];
  if (event.key.length === 1 || [...event.key].length === 1) {
    const cp = event.key.codePointAt(0);
    if (cp < 0x100) return cp;
    return 0x01000000 | cp;
  }
  return 0;
}

export const KEYSYM = { ControlLeft: 0xffe3, AltLeft: 0xffe9, Delete: 0xffff, MetaLeft: 0xffeb, Escape: 0xff1b, Tab: 0xff09 };
