// Shortcuts that work while another program is in front (the recorder): the desktop app registers them
// with the system (lib.rs shortcuts_hold), a web page cannot.
import * as native from './native.js';

export const SHORTCUT_KEYS = ['F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12', 'Ctrl+Alt+F9', 'Ctrl+Alt+F10', 'Ctrl+Alt+R', 'Ctrl+Alt+P', 'Ctrl+Alt+S', 'Ctrl+Shift+F9', 'Ctrl+Shift+F10'];

/** `wanted`: { name: key }. Answers { failed: [names], release() }; `act(name)` is called when one is pressed. */
export async function holdShortcuts(wanted, act) {
  if (!native.isDesktop()) return { failed: [], release: async () => {} };
  const unlisten = await native.listen('shortcut', ({ name }) => act(name));
  const failed = await native.invoke('shortcuts_hold', { wanted: Object.entries(wanted) }).catch(() => Object.keys(wanted));
  return { failed, release: async () => { unlisten?.(); await native.invoke('shortcuts_release').catch(() => {}); } };
}
