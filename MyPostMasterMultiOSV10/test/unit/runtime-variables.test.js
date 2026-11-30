// src/runtime/variables.js + dynamic.js: scopes, {{variable}} resolution, request resolution, dynamic variables.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScopes, resolve, resolveRequest, variablesIn, SCOPE_ORDER } from '../../src/runtime/variables.js';
import { DYNAMIC_VARIABLES, dynamicValue } from '../../src/runtime/dynamic.js';

const all = () => createScopes({
  globals: [{ key: 'v', value: 'globals' }, { key: 'g', value: 'G' }],
  collection: [{ key: 'v', value: 'collection' }, { key: 'c', value: 'C' }],
  environment: { name: 'Dev', values: [{ key: 'v', value: 'environment', enabled: true }, { key: 'e', value: 'E' }, { key: 'off', value: 'x', enabled: false }] },
  data: { v: 'data', d: 'D' },
  local: [{ key: 'v', value: 'local' }],
  vault: [{ key: 'secret', value: 's3cr3t' }],
});

test('scope order: local → data → environment → collection → globals', () => {
  assert.deepEqual(SCOPE_ORDER, ['local', 'data', 'environment', 'collection', 'globals']);
  const s = all();
  assert.equal(resolve('{{v}}', s), 'local');
  s.unset('local', 'v');
  assert.equal(resolve('{{v}}', s), 'data');
  s.unset('data', 'v');
  assert.equal(resolve('{{v}}', s), 'environment');
  s.unset('environment', 'v');
  assert.equal(resolve('{{v}}', s), 'collection');
  s.unset('collection', 'v');
  assert.equal(resolve('{{v}}', s), 'globals');
  s.unset('globals', 'v');
  const un = new Set();
  assert.equal(resolve('{{v}}', s, { unresolved: un }), '{{v}}');
  assert.deepEqual([...un], ['v']);
  assert.equal(resolve('{{g}}{{c}}{{e}}{{d}}', s), 'GCED');
});

test('disabled variables are ignored; scope helpers', () => {
  const s = all();
  assert.equal(s.has('off'), false);
  assert.equal(s.get('off'), undefined);
  assert.equal(s.names.environment, 'Dev');
  assert.equal(s.scopeOf('c'), 'collection');
  assert.deepEqual(s.toObject('environment'), { v: 'environment', e: 'E' });
  assert.equal(s.toObject().v, 'local');
  assert.equal(s.list('environment').length, 3);
});

test('changes() reports what was set and unset per scope', () => {
  const s = all();
  s.set('environment', 'token', 'abc');
  s.set('environment', 'e', 'E2');
  s.unset('globals', 'g');
  s.set('collection', 'tmp', 1);
  s.unset('collection', 'tmp');
  s.clear('local');
  assert.deepEqual(s.changes(), {
    environment: { set: { token: 'abc', e: 'E2' }, unset: [] },
    globals: { set: {}, unset: ['g'] },
    collection: { set: {}, unset: ['tmp'] },
    local: { set: {}, unset: ['v'] },
  });
  const copy = createScopes(all().serialize().scopes);
  copy.applyChanges(s.changes());
  assert.equal(copy.get('token'), 'abc');
  assert.equal(copy.get('g', 'globals'), undefined);
});

test('recursion up to depth 10, self references stop', () => {
  const s = createScopes({ environment: { a: '{{b}}', b: '{{c}}-x', c: 'end', loop: '{{loop}}' } });
  assert.equal(resolve('[{{a}}]', s), '[end-x]');
  const deep = {};
  for (let i = 0; i < 9; i++) deep[`v${i}`] = `{{v${i + 1}}}`;
  deep.v9 = 'bottom';
  assert.equal(resolve('{{v0}}', createScopes({ globals: deep })), 'bottom');
  const un = new Set();
  assert.equal(resolve('{{loop}}', s, { unresolved: un }), '{{loop}}');
  assert.ok(un.has('loop'));
});

test('dynamic variables per occurrence, vault, unknown kept', () => {
  const s = all();
  const out = resolve('{{$guid}} {{$guid}}', s);
  const [a, b] = out.split(' ');
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(a, b);
  assert.match(resolve('{{$timestamp}}', s), /^\d{10}$/);
  assert.ok(!Number.isNaN(Date.parse(resolve('{{$isoTimestamp}}', s))));
  assert.match(resolve('{{$randomInt}}', s), /^\d{1,4}$/);
  assert.equal(resolve('{{vault:secret}}', s), 's3cr3t');
  const un = new Set();
  assert.equal(resolve('{{vault:nope}} {{$notAThing}} {{missing}}', s, { unresolved: un }), '{{vault:nope}} {{$notAThing}} {{missing}}');
  assert.deepEqual([...un].sort(), ['$notAThing', 'missing', 'vault:nope']);
  assert.equal(resolve('{{$guid}}', s, { dynamic: false }), '{{$guid}}');
  assert.equal(resolve('{{ spaced }}', createScopes({ globals: { ' spaced ': 'ok' } })), 'ok');
  assert.equal(resolve('{{obj}}', createScopes({ globals: { obj: { a: 1 } } })), '{"a":1}');
});

test('variablesIn lists names in order', () => {
  assert.deepEqual(variablesIn('{{a}}/{{b}}?x={{a}}&{{$guid}}&{{vault:k}}'), ['a', 'b', '$guid', 'vault:k']);
  assert.deepEqual(variablesIn(''), []);
});

test('every dynamic variable produces a value (≈200 of them)', () => {
  assert.ok(DYNAMIC_VARIABLES.length >= 190, `${DYNAMIC_VARIABLES.length}`);
  const names = new Set();
  for (const d of DYNAMIC_VARIABLES) {
    assert.ok(d.name.startsWith('$') && d.description, d.name);
    assert.ok(!names.has(d.name), `duplicate ${d.name}`);
    names.add(d.name);
    const v = d.example();
    assert.equal(typeof v, 'string', d.name);
    assert.ok(v.length > 0, d.name);
  }
  for (const n of ['$guid', '$timestamp', '$isoTimestamp', '$randomUUID', '$randomAlphaNumeric', '$randomBoolean', '$randomIP', '$randomIPV6', '$randomMACAddress',
    '$randomPassword', '$randomLocale', '$randomUserAgent', '$randomProtocol', '$randomSemver', '$randomFirstName', '$randomPhoneNumber', '$randomCity', '$randomHexColor',
    '$randomDateFuture', '$randomBankAccountIban', '$randomBankAccountBic', '$randomBitcoin', '$randomEmail', '$randomUrl', '$randomLoremParagraphs', '$randomImageUrl',
    '$randomDatabaseEngine', '$randomCompanyName', '$randomCatchPhrase', '$randomProductName', '$randomMimeType', '$randomFilePath', '$randomIngverb']) assert.ok(names.has(n), n);
  assert.match(dynamicValue('$randomIP'), /^\d+\.\d+\.\d+\.\d+$/);
  assert.match(dynamicValue('randomMACAddress'), /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/);
  assert.match(dynamicValue('$randomSemver'), /^\d+\.\d+\.\d+$/);
  assert.match(dynamicValue('$randomHexColor'), /^#[0-9a-f]{6}$/);
  assert.equal(dynamicValue('$randomPassword').length, 15);
  assert.ok(['true', 'false'].includes(dynamicValue('$randomBoolean')));
  assert.equal(dynamicValue('$nope'), undefined);
  // IBAN checksum (mod 97 == 1)
  for (let i = 0; i < 20; i++) {
    const iban = dynamicValue('$randomBankAccountIban');
    const r = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
    let rem = 0;
    for (const ch of r) rem = (rem * 10 + Number(ch)) % 97;
    assert.equal(rem, 1, iban);
  }
  // Luhn
  const cc = dynamicValue('$randomCreditCardNumber');
  let sum = 0;
  [...cc].reverse().forEach((d, i) => { let n = Number(d); if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; });
  assert.equal(sum % 10, 0, cc);
});

const req = (over = {}) => ({
  method: 'POST',
  url: {
    raw: '{{base}}/users/:id/items?q={{q}}&off=1#top',
    host: ['{{base}}'], path: ['users', ':id', 'items'],
    query: [{ key: 'q', value: '{{q}}' }, { key: 'off', value: '1', disabled: true }, { key: 'flag', value: null }],
    variable: [{ key: 'id', value: '{{userId}}' }],
    hash: 'top',
  },
  header: [{ key: 'X-A', value: '{{q}}' }, { key: 'X-Off', value: '1', disabled: true }, { key: '', value: 'empty key' }],
  body: { mode: 'raw', raw: '{"name":"{{name}}"}', options: { raw: { language: 'json' } } },
  ...over,
});
const scopes = () => createScopes({ environment: { base: 'https://api.example.com', q: 'a b&c', userId: '42', name: 'Ann' } });

test('resolveRequest: url, path variables, enabled query only, hash, encoding', () => {
  const r = resolveRequest(req(), scopes());
  assert.equal(r.method, 'POST');
  assert.equal(r.url, 'https://api.example.com/users/42/items?q=a%20b%26c&flag#top');
  assert.deepEqual(r.headers, [{ key: 'X-A', value: 'a b&c' }, { key: 'Content-Type', value: 'application/json' }]);
  assert.deepEqual(r.body, { mode: 'raw', raw: '{"name":"Ann"}', language: 'json' });
  assert.deepEqual(r.unresolved, []);
  assert.equal(r.options.followRedirects, true);
  assert.equal(r.options.maxRedirects, 10);
  assert.equal(r.options.strictSSL, true);
});

test('resolveRequest: string url, default protocol, unresolved, disableUrlEncoding', () => {
  const r = resolveRequest({ method: 'get', url: 'example.com/a b?x={{nope}}', header: [] }, createScopes({}));
  assert.equal(r.url, 'http://example.com/a%20b?x={{nope}}');
  assert.deepEqual(r.unresolved, ['nope']);
  const raw = resolveRequest({ method: 'GET', url: 'http://example.com/a b?x=1 2' }, createScopes({}), { protocolProfileBehavior: { disableUrlEncoding: true } });
  assert.equal(raw.url, 'http://example.com/a b?x=1 2');
  const pct = resolveRequest({ method: 'GET', url: 'http://example.com/%E2%9C%93?q=caf%C3%A9&r=é' }, createScopes({}));
  assert.equal(pct.url, 'http://example.com/%E2%9C%93?q=caf%C3%A9&r=%C3%A9');
});

test('resolveRequest: body modes, pruning and settings', () => {
  const s = scopes();
  const form = resolveRequest(req({ body: { mode: 'urlencoded', urlencoded: [{ key: 'a', value: '{{name}}' }, { key: 'b', value: 'x', disabled: true }] } }), s);
  assert.deepEqual(form.body, { mode: 'urlencoded', urlencoded: [{ key: 'a', value: 'Ann' }] });
  assert.ok(form.headers.some((h) => h.key === 'Content-Type' && h.value === 'application/x-www-form-urlencoded'));
  const fd = resolveRequest(req({ body: { mode: 'formdata', formdata: [{ key: 't', value: '{{name}}', type: 'text' }, { key: 'f', type: 'file', src: ['/a.png', '/b.png'] }, { key: 'off', value: '1', type: 'text', disabled: true }] } }), s);
  assert.deepEqual(fd.body.formdata, [{ key: 't', type: 'text', value: 'Ann' }, { key: 'f', type: 'file', src: '/a.png' }, { key: 'f', type: 'file', src: '/b.png' }]);
  assert.ok(!fd.headers.some((h) => h.key === 'Content-Type'));
  const gql = resolveRequest(req({ body: { mode: 'graphql', graphql: { query: 'query { user(id: "{{userId}}") { id } }', variables: '{"n":"{{name}}"}' } } }), s);
  assert.deepEqual(gql.body, { mode: 'graphql', graphql: { query: 'query { user(id: "42") { id } }', variables: '{"n":"Ann"}' } });
  const file = resolveRequest(req({ body: { mode: 'file', file: { src: '/tmp/x.bin' } } }), s);
  assert.deepEqual(file.body, { mode: 'file', file: { src: '/tmp/x.bin' } });
  assert.equal(resolveRequest(req({ method: 'GET' }), s).body, null);
  assert.ok(resolveRequest(req({ method: 'GET' }), s, { protocolProfileBehavior: { disableBodyPruning: true } }).body);
  assert.equal(resolveRequest(req({ body: { mode: 'raw', raw: 'x', disabled: true } }), s).body, null);
  assert.equal(resolveRequest(req({ body: { mode: 'none' } }), s).body, null);
  const o = resolveRequest(req(), s, { protocolProfileBehavior: { followRedirects: false, strictSSL: false, requestTimeout: 5000, protocolVersion: 'http2' }, settings: { maxRedirects: 3, disableCookies: true } }).options;
  assert.deepEqual(o, { followRedirects: false, maxRedirects: 3, followOriginalHttpMethod: false, followAuthorizationHeader: false, strictSSL: false, timeoutMs: 5000, protocolVersion: 'http2', disableCookies: true });
  const explicitCt = resolveRequest(req({ header: [{ key: 'content-type', value: 'application/vnd.api+json' }] }), s);
  assert.deepEqual(explicitCt.headers, [{ key: 'content-type', value: 'application/vnd.api+json' }]);
});
