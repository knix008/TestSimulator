// Keyboard shortcuts as text ("Ctrl+Shift+K"): made from a key event, compared, and shown.
// Cmd on macOS counts as Ctrl, so one set of shortcuts works on every system.

const NAMED = {
  ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Escape: 'Esc',
  ',': ',', '.': '.', '/': '/', '\\': '\\', ';': ';', "'": "'", '[': '[', ']': ']', '-': '-', '=': '=', '`': '`',
};
const MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'OS']);

/** The key of an event without modifiers, as written in shortcuts; '' for a modifier alone. */
export function keyName(event) {
  const key = event.key;
  if (!key || MODIFIERS.has(key)) return '';
  // Letters and digits by their physical key: Shift+1 is "Shift+1", not "!", and other layouts still match.
  const code = event.code ?? '';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return key;
  if (NAMED[key]) return NAMED[key];
  if (key.length === 1) return key.toUpperCase();
  return key;
}

/** "Ctrl+Shift+K" for a key event, '' when only modifiers are down. */
export function keyFromEvent(event) {
  const name = keyName(event);
  if (!name) return '';
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  parts.push(name);
  return parts.join('+');
}

/** The same shortcut written in the canonical order ("shift+ctrl+k" → "Ctrl+Shift+K"). */
export function normalizeKey(text) {
  const parts = String(text ?? '').split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return '';
  const name = parts.pop();
  const has = (m) => parts.some((p) => p.toLowerCase() === m || (m === 'ctrl' && ['cmd', 'meta', 'control'].includes(p.toLowerCase())));
  return [has('ctrl') && 'Ctrl', has('alt') && 'Alt', has('shift') && 'Shift', name.length === 1 ? name.toUpperCase() : name].filter(Boolean).join('+');
}

const isMac = () => /Mac/i.test(globalThis.navigator?.platform ?? '');

/** As shown to the user: "Ctrl+Shift+K", on macOS "⌘⇧K". */
export function displayKey(text) {
  const key = normalizeKey(text);
  if (!key || !isMac()) return key;
  return key.replace('Ctrl+', '⌘').replace('Alt+', '⌥').replace('Shift+', '⇧');
}

/** The shortcut of each command: the user's own (hotkeys[id], '' = none) or the default. */
export function effectiveKeys(catalog, hotkeys = {}) {
  const keys = {};
  for (const item of catalog) keys[item.id] = normalizeKey(Object.hasOwn(hotkeys, item.id) ? hotkeys[item.id] : item.defaultKey ?? item.key ?? '');
  return keys;
}

/** Commands sharing one shortcut: key → [ids] (only keys used more than once). */
export function conflicts(keys) {
  const by = new Map();
  for (const [id, key] of Object.entries(keys)) if (key) by.set(key, [...(by.get(key) ?? []), id]);
  return new Map([...by].filter(([, ids]) => ids.length > 1));
}
