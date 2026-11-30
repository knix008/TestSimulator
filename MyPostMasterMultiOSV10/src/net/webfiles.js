// Files chosen for form-data and binary bodies in the web build: a browser cannot read a path later, so the
// chosen file is kept in IndexedDB and the request refers to it as "webfile:<id>/<name>". The desktop app keeps
// real paths.
import { idbGet, idbSet } from '../platform/idb.js';
import { uid } from '../domain/ids.js';

export const isWebFile = (src) => String(src ?? '').startsWith('webfile:');
export const webFileName = (src) => (isWebFile(src) ? decodeURIComponent(String(src).split('/').slice(1).join('/')) : String(src ?? '').split(/[\\/]/).pop());

export async function storeWebFile(file) {
  const id = uid();
  await idbSet(`webfile:${id}`, file);
  return `webfile:${id}/${encodeURIComponent(file.name)}`;
}

export async function readWebFile(src) {
  if (!isWebFile(src)) throw Object.assign(new Error(`file "${src}" is not available in the browser — choose it again`), { code: 'EIO' });
  const id = String(src).slice('webfile:'.length).split('/')[0];
  const blob = await idbGet(`webfile:${id}`);
  if (!blob) throw Object.assign(new Error(`file "${webFileName(src)}" is no longer stored — choose it again`), { code: 'EIO' });
  return blob;
}
