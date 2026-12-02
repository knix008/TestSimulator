// Archive extraction without dependencies: .zip (stored / deflate, zip64
// sizes) and .tar / .tar.gz (ustar, GNU long names, pax paths). Used for the
// GitHub source tarball (only one sub-folder of a large repository is written)
// and for the build tools MyLauncher downloads (Node.js, Git, Go, CMake …).
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Writable } = require('stream');
const { pipeline } = require('stream/promises');

/** Resolves an archive member under `dest`; refuses paths that climb out of it. */
function safeJoin(dest, rel) {
  const clean = String(rel).replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.split('/').some((p) => p === '..')) return null;
  const full = path.join(dest, clean);
  const root = path.resolve(dest) + path.sep;
  return path.resolve(full).startsWith(root) || path.resolve(full) === path.resolve(dest) ? full : null;
}

/**
 * Maps an archive path to an output path: `strip` leading components are
 * removed, and when `prefix` is given only members under it are kept (the
 * prefix itself is removed too). Returns null for members that are skipped.
 */
function mapName(name, { strip = 0, prefix = '' } = {}) {
  let parts = String(name).replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
  if (parts.length <= strip) return null;
  parts = parts.slice(strip);
  if (prefix) {
    const pre = prefix.replace(/\\/g, '/').split('/').filter(Boolean);
    if (parts.length < pre.length) return null;
    for (let i = 0; i < pre.length; i++) if (parts[i] !== pre[i]) return null;
    parts = parts.slice(pre.length);
  }
  return parts.join('/');
}

// ── ZIP ──────────────────────────────────────────────────

function readZipEntries(buf) {
  // End of central directory: the last 22..65557 bytes.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip file (no end of central directory)');
  let count = buf.readUInt16LE(eocd + 10);
  let cdOffset = buf.readUInt32LE(eocd + 16);
  // zip64 end of central directory locator
  if ((count === 0xffff || cdOffset === 0xffffffff) && eocd >= 20 && buf.readUInt32LE(eocd - 20) === 0x07064b50) {
    const z64 = Number(buf.readBigUInt64LE(eocd - 20 + 8));
    if (buf.readUInt32LE(z64) === 0x06064b50) {
      count = Number(buf.readBigUInt64LE(z64 + 32));
      cdOffset = Number(buf.readBigUInt64LE(z64 + 48));
    }
  }
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Bad zip central directory');
    const method = buf.readUInt16LE(p + 10);
    let csize = buf.readUInt32LE(p + 20);
    let usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const attr = buf.readUInt32LE(p + 38);
    let local = buf.readUInt32LE(p + 42);
    const flags = buf.readUInt16LE(p + 8);
    const name = buf.slice(p + 46, p + 46 + nlen).toString(flags & 0x800 ? 'utf8' : 'latin1');
    // zip64 extra field: the 0xffffffff values follow in order
    let x = p + 46 + nlen;
    const xend = x + xlen;
    while (x + 4 <= xend) {
      const id = buf.readUInt16LE(x), sz = buf.readUInt16LE(x + 2);
      if (id === 0x0001) {
        let q = x + 4;
        if (usize === 0xffffffff) { usize = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (csize === 0xffffffff) { csize = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (local === 0xffffffff) { local = Number(buf.readBigUInt64LE(q)); q += 8; }
      }
      x += 4 + sz;
    }
    entries.push({ name, method, csize, usize, local, mode: (attr >>> 16) & 0o777, dir: name.endsWith('/') });
    p += 46 + nlen + xlen + clen;
  }
  return entries;
}

/** Extracts a .zip file into `dest`. Options: strip, prefix, onEntry(name). Returns the number of files written. */
function extractZip(file, dest, opts = {}) {
  const buf = fs.readFileSync(file);
  const entries = readZipEntries(buf);
  let n = 0;
  for (const e of entries) {
    const rel = mapName(e.name, opts);
    if (rel == null || rel === '') continue;
    const out = safeJoin(dest, rel);
    if (!out) continue;
    if (e.dir) { fs.mkdirSync(out, { recursive: true }); continue; }
    if (buf.readUInt32LE(e.local) !== 0x04034b50) throw new Error(`Bad zip local header: ${e.name}`);
    const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    const raw = buf.slice(start, start + e.csize);
    let data;
    if (e.method === 0) data = raw;
    else if (e.method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error(`Unsupported zip compression ${e.method} (${e.name})`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, data);
    if (e.mode && process.platform !== 'win32') { try { fs.chmodSync(out, e.mode); } catch { /* keep default */ } }
    if (opts.onEntry) opts.onEntry(rel);
    n++;
  }
  return n;
}

// ── TAR ──────────────────────────────────────────────────

function parseOctal(buf, off, len) {
  const s = buf.slice(off, off + len).toString('latin1').replace(/\0.*$/, '').trim();
  return s ? parseInt(s, 8) : 0;
}

function parsePax(text) {
  const out = {};
  let i = 0;
  while (i < text.length) {
    const sp = text.indexOf(' ', i);
    if (sp < 0) break;
    const len = parseInt(text.slice(i, sp), 10);
    if (!len) break;
    const rec = text.slice(sp + 1, i + len - 1);
    const eq = rec.indexOf('=');
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1);
    i += len;
  }
  return out;
}

/**
 * A Writable that unpacks a tar stream. Only members whose mapped name is not
 * null are written (see mapName), so a single folder of a huge repository
 * tarball costs no disk space for the rest.
 */
class TarExtractor extends Writable {
  constructor(dest, opts = {}) {
    super();
    this.dest = dest;
    this.opts = opts;
    this.buf = Buffer.alloc(0);
    this.state = 'header';
    this.entry = null;
    this.remaining = 0;
    this.pad = 0;
    this.fd = null;
    this.longName = null;
    this.pax = null;
    this.paxGlobal = {};
    this.meta = null;
    this.count = 0;
    this.links = [];
  }

  _write(chunk, _enc, cb) {
    try { this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk; this.drain(); cb(); } catch (err) { cb(err); }
  }

  _final(cb) {
    try {
      if (this.fd != null) { fs.closeSync(this.fd); this.fd = null; }
      for (const l of this.links) { try { fs.copyFileSync(l.from, l.to); } catch { /* the target was outside the extracted part */ } }
      cb();
    } catch (err) { cb(err); }
  }

  drain() {
    for (;;) {
      if (this.state === 'header') {
        if (this.buf.length < 512) return;
        const h = this.buf.slice(0, 512);
        this.buf = this.buf.slice(512);
        if (h.every((b) => b === 0)) continue;
        const type = String.fromCharCode(h[156] || 48);
        let name = h.slice(0, 100).toString('utf8').replace(/\0.*$/, '');
        const prefix = h.slice(345, 500).toString('utf8').replace(/\0.*$/, '');
        if (prefix && h.slice(257, 262).toString('latin1') === 'ustar') name = `${prefix}/${name}`;
        const size = parseOctal(h, 124, 12);
        const mode = parseOctal(h, 100, 8);
        const linkname = h.slice(157, 257).toString('utf8').replace(/\0.*$/, '');
        if (this.longName) { name = this.longName; this.longName = null; }
        if (this.pax && this.pax.path) name = this.pax.path;
        this.entry = { name, type, size, mode, linkname: (this.pax && this.pax.linkpath) || linkname };
        if (type !== 'x' && type !== 'g' && type !== 'L' && type !== 'K') this.pax = null;
        this.remaining = size;
        this.pad = (512 - (size % 512)) % 512;
        this.meta = (type === 'x' || type === 'g' || type === 'L' || type === 'K') ? [] : null;
        this.open();
        this.state = 'body';
      }
      if (this.state === 'body') {
        if (this.remaining > 0) {
          if (!this.buf.length) return;
          const take = Math.min(this.remaining, this.buf.length);
          const part = this.buf.slice(0, take);
          this.buf = this.buf.slice(take);
          this.remaining -= take;
          if (this.meta) this.meta.push(part);
          else if (this.fd != null) fs.writeSync(this.fd, part);
          if (this.remaining > 0) return;
        }
        this.close();
        this.state = 'pad';
      }
      if (this.state === 'pad') {
        if (this.buf.length < this.pad) return;
        this.buf = this.buf.slice(this.pad);
        this.state = 'header';
      }
    }
  }

  open() {
    const e = this.entry;
    if (this.meta) return;
    const rel = mapName(e.name, this.opts);
    if (rel == null || rel === '') return;
    const out = safeJoin(this.dest, rel);
    if (!out) return;
    if (e.type === '5') { fs.mkdirSync(out, { recursive: true }); return; }
    if (e.type === '1') { const from = mapName(e.linkname, this.opts); if (from) this.links.push({ from: safeJoin(this.dest, from), to: out }); return; }
    if (e.type === '2') {
      if (process.platform !== 'win32') { try { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.rmSync(out, { force: true }); fs.symlinkSync(e.linkname, out); } catch { /* skip */ } }
      return;
    }
    if (e.type !== '0' && e.type !== '\0' && e.type !== '7') return;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    this.fd = fs.openSync(out, 'w', e.mode && process.platform !== 'win32' ? e.mode & 0o777 : 0o666);
    this.count++;
    if (this.opts.onEntry) this.opts.onEntry(rel);
  }

  close() {
    if (this.fd != null) { fs.closeSync(this.fd); this.fd = null; }
    if (this.meta) {
      const data = Buffer.concat(this.meta).toString('utf8');
      const t = this.entry.type;
      if (t === 'L') this.longName = data.replace(/\0.*$/, '');
      else if (t === 'x') this.pax = parsePax(data);
      else if (t === 'g') this.paxGlobal = { ...this.paxGlobal, ...parsePax(data) };
      this.meta = null;
    }
  }
}

/** Extracts a .tar or .tar.gz (decided by the first bytes) from a file or a readable stream. */
async function extractTar(input, dest, opts = {}) {
  fs.mkdirSync(dest, { recursive: true });
  const tar = new TarExtractor(dest, opts);
  if (typeof input === 'string') {
    const fd = fs.openSync(input, 'r');
    const head = Buffer.alloc(2);
    fs.readSync(fd, head, 0, 2, 0);
    fs.closeSync(fd);
    const gz = head[0] === 0x1f && head[1] === 0x8b;
    if (gz) await pipeline(fs.createReadStream(input), zlib.createGunzip(), tar);
    else await pipeline(fs.createReadStream(input), tar);
  } else {
    if (opts.gzip === false) await pipeline(input, tar);
    else await pipeline(input, zlib.createGunzip(), tar);
  }
  return tar.count;
}

/** .zip / .tar.gz / .tgz / .tar by the file name. */
async function extractAny(file, dest, opts = {}) {
  if (/\.zip$/i.test(file)) return extractZip(file, dest, opts);
  if (/\.(tar\.gz|tgz|tar)$/i.test(file)) return extractTar(file, dest, opts);
  throw new Error(`Unknown archive type: ${path.basename(file)}`);
}

module.exports = { extractZip, extractTar, extractAny, mapName, safeJoin, readZipEntries, TarExtractor };
