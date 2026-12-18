// The symbols and emoji the user inserted, newest first: shared by the Symbol window, the Insert
// tab of the left panel and every window of the app (localStorage, so a dialog window sees it too).
const KEY = 'myomnidocs.symbolHistory';
export const HISTORY_SIZE = 40;

export function loadHistory(store = globalThis.localStorage) {
  try {
    const list = JSON.parse(store?.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((s) => typeof s === 'string' && s && s.length <= 16).slice(0, HISTORY_SIZE) : [];
  } catch {
    return [];
  }
}

/** Puts `chars` (each a symbol) at the front of the history; returns the new history. */
export function pushHistory(chars, store = globalThis.localStorage) {
  const add = (Array.isArray(chars) ? chars : [chars]).filter(Boolean);
  const list = [...add.reverse(), ...loadHistory(store)].filter((s, i, all) => all.indexOf(s) === i).slice(0, HISTORY_SIZE);
  try { store?.setItem(KEY, JSON.stringify(list)); } catch { /* private mode */ }
  return list;
}

export function clearHistory(store = globalThis.localStorage) {
  try { store?.removeItem(KEY); } catch { /* private mode */ }
}
