// The pictures of a document. In the text they have short names; their bytes are kept beside it until
// the document is saved, as files of their own or, in Base64, within the text.
import { escapeHtml as esc } from '../ui/dom.js';
import { fromBase64, toBase64 } from '../platform/native.js';

export const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp' };
const endOf = (type) => Object.keys(TYPES).find((k) => TYPES[k] === type.toLowerCase()) ?? null;
export const isPicture = (f) => endOf(f.type) !== null || /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(f.name ?? '');
export const FOLDER = 'images';
export const plain = (src) => { try { return decodeURIComponent(src); } catch { return src; } };
export const onWeb = (src) => /^https?:/i.test(src);
export const inText = (src) => /^data:/i.test(src);

// `name`: what the picture was called, kept in copies made for a document that saves its pictures as files.
const DATA = /data:(image\/[\w.+-]+)(?:;name=([^;,\s]+))?;base64,([A-Za-z0-9+/=]+)/g;

export class Pictures {
  constructor() { this.all = new Map(); this.asked = new Map(); }
  /** Keeps a picture under a name nobody has. Answers the name. */
  add(bytes, type, name = '', taken = '') {
    const end = endOf(type) ?? /\.(\w+)$/.exec(name)?.[1].toLowerCase() ?? 'png';
    const base = name.replace(/^.*[\\/]/, '').replace(/\.\w+$/, '').normalize('NFC').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'picture';
    let n = `${FOLDER}/${base}.${end}`;
    // (The same picture once more is the same file.)
    const own = () => { const p = this.all.get(n); return p && p.bytes.length === bytes.length && p.bytes.every((x, i) => x === bytes[i]); };
    for (let i = 2; !own() && (this.all.has(n) || taken.includes(n)); i++) n = `${FOLDER}/${base}-${i}.${end}`;
    if (!this.all.has(n)) this.keep(n, bytes, type || TYPES[end]);
    return n;
  }
  keep(name, bytes, type) {
    this.all.get(name)?.url && URL.revokeObjectURL(this.all.get(name).url);
    this.all.set(name, { bytes, type, url: URL.createObjectURL(new Blob([bytes], { type })) });
    this.asked.delete(name);
  }
  rename(from, to) { const p = this.all.get(from); if (p) { this.all.delete(from); this.all.set(to, p); } }
  /** One that is named in the text; `load(name)` fetches its bytes once. Null: it is not there. */
  async get(name, load) {
    if (this.all.has(name)) return this.all.get(name);
    if (!this.asked.has(name)) this.asked.set(name, Promise.resolve(load(name)).then((b) => { if (b && !this.all.has(name)) this.keep(name, b, TYPES[/\.(\w+)$/.exec(name)?.[1].toLowerCase()] ?? 'image/png'); return this.all.get(name) ?? null; }, () => null));
    return this.asked.get(name);
  }
  /** Takes pictures written in Base64 out of a text and names them instead. `count`: those that had no name of their own. */
  take(text) {
    let n = 0; let count = 0; let named = 0;
    const out = text.replace(DATA, (all, type, name, b) => {
      try {
        const bytes = fromBase64(b);
        if (name) { const own = plain(name); this.keep(own, bytes, type); named += 1; return /[\s()<>]/.test(own) ? encodeURI(own) : own; }
        n += 1;
        const made = this.add(bytes, type, `picture-${n}`, text); count += 1; return made;
      } catch { return all; }
    });
    return { text: out, count, named };
  }
  close() { for (const p of this.all.values()) URL.revokeObjectURL(p.url); this.all.clear(); }
}
export const asData = (p, name = '') => `data:${p.type}${name ? `;name=${encodeURIComponent(name)}` : ''};base64,${toBase64(p.bytes)}`;
/** A data URL as { bytes, type }. */
export function ofData(url) { const m = /^data:([^;,]+)[^,]*;base64,(.*)$/s.exec(url); if (m) return { type: m[1], bytes: fromBase64(m[2]) }; const s = /^data:([^;,]+)[^,]*,(.*)$/s.exec(url); return s ? { type: s[1], bytes: new TextEncoder().encode(decodeURIComponent(s[2])) } : null; }

/** Puts other addresses into the text: `spots` of pictures as the engine tells them, `to(src)` the new ones. */
export function redirect(text, spots, to) {
  let out = text;
  for (const { from, end, src } of [...spots].sort((a, b) => b.from - a.from)) {
    const v = to(src);
    if (v == null || v === src) continue;
    const s = out.slice(from, end);
    let now = s;
    if (s.startsWith('<')) now = s.replace(/(\ssrc\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/i, (_, a) => `${a}"${v}"`);
    else if (/\]\(/.test(s)) { const i = s.lastIndexOf(']('); now = s.slice(0, i + 2) + s.slice(i + 2).replace(/^\s*(<[^>]*>|[^\s)]+)/, v); }
    out = out.slice(0, from) + now + out.slice(end);
  }
  // Those that are named further down: [name]: address
  return out.replace(/^( {0,3}\[[^\]^][^\]]*\]:\s*)(\S+)/gm, (all, a, src) => { if (onWeb(src) || inText(src) || !/\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(src)) return all; const v = to(src); return v ? a + v : all; });
}

/** The picture with this size and side, as Markdown; what Markdown has no words for, as a mark. */
export function words({ src, alt = '', title = '', width = '', side = '' }) {
  if (!width && !side) return `![${alt.replace(/([\][\\])/g, '\\$1')}](${/[\s()<>]/.test(src) && !inText(src) ? `<${src.replace(/[<>]/g, '')}>` : src}${title ? ` "${title.replace(/"/g, '\\"')}"` : ''})`;
  const img = `<img src="${esc(src)}" alt="${esc(alt)}"${title ? ` title="${esc(title)}"` : ''}${width ? ` width="${width}"` : ''}${side === 'left' || side === 'right' ? ` align="${side}"` : ''}>`;
  return side === 'center' ? `<p align="center">${img}</p>` : img;
}
/** Where the whole of a picture stands: with the paragraph that centres it, and whether it is alone in its line. */
export function extent(text, from, to) {
  const a = text.lastIndexOf('\n', from - 1) + 1;
  const z = text.indexOf('\n', to);
  const b = z < 0 ? text.length : z;
  const [before, after] = [text.slice(a, from), text.slice(to, b)];
  const m = /^\s*<(p|div|center)(?:\s+align=["']?(left|center|right)["']?)?\s*>\s*$/i.exec(before);
  if (m && new RegExp(`^\\s*</${m[1]}>\\s*$`, 'i').test(after)) return { from: a, to: b, alone: true, side: (m[2] ?? 'center').toLowerCase() };
  return before.trim() || after.trim() ? { from, to, alone: false, side: null } : { from: a, to: b, alone: true, side: null };
}

// ───────────── several files as one, for a browser that saves only one

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** [[name, bytes]] → a zip whose files are stored as they are. */
export function zip(files) {
  const parts = []; const list = [];
  let at = 0;
  const head = (sig, name, b, c, more) => {
    const n = new TextEncoder().encode(name);
    const h = new DataView(new ArrayBuffer((more ? 46 : 30)));
    let i = 0; const u2 = (v) => { h.setUint16(i, v, true); i += 2; }; const u4 = (v) => { h.setUint32(i, v, true); i += 4; };
    u4(sig); if (more) u2(20); u2(20); u2(0x800); u2(0); u2(0); u2(0x21); u4(c); u4(b.length); u4(b.length); u2(n.length); u2(0);
    if (more) { u2(0); u2(0); u2(0); u4(0); u4(more.at); }
    return [new Uint8Array(h.buffer), n];
  };
  for (const [name, b] of files) { const c = crc(b); const [h, n] = head(0x04034b50, name, b, c); list.push(...head(0x02014b50, name, b, c, { at })); parts.push(h, n, b); at += h.length + n.length + b.length; }
  const size = list.reduce((n, x) => n + x.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, at, true);
  const all = [...parts, ...list, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((n, x) => n + x.length, 0));
  let put = 0;
  for (const x of all) { out.set(x, put); put += x.length; }
  return out;
}
