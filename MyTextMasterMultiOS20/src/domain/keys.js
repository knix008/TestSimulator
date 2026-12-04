// Key names of the shortcuts ("Ctrl+Shift+K", "Alt+3", "F8"): how a key press is named, and whether
// two names are the same key. The app's shortcut handling and Settings › Shortcuts both use these.

/** The name of a key press, modifiers first (Ctrl, Shift, Alt). */
export function keyOf(event) {
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.shiftKey) parts.push('Shift');
  if (event.altKey) parts.push('Alt');
  let key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (event.code?.startsWith('Digit')) key = event.code.slice(5);
  if (key === '+') key = '=';
  if (key === '_') key = '-';
  if (key === '|') key = '\\';
  if (key === '~') key = '`';
  if (key === ')') key = '0';
  parts.push(key);
  return parts.join('+');
}

/** Whether a command's key and a pressed key are the same (modifier order does not matter). */
export function sameKey(commandKey, key) {
  if (commandKey === key) return true;
  const norm = (k) => k.split('+').sort().join('+');
  return norm(commandKey) === norm(key) || (commandKey === 'Ctrl+=' && key === 'Ctrl+Shift+=');
}

/** Keys that are only modifiers: a shortcut needs one more key. */
export const isModifierKey = (key) => ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Process', 'Dead', 'Unidentified'].includes(key);

const OVERRIDES = 'mytextmaster.shortcuts';

/** The user's changed keys: { commandId: 'Ctrl+K' | '' (no key) }. */
export function loadShortcutOverrides(storage) {
  try {
    const value = JSON.parse(storage?.getItem(OVERRIDES) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, k]) => typeof k === 'string' && k.length <= 40)) : {};
  } catch {
    return {};
  }
}

export function storeShortcutOverrides(storage, overrides) {
  try { storage?.setItem(OVERRIDES, JSON.stringify(overrides)); } catch { /* private mode */ }
}

/** Only the keys that differ from the defaults (what is stored). */
export function overridesOf(keys, defaults) {
  const out = {};
  for (const [id, key] of Object.entries(keys)) if ((key || '') !== (defaults[id] || '')) out[id] = key || '';
  return out;
}

/** The commands that share a key with another command: [[key, [ids…]], …]. */
export function keyConflicts(keys) {
  const byKey = new Map();
  for (const [id, key] of Object.entries(keys)) {
    if (!key) continue;
    const norm = key.split('+').sort().join('+');
    if (!byKey.has(norm)) byKey.set(norm, { key, ids: [] });
    byKey.get(norm).ids.push(id);
  }
  return [...byKey.values()].filter((e) => e.ids.length > 1).map((e) => [e.key, e.ids]);
}
