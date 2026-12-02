// The web host (server/server.js) as a real process on a free port: it serves the built page, guards the API
// with the token, answers errors as JSON, and refuses to listen on another interface without a token.
// No network: MLA_NO_DEFAULT_SOURCE keeps the default repository out.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePort } from '../scripts/free-port.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOKEN = 'test-token-123';
let server;
let base;

function start(args) {
  return spawn(process.execPath, [path.join(root, 'server', 'server.js'), ...args], {
    env: { ...process.env, MLA_NO_DEFAULT_SOURCE: '1', MLA_NO_OPEN: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

before(async () => {
  const port = await freePort(5600);
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'mla-test-server-'));
  server = start(['--port', String(port), '--token', TOKEN, '--config', config, '--no-open']);
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { await fetch(`${base}/`); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('server did not start');
});
after(() => { if (server) server.kill(); });

const post = (name, body = {}, headers = {}) => fetch(`${base}/api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('serves the built page with relative asset paths', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<div id="root">/);
  assert.match(html, /src="\.\/assets\//);
});

test('an unknown page path falls back to the app (single-page app)', async () => {
  const res = await fetch(`${base}/some/where`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<div id="root">/);
});

test('files outside dist/ are never served', async () => {
  const res = await fetch(`${base}/..%2Fpackage.json`);
  const text = await res.text();
  assert.ok(!text.includes('"devDependencies"'));
});

test('the API refuses a call without the token', async () => {
  const res = await post('app.info');
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, 'UNAUTHORIZED');
});

test('the API answers with the token (header or ?token=)', async () => {
  const a = await (await post('app.info', {}, { authorization: `Bearer ${TOKEN}` })).json();
  assert.equal(a.ok, true);
  assert.equal(a.data.host, 'web');
  assert.equal(a.data.version, JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version);
  const b = await (await fetch(`${base}/api/session.get?token=${TOKEN}`, { method: 'POST', body: '{}' })).json();
  assert.equal(b.ok, true);
  assert.equal(b.data.sessionVersion, 1);
});

test('errors come back as JSON: unknown method, bad JSON, GET on the API', async () => {
  const auth = { authorization: `Bearer ${TOKEN}` };
  const unknown = await (await post('no.such', {}, auth)).json();
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'ENOMETHOD');
  const bad = await fetch(`${base}/api/app.info`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{nope' });
  assert.equal(bad.status, 400);
  const get = await fetch(`${base}/api/app.info`, { headers: auth });
  assert.equal(get.status, 405);
});

test('a fresh installation without the default repository has no sources', async () => {
  const r = await (await post('sources.list', {}, { authorization: `Bearer ${TOKEN}` })).json();
  assert.deepEqual(r.data, []);
});

test('listening on another interface without a token is refused', async () => {
  const port = await freePort(5650);
  const p = start(['--port', String(port), '--host', '0.0.0.0', '--no-open', '--config', fs.mkdtempSync(path.join(os.tmpdir(), 'mla-test-server2-'))]);
  let err = '';
  p.stderr.on('data', (c) => { err += c; });
  const code = await new Promise((r) => p.on('exit', r));
  assert.equal(code, 1);
  assert.match(err, /without --token/);
});
