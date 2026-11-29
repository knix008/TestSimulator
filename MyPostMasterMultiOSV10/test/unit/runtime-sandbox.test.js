// src/runtime/sandbox: real-world Postman scripts run through runScript (core.js) in Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runScript, renderVisualizer } from '../../src/runtime/sandbox/core.js';
import { createScopes } from '../../src/runtime/variables.js';
import { createSandboxHost } from '../../src/runtime/sandbox/host.js';
import { createWorkerHandler } from '../../src/runtime/sandbox/protocol.js';

const jsonResponse = (body, over = {}) => ({
  code: 200,
  headers: [{ key: 'Content-Type', value: 'application/json; charset=utf-8' }, { key: 'X-Request-Id', value: 'abc-123' }, { key: 'Set-Cookie', value: 'session=s1; Path=/; HttpOnly' }],
  body: typeof body === 'string' ? body : JSON.stringify(body),
  responseTime: 87,
  ...over,
});
const userBody = { id: 7, name: 'Ann', email: 'ann@example.com', roles: ['admin', 'dev'], address: { city: 'Seoul', zip: '04524' }, token: 'tok-1', items: [{ id: 1, price: 9.5 }, { id: 2, price: 3 }] };
const sentRequest = { method: 'GET', url: 'https://api.example.com/users/7?expand=roles', headers: [{ key: 'Accept', value: 'application/json' }], body: null };
const scopesFor = () => createScopes({
  globals: [{ key: 'g1', value: 'G' }],
  collection: [{ key: 'baseUrl', value: 'https://api.example.com' }],
  environment: { name: 'Staging', values: [{ key: 'userId', value: '7' }, { key: 'old', value: 'x' }] },
});
const run = (code, over = {}) => runScript({ code, eventName: 'test', request: sentRequest, response: jsonResponse(userBody), scopes: scopesFor(), info: { requestName: 'Get user', requestId: 'r1', iteration: 0, iterationCount: 1 }, ...over });
const byName = (r) => Object.fromEntries(r.tests.map((t) => [t.name, t]));
const allPassed = (r) => { for (const t of r.tests) assert.ok(t.passed, `${t.name}: ${t.error?.message}`); assert.equal(r.error, null, r.error?.message); };

test('status, headers, body and the response matchers', async () => {
  const r = await run(`
    pm.test("Status code is 200", function () { pm.response.to.have.status(200); });
    pm.test("Status reason", () => pm.response.to.have.status("OK"));
    pm.test("ok/success", () => { pm.response.to.be.ok; pm.response.to.be.success; pm.response.to.not.be.error; pm.response.to.not.be.clientError; pm.response.to.not.be.serverError; });
    pm.test("Content-Type header is present", () => { pm.response.to.have.header("Content-Type"); pm.response.to.have.header("x-request-id", "abc-123"); pm.response.to.not.have.header("X-Nope"); });
    pm.test("header get is case-insensitive", () => pm.expect(pm.response.headers.get('content-type')).to.include('application/json'));
    pm.test("Response time is less than 200ms", () => pm.expect(pm.response.responseTime).to.be.below(200));
    pm.test("responseTime chain", () => pm.response.to.have.responseTime.below(200));
    pm.test("Body matches string", () => pm.expect(pm.response.text()).to.include("Ann"));
    pm.test("body regexp", () => pm.response.to.have.body(/"name":"Ann"/));
    pm.test("withBody / json", () => { pm.response.to.be.withBody; pm.response.to.be.json; });
    pm.test("jsonBody path/value", () => { pm.response.to.have.jsonBody('address.city', 'Seoul'); pm.response.to.have.jsonBody('roles'); pm.response.to.not.have.jsonBody('missing'); });
    pm.test("expect(response) works too", () => pm.expect(pm.response).to.have.status(200));
    pm.test("code/status/reason", () => { pm.expect(pm.response.code).to.equal(200); pm.expect(pm.response.status).to.equal('OK'); pm.expect(pm.response.reason()).to.equal('OK'); });
    pm.test("headers object and each", () => { const o = pm.response.headers.toObject(); pm.expect(o['X-Request-Id']).to.eql('abc-123'); let n = 0; pm.response.headers.each(() => n++); pm.expect(n).to.equal(3); });
    pm.test("size", () => pm.expect(pm.response.responseSize).to.be.above(10));
    pm.test("is html (fails)", () => pm.response.to.be.html);
    pm.test("status 404 (fails)", () => pm.response.to.have.status(404));
  `);
  const t = byName(r);
  for (const [name, entry] of Object.entries(t)) if (!/fails/.test(name)) assert.ok(entry.passed, `${name}: ${entry.error?.message}`);
  assert.equal(t['is html (fails)'].passed, false);
  assert.equal(t['status 404 (fails)'].passed, false);
  assert.equal(t['status 404 (fails)'].error.name, 'AssertionError');
  assert.match(t['status 404 (fails)'].error.message, /expected response to have status code 404 but got 200/);
  assert.equal(r.error, null);
});

test('status classes on other codes', async () => {
  const codes = { 201: 'success', 202: 'accepted', 301: 'redirection', 400: 'badRequest', 401: 'unauthorized', 403: 'forbidden', 404: 'notFound', 429: 'rateLimited', 500: 'serverError', 101: 'info' };
  for (const [code, prop] of Object.entries(codes)) {
    const r = await run(`pm.test('x', () => { pm.response.to.be.${prop}; ${Number(code) >= 400 ? 'pm.response.to.be.error;' : ''} pm.response.to.not.be.ok; });`, { response: { code: Number(code), headers: [], body: '' } });
    allPassed(r);
  }
  const r = await run('pm.test("reason", () => pm.response.to.have.status("Not Found"));', { response: { code: 404, headers: [], body: '' } });
  allPassed(r);
});

test('JSON values, chai expect styles, json() error is clear', async () => {
  const r = await run(`
    const jsonData = pm.response.json();
    pm.test("Your test name", function () { pm.expect(jsonData.name).to.eql("Ann"); });
    pm.test("deep", () => { pm.expect(jsonData).to.have.property('address').that.deep.equals({ city: 'Seoul', zip: '04524' }); pm.expect(jsonData.roles).to.include('admin').and.have.lengthOf(2); });
    pm.test("oneOf / members / keys", () => { pm.expect(jsonData.name).to.be.oneOf(['Ann', 'Bob']); pm.expect(jsonData.roles).to.have.members(['dev', 'admin']); pm.expect(jsonData).to.include.all.keys('id', 'email'); });
    pm.test("types", () => { pm.expect(jsonData.id).to.be.a('number'); pm.expect(jsonData.email).to.match(/@/); pm.expect(jsonData.items).to.be.an('array').that.is.not.empty; });
    pm.test("sum with lodash", () => pm.expect(_.sumBy(jsonData.items, 'price')).to.equal(12.5));
    pm.test("find", () => { const item = jsonData.items.find((i) => i.id === 2); pm.expect(item.price).to.equal(3); });
  `);
  allPassed(r);
  const bad = await run('pm.test("parse", () => pm.response.json());', { response: { code: 200, headers: [], body: '<html>oops</html>' } });
  assert.equal(bad.tests[0].passed, false);
  assert.equal(bad.tests[0].error.name, 'JSONError');
  assert.match(bad.tests[0].error.message, /not valid JSON.*<html>oops/);
});

test('JSON schema: pm.response.to.have.jsonSchema, pm.expect().to.have.jsonSchema, tv4 and ajv via require', async () => {
  const r = await run(`
    const schema = {
      "$schema": "http://json-schema.org/draft-04/schema#",
      "type": "object", "required": ["id", "name", "email"],
      "properties": { "id": { "type": "integer" }, "name": { "type": "string" }, "email": { "type": "string", "format": "email" },
        "roles": { "type": "array", "items": { "type": "string" } } }
    };
    pm.test("Schema is valid", () => pm.response.to.have.jsonSchema(schema));
    pm.test("expect jsonSchema", () => pm.expect(pm.response.json()).to.have.jsonSchema(schema));
    pm.test("schema fails", () => pm.expect({ id: 'x' }).to.have.jsonSchema(schema));
    pm.test("tv4", () => pm.expect(tv4.validate(pm.response.json(), schema)).to.be.true);
    const Ajv = require('ajv');
    const ajv = new Ajv({ allErrors: true, strict: false });
    pm.test("ajv direct", () => pm.expect(ajv.validate({ type: 'object', required: ['token'] }, pm.response.json())).to.be.true);
  `);
  const t = byName(r);
  assert.ok(t['Schema is valid'].passed, t['Schema is valid'].error?.message);
  assert.ok(t['expect jsonSchema'].passed);
  assert.equal(t['schema fails'].passed, false);
  assert.match(t['schema fails'].error.message, /satisfy schema/);
  assert.ok(t.tv4.passed, t.tv4.error?.message);
  assert.ok(t['ajv direct'].passed, t['ajv direct'].error?.message);
});

test('setting variables in every scope; changes are reported; replaceIn', async () => {
  const scopes = scopesFor();
  const r = await runScript({
    code: `
      const data = pm.response.json();
      pm.environment.set("token", data.token);
      pm.environment.unset("old");
      pm.globals.set("lastUser", data.id);
      pm.collectionVariables.set("city", data.address.city);
      pm.variables.set("local1", "L");
      console.log(pm.variables.get("local1"), pm.environment.get("token"), pm.environment.has("old"), pm.environment.name);
      console.log(pm.variables.replaceIn("{{baseUrl}}/users/{{userId}}?t={{token}}&l={{local1}}"));
      console.log(pm.environment.replaceIn("{{userId}}-{{baseUrl}}"));
      console.log(JSON.stringify(pm.environment.toObject()));
      postman.setEnvironmentVariable("legacy", "1");
      postman.setGlobalVariable("legacyG", "2");
      console.log(postman.getEnvironmentVariable("legacy"), environment.userId, globals.g1);
    `,
    response: jsonResponse(userBody), request: sentRequest, scopes,
  });
  assert.equal(r.error, null, r.error?.message);
  assert.deepEqual(r.console.map((c) => c.text), [
    'L tok-1 false Staging',
    'https://api.example.com/users/7?t=tok-1&l=L',
    '7-{{baseUrl}}',
    '{"userId":"7","token":"tok-1"}',
    '1 7 G',
  ]);
  assert.deepEqual(scopes.changes(), {
    environment: { set: { token: 'tok-1', legacy: '1' }, unset: ['old'] },
    globals: { set: { lastUser: 7, legacyG: '2' }, unset: [] },
    collection: { set: { city: 'Seoul' }, unset: [] },
    local: { set: { local1: 'L' }, unset: [] },
  });
  const cleared = await runScript({ code: 'pm.environment.clear(); pm.globals.clear();', scopes: scopesFor() });
  assert.equal(cleared.error, null);
});

test('pre-request: modify pm.request (headers, query, body, url, method) and skipRequest', async () => {
  const scopes = scopesFor();
  const request = {
    method: 'POST',
    url: { raw: '{{baseUrl}}/users?debug=1', host: ['{{baseUrl}}'], path: ['users'], query: [{ key: 'debug', value: '1' }] },
    header: [{ key: 'Accept', value: 'application/json' }, { key: 'X-Remove', value: 'me' }],
    body: { mode: 'raw', raw: '{"a":1}', options: { raw: { language: 'json' } } },
  };
  const r = await runScript({
    eventName: 'prerequest', request, scopes,
    code: `
      const ts = Date.now();
      pm.request.headers.add({ key: 'X-Timestamp', value: String(ts) });
      pm.request.headers.upsert({ key: 'accept', value: 'text/plain' });
      pm.request.removeHeader('X-Remove');
      pm.request.addHeader({ key: 'X-Sig', value: CryptoJS.HmacSHA256('msg', 'key').toString() });
      pm.request.url.query.add({ key: 'page', value: '2' });
      pm.request.url.query.remove('debug');
      pm.request.url.addQueryParams('sort=name');
      const body = JSON.parse(pm.request.body.raw);
      body.b = 2;
      pm.request.body.update(JSON.stringify(body));
      pm.request.method = 'PUT';
      console.log(pm.request.url.toString(), pm.request.url.getHost(), pm.request.url.getPath(), pm.request.url.getQueryString());
      console.log(pm.request.headers.get('X-Sig').length, pm.request.headers.has('x-remove'), pm.request.body.toString());
      console.log(request.method, request.url, request.headers['Accept'], request.data);
      pm.execution.skipRequest();
    `,
  });
  assert.equal(r.error, null, r.error?.message);
  assert.equal(r.skipRequest, true);
  assert.deepEqual(r.console.map((c) => c.text), [
    '{{baseUrl}}/users?page=2&sort=name {{baseUrl}} /users page=2&sort=name',
    '64 false {"a":1,"b":2}',
    'POST {{baseUrl}}/users?debug=1 application/json {"a":1}',
  ]);
  assert.equal(r.request.method, 'PUT');
  assert.equal(r.request.url.raw, '{{baseUrl}}/users?page=2&sort=name');
  assert.deepEqual(r.request.header.map((h) => [h.key, h.value.length > 20 ? 'long' : h.value]), [['Accept', 'text/plain'], ['X-Timestamp', r.request.header[1].value], ['X-Sig', 'long']]);
  assert.equal(r.request.body.raw, '{"a":1,"b":2}');
  // a Resolved request comes back as a Resolved request
  const rr = await runScript({ eventName: 'prerequest', request: { ...sentRequest }, code: "pm.request.headers.add({key:'X-New', value:'1'}); pm.request.url.query.upsert({key:'expand', value:'all'});" });
  assert.equal(rr.request.url, 'https://api.example.com/users/7?expand=all');
  assert.deepEqual(rr.request.headers, [{ key: 'Accept', value: 'application/json' }, { key: 'X-New', value: '1' }]);
});

test('chained pm.sendRequest: callback, promise/await, errors', async () => {
  const calls = [];
  const sendRequest = async (def) => {
    calls.push(def);
    if (def.url.includes('fail')) return { error: { name: 'Error', message: 'connect ECONNREFUSED 127.0.0.1:1', code: 'ECONNREFUSED' } };
    if (def.url.includes('login')) return { response: { code: 200, headers: [{ key: 'Content-Type', value: 'application/json' }], body: JSON.stringify({ access_token: 'AT-' + JSON.parse(def.body.raw).user }) } };
    return { response: { code: 201, headers: [], body: 'created' } };
  };
  const scopes = scopesFor();
  const r = await runScript({
    eventName: 'prerequest', scopes, sendRequest, request: sentRequest,
    code: `
      pm.sendRequest({
        url: pm.variables.replaceIn('{{baseUrl}}/login'), method: 'POST',
        header: { 'Content-Type': 'application/json' },
        body: { mode: 'raw', raw: JSON.stringify({ user: 'ann' }) }
      }, function (err, res) {
        pm.test('login ok', () => { pm.expect(err).to.be.null; pm.expect(res).to.have.status(200); });
        pm.environment.set('accessToken', res.json().access_token);
        pm.sendRequest('https://api.example.com/next', (e2, r2) => { pm.environment.set('second', r2.code); });
      });
      const res3 = await pm.sendRequest({ url: 'https://api.example.com/x', method: 'PUT', body: { mode: 'urlencoded', urlencoded: [{ key: 'a', value: '1' }] } });
      pm.test('await form', () => pm.expect(res3.text()).to.equal('created'));
      pm.sendRequest('http://fail.example', (err, res) => { pm.test('error callback', () => { pm.expect(err.message).to.include('ECONNREFUSED'); pm.expect(res).to.be.null; }); });
      try { await pm.sendRequest('http://fail.example/2'); } catch (e) { console.log('caught', e.code); }
    `,
  });
  allPassed(r);
  assert.equal(r.tests.length, 3);
  assert.equal(scopes.get('accessToken'), 'AT-ann');
  assert.equal(scopes.get('second'), 201);
  assert.deepEqual(r.console.map((c) => c.text), ['caught ECONNREFUSED']);
  assert.deepEqual(calls[0], { url: 'https://api.example.com/login', method: 'POST', header: [{ key: 'Content-Type', value: 'application/json' }], body: { mode: 'raw', raw: '{"user":"ann"}' } });
  assert.equal(calls.find((c) => c.method === 'PUT').body.urlencoded[0].key, 'a');
  assert.equal(calls.length, 5);
});

test('setNextRequest (pm.execution, postman legacy, null) and pm.info / location', async () => {
  let r = await run('pm.execution.setNextRequest("Delete user");');
  assert.equal(r.nextRequest, 'Delete user');
  r = await run('postman.setNextRequest(null);');
  assert.equal(r.nextRequest, null);
  r = await run('/* nothing */');
  assert.equal(r.nextRequest, undefined);
  r = await run('console.log(pm.info.eventName, pm.info.requestName, pm.info.requestId, pm.info.iteration, pm.info.iterationCount, pm.execution.location.join("/"), pm.execution.location.current);',
    { info: { requestName: 'Get user', requestId: 'r1', iteration: 2, iterationCount: 5, location: ['My API', 'Users', 'Get user'], current: 'Users' } });
  assert.equal(r.console[0].text, 'test Get user r1 2 5 My API/Users/Get user Users');
});

test('async tests, done callbacks, timers counted; timeouts end the script', async () => {
  let r = await run(`
    pm.test('async fn', async () => { const v = await new Promise((res) => setTimeout(() => res(3), 20)); pm.expect(v).to.equal(3); });
    pm.test('promise', () => new Promise((res) => setTimeout(res, 10)).then(() => pm.expect(1).to.equal(2)));
    pm.test('done style', (done) => { setTimeout(() => { pm.expect(true).to.be.true; done(); }, 15); });
    pm.test('done(err)', (done) => setTimeout(() => done(new Error('boom')), 5));
    setTimeout(() => pm.environment.set('late', 'yes'), 30);
    const id = setTimeout(() => pm.environment.set('never', 1), 10); clearTimeout(id);
    let n = 0; const iv = setInterval(() => { if (++n === 3) { clearInterval(iv); pm.test('interval ran 3x', () => pm.expect(n).to.equal(3)); } }, 5);
  `);
  const t = byName(r);
  assert.ok(t['async fn'].passed, t['async fn'].error?.message);
  assert.equal(t.promise.passed, false);
  assert.ok(t['done style'].passed);
  assert.equal(t['done(err)'].passed, false);
  assert.equal(t['done(err)'].error.message, 'boom');
  assert.ok(t['interval ran 3x'].passed);
  assert.equal(r.error, null);
  // timeout: an interval that is never cleared
  const scopes = scopesFor();
  r = await runScript({ code: "setInterval(() => {}, 5); pm.test('kept', () => {}); pm.test('hangs', (done) => {});", timeoutMs: 150, scopes });
  assert.equal(r.error.name, 'TimeoutError');
  assert.match(r.error.message, /timed out after 150 ms/);
  assert.equal(byName(r).kept.passed, true);
  assert.equal(byName(r).hangs.passed, false);
});

test('uncaught errors keep earlier tests; syntax errors; pm.test.skip', async () => {
  let r = await run(`
    pm.test('first', () => {});
    pm.test.skip('skipped one', () => { throw new Error('not run'); });
    undefinedFunction();
    pm.test('never', () => {});
  `);
  assert.deepEqual(r.tests.map((t) => [t.name, t.passed, t.skipped]), [['first', true, false], ['skipped one', true, true]]);
  assert.equal(r.error.name, 'ReferenceError');
  assert.match(r.error.message, /undefinedFunction/);
  r = await run('pm.test("x", () => {); ');
  assert.equal(r.error.name, 'SyntaxError');
  r = await run('pm.expect(1).to.equal(2);');
  assert.equal(r.error.name, 'AssertionError');
  r = await run('setTimeout(() => { throw new TypeError("in timer"); }, 1);');
  assert.equal(r.error.name, 'TypeError');
});

test('legacy syntax: tests[], responseBody, responseCode, responseHeaders, responseTime, JSON.parse, xml2Json, data/iteration', async () => {
  let r = await run(`
    tests["Status code is 200"] = responseCode.code === 200;
    tests["Body has Ann"] = responseBody.has ? responseBody.has("Ann") : responseBody.indexOf("Ann") > -1;
    var jsonData = JSON.parse(responseBody);
    tests["id is 7"] = jsonData.id === 7;
    tests["Content-Type is present"] = postman.getResponseHeader("Content-Type") !== undefined && responseHeaders['Content-Type'].includes('json');
    tests["Response time is less than 200ms"] = responseTime < 200;
    tests["cookie"] = postman.getResponseCookie("session").value === "s1";
    tests["data row"] = data.user === "ann" && iteration === 3;
    tests["fails"] = false;
  `, { iterationData: { user: 'ann' }, info: { iteration: 3 } });
  const t = byName(r);
  for (const [name, entry] of Object.entries(t)) assert.equal(entry.passed, name !== 'fails', name);
  r = await run(`
    const x = xml2Json(responseBody);
    tests["xml parsed"] = x.root.user.name === "Ann" && x.root.user.$.id === "7" && x.root.tag.length === 2;
  `, { response: { code: 200, headers: [{ key: 'Content-Type', value: 'application/xml' }], body: '<?xml version="1.0"?><root><user id="7"><name>Ann</name></user><tag>a</tag><tag>b</tag></root>' } });
  allPassed(r);
  assert.equal(r.tests.length, 1);
});

test('require(): lodash, crypto-js, moment, uuid, chai, cheerio, xml2js, atob/btoa, buffer, csv-parse, url, querystring, util, events, jsonpath-plus', async () => {
  const r = await run(`
    const _l = require('lodash'); pm.test('lodash', () => pm.expect(_l.chunk([1,2,3], 2)).to.eql([[1,2],[3]]));
    const CJ = require('crypto-js'); pm.test('crypto-js', () => { pm.expect(CJ.MD5('abc').toString()).to.equal('900150983cd24fb0d6963f7d28e17f72'); pm.expect(CJ.enc.Base64.stringify(CJ.enc.Utf8.parse('hi'))).to.equal('aGk='); });
    const moment = require('moment'); pm.test('moment', () => pm.expect(moment.utc('2024-01-02T03:04:05Z').format('YYYY/MM/DD HH:mm')).to.equal('2024/01/02 03:04'));
    const uuid = require('uuid'); pm.test('uuid', () => { pm.expect(uuid.v4()).to.match(/^[0-9a-f-]{36}$/); pm.expect(uuid.validate(uuid.v4())).to.be.true; });
    const chai = require('chai'); pm.test('chai assert', () => chai.assert.deepEqual({ a: 1 }, { a: 1 }));
    const cheerio = require('cheerio'); pm.test('cheerio', () => { const $ = cheerio.load('<ul><li class="x">A</li><li>B</li></ul>'); pm.expect($('li').length).to.equal(2); pm.expect($('.x').text()).to.equal('A'); });
    const xml2js = require('xml2js');
    xml2js.parseString('<root><a k="1">x</a><a>y</a></root>', (err, res) => { pm.test('xml2js', () => { pm.expect(err).to.be.null; pm.expect(res.root.a[0]._).to.equal('x'); pm.expect(res.root.a[0].$.k).to.equal('1'); pm.expect(res.root.a[1]).to.equal('y'); }); });
    const parsed = await new xml2js.Parser({ explicitArray: false }).parseStringPromise('<r><v>1</v></r>');
    pm.test('xml2js promise', () => pm.expect(parsed.r.v).to.equal('1'));
    pm.test('atob/btoa', () => { pm.expect(btoa('user:pass')).to.equal('dXNlcjpwYXNz'); pm.expect(require('atob')('aGk=')).to.equal('hi'); });
    const { Buffer: B } = require('buffer');
    pm.test('buffer', () => { pm.expect(B.from('héllo').toString('base64')).to.equal('aMOpbGxv'); pm.expect(B.from('aMOpbGxv', 'base64').toString()).to.equal('héllo'); pm.expect(B.from('ff00', 'hex').length).to.equal(2); pm.expect(B.concat([B.from('a'), B.from('b')]).toString()).to.equal('ab'); pm.expect(B.byteLength('é')).to.equal(2); pm.expect(Buffer.from('x').toString('hex')).to.equal('78'); });
    const parse = require('csv-parse/lib/sync');
    pm.test('csv', () => { const rows = parse('name,age\\n"Doe, J",30\\nAnn,5\\n', { columns: true, skip_empty_lines: true }); pm.expect(rows).to.eql([{ name: 'Doe, J', age: '30' }, { name: 'Ann', age: '5' }]); });
    const url = require('url'); pm.test('url', () => { const u = url.parse('https://a.example:8080/p/q?x=1#h', true); pm.expect(u.hostname).to.equal('a.example'); pm.expect(u.query.x).to.equal('1'); pm.expect(new url.URL('https://b/c').pathname).to.equal('/c'); });
    const qs = require('querystring'); pm.test('querystring', () => { pm.expect(qs.stringify({ a: 'b c', d: [1, 2] })).to.equal('a=b%20c&d=1&d=2'); pm.expect(qs.parse('a=1&b=x+y')).to.eql({ a: '1', b: 'x y' }); });
    const util = require('util'); pm.test('util', () => { pm.expect(util.format('%s=%d %j', 'n', 5, { a: 1 })).to.equal('n=5 {"a":1}'); pm.expect(util.inspect({ a: [1] })).to.equal('{ a: [ 1 ] }'); });
    const EventEmitter = require('events'); pm.test('events', () => { const e = new EventEmitter(); let got; e.once('x', (v) => { got = v; }); e.emit('x', 5); e.emit('x', 6); pm.expect(got).to.equal(5); });
    const { JSONPath } = require('jsonpath-plus'); pm.test('jsonpath', () => pm.expect(JSONPath({ path: '$.items[*].id', json: pm.response.json() })).to.eql([1, 2]));
    pm.test('tv4 global & _ global', () => { pm.expect(_.isEqual(1, 1)).to.be.true; pm.expect(typeof CryptoJS.SHA256).to.equal('function'); });
    pm.test('unknown module', () => pm.expect(() => require('fs')).to.throw(/Cannot find module 'fs'/));
  `);
  allPassed(r);
  assert.equal(r.tests.length, 18);
});

test('pm.cookies and the cookie jar (domain checks)', async () => {
  const cookies = [
    { name: 'sid', value: 'jar1', domain: 'api.example.com', path: '/', hostOnly: true },
    { name: 'pref', value: 'dark', domain: 'example.com', path: '/' },
    { name: 'other', value: 'x', domain: 'other.org', path: '/' },
  ];
  const r = await run(`
    pm.test('pm.cookies', () => {
      pm.expect(pm.cookies.has('sid')).to.be.true;
      pm.expect(pm.cookies.get('pref')).to.equal('dark');
      pm.expect(pm.cookies.has('other')).to.be.false;
      pm.expect(pm.cookies.get('session')).to.equal('s1');
      pm.expect(pm.cookies.toObject()).to.include({ sid: 'jar1', session: 's1' });
      pm.expect(pm.response.cookies.get('session')).to.equal('s1');
    });
    const jar = pm.cookies.jar();
    jar.set('https://api.example.com', 'added', 'v1', (err, cookie) => { pm.test('set', () => { pm.expect(err).to.be.null; pm.expect(cookie.name).to.equal('added'); }); });
    jar.set('https://api.example.com', { name: 'wide', value: 'w', domain: 'example.com' }, (err) => pm.test('set parent domain', () => pm.expect(err).to.be.null));
    jar.set('https://api.example.com', { name: 'evil', value: 'e', domain: 'evil.com' }, (err) => pm.test('domain mismatch', () => pm.expect(err.message).to.include('does not match')));
    jar.get('https://api.example.com/path', 'pref', (err, value) => pm.test('get', () => pm.expect(value).to.equal('dark')));
    const all = await jar.getAll('https://www.example.com');
    pm.test('getAll by domain', () => pm.expect(all.map((c) => c.name).sort()).to.eql(['pref', 'wide']));
    jar.unset('https://api.example.com', 'sid', (err) => pm.test('unset', () => pm.expect(err).to.be.null));
  `, { cookies });
  allPassed(r);
  assert.equal(r.tests.length, 7);
  assert.equal(r.cookiesChanged, true);
  assert.deepEqual(r.cookies.map((c) => c.name).sort(), ['added', 'other', 'pref', 'wide']);
  assert.equal(r.cookies.find((c) => c.name === 'added').hostOnly, true);
});

test('visualizer: pm.visualizer.set and renderVisualizer (Handlebars + pm.getData)', async () => {
  const r = await run(`
    const template = \`<table>{{#each response.items}}<tr><td>{{id}}</td><td>{{price}}</td></tr>{{/each}}</table>
      <script>pm.getData(function (err, data) { document.title = data.response.items.length; });</script>\`;
    pm.visualizer.set(template, { response: pm.response.json() });
  `);
  assert.equal(r.error, null);
  assert.ok(r.visualizer.template.includes('{{#each response.items}}'));
  assert.equal(r.visualizer.data.response.items.length, 2);
  // exactly what the app passes: the sandbox result's options, null when the script gave none
  assert.equal(r.visualizer.options, null);
  const html = renderVisualizer(r.visualizer.template, r.visualizer.data, r.visualizer.options);
  assert.match(html, /<tr><td>1<\/td><td>9.5<\/td><\/tr><tr><td>2<\/td><td>3<\/td><\/tr>/);
  assert.match(html, /window\.pm=\{getData:/);
  assert.ok(renderVisualizer('{{x}}', { x: '<b>' }).includes('&lt;b&gt;'));
  assert.ok(!renderVisualizer('ok', { s: '</script><script>alert(1)</script>' }).includes('</script><script>alert'));
  const pre = await runScript({ eventName: 'prerequest', code: 'pm.visualizer.set("x", {});' });
  assert.equal(pre.visualizer, null);
  assert.equal(pre.console[0].level, 'warn');
});

test('console levels and formatting; script globals do not leak; blocked host globals', async () => {
  const r = await run(`
    console.log('a', 1, { b: [1, 2] }, null, undefined);
    console.info('info'); console.warn('warn'); console.error(new Error('err')); console.debug('%s-%d', 'x', 42);
    leaked = 1; var alsoLocal = 2;
    console.log(typeof process, typeof fetch, typeof require, globalThis === this, typeof window.pm);
  `);
  assert.deepEqual(r.console.map((c) => c.level), ['log', 'info', 'warn', 'error', 'debug', 'log']);
  assert.equal(r.console[0].text, "a 1 { b: [ 1, 2 ] } null undefined");
  assert.match(r.console[3].text, /Error: err/);
  assert.equal(r.console[4].text, 'x-42');
  assert.equal(r.console[5].text, 'undefined undefined function true object');
  assert.equal(globalThis.leaked, undefined);
  assert.equal(globalThis.alsoLocal, undefined);
});

test('iterationData, vault, collection runner style scripts', async () => {
  const scopes = createScopes({ data: { email: 'a@b.c', expected: 201 }, vault: [{ key: 'apiKey', value: 'V-1' }], environment: [] });
  const r = await runScript({
    code: `
      pm.test('row', () => { pm.expect(pm.iterationData.get('email')).to.equal('a@b.c'); pm.expect(pm.iterationData.toObject()).to.have.property('expected', 201); });
      pm.test('variables see data', () => pm.expect(pm.variables.get('expected')).to.equal(201));
      const key = await pm.vault.get('apiKey');
      pm.test('vault', () => pm.expect(key).to.equal('V-1'));
      await pm.vault.set('newKey', 'N');
      if (pm.info.iteration === pm.info.iterationCount - 1) postman.setNextRequest(null);
    `,
    response: { code: 201, headers: [], body: '' }, scopes, info: { iteration: 4, iterationCount: 5 },
  });
  allPassed(r);
  assert.equal(r.nextRequest, null);
  assert.deepEqual(scopes.changes().vault, { set: { newKey: 'N' }, unset: [] });
});

// ───────────────────────── host.js with an in-process fake worker (the real module Worker exists only in browsers)
function fakeWorkerFactory(log = []) {
  return () => {
    const w = {
      onmessage: null, onerror: null, terminated: false,
      postMessage(msg) { if (!w.terminated) queueMicrotask(() => handler(JSON.parse(JSON.stringify(msg)))); },
      terminate() { w.terminated = true; log.push('terminate'); },
    };
    const handler = createWorkerHandler((m) => { if (!w.terminated) queueMicrotask(() => w.onmessage?.({ data: JSON.parse(JSON.stringify(m)) })); });
    log.push('create');
    return w;
  };
}

test('sandbox host: serialises scopes, applies changes, answers sendRequest, runs one at a time', async () => {
  const log = [];
  const host = createSandboxHost({ createWorker: fakeWorkerFactory(log), sendRequest: async (def) => ({ response: { code: 200, headers: [], body: `echo ${def.url}` } }) });
  const scopes = scopesFor();
  const [a, b] = await Promise.all([
    host.run({ code: "pm.environment.set('fromWorker', pm.environment.get('userId') + '!'); const r = await pm.sendRequest('https://x/y'); pm.test('echo', () => pm.expect(r.text()).to.equal('echo https://x/y'));", scopes, response: jsonResponse(userBody), request: sentRequest }),
    host.run({ code: "pm.globals.set('second', pm.environment.get('fromWorker'));", scopes }),
  ]);
  assert.equal(a.error, null, a.error?.message);
  assert.ok(a.tests[0].passed, a.tests[0].error?.message);
  assert.equal(scopes.get('fromWorker'), '7!');
  assert.equal(b.error, null);
  assert.equal(scopes.get('second', 'globals'), '7!', 'the second run saw the first run\'s change');
  assert.deepEqual(log, ['create'], 'one worker kept');
  host.terminate();
});

test('sandbox host: a worker that never answers is terminated and recreated', async () => {
  const log = [];
  let n = 0;
  const factory = fakeWorkerFactory(log);
  const host = createSandboxHost({
    graceMs: 10,
    createWorker: () => {
      n++;
      if (n === 1) return { postMessage() {}, terminate() { log.push('terminate-stuck'); } }; // e.g. while (true) {}
      return factory();
    },
  });
  const stuck = await host.run({ code: 'while (true) {}', timeoutMs: 50 });
  assert.equal(stuck.error.name, 'TimeoutError');
  assert.ok(log.includes('terminate-stuck'));
  const next = await host.run({ code: "pm.test('fresh worker', () => {});" });
  assert.equal(next.tests[0].passed, true);
  assert.equal(n, 2);
  host.terminate();
});
