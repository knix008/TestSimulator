// File URLs. The page's modules come from the xtask server (http://127.0.0.1:<port>/…), so
// `fileURLToPath(import.meta.url)` gives the file on disk it serves (the project folder; /__xtask/ is
// xtask/page/), and `pathToFileURL(file)` gives a URL the page can import.
import { info } from '../host.js';
import path from './path.js';

const PAGE_DIR = path.join(info.root, 'xtask', 'page');

export function fileURLToPath(url) {
  const u = new URL(String(url?.href ?? url));
  const rel = decodeURIComponent(u.pathname);
  if (u.protocol === 'file:') return path.normalize(info.platform === 'win32' ? rel.replace(/^\/([a-zA-Z]:)/, '$1') : rel);
  if (rel.startsWith('/__xtask/')) return path.join(PAGE_DIR, ...rel.slice('/__xtask/'.length).split('/'));
  return path.join(info.root, ...rel.slice(1).split('/'));
}

export function pathToFileURL(file) {
  const full = path.resolve(String(file));
  const inside = (dir) => {
    const r = path.relative(dir, full);
    return r && !r.startsWith('..') && !path.isAbsolute(r) ? r.split(path.sep).join('/') : r === '' ? '' : null;
  };
  const page = inside(PAGE_DIR);
  if (page !== null) return new URL(`/__xtask/${page.split('/').map(encodeURIComponent).join('/')}`, location.origin);
  const rel = inside(info.root);
  if (rel !== null) return new URL(`/${rel.split('/').map(encodeURIComponent).join('/')}`, location.origin);
  return new URL(`file:///${full.replace(/\\/g, '/').replace(/^\//, '')}`);
}

const URLClass = globalThis.URL;
const URLSearchParamsClass = globalThis.URLSearchParams;
export { URLClass as URL, URLSearchParamsClass as URLSearchParams };
export default { fileURLToPath, pathToFileURL, URL: URLClass, URLSearchParams: URLSearchParamsClass };
