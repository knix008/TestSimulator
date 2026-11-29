// HTTP test server modelled on postman-echo / httpbin, plus a WebSocket echo (/ws), a fake OAuth 2 server,
// GraphQL (/graphql) and a gRPC-Web proxy (POST application/grpc-web* → the gRPC test server).
import crypto from 'node:crypto';
import http from 'node:http';
import http2 from 'node:http2';
import zlib from 'node:zlib';
import { WebSocketServer } from 'ws';
import { createGraphql } from './graphql-schema.mjs';

export const HAWK_CREDENTIALS = { id: 'dh37fgj492je', key: 'werxhqb98rpaxn39848xrunpaw3489ruxnpa98w4rxn', algorithm: 'sha256' };
export const OAUTH1 = { consumerSecret: 'secret', tokenSecrets: ['', 'secret', 'tokensecret'] };
export const OAUTH2 = { clients: { client: 'secret', public: null }, users: { user: 'pass' } };

const enc3986 = (s) => encodeURIComponent(String(s)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

function readBody(req, limit = 50 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function queryObject(searchParams) {
  const out = {};
  for (const [k, v] of searchParams) { if (k in out) out[k] = [].concat(out[k], v); else out[k] = v; }
  return out;
}

/** multipart/form-data → { fields: [[name, value]], files: [{ name, filename, contentType, data }] } */
export function parseMultipart(body, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? '');
  if (!m) throw new Error('no boundary');
  const boundary = Buffer.from(`--${m[1] ?? m[2].trim()}`);
  const fields = [], files = [];
  let pos = body.indexOf(boundary);
  while (pos >= 0) {
    pos += boundary.length;
    if (body.subarray(pos, pos + 2).toString() === '--') break;
    if (body[pos] === 13 && body[pos + 1] === 10) pos += 2;
    const headerEnd = body.indexOf('\r\n\r\n', pos);
    if (headerEnd < 0) break;
    const headers = Object.fromEntries(body.subarray(pos, headerEnd).toString('utf8').split('\r\n').map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()]; }));
    const next = body.indexOf(boundary, headerEnd + 4);
    if (next < 0) break;
    const data = body.subarray(headerEnd + 4, next - 2);
    const disp = headers['content-disposition'] ?? '';
    const name = /\bname="([^"]*)"/i.exec(disp)?.[1] ?? '';
    const filename = /\bfilename="([^"]*)"/i.exec(disp)?.[1];
    if (filename !== undefined) files.push({ name, filename, contentType: headers['content-type'] ?? 'application/octet-stream', data: Buffer.from(data) });
    else fields.push([name, data.toString('utf8')]);
    pos = next;
  }
  return { fields, files };
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function makePng(w = 16, h = 16) {
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = x * 16; raw[o + 1] = y * 16; raw[o + 2] = 200; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function parseAuthParams(text) {
  const out = {};
  for (const m of String(text).matchAll(/([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g)) out[m[1]] = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : m[3];
  return out;
}

const digestHash = (alg, text) => crypto.createHash({ 'MD5': 'md5', 'SHA-256': 'sha256', 'SHA-512-256': 'sha512-256' }[alg.replace(/-sess$/i, '').toUpperCase()] ?? 'md5').update(text).digest('hex');

export async function startHttpServer({ host = '127.0.0.1', grpcAddress = null } = {}) {
  const gql = createGraphql();
  const nonces = new Set();
  const codes = new Map();     // code → { clientId, redirectUri, challenge, method, scope, used }
  const tokens = new Map();    // access token → { user, scope, clientId }
  const refresh = new Map();   // refresh token → { user, scope, clientId }
  const sockets = new Set();
  let base = '';

  const server = http.createServer(async (req, res) => {
    try { await handle(req, res); } catch (err) {
      if (!res.headersSent) send(res, 500, { error: String(err?.message ?? err) });
      else res.destroy();
    }
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });

  function send(res, status, body, headers = {}) {
    const isBuf = Buffer.isBuffer(body);
    const text = isBuf ? body : typeof body === 'string' ? body : JSON.stringify(body, null, 2);
    res.writeHead(status, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': '*', ...(isBuf || typeof body === 'string' ? {} : { 'Content-Type': 'application/json; charset=utf-8' }), ...headers });
    res.end(res.req.method === 'HEAD' || status === 204 || status === 304 ? undefined : text);
  }

  async function echo(req, url, extra = {}) {
    const body = await readBody(req);
    const ct = String(req.headers['content-type'] ?? '');
    let form = {}, files = {}, json = null, data = '';
    if (/multipart\/form-data/i.test(ct)) {
      const mp = parseMultipart(body, ct);
      for (const [k, v] of mp.fields) form[k] = k in form ? [].concat(form[k], v) : v;
      for (const f of mp.files) files[f.filename || f.name] = `data:${f.contentType};base64,${f.data.toString('base64')}`;
    } else if (/application\/x-www-form-urlencoded/i.test(ct)) {
      form = queryObject(new URLSearchParams(body.toString('utf8')));
    } else {
      data = body.toString('utf8');
      if (/json/i.test(ct) || /^\s*[[{]/.test(data)) { try { json = JSON.parse(data); } catch { json = null; } }
    }
    return { args: queryObject(url.searchParams), data, files, form, headers: { ...req.headers }, json, method: req.method, url: `${base}${req.url}`, origin: req.socket.remoteAddress, ...extra };
  }

  async function handle(req, res) {
    const url = new URL(req.url, base);
    const p = url.pathname.replace(/\/+$/, '') || '/';
    const q = url.searchParams;
    const method = req.method.toUpperCase();
    const ct = String(req.headers['content-type'] ?? '');

    if (method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': req.headers.origin ?? '*', 'Access-Control-Allow-Methods': req.headers['access-control-request-method'] ?? 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '*', 'Access-Control-Max-Age': '600' });
      res.end();
      return;
    }
    if (method === 'POST' && /^application\/grpc-web/i.test(ct)) { await grpcWeb(req, res, ct); return; }

    const seg = p.split('/').filter(Boolean).map(decodeURIComponent);
    const route = seg[0] ?? '';
    const methodRoutes = { get: ['GET', 'HEAD'], post: ['POST'], put: ['PUT'], patch: ['PATCH'], delete: ['DELETE'] };
    if (seg.length === 1 && methodRoutes[route]) {
      if (!methodRoutes[route].includes(method)) { send(res, 405, { error: `Method ${method} not allowed on /${route}` }, { Allow: methodRoutes[route].join(', ') }); return; }
      send(res, 200, await echo(req, url));
      return;
    }
    switch (route) {
      case '': send(res, 200, { name: 'MyPostMaster test server', endpoints: ['/get', '/post', '/anything', '/headers', '/status/:code', '/delay/:sec', '/redirect/:n', '/cookies', '/basic-auth/:u/:p', '/digest-auth/:qop/:u/:p', '/bearer', '/oauth1', '/hawk', '/gzip', '/stream/:n', '/sse', '/bytes/:n', '/image/png', '/xml', '/html', '/json', '/graphql', '/oauth2/token', '/ws'] }); return;
      case 'anything': send(res, 200, await echo(req, url)); return;
      case 'headers': send(res, 200, { headers: { ...req.headers } }); return;
      case 'ip': send(res, 200, { origin: req.socket.remoteAddress }); return;
      case 'user-agent': send(res, 200, { 'user-agent': req.headers['user-agent'] ?? null }); return;
      case 'status': {
        const choices = String(seg[1] ?? '200').split(',').map(Number).filter((n) => n >= 100 && n <= 599);
        const code = choices[Math.floor(Math.random() * choices.length)] ?? 400;
        const extra = code === 401 ? { 'WWW-Authenticate': 'Basic realm="Fake Realm"' } : [301, 302, 303, 307, 308].includes(code) ? { Location: '/redirect/1' } : {};
        await readBody(req);
        if (code < 200) { res.writeHead(code === 100 || code === 101 ? 400 : code); res.end(); return; }
        send(res, code, { status: code }, extra);
        return;
      }
      case 'delay': {
        const sec = Math.min(10, Math.max(0, Number(seg[1] ?? 1)));
        const body = await echo(req, url, { delay: sec });
        const t = setTimeout(() => { if (!res.destroyed) send(res, 200, body); }, sec * 1000);
        res.on('close', () => clearTimeout(t));
        return;
      }
      case 'redirect': {
        const n = Math.max(0, Number(seg[1] ?? 1) || 0);
        await readBody(req);
        const abs = q.get('absolute') === 'true';
        const loc = n <= 1 ? '/get' : `/redirect/${n - 1}`;
        send(res, 302, '', { Location: abs ? `${base}${loc}` : loc });
        return;
      }
      case 'relative-redirect': { const n = Number(seg[1] ?? 1); send(res, 302, '', { Location: n <= 1 ? '/get' : `/relative-redirect/${n - 1}` }); return; }
      case 'redirect-to': {
        await readBody(req);
        const status = Number(q.get('status_code') ?? q.get('status') ?? 302);
        send(res, [301, 302, 303, 307, 308].includes(status) ? status : 302, '', { Location: q.get('url') ?? '/get' });
        return;
      }
      case 'cookies': {
        const jar = Object.fromEntries(String(req.headers.cookie ?? '').split(/;\s*/).filter(Boolean).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
        if (seg[1] === 'set') {
          const set = [...q].map(([k, v]) => `${k}=${v}; Path=/`);
          send(res, 302, '', { Location: '/cookies', 'Set-Cookie': set });
          return;
        }
        if (seg[1] === 'delete') {
          const del = [...q.keys()].map((k) => `${k}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0`);
          send(res, 302, '', { Location: '/cookies', 'Set-Cookie': del });
          return;
        }
        send(res, 200, { cookies: jar });
        return;
      }
      case 'basic-auth': case 'hidden-basic-auth': {
        const [, user = 'user', pass = 'pass'] = seg;
        const m = /^Basic\s+(.+)$/i.exec(String(req.headers.authorization ?? ''));
        const decoded = m ? Buffer.from(m[1], 'base64').toString('utf8') : '';
        if (decoded === `${user}:${pass}`) { send(res, 200, { authenticated: true, user }); return; }
        send(res, route === 'hidden-basic-auth' ? 404 : 401, { authenticated: false }, route === 'hidden-basic-auth' ? {} : { 'WWW-Authenticate': 'Basic realm="Fake Realm"' });
        return;
      }
      case 'digest-auth': { await digest(req, res, seg); return; }
      case 'bearer': {
        const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization ?? ''));
        if (m) { send(res, 200, { authenticated: true, token: m[1], known: tokens.has(m[1]) }); return; }
        send(res, 401, { authenticated: false }, { 'WWW-Authenticate': 'Bearer' });
        return;
      }
      case 'oauth1': { await oauth1(req, res, url); return; }
      case 'hawk': case 'auth': {
        if (route === 'auth' && seg[1] !== 'hawk') break;
        await hawk(req, res, url);
        return;
      }
      case 'response-headers': {
        const headers = {};
        for (const [k, v] of q) headers[k] = k in headers ? [].concat(headers[k], v) : v;
        send(res, 200, queryObject(q), headers);
        return;
      }
      case 'gzip': case 'deflate': case 'brotli': {
        const body = Buffer.from(JSON.stringify({ [route === 'gzip' ? 'gzipped' : route === 'deflate' ? 'deflated' : 'brotli']: true, method, headers: req.headers }, null, 2));
        const out = route === 'gzip' ? zlib.gzipSync(body) : route === 'deflate' ? zlib.deflateSync(body) : zlib.brotliCompressSync(body);
        send(res, 200, out, { 'Content-Type': 'application/json', 'Content-Encoding': route === 'brotli' ? 'br' : route });
        return;
      }
      case 'stream': {
        const n = Math.min(100, Math.max(0, Number(seg[1] ?? 10) || 0));
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        let i = 0;
        const tick = () => { if (res.destroyed) return; if (i >= n) { res.end(); return; } res.write(`${JSON.stringify({ id: i++, url: `${base}${req.url}`, args: queryObject(q), headers: req.headers })}\n`); setTimeout(tick, Number(q.get('interval') ?? 5)); };
        tick();
        return;
      }
      case 'sse': {
        const count = Math.min(1000, Math.max(0, Number(q.get('count') ?? 5)));
        const interval = Math.max(0, Number(q.get('interval') ?? 20));
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
        res.write(`: MyPostMaster test stream\nretry: ${Number(q.get('retry') ?? 3000)}\n\n`);
        const last = Number(req.headers['last-event-id'] ?? -1);
        let i = Number.isFinite(last) ? last + 1 : 0;
        let sent = 0;
        const tick = () => {
          if (res.destroyed) return;
          if (sent >= count) { res.write('event: done\ndata: bye\n\n'); res.end(); return; }
          const multi = i % 2 === 1 ? `\ndata: line 2 of ${i}` : '';
          res.write(`id: ${i}\nevent: ${i % 3 === 0 ? 'message' : 'tick'}\ndata: {"i":${i},"at":"${new Date().toISOString()}"}${multi}\n\n`);
          i++; sent++;
          setTimeout(tick, interval);
        };
        setTimeout(tick, interval);
        return;
      }
      case 'bytes': {
        const n = Math.min(10 * 1024 * 1024, Math.max(0, Number(seg[1] ?? 16) || 0));
        let seed = Number(q.get('seed') ?? 42) >>> 0;
        const buf = Buffer.alloc(n);
        for (let i = 0; i < n; i++) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; buf[i] = seed >>> 24; }
        send(res, 200, buf, { 'Content-Type': 'application/octet-stream' });
        return;
      }
      case 'image': send(res, 200, makePng(), { 'Content-Type': 'image/png' }); return;
      case 'xml': send(res, 200, '<?xml version="1.0" encoding="UTF-8"?>\n<slideshow title="Sample Slide Show" author="MyPostMaster">\n  <slide type="all"><title>Wake up</title></slide>\n  <slide type="all"><title>Overview</title><item>Why <em>APIs</em> matter</item></slide>\n</slideshow>\n', { 'Content-Type': 'application/xml; charset=utf-8' }); return;
      case 'html': send(res, 200, '<!DOCTYPE html>\n<html><head><title>MyPostMaster test</title></head><body><h1>Hello</h1><p id="msg">HTML response</p></body></html>\n', { 'Content-Type': 'text/html; charset=utf-8' }); return;
      case 'json': send(res, 200, { slideshow: { author: 'MyPostMaster', date: '2024-01-01', slides: [{ title: 'Wake up', type: 'all' }, { items: ['Why APIs matter', 'Who uses them'], title: 'Overview', type: 'all' }], title: 'Sample Slide Show' } }); return;
      case 'encoding': send(res, 200, 'UTF-8 ✓ — 한국어 · Ελληνικά · 日本語 · emoji 🎉\n', { 'Content-Type': 'text/plain; charset=utf-8' }); return;
      case 'time': send(res, 200, seg[1] === 'now' ? new Date().toUTCString() : JSON.stringify({ now: new Date().toISOString(), epoch: Date.now() }), { 'Content-Type': 'text/plain; charset=utf-8' }); return;
      case 'uuid': send(res, 200, { uuid: crypto.randomUUID() }); return;
      case 'oauth2': { await oauth2(req, res, url, seg); return; }
      case 'graphql': { await graphqlRoute(req, res, url); return; }
      default: break;
    }
    send(res, 404, { error: 'Not Found', path: p });
  }

  async function digest(req, res, seg) {
    const [, qop = 'auth', user = 'user', pass = 'pass', algorithm = 'MD5'] = seg;
    const realm = 'me@mypostmaster.test';
    const challenge = () => {
      const nonce = crypto.randomBytes(16).toString('hex');
      nonces.add(nonce);
      const qopPart = qop === 'none' ? '' : `, qop="${qop}"`;
      send(res, 401, { authenticated: false }, { 'WWW-Authenticate': `Digest realm="${realm}"${qopPart}, nonce="${nonce}", opaque="${crypto.createHash('md5').update(realm).digest('hex')}", algorithm=${algorithm}, stale=FALSE` });
    };
    const body = await readBody(req);
    const h = String(req.headers.authorization ?? '');
    if (!/^Digest\s/i.test(h)) { challenge(); return; }
    const a = parseAuthParams(h.slice(7));
    if (!nonces.has(a.nonce) || a.username !== user || a.realm !== realm) { challenge(); return; }
    const alg = a.algorithm ?? 'MD5';
    let ha1 = digestHash(alg, `${user}:${realm}:${pass}`);
    if (/-sess$/i.test(alg)) ha1 = digestHash(alg, `${ha1}:${a.nonce}:${a.cnonce}`);
    const ha2 = a.qop === 'auth-int' ? digestHash(alg, `${req.method}:${a.uri}:${digestHash(alg, body)}`) : digestHash(alg, `${req.method}:${a.uri}`);
    const expected = a.qop ? digestHash(alg, `${ha1}:${a.nonce}:${a.nc}:${a.cnonce}:${a.qop}:${ha2}`) : digestHash(alg, `${ha1}:${a.nonce}:${ha2}`);
    if (expected === a.response && (qop === 'none' || a.qop === qop) && alg.toUpperCase() === algorithm.toUpperCase()) { send(res, 200, { authenticated: true, user }); return; }
    challenge();
  }

  async function oauth1(req, res, url) {
    const body = await readBody(req);
    const params = [];
    const h = String(req.headers.authorization ?? '');
    if (/^OAuth\s/i.test(h)) for (const [k, v] of Object.entries(parseAuthParams(h.slice(6)))) if (k !== 'realm') params.push([decodeURIComponent(k), decodeURIComponent(v)]);
    for (const [k, v] of url.searchParams) params.push([k, v]);
    if (/application\/x-www-form-urlencoded/i.test(String(req.headers['content-type'] ?? ''))) for (const [k, v] of new URLSearchParams(body.toString('utf8'))) params.push([k, v]);
    const sig = params.find(([k]) => k === 'oauth_signature')?.[1];
    const method = params.find(([k]) => k === 'oauth_signature_method')?.[1] ?? 'HMAC-SHA1';
    const norm = params.filter(([k]) => k !== 'oauth_signature').map(([k, v]) => [enc3986(k), enc3986(v)]).sort((x, y) => (x[0] === y[0] ? (x[1] < y[1] ? -1 : 1) : x[0] < y[0] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&');
    const hostHeader = String(req.headers.host ?? url.host);
    const baseUrl = `http://${hostHeader.toLowerCase().replace(/:80$/, '')}${url.pathname}`;
    const baseString = `${req.method.toUpperCase()}&${enc3986(baseUrl)}&${enc3986(norm)}`;
    if (!sig) { send(res, 401, { status: 'fail', message: 'no oauth_signature', base_string: baseString }); return; }
    const algo = { 'HMAC-SHA1': 'sha1', 'HMAC-SHA256': 'sha256', 'HMAC-SHA512': 'sha512' }[method.toUpperCase()];
    const ok = OAUTH1.tokenSecrets.some((ts) => {
      const key = `${enc3986(OAUTH1.consumerSecret)}&${enc3986(ts)}`;
      if (method.toUpperCase() === 'PLAINTEXT') return sig === key;
      return algo && crypto.createHmac(algo, key).update(baseString).digest('base64') === sig;
    });
    if (ok) send(res, 200, { status: 'pass', message: 'OAuth-1.0a signature verification was successful', signature_method: method });
    else send(res, 401, { status: 'fail', message: 'HMAC signature verification failed', base_string: baseString, signature_method: method });
  }

  async function hawk(req, res, url) {
    const body = await readBody(req);
    const h = String(req.headers.authorization ?? '');
    if (!/^Hawk\s/i.test(h)) { send(res, 401, { status: 'fail', message: 'Missing Hawk authorization' }, { 'WWW-Authenticate': 'Hawk' }); return; }
    const a = parseAuthParams(h.slice(5));
    if (a.id !== HAWK_CREDENTIALS.id) { send(res, 401, { status: 'fail', message: 'Unknown credentials' }, { 'WWW-Authenticate': 'Hawk' }); return; }
    const [hn, hp] = String(req.headers.host ?? '').split(':');
    const resource = url.pathname + url.search;
    const normalized = `hawk.1.header\n${a.ts}\n${a.nonce}\n${req.method.toUpperCase()}\n${resource}\n${hn.toLowerCase()}\n${hp ?? '80'}\n${a.hash ?? ''}\n${(a.ext ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n')}\n${a.app ? `${a.app}\n${a.dlg ?? ''}\n` : ''}`;
    const mac = crypto.createHmac(HAWK_CREDENTIALS.algorithm, HAWK_CREDENTIALS.key).update(normalized).digest('base64');
    if (mac !== a.mac) { send(res, 401, { status: 'fail', message: 'Bad mac', normalized }, { 'WWW-Authenticate': 'Hawk' }); return; }
    if (a.hash) {
      const ctype = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      const hash = crypto.createHash(HAWK_CREDENTIALS.algorithm).update(`hawk.1.payload\n${ctype}\n${body.toString('utf8')}\n`).digest('base64');
      if (hash !== a.hash) { send(res, 401, { status: 'fail', message: 'Bad payload hash' }); return; }
    }
    send(res, 200, { status: 'pass', message: 'Hawk Authentication Successful' });
  }

  function issue(user, scope, clientId) {
    const access = crypto.randomBytes(16).toString('hex');
    const rt = crypto.randomBytes(16).toString('hex');
    tokens.set(access, { user, scope, clientId });
    refresh.set(rt, { user, scope, clientId });
    return { access_token: access, token_type: 'Bearer', expires_in: 3600, refresh_token: rt, scope: scope ?? '' };
  }

  async function oauth2(req, res, url, seg) {
    const q = url.searchParams;
    if (seg[1] === 'authorize') {
      const clientId = q.get('client_id');
      const redirectUri = q.get('redirect_uri');
      const state = q.get('state');
      if (!clientId || !(clientId in OAUTH2.clients) || !redirectUri) { send(res, 400, { error: 'invalid_request', error_description: 'unknown client_id or missing redirect_uri' }); return; }
      const target = new URL(redirectUri);
      const type = q.get('response_type') ?? 'code';
      if (q.get('deny') === '1') { target.searchParams.set('error', 'access_denied'); if (state) target.searchParams.set('state', state); send(res, 302, '', { Location: target.href }); return; }
      if (type === 'token') {
        const t = issue('user', q.get('scope'), clientId);
        const frag = new URLSearchParams({ access_token: t.access_token, token_type: 'Bearer', expires_in: '3600', ...(state ? { state } : {}) });
        target.hash = frag.toString();
        send(res, 302, '', { Location: target.href });
        return;
      }
      const code = crypto.randomBytes(12).toString('hex');
      codes.set(code, { clientId, redirectUri, challenge: q.get('code_challenge'), method: q.get('code_challenge_method') ?? 'plain', scope: q.get('scope'), used: false });
      target.searchParams.set('code', code);
      if (state) target.searchParams.set('state', state);
      send(res, 302, '', { Location: target.href });
      return;
    }
    if (seg[1] === 'userinfo') {
      const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization ?? ''));
      const t = m && tokens.get(m[1]);
      if (!t) { send(res, 401, { error: 'invalid_token' }, { 'WWW-Authenticate': 'Bearer error="invalid_token"' }); return; }
      send(res, 200, { sub: t.user ?? t.clientId, client_id: t.clientId, scope: t.scope ?? '' });
      return;
    }
    if (seg[1] !== 'token') { send(res, 404, { error: 'Not Found' }); return; }
    if (req.method !== 'POST') { send(res, 405, { error: 'invalid_request', error_description: 'POST required' }); return; }
    const raw = (await readBody(req)).toString('utf8');
    const body = /json/i.test(String(req.headers['content-type'] ?? '')) ? JSON.parse(raw || '{}') : Object.fromEntries(new URLSearchParams(raw));
    let clientId = body.client_id, secret = body.client_secret;
    const basic = /^Basic\s+(.+)$/i.exec(String(req.headers.authorization ?? ''));
    if (basic) { const d = Buffer.from(basic[1], 'base64').toString('utf8'); const i = d.indexOf(':'); clientId = decodeURIComponent(d.slice(0, i)); secret = decodeURIComponent(d.slice(i + 1)); }
    const err = (status, error, description) => send(res, status, { error, error_description: description }, { 'Cache-Control': 'no-store' });
    if (!(clientId in OAUTH2.clients)) { err(401, 'invalid_client', 'unknown client'); return; }
    const expectedSecret = OAUTH2.clients[clientId];
    const secretOk = expectedSecret === null ? !secret : secret === expectedSecret;
    switch (body.grant_type) {
      case 'authorization_code': {
        const c = codes.get(body.code);
        if (!c || c.used || c.clientId !== clientId) { err(400, 'invalid_grant', 'unknown or used code'); return; }
        if (body.redirect_uri && body.redirect_uri !== c.redirectUri) { err(400, 'invalid_grant', 'redirect_uri mismatch'); return; }
        if (c.challenge) {
          const v = String(body.code_verifier ?? '');
          const computed = c.method === 'S256' ? crypto.createHash('sha256').update(v).digest('base64url') : v;
          if (!v || computed !== c.challenge) { err(400, 'invalid_grant', 'PKCE verification failed'); return; }
        } else if (!secretOk) { err(401, 'invalid_client', 'bad client secret'); return; }
        if (expectedSecret !== null && !secretOk) { err(401, 'invalid_client', 'bad client secret'); return; }
        c.used = true;
        send(res, 200, issue('user', c.scope, clientId), { 'Cache-Control': 'no-store' });
        return;
      }
      case 'client_credentials':
        if (expectedSecret === null || !secretOk) { err(401, 'invalid_client', 'bad client secret'); return; }
        { const t = issue(null, body.scope, clientId); delete t.refresh_token; send(res, 200, t, { 'Cache-Control': 'no-store' }); }
        return;
      case 'password':
        if (!secretOk) { err(401, 'invalid_client', 'bad client secret'); return; }
        if (OAUTH2.users[body.username] !== body.password) { err(400, 'invalid_grant', 'bad user name or password'); return; }
        send(res, 200, issue(body.username, body.scope, clientId), { 'Cache-Control': 'no-store' });
        return;
      case 'refresh_token': {
        const r = refresh.get(body.refresh_token);
        if (!r || r.clientId !== clientId) { err(400, 'invalid_grant', 'unknown refresh token'); return; }
        if (!secretOk) { err(401, 'invalid_client', 'bad client secret'); return; }
        refresh.delete(body.refresh_token);
        send(res, 200, issue(r.user, body.scope ?? r.scope, clientId), { 'Cache-Control': 'no-store' });
        return;
      }
      default: err(400, 'unsupported_grant_type', `grant_type ${body.grant_type ?? '(none)'} is not supported`);
    }
  }

  async function graphqlRoute(req, res, url) {
    let payload;
    if (req.method === 'GET') {
      const v = url.searchParams.get('variables');
      payload = { query: url.searchParams.get('query'), variables: v ? JSON.parse(v) : undefined, operationName: url.searchParams.get('operationName') };
    } else if (req.method === 'POST') {
      const raw = (await readBody(req)).toString('utf8');
      if (/application\/graphql/i.test(String(req.headers['content-type'] ?? ''))) payload = { query: raw };
      else { try { payload = JSON.parse(raw); } catch { send(res, 400, { errors: [{ message: 'body is not JSON' }] }); return; } }
    } else { send(res, 405, { errors: [{ message: 'GET or POST' }] }); return; }
    if (Array.isArray(payload)) { send(res, 200, await Promise.all(payload.map((p) => gql.execute(p)))); return; }
    if (!payload?.query) { send(res, 400, { errors: [{ message: 'Must provide query string.' }] }); return; }
    const result = await gql.execute(payload);
    send(res, 200, JSON.parse(JSON.stringify(result)));
  }

  async function grpcWeb(req, res, ct) {
    const text = /grpc-web-text/i.test(ct);
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'grpc-status, grpc-message, *' };
    if (!grpcAddress) { res.writeHead(200, { 'Content-Type': ct, 'grpc-status': '12', 'grpc-message': 'no gRPC backend', ...cors }); res.end(); return; }
    let body = await readBody(req);
    if (text) body = Buffer.from(body.toString('latin1'), 'base64');
    const session = http2.connect(`http://${grpcAddress}`);
    session.on('error', () => {});
    const md = {};
    for (const [k, v] of Object.entries(req.headers)) if (!['host', 'connection', 'content-length', 'content-type', 'accept', 'x-grpc-web', 'x-user-agent', 'origin', 'referer', 'accept-encoding', 'user-agent', 'te'].includes(k) && !k.startsWith('sec-')) md[k] = v;
    const s = session.request({ ':method': 'POST', ':path': req.url, 'content-type': 'application/grpc', te: 'trailers', ...md });
    const chunks = [];
    let headers = {};
    s.on('response', (h) => { headers = h; });
    s.on('data', (c) => chunks.push(c));
    const trailers = await new Promise((resolve) => { s.on('trailers', (t) => resolve(t)); s.on('close', () => resolve(null)); s.end(body); });
    session.close();
    const t = trailers ?? headers;
    const trailerText = `grpc-status: ${t['grpc-status'] ?? 2}\r\ngrpc-message: ${t['grpc-message'] ?? ''}\r\n`;
    const tf = Buffer.alloc(5); tf[0] = 0x80; tf.writeUInt32BE(Buffer.byteLength(trailerText), 1);
    const out = Buffer.concat([...chunks, tf, Buffer.from(trailerText)]);
    const respHeaders = { 'Content-Type': text ? 'application/grpc-web-text+proto' : 'application/grpc-web+proto', ...cors };
    for (const [k, v] of Object.entries(headers)) if (!k.startsWith(':') && !['content-type', 'grpc-status', 'grpc-message', 'date'].includes(k)) respHeaders[k] = v;
    res.writeHead(200, respHeaders);
    res.end(text ? Buffer.from(out.toString('base64')) : out);
  }

  // ── WebSocket echo at /ws
  const wss = new WebSocketServer({ noServer: true, handleProtocols: (protocols) => [...protocols][0] ?? false });
  wss.on('connection', (sock, req) => {
    sock.on('message', (data, isBinary) => {
      if (!isBinary) {
        const text = data.toString('utf8');
        const m = /^close:(\d{4})(?::(.*))?$/.exec(text);
        if (m) { sock.close(Number(m[1]), m[2] ?? 'requested'); return; }
        if (text === 'ping') { sock.ping(Buffer.from('server-ping')); return; }
        if (text === 'headers') { sock.send(JSON.stringify({ headers: req.headers, protocol: sock.protocol })); return; }
        sock.send(text);
      } else sock.send(data, { binary: true });
    });
    sock.on('error', () => {});
  });
  server.on('upgrade', (req, socket, head) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p !== '/ws' && p !== '/ws/') { socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
    if (req.headers['x-reject'] === 'yes') { socket.end('HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\n\r\nrejected'); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  await new Promise((r) => server.listen(0, host, r));
  const port = server.address().port;
  base = `http://${host}:${port}`;
  return {
    port, url: base, wsUrl: `ws://${host}:${port}/ws`, graphqlUrl: `${base}/graphql`, oauth: { codes, tokens, refresh },
    async close() {
      for (const ws of wss.clients) ws.terminate();
      await new Promise((r) => wss.close(() => r()));
      server.closeAllConnections?.();
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(() => r()));
    },
  };
}
