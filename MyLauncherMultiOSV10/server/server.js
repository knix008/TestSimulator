#!/usr/bin/env node
// MyLauncher — web version.
//
// Serves the built UI (dist/) and exposes core/api.js over HTTP, so the same
// manager runs in a browser. Programs are built and installed on the machine
// this server runs on (a lab PC, a build box…).
//
//   npm run web              build + serve on http://127.0.0.1:5290
//   node server/server.js --port 8080 --host 0.0.0.0 --token secret
//
// Only the loopback interface is bound by default: the API installs programs.
// Binding another interface must go together with --token (sent as
// `Authorization: Bearer …` or `?token=` on the first page load).
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { createApi, serializeError } = require('../core/api');

const root = path.join(__dirname, '..');
const distDir = path.join(root, 'dist');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  const env = process.env[`MLA_${name.toUpperCase()}`];
  return env !== undefined ? env : fallback;
}

const PORT = Number(arg('port', 5290));
const HOST = arg('host', '127.0.0.1');
const TOKEN = arg('token', '');
const OPEN = !process.argv.includes('--no-open') && !process.env.MLA_NO_OPEN;

let buildInfo = null;
try { buildInfo = JSON.parse(fs.readFileSync(path.join(root, 'src', 'build-info.json'), 'utf-8')); } catch { /* none */ }
let version = '';
let defaultSource;   // none: core/api.js DEFAULT_SOURCE
try { const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8')); version = pkg.version; defaultSource = (pkg.repository && (pkg.repository.url || pkg.repository)) || undefined; } catch { /* none */ }

if (HOST !== '127.0.0.1' && HOST !== 'localhost' && HOST !== '::1' && !TOKEN) {
  console.error('[web] Refusing to listen on a non-loopback interface without --token (the API installs programs).');
  process.exit(1);
}

const api = createApi({ name: 'web', version, buildInfo, configDir: arg('config', '') || undefined, defaultSource });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.map': 'application/json',
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'content-length': Buffer.byteLength(data) });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 16 << 20) { reject(new Error('Body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function authorized(req, url) {
  if (!TOKEN) return true;
  if ((req.headers.authorization || '') === `Bearer ${TOKEN}`) return true;
  return url.searchParams.get('token') === TOKEN;
}

async function handleApi(req, res, url) {
  if (!authorized(req, url)) return send(res, 401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } });
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: { code: 'METHOD', message: 'POST only' } });
  const name = decodeURIComponent(url.pathname.slice('/api/'.length));
  let args = {};
  try { const raw = await readBody(req); args = raw ? JSON.parse(raw) : {}; } catch (err) { return send(res, 400, { ok: false, error: serializeError(err) }); }
  try { send(res, 200, { ok: true, data: await api.call(name, args) }); } catch (err) { send(res, 200, { ok: false, error: serializeError(err) }); }
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(distDir, rel));
  if (!file.startsWith(distDir)) return send(res, 403, 'Forbidden', 'text/plain');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      if (rel !== '/index.html') return serveStatic(req, res, new URL('/', url));
      return send(res, 404, 'dist/ not found — run `npm run build` first.', 'text/plain');
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url).catch((err) => send(res, 500, { ok: false, error: serializeError(err) }));
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain');
  serveStatic(req, res, url);
});
server.requestTimeout = 0;
server.headersTimeout = 0;

server.listen(PORT, HOST, () => {
  const shown = HOST === '0.0.0.0' ? 'localhost' : HOST;
  const urlStr = `http://${shown}:${server.address().port}/${TOKEN ? `?token=${encodeURIComponent(TOKEN)}` : ''}`;
  console.log(`[web] MyLauncher web version: ${urlStr}`);
  if (!fs.existsSync(path.join(distDir, 'index.html'))) console.log('[web] dist/ is missing — run `npm run build` (or `npm run web`).');
  if (OPEN) openBrowser(urlStr);
});

function openBrowser(u) {
  const { spawn } = require('child_process');
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', u.replace(/&/g, '^&')], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [u], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [u], { detached: true, stdio: 'ignore' }).unref();
  } catch { /* the URL is printed anyway */ }
}

const stop = () => { api.shutdown().catch(() => {}).finally(() => { server.close(); process.exit(0); }); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
