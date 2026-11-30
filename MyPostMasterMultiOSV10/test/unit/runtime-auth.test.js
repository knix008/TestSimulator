// src/runtime/auth: every auth type, checked against published vectors where they exist
// (RFC 2617 / 7616 digest, RFC 5849 OAuth 1.0a, AWS SigV4 test suite, Hawk README, RFC 7636 PKCE, jwt.io).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';
import {
  AUTH_TYPES, authParams, setAuthParams, resolveAuth, applyAuth, digestAuthorization, parseWwwAuthenticate,
  oauth1BaseString, oauth1Sign, hawkHeader, awsV4Sign, signJwt, decodeJwt, edgegridAuthorization, oauth2,
} from '../../src/runtime/auth/index.js';
import { hashHex } from '../../src/runtime/auth/hash.js';

const subtle = globalThis.crypto.subtle;
const resolved = (over = {}) => ({ method: 'GET', url: 'https://api.example.com/v1/items?x=1', headers: [{ key: 'Accept', value: '*/*' }], body: null, options: {}, ...over });
const header = (req, k) => req.headers.find((h) => h.key.toLowerCase() === k.toLowerCase())?.value;
const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
const pem = (label, der) => `-----BEGIN ${label}-----\n${Buffer.from(der).toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;

test('AUTH_TYPES covers every DATA-MODEL type with param definitions', () => {
  const ids = AUTH_TYPES.map((t) => t.id);
  for (const id of ['noauth', 'apikey', 'basic', 'bearer', 'jwt', 'digest', 'oauth1', 'oauth2', 'hawk', 'awsv4', 'ntlm', 'akamai', 'asap']) assert.ok(ids.includes(id), id);
  for (const t of AUTH_TYPES) for (const p of t.params) {
    assert.ok(p.key && p.label, `${t.id}.${p.key}`);
    assert.ok(['text', 'password', 'select', 'boolean', 'textarea'].includes(p.type), `${t.id}.${p.key} ${p.type}`);
    if (p.type === 'select') assert.ok(p.options.length > 0);
  }
});

test('authParams / setAuthParams round trip, edgegrid alias', () => {
  const auth = setAuthParams('bearer', { token: '{{tok}}' });
  assert.deepEqual(auth, { type: 'bearer', bearer: [{ key: 'token', value: '{{tok}}', type: 'string' }] });
  assert.deepEqual(authParams(auth), { token: '{{tok}}' });
  assert.deepEqual(setAuthParams('apikey', { in: 'query', flag: true }).apikey[1], { key: 'flag', value: true, type: 'boolean' });
  assert.deepEqual(authParams({ type: 'edgegrid', edgegrid: [{ key: 'accessToken', value: 'a' }] }), { accessToken: 'a' });
  assert.deepEqual(setAuthParams('noauth', {}), { type: 'noauth' });
  assert.deepEqual(authParams(null), {});
  assert.deepEqual(authParams({ type: 'basic', basic: { username: 'u' } }), { username: 'u' }); // v2.0 object form
});

test('resolveAuth: request → folders → collection; null/absent/inherit inherit, noauth stops', () => {
  const col = { auth: { type: 'bearer', bearer: [] } };
  const folder = { item: [], auth: null };
  const inner = { item: [], auth: { type: 'basic', basic: [] } };
  assert.equal(resolveAuth([{ request: { url: 'x' } }, folder, col]).type, 'bearer');
  assert.equal(resolveAuth([{ request: { auth: { type: 'inherit' } } }, inner, folder, col]).type, 'basic');
  assert.equal(resolveAuth([{ request: { auth: { type: 'noauth' } } }, inner, col]).type, 'noauth');
  assert.equal(resolveAuth([{ request: { auth: { type: 'apikey', apikey: [] } } }, col]).type, 'apikey');
  assert.equal(resolveAuth([{ request: {} }, { item: [] }, { item: [] }]), null);
  assert.equal(resolveAuth([{ method: 'GET', url: 'x', auth: { type: 'bearer' } }]).type, 'bearer');
});

test('noauth, apikey (header, query), basic (UTF-8), bearer, variables resolved through ctx.resolve', async () => {
  const vars = { '{{k}}': 'X-Key', '{{v}}': 's e/c' };
  const ctx = { resolve: (s) => vars[s] ?? s };
  let r = await applyAuth({ type: 'noauth' }, resolved(), ctx);
  assert.equal(r.req.headers.length, 1);
  r = await applyAuth(setAuthParams('apikey', { key: '{{k}}', value: '{{v}}', in: 'header' }), resolved(), ctx);
  assert.equal(header(r.req, 'X-Key'), 's e/c');
  r = await applyAuth(setAuthParams('apikey', { key: 'api_key', value: '{{v}}', in: 'query' }), resolved(), ctx);
  assert.equal(r.req.url, 'https://api.example.com/v1/items?x=1&api_key=s%20e%2Fc');
  r = await applyAuth(setAuthParams('apikey', { key: 'k', value: 'v', in: 'query' }), resolved({ url: 'http://h/p#frag' }), ctx);
  assert.equal(r.req.url, 'http://h/p?k=v#frag');
  r = await applyAuth(setAuthParams('basic', { username: 'Aladdin', password: 'open sesame' }), resolved(), ctx);
  assert.equal(header(r.req, 'Authorization'), 'Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==');
  r = await applyAuth(setAuthParams('basic', { username: 'jösé', password: 'p' }), resolved(), ctx);
  assert.equal(header(r.req, 'Authorization'), `Basic ${Buffer.from('jösé:p').toString('base64')}`);
  r = await applyAuth(setAuthParams('bearer', { token: ' abc ' }), resolved({ headers: [{ key: 'authorization', value: 'old' }] }), ctx);
  assert.deepEqual(r.req.headers, [{ key: 'authorization', value: 'Bearer abc' }]);
});

test('JWT: jwt.io HS256 vector', async () => {
  const token = await signJwt({ algorithm: 'HS256', secret: 'your-256-bit-secret', payload: '{"sub":"1234567890","name":"John Doe","iat":1516239022}' });
  assert.equal(token, 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c');
  const b64 = await signJwt({ algorithm: 'HS256', secret: Buffer.from('your-256-bit-secret').toString('base64'), isSecretBase64Encoded: true, payload: '{"sub":"1234567890","name":"John Doe","iat":1516239022}' });
  assert.equal(b64, token);
  const hs512 = await signJwt({ algorithm: 'HS512', secret: 'k', payload: { a: 1 }, header: '{"kid":"key-1"}' });
  const [h, p, s] = hs512.split('.');
  assert.deepEqual(decodeJwt(hs512).header, { alg: 'HS512', typ: 'JWT', kid: 'key-1' });
  assert.equal(s, nodeCrypto.createHmac('sha512', 'k').update(`${h}.${p}`).digest('base64url'));
  await assert.rejects(signJwt({ algorithm: 'HS256', payload: '{bad' }), /not valid JSON/);
});

async function keyPair(alg) {
  const bits = alg.slice(2);
  const hash = `SHA-${bits}`;
  if (alg.startsWith('RS') || alg.startsWith('PS')) {
    const name = alg.startsWith('RS') ? 'RSASSA-PKCS1-v1_5' : 'RSA-PSS';
    const kp = await subtle.generateKey({ name, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash }, true, ['sign', 'verify']);
    return { kp, verifyAlg: alg.startsWith('RS') ? name : { name, saltLength: Number(bits) / 8 } };
  }
  const namedCurve = { 256: 'P-256', 384: 'P-384', 512: 'P-521' }[bits];
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve }, true, ['sign', 'verify']);
  return { kp, verifyAlg: { name: 'ECDSA', hash } };
}

test('JWT: RS/PS/ES 256/384/512 signatures verify with WebCrypto (PKCS#8 and PKCS#1 keys)', async () => {
  for (const alg of ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512']) {
    const { kp, verifyAlg } = await keyPair(alg);
    const der = new Uint8Array(await subtle.exportKey('pkcs8', kp.privateKey));
    const token = await signJwt({ algorithm: alg, privateKey: pem('PRIVATE KEY', der), payload: { sub: 'me', n: alg } });
    const [h, p, s] = token.split('.');
    assert.equal(decodeJwt(token).header.alg, alg);
    const ok = await subtle.verify(verifyAlg, kp.publicKey, Buffer.from(s, 'base64url'), new TextEncoder().encode(`${h}.${p}`));
    assert.ok(ok, `${alg} verifies`);
  }
  // PKCS#1 "RSA PRIVATE KEY"
  const { kp } = await keyPair('RS256');
  const pkcs1 = nodeCrypto.createPrivateKey({ key: Buffer.from(await subtle.exportKey('pkcs8', kp.privateKey)), format: 'der', type: 'pkcs8' }).export({ format: 'pem', type: 'pkcs1' });
  assert.match(pkcs1, /BEGIN RSA PRIVATE KEY/);
  const t1 = await signJwt({ algorithm: 'RS256', privateKey: pkcs1, payload: {} });
  const [h1, p1, s1] = t1.split('.');
  assert.ok(await subtle.verify('RSASSA-PKCS1-v1_5', kp.publicKey, Buffer.from(s1, 'base64url'), new TextEncoder().encode(`${h1}.${p1}`)));
  // SEC1 "EC PRIVATE KEY"
  const ec = await keyPair('ES384');
  const sec1 = nodeCrypto.createPrivateKey({ key: Buffer.from(await subtle.exportKey('pkcs8', ec.kp.privateKey)), format: 'der', type: 'pkcs8' }).export({ format: 'pem', type: 'sec1' });
  const t2 = await signJwt({ algorithm: 'ES384', privateKey: sec1, payload: {} });
  const [h2, p2, s2] = t2.split('.');
  assert.ok(await subtle.verify(ec.verifyAlg, ec.kp.publicKey, Buffer.from(s2, 'base64url'), new TextEncoder().encode(`${h2}.${p2}`)));
});

test('JWT auth: header with prefix or query param', async () => {
  let r = await applyAuth(setAuthParams('jwt', { algorithm: 'HS256', secret: 's', payload: '{"a":1}', addTokenTo: 'header', headerPrefix: 'JWT' }), resolved());
  assert.match(header(r.req, 'Authorization'), /^JWT ey[\w-]+\.ey[\w-]+\.[\w-]+$/);
  r = await applyAuth(setAuthParams('jwt', { algorithm: 'HS256', secret: 's', payload: '{"a":1}', addTokenTo: 'queryParam', queryParamKey: 'jwt' }), resolved());
  assert.match(r.req.url, /\?x=1&jwt=ey[\w-]+\.ey[\w-]+\.[\w-]+$/);
  r = await applyAuth(setAuthParams('jwt', { algorithm: 'HS256', secret: 's', payload: '{}', addTokenTo: 'header', headerPrefix: '' }), resolved());
  assert.match(header(r.req, 'Authorization'), /^ey/);
});

test('Digest: RFC 2617 example', () => {
  const h = digestAuthorization({ username: 'Mufasa', password: 'Circle Of Life', clientNonce: '0a4f113b' }, {
    method: 'GET', uri: '/dir/index.html',
    wwwAuthenticate: 'Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"',
  });
  assert.match(h, /response="6629fae49393a05397450978507c4ef1"/);
  assert.match(h, /qop=auth, nc=00000001, cnonce="0a4f113b"/);
  assert.match(h, /opaque="5ccc069c403ebaf9f0171e9517f40e41"/);
});

test('Digest: RFC 7616 §3.9.1 MD5 and SHA-256 examples', () => {
  const ch = 'Digest realm="http-auth@example.org", qop="auth, auth-int", algorithm=SHA-256, nonce="7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v", opaque="FQhe/qaU925kfnzjCev0ciny7QMkPqMAFRtzCUYo5tdS"';
  const p = { username: 'Mufasa', password: 'Circle of Life', clientNonce: 'f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ' };
  assert.match(digestAuthorization({ ...p, algorithm: 'MD5' }, { method: 'GET', uri: '/dir/index.html', wwwAuthenticate: ch }), /response="8ca523f5e9506fed4657c9700eebdbec"/);
  const sha = digestAuthorization(p, { method: 'GET', uri: '/dir/index.html', wwwAuthenticate: ch });
  assert.match(sha, /algorithm=SHA-256/);
  assert.match(sha, /response="753927fa0e85d155564e2e272a28d1802ca10daf4496794697cf8db5856cb6c1"/);
  assert.deepEqual(parseWwwAuthenticate(ch).qop, 'auth, auth-int');
});

test('Digest: -sess, auth-int, SHA-512-256 and no qop computed per RFC 7616', () => {
  const H = (alg, s) => hashHex(alg, s);
  const base = { username: 'u', password: 'p', realm: 'r', nonce: 'n', clientNonce: 'c', nonceCount: '2' };
  // MD5-sess + auth-int
  let h = digestAuthorization({ ...base, algorithm: 'MD5-sess', qop: 'auth-int' }, { method: 'POST', uri: '/x', body: 'hello' });
  let ha1 = H('md5', `${H('md5', 'u:r:p')}:n:c`);
  let ha2 = H('md5', `POST:/x:${H('md5', 'hello')}`);
  assert.match(h, new RegExp(`response="${H('md5', `${ha1}:n:00000002:c:auth-int:${ha2}`)}"`));
  // SHA-512-256 (FIPS 180-4 "abc" vector proves the hash itself)
  assert.equal(H('sha512-256', 'abc'), '53048e2681941ef99b2e29b76b4c7dabe4c2d0c634fc6d46e0e2f13107e7af23');
  h = digestAuthorization({ ...base, algorithm: 'SHA-512-256-sess', qop: 'auth' }, { method: 'GET', uri: '/y' });
  ha1 = H('sha512-256', `${H('sha512-256', 'u:r:p')}:n:c`);
  ha2 = H('sha512-256', 'GET:/y');
  assert.match(h, new RegExp(`response="${H('sha512-256', `${ha1}:n:00000002:c:auth:${ha2}`)}"`));
  // RFC 2069 style (no qop)
  h = digestAuthorization({ ...base, algorithm: 'SHA-256' }, { method: 'GET', uri: '/z' });
  assert.match(h, new RegExp(`response="${H('sha256', `${H('sha256', 'u:r:p')}:n:${H('sha256', 'GET:/z')}`)}"`));
  assert.ok(!/qop=/.test(h));
  // userhash
  h = digestAuthorization({ ...base, qop: 'auth' }, { method: 'GET', uri: '/', wwwAuthenticate: 'Digest realm="r", nonce="n", qop="auth", userhash=true' });
  assert.match(h, new RegExp(`username="${H('md5', 'u:r')}"`));
});

test('Digest auth: first send without, challenge flag; with a known nonce the header is added', async () => {
  let r = await applyAuth(setAuthParams('digest', { username: 'u', password: 'p' }), resolved());
  assert.equal(r.challenge, 'digest');
  assert.equal(header(r.req, 'Authorization'), undefined);
  r = await applyAuth(setAuthParams('digest', { username: 'u', password: 'p', realm: 'r', nonce: 'n', qop: 'auth', clientNonce: 'c' }), resolved());
  assert.match(header(r.req, 'Authorization'), /^Digest username="u", realm="r", nonce="n", uri="\/v1\/items\?x=1"/);
  r = await applyAuth(setAuthParams('digest', { username: 'u', password: 'p', disableRetryRequest: true }), resolved());
  assert.equal(r.challenge, undefined);
});

test('OAuth 1.0a: RFC 5849 base string (§3.4.1.1) and signatures (§1.2, OAuth Core appendix A)', async () => {
  const base = oauth1BaseString('POST', 'http://example.com/request?b5=%3D%253D&a3=a&c%40=&a2=r%20b', [
    ['oauth_consumer_key', '9djdj82h48djs9d2'], ['oauth_token', 'kkk9d7dh3k39sjv7'], ['oauth_signature_method', 'HMAC-SHA1'],
    ['oauth_timestamp', '137131201'], ['oauth_nonce', '7d8f3e4a'], ['c2', ''], ['a3', '2 q'],
  ]);
  assert.equal(base, 'POST&http%3A%2F%2Fexample.com%2Frequest&a2%3Dr%2520b%26a3%3D2%2520q%26a3%3Da%26b5%3D%253D%25253D%26c%2540%3D%26c2%3D%26oauth_consumer_key%3D9djdj82h48djs9d2%26oauth_nonce%3D7d8f3e4a%26oauth_signature_method%3DHMAC-SHA1%26oauth_timestamp%3D137131201%26oauth_token%3Dkkk9d7dh3k39sjv7');
  const photos = { consumerKey: 'dpf43f3p2l4k3l03', consumerSecret: 'kd94hf93k423kf44', token: 'nnch734d00sl2jdk', tokenSecret: 'pfkkdhi9sl3r4s00' };
  const rfc = await oauth1Sign({ ...photos, nonce: 'chapoH', timestamp: '137131202', version: '', realm: 'Photos' }, { method: 'GET', url: 'http://photos.example.net/photos?file=vacation.jpg&size=original' });
  assert.equal(rfc.signature, 'MdpQcU8iPSUjWoN/UDMsK2sui9I=');
  assert.match(rfc.header, /^OAuth realm="Photos",oauth_consumer_key="dpf43f3p2l4k3l03",oauth_token="nnch734d00sl2jdk",oauth_signature_method="HMAC-SHA1",oauth_timestamp="137131202",oauth_nonce="chapoH",oauth_signature="MdpQcU8iPSUjWoN%2FUDMsK2sui9I%3D"$/);
  const core = await oauth1Sign({ ...photos, nonce: 'kllo9940pd9333jh', timestamp: '1191242096' }, { method: 'GET', url: 'http://photos.example.net/photos?file=vacation.jpg&size=original' });
  assert.equal(core.signature, 'tR3+Ty81lMeYAr/Fid0kMTYa/WM=');
  const plain = await oauth1Sign({ ...photos, signatureMethod: 'PLAINTEXT', nonce: 'n', timestamp: '1' }, { method: 'GET', url: 'http://x/' });
  assert.equal(plain.signature, 'kd94hf93k423kf44&pfkkdhi9sl3r4s00');
});

test('OAuth 1.0a: HMAC-SHA256/512 and RSA-SHA* signatures verify; body hash; empty params', async () => {
  const p = { consumerKey: 'ck', consumerSecret: 'cs', token: 'tk', tokenSecret: 'ts', nonce: 'nonce', timestamp: '1700000000' };
  for (const [m, h] of [['HMAC-SHA256', 'sha256'], ['HMAC-SHA512', 'sha512']]) {
    const r = await oauth1Sign({ ...p, signatureMethod: m }, { method: 'GET', url: 'https://a.example/p?q=1' });
    assert.equal(r.signature, nodeCrypto.createHmac(h, 'cs&ts').update(r.baseString).digest('base64'), m);
  }
  const kp = await subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const priv = pem('PRIVATE KEY', new Uint8Array(await subtle.exportKey('pkcs8', kp.privateKey)));
  const spki = Buffer.from(await subtle.exportKey('spki', kp.publicKey));
  for (const [m, h] of [['RSA-SHA1', 'sha1'], ['RSA-SHA256', 'sha256'], ['RSA-SHA512', 'sha512']]) {
    const r = await oauth1Sign({ ...p, signatureMethod: m, privateKey: priv }, { method: 'POST', url: 'https://a.example/p' });
    const ok = nodeCrypto.verify(h, Buffer.from(r.baseString), nodeCrypto.createPublicKey({ key: spki, format: 'der', type: 'spki' }), Buffer.from(r.signature, 'base64'));
    assert.ok(ok, m);
  }
  const bh = await oauth1Sign({ ...p, includeBodyHash: true }, { method: 'POST', url: 'https://a.example/p', bodyText: '{"a":1}' });
  assert.ok(bh.oauthParams.some(([k, v]) => k === 'oauth_body_hash' && v === nodeCrypto.createHash('sha1').update('{"a":1}').digest('base64')));
  const noTok = await oauth1Sign({ ...p, token: '' }, { method: 'GET', url: 'https://a.example/' });
  assert.ok(!noTok.oauthParams.some(([k]) => k === 'oauth_token'));
  const withEmpty = await oauth1Sign({ ...p, token: '', addEmptyParamsToSign: true }, { method: 'GET', url: 'https://a.example/' });
  assert.ok(withEmpty.oauthParams.some(([k]) => k === 'oauth_token'));
});

test('OAuth 1.0 auth placement: header, query, urlencoded body', async () => {
  const params = { consumerKey: 'ck', consumerSecret: 'cs', nonce: 'n', timestamp: '1' };
  let r = await applyAuth(setAuthParams('oauth1', { ...params, addParamsToHeader: true, realm: 'R' }), resolved());
  assert.match(header(r.req, 'Authorization'), /^OAuth realm="R",oauth_consumer_key="ck"/);
  r = await applyAuth(setAuthParams('oauth1', { ...params, addParamsToHeader: false }), resolved());
  assert.match(r.req.url, /\?x=1&oauth_consumer_key=ck&oauth_signature_method=HMAC-SHA1&oauth_timestamp=1&oauth_nonce=n&oauth_version=1.0&oauth_signature=[^&]+$/);
  r = await applyAuth(setAuthParams('oauth1', { ...params, addParamsToHeader: false }), resolved({ method: 'POST', body: { mode: 'urlencoded', urlencoded: [{ key: 'a', value: '1' }] } }));
  assert.deepEqual(r.req.body.urlencoded.map((kv) => kv.key), ['a', 'oauth_consumer_key', 'oauth_signature_method', 'oauth_timestamp', 'oauth_nonce', 'oauth_version', 'oauth_signature']);
  assert.equal(r.req.url, 'https://api.example.com/v1/items?x=1');
});

test('OAuth 2.0: token as header (prefix) or query; token store lookup', async () => {
  let r = await applyAuth(setAuthParams('oauth2', { accessToken: 'AT', addTokenTo: 'header', headerPrefix: 'Bearer' }), resolved());
  assert.equal(header(r.req, 'Authorization'), 'Bearer AT');
  r = await applyAuth(setAuthParams('oauth2', { accessToken: 'AT', addTokenTo: 'queryParams' }), resolved());
  assert.equal(r.req.url, 'https://api.example.com/v1/items?x=1&access_token=AT');
  r = await applyAuth(setAuthParams('oauth2', { tokenName: 'main', addTokenTo: 'header', headerPrefix: 'Token' }), resolved(), { tokens: { main: { access_token: 'FROM_STORE' } } });
  assert.equal(header(r.req, 'Authorization'), 'Token FROM_STORE');
  r = await applyAuth(setAuthParams('oauth2', { tokenName: 'x' }), resolved(), { tokens: async (p) => (p.tokenName === 'x' ? 'STR' : null) });
  assert.equal(header(r.req, 'Authorization'), 'Bearer STR');
  r = await applyAuth(setAuthParams('oauth2', { tokenName: 'none' }), resolved(), { tokens: {} });
  assert.equal(header(r.req, 'Authorization'), undefined);
});

test('OAuth 2.0 helpers: PKCE (RFC 7636 vector), authorization URL, token requests, callback, token response', () => {
  assert.equal(oauth2.codeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const pair = oauth2.pkcePair();
  assert.match(pair.codeVerifier, /^[A-Za-z0-9\-._~]{64}$/);
  assert.equal(pair.codeChallenge, nodeCrypto.createHash('sha256').update(pair.codeVerifier).digest('base64url'));
  assert.equal(oauth2.pkcePair('plain').codeChallenge.length, 64);

  const p = { authUrl: 'https://auth.example/authorize?prompt=login', accessTokenUrl: 'https://auth.example/token', clientId: 'cid', clientSecret: 'sec', redirect_uri: 'https://app/cb', scope: 'read write', grant_type: 'authorization_code_with_pkce', challengeAlgorithm: 'S256' };
  const url = new URL(oauth2.authorizationUrl(p, { state: 'st', codeVerifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk' }));
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('prompt'), 'login');
  assert.equal(url.searchParams.get('client_id'), 'cid');
  assert.equal(url.searchParams.get('scope'), 'read write');
  assert.equal(url.searchParams.get('state'), 'st');
  assert.equal(url.searchParams.get('code_challenge'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  const implicit = new URL(oauth2.authorizationUrl({ ...p, grant_type: 'implicit' }));
  assert.equal(implicit.searchParams.get('response_type'), 'token');
  assert.equal(implicit.searchParams.get('code_challenge'), null);
  assert.throws(() => oauth2.authorizationUrl({ ...p, grant_type: 'client_credentials' }));

  const form = (r) => Object.fromEntries(r.body.urlencoded.map((kv) => [kv.key, kv.value]));
  const code = oauth2.tokenRequest(p, { code: 'C0DE', codeVerifier: 'ver' });
  assert.equal(code.method, 'POST');
  assert.equal(code.url, 'https://auth.example/token');
  assert.deepEqual(form(code), { grant_type: 'authorization_code', code: 'C0DE', redirect_uri: 'https://app/cb', code_verifier: 'ver' });
  assert.equal(code.headers.find((h) => h.key === 'Authorization').value, `Basic ${Buffer.from('cid:sec').toString('base64')}`);
  const cc = oauth2.tokenRequest({ ...p, grant_type: 'client_credentials', client_authentication: 'body' });
  assert.deepEqual(form(cc), { grant_type: 'client_credentials', scope: 'read write', client_id: 'cid', client_secret: 'sec' });
  assert.ok(!cc.headers.some((h) => h.key === 'Authorization'));
  const pw = oauth2.tokenRequest({ ...p, grant_type: 'password_credentials', username: 'u', password: 'pw' });
  assert.deepEqual(form(pw), { grant_type: 'password', username: 'u', password: 'pw', scope: 'read write' });
  const rt = oauth2.tokenRequest({ ...p, refreshTokenUrl: 'https://auth.example/refresh' }, { refreshToken: 'RT' });
  assert.equal(rt.url, 'https://auth.example/refresh');
  assert.deepEqual(form(rt), { grant_type: 'refresh_token', refresh_token: 'RT', scope: 'read write' });

  assert.deepEqual(oauth2.parseCallback('https://app/cb?code=abc&state=st'), { code: 'abc', state: 'st' });
  assert.deepEqual(oauth2.parseCallback('https://app/cb#access_token=t&token_type=bearer&expires_in=3600&state=s'), { access_token: 't', token_type: 'bearer', expires_in: 3600, state: 's' });
  assert.equal(oauth2.parseCallback('https://app/cb?error=access_denied&error_description=No').error, 'access_denied');

  const ok = oauth2.parseTokenResponse(200, '{"access_token":"A","expires_in":60,"refresh_token":"R"}', 1000);
  assert.equal(ok.ok, true);
  assert.equal(ok.token.expiresAt, 61000);
  assert.equal(ok.token.token_type, 'Bearer');
  const gh = oauth2.parseTokenResponse(200, 'access_token=gho_1&scope=repo&token_type=bearer');
  assert.equal(gh.token.access_token, 'gho_1');
  const bad = oauth2.parseTokenResponse(400, '{"error":"invalid_grant","error_description":"expired"}');
  assert.deepEqual([bad.ok, bad.error, bad.error_description], [false, 'invalid_grant', 'expired']);
  assert.equal(oauth2.parseTokenResponse(200, '<html>').error, 'invalid_response');
});

test('Hawk: README vectors (header MAC, payload hash) and auth header', async () => {
  const creds = { authId: 'dh37fgj492je', authKey: 'werxhqb98rpaxn39848xrunpaw3489ruxnpa98w4rxn', algorithm: 'sha256', timestamp: '1353832234', nonce: 'j4h3g2', extraData: 'some-app-ext-data' };
  const h = hawkHeader(creds, { method: 'GET', url: 'http://example.com:8000/resource/1?b=1&a=2' });
  assert.equal(h.mac, '6R4rV5iE+NPoym+WwjeHzjAGXUtLNIxmo1vpMofpLAE=');
  assert.equal(h.header, 'Hawk id="dh37fgj492je", ts="1353832234", nonce="j4h3g2", ext="some-app-ext-data", mac="6R4rV5iE+NPoym+WwjeHzjAGXUtLNIxmo1vpMofpLAE="');
  const hp = hawkHeader({ ...creds, includePayloadHash: true }, { method: 'POST', url: 'http://example.com:8000/resource/1?b=1&a=2', payload: 'Thank you for flying Hawk', contentType: 'text/plain' });
  assert.equal(hp.hash, 'Yi9LfIIFRtBEPt74PVmbTF/xVAwPn7ub15ePICfgnuY=');
  assert.equal(hp.mac, 'aSe1DERmZuRl3pI36/9BdZmnErTw3sNzOOAUlfeKjVw=');
  const r = await applyAuth(setAuthParams('hawk', { ...creds, includePayloadHash: true, app: 'app1', delegation: 'd1' }), resolved({ method: 'POST', url: 'http://example.com:8000/resource/1?b=1&a=2', headers: [{ key: 'Content-Type', value: 'text/plain; charset=utf-8' }], body: { mode: 'raw', raw: 'Thank you for flying Hawk' } }));
  assert.match(header(r.req, 'Authorization'), /hash="Yi9LfIIFRtBEPt74PVmbTF\/xVAwPn7ub15ePICfgnuY=".*app="app1", dlg="d1"$/);
});

test('AWS SigV4: test-suite get-vanilla, get-vanilla-query-order-key-case, S3 presigned URL (AWS docs)', async () => {
  const aws = { accessKey: 'AKIDEXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 'service' };
  const now = Date.UTC(2015, 7, 30, 12, 36, 0);
  const v = awsV4Sign(aws, { method: 'GET', url: 'https://example.amazonaws.com/', headers: [], now });
  assert.equal(v.canonicalRequest, 'GET\n/\n\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\nhost;x-amz-date\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(v.authorization, 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
  assert.equal(awsV4Sign(aws, { method: 'GET', url: 'https://example.amazonaws.com/?Param2=value2&Param1=value1', headers: [], now }).signature, 'b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500');
  // through applyAuth on a Resolved request
  const r = await applyAuth(setAuthParams('awsv4', aws), resolved({ url: 'https://example.amazonaws.com/', headers: [] }), { now: () => now });
  assert.equal(header(r.req, 'X-Amz-Date'), '20150830T123600Z');
  assert.match(header(r.req, 'Authorization'), /Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31$/);
  // S3 presigned URL example from the AWS documentation
  const s3 = await applyAuth(setAuthParams('awsv4', { accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 's3', addAuthDataToQuery: true, expires: '86400' }),
    resolved({ url: 'https://examplebucket.s3.amazonaws.com/test.txt', headers: [] }), { now: () => Date.UTC(2013, 4, 24) });
  assert.match(s3.req.url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
  assert.match(s3.req.url, /X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request/);
  // session token + S3 unsigned payload header
  const st = awsV4Sign({ ...aws, service: 's3', sessionToken: 'TOKEN', unsignedPayload: true }, { method: 'PUT', url: 'https://b.s3.amazonaws.com/k', headers: [], bodyText: 'x', now });
  assert.equal(st.headers.find((h) => h.key === 'X-Amz-Content-Sha256').value, 'UNSIGNED-PAYLOAD');
  assert.match(st.authorization, /SignedHeaders=host;x-amz-content-sha256;x-amz-date;x-amz-security-token,/);
});

test('NTLM returns engine params; Akamai EdgeGrid signature recomputed independently', async () => {
  const n = await applyAuth(setAuthParams('ntlm', { username: 'u', password: 'p', domain: 'D', workstation: 'W' }), resolved());
  assert.deepEqual(n.engine.ntlm, { username: 'u', password: 'p', domain: 'D', workstation: 'W', disableRetryRequest: false });
  assert.equal(header(n.req, 'Authorization'), undefined);

  const p = { clientToken: 'akab-client', accessToken: 'akab-access', clientSecret: 'secret==', nonce: 'nonce-1', timestamp: '20240101T00:00:00+0000', headersToSign: 'X-A, X-B' };
  const req = resolved({ method: 'POST', url: 'https://akab-host.luna.akamaiapis.net/path/x?b=2&a=1', headers: [{ key: 'X-A', value: '  one   two ' }, { key: 'X-B', value: 'b' }], body: { mode: 'raw', raw: '{"k":"v"}' } });
  const r = await applyAuth({ type: 'edgegrid', edgegrid: Object.entries(p).map(([key, value]) => ({ key, value })) }, req);
  const authz = header(r.req, 'Authorization');
  const prefix = 'EG1-HMAC-SHA256 client_token=akab-client;access_token=akab-access;timestamp=20240101T00:00:00+0000;nonce=nonce-1;';
  assert.ok(authz.startsWith(prefix));
  const hm = (k, d) => nodeCrypto.createHmac('sha256', k).update(d).digest('base64');
  const data = ['POST', 'https', 'akab-host.luna.akamaiapis.net', '/path/x?b=2&a=1', 'x-a:one two\tx-b:b', nodeCrypto.createHash('sha256').update('{"k":"v"}').digest('base64'), prefix].join('\t');
  assert.equal(authz, `${prefix}signature=${hm(hm('secret==', p.timestamp), data)}`);
  const based = await applyAuth(setAuthParams('akamai', { ...p, baseURL: 'https://other.example' }), resolved({ url: 'https://ignored/p?q=1' }));
  assert.equal(based.req.url, 'https://other.example/p?q=1');
  assert.equal(edgegridAuthorization(p, { method: 'GET', url: 'https://h/', bodyText: 'ignored for GET' }).dataToSign.split('\t')[5], '');
});

test('ASAP: RS256 token with iss/sub/aud/kid/exp/jti that verifies', async () => {
  const { kp } = await keyPair('RS256');
  const privateKey = pem('PRIVATE KEY', new Uint8Array(await subtle.exportKey('pkcs8', kp.privateKey)));
  const now = 1700000000000;
  const r = await applyAuth(setAuthParams('asap', { alg: 'RS256', iss: 'svc-a', sub: 'user', aud: 'svc-b', kid: 'svc-a/key1', privateKey, exp: '600', claims: '{"scope":"x"}' }), resolved(), { now: () => now });
  const token = header(r.req, 'Authorization').replace(/^Bearer /, '');
  const { header: h, payload } = decodeJwt(token);
  assert.deepEqual(h, { alg: 'RS256', typ: 'JWT', kid: 'svc-a/key1' });
  assert.equal(payload.iss, 'svc-a');
  assert.equal(payload.sub, 'user');
  assert.equal(payload.aud, 'svc-b');
  assert.equal(payload.iat, 1700000000);
  assert.equal(payload.exp, 1700000600);
  assert.equal(payload.scope, 'x');
  assert.match(payload.jti, /^[0-9a-f-]{36}$/);
  const [a, b, s] = token.split('.');
  assert.ok(await subtle.verify('RSASSA-PKCS1-v1_5', kp.publicKey, Buffer.from(s, 'base64url'), new TextEncoder().encode(`${a}.${b}`)));
});

test('unknown auth type throws; inherit/null are no-ops', async () => {
  await assert.rejects(applyAuth({ type: 'kerberos' }, resolved()), /Unknown auth type/);
  assert.equal((await applyAuth(null, resolved())).req.headers.length, 1);
  assert.equal((await applyAuth({ type: 'inherit' }, resolved())).req.headers.length, 1);
  void b64u;
});
