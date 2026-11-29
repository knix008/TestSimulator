// The workspace store: JSON documents by key. Desktop: one file per key under <appData>/store (src-tauri store.rs);
// web: IndexedDB ("mypm" database). Writes are debounced per key (`saveSoon`) and flushed before the window closes.
// Keys: dev/DATA-MODEL.md "Store keys".
import { idbDelete, idbGet, idbSet } from '../platform/idb.js';

const tauri = () => Boolean(globalThis.window?.__TAURI_INTERNALS__) && !new URLSearchParams(globalThis.location?.search ?? '').has('popup');
let invokeFn = null;
async function invoke(cmd, args) {
  if (!invokeFn) invokeFn = (await import('@tauri-apps/api/core')).invoke;
  return invokeFn(cmd, args);
}

/** A store in memory (tests, the tutorial). */
export function memoryStore(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    kind: 'memory',
    async read(key) { return map.has(key) ? JSON.parse(map.get(key)) : null; },
    async write(key, value) { map.set(key, JSON.stringify(value)); },
    async remove(key) { map.delete(key); },
    async list(prefix = '') { return [...map.keys()].filter((k) => k.startsWith(prefix)).sort(); },
    dump() { return Object.fromEntries([...map].map(([k, v]) => [k, JSON.parse(v)])); },
  };
}

const INDEX_KEY = 'store:index';

function webStore() {
  const keys = async () => (await idbGet(INDEX_KEY).catch(() => null)) ?? [];
  // the key index is read, changed and written back: one change at a time, or parallel writes lose keys
  let indexQueue = Promise.resolve();
  const changeIndex = (fn) => (indexQueue = indexQueue.catch(() => {}).then(async () => { const list = await keys(); const next = fn(list); if (next !== list) await idbSet(INDEX_KEY, next); }));
  return {
    kind: 'web',
    async read(key) { const v = await idbGet(`store:${key}`); return v == null ? null : JSON.parse(v); },
    async write(key, value) {
      await idbSet(`store:${key}`, JSON.stringify(value));
      await changeIndex((list) => (list.includes(key) ? list : [...list, key]));
    },
    async remove(key) { await idbDelete(`store:${key}`); await changeIndex((list) => list.filter((k) => k !== key)); },
    async list(prefix = '') { return (await keys()).filter((k) => k.startsWith(prefix)).sort(); },
  };
}

function desktopStore() {
  return {
    kind: 'desktop',
    async read(key) { const text = await invoke('store_read', { key }); return text == null ? null : JSON.parse(text); },
    async write(key, value) { await invoke('store_write', { key, text: JSON.stringify(value) }); },
    async remove(key) { await invoke('store_delete', { key }); },
    async list(prefix = '') { return invoke('store_list', { prefix }); },
    folder: () => invoke('store_folder'),
  };
}

/** Wraps a backend with debounced writes. */
export function createStore(backend = tauri() ? desktopStore() : webStore()) {
  const timers = new Map();
  const pending = new Map();
  const listeners = new Set();
  let errors = 0;
  const flushKey = async (key) => {
    clearTimeout(timers.get(key));
    timers.delete(key);
    if (!pending.has(key)) return;
    const value = pending.get(key);
    pending.delete(key);
    try { await backend.write(key, value); } catch (error) { errors += 1; for (const fn of listeners) fn({ type: 'error', key, error }); }
  };
  return {
    backend,
    kind: backend.kind,
    read: async (key) => (pending.has(key) ? structuredClone(pending.get(key)) : backend.read(key)),
    write: async (key, value) => { pending.set(key, value); await flushKey(key); },
    saveSoon(key, value, delay = 400) {
      pending.set(key, value);
      clearTimeout(timers.get(key));
      timers.set(key, setTimeout(() => flushKey(key), delay));
    },
    remove: async (key) => { pending.delete(key); clearTimeout(timers.get(key)); timers.delete(key); await backend.remove(key); },
    list: (prefix) => backend.list(prefix),
    async flush() { await Promise.all([...pending.keys()].map(flushKey)); },
    onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    get errors() { return errors; },
    get dirty() { return pending.size > 0; },
  };
}
