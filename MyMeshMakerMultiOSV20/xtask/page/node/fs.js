// Files, the synchronous calls the tests use (readFileSync, writeFileSync, existsSync, statSync,
// readdirSync, mkdirSync, rmSync, mkdtempSync, copyFileSync …), done by xtask on this computer.
import { fromBase64, hostSync, toBase64 } from '../host.js';
import { Buffer } from './buffer.js';

const p = (path) => String(path instanceof URL ? decodeURIComponent(path.pathname.replace(/^\/([a-zA-Z]:)/, '$1')) : path);
const encodingOf = (options) => (typeof options === 'string' ? options : options?.encoding ?? null);
const utf8 = (encoding) => /^utf-?8$/i.test(encoding ?? '');

export function readFileSync(path, options) {
  const encoding = encodingOf(options);
  if (utf8(encoding)) return hostSync('fs', { op: 'read', path: p(path), encoding: 'utf8' }).text;
  const bytes = Buffer.wrap(fromBase64(hostSync('fs', { op: 'read', path: p(path) }).b64));
  return encoding ? bytes.toString(encoding) : bytes;
}

function writeAny(path, data, append) {
  if (typeof data === 'string') hostSync('fs', { op: 'write', path: p(path), text: data, append });
  else hostSync('fs', { op: 'write', path: p(path), b64: toBase64(data instanceof Uint8Array ? data : new Uint8Array(data.buffer ?? data)), append });
}

export const writeFileSync = (path, data) => writeAny(path, data, false);
export const appendFileSync = (path, data) => writeAny(path, data, true);
export const existsSync = (path) => hostSync('fs', { op: 'exists', path: p(path) }).value;

class Stats {
  constructor(s) {
    Object.assign(this, { size: s.size, mtimeMs: s.mtimeMs, mtime: new Date(s.mtimeMs) });
    this._file = s.isFile;
    this._dir = s.isDirectory;
  }

  isFile() { return this._file; }
  isDirectory() { return this._dir; }
  isSymbolicLink() { return false; }
}

export const statSync = (path, options) => {
  try {
    return new Stats(hostSync('fs', { op: 'stat', path: p(path) }));
  } catch (error) {
    if (options?.throwIfNoEntry === false && error.code === 'ENOENT') return undefined;
    throw error;
  }
};
export const lstatSync = statSync;

class Dirent {
  constructor(entry, parentPath) {
    this.name = entry.name;
    this.parentPath = parentPath;
    this.path = parentPath;
    this._file = entry.isFile;
    this._dir = entry.isDirectory;
  }

  isFile() { return this._file; }
  isDirectory() { return this._dir; }
  isSymbolicLink() { return false; }
}

export function readdirSync(path, options) {
  const list = hostSync('fs', { op: 'readdir', path: p(path) }).value;
  return options?.withFileTypes ? list.map((entry) => new Dirent(entry, p(path))) : list.map((entry) => entry.name);
}

export const mkdirSync = (path, options) => {
  hostSync('fs', { op: 'mkdir', path: p(path), recursive: Boolean(options?.recursive) });
};
export const rmSync = (path, options) => hostSync('fs', { op: 'rm', path: p(path), recursive: Boolean(options?.recursive), force: Boolean(options?.force) }) && undefined;
export const rmdirSync = (path, options) => rmSync(path, { recursive: options?.recursive, force: false });
export const unlinkSync = (path) => rmSync(path);
export const mkdtempSync = (prefix) => hostSync('fs', { op: 'mkdtemp', path: p(prefix) }).value;
export const copyFileSync = (from, to) => hostSync('fs', { op: 'copy', path: p(from), to: p(to) }) && undefined;
export const renameSync = (from, to) => hostSync('fs', { op: 'rename', path: p(from), to: p(to) }) && undefined;
export const realpathSync = (path) => hostSync('fs', { op: 'realpath', path: p(path) }).value;

/** The few promise forms (fs.promises / node:fs/promises). */
export const promises = {
  readFile: async (path, options) => readFileSync(path, options),
  writeFile: async (path, data) => writeFileSync(path, data),
  mkdir: async (path, options) => mkdirSync(path, options),
  rm: async (path, options) => rmSync(path, options),
  stat: async (path) => statSync(path),
  readdir: async (path, options) => readdirSync(path, options),
  access: async (path) => {
    if (!existsSync(path)) throw Object.assign(new Error(`ENOENT: no such file or directory, access '${p(path)}'`), { code: 'ENOENT' });
  },
};

export default {
  readFileSync, writeFileSync, appendFileSync, existsSync, statSync, lstatSync, readdirSync, mkdirSync, rmSync, rmdirSync, unlinkSync, mkdtempSync, copyFileSync, renameSync, realpathSync, promises,
};
