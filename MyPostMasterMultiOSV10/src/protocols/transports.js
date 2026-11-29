// Transports used by the protocol clients (mqtt.js, socketio.js, grpc.js, SSE/graphql over http).
//
//   desktopTransports({ invoke, listen })  — the Rust engine (dev/ENGINE-API.md: ws_*, sock_*, grpc_*, http_send)
//   webTransports()                        — browser WebSocket / fetch (no raw sockets, no native gRPC, no custom WS headers)
//   Node tests                             — test/servers/node-transports.mjs (ws, net/tls, http2), same interfaces
//
// Every connection object holds its events until the macrotask after `connect`/`open` resolved, so listeners
// attached right after `await` never miss the first message (Socket.IO / MQTT servers talk immediately).

import { Emitter, fromBase64, nextId, toBase64, toBytes, toError } from './bytes.js';

/**
 * @typedef {[string, string][] | { key: string, value: string, disabled?: boolean }[] | Record<string, string>} HeaderList
 *
 * @typedef {object} WsConn
 * @property {(kind: 'text'|'binary', data: string|Uint8Array) => Promise<void>} send
 * @property {(data?: Uint8Array) => Promise<void>} ping
 * @property {(code?: number, reason?: string) => Promise<void>} close
 * @property {(type: 'text'|'binary'|'close'|'error'|'ping'|'pong', fn: Function) => () => void} on
 *   text → fn(string); binary/ping/pong → fn(Uint8Array); close → fn({ code, reason }); error → fn(Error)
 * @property {string|null} protocol  negotiated subprotocol
 * @property {{ status?: number, headers?: [string,string][], protocol?: string|null, extensions?: string|null }} handshake
 *
 * @typedef {object} WsTransport
 * @property {(url: string, opts?: { headers?: HeaderList, protocols?: string[], options?: object }) => Promise<WsConn>} connect
 * @property {{ customHeaders: boolean, ping: boolean, anyCloseCode: boolean }} capabilities
 *
 * @typedef {object} SocketConn
 * @property {(data: Uint8Array) => Promise<void>} write
 * @property {() => Promise<void>} close
 * @property {(type: 'data'|'close'|'error', fn: Function) => () => void} on   data → fn(Uint8Array)
 * @property {object} [info]  remoteAddress, localAddress, tls
 *
 * @typedef {object} SocketTransport
 * @property {(opts: { host: string, port: number, tls?: boolean, options?: object }) => Promise<SocketConn>} open
 *
 * @typedef {object} GrpcCall
 * @property {(message: Uint8Array) => Promise<void>} send   one protobuf message (the transport frames it)
 * @property {() => Promise<void>} end                       half-close
 * @property {() => Promise<void>} cancel
 * @property {(type: 'headers'|'message'|'end'|'error', fn: Function) => () => void} on
 *   headers → fn([[k,v]]); message → fn(Uint8Array); end → fn({ status, message, trailers }); error → fn(Error)
 *
 * @typedef {object} GrpcTransport
 * @property {(opts: { url: string, path: string, metadata?: HeaderList, options?: object }) => Promise<GrpcCall>} open
 *   url 'http://host:port' (h2c) or 'https://host:port'
 *
 * @typedef {object} HttpResult
 * @property {number} status
 * @property {string} statusText
 * @property {[string,string][]} headers
 * @property {Uint8Array} body
 *
 * @typedef {object} HttpTransport
 * @property {(req: { method?: string, url: string, headers?: HeaderList, body?: string|Uint8Array|null,
 *   options?: object, onChunk?: (chunk: Uint8Array) => void, signal?: AbortSignal }) => Promise<HttpResult>} request
 *   With onChunk the body is streamed (and HttpResult.body may be empty).
 *
 * @typedef {{ ws?: WsTransport, socket?: SocketTransport, grpc?: GrpcTransport, http?: HttpTransport }} Transports
 */

/** Any header list form → [[k, v]] (disabled entries dropped). */
export function headerPairs(list) {
  if (!list) return [];
  if (Array.isArray(list)) {
    return list.flatMap((h) => {
      if (Array.isArray(h)) return [[String(h[0]), String(h[1] ?? '')]];
      if (h && !h.disabled && h.key) return [[String(h.key), String(h.value ?? '')]];
      return [];
    });
  }
  return Object.entries(list).map(([k, v]) => [k, String(v)]);
}

// ───────────────────────── desktop (Tauri engine)

/**
 * @param {{ invoke?: Function, listen?: Function }} [api]  defaults to @tauri-apps/api core.invoke / event.listen
 * @returns {Transports}
 */
export function desktopTransports(api = {}) {
  let ready = null;
  const tauri = () => (ready ??= (async () => {
    if (api.invoke && api.listen) return api;
    const [{ invoke }, { listen }] = await Promise.all([import('@tauri-apps/api/core'), import('@tauri-apps/api/event')]);
    return { invoke: api.invoke ?? invoke, listen: api.listen ?? listen };
  })());
  const call = async (name, args) => { const { invoke } = await tauri(); try { return await invoke(name, args); } catch (err) { throw toError(err); } };

  /** listen to `event`, only payloads with our id; returns unlisten */
  async function subscribe(event, id, fn, key = 'id') {
    const { listen } = await tauri();
    return listen(event, (e) => { if (e?.payload?.[key] === id) fn(e.payload); });
  }

  const ws = {
    capabilities: { customHeaders: true, ping: true, anyCloseCode: true },
    async connect(url, { headers, protocols = [], options = {} } = {}) {
      const id = nextId('ws');
      const em = new Emitter({ hold: true });
      const unlisten = await subscribe('ws-event', id, (p) => {
        switch (p.type) {
          case 'text': em.emit('text', p.data ?? ''); break;
          case 'binary': case 'ping': case 'pong': em.emit(p.type, fromBase64(p.data ?? '')); break;
          case 'error': em.emit('error', toError(p.error)); break;
          case 'close': em.emit('close', { code: p.code ?? 1006, reason: p.reason ?? '' }); unlisten(); break;
          default: break;
        }
      });
      let hs;
      try { hs = await call('ws_connect', { id, url, headers: headerPairs(headers), protocols, options }); } catch (err) { unlisten(); throw err; }
      em.releaseSoon();
      return {
        protocol: hs?.protocol ?? null, handshake: hs ?? {},
        send: (kind, data) => call('ws_send', { id, kind, data: kind === 'text' ? String(data) : toBase64(toBytes(data)) }),
        ping: (data) => call('ws_send', { id, kind: 'ping', data: toBase64(toBytes(data)) }),
        close: (code = 1000, reason = '') => call('ws_close', { id, code, reason }),
        on: (type, fn) => em.on(type, fn),
      };
    },
  };

  const socket = {
    async open({ host, port, tls = false, options = {} }) {
      const id = nextId('sock');
      const em = new Emitter({ hold: true });
      const unlisten = await subscribe('sock-event', id, (p) => {
        if (p.type === 'data') em.emit('data', fromBase64(p.data ?? ''));
        else if (p.type === 'error') em.emit('error', toError(p.error));
        else if (p.type === 'close') { em.emit('close', {}); unlisten(); }
      });
      let info;
      try { info = await call('sock_open', { id, host, port: Number(port), tls: Boolean(tls), options }); } catch (err) { unlisten(); throw err; }
      em.releaseSoon();
      return {
        info,
        write: (data) => call('sock_write', { id, data: toBase64(toBytes(data)) }),
        close: () => call('sock_close', { id }),
        on: (type, fn) => em.on(type, fn),
      };
    },
  };

  const grpc = {
    async open({ url, path, metadata, options = {} }) {
      const id = nextId('grpc');
      const em = new Emitter({ hold: true });
      const unlisten = await subscribe('grpc-event', id, (p) => {
        if (p.type === 'headers') em.emit('headers', p.headers ?? []);
        else if (p.type === 'message') em.emit('message', fromBase64(p.data ?? ''));
        else if (p.type === 'end') { em.emit('end', { status: p.status ?? 2, message: p.message ?? '', trailers: p.trailers ?? [] }); unlisten(); }
        else if (p.type === 'error') { em.emit('error', toError(p.error)); unlisten(); }
      });
      try { await call('grpc_open', { id, url, path, metadata: headerPairs(metadata), options }); } catch (err) { unlisten(); throw err; }
      em.releaseSoon();
      return {
        send: (data) => call('grpc_send', { id, data: toBase64(toBytes(data)) }),
        end: () => call('grpc_end', { id }),
        cancel: () => call('grpc_cancel', { id }),
        on: (type, fn) => em.on(type, fn),
      };
    },
  };

  const http = {
    async request({ method = 'GET', url, headers, body = null, options = {}, onChunk, signal }) {
      const id = nextId('http');
      let unlisten = null;
      if (onChunk) unlisten = await subscribe('http-chunk', id, (p) => onChunk(fromBase64(p.data ?? '')));
      const onAbort = () => { call('http_cancel', { id }).catch(() => {}); };
      signal?.addEventListener?.('abort', onAbort);
      const reqBody = body == null ? null : typeof body === 'string' ? { kind: 'text', text: body } : { kind: 'base64', data: toBase64(body) };
      try {
        const res = await call('http_send', { req: { id, method, url, headers: headerPairs(headers), body: reqBody, options: { ...options, stream: Boolean(onChunk) } } });
        return { ...res, status: res.status, statusText: res.statusText, headers: res.headers ?? [], body: fromBase64(res.body ?? '') };
      } finally { unlisten?.(); signal?.removeEventListener?.('abort', onAbort); }
    },
  };

  return { ws, socket, grpc, http };
}

// ───────────────────────── web (browser APIs; also usable in Node 22 where WebSocket/fetch are global)

/** @returns {Transports} socket and grpc are absent (use grpc-web through http). */
export function webTransports({ WebSocketImpl = globalThis.WebSocket, fetchImpl = globalThis.fetch } = {}) {
  const ws = {
    capabilities: { customHeaders: false, ping: false, anyCloseCode: false },
    connect(url, { protocols = [] } = {}) {
      return new Promise((resolve, reject) => {
        let sock;
        try { sock = protocols.length ? new WebSocketImpl(url, protocols) : new WebSocketImpl(url); } catch (err) { reject(toError(err)); return; }
        sock.binaryType = 'arraybuffer';
        const em = new Emitter({ hold: true });
        let opened = false;
        sock.onopen = () => {
          opened = true;
          em.releaseSoon();
          resolve({
            protocol: sock.protocol || null, handshake: { protocol: sock.protocol || null, extensions: sock.extensions || null },
            send: async (kind, data) => { sock.send(kind === 'text' ? String(data) : toBytes(data)); },
            ping: async () => { throw new Error('EINVAL: the browser WebSocket cannot send pings'); },
            close: async (code = 1000, reason = '') => { sock.close(code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000, reason); },
            on: (type, fn) => em.on(type, fn),
          });
        };
        sock.onmessage = (e) => { if (typeof e.data === 'string') em.emit('text', e.data); else em.emit('binary', toBytes(e.data)); };
        sock.onerror = () => { if (!opened) reject(new Error(`ECONNREFUSED: WebSocket connection to ${url} failed`)); else em.emit('error', new Error('EIO: WebSocket error')); };
        sock.onclose = (e) => { if (!opened) { reject(new Error(`ECONNREFUSED: WebSocket closed during the handshake (${e.code})`)); return; } em.emit('close', { code: e.code, reason: e.reason }); };
      });
    },
  };

  const http = {
    async request({ method = 'GET', url, headers, body = null, onChunk, signal }) {
      let res;
      try { res = await fetchImpl(url, { method, headers: headerPairs(headers), body: body == null || method === 'GET' || method === 'HEAD' ? undefined : body, signal }); } catch (err) { throw toError(err); }
      const hdrs = [...res.headers.entries()];
      if (onChunk && res.body?.getReader) {
        const reader = res.body.getReader();
        for (;;) { const { value, done } = await reader.read(); if (done) break; onChunk(toBytes(value)); }
        return { status: res.status, statusText: res.statusText, headers: hdrs, body: new Uint8Array(0) };
      }
      return { status: res.status, statusText: res.statusText, headers: hdrs, body: new Uint8Array(await res.arrayBuffer()) };
    },
  };

  return { ws, http };
}
