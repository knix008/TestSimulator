// The name of a pressed key as the commands write it: "Ctrl+Shift+A", "Alt+=", "F6".
export function keyOf(event) {
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.shiftKey) parts.push('Shift');
  if (event.altKey) parts.push('Alt');
  let key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (event.code?.startsWith('Digit') && (event.ctrlKey || event.altKey)) key = event.code.slice(5);
  if (event.code === 'Equal') key = '=';
  if (event.code === 'Minus') key = '-';
  if (event.code === 'BracketLeft') key = '[';
  if (event.code === 'BracketRight') key = ']';
  if (event.code === 'Comma') key = ',';
  if (event.code === 'Slash' && event.ctrlKey) key = '/';
  if (event.code === 'Space') key = 'Space';
  if (key === '+' || key === 'Add') key = '=';
  if (key === 'Subtract') key = '-';
  parts.push(key);
  return parts.join('+');
}

const MODIFIERS = ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Process', 'Unidentified', 'Dead', 'HangulMode'];
/** Keys a command may have: with Ctrl or Alt, or a function key; never the keys the window itself lives by. */
export function usableKey(event) {
  if (MODIFIERS.includes(event.key)) return '';
  const key = keyOf(event);
  const last = key.split('+').pop();
  if (/^F([1-9]|1[0-2])$/.test(last)) return ['Alt+F4', 'F10'].includes(key) ? '' : key;
  if (!/(^|\+)(Ctrl|Alt)\+/.test(key)) return '';
  if (['Ctrl+Tab', 'Ctrl+Shift+Tab', 'Alt+Tab', 'Ctrl+Escape', 'Ctrl+Alt+Delete'].includes(key) || ['Tab', 'Escape', 'Enter', 'Backspace'].includes(last)) return '';
  return key;
}
