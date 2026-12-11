// The browser edition's RFB engine over WebSocket (the desktop app uses the Rust engine in core/): RFB 3.8 (3.3/3.7 as well), no login, the VNC
// password, Tight security or RSA-AES (encrypted, with a user name for user accounts), 32-bit true colour, Raw · CopyRect · RRE · CoRRE · Hextile · Zlib · ZRLE · TRLE ·
// Tight (with JPEG), the cursor shape, desktop size changes, the clipboard (Latin-1, or UTF-8 through
// the extended clipboard), text chat and file transfer (after Tight security, or when the server
// says it offers them through the MyVNC extensions pseudo-encoding).
import { vncResponse } from './des.js';
import { ZlibStream } from './inflate.js';
import { AesChannel, RsaKey, concat, fromBig, random, sha1, sha256, toBig } from './crypto.js';

const ENC = { raw: 0, copyRect: 1, rre: 2, corre: 4, hextile: 5, zlib: 6, tight: 7, trle: 15, zrle: 16, cursor: -239, desktopSize: -223, lastRect: -224, extDesktopSize: -308, extClipboard: 0xc0a1e5ce | 0, myvnc: 0x4d595645, compress: -256, quality: -32 };
const ENCODING_NAMES = { 0: 'Raw', 1: 'CopyRect', 2: 'RRE', 4: 'CoRRE', 5: 'Hextile', 6: 'Zlib', 7: 'Tight', 15: 'TRLE', 16: 'ZRLE' };
const SEC = { none: 1, vnc: 2, tight: 16, ra2: 5, ra2ne: 6, ra2_256: 129, ra2ne_256: 130 };
const RSA_AES = [SEC.ra2_256, SEC.ra2, SEC.ra2ne_256, SEC.ra2ne];
export const SECURITY_NAMES = { 1: 'None', 2: 'VNC', 16: 'Tight', 5: 'RSA-AES', 6: 'RSA-AES', 129: 'RSA-AES-256', 130: 'RSA-AES-256' };
const be32 = (n) => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const be16 = (n) => Uint8Array.of(n >>> 8, n & 255);
let viewerKey = null; // one RSA key per page: making one takes a moment
const CLIP = { caps: 1 << 24, request: 1 << 25, peek: 1 << 26, notify: 1 << 27, provide: 1 << 28, text: 1 };
const FT = { list: 130, download: 131, upload: 132, uploadData: 133, downloadCancel: 134, uploadFailed: 135, mkdir: 136, rename: 137, remove: 138 };
const FT_SERVER = { list: 130, downloadData: 131, uploadCancel: 132, downloadFailed: 133, actionResult: 134 };
const UPLOAD_CHUNK = 8192;
const utf8 = new TextEncoder();
const fromUtf8 = (b) => new TextDecoder().decode(b);

/** zlib data in stored (uncompressed) blocks: what the extended clipboard's text needs. */
export function zlibStore(data) {
  const blocks = Math.max(1, Math.ceil(data.length / 65535));
  const out = new Uint8Array(2 + data.length + blocks * 5 + 4);
  out[0] = 0x78; out[1] = 0x01;
  let o = 2;
  for (let i = 0; i < blocks; i += 1) {
    const part = data.subarray(i * 65535, Math.min(data.length, (i + 1) * 65535));
    out[o] = i === blocks - 1 ? 1 : 0;
    out[o + 1] = part.length & 255; out[o + 2] = part.length >> 8;
    out[o + 3] = ~part.length & 255; out[o + 4] = (~part.length >> 8) & 255;
    out.set(part, o + 5);
    o += 5 + part.length;
  }
  let a = 1; let b = 0;
  for (let i = 0; i < data.length; i += 1) { a = (a + data[i]) % 65521; b = (b + a) % 65521; }
  new DataView(out.buffer).setUint32(o, ((b << 16) | a) >>> 0);
  return out;
}

export class RfbClient extends EventTarget {
  /**
   * url: ws(s)://host:port/; canvas: where the screen is drawn; password({ username }): resolves with
   * the password (or { username, password } when a user name is asked) or null to give up; options:
   * { shared, viewOnly, quality (0–9), compress (0–9), tight (Tight security for file transfer),
   * encrypt (pick RSA-AES with full encryption first) }.
   */
  constructor(url, canvas, { password, shared = true, viewOnly = false, quality = 6, compress = 6, tight = true, encrypt = false, security = null, encodings = null, jpeg = true, cursorShape = true } = {}) {
    super();
    this.url = url;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.askPassword = password;
    this.shared = shared;
    this.viewOnly = viewOnly;
    this.quality = quality;
    this.compress = compress;
    this.queue = [];
    this.queued = 0;
    this.waiting = null;
    this.closed = false;
    this.width = 0;
    this.height = 0;
    this.name = '';
    this.buttons = 0;
    this.zlib = new ZlibStream();
    this.zrle = new ZlibStream();
    this.tight = [0, 1, 2, 3].map(() => new ZlibStream());
    this.stats = { rects: 0, bytes: 0, updates: 0 };
    this.useTight = tight;
    this.encodingNames = encodings;
    this.jpeg = jpeg;
    this.cursorShape = cursorShape;
    this.features = { files: false, changes: false, chat: false };
    this.encrypt = encrypt;
    this.securityOrder = security; // an explicit preference list of security types, best first
    this.encrypted = false;
    this.tx = null; // AES channels once RSA-AES encrypts the session
    this.rx = null;
    this.rawIn = new Uint8Array(0);
    this.security = 0;
    this.serverClip = 0; // the server's extended clipboard flags, once it sent them
    this.files = { available: false, lists: [], actions: [], download: null, upload: null };
  }

  emit(type, detail = {}) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  connect() {
    this.emit('status', { state: 'connecting' });
    const ws = new WebSocket(this.url, ['binary']);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onmessage = (event) => {
      const data = new Uint8Array(event.data);
      this.stats.bytes += data.length;
      if (this.rx) { this.feedEncrypted(data); return; }
      this.queue.push(data);
      this.queued += data.length;
      this.wake();
    };
    ws.onclose = (event) => {
      if (!this.closed) this.fail(this.reason || (event.code === 1006 ? 'error.network' : 'error.closed'));
    };
    ws.onerror = () => { this.reason ||= 'error.network'; };
    ws.onopen = () => { this.run().catch((e) => this.fail(e?.message ?? String(e))); };
  }

  disconnect() {
    this.closed = true;
    this.dropFileJobs('error.closed');
    try { this.ws?.close(); } catch { /* already closed */ }
    this.emit('status', { state: 'disconnected' });
  }

  fail(reason) {
    if (this.closed) return;
    this.closed = true;
    this.dropFileJobs(reason);
    try { this.ws?.close(); } catch { /* already closed */ }
    this.emit('status', { state: 'failed', reason, detail: this.detail ?? '' });
    this.waiting?.reject(new Error(reason));
  }

  dropFileJobs(reason) {
    const f = this.files;
    for (const j of [...f.lists.splice(0), ...f.actions.splice(0)]) j.reject(new Error(reason));
    f.download?.reject(new Error(reason));
    f.download = null;
    if (f.upload) f.upload.failed ||= reason;
  }

  // ───────── reading

  wake() {
    if (this.waiting && this.queued >= this.waiting.n) {
      const w = this.waiting;
      this.waiting = null;
      w.resolve(this.take(w.n));
    }
  }

  take(n) {
    const out = new Uint8Array(n);
    let off = 0;
    while (off < n) {
      const head = this.queue[0];
      const k = Math.min(head.length, n - off);
      out.set(head.subarray(0, k), off);
      off += k;
      if (k === head.length) this.queue.shift(); else this.queue[0] = head.subarray(k);
    }
    this.queued -= n;
    return out;
  }

  read(n) {
    if (n === 0) return Promise.resolve(new Uint8Array(0));
    if (this.queued >= n) return Promise.resolve(this.take(n));
    if (this.closed) return Promise.reject(new Error('closed'));
    return new Promise((resolve, reject) => { this.waiting = { n, resolve, reject }; });
  }

  async u8() { return (await this.read(1))[0]; }
  async u16() { const b = await this.read(2); return (b[0] << 8) | b[1]; }
  async u32() { const b = await this.read(4); return ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3]; }
  async s32() { return (await this.u32()) | 0; }

  send(bytes) {
    if (this.closed || this.ws?.readyState !== 1) return;
    this.stats.bytesOut = (this.stats.bytesOut ?? 0) + bytes.length;
    this.ws.send(this.tx ? this.tx.seal(bytes) : bytes);
  }

  /** Received bytes of an encrypted session: whole messages are opened onto the queue. */
  feedEncrypted(data) {
    try {
      let raw = this.rawIn.length ? concat(this.rawIn, data) : data;
      for (let m = this.rx.open(raw); m; m = this.rx.open(raw)) {
        this.queue.push(m.plain);
        this.queued += m.plain.length;
        raw = raw.subarray(m.used);
      }
      this.rawIn = raw.length ? Uint8Array.from(raw) : new Uint8Array(0);
      this.wake();
    } catch (e) {
      this.fail(e.message);
    }
  }

  /** From now on every byte both ways goes through AES-EAX. */
  startEncryption(tx, rx) {
    const leftover = this.take(this.queued);
    this.tx = tx;
    this.rx = rx;
    if (leftover.length) this.feedEncrypted(leftover);
  }

  // ───────── handshake

  async run() {
    const version = new TextDecoder().decode(await this.read(12));
    const m = /^RFB (\d{3})\.(\d{3})\n$/.exec(version);
    if (!m) throw new Error('error.notRfb');
    const minor = Number(m[1]) > 3 ? 8 : Math.min(8, Number(m[2]) >= 8 ? 8 : Number(m[2]) >= 7 ? 7 : 3);
    this.send(new TextEncoder().encode(`RFB 003.00${minor}\n`));
    let type;
    if (minor >= 7) {
      const n = await this.u8();
      if (n === 0) { this.detail = await this.readReason().catch(() => ''); throw new Error('error.refused'); }
      const types = [...(await this.read(n))];
      const plain = [...(this.useTight ? [SEC.tight] : []), SEC.vnc, SEC.none];
      const order = this.encrypt ? [SEC.ra2_256, SEC.ra2, ...plain, SEC.ra2ne_256, SEC.ra2ne] : [...plain, SEC.ra2ne_256, SEC.ra2ne, SEC.ra2_256, SEC.ra2];
      type = (this.securityOrder ?? order).find((t) => types.includes(t)) ?? 0;
      if (!type) throw new Error('error.noSecurity');
      this.send(Uint8Array.of(type));
    } else {
      type = await this.u32();
      if (type === 0) { this.detail = await this.readReason().catch(() => ''); throw new Error('error.refused'); }
      if (type !== 1 && type !== 2) throw new Error('error.noSecurity');
    }
    this.security = type;
    if (type === SEC.tight) type = await this.tightSecurity();
    if (RSA_AES.includes(type)) await this.rsaAes(type);
    if (type === 2) {
      const challenge = await this.read(16);
      const answer = await this.askPassword?.({ username: false });
      const password = typeof answer === 'object' && answer ? answer.password : answer;
      if (password == null) throw new Error('error.cancelled');
      this.send(vncResponse(password, challenge));
    }
    if (type === 2 || minor >= 8 || RSA_AES.includes(type)) {
      const result = await this.u32();
      if (result !== 0) {
        // The server's own words go along as the detail; the reason is always the same.
        this.detail = minor >= 8 ? await this.readReason().catch(() => '') : '';
        throw new Error(result === 2 ? 'error.tooManyAttempts' : 'error.authFailed');
      }
    }
    this.send(Uint8Array.of(this.shared ? 1 : 0));
    const w = await this.u16();
    const h = await this.u16();
    await this.read(16); // the server's pixel format: the viewer sets its own
    const nameLength = await this.u32();
    this.name = new TextDecoder().decode(await this.read(nameLength));
    if (this.security === SEC.tight) await this.tightCapabilities();
    this.resize(w, h);
    this.setPixelFormat();
    this.setEncodings();
    this.emit('status', { state: 'connected', name: this.name, width: w, height: h, files: this.files.available, security: SECURITY_NAMES[this.security] ?? '', encrypted: !!this.encrypted });
    this.requestUpdate(false);
    await this.loop();
  }

  /**
   * RSA-AES: swap RSA keys and encrypted randoms, derive the AES keys, check both saw the same keys,
   * then send the user name and password sealed. Types 5 and 129 keep the whole session encrypted.
   */
  async rsaAes(type) {
    const bits256 = type === SEC.ra2_256 || type === SEC.ra2ne_256;
    const hash = bits256 ? sha256 : sha1;
    const sbits = await this.u32();
    if (sbits < 1024 || sbits > 8192) throw new Error('error.cryptoCheck');
    const ssize = Math.ceil(sbits / 8);
    const sn = await this.read(ssize);
    const se = await this.read(ssize);
    const server = new RsaKey(toBig(sn), toBig(se), ssize);
    viewerKey ??= RsaKey.generate(1024);
    const key = viewerKey;
    const cn = fromBig(key.n, key.size);
    const ce = fromBig(key.e, key.size);
    const sb = be32(sbits);
    const cb = be32(key.size * 8);
    this.send(concat(cb, cn, ce));
    const serverRandom = key.decrypt(await this.read(await this.u16()));
    const rsize = bits256 ? 32 : 16;
    if (serverRandom.length !== rsize) throw new Error('error.cryptoCheck');
    const clientRandom = random(rsize);
    const sealedRandom = server.encrypt(clientRandom);
    this.send(concat(be16(sealedRandom.length), sealedRandom));
    const tx = new AesChannel(hash(concat(clientRandom, serverRandom)).subarray(0, rsize));
    const rx = new AesChannel(hash(concat(serverRandom, clientRandom)).subarray(0, rsize));
    const readSealed = async () => {
      const head = await this.read(2);
      const rest = await this.read(((head[0] << 8) | head[1]) + 16);
      return rx.open(concat(head, rest)).plain;
    };
    const theirs = await readSealed();
    const want = hash(concat(sb, sn, se, cb, cn, ce));
    if (theirs.length !== want.length || theirs.some((b, i) => b !== want[i])) throw new Error('error.cryptoCheck');
    this.send(tx.seal(hash(concat(cb, cn, ce, sb, sn, se))));
    const subtype = (await readSealed())[0];
    const answer = await this.askPassword?.({ username: subtype === 1 });
    if (answer == null) throw new Error('error.cancelled');
    const user = utf8.encode(typeof answer === 'object' ? answer.username ?? '' : '').subarray(0, 255);
    const pass = utf8.encode(typeof answer === 'object' ? answer.password ?? '' : answer).subarray(0, 255);
    this.send(tx.seal(concat(Uint8Array.of(user.length), user, Uint8Array.of(pass.length), pass)));
    this.encrypted = type === SEC.ra2 || type === SEC.ra2_256;
    if (this.encrypted) this.startEncryption(tx, rx);
  }

  /** Tight security: no tunnel, then the VNC password or nothing. Returns the plain type it came to. */
  async tightSecurity() {
    const tunnels = await this.u32();
    if (tunnels > 0) {
      await this.read(tunnels * 16);
      this.send(Uint8Array.of(0, 0, 0, 0)); // no tunnel
    }
    const n = await this.u32();
    if (n === 0) return SEC.none;
    const caps = await this.read(n * 16);
    const codes = Array.from({ length: n }, (_, i) => new DataView(caps.buffer, caps.byteOffset + i * 16, 4).getInt32(0));
    const code = codes.includes(2) ? 2 : codes.includes(1) ? 1 : 0;
    if (!code) throw new Error('error.noSecurity');
    const b = new DataView(new ArrayBuffer(4));
    b.setUint32(0, code);
    this.send(new Uint8Array(b.buffer));
    return code;
  }

  /** After ServerInit under Tight security: what the server and viewer may send each other. */
  async tightCapabilities() {
    const ns = await this.u16();
    const nc = await this.u16();
    const ne = await this.u16();
    await this.read(2);
    const read = async (n) => { const b = await this.read(n * 16); return Array.from({ length: n }, (_, i) => new DataView(b.buffer, b.byteOffset + i * 16, 4).getInt32(0)); };
    const server = await read(ns);
    const client = await read(nc);
    await read(ne);
    this.files.available = server.includes(FT_SERVER.list) && client.includes(FT.list);
    this.files.changes = client.includes(FT.mkdir);
  }

  async readReason() {
    const n = await this.u32();
    return new TextDecoder().decode(await this.read(n)) || 'error.refused';
  }

  setPixelFormat() {
    const b = new Uint8Array(20);
    b[0] = 0;
    // 32 bits, depth 24, little-endian, true colour, 255 levels, red 0, green 8, blue 16: bytes are R G B x.
    b.set([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 0, 8, 16], 4);
    this.send(b);
  }

  setEncodings() {
    const BY_NAME = { Tight: ENC.tight, ZRLE: ENC.zrle, TRLE: ENC.trle, Hextile: ENC.hextile, Zlib: ENC.zlib, CoRRE: ENC.corre, RRE: ENC.rre, Raw: ENC.raw };
    const real = (this.encodingNames ?? Object.keys(BY_NAME)).map((n) => BY_NAME[n]).filter((e) => e !== undefined);
    if (!real.includes(ENC.raw)) real.push(ENC.raw);
    const list = [...real.slice(0, -1), ENC.copyRect, ...real.slice(-1), ...(this.cursorShape ? [ENC.cursor] : []), ENC.desktopSize, ENC.extDesktopSize, ENC.lastRect, ENC.extClipboard, ENC.myvnc, ...(this.jpeg ? [ENC.quality + this.quality] : []), ENC.compress + this.compress];
    const b = new DataView(new ArrayBuffer(4 + list.length * 4));
    b.setUint8(0, 2);
    b.setUint16(2, list.length);
    list.forEach((e, i) => b.setInt32(4 + i * 4, e));
    this.send(new Uint8Array(b.buffer));
  }

  setQuality(quality, compress = this.compress) {
    this.quality = quality;
    this.compress = compress;
    this.setEncodings();
  }

  requestUpdate(incremental = true, x = 0, y = 0, w = this.width, h = this.height) {
    const b = new DataView(new ArrayBuffer(10));
    b.setUint8(0, 3);
    b.setUint8(1, incremental ? 1 : 0);
    b.setUint16(2, x); b.setUint16(4, y); b.setUint16(6, w); b.setUint16(8, h);
    this.send(new Uint8Array(b.buffer));
  }

  /** Asks the server for a new screen size (it may refuse; a desktop size rectangle tells). */
  setDesktopSize(w, h) {
    const b = new DataView(new ArrayBuffer(24));
    b.setUint8(0, 251);
    b.setUint16(2, w); b.setUint16(4, h);
    b.setUint8(6, 1);
    b.setUint16(16, w); b.setUint16(18, h);
    this.send(new Uint8Array(b.buffer));
  }

  // ───────── input and messages to the server

  key(keysym, down) {
    if (this.viewOnly || !keysym) return;
    const b = new DataView(new ArrayBuffer(8));
    b.setUint8(0, 4);
    b.setUint8(1, down ? 1 : 0);
    b.setUint32(4, keysym >>> 0);
    this.send(new Uint8Array(b.buffer));
  }

  pointer(x, y, buttons) {
    if (this.viewOnly) return;
    this.buttons = buttons;
    const b = new DataView(new ArrayBuffer(6));
    b.setUint8(0, 5);
    b.setUint8(1, buttons);
    b.setUint16(2, Math.max(0, Math.min(this.width - 1, Math.round(x))));
    b.setUint16(4, Math.max(0, Math.min(this.height - 1, Math.round(y))));
    this.send(new Uint8Array(b.buffer));
  }

  clipboard(text) {
    if (this.viewOnly) return;
    if (this.serverClip & CLIP.text) {
      // UTF-8 text, CRLF lines, a NUL at the end, behind its length, zlib-wrapped.
      const body = utf8.encode(`${text.replace(/\r?\n/g, '\r\n')}\0`);
      const plain = new Uint8Array(4 + body.length);
      new DataView(plain.buffer).setUint32(0, body.length);
      plain.set(body, 4);
      const packed = zlibStore(plain);
      this.extClip(CLIP.provide | CLIP.text, packed);
      return;
    }
    const bytes = Uint8Array.from([...text].map((c) => { const cp = c.codePointAt(0); return cp < 256 ? cp : 63; }));
    const b = new Uint8Array(8 + bytes.length);
    b[0] = 6;
    new DataView(b.buffer).setUint32(4, bytes.length);
    b.set(bytes, 8);
    this.send(b);
  }

  /** An extended clipboard message: ClientCutText with a negative length. */
  extClip(flags, rest = new Uint8Array(0)) {
    const b = new Uint8Array(12 + rest.length);
    const v = new DataView(b.buffer);
    b[0] = 6;
    v.setInt32(4, -(4 + rest.length));
    v.setUint32(8, flags >>> 0);
    b.set(rest, 12);
    this.send(b);
  }

  serverExtClip(body) {
    if (body.length < 4) return;
    const flags = new DataView(body.buffer, body.byteOffset, 4).getUint32(0);
    if (flags & CLIP.caps) {
      this.serverClip = flags;
      // The viewer takes text, asks for it when told about it, and hands its own over unasked.
      const caps = new Uint8Array(4);
      new DataView(caps.buffer).setUint32(0, 1 << 20);
      this.extClip(CLIP.caps | CLIP.request | CLIP.notify | CLIP.provide | CLIP.text, caps);
    } else if (flags & CLIP.notify) {
      if (flags & CLIP.text) this.extClip(CLIP.request | CLIP.text);
    } else if (flags & CLIP.request) {
      // Nothing is kept to hand over later: the viewer sends its text when it has some.
    } else if (flags & CLIP.provide && flags & CLIP.text) {
      const plain = new ZlibStream().inflate(body.subarray(4));
      if (plain.length < 4) return;
      const n = Math.min(new DataView(plain.buffer, plain.byteOffset, 4).getUint32(0), plain.length - 4);
      const text = fromUtf8(plain.subarray(4, 4 + n)).replace(/\0+$/, '').replace(/\r\n/g, '\n');
      this.emit('clipboard', { text });
    }
  }

  // ───────── file transfer (Tight)

  /** Lists a folder ("/" is the top): resolves [{ name, folder, size, modified }]. */
  listFiles(path) {
    if (!this.files.available) return Promise.reject(new Error('error.noFiles'));
    return new Promise((resolve, reject) => {
      this.files.lists.push({ resolve, reject });
      this.send(this.pathMessage(FT.list, 0, path));
    });
  }

  /** Fetches a whole file: resolves its bytes. `progress(done)` is called as pieces arrive. */
  download(path, progress) {
    if (!this.files.available) return Promise.reject(new Error('error.noFiles'));
    if (this.files.download) return Promise.reject(new Error('error.busy'));
    return new Promise((resolve, reject) => {
      this.files.download = { chunks: [], done: 0, progress, resolve, reject };
      this.send(this.pathMessage(FT.download, 0, path, true));
    });
  }

  cancelDownload() {
    const d = this.files.download;
    if (!d) return;
    this.files.download = null;
    this.send(Uint8Array.of(FT.downloadCancel, 0, 0, 0));
    d.reject(new Error('error.cancelled'));
  }

  /** Sends `bytes` to `path`. Resolves when the server has the whole file; rejects with its reason. */
  async upload(path, bytes, progress) {
    if (!this.files.available) throw new Error('error.noFiles');
    if (this.files.upload) throw new Error('error.busy');
    const job = { failed: null };
    this.files.upload = job;
    try {
      this.send(this.pathMessage(FT.upload, 0, path, true));
      for (let o = 0; o < bytes.length && !job.failed && !this.closed; o += UPLOAD_CHUNK) {
        const part = bytes.subarray(o, Math.min(bytes.length, o + UPLOAD_CHUNK));
        const m = new Uint8Array(6 + part.length);
        const v = new DataView(m.buffer);
        m[0] = FT.uploadData;
        v.setUint16(2, part.length); v.setUint16(4, part.length);
        m.set(part, 6);
        this.send(m);
        progress?.(o + part.length, bytes.length);
        while (this.ws?.bufferedAmount > 1 << 20 && !this.closed) await new Promise((r) => setTimeout(r, 10));
      }
      if (!job.failed) {
        const end = new Uint8Array(10);
        end[0] = FT.uploadData;
        new DataView(end.buffer).setUint32(6, Math.floor(Date.now() / 1000));
        this.send(end);
      }
      // The server answers in order: a list after the upload comes back after any refusal of it.
      await this.listFiles(parentOf(path)).catch(() => {});
      if (job.failed) throw new Error(job.failed);
      if (this.closed) throw new Error('error.closed');
    } finally {
      this.files.upload = null;
    }
  }

  makeFolder(path) { return this.fileAction(this.pathMessage(FT.mkdir, 0, path)); }
  removeFile(path) { return this.fileAction(this.pathMessage(FT.remove, 0, path)); }
  renameFile(from, to) {
    const a = utf8.encode(from);
    const b = utf8.encode(to);
    const m = new Uint8Array(8 + a.length + b.length);
    const v = new DataView(m.buffer);
    m[0] = FT.rename;
    v.setUint16(2, a.length); v.setUint16(4, b.length);
    m.set(a, 8); m.set(b, 8 + a.length);
    return this.fileAction(m);
  }

  fileAction(message) {
    if (!this.files.available) return Promise.reject(new Error('error.noFiles'));
    return new Promise((resolve, reject) => {
      this.files.actions.push({ resolve, reject });
      this.send(message);
    });
  }

  /** type, flags, u16 length, [u32 position,] path. */
  pathMessage(type, flags, path, position = false) {
    const p = utf8.encode(path);
    const head = position ? 8 : 4;
    const m = new Uint8Array(head + p.length);
    m[0] = type; m[1] = flags;
    new DataView(m.buffer).setUint16(2, p.length);
    m.set(p, head);
    return m;
  }

  async fileMessage(type) {
    const f = this.files;
    if (type === FT_SERVER.list) {
      const flags = await this.u8();
      const count = await this.u16();
      const namesLength = await this.u16();
      await this.u16();
      const info = await this.read(count * 8);
      const names = fromUtf8(await this.read(namesLength)).split('\0');
      const job = f.lists.shift();
      if (flags & 0x80) { job?.reject(new Error('error.listFailed')); return; }
      const v = new DataView(info.buffer, info.byteOffset, info.length);
      const entries = Array.from({ length: count }, (_, i) => {
        const size = v.getUint32(i * 8);
        return { name: names[i] ?? '', folder: size === 0xffffffff, size: size === 0xffffffff ? 0 : size, modified: v.getUint32(i * 8 + 4) };
      });
      job?.resolve(entries);
    } else if (type === FT_SERVER.downloadData) {
      await this.u8();
      const real = await this.u16();
      const comp = await this.u16();
      const d = f.download;
      if (real === 0 && comp === 0) {
        await this.u32();
        if (!d) return;
        f.download = null;
        const all = new Uint8Array(d.done);
        let o = 0;
        for (const c of d.chunks) { all.set(c, o); o += c.length; }
        d.resolve(all);
        return;
      }
      const data = await this.read(comp);
      if (!d) return;
      const plain = comp === real ? data : new ZlibStream().inflate(data, real);
      d.chunks.push(plain);
      d.done += plain.length;
      d.progress?.(d.done);
    } else {
      // upload cancelled, download failed, action result: [flag, u16 length, text]
      const flag = await this.u8();
      const text = fromUtf8(await this.read(await this.u16()));
      if (type === FT_SERVER.uploadCancel) { if (f.upload) f.upload.failed = text || 'error.uploadFailed'; }
      else if (type === FT_SERVER.downloadFailed) { const d = f.download; f.download = null; d?.reject(new Error(text || 'error.downloadFailed')); }
      else { const job = f.actions.shift(); if (flag) job?.resolve(); else job?.reject(new Error(text || 'error.actionFailed')); }
    }
  }

  chat(text) {
    const bytes = new TextEncoder().encode(text);
    const b = new Uint8Array(8 + bytes.length);
    b[0] = 11;
    new DataView(b.buffer).setUint32(4, bytes.length);
    b.set(bytes, 8);
    this.send(b);
  }

  chatControl(code) {
    const b = new Uint8Array(8);
    b[0] = 11;
    new DataView(b.buffer).setUint32(4, code >>> 0);
    this.send(b);
  }

  // ───────── messages from the server

  async loop() {
    while (!this.closed) {
      const type = await this.u8();
      if (type === 0) await this.framebufferUpdate();
      else if (type === 1) { await this.read(1); await this.u16(); const n = await this.u16(); await this.read(n * 6); }
      else if (type === 2) this.emit('bell');
      else if (type === 3) {
        await this.read(3);
        const n = await this.s32();
        const body = await this.read(Math.abs(n));
        if (n >= 0) this.emit('clipboard', { text: latin1(body) });
        else this.serverExtClip(body);
      } else if (type === 11) {
        await this.read(3);
        const n = await this.u32();
        if (n === 0xffffffff) this.emit('chat', { open: true });
        else if (n >= 0xfffffffd) this.emit('chat', { open: false });
        else this.emit('chat', { text: new TextDecoder().decode(await this.read(n)) });
      } else if (type >= 130 && type <= 134 && (this.security === SEC.tight || this.files.available)) {
        await this.fileMessage(type);
      } else if (type === 150) {
        // end of continuous updates: nothing to do
      } else if (type === 248) {
        await this.read(3); await this.u32(); const n = await this.u8(); await this.read(n);
      } else {
        throw new Error(`error.unknownMessage:${type}`);
      }
    }
  }

  resize(w, h) {
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.image = this.ctx.createImageData(Math.max(1, w), Math.max(1, h));
    this.fb = this.image.data;
    this.fb.fill(255);
    this.emit('resize', { width: w, height: h });
  }

  async framebufferUpdate() {
    await this.read(1);
    const count = await this.u16();
    this.dirty = null;
    for (let i = 0; i < count; i += 1) {
      const x = await this.u16();
      const y = await this.u16();
      const w = await this.u16();
      const h = await this.u16();
      const enc = await this.s32();
      this.stats.rects += 1;
      if (enc === ENC.lastRect) break;
      if (ENCODING_NAMES[enc] && enc !== ENC.copyRect) this.stats.encoding = ENCODING_NAMES[enc];
      await this.rect(enc, x, y, w, h);
    }
    if (this.dirty) {
      const d = this.dirty;
      this.ctx.putImageData(this.image, 0, 0, d.x0, d.y0, d.x1 - d.x0, d.y1 - d.y0);
    }
    this.stats.updates += 1;
    this.emit('update');
    this.requestUpdate(true);
  }

  mark(x, y, w, h) {
    const d = this.dirty ??= { x0: x, y0: y, x1: x + w, y1: y + h };
    d.x0 = Math.min(d.x0, x); d.y0 = Math.min(d.y0, y);
    d.x1 = Math.max(d.x1, x + w); d.y1 = Math.max(d.y1, y + h);
  }

  async rect(enc, x, y, w, h) {
    switch (enc) {
      case ENC.raw: this.putRgbx(await this.read(w * h * 4), x, y, w, h); break;
      case ENC.copyRect: this.copyRect(await this.u16(), await this.u16(), x, y, w, h); break;
      case ENC.rre: await this.rre(x, y, w, h); break;
      case ENC.corre: await this.rre(x, y, w, h, true); break;
      case ENC.hextile: await this.hextile(x, y, w, h); break;
      case ENC.zlib: { const n = await this.u32(); this.putRgbx(this.zlib.inflate(await this.read(n), w * h * 4), x, y, w, h); break; }
      case ENC.zrle: { const n = await this.u32(); this.tiles(this.zrle.inflate(await this.read(n)), x, y, w, h, 64); break; }
      case ENC.trle: await this.trle(x, y, w, h); break;
      case ENC.tight: await this.tightRect(x, y, w, h); break;
      case ENC.cursor: await this.cursor(x, y, w, h); break;
      case ENC.desktopSize: this.resize(w, h); break;
      case ENC.myvnc:
        // x carries what the server offers: 1 files, 2 changing files, 4 chat.
        this.features = { files: Boolean(x & 1), changes: Boolean(x & 2), chat: Boolean(x & 4) };
        if (x & 1) this.files.available = true;
        this.emit('features', { ...this.features });
        break;
      case ENC.extDesktopSize: { const n = await this.u8(); await this.read(3 + n * 16); if (x === 0) this.resize(w, h); break; }
      default: throw new Error(`error.unknownEncoding:${enc}`);
    }
  }

  // ───────── pixels

  fill(x, y, w, h, r, g, b) {
    const fb = this.fb;
    const W = this.width;
    for (let j = y; j < y + h; j += 1) {
      let o = (j * W + x) * 4;
      for (let i = 0; i < w; i += 1, o += 4) { fb[o] = r; fb[o + 1] = g; fb[o + 2] = b; fb[o + 3] = 255; }
    }
    this.mark(x, y, w, h);
  }

  putRgbx(data, x, y, w, h) {
    const fb = this.fb;
    const W = this.width;
    let s = 0;
    for (let j = y; j < y + h; j += 1) {
      let o = (j * W + x) * 4;
      for (let i = 0; i < w; i += 1, o += 4, s += 4) { fb[o] = data[s]; fb[o + 1] = data[s + 1]; fb[o + 2] = data[s + 2]; fb[o + 3] = 255; }
    }
    this.mark(x, y, w, h);
  }

  putRgb(data, x, y, w, h) {
    const fb = this.fb;
    const W = this.width;
    let s = 0;
    for (let j = y; j < y + h; j += 1) {
      let o = (j * W + x) * 4;
      for (let i = 0; i < w; i += 1, o += 4, s += 3) { fb[o] = data[s]; fb[o + 1] = data[s + 1]; fb[o + 2] = data[s + 2]; fb[o + 3] = 255; }
    }
    this.mark(x, y, w, h);
  }

  copyRect(sx, sy, x, y, w, h) {
    const fb = this.fb;
    const W = this.width;
    const rows = sy < y ? [...Array(h).keys()].reverse() : [...Array(h).keys()];
    for (const j of rows) fb.copyWithin(((y + j) * W + x) * 4, ((sy + j) * W + sx) * 4, ((sy + j) * W + sx + w) * 4);
    this.mark(x, y, w, h);
  }

  /** RRE, or CoRRE (`compact`: rectangles of at most 255×255 whose sub-rectangles have one-byte places and sizes). */
  async rre(x, y, w, h, compact = false) {
    const n = await this.u32();
    const bg = await this.read(4);
    this.fill(x, y, w, h, bg[0], bg[1], bg[2]);
    const item = compact ? 8 : 12;
    const body = await this.read(n * item);
    for (let i = 0; i < n; i += 1) {
      const o = i * item;
      if (compact) {
        this.fill(x + body[o + 4], y + body[o + 5], body[o + 6], body[o + 7], body[o], body[o + 1], body[o + 2]);
        continue;
      }
      const v = new DataView(body.buffer, body.byteOffset + o + 4, 8);
      this.fill(x + v.getUint16(0), y + v.getUint16(2), v.getUint16(4), v.getUint16(6), body[o], body[o + 1], body[o + 2]);
    }
  }

  async hextile(x, y, w, h) {
    let bg = [0, 0, 0];
    let fg = [255, 255, 255];
    for (let ty = y; ty < y + h; ty += 16) {
      const th = Math.min(16, y + h - ty);
      for (let tx = x; tx < x + w; tx += 16) {
        const tw = Math.min(16, x + w - tx);
        const sub = await this.u8();
        if (sub & 1) { this.putRgbx(await this.read(tw * th * 4), tx, ty, tw, th); continue; }
        if (sub & 2) bg = [...(await this.read(4))];
        this.fill(tx, ty, tw, th, bg[0], bg[1], bg[2]);
        if (sub & 4) fg = [...(await this.read(4))];
        if (sub & 8) {
          const n = await this.u8();
          const coloured = sub & 16;
          const body = await this.read(n * (coloured ? 6 : 2));
          let o = 0;
          for (let i = 0; i < n; i += 1) {
            let c = fg;
            if (coloured) { c = [body[o], body[o + 1], body[o + 2]]; o += 4; }
            const xy = body[o++];
            const wh = body[o++];
            this.fill(tx + (xy >> 4), ty + (xy & 15), (wh >> 4) + 1, (wh & 15) + 1, c[0], c[1], c[2]);
          }
        }
      }
    }
  }

  /** ZRLE / TRLE tiles from `data` (CPIXEL = 3 bytes R G B). */
  tiles(data, x, y, w, h, size) {
    let p = 0;
    const cp = () => { const c = [data[p], data[p + 1], data[p + 2]]; p += 3; return c; };
    const runLength = () => { let n = 1; let b; do { b = data[p++]; n += b; } while (b === 255); return n; };
    let palette = [];
    for (let ty = y; ty < y + h; ty += size) {
      const th = Math.min(size, y + h - ty);
      for (let tx = x; tx < x + w; tx += size) {
        const tw = Math.min(size, x + w - tx);
        const sub = data[p++];
        if (sub === 0) { this.putRgb(data.subarray(p, p + tw * th * 3), tx, ty, tw, th); p += tw * th * 3; continue; }
        if (sub === 1) { const c = cp(); this.fill(tx, ty, tw, th, c[0], c[1], c[2]); continue; }
        if (sub >= 2 && sub <= 16) {
          palette = Array.from({ length: sub }, cp);
          const bits = sub === 2 ? 1 : sub <= 4 ? 2 : 4;
          const px = new Uint8Array(tw * th * 3);
          for (let j = 0; j < th; j += 1) {
            let shift = 8;
            let byte = 0;
            for (let i = 0; i < tw; i += 1) {
              if (shift === 8) { byte = data[p++]; shift = 0; }
              shift += bits;
              const c = palette[(byte >> (8 - shift)) & ((1 << bits) - 1)];
              px.set(c, (j * tw + i) * 3);
            }
          }
          this.putRgb(px, tx, ty, tw, th);
          continue;
        }
        if (sub === 127 || sub === 129) {
          // TRLE: the previous tile's palette again (packed 127, RLE 129).
          if (sub === 127) {
            const n = palette.length;
            const bits = n <= 2 ? 1 : n <= 4 ? 2 : 4;
            const px = new Uint8Array(tw * th * 3);
            for (let j = 0; j < th; j += 1) {
              let shift = 8;
              let byte = 0;
              for (let i = 0; i < tw; i += 1) {
                if (shift === 8) { byte = data[p++]; shift = 0; }
                shift += bits;
                px.set(palette[(byte >> (8 - shift)) & ((1 << bits) - 1)], (j * tw + i) * 3);
              }
            }
            this.putRgb(px, tx, ty, tw, th);
            continue;
          }
        }
        const px = new Uint8Array(tw * th * 3);
        let i = 0;
        const total = tw * th;
        if (sub === 128) {
          while (i < total) { const c = cp(); const n = runLength(); for (let k = 0; k < n; k += 1, i += 1) px.set(c, i * 3); }
        } else {
          if (sub !== 129) palette = Array.from({ length: sub - 128 }, cp);
          while (i < total) {
            const idx = data[p++];
            const c = palette[idx & 127];
            const n = idx & 128 ? runLength() : 1;
            for (let k = 0; k < n; k += 1, i += 1) px.set(c, i * 3);
          }
        }
        this.putRgb(px, tx, ty, tw, th);
      }
    }
  }

  async trle(x, y, w, h) {
    // TRLE has no length: read tile by tile. Collect the bytes as the tiles are parsed.
    const chunks = [];
    const need = async (n) => { const b = await this.read(n); chunks.push(b); return b; };
    const cpx = async () => need(3);
    const runLength = async () => { let n = 1; let b; do { b = (await need(1))[0]; n += b; } while (b === 255); return n; };
    let paletteSize = 0;
    for (let ty = y; ty < y + h; ty += 16) {
      const th = Math.min(16, y + h - ty);
      for (let tx = x; tx < x + w; tx += 16) {
        const tw = Math.min(16, x + w - tx);
        const sub = (await need(1))[0];
        if (sub === 0) await need(tw * th * 3);
        else if (sub === 1) await cpx();
        else if (sub >= 2 && sub <= 16) { paletteSize = sub; await need(sub * 3); await need((sub === 2 ? Math.ceil(tw / 8) : sub <= 4 ? Math.ceil(tw / 4) : Math.ceil(tw / 2)) * th); }
        else if (sub === 127) await need((paletteSize <= 2 ? Math.ceil(tw / 8) : paletteSize <= 4 ? Math.ceil(tw / 4) : Math.ceil(tw / 2)) * th);
        else if (sub === 128) { let i = 0; while (i < tw * th) { await cpx(); i += await runLength(); } }
        else {
          if (sub !== 129) { paletteSize = sub - 128; await need(paletteSize * 3); }
          let i = 0;
          while (i < tw * th) { const idx = (await need(1))[0]; i += idx & 128 ? await runLength() : 1; }
        }
      }
    }
    const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    this.tiles(all, x, y, w, h, 16);
  }

  async compactLength() {
    let b = await this.u8();
    let n = b & 0x7f;
    if (b & 0x80) { b = await this.u8(); n |= (b & 0x7f) << 7; if (b & 0x80) { b = await this.u8(); n |= b << 14; } }
    return n;
  }

  async tightRect(x, y, w, h) {
    const ctl = await this.u8();
    for (let i = 0; i < 4; i += 1) if (ctl & (1 << i)) this.tight[i].reset();
    const kind = ctl >> 4;
    if (kind === 8) { const c = await this.read(3); this.fill(x, y, w, h, c[0], c[1], c[2]); return; }
    if (kind === 9) {
      const n = await this.compactLength();
      const jpeg = await this.read(n);
      const bitmap = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }));
      const tmp = this.tmpCanvas ??= document.createElement('canvas');
      tmp.width = w;
      tmp.height = h;
      const tctx = tmp.getContext('2d', { willReadFrequently: true });
      tctx.drawImage(bitmap, 0, 0);
      bitmap.close?.();
      this.putRgbx(tctx.getImageData(0, 0, w, h).data, x, y, w, h);
      return;
    }
    if (kind > 7) throw new Error('error.tightBad');
    const stream = kind & 3;
    let filter = 0;
    let palette = null;
    if (kind & 4) {
      filter = await this.u8();
      if (filter === 1) {
        const n = (await this.u8()) + 1;
        const raw = await this.read(n * 3);
        palette = Array.from({ length: n }, (_, i) => [raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]]);
      }
    }
    const size = palette ? (palette.length === 2 ? Math.ceil(w / 8) * h : w * h) : w * h * 3;
    let data;
    if (size < 12) data = await this.read(size);
    else { const n = await this.compactLength(); data = this.tight[stream].inflate(await this.read(n), size); }
    if (palette) {
      const px = new Uint8Array(w * h * 3);
      if (palette.length === 2) {
        const row = Math.ceil(w / 8);
        for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) px.set(palette[(data[j * row + (i >> 3)] >> (7 - (i & 7))) & 1], (j * w + i) * 3);
      } else {
        for (let i = 0; i < w * h; i += 1) px.set(palette[data[i]] ?? [0, 0, 0], i * 3);
      }
      this.putRgb(px, x, y, w, h);
    } else if (filter === 2) {
      const px = new Uint8Array(w * h * 3);
      for (let j = 0; j < h; j += 1) {
        for (let i = 0; i < w; i += 1) {
          for (let c = 0; c < 3; c += 1) {
            const left = i ? px[(j * w + i - 1) * 3 + c] : 0;
            const up = j ? px[((j - 1) * w + i) * 3 + c] : 0;
            const ul = i && j ? px[((j - 1) * w + i - 1) * 3 + c] : 0;
            const pred = Math.max(0, Math.min(255, left + up - ul));
            px[(j * w + i) * 3 + c] = (pred + data[(j * w + i) * 3 + c]) & 255;
          }
        }
      }
      this.putRgb(px, x, y, w, h);
    } else {
      this.putRgb(data, x, y, w, h);
    }
  }

  async cursor(hx, hy, w, h) {
    const pixels = await this.read(w * h * 4);
    const mask = await this.read(Math.ceil(w / 8) * h);
    if (!w || !h) { this.emit('cursor', { url: null }); return; }
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const cx = c.getContext('2d');
    const img = cx.createImageData(w, h);
    const row = Math.ceil(w / 8);
    for (let j = 0; j < h; j += 1) {
      for (let i = 0; i < w; i += 1) {
        const o = (j * w + i) * 4;
        img.data[o] = pixels[o]; img.data[o + 1] = pixels[o + 1]; img.data[o + 2] = pixels[o + 2];
        img.data[o + 3] = (mask[j * row + (i >> 3)] >> (7 - (i & 7))) & 1 ? 255 : 0;
      }
    }
    cx.putImageData(img, 0, 0);
    this.emit('cursor', { url: c.toDataURL(), x: hx, y: hy });
  }
}

function latin1(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return s;
}

/** "/a/b.txt" → "/a"; "/b.txt" → "/". */
export function parentOf(path) {
  const i = path.replace(/\/+$/, '').lastIndexOf('/');
  return i <= 0 ? '/' : path.slice(0, i);
}
