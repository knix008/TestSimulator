#!/usr/bin/env node
// Desktop service for the Tauri shell.
//
// Everything MyLauncher does — GitHub, builds, installers, the update
// scheduler — lives in core/ and is plain Node. Tauri starts this process on
// 127.0.0.1, then the renderer calls POST /api/<name> the same way the web
// host does. A random bearer token (printed once on stdout as
// `MLA_READY {…}`) keeps other local programs from using the API.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createApi, serializeError } = require('../core/api');

const root = path.join(__dirname, '..');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return process.env[`MLA_${name.toUpperCase().replace(/-/g, '_')}`] || '';
}

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }

const TOKEN = crypto.randomBytes(24).toString('hex');
const buildInfo = readJson(path.join(root, 'src', 'build-info.json')) || readJson(path.join(root, 'build-info.json'));
const pkg = readJson(path.join(root, 'package.json')) || {};
const version = pkg.version || '';
const defaultSource = (pkg.repository && (pkg.repository.url || pkg.repository)) || undefined;   // none: core/api.js DEFAULT_SOURCE

const api = createApi({ name: 'tauri', version, buildInfo, configDir: arg('config') || undefined, defaultSource });

function send(res, status, body) {
  const data = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(data),
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type, authorization',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-private-network': 'true',
  });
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

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, '');
  const url = new URL(req.url, 'http://127.0.0.1');
  if (!url.pathname.startsWith('/api/')) return send(res, 404, { ok: false, error: { code: 'ENOTFOUND', message: 'Not found' } });
  if ((req.headers.authorization || '') !== `Bearer ${TOKEN}`) return send(res, 401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } });
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: { code: 'METHOD', message: 'POST only' } });
  const name = decodeURIComponent(url.pathname.slice('/api/'.length));
  readBody(req).then((raw) => {
    let args = {};
    try { args = raw ? JSON.parse(raw) : {}; } catch (err) { send(res, 400, { ok: false, error: serializeError(err) }); return null; }
    return api.call(name, args).then(
      (data) => send(res, 200, { ok: true, data }),
      (err) => send(res, 200, { ok: false, error: serializeError(err) }),
    );
  }).catch((err) => send(res, 500, { ok: false, error: serializeError(err) }));
});

server.requestTimeout = 0;
server.headersTimeout = 0;
server.timeout = 0;
server.keepAliveTimeout = 60000;

// The shell owns this process: when it is gone, so is the service.
const parent = process.ppid;
const watch = setInterval(() => { try { process.kill(parent, 0); } catch { shutdown(0); } }, 2000);
watch.unref();

function shutdown(code) {
  clearInterval(watch);
  server.close();
  api.shutdown().catch(() => {}).finally(() => process.exit(code));
  setTimeout(() => process.exit(code), 3000).unref();
}
process.on('SIGTERM', () => shutdown(0));
process.on('SIGINT', () => shutdown(0));

server.listen(0, '127.0.0.1', () => {
  // stdout is the handshake with the Tauri shell; everything else goes to stderr.
  process.stdout.write(`MLA_READY ${JSON.stringify({ port: server.address().port, token: TOKEN })}\n`);
});
