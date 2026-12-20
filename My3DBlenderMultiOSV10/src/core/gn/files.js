// Files that trees read. The engine asks; whoever can read files puts them here and evaluates again. A document may carry some in `packedFiles` ({ path: base64 }).
import { fromBytes } from '../bytes64.js';
import { texturesReady } from '../textures.js';

const FILES = new Map();
const PACKED = new WeakMap();
export const wantedPaths = new Set();
let ask = null;
export const whenFileWanted = (fn) => { ask = fn; };
/** A file's bytes, or why there are none. Returns the version trees' results are kept by. */
export function putFile(path, bytes, error = null) { FILES.set(path, { bytes, error }); wantedPaths.delete(path); putFile.version = (putFile.version ?? 0) + 1; }
export const forgetFiles = () => { FILES.clear(); putFile.version = (putFile.version ?? 0) + 1; };
/** Changes when a file or a picture has come in. */
export const filesVersion = () => `${putFile.version ?? 0}.${texturesReady()}`;
/** { bytes, error } of a path; null while it is still on its way. */
export function fileOf(path, doc = null) {
  const text = doc?.packedFiles?.[path];
  if (text) { let kept = PACKED.get(doc.packedFiles); if (!kept) PACKED.set(doc.packedFiles, kept = {}); if (kept[path]?.text !== text) kept[path] = { text, bytes: fromBytes(text) }; return { bytes: kept[path].bytes, error: null }; }
  const held = FILES.get(path);
  if (held) return held;
  wantedPaths.add(path); ask?.();
  return null;
}
export function forgetFile(path) { FILES.delete(path); putFile.version = (putFile.version ?? 0) + 1; }
