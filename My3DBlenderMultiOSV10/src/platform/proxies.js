// Where proxy files are kept: on the desktop in a folder beside the project (or the one chosen, or the program's own data folder while the project has
// not been saved), in a browser in its own database.
import { PROXY_FOLDER } from '../core/stripproxy.js';
import { invoke, isTauri } from './native.js';

const toBase64 = (bytes) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] ?? ''); r.onerror = () => reject(r.error); r.readAsDataURL(new Blob([bytes])); });

let opened = null;
const database = () => (opened ??= new Promise((resolve, reject) => {
  const ask = indexedDB.open('strip-proxies', 1);
  ask.onupgradeneeded = () => ask.result.createObjectStore('files');
  ask.onsuccess = () => resolve(ask.result);
  ask.onerror = () => { opened = null; reject(ask.error); };
}));
const inStore = async (mode, act) => {
  const db = await database();
  return new Promise((resolve, reject) => {
    const work = db.transaction('files', mode);
    const ask = act(work.objectStore('files'));
    work.oncomplete = () => resolve(ask.result);
    work.onerror = () => reject(work.error);
    work.onabort = () => reject(work.error);
  });
};

/** The folder proxies go to. `project`: { path, name } of the document; `chosen`: a folder named by the user. */
export async function proxyFolder(project, chosen = '') {
  if (!isTauri) return `${project.name || 'untitled'}/${chosen || PROXY_FOLDER}`;
  if (chosen && /^([a-z]:)?[\\/]/i.test(chosen)) return chosen.replace(/[\\/]+$/, '');
  if (project.path) return `${project.path.replace(/[\\/][^\\/]*$/, '')}/${chosen || PROXY_FOLDER}`;
  const { appLocalDataDir } = await import('@tauri-apps/api/path');
  return `${(await appLocalDataDir()).replace(/[\\/]+$/, '')}/${PROXY_FOLDER}`;
}

/** The bytes of a proxy, or null when there is none. */
export async function readProxy(folder, path) {
  const some = (bytes) => (bytes?.length ? bytes : null);
  if (!isTauri) return some(await inStore('readonly', (s) => s.get(`${folder}/${path}`)));
  try {
    const text = await invoke('read_base64_file', { path: `${folder}/${path}` });
    return some(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
  } catch { return null; }
}
/** Takes a proxy away; gives whether there was one. On the desktop only files that are proxies, in the proxy folder itself, are ever deleted. */
export async function deleteProxy(folder, path) {
  if (isTauri) return invoke('delete_proxy_file', { folder: folder.replace(/\\/g, '/'), path });
  if (!(await readProxy(folder, path))) return false;
  await inStore('readwrite', (s) => s.delete(`${folder}/${path}`));
  return true;
}
export async function writeProxy(folder, path, bytes) {
  if (!isTauri) { await inStore('readwrite', (s) => s.put(bytes, `${folder}/${path}`)); return; }
  await invoke('write_base64_file', { path: `${folder}/${path}`, data: await toBase64(bytes), op: 'save' });
}
