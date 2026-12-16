// Keys of the page as X key codes: the numbers of Linux plus 8, as X programs expect them. The server
// without a keyboard of its own has the US layout; what another layout writes is sent as text.

const ROWS = {
  Escape: 9, Digit1: 10, Digit2: 11, Digit3: 12, Digit4: 13, Digit5: 14, Digit6: 15, Digit7: 16, Digit8: 17, Digit9: 18, Digit0: 19, Minus: 20, Equal: 21, Backspace: 22,
  Tab: 23, KeyQ: 24, KeyW: 25, KeyE: 26, KeyR: 27, KeyT: 28, KeyY: 29, KeyU: 30, KeyI: 31, KeyO: 32, KeyP: 33, BracketLeft: 34, BracketRight: 35, Enter: 36, ControlLeft: 37,
  KeyA: 38, KeyS: 39, KeyD: 40, KeyF: 41, KeyG: 42, KeyH: 43, KeyJ: 44, KeyK: 45, KeyL: 46, Semicolon: 47, Quote: 48, Backquote: 49, ShiftLeft: 50, Backslash: 51,
  KeyZ: 52, KeyX: 53, KeyC: 54, KeyV: 55, KeyB: 56, KeyN: 57, KeyM: 58, Comma: 59, Period: 60, Slash: 61, ShiftRight: 62, NumpadMultiply: 63, AltLeft: 64, Space: 65, CapsLock: 66,
  F1: 67, F2: 68, F3: 69, F4: 70, F5: 71, F6: 72, F7: 73, F8: 74, F9: 75, F10: 76, NumLock: 77, ScrollLock: 78,
  Numpad7: 79, Numpad8: 80, Numpad9: 81, NumpadSubtract: 82, Numpad4: 83, Numpad5: 84, Numpad6: 85, NumpadAdd: 86, Numpad1: 87, Numpad2: 88, Numpad3: 89, Numpad0: 90, NumpadDecimal: 91,
  IntlBackslash: 94, F11: 95, F12: 96, NumpadEnter: 104, ControlRight: 105, NumpadDivide: 106, PrintScreen: 107, AltRight: 108, Home: 110, ArrowUp: 111, PageUp: 112,
  ArrowLeft: 113, ArrowRight: 114, End: 115, ArrowDown: 116, PageDown: 117, Insert: 118, Delete: 119, Pause: 127, MetaLeft: 133, MetaRight: 134, ContextMenu: 135,
};

const PLAIN = { Minus: '-_', Equal: '=+', BracketLeft: '[{', BracketRight: ']}', Semicolon: ';:', Quote: '\'"', Backquote: '`~', Backslash: '\\|', Comma: ',<', Period: '.>', Slash: '/?', Space: '  ' };
const DIGITS = ')!@#$%^&*(';

export const keyCode = (code) => ROWS[code] ?? 0;

/** What this key writes in the US layout; '' for a key that writes nothing. */
export function usual(code, shift) {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return shift ? letter[1] : letter[1].toLowerCase();
  const digit = /^Digit(\d)$/.exec(code);
  if (digit) return shift ? DIGITS[digit[1]] : digit[1];
  return PLAIN[code]?.[shift ? 1 : 0] ?? '';
}

/** Text to send instead of the key (another layout), or '' when the key says it. */
export function otherText(event) {
  if (event.key.length !== 1 || /^Numpad/.test(event.code)) return '';
  const graph = event.getModifierState?.('AltGraph');
  if ((event.ctrlKey || event.altKey || event.metaKey) && !graph) return '';
  const want = usual(event.code, event.shiftKey);
  return want.toLowerCase() === event.key.toLowerCase() && !graph ? '' : event.key;
}
