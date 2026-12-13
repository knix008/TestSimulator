// Paths as Node writes them: path.posix and path.win32, and the default for this computer's kind
// (Windows paths with drive letters and back slashes on Windows). The working folder is the project.
import { info } from '../host.js';

const cwd = () => info.root;

function normalizeParts(parts, absolute) {
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop();
      else if (!absolute) out.push('..');
    } else out.push(part);
  }
  return out;
}

// ───────────────────────── posix

const posix = {
  sep: '/',
  delimiter: ':',
  isAbsolute: (p) => String(p).startsWith('/'),
  normalize(p) {
    p = String(p);
    if (!p) return '.';
    const absolute = p.startsWith('/');
    const trailing = p.endsWith('/');
    let out = normalizeParts(p.split('/'), absolute).join('/');
    if (!out && !absolute) out = '.';
    if (out && trailing) out += '/';
    return (absolute ? '/' : '') + out;
  },
  join: (...parts) => posix.normalize(parts.filter((p) => p !== '').join('/') || '.'),
  resolve(...parts) {
    let resolved = '';
    for (let i = parts.length - 1; i >= -1 && !resolved.startsWith('/'); i--) {
      const p = i >= 0 ? String(parts[i]) : cwd().replace(/\\/g, '/');
      if (p) resolved = resolved ? `${p}/${resolved}` : p;
    }
    const out = posix.normalize(resolved);
    return out.length > 1 && out.endsWith('/') ? out.slice(0, -1) : out;
  },
  dirname(p) {
    p = String(p).replace(/\/+$/, '') || (String(p).startsWith('/') ? '/' : '');
    const at = p.lastIndexOf('/');
    if (at < 0) return '.';
    return at === 0 ? '/' : p.slice(0, at);
  },
  basename(p, ext) {
    const base = String(p).replace(/\/+$/, '').split('/').pop() ?? '';
    return ext && base.endsWith(ext) && base !== ext ? base.slice(0, -ext.length) : base;
  },
  extname(p) {
    const base = posix.basename(p);
    const at = base.lastIndexOf('.');
    return at <= 0 ? '' : base.slice(at);
  },
  relative(from, to) {
    const a = posix.resolve(from).split('/').filter(Boolean);
    const b = posix.resolve(to).split('/').filter(Boolean);
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
  },
  parse(p) {
    const base = posix.basename(p);
    const ext = posix.extname(p);
    const dir = posix.dirname(p);
    return { root: String(p).startsWith('/') ? '/' : '', dir, base, ext, name: ext ? base.slice(0, -ext.length) : base };
  },
  format: ({ dir, root = '', base, name = '', ext = '' }) => `${dir ? `${dir}/` : root}${base ?? name + ext}`,
  toNamespacedPath: (p) => p,
};

// ───────────────────────── win32

/** "C:\a\b" → { device: 'C:', absolute: true, rest: 'a\b' }; "\\server\share\x" → UNC device. */
function splitWin(p) {
  p = String(p).replace(/\//g, '\\');
  const unc = /^\\\\([^\\]+)\\([^\\]+)(\\|$)/.exec(p);
  if (unc) return { device: `\\\\${unc[1]}\\${unc[2]}`, absolute: true, rest: p.slice(unc[0].length) };
  const drive = /^([a-zA-Z]:)/.exec(p);
  const device = drive ? drive[1] : '';
  const after = p.slice(device.length);
  return { device, absolute: after.startsWith('\\'), rest: after.replace(/^\\+/, '') };
}

const win32 = {
  sep: '\\',
  delimiter: ';',
  isAbsolute(p) {
    const { device, absolute } = splitWin(p);
    return absolute || device.startsWith('\\\\');
  },
  normalize(p) {
    p = String(p);
    if (!p) return '.';
    const { device, absolute, rest } = splitWin(p);
    const trailing = /[\\/]$/.test(p);
    let tail = normalizeParts(rest.split('\\'), absolute).join('\\');
    if (!tail && !absolute) tail = '.';
    if (tail && trailing) tail += '\\';
    return device + (absolute ? '\\' : '') + tail;
  },
  join: (...parts) => win32.normalize(parts.filter((p) => p !== '').join('\\') || '.'),
  resolve(...parts) {
    let device = '';
    let tail = '';
    let absolute = false;
    for (let i = parts.length - 1; i >= -1; i--) {
      const p = i >= 0 ? String(parts[i]) : cwd();
      if (!p) continue;
      const s = splitWin(p);
      if (s.device && device && s.device.toLowerCase() !== device.toLowerCase()) continue;
      if (!device) device = s.device;
      if (!absolute) {
        tail = tail ? `${s.rest}\\${tail}` : s.rest;
        absolute = s.absolute;
      }
      if (device && absolute) break;
    }
    if (!device) device = splitWin(cwd()).device;
    const out = normalizeParts(tail.split('\\'), true).join('\\');
    return `${device}\\${out}`;
  },
  dirname(p) {
    const { device, absolute, rest } = splitWin(p);
    const parts = rest.replace(/\\+$/, '').split('\\').filter(Boolean);
    if (parts.length <= 1) return device + (absolute ? '\\' : parts.length ? '.' : '');
    return device + (absolute ? '\\' : '') + parts.slice(0, -1).join('\\');
  },
  basename(p, ext) {
    const base = splitWin(p).rest.replace(/\\+$/, '').split('\\').pop() ?? '';
    return ext && base.toLowerCase().endsWith(ext.toLowerCase()) && base !== ext ? base.slice(0, -ext.length) : base;
  },
  extname(p) {
    const base = win32.basename(p);
    const at = base.lastIndexOf('.');
    return at <= 0 ? '' : base.slice(at);
  },
  relative(from, to) {
    const a = win32.resolve(from);
    const b = win32.resolve(to);
    const sa = splitWin(a);
    const sb = splitWin(b);
    if (sa.device.toLowerCase() !== sb.device.toLowerCase()) return b;
    const pa = sa.rest.split('\\').filter(Boolean);
    const pb = sb.rest.split('\\').filter(Boolean);
    let i = 0;
    while (i < pa.length && i < pb.length && pa[i].toLowerCase() === pb[i].toLowerCase()) i++;
    return [...pa.slice(i).map(() => '..'), ...pb.slice(i)].join('\\');
  },
  parse(p) {
    const { device, absolute } = splitWin(p);
    const base = win32.basename(p);
    const ext = win32.extname(p);
    return { root: device + (absolute ? '\\' : ''), dir: win32.dirname(p), base, ext, name: ext ? base.slice(0, -ext.length) : base };
  },
  format: ({ dir, root = '', base, name = '', ext = '' }) => `${dir ? `${dir}\\` : root}${base ?? name + ext}`,
  toNamespacedPath: (p) => p,
};

posix.posix = posix;
posix.win32 = win32;
win32.posix = posix;
win32.win32 = win32;

const path = info.platform === 'win32' ? win32 : posix;
export default path;
export const { sep, delimiter, isAbsolute, normalize, join, resolve, dirname, basename, extname, relative, parse, format } = path;
export { posix, win32 };
