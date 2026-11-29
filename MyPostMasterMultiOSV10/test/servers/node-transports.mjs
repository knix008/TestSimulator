// Node 22 implementations of the src/protocols/transports.js interfaces (ws, socket, grpc, http) for the tests.
// Every connection is tracked; closeAll() ends whatever a test left open so node --test exits cleanly.
import http2 from 'node:http2';
import net from 'node:net';
import tls from 'node:tls';
import WebSocket from 'ws';
import { Emitter } from '../../src/protocols/bytes.js';
import { headerPairs, webTransports } from '../../src/protocols/transports.js';

const open = new Set();
const track = (closer) => { open.add(closer); return () => open.delete(closer); };
export async function closeAll() { for (const c of [...open]) { try { await c(); } catch { /* ignore */ } } open.clear(); }

const u8 = (b) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength);

export const ws = {
  capabilities: { customHeaders: true, ping: true, anyCloseCode: true },
  connect(url, { headers, protocols = [], options = {} } = {}) {
    return new Promise((resolve, reject) => {
      const sock = new WebSocket(url, protocols, { headers: Object.fromEntries(headerPairs(headers)), rejectUnauthorized: options.verifyTls !== false, handshakeTimeout: options.timeoutMs ?? 10000 });
      const em = new Emitter({ hold: true });
      const untrack = track(() => new Promise((r) => { if (sock.readyState === WebSocket.CLOSED) r(); else { sock.once('close', r); sock.terminate(); } }));
      let status = 0, resHeaders = [];
      sock.on('upgrade', (res) => { status = res.statusCode; resHeaders = Object.entries(res.headers).map(([k, v]) => [k, String(v)]); });
      let opened = false;
      sock.on('open', () => {
        opened = true;
        em.releaseSoon();
        resolve({
          protocol: sock.protocol || null, handshake: { status, headers: resHeaders, protocol: sock.protocol || null, extensions: sock.extensions || null },
          send: (kind, data) => new Promise((r, j) => sock.send(kind === 'text' ? String(data) : data, { binary: kind !== 'text' }, (e) => (e ? j(e) : r()))),
          ping: async (data) => sock.ping(data ?? Buffer.alloc(0)),
          close: async (code = 1000, reason = '') => { if (sock.readyState === WebSocket.OPEN) sock.close(code, reason); },
          on: (type, fn) => em.on(type, fn),
        });
      });
      sock.on('message', (data, isBinary) => { if (isBinary) em.emit('binary', u8(Buffer.isBuffer(data) ? data : Buffer.concat([].concat(data)))); else em.emit('text', data.toString('utf8')); });
      sock.on('ping', (d) => em.emit('ping', u8(d)));
      sock.on('pong', (d) => em.emit('pong', u8(d)));
      sock.on('error', (err) => { if (!opened) reject(err); else em.emit('error', err); });
      sock.on('close', (code, reason) => { untrack(); if (!opened) { reject(new Error(`ECONNREFUSED: closed during the handshake (${code})`)); return; } em.emit('close', { code, reason: reason.toString() }); });
    });
  },
};

export const socket = {
  open({ host, port, tls: useTls = false, options = {} }) {
    return new Promise((resolve, reject) => {
      const s = useTls ? tls.connect({ host, port, rejectUnauthorized: options.verifyTls !== false, servername: options.serverName }) : net.connect({ host, port });
      const em = new Emitter({ hold: true });
      const untrack = track(() => new Promise((r) => { if (s.destroyed) r(); else { s.once('close', r); s.destroy(); } }));
      s.once(useTls ? 'secureConnect' : 'connect', () => {
        em.releaseSoon();
        resolve({
          info: { remoteAddress: `${s.remoteAddress}:${s.remotePort}`, localAddress: `${s.localAddress}:${s.localPort}`, tls: null },
          write: (data) => new Promise((r, j) => s.write(data, (e) => (e ? j(e) : r()))),
          close: async () => { s.end(); setTimeout(() => s.destroy(), 200).unref(); },
          on: (type, fn) => em.on(type, fn),
        });
      });
      s.on('data', (d) => em.emit('data', u8(d)));
      s.on('error', (err) => { if (s.connecting) reject(err); else em.emit('error', err); });
      s.on('close', () => { untrack(); em.emit('close', {}); });
    });
  },
};

/** gRPC over node:http2, one session per call (closed at the end). */
export const grpc = {
  open({ url, path, metadata, options = {} }) {
    return new Promise((resolve, reject) => {
      const session = http2.connect(url, { rejectUnauthorized: options.verifyTls !== false });
      const em = new Emitter({ hold: true });
      let finished = false;
      const finish = (type, value) => { if (finished) return; finished = true; em.emit(type, value); session.close(); };
      const untrack = track(() => new Promise((r) => { session.destroy(); r(); }));
      session.on('close', untrack);
      session.on('error', (err) => { if (!finished) { finish('error', err); reject(err); } });
      const headers = { ':method': 'POST', ':path': path, 'content-type': 'application/grpc', te: 'trailers' };
      for (const [k, v] of headerPairs(metadata)) headers[k.toLowerCase()] = v;
      if (options.timeoutMs) headers['grpc-timeout'] = `${Math.ceil(options.timeoutMs)}m`;
      const req = session.request(headers, { endStream: false });
      let buf = Buffer.alloc(0);
      req.on('response', (h) => {
        const pairs = Object.entries(h).filter(([k]) => !k.startsWith(':')).map(([k, v]) => [k, String(v)]);
        if (h['grpc-status'] !== undefined) { em.emit('headers', pairs); finish('end', { status: Number(h['grpc-status']), message: decodeURIComponent(String(h['grpc-message'] ?? '')), trailers: pairs }); return; }
        if (Number(h[':status']) !== 200) { em.emit('headers', pairs); finish('end', { status: 2, message: `HTTP ${h[':status']}`, trailers: pairs }); return; }
        em.emit('headers', pairs);
      });
      req.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 5) {
          const n = buf.readUInt32BE(1);
          if (buf.length < 5 + n) break;
          em.emit('message', u8(Buffer.from(buf.subarray(5, 5 + n))));
          buf = buf.subarray(5 + n);
        }
      });
      req.on('trailers', (t) => {
        const pairs = Object.entries(t).map(([k, v]) => [k, String(v)]);
        finish('end', { status: Number(t['grpc-status'] ?? 2), message: decodeURIComponent(String(t['grpc-message'] ?? '')), trailers: pairs });
      });
      req.on('close', () => { if (!finished) finish(req.rstCode === http2.constants.NGHTTP2_CANCEL ? 'end' : 'error', req.rstCode === http2.constants.NGHTTP2_CANCEL ? { status: 1, message: 'Cancelled', trailers: [] } : new Error(`ECONNRESET: stream closed (${req.rstCode})`)); });
      req.on('error', (err) => { if (!finished) finish('error', err); });
      session.once('connect', () => {
        em.releaseSoon();
        resolve({
          send: (data) => new Promise((r, j) => { const frame = Buffer.alloc(5 + data.length); frame.writeUInt32BE(data.length, 1); Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(frame, 5); req.write(frame, (e) => (e ? j(e) : r())); }),
          end: async () => { req.end(); },
          cancel: async () => { req.close(http2.constants.NGHTTP2_CANCEL); },
          on: (type, fn) => em.on(type, fn),
        });
      });
    });
  },
};

export const http = webTransports().http;

export const nodeTransports = { ws, socket, grpc, http };
export default nodeTransports;
