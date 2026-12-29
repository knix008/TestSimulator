// A small OPC UA client (binary protocol over TCP; plain, signed or encrypted): opens a
// session, reads values by node id and lists the variables of a server. It works over a
// byte pipe { send(bytes), close(), onData, onClose } — the desktop app's TCP pipe.
import { concat, chooseEndpoint, directionKeys, MODES, POLICIES, POLICY_NONE, randomBytes, readCertificate, rsaEncrypt, rsaSign, rsaVerify, same, seal, sealOpen, thumbprint, unseal, unsealOpen } from './security.js';

const utf8 = new TextEncoder(); const text = new TextDecoder();
const STATUS = { 0x80130000: 'live.certRefused', 0x801a0000: 'live.certRefused', 0x80120000: 'live.certRefused', 0x80140000: 'live.certRefused', 0x80170000: 'live.certRefused', 0x80540000: 'this security mode is not allowed', 0x80340000: 'the node does not exist', 0x80330000: 'not a node id', 0x801f0000: 'access denied', 0x80210000: 'login refused', 0x80200000: 'login refused', 0x80550000: 'this security policy is not allowed', 0x803a0000: 'the value cannot be read', 0x80100000: 'too many sessions', 0x80560000: 'too many sessions', 0x80830000: 'wrong address', 0x807d0000: 'the server refused the connection', 0x800a0000: 'no answer from the server' };
export const statusText = (code) => STATUS[(code & 0xffff0000) >>> 0] ?? `0x${(code >>> 0).toString(16).padStart(8, '0')}`;

export class Writer {
  constructor() { this.b = []; }
  u8(v) { this.b.push(v & 255); return this; }
  u16(v) { return this.u8(v).u8(v >>> 8); }
  u32(v) { return this.u16(v & 0xffff).u16(v >>> 16); }
  f64(v) { this.b.push(...new Uint8Array(new Float64Array([v]).buffer)); return this; }
  date(ms = Date.now()) { const t = (BigInt(Math.round(ms)) + 11644473600000n) * 10000n; return this.u32(Number(t & 0xffffffffn)).u32(Number(t >> 32n)); }
  bytes(v) { if (v == null) return this.u32(0xffffffff); this.u32(v.length); for (const x of v) this.b.push(x); return this; }
  str(v) { return this.bytes(v == null ? null : utf8.encode(v)); }
  /** A node id written as text: "ns=2;s=Line1.Speed", "i=2258". */
  node(id) {
    const m = /^(?:ns=(\d+);)?([isgb])=([\s\S]+)$/.exec(String(id).trim());
    if (!m) throw new Error(`not a node id: ${id}`);
    const ns = Number(m[1] ?? 0);
    if (m[2] === 'i') { const n = Number(m[3]); if (!Number.isInteger(n)) throw new Error(`not a node id: ${id}`); return ns === 0 && n < 256 ? this.u8(0).u8(n) : ns < 256 && n < 65536 ? this.u8(1).u8(ns).u16(n) : this.u8(2).u16(ns).u32(n); }
    if (m[2] === 's') return this.u8(3).u16(ns).str(m[3]);
    if (m[2] === 'g') { const h = m[3].replace(/[{}-]/g, ''); if (!/^[0-9a-f]{32}$/i.test(h)) throw new Error(`not a node id: ${id}`); const x = [...h.matchAll(/../g)].map((q) => parseInt(q[0], 16)); return this.u8(4).u16(ns).raw([x[3], x[2], x[1], x[0], x[5], x[4], x[7], x[6], ...x.slice(8)]); }
    return this.u8(5).u16(ns).bytes(Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0)));
  }
  raw(list) { for (const x of list) this.b.push(x); return this; }
  done() { return new Uint8Array(this.b); }
}

export class Reader {
  constructor(bytes) { this.b = bytes; this.v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); this.at = 0; }
  u8() { return this.v.getUint8(this.at++); }
  i8() { return this.v.getInt8(this.at++); }
  u16() { this.at += 2; return this.v.getUint16(this.at - 2, true); }
  i16() { this.at += 2; return this.v.getInt16(this.at - 2, true); }
  u32() { this.at += 4; return this.v.getUint32(this.at - 4, true); }
  i32() { this.at += 4; return this.v.getInt32(this.at - 4, true); }
  f32() { this.at += 4; return this.v.getFloat32(this.at - 4, true); }
  f64() { this.at += 8; return this.v.getFloat64(this.at - 8, true); }
  i64() { this.at += 8; return Number(this.v.getBigInt64(this.at - 8, true)); }
  u64() { this.at += 8; return Number(this.v.getBigUint64(this.at - 8, true)); }
  date() { this.at += 8; const t = this.v.getBigInt64(this.at - 8, true); return t ? Number(t / 10000n - 11644473600000n) : 0; }
  bytes() { const n = this.i32(); if (n < 0) return null; if (this.at + n > this.b.length) throw new Error('broken answer'); this.at += n; return this.b.subarray(this.at - n, this.at); }
  str() { const b = this.bytes(); return b && text.decode(b); }
  list(f) { const n = this.i32(); if (n > this.b.length) throw new Error('broken answer'); return Array.from({ length: Math.max(0, n) }, () => f(this)); }
  node() {
    const kind = this.u8(); const type = kind & 15; let ns = 0; let id;
    if (type === 0) id = `i=${this.u8()}`;
    else if (type === 1) { ns = this.u8(); id = `i=${this.u16()}`; } else if (type === 2) { ns = this.u16(); id = `i=${this.u32()}`; } else if (type === 3) { ns = this.u16(); id = `s=${this.str() ?? ''}`; } else if (type === 4) { ns = this.u16(); id = `g=${this.guid()}`; } else if (type === 5) { ns = this.u16(); id = `b=${btoa(String.fromCharCode(...(this.bytes() ?? [])))}`; } else throw new Error('broken answer');
    if (kind & 128) this.str();
    if (kind & 64) this.u32();
    return ns ? `ns=${ns};${id}` : id;
  }
  guid() { const h = (n, w) => n.toString(16).padStart(w, '0'); const a = h(this.u32(), 8); const b = h(this.u16(), 4); const c = h(this.u16(), 4); const d = Array.from({ length: 8 }, () => h(this.u8(), 2)).join(''); return `${a}-${b}-${c}-${d.slice(0, 4)}-${d.slice(4)}`; }
  qualified() { this.u16(); return this.str(); }
  localized() { const m = this.u8(); if (m & 1) this.str(); return m & 2 ? this.str() : ''; }
  extension() { this.node(); const k = this.u8(); return k ? this.bytes() : null; }
  scalar(type) {
    switch (type) {
      case 1: return this.u8() !== 0; case 2: return this.i8(); case 3: return this.u8(); case 4: return this.i16(); case 5: return this.u16(); case 6: return this.i32(); case 7: return this.u32(); case 8: return this.i64(); case 9: return this.u64(); case 10: return this.f32(); case 11: return this.f64();
      case 12: case 16: return this.str(); case 13: return this.date(); case 14: return this.guid(); case 15: return this.bytes(); case 17: case 18: return this.node(); case 19: return this.u32(); case 20: return this.qualified(); case 21: return this.localized(); case 22: return this.extension(); case 23: return this.value(); case 24: return this.variant(); case 25: return this.diagnostic();
      case 0: return null; default: throw new Error('broken answer');
    }
  }
  variant() { const k = this.u8(); const type = k & 63; if (!(k & 128)) return this.scalar(type); const v = this.list((r) => r.scalar(type)); if (k & 64) this.list((r) => r.i32()); return v; }
  /** { value, status, at } */
  value() { const k = this.u8(); const value = k & 1 ? this.variant() : null; const status = k & 2 ? this.u32() : 0; const at = k & 4 ? this.date() : 0; if (k & 16) this.u16(); const server = k & 8 ? this.date() : 0; if (k & 32) this.u16(); return { value, status, at: at || server }; }
  diagnostic() { const k = this.u8(); for (const bit of [1, 2, 4, 8]) if (k & bit) this.i32(); if (k & 16) this.str(); if (k & 32) this.u32(); if (k & 64) this.diagnostic(); }
  /** The header of every answer; throws when the service failed. */
  answer() { this.date(); this.u32(); const status = this.u32(); this.diagnostic(); this.list((r) => r.str()); this.extension(); if (status & 0x80000000) throw new Error(statusText(status)); }
  application() { this.str(); this.str(); this.localized(); this.u32(); this.str(); this.str(); this.list((r) => r.str()); }
  endpoint() { this.str(); this.application(); const cert = this.bytes()?.slice() ?? null; const mode = this.u32(); const policy = this.str(); const tokens = this.list((r) => ({ id: r.str(), type: r.u32(), issued: r.str(), issuer: r.str(), policy: r.str() })); this.str(); this.u8(); return { mode, policy, tokens, cert }; }
}

export class OpcUaClient {
  /** `security`: 'none', 'sign' or 'encrypt'. A secured one needs `identity` (our certificate and keys), `policy` and `server`: the server's certificate the user trusts, which a password is encrypted for as well. */
  constructor({ url, user = '', password = '', security = 'none', policy = POLICY_NONE, identity = null, server = null, onClose = null }) {
    Object.assign(this, { url, user, password, onClose, security, policyUri: policy, identity }); this.server = server && readCertificate(server);
    this.policy = security === 'none' ? null : POLICIES.get(policy); this.mode = MODES[security]; this.keys = new Map(); this.out = this.in = Promise.resolve(); this.pending = new Map(); this.sequence = 0; this.request = 0; this.token = 'i=0'; this.rest = new Uint8Array(0); this.chunks = new Map();
  }

  /** Greets the server and opens the channel. */
  async open(pipe) {
    this.pipe = pipe;
    pipe.onData = (bytes) => { try { this.data(bytes); } catch (error) { this.end(error); } };
    pipe.onClose = (error) => this.end(error ?? new Error('the server closed the connection'));
    if (this.security !== 'none' && !(this.policy && this.identity && this.server)) throw new Error('live.noSecurity');
    await this.wait(0, () => this.frame('HEL', new Writer().u32(0).u32(65536).u32(65536).u32(0).u32(0).str(this.url).done()));
    await this.openChannel(0);
  }
  /** What the server offers: [{ mode, policy, tokens, cert }]. Asked over an open channel, which ends then. */
  async endpoints(pipe) {
    try { await this.open(pipe); const list = (await this.call(428, (w) => w.str(this.url).u32(0).u32(0))).list((r) => r.endpoint()); this.end(); return list; } catch (error) { this.end(error); throw error; }
  }
  async connect(pipe) {
    try {
      await this.open(pipe);
      const nonce = randomBytes(32); const cert = this.policy ? this.identity.der : null;
      const created = await this.call(461, (w) => { this.describe(w); w.str(null).str(this.url).str('MyProductionFlow').bytes(nonce).bytes(cert).f64(120000).u32(0); });
      created.node(); this.token = created.node(); created.f64(); const serverNonce = created.bytes()?.slice() ?? new Uint8Array(0); const serverCert = created.bytes()?.slice() ?? new Uint8Array(0);
      const endpoints = created.list((r) => r.endpoint());
      const open = this.policy ? endpoints.find((q) => q.mode === this.mode && q.policy === this.policyUri) : endpoints.find((q) => q.mode === 1) ?? endpoints[0];
      if (this.policy) {
        // The server proves that it holds the key of the trusted certificate, and that nobody took a stronger offer off its list.
        created.list((r) => { r.bytes(); r.bytes(); }); created.str(); const signature = created.bytes();
        if (!same(readCertificate(serverCert).der, this.server.der) || !signature || !await rsaVerify(this.policy, this.server, signature, concat(cert, nonce)) || chooseEndpoint(endpoints, this.security)?.policy !== this.policyUri) throw new Error('live.badSignature');
      }
      const type = this.user ? 1 : 0; const tokens = (open?.tokens ?? []).filter((q) => q.type === type); const uriOf = (q) => q.policy || open.policy || POLICY_NONE;
      const token = tokens.find((q) => POLICIES.has(uriOf(q))) ?? tokens.find((q) => uriOf(q) === POLICY_NONE) ?? (this.user ? null : tokens[0]);
      if (open && !tokens.length) throw new Error(this.user ? 'the server takes no user names here' : 'the server wants a user name');
      if (open && !token) throw new Error('live.noSecurity');
      const identity = new Writer().str(token?.id ?? (this.user ? 'username' : 'anonymous'));
      if (this.user) {
        const policy = token && POLICIES.get(uriOf(token)); const secret = utf8.encode(this.password); identity.str(this.user);
        if (policy) { if (!this.server || (open.cert?.length && !same(readCertificate(open.cert).der, this.server.der))) throw new Error('live.notTrusted'); identity.bytes(await rsaEncrypt(policy, this.server, concat(new Writer().u32(secret.length + serverNonce.length).done(), secret, serverNonce))).str(policy.oaep.uri); } else identity.bytes(secret).str(null);
      }
      const proof = this.policy && await rsaSign(this.policy, this.identity, concat(serverCert, serverNonce));
      await this.call(467, (w) => w.str(this.policy?.sign.uri ?? null).bytes(proof).u32(0xffffffff).u32(0xffffffff).node(this.user ? 'i=324' : 'i=321').u8(1).bytes(identity.done()).str(null).bytes(null));
      return this;
    } catch (error) { this.end(error); throw error; }
  }
  describe(w) { w.str(this.identity?.uri ?? 'urn:myproductionflow:client').str('urn:myproductionflow').u8(2).str('MyProductionFlow').u32(1).str(null).str(null).u32(0xffffffff); }

  /** Values of node ids: [{ value, status, at }]; a wrong id gives a status, not an exception. */
  async read(ids) {
    const good = ids.map((id) => { try { return new Writer().node(id).done(); } catch { return null; } }); const list = good.filter(Boolean);
    const got = list.length ? (await this.call(631, (w) => { w.f64(0).u32(0).u32(list.length); for (const id of list) w.raw(id).u32(13).str(null).u16(0).str(null); })).list((r) => r.value()) : [];
    return good.map((g) => (g ? got.shift() ?? { value: null, status: 0x80340000, at: 0 } : { value: null, status: 0x80330000, at: 0 }));
  }

  /** Variables of the server below the Objects folder: [{ id, name }] (not those every server has, in namespace 0). */
  async browse(limit = 500) {
    const out = []; const seen = new Set(['i=85']); let level = [{ id: 'i=85', name: '' }];
    for (let depth = 0; depth < 8 && level.length && out.length < limit; depth++) {
      const next = [];
      for (let i = 0; i < level.length && out.length < limit; i += 50) {
        const part = level.slice(i, i + 50);
        const r = await this.call(527, (w) => { w.node('i=0').date(-11644473600000).u32(0).u32(1000).u32(part.length); for (const n of part) w.node(n.id).u32(0).node('i=33').u8(1).u32(3).u32(63); });
        const results = r.list((q) => { q.u32(); const more = q.bytes(); return { more, refs: q.list((x) => { x.node(); x.u8(); const id = x.node(); x.qualified(); const name = x.localized(); const kind = x.u32(); x.node(); return { id, name, kind }; }) }; });
        results.forEach(({ refs }, k) => { for (const ref of refs) { if (seen.has(ref.id) || ref.id === 'i=2253') continue; seen.add(ref.id); const item = { id: ref.id, name: part[k].name ? `${part[k].name}/${ref.name}` : ref.name }; if (ref.kind === 2 && ref.id.startsWith('ns=')) out.push(item); next.push(item); } });
      }
      level = next;
    }
    return out.slice(0, limit);
  }

  // ── channel and messages
  async openChannel(kind) {
    const id = ++this.request; const mine = this.nonce = this.policy ? randomBytes(32) : null;
    const life = await this.wait(id, () => this.transmit('OPN', id, this.message(446, (w) => w.u32(0).u32(kind).u32(this.mode).bytes(mine).u32(3600000))));
    clearTimeout(this.renewal);
    this.renewal = setTimeout(() => this.openChannel(1).catch((error) => this.end(error)), Math.max(5000, Math.min(life, 2 ** 31 - 1) * 0.7));
  }
  /** The channel the server grants: its number, and the keys made of both random numbers. */
  async granted(r) {
    r.u32(); const channel = r.u32(); const token = r.u32(); r.date(); const life = r.u32(); const nonce = r.bytes()?.slice();
    if (this.policy) {
      if (nonce?.length !== 32) throw new Error('live.badSignature');
      this.keys.set(token, { send: await directionKeys(this.policy, nonce, this.nonce, 'send'), receive: await directionKeys(this.policy, this.nonce, nonce, 'receive') });
      for (const old of [...this.keys.keys()].slice(0, -2)) this.keys.delete(old);
    }
    this.channel = channel; this.channelToken = token; return life;
  }
  message(type, body) { const w = new Writer().node(`i=${type}`).node(this.token).date().u32(this.request).u32(0).str(null).u32(15000).node('i=0').u8(0); body(w); return w.done(); }
  call(type, body) { const id = ++this.request; return this.wait(id, () => this.transmit('MSG', id, this.message(type, body))); }
  /** Sends one message: at once when it stays plain, else one after the other, as each has to be sealed. */
  transmit(kind, id, body) {
    const numbered = () => new Writer().u32(++this.sequence).u32(id).raw(body).done(); const channel = () => new Writer().u32(this.channel ?? 0);
    if (!this.policy) { this.frame(kind, concat(kind === 'OPN' ? channel().str(POLICY_NONE).bytes(null).bytes(null).done() : channel().u32(this.channelToken).done(), numbered())); return; }
    this.out = this.out.then(async () => {
      if (this.closed) return;
      const bytes = kind === 'OPN' ? await sealOpen(this.policy, this.identity, this.server, channel().str(this.policyUri).bytes(this.identity.der).bytes(await thumbprint(this.server.der)).done(), numbered())
        : await seal(kind, this.mode, this.keys.get(this.channelToken).send, channel().u32(this.channelToken).done(), numbered());
      if (!this.closed) this.pipe.send(bytes);
    }).catch((error) => this.end(error));
  }
  frame(kind, body) { const w = new Writer().raw(utf8.encode(`${kind}F`)).u32(body.length + 8); const out = new Uint8Array(body.length + 8); out.set(w.done()); out.set(body, 8); this.pipe.send(out); }
  wait(id, send) {
    if (this.ended) return Promise.reject(new Error('closed'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('no answer from the server')); }, 10000);
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      try { send(); } catch (error) { this.pending.delete(id); clearTimeout(timer); reject(error); }
    });
  }
  settle(id, make) { const p = this.pending.get(id); if (!p) return; this.pending.delete(id); try { p.resolve(make()); } catch (error) { p.reject(error); } }
  data(bytes) {
    const all = new Uint8Array(this.rest.length + bytes.length); all.set(this.rest); all.set(bytes, this.rest.length); let at = 0;
    while (all.length - at >= 8) {
      const size = new DataView(all.buffer, at + 4, 4).getUint32(0, true);
      if (size < 8 || size > 5e7) throw new Error('not an OPC UA server');
      if (all.length - at < size) break;
      this.packet(text.decode(all.subarray(at, at + 3)), String.fromCharCode(all[at + 3]), all.slice(at, at + size)); at += size;
    }
    this.rest = all.slice(at);
  }
  packet(kind, last, packet) {
    const r = new Reader(packet); r.at = 8;
    if (kind === 'ACK') { this.settle(0, () => r); return; }
    if (kind === 'ERR') { const status = r.u32(); throw new Error(statusText(status)); }
    if (kind !== 'OPN' && kind !== 'MSG') return;
    r.u32(); let token = 0;
    if (kind === 'OPN') { const policy = r.str(); const cert = r.bytes(); r.bytes(); if (this.policy && (policy !== this.policyUri || !cert || !same(readCertificate(cert).der, this.server.der))) throw new Error('live.badSignature'); } else token = r.u32();
    const head = r.at - 8;
    if (!this.policy) { this.plain(kind, last, packet.subarray(r.at)); return; }
    this.in = this.in.then(async () => {
      if (this.ended) return;
      let body;
      if (kind === 'OPN') body = await unsealOpen(this.policy, this.identity, this.server, packet, head);
      else { const keys = this.keys.get(token); if (!keys) throw new Error('live.badSignature'); body = await unseal(this.mode, keys.receive, packet, head); }
      // Every message has the next number: none may be missing, doubled or out of order.
      const n = new Reader(body).u32(); if (this.heard != null && n !== this.heard + 1 && !(this.heard > 4294966270 && n < 1024)) throw new Error('live.badSignature');
      this.heard = n; await this.plain(kind, last, body);
    }).catch((error) => this.end(error));
  }
  /** A piece of an answer, readable: number, request, content. */
  plain(kind, last, body) {
    const r = new Reader(body); r.u32(); const id = r.u32(); const part = body.subarray(r.at);
    if (last === 'A') { this.chunks.delete(id); this.settle(id, () => { throw new Error('the server gave up the answer'); }); return undefined; }
    const parts = this.chunks.get(id) ?? []; parts.push(part);
    if (last === 'C') { this.chunks.set(id, parts); return undefined; }
    this.chunks.delete(id);
    const whole = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { whole.set(p, o); o += p.length; }
    const answer = () => { const q = new Reader(whole); q.node(); q.answer(); return q; };
    if (kind === 'OPN') { let work; this.settle(id, () => { work = this.granted(answer()); return work; }); return work?.catch(() => {}); }
    this.settle(id, answer); return undefined;
  }
  end(error = null) {
    if (this.ended) return;
    if (!error && this.channel) { try { this.transmit('MSG', ++this.request, this.message(473, (w) => w.u8(1))); } catch { /* already closed */ } }
    this.ended = true; clearTimeout(this.renewal);
    for (const p of this.pending.values()) p.reject(error ?? new Error('closed'));
    this.pending.clear();
    const pipe = this.pipe; if (pipe) { pipe.onData = null; pipe.onClose = null; const close = () => { this.closed = true; pipe.close(); }; if (this.policy && !error) this.out.then(close); else close(); }
    this.onClose?.(error);
  }
}
