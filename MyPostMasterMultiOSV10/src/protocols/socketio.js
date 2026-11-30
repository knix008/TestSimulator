// Socket.IO client over the WebSocket transport (transports.js):
//   Engine.IO v3 (Socket.IO 2.x: client sends pings) and v4 (Socket.IO 3.x/4.x: server sends pings),
//   Socket.IO protocol 4 (v2) and 5 (v3/v4): namespaces, auth payload (v3+), events with any arguments, acks both
//   ways, binary attachments (placeholders + binary frames), connect errors, disconnect.
// HTTP long-polling is not implemented: the client connects with transport=websocket directly (servers allow it).
import { Emitter, toBytes } from './bytes.js';

export const ENGINE_TYPES = ['open', 'close', 'ping', 'pong', 'message', 'upgrade', 'noop'];
export const PACKET_TYPES = ['CONNECT', 'DISCONNECT', 'EVENT', 'ACK', 'CONNECT_ERROR', 'BINARY_EVENT', 'BINARY_ACK'];

/** Socket.IO library version → Engine.IO protocol */
export const engineVersion = (version) => (Number(version) === 2 ? 3 : 4);

const isBinary = (v) => v instanceof Uint8Array || v instanceof ArrayBuffer || ArrayBuffer.isView(v);

/** Replace binary values by placeholders. @returns {{ data: any, attachments: Uint8Array[] }} */
export function deconstruct(data) {
  const attachments = [];
  const walk = (v) => {
    if (isBinary(v)) { attachments.push(toBytes(v)); return { _placeholder: true, num: attachments.length - 1 }; }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object' && !(v instanceof Date)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return { data: walk(data), attachments };
}
/** Put attachments back in place of the placeholders. */
export function reconstruct(data, attachments) {
  const walk = (v) => {
    if (v && typeof v === 'object' && v._placeholder === true && typeof v.num === 'number') return attachments[v.num];
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(data);
}
const hasBinary = (v) => isBinary(v) || (Array.isArray(v) ? v.some(hasBinary) : v && typeof v === 'object' ? Object.values(v).some(hasBinary) : false);

/**
 * Encode a Socket.IO packet as the text part (attachments go in separate binary frames).
 * @param {{ type: number, nsp?: string, id?: number, data?: any, attachments?: number }} p
 */
export function encodeSocketPacket(p) {
  let s = String(p.type);
  if ((p.type === 5 || p.type === 6)) s += `${p.attachments ?? 0}-`;
  if (p.nsp && p.nsp !== '/') s += `${p.nsp},`;
  if (p.id != null) s += String(p.id);
  if (p.data !== undefined) s += JSON.stringify(p.data);
  return s;
}

/** @returns {{ type: number, typeName: string, nsp: string, id?: number, data?: any, attachments: number }} */
export function decodeSocketPacket(text) {
  const str = String(text);
  const type = Number(str[0]);
  if (!(type >= 0 && type <= 6)) throw new Error(`invalid Socket.IO packet: ${str.slice(0, 40)}`);
  let i = 1;
  let attachments = 0;
  if (type === 5 || type === 6) {
    const dash = str.indexOf('-', i);
    attachments = Number(str.slice(i, dash));
    if (dash < 0 || !Number.isInteger(attachments)) throw new Error('invalid attachments count');
    i = dash + 1;
  }
  let nsp = '/';
  if (str[i] === '/') {
    const comma = str.indexOf(',', i);
    const end = comma < 0 ? str.length : comma;
    nsp = str.slice(i, end);
    i = comma < 0 ? end : end + 1;
  }
  let id;
  const digits = /^\d+/.exec(str.slice(i));
  if (digits && i < str.length) { id = Number(digits[0]); i += digits[0].length; }
  let data;
  if (i < str.length) { try { data = JSON.parse(str.slice(i)); } catch { throw new Error('invalid Socket.IO payload JSON'); } }
  return { type, typeName: PACKET_TYPES[type], nsp, id, data, attachments };
}

/** http(s)/ws(s) URL + path → { wsUrl, nsp } (a URL path other than "/" is the namespace, like socket.io-client). */
export function socketIoUrl(url, { path = '/socket.io', version = 4, query = {} } = {}) {
  const u = new URL(/^[a-z]+:\/\//i.test(url) ? url : `http://${url}`);
  const scheme = u.protocol === 'https:' || u.protocol === 'wss:' ? 'wss' : 'ws';
  const nsp = u.pathname && u.pathname !== '/' ? decodeURIComponent(u.pathname.replace(/\/+$/, '')) : '/';
  const params = new URLSearchParams(u.search);
  for (const [k, v] of Object.entries(query ?? {})) params.set(k, String(v));
  params.set('EIO', String(engineVersion(version)));
  params.set('transport', 'websocket');
  const p = `/${String(path || '/socket.io').replace(/^\/+|\/+$/g, '')}/`;
  return { wsUrl: `${scheme}://${u.host}${p}?${params}`, nsp, query: Object.fromEntries(new URLSearchParams(u.search)) };
}

/**
 * Events: 'open' (engine handshake), 'connect' ({ nsp, sid, data }), 'connect_error' ({ nsp, message, data }),
 * 'event' ({ nsp, event, args, id, ack: ((...args) => Promise) | null }), 'ack' ({ nsp, id, args }),
 * 'disconnect' ({ nsp, reason }), 'packet' ({ dir: 'in'|'out', engine: string, raw: string|Uint8Array, packet?, at }),
 * 'close' ({ reason, code }), 'error' (Error).
 */
export class SocketIOClient extends Emitter {
  /**
   * @param {object} opts
   * @param {string} opts.url   http(s):// or ws(s):// (+ /namespace)
   * @param {string} [opts.path='/socket.io']
   * @param {2|3|4} [opts.version=4]
   * @param {object} [opts.query]
   * @param {any} [opts.headers]  handshake headers (desktop / Node only)
   * @param {object|string} [opts.auth]  CONNECT payload (v3+); JSON text accepted
   * @param {number} [opts.timeoutMs=10000]  connect / ack timeout
   * @param {object} [opts.options] transport options (TLS, proxy)
   */
  constructor(opts = {}) {
    super();
    this.opts = { path: '/socket.io', version: 4, timeoutMs: 10000, ...opts };
    this.version = Number(this.opts.version) || 4;
    this.eio = engineVersion(this.version);
    this.namespaces = new Map(); // nsp → { connected, sid }
    this._ackId = 0;
    this._acks = new Map();      // `${nsp}#${id}` → { resolve, reject, timer }
    this._waiters = new Map();   // nsp → { resolve, reject }
    this._binary = null;         // packet waiting for attachments
    this._conn = null;
    this.handshake = null;
  }

  get connected() { return this.namespaces.get('/')?.connected || [...this.namespaces.values()].some((n) => n.connected); }

  /**
   * Connect the engine and the namespace of the URL (default "/").
   * @param {import('./transports.js').Transports} transports  uses transports.ws
   * @returns {Promise<{ nsp: string, sid: string|undefined }>}
   */
  async connect(transports) {
    if (!transports?.ws) throw new Error('EINVAL: no WebSocket transport');
    const { wsUrl, nsp } = socketIoUrl(this.opts.url, this.opts);
    this.url = wsUrl;
    const conn = await transports.ws.connect(wsUrl, { headers: this.opts.headers, protocols: [], options: this.opts.options });
    this._conn = conn;
    this._closed = false;
    const opened = new Promise((resolve, reject) => { this._openWait = { resolve, reject }; });
    const timer = setTimeout(() => this._openWait?.reject(new Error('ETIMEDOUT: no Engine.IO handshake')), this.opts.timeoutMs);
    conn.on('text', (t) => this._onText(t));
    conn.on('binary', (b) => this._onBinary(b));
    conn.on('close', (e) => this._onClose(`transport close (${e?.code ?? ''})`, e?.code));
    conn.on('error', (err) => this.emit('error', err));
    try { await opened; } finally { clearTimeout(timer); }
    return this.join(nsp, { auth: this.opts.auth });
  }

  /**
   * Connect a namespace (also used for "/").
   * @returns {Promise<{ nsp: string, sid: string|undefined }>} rejects with the CONNECT_ERROR message
   */
  join(nsp = '/', { auth } = {}) {
    nsp = nsp.startsWith('/') ? nsp : `/${nsp}`;
    const state = this.namespaces.get(nsp);
    if (state?.connected) return Promise.resolve({ nsp, sid: state.sid });
    const p = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this._waiters.delete(nsp); reject(new Error(`ETIMEDOUT: namespace ${nsp} did not connect`)); }, this.opts.timeoutMs);
      this._waiters.set(nsp, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    });
    if (this.eio === 4) {
      let data = typeof auth === 'string' ? (auth.trim() ? JSON.parse(auth) : undefined) : auth;
      if (data !== undefined && (data === null || typeof data !== 'object')) throw new Error('auth must be a JSON object');
      this._sendPacket({ type: 0, nsp, data });
    } else if (nsp !== '/') {
      const q = new URLSearchParams(this.opts.query ?? {}).toString();
      this._sendPacket({ type: 0, nsp: q ? `${nsp}?${q}` : nsp });
    } else if (state?.connected === false && state.seen) {
      this._sendPacket({ type: 0, nsp: '/' });
    }
    return p;
  }

  _rawSend(kind, data, packet) {
    if (!this._conn) throw new Error('not connected');
    this.emit('packet', { dir: 'out', engine: kind === 'text' ? ENGINE_TYPES[Number(String(data)[0])] : 'binary', raw: data, packet, at: Date.now() });
    return this._conn.send(kind, data).catch((err) => this.emit('error', err));
  }

  _sendPacket(p) {
    const { data, attachments } = p.data !== undefined && hasBinary(p.data) ? deconstruct(p.data) : { data: p.data, attachments: [] };
    const packet = { ...p, data };
    if (attachments.length) { packet.type = p.type === 3 ? 6 : 5; packet.attachments = attachments.length; }
    this._rawSend('text', `4${encodeSocketPacket(packet)}`, packet);
    for (const a of attachments) this._rawSend('binary', this.eio === 3 ? concatByte(4, a) : a);
  }

  _onText(text) {
    const type = Number(text[0]);
    const body = text.slice(1);
    let decoded;
    try {
      if (type === 4) decoded = decodeSocketPacket(body);
    } catch (err) { this.emit('error', err); }
    this.emit('packet', { dir: 'in', engine: ENGINE_TYPES[type] ?? '?', raw: text, packet: decoded, at: Date.now() });
    switch (type) {
      case 0: {
        try { this.handshake = JSON.parse(body); } catch { this.handshake = {}; }
        this._startHeartbeat();
        this.emit('open', this.handshake);
        this._openWait?.resolve(this.handshake); this._openWait = null;
        break;
      }
      case 1: this._onClose('server close'); break;
      case 2: this._lastPing = Date.now(); if (this.eio === 4) this._rawSend('text', `3${body}`); break;
      case 3: this._pongAt = Date.now(); this._pingOutstanding = false; break;
      case 4: if (decoded) this._onPacket(decoded); break;
      default: break;
    }
  }

  _onBinary(bytes) {
    let b = toBytes(bytes);
    if (this.eio === 3 && b[0] === 4) b = b.subarray(1);
    this.emit('packet', { dir: 'in', engine: 'binary', raw: b, at: Date.now() });
    const w = this._binary;
    if (!w) return;
    w.buffers.push(b);
    if (w.buffers.length >= w.packet.attachments) {
      this._binary = null;
      this._onPacket({ ...w.packet, data: reconstruct(w.packet.data, w.buffers), attachments: 0 }, true);
    }
  }

  _onPacket(p, complete = false) {
    if (!complete && p.attachments > 0) { this._binary = { packet: p, buffers: [] }; return; }
    const nsp = p.nsp.split('?')[0];
    switch (p.type) {
      case 0: {
        const sid = p.data?.sid;
        this.namespaces.set(nsp, { connected: true, sid, seen: true });
        this.emit('connect', { nsp, sid, data: p.data });
        this._waiters.get(nsp)?.resolve({ nsp, sid }); this._waiters.delete(nsp);
        break;
      }
      case 1:
        this.namespaces.set(nsp, { connected: false, seen: true });
        this.emit('disconnect', { nsp, reason: 'io server disconnect' });
        break;
      case 4: {
        // v3+: { message, data }; v2 (protocol 4): the error's data itself (string or object)
        const v2 = this.eio === 3;
        const message = typeof p.data === 'string' ? p.data : !v2 && p.data?.message ? p.data.message : JSON.stringify(p.data ?? 'connect error');
        const data = v2 ? p.data : p.data?.data;
        this.namespaces.set(nsp, { connected: false, seen: true });
        const err = Object.assign(new Error(message), { data, nsp });
        this.emit('connect_error', { nsp, message, data });
        this._waiters.get(nsp)?.reject(err); this._waiters.delete(nsp);
        break;
      }
      case 2: case 5: {
        const [event, ...args] = Array.isArray(p.data) ? p.data : [p.data];
        const ack = p.id != null ? (...ackArgs) => this._sendPacket({ type: 3, nsp, id: p.id, data: ackArgs }) : null;
        this.emit('event', { nsp, event, args, id: p.id, ack, binary: p.type === 5 });
        break;
      }
      case 3: case 6: {
        const args = Array.isArray(p.data) ? p.data : [p.data];
        this.emit('ack', { nsp, id: p.id, args });
        const key = `${nsp}#${p.id}`;
        const w = this._acks.get(key);
        if (w) { this._acks.delete(key); clearTimeout(w.timer); w.resolve(args); }
        break;
      }
      default: break;
    }
  }

  /**
   * Emit an event. With `ack: true` resolves with the server's ack arguments (array).
   * @param {string} event
   * @param {any[]} [args]  JSON values; Uint8Array/ArrayBuffer anywhere become binary attachments
   * @param {{ nsp?: string, ack?: boolean, timeoutMs?: number }} [opts]
   * @returns {Promise<any[]|undefined>}
   */
  emitEvent(event, args = [], { nsp = '/', ack = false, timeoutMs = this.opts.timeoutMs } = {}) {
    const data = [event, ...[].concat(args)];
    if (!ack) { this._sendPacket({ type: 2, nsp, data }); return Promise.resolve(undefined); }
    const id = this._ackId++;
    const key = `${nsp}#${id}`;
    const p = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this._acks.delete(key); reject(new Error(`ETIMEDOUT: no ack for "${event}" (#${id})`)); }, timeoutMs);
      this._acks.set(key, { resolve, reject, timer });
    });
    this._sendPacket({ type: 2, nsp, id, data });
    return p;
  }

  /** emitEvent(event, args, { ack: true }) */
  emitWithAck(event, args = [], opts = {}) { return this.emitEvent(event, args, { ...opts, ack: true }); }

  /** Listen to one event name: fn(...args, ack|null) receives the event object as `this`. */
  onEvent(name, fn, { nsp } = {}) {
    return this.on('event', (e) => { if (e.event === name && (!nsp || e.nsp === nsp)) fn.call(e, ...e.args, e.ack); });
  }
  /** Every event: fn(event, ...args) */
  onAny(fn) { return this.on('event', (e) => fn.call(e, e.event, ...e.args)); }

  /** Leave a namespace (sends DISCONNECT); without nsp closes everything. */
  async disconnect(nsp) {
    if (nsp && nsp !== '/' && this.namespaces.get(nsp)?.connected) {
      this._sendPacket({ type: 1, nsp });
      this.namespaces.set(nsp, { connected: false, seen: true });
      this.emit('disconnect', { nsp, reason: 'io client disconnect' });
      return;
    }
    await this.close();
  }

  /** Disconnect every namespace and close the transport. */
  async close() {
    if (!this._conn) return;
    for (const [n, st] of this.namespaces) if (st.connected) { this._sendPacket({ type: 1, nsp: n }); this.emit('disconnect', { nsp: n, reason: 'io client disconnect' }); st.connected = false; }
    await this._rawSend('text', '1');
    const conn = this._conn;
    try { await conn.close(1000, ''); } catch { /* ignore */ }
    this._onClose('io client disconnect');
  }

  _startHeartbeat() {
    clearInterval(this._hb);
    const interval = Number(this.handshake?.pingInterval) || 25000;
    const timeout = Number(this.handshake?.pingTimeout) || 20000;
    this._lastPing = Date.now();
    if (this.eio === 3) {
      const ping = () => {
        if (this._pingOutstanding && Date.now() - this._pingSentAt > timeout) { this._onClose('ping timeout'); this._conn?.close(1000, '').catch(() => {}); return; }
        this._pingOutstanding = true; this._pingSentAt = Date.now(); this._rawSend('text', '2');
      };
      this._hb = setInterval(ping, interval);
    } else {
      this._hb = setInterval(() => { if (Date.now() - this._lastPing > interval + timeout) { this._onClose('ping timeout'); this._conn?.close(1000, '').catch(() => {}); } }, Math.min(1000, interval));
    }
    this._hb.unref?.();
  }

  _onClose(reason, code) {
    if (this._closed) return;
    this._closed = true;
    clearInterval(this._hb);
    this._openWait?.reject(new Error(`ECONNRESET: ${reason}`)); this._openWait = null;
    for (const [n, w] of this._waiters) w.reject(new Error(`ECONNRESET: ${reason} (namespace ${n})`));
    this._waiters.clear();
    for (const [, w] of this._acks) { clearTimeout(w.timer); w.reject(new Error(`ECONNRESET: ${reason}`)); }
    this._acks.clear();
    for (const [n, st] of this.namespaces) if (st.connected) { st.connected = false; this.emit('disconnect', { nsp: n, reason }); }
    this._conn = null;
    this.emit('close', { reason, code });
  }
}

function concatByte(b, bytes) { const out = new Uint8Array(bytes.length + 1); out[0] = b; out.set(bytes, 1); return out; }

/** Text of a log entry for the UI. */
export function describeSocketPacket(entry) {
  if (entry.engine === 'binary') return `binary ${entry.raw?.length ?? 0}B`;
  const p = entry.packet;
  if (!p) return `${entry.engine}${typeof entry.raw === 'string' && entry.raw.length > 1 ? ' ' + entry.raw.slice(1, 200) : ''}`;
  return `${p.typeName ?? PACKET_TYPES[p.type]} ${p.nsp}${p.id != null ? ` #${p.id}` : ''}${p.data !== undefined ? ' ' + JSON.stringify(p.data).slice(0, 200) : ''}`;
}

