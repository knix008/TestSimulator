// The local test servers themselves (test/servers): echo endpoints, auth schemes with real verification,
// the fake OAuth 2 server, compression, streams, WebSocket echo, and run.mjs as a separate process.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import T, { closeAll } from '../servers/node-transports.mjs';
import { HAWK_CREDENTIALS } from '../servers/http-server.mjs';
import { startServers, stopServers } from '../servers/run.mjs';

let urls, base;
before(async () => { ({ urls } = await startServers({ only: ['http'] })); base = urls.http; });
after(async () => { await closeAll(); await stopServers(); });

const json = async (url, init) => { const r = await fetch(url.startsWith('http') ? url : base + url, init); return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) }; };
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

describe('echo endpoints', () => {
  test('GET args, headers, method guard, anything', async () => {
    const r = await json('/get?a=1&a=2&b=x', { headers: { 'X-Test': 'yes' } });
    assert.deepEqual(r.body.args, { a: ['1', '2'], b: 'x' });
    assert.equal(r.body.headers['x-test'], 'yes');
    assert.equal(r.body.url, `${base}/get?a=1&a=2&b=x`);
    assert.equal((await json('/get', { method: 'POST' })).status, 405);
    const any = await json('/anything/deep/path?q=1', { method: 'PROPFIND' });
    assert.equal(any.body.method, 'PROPFIND');
  });

  test('POST json, urlencoded, multipart with files, raw text', async () => {
    assert.deepEqual((await json('/post', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"x":[1]}' })).body.json, { x: [1] });
    assert.deepEqual((await json('/put', { method: 'PUT', body: new URLSearchParams({ a: '1', b: 'two' }) })).body.form, { a: '1', b: 'two' });
    const fd = new FormData();
    fd.append('field', 'value');
    fd.append('upload', new Blob(['file body'], { type: 'text/plain' }), 'note.txt');
    const m = await json('/post', { method: 'POST', body: fd });
    assert.deepEqual(m.body.form, { field: 'value' });
    assert.equal(m.body.files['note.txt'], `data:text/plain;base64,${Buffer.from('file body').toString('base64')}`);
    const t = await json('/patch', { method: 'PATCH', headers: { 'Content-Type': 'text/plain' }, body: 'plain text' });
    assert.equal(t.body.data, 'plain text');
    assert.equal(t.body.json, null);
  });

  test('status, redirects, cookies, response headers, delay', async () => {
    assert.equal((await fetch(`${base}/status/418`)).status, 418);
    assert.equal((await fetch(`${base}/status/204`)).status, 204);
    const r = await fetch(`${base}/redirect/3`, { redirect: 'manual' });
    assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/redirect/2');
    const followed = await fetch(`${base}/redirect/3`);
    assert.equal(new URL(followed.url).pathname, '/get');
    const to = await fetch(`${base}/redirect-to?url=${encodeURIComponent('https://example.com/x')}&status_code=307`, { redirect: 'manual' });
    assert.equal(to.status, 307); assert.equal(to.headers.get('location'), 'https://example.com/x');
    const set = await fetch(`${base}/cookies/set?k=v&n=1`, { redirect: 'manual' });
    assert.deepEqual(set.headers.getSetCookie(), ['k=v; Path=/', 'n=1; Path=/']);
    assert.deepEqual((await json('/cookies', { headers: { Cookie: 'k=v; n=1' } })).body, { cookies: { k: 'v', n: '1' } });
    const del = await fetch(`${base}/cookies/delete?k`, { redirect: 'manual' });
    assert.match(del.headers.getSetCookie()[0], /^k=; .*Max-Age=0/);
    const h = await fetch(`${base}/response-headers?X-One=1&X-One=2&Cache-Control=no-cache`);
    assert.equal(h.headers.get('x-one'), '1, 2'); assert.equal(h.headers.get('cache-control'), 'no-cache');
    const t0 = Date.now();
    assert.equal((await json('/delay/0.2')).body.delay, 0.2);
    assert.ok(Date.now() - t0 >= 190);
  });

  test('compression, bytes, image, xml, html, json, encoding, stream', async () => {
    for (const [p, key, ce] of [['/gzip', 'gzipped', 'gzip'], ['/deflate', 'deflated', 'deflate'], ['/brotli', 'brotli', 'br']]) {
      const r = await fetch(base + p);
      assert.equal(r.headers.get('content-encoding'), ce);
      assert.equal((await r.json())[key], true);
    }
    const b1 = Buffer.from(await (await fetch(`${base}/bytes/64?seed=7`)).arrayBuffer());
    const b2 = Buffer.from(await (await fetch(`${base}/bytes/64?seed=7`)).arrayBuffer());
    assert.equal(b1.length, 64); assert.ok(b1.equals(b2));
    const png = Buffer.from(await (await fetch(`${base}/image/png`)).arrayBuffer());
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.match(await (await fetch(`${base}/xml`)).text(), /<slideshow/);
    assert.match(await (await fetch(`${base}/html`)).text(), /<h1>Hello<\/h1>/);
    assert.equal((await json('/json')).body.slideshow.author, 'MyPostMaster');
    assert.match(await (await fetch(`${base}/encoding/utf8`)).text(), /한국어/);
    assert.ok(!Number.isNaN(Date.parse(await (await fetch(`${base}/time/now`)).text())));
    const lines = (await (await fetch(`${base}/stream/4`)).text()).trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => l.id), [0, 1, 2, 3]);
    const pre = await fetch(`${base}/post`, { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST', Origin: 'http://x' } });
    assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), 'http://x');
  });
});

describe('auth schemes', () => {
  test('basic and bearer', async () => {
    assert.equal((await json('/basic-auth/u/p')).status, 401);
    const ok = await json('/basic-auth/u/p', { headers: { Authorization: `Basic ${Buffer.from('u:p').toString('base64')}` } });
    assert.deepEqual(ok.body, { authenticated: true, user: 'u' });
    assert.equal((await json('/bearer')).status, 401);
    assert.equal((await json('/bearer', { headers: { Authorization: 'Bearer tok' } })).body.token, 'tok');
  });

  for (const [qop, alg] of [['auth', 'MD5'], ['auth', 'SHA-256'], ['auth-int', 'MD5-sess'], ['none', 'MD5']]) {
    test(`digest ${qop} ${alg}: real challenge and verification`, async () => {
      const uri = `/digest-auth/${qop}/user/pa55/${alg}`;
      const c = await fetch(base + uri);
      assert.equal(c.status, 401);
      const ch = Object.fromEntries([...c.headers.get('www-authenticate').matchAll(/(\w+)="?([^",]+)"?/g)].map((m) => [m[1], m[2]]));
      assert.equal(ch.algorithm, alg);
      const H = (s) => crypto.createHash(/SHA-256/.test(alg) ? 'sha256' : 'md5').update(s).digest('hex');
      const cnonce = 'abcdef', nc = '00000001', body = 'payload';
      let ha1 = H(`user:${ch.realm}:pa55`);
      if (/-sess$/.test(alg)) ha1 = H(`${ha1}:${ch.nonce}:${cnonce}`);
      const ha2 = qop === 'auth-int' ? H(`POST:${uri}:${H(body)}`) : H(`POST:${uri}`);
      const response = qop === 'none' ? H(`${ha1}:${ch.nonce}:${ha2}`) : H(`${ha1}:${ch.nonce}:${nc}:${cnonce}:${qop}:${ha2}`);
      const header = `Digest username="user", realm="${ch.realm}", nonce="${ch.nonce}", uri="${uri}", algorithm=${alg}, response="${response}", opaque="${ch.opaque}"${qop === 'none' ? '' : `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"`}`;
      const ok = await json(uri, { method: 'POST', body, headers: { Authorization: header } });
      assert.deepEqual(ok.body, { authenticated: true, user: 'user' });
      const bad = await json(uri, { method: 'POST', body, headers: { Authorization: header.replace(response, '0'.repeat(response.length)) } });
      assert.equal(bad.status, 401);
    });
  }

  test('oauth1 HMAC-SHA1 signature verified with consumer secret "secret"', async () => {
    const url = `${base}/oauth1?b=2&a=1`;
    const oauth = { oauth_consumer_key: 'key', oauth_nonce: 'n0nce', oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: '1700000000', oauth_version: '1.0', oauth_token: 'tok' };
    const params = [...Object.entries(oauth), ['b', '2'], ['a', '1'], ['c', 'x y']].map(([k, v]) => [enc(k), enc(v)]).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] < y[1] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&');
    const baseString = `POST&${enc(`${base}/oauth1`)}&${enc(params)}`;
    const sig = crypto.createHmac('sha1', 'secret&tokensecret').update(baseString).digest('base64');
    const header = `OAuth ${Object.entries({ ...oauth, oauth_signature: sig }).map(([k, v]) => `${k}="${enc(v)}"`).join(', ')}`;
    const ok = await json(url, { method: 'POST', headers: { Authorization: header, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'c=x+y' });
    assert.equal(ok.status, 200); assert.equal(ok.body.status, 'pass');
    const bad = await json(url, { method: 'POST', headers: { Authorization: header.replace('n0nce', 'other'), 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'c=x+y' });
    assert.equal(bad.status, 401); assert.equal(bad.body.status, 'fail'); assert.match(bad.body.base_string, /^POST&/);
  });

  test('hawk header with payload hash', async () => {
    const u = new URL(`${base}/hawk?x=1`);
    const ts = Math.floor(Date.now() / 1000), nonce = 'Ygvqdz', body = '{"a":1}', ctype = 'application/json';
    const hash = crypto.createHash('sha256').update(`hawk.1.payload\n${ctype}\n${body}\n`).digest('base64');
    const norm = `hawk.1.header\n${ts}\n${nonce}\nPOST\n/hawk?x=1\n${u.hostname}\n${u.port}\n${hash}\nsome-app-data\n`;
    const mac = crypto.createHmac('sha256', HAWK_CREDENTIALS.key).update(norm).digest('base64');
    const header = `Hawk id="${HAWK_CREDENTIALS.id}", ts="${ts}", nonce="${nonce}", hash="${hash}", ext="some-app-data", mac="${mac}"`;
    const ok = await json(u.href, { method: 'POST', headers: { Authorization: header, 'Content-Type': ctype }, body });
    assert.equal(ok.body.status, 'pass');
    const tampered = await json(u.href, { method: 'POST', headers: { Authorization: header, 'Content-Type': ctype }, body: '{"a":2}' });
    assert.equal(tampered.status, 401);
    assert.equal((await json(u.href)).status, 401);
  });
});

describe('fake OAuth 2 server', () => {
  const token = (body, headers = {}) => json('/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(body) });

  test('authorization code with PKCE (S256), refresh, userinfo', async () => {
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const auth = await fetch(`${base}/oauth2/authorize?response_type=code&client_id=public&redirect_uri=${encodeURIComponent('http://localhost/cb')}&state=s1&code_challenge=${challenge}&code_challenge_method=S256&scope=read`, { redirect: 'manual' });
    const loc = new URL(auth.headers.get('location'));
    assert.equal(loc.origin + loc.pathname, 'http://localhost/cb'); assert.equal(loc.searchParams.get('state'), 's1');
    const code = loc.searchParams.get('code');
    assert.equal((await token({ grant_type: 'authorization_code', code, client_id: 'public', redirect_uri: 'http://localhost/cb', code_verifier: 'wrong' })).body.error, 'invalid_grant');
    const t = await token({ grant_type: 'authorization_code', code, client_id: 'public', redirect_uri: 'http://localhost/cb', code_verifier: verifier });
    assert.equal(t.status, 200); assert.equal(t.body.token_type, 'Bearer'); assert.equal(t.body.scope, 'read');
    assert.equal((await token({ grant_type: 'authorization_code', code, client_id: 'public', code_verifier: verifier })).body.error, 'invalid_grant', 'code is single use');
    const info = await json('/oauth2/userinfo', { headers: { Authorization: `Bearer ${t.body.access_token}` } });
    assert.equal(info.body.sub, 'user');
    const r = await token({ grant_type: 'refresh_token', refresh_token: t.body.refresh_token, client_id: 'public' });
    assert.ok(r.body.access_token && r.body.access_token !== t.body.access_token);
  });

  test('confidential client code flow, client_credentials (Basic), password, implicit, errors', async () => {
    const auth = await fetch(`${base}/oauth2/authorize?response_type=code&client_id=client&redirect_uri=http://localhost/cb`, { redirect: 'manual' });
    const code = new URL(auth.headers.get('location')).searchParams.get('code');
    assert.equal((await token({ grant_type: 'authorization_code', code, client_id: 'client', client_secret: 'nope' })).status, 401);
    assert.equal((await token({ grant_type: 'authorization_code', code, client_id: 'client', client_secret: 'secret' })).status, 200);
    const cc = await token({ grant_type: 'client_credentials', scope: 'a b' }, { Authorization: `Basic ${Buffer.from('client:secret').toString('base64')}` });
    assert.equal(cc.body.scope, 'a b'); assert.equal(cc.body.refresh_token, undefined);
    assert.equal((await token({ grant_type: 'password', username: 'user', password: 'pass', client_id: 'client', client_secret: 'secret' })).status, 200);
    assert.equal((await token({ grant_type: 'password', username: 'user', password: 'x', client_id: 'client', client_secret: 'secret' })).body.error, 'invalid_grant');
    assert.equal((await token({ grant_type: 'magic', client_id: 'client', client_secret: 'secret' })).body.error, 'unsupported_grant_type');
    assert.equal((await token({ grant_type: 'client_credentials', client_id: 'who' })).body.error, 'invalid_client');
    const imp = await fetch(`${base}/oauth2/authorize?response_type=token&client_id=client&redirect_uri=http://localhost/cb&state=z`, { redirect: 'manual' });
    const frag = new URLSearchParams(new URL(imp.headers.get('location')).hash.slice(1));
    assert.ok(frag.get('access_token')); assert.equal(frag.get('state'), 'z');
    const denied = await fetch(`${base}/oauth2/authorize?client_id=client&redirect_uri=http://localhost/cb&deny=1`, { redirect: 'manual' });
    assert.equal(new URL(denied.headers.get('location')).searchParams.get('error'), 'access_denied');
  });
});

describe('websocket echo and the CLI', () => {
  test('/ws echoes, closes with a requested code, server ping, rejected handshake', async () => {
    const conn = await T.ws.connect(urls.ws, { protocols: ['echo-protocol'] });
    assert.equal(conn.protocol, 'echo-protocol');
    const texts = [];
    conn.on('text', (t) => texts.push(t));
    const ping = new Promise((r) => conn.on('ping', r));
    await conn.send('text', 'hi');
    await conn.send('text', 'ping');
    assert.equal(Buffer.from(await ping).toString(), 'server-ping');
    const closed = new Promise((r) => conn.on('close', r));
    await conn.send('text', 'close:4321');
    assert.deepEqual(await closed, { code: 4321, reason: 'requested' });
    assert.deepEqual(texts, ['hi']);
    await assert.rejects(T.ws.connect(urls.ws, { headers: { 'X-Reject': 'yes' } }), /403/);
    await assert.rejects(T.ws.connect(urls.ws.replace('/ws', '/nope')), /404/);
  });

  test('run.mjs prints one JSON line with every URL and stops when killed', async () => {
    const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'servers', 'run.mjs');
    const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      const line = await new Promise((resolve, reject) => {
        let out = '';
        const timer = setTimeout(() => reject(new Error('no output')), 15000);
        child.stdout.on('data', (d) => { out += d; if (out.includes('\n')) { clearTimeout(timer); resolve(out.split('\n')[0]); } });
        child.on('exit', (c) => reject(new Error(`exited ${c}`)));
      });
      const u = JSON.parse(line);
      for (const k of ['http', 'ws', 'socketio', 'socketioV2', 'mqtt', 'mqttWs', 'grpc', 'graphql', 'grpcWeb']) assert.ok(u[k], k);
      assert.match(u.http, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.match(u.ws, /^ws:\/\/127\.0\.0\.1:\d+\/ws$/);
      assert.match(u.mqtt, /^mqtt:\/\/127\.0\.0\.1:\d+$/);
      assert.match(u.grpc, /^127\.0\.0\.1:\d+$/);
      assert.equal((await fetch(`${u.http}/get`)).status, 200);
    } finally {
      const exited = new Promise((r) => child.once('exit', r));
      child.kill();
      await exited;
    }
  });
});
