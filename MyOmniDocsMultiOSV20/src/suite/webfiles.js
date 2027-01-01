// The web app and the files of this computer: where the browser allows it, a file is opened with a
// handle, so that Save writes it back and it can be opened again from the recent list.
import { H, desktop } from '../extras/host.js';
import { kv } from './store.js';
import { t } from '../i18n.js';

const store = kv('web-files');
export const isWebPath = (path) => String(path).startsWith('web:');
export const usable = () => !desktop && typeof globalThis.showOpenFilePicker === 'function' && globalThis.isSecureContext;

/** Files chosen with the browser's own window: [{ file, handle, path, web }]; null when the browser has none. */
export async function choose(filters, multiple) {
  if (!usable()) return null;
  const extensions = [...new Set(filters.flatMap((f) => f.extensions).filter((e) => e !== '*'))];
  try {
    const handles = await showOpenFilePicker({ multiple, types: extensions.length ? [{ description: filters[0].name, accept: { 'application/octet-stream': extensions.map((e) => `.${e}`) } }] : undefined });
    return Promise.all(handles.map(async (handle) => { const file = await handle.getFile(); return { file, handle, path: file.name, web: true }; }));
  } catch (error) {
    if (error?.name === 'AbortError') return [];
    return null;
  }
}

/** A document that has a handle goes to the recent list. */
export async function remember(doc) {
  if (desktop || !doc?.handle?.getFile) return;
  const path = `web:${doc.name}`;
  try { await store.set(path, { handle: doc.handle, at: Date.now() }); } catch { return; }
  H.keepRecent({ path, at: Date.now(), web: true });
}

/** A recent file of the web app: the browser may ask first. */
export async function openRecent(path) {
  const kept = await store.get(path).catch(() => null);
  if (!kept?.handle) { H.dropRecent(path); H.notify('warning', t('notice.missing', { name: path.slice(4) })); return null; }
  if ((await kept.handle.queryPermission?.({ mode: 'readwrite' })) !== 'granted' && (await kept.handle.requestPermission?.({ mode: 'readwrite' })) !== 'granted') { H.notify('warning', t('webfiles.refused')); return null; }
  let file;
  try { file = await kept.handle.getFile(); } catch { H.dropRecent(path); H.notify('warning', t('notice.missing', { name: path.slice(4) })); return null; }
  return H.openFile({ file, handle: kept.handle, path: file.name, web: true });
}

/** The web app without a connection: its files are kept by the browser (sw.js, made by the web build). */
export function offline() {
  const files = globalThis.__MYOMNIDOCS_OFFLINE__;
  if (desktop || !files || !navigator.serviceWorker) return;
  if (H.settings().offlineApp === false) { navigator.serviceWorker.getRegistrations().then((all) => all.forEach((r) => r.unregister())); globalThis.caches?.keys().then((keys) => keys.filter((k) => k.startsWith('myomnidocs-')).forEach((k) => caches.delete(k))); return; }
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
