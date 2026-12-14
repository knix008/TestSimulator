// Where a vault's files live. One interface, three stores:
//   DesktopVault  a folder on disk, through the Rust backend (Windows, macOS, Linux)
//   FolderVault   a folder the browser was given access to (File System Access API, web build)
//   BrowserVault  files kept in the browser itself (IndexedDB) — web browsers without folder access,
//                 the sample vault on the web, and the tests
// Paths are vault-relative with "/". Entries: { path, dir, size, mtime, ctime }.
import { convertFileSrc, invoke as tauriInvoke, listen as tauriListen } from './tauriapi.js';
import { basename, dirname, join } from '../domain/paths.js';

export const CONFIG_DIR = '.mymdshare';

const bytesToBase64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const base64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac', webm: 'audio/webm', mp4: 'video/mp4', mov: 'video/quicktime', pdf: 'application/pdf' };
export const mimeOf = (path) => MIME[String(path).split('.').pop().toLowerCase()] ?? 'application/octet-stream';

class BaseVault {
  async readConfig(name, fallback = null) {
    try { return JSON.parse(await this.read(`${CONFIG_DIR}/${name}.json`)); } catch { return fallback; }
  }

  writeConfig(name, value) {
    return this.write(`${CONFIG_DIR}/${name}.json`, JSON.stringify(value, null, 2));
  }

  /** A data: URL (export, the shared site). */
  async dataUrl(path) {
    return `data:${mimeOf(path)};base64,${await this.readBase64(path)}`;
  }

  onChange() { return () => {}; }
  get canReveal() { return false; }
  get canWatch() { return false; }
}

// ───────────────────────── desktop (Rust)

export class DesktopVault extends BaseVault {
  constructor(root) {
    super();
    this.root = root;
    this.kind = 'desktop';
    this.name = basename(String(root).replace(/[\\/]+$/, '').replace(/\\/g, '/')) || String(root);
    this.id = String(root);
  }

  call(command, args = {}) { return tauriInvoke(command, { root: this.root, ...args }); }
  open() { return this.call('vault_open'); }
  list() { return this.call('vault_scan'); }
  read(path) { return this.call('vault_read', { path }); }
  readBase64(path) { return this.call('vault_read_base64', { path }); }
  write(path, content) { return this.call('vault_write', { path, content }); }
  writeBinary(path, bytes) { return this.call('vault_write_base64', { path, data: bytesToBase64(bytes) }); }
  stat(path) { return this.call('vault_stat', { path }); }
  mkdir(path) { return this.call('vault_mkdir', { path }); }
  rename(from, to) { return this.call('vault_rename', { from, to }); }
  copy(from, to) { return this.call('vault_copy', { from, to }); }
  delete(path, mode = 'system') { return this.call('vault_delete', { path, mode }); }
  reveal(path) { return this.call('vault_reveal', { path }); }
  async url(path) { return convertFileSrc(await this.call('vault_asset', { path })); }
  get canReveal() { return true; }
  get canWatch() { return true; }

  onChange(handler) {
    let stop = () => {};
    tauriListen('vault-changed', (event) => handler(event.payload ?? [])).then((unlisten) => { stop = unlisten; }).catch(() => {});
    return () => stop();
  }

  // File recovery (snapshots in the app's data folder).
  snapshot(path, content, keepDays) { return this.call('recovery_save', { path, content, keepDays }); }
  snapshots(path) { return this.call('recovery_list', { path }); }
  snapshotText(path, stamp) { return this.call('recovery_read', { path, stamp }); }
  recoveredFiles() { return this.call('recovery_files'); }
  clearSnapshots() { return this.call('recovery_clear'); }
}

// ───────────────────────── IndexedDB (files in the browser)

const DB = 'mymdshare-vaults';
const FILES = 'files';
const SNAPS = 'snapshots';

function openDb() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('IndexedDB is not available')); return; }
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(FILES);
      request.result.createObjectStore(SNAPS);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** In-memory map of the vault, saved to IndexedDB after each change (or nowhere: `persist` false, the tests). */
export class BrowserVault extends BaseVault {
  constructor(id, name = id, { persist = true } = {}) {
    super();
    this.kind = 'browser';
    this.id = `browser:${id}`;
    this.key = id;
    this.name = name;
    this.persist = persist && Boolean(globalThis.indexedDB);
    this.files = new Map();
    this.snaps = new Map();
    this.urls = new Map();
  }

  async open() {
    if (this.persist) {
      const db = await openDb();
      const prefix = `${this.key}\u0001`;
      await new Promise((resolve, reject) => {
        const tx = db.transaction([FILES, SNAPS], 'readonly');
        const range = IDBKeyRange.bound(prefix, `${prefix}￿`);
        tx.objectStore(FILES).openCursor(range).onsuccess = (event) => {
          const cursor = event.target.result;
          if (cursor) { this.files.set(cursor.key.slice(prefix.length), cursor.value); cursor.continue(); }
        };
        tx.objectStore(SNAPS).openCursor(range).onsuccess = (event) => {
          const cursor = event.target.result;
          if (cursor) { this.snaps.set(cursor.key.slice(prefix.length), cursor.value); cursor.continue(); }
        };
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    }
    return this.list();
  }

  async save(paths, store = FILES) {
    if (!this.persist) return;
    const db = await openDb();
    const map = store === FILES ? this.files : this.snaps;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      const os = tx.objectStore(store);
      for (const path of paths) {
        const key = `${this.key}\u0001${path}`;
        if (map.has(path)) os.put(map.get(path), key);
        else os.delete(key);
      }
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }

  entry(path) {
    const f = this.files.get(path);
    return { path, dir: Boolean(f.dir), size: f.dir ? 0 : typeof f.data === 'string' ? f.data.length : f.data?.size ?? f.data?.length ?? 0, mtime: f.mtime, ctime: f.ctime };
  }

  async list() {
    return [...this.files.keys()].filter((p) => !p.split('/').some((part) => part.startsWith('.'))).sort().map((p) => this.entry(p));
  }

  ensureParents(path) {
    const changed = [];
    const parts = dirname(path).split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      if (!this.files.has(dir)) { this.files.set(dir, { dir: true, mtime: Date.now(), ctime: Date.now() }); changed.push(dir); }
    }
    return changed;
  }

  async read(path) {
    const f = this.files.get(path);
    if (!f || f.dir) throw new Error(`Not found: ${path}`);
    if (typeof f.data === 'string') return f.data;
    return new TextDecoder().decode(f.data instanceof Blob ? new Uint8Array(await f.data.arrayBuffer()) : f.data);
  }

  async readBase64(path) {
    const f = this.files.get(path);
    if (!f) throw new Error(`Not found: ${path}`);
    const bytes = typeof f.data === 'string' ? new TextEncoder().encode(f.data) : f.data instanceof Blob ? new Uint8Array(await f.data.arrayBuffer()) : f.data;
    return bytesToBase64(bytes);
  }

  async write(path, content) {
    const changed = this.ensureParents(path);
    const old = this.files.get(path);
    this.files.set(path, { data: String(content), mtime: Date.now(), ctime: old?.ctime ?? Date.now() });
    this.urls.delete(path);
    await this.save([...changed, path]);
    return this.entry(path);
  }

  async writeBinary(path, bytes) {
    const changed = this.ensureParents(path);
    const old = this.files.get(path);
    this.files.set(path, { data: new Blob([bytes], { type: mimeOf(path) }), mtime: Date.now(), ctime: old?.ctime ?? Date.now() });
    this.urls.delete(path);
    await this.save([...changed, path]);
    return this.entry(path);
  }

  async stat(path) { if (!this.files.has(path)) throw new Error(`Not found: ${path}`); return this.entry(path); }

  async mkdir(path) {
    const changed = this.ensureParents(`${path}/x`);
    await this.save(changed);
  }

  async rename(from, to) {
    if (!this.files.has(from)) throw new Error(`Not found: ${from}`);
    if (this.files.has(to) && from.toLowerCase() !== to.toLowerCase()) throw new Error(`Already exists: ${to}`);
    const changed = this.ensureParents(to);
    for (const key of [...this.files.keys()]) {
      if (key === from || key.startsWith(`${from}/`)) {
        const next = to + key.slice(from.length);
        this.files.set(next, this.files.get(key));
        if (next !== key) this.files.delete(key);
        changed.push(key, next);
      }
    }
    this.urls.clear();
    await this.save(changed);
  }

  async copy(from, to) {
    if (this.files.has(to)) throw new Error(`Already exists: ${to}`);
    const changed = this.ensureParents(to);
    this.files.set(to, { ...this.files.get(from), mtime: Date.now(), ctime: Date.now() });
    await this.save([...changed, to]);
  }

  async delete(path, mode = 'vault') {
    const keys = [...this.files.keys()].filter((k) => k === path || k.startsWith(`${path}/`));
    if (mode === 'permanent' || mode === 'system') {
      keys.forEach((k) => this.files.delete(k));
      await this.save(keys);
      return;
    }
    let target = join('.trash', basename(path));
    for (let n = 1; this.files.has(target); n++) target = join('.trash', `${basename(path)} ${n}`);
    await this.rename(path, target);
  }

  async url(path) {
    if (!this.urls.has(path)) {
      const f = this.files.get(path);
      if (!f) return '';
      const blob = f.data instanceof Blob ? f.data : new Blob([f.data], { type: mimeOf(path) });
      this.urls.set(path, URL.createObjectURL(blob));
    }
    return this.urls.get(path);
  }

  async snapshot(path, content, keepDays) {
    const list = this.snaps.get(path) ?? [];
    const now = Date.now();
    const fresh = list.filter((s) => s.stamp >= now - keepDays * 86400000);
    if (fresh[0]?.text === content) return false;
    this.snaps.set(path, [{ stamp: now, text: content }, ...fresh]);
    await this.save([path], SNAPS);
    return true;
  }

  async snapshots(path) { return (this.snaps.get(path) ?? []).map((s) => ({ stamp: s.stamp, size: s.text.length })); }
  async snapshotText(path, stamp) { return (this.snaps.get(path) ?? []).find((s) => s.stamp === stamp)?.text ?? ''; }
  async recoveredFiles() { return [...this.snaps].map(([path, list]) => ({ path, count: list.length, newest: list[0]?.stamp ?? 0 })).filter((f) => f.count).sort((a, b) => b.newest - a.newest); }
  async clearSnapshots() { const keys = [...this.snaps.keys()]; this.snaps.clear(); await this.save(keys, SNAPS); }

  /** Removes the whole vault from the browser. */
  async destroy() {
    const keys = [...this.files.keys()];
    const snaps = [...this.snaps.keys()];
    this.files.clear();
    this.snaps.clear();
    await this.save(keys);
    await this.save(snaps, SNAPS);
  }
}

// ───────────────────────── a folder through the browser (File System Access API)

export const hasFolderAccess = () => typeof globalThis.showDirectoryPicker === 'function';

/** The browser keeps the folder handle; snapshots are kept in IndexedDB like a browser vault. */
export class FolderVault extends BrowserVault {
  constructor(handle) {
    super(`folder:${handle.name}`, handle.name);
    this.kind = 'folder';
    this.handle = handle;
    this.id = `folder:${handle.name}`;
  }

  async permission() {
    const options = { mode: 'readwrite' };
    if ((await this.handle.queryPermission?.(options)) === 'granted') return true;
    return (await this.handle.requestPermission?.(options)) === 'granted';
  }

  async dirHandle(path, create = false) {
    let dir = this.handle;
    for (const part of String(path).split('/').filter(Boolean)) dir = await dir.getDirectoryHandle(part, { create });
    return dir;
  }

  async fileHandle(path, create = false) {
    const dir = await this.dirHandle(dirname(path), create);
    return dir.getFileHandle(basename(path), { create });
  }

  async open() {
    await this.permission();
    // Snapshots only (the files are on disk).
    const keep = this.files;
    this.files = new Map();
    await super.open().catch(() => {});
    this.files = keep;
    return this.list();
  }

  async list() {
    const out = [];
    const walk = async (dir, prefix) => {
      for await (const [name, handle] of dir.entries()) {
        if (name.startsWith('.') || name === 'node_modules') continue;
        const path = prefix ? `${prefix}/${name}` : name;
        if (handle.kind === 'directory') {
          out.push({ path, dir: true, size: 0, mtime: 0, ctime: 0 });
          await walk(handle, path);
        } else {
          const file = await handle.getFile();
          out.push({ path, dir: false, size: file.size, mtime: file.lastModified, ctime: file.lastModified });
        }
      }
    };
    await walk(this.handle, '');
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  async read(path) { return (await (await this.fileHandle(path)).getFile()).text(); }
  async readBase64(path) { return bytesToBase64(new Uint8Array(await (await (await this.fileHandle(path)).getFile()).arrayBuffer())); }

  async writeAny(path, data) {
    const handle = await this.fileHandle(path, true);
    const writable = await handle.createWritable();
    await writable.write(data);
    await writable.close();
    this.urls.delete(path);
    const file = await handle.getFile();
    return { path, dir: false, size: file.size, mtime: file.lastModified, ctime: file.lastModified };
  }

  write(path, content) { return this.writeAny(path, String(content)); }
  writeBinary(path, bytes) { return this.writeAny(path, bytes); }
  async stat(path) { const file = await (await this.fileHandle(path)).getFile(); return { path, dir: false, size: file.size, mtime: file.lastModified, ctime: file.lastModified }; }
  async mkdir(path) { await this.dirHandle(path, true); }

  async isDir(path) {
    try { await this.dirHandle(path); return true; } catch { return false; }
  }

  async copyTree(from, to) {
    if (await this.isDir(from)) {
      await this.dirHandle(to, true);
      for await (const [name] of (await this.dirHandle(from)).entries()) await this.copyTree(`${from}/${name}`, `${to}/${name}`);
    } else {
      const file = await (await this.fileHandle(from)).getFile();
      await this.writeAny(to, file);
    }
  }

  async rename(from, to) {
    const handle = await this.fileHandle(from).catch(() => null);
    if (handle?.move && dirname(from) === dirname(to)) { await handle.move(basename(to)); return; }
    await this.copyTree(from, to);
    await this.delete(from, 'permanent');
  }

  async copy(from, to) { await this.copyTree(from, to); }

  async delete(path, mode = 'vault') {
    if (mode === 'vault') {
      let target = join('.trash', basename(path));
      for (let n = 1; await this.exists(target); n++) target = join('.trash', `${basename(path)} ${n}`);
      await this.copyTree(path, target);
    }
    const parent = await this.dirHandle(dirname(path));
    await parent.removeEntry(basename(path), { recursive: true });
  }

  async exists(path) {
    try { await this.fileHandle(path); return true; } catch { return this.isDir(path); }
  }

  async url(path) {
    if (!this.urls.has(path)) this.urls.set(path, URL.createObjectURL(await (await this.fileHandle(path)).getFile()));
    return this.urls.get(path);
  }

  async readConfig(name, fallback = null) {
    try { return JSON.parse(await this.read(`${CONFIG_DIR}/${name}.json`)); } catch { return fallback; }
  }

  writeConfig(name, value) { return this.writeAny(`${CONFIG_DIR}/${name}.json`, JSON.stringify(value, null, 2)); }

  // Snapshots live in IndexedDB (BrowserVault's snaps map).
}

export { bytesToBase64, base64ToBytes };
