// The app's request pipeline end to end in Node: the workspace (memory store), variables and scopes, pre-request
// and test scripts (the sandbox core), every auth type the local test server can verify, bodies, the runner
// (iterations, data files, setNextRequest, skipRequest, stop on error), the store, the vault, mocks — against the
// local test servers (test/servers), with fetch as the transport (the web build's path).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServers, stopServers } from '../servers/run.mjs';
import { HAWK_CREDENTIALS } from '../servers/http-server.mjs';
import { memoryStore, createStore } from '../../src/domain/store.js';
import { createWorkspace } from '../../src/workspace/workspace.js';
import { newCollection, newFolder, newRequest, newEnvironment, insertItem, setScript, exampleFrom, findItem, chainOf, cloneFresh, removeItem, contains, countItems, sortItems } from '../../src/workspace/model.js';
import { executeRequest, scopesFor } from '../../src/runner/execute.js';
import { runCollection, parseDataFile, runOrder, runPerformance, usersAt, percentile } from '../../src/runner/runner.js';
import { runScript } from '../../src/runtime/sandbox/core.js';
import { matchMock, mockAnswer, examplePath, pathScore } from '../../src/domain/mock.js';
import { setLocalHandler, systemHeaders, bodyText, decodeBody, isTextual } from '../../src/net/http.js';
import { SAMPLE_COLLECTIONS, SAMPLE_ENVIRONMENTS } from '../../src/domain/samples.js';
import { normalizeSettings, defaultSettings } from '../../src/domain/settings.js';
import { lookupFor, namesFor, variablesInScope } from '../../src/app/variables.js';
import { docsHtml } from '../../src/views/docs.js';

let urls;
before(async () => { ({ urls } = await startServers({ only: ['http'] })); });
after(async () => { setLocalHandler(null); await stopServers(); });

const sandbox = { run: (p) => runScript(p) };
const settings = () => ({ ...defaultSettings('en'), requestTimeout: 10000 });
async function fresh() {
  const workspace = createWorkspace({ store: createStore(memoryStore()) });
  await workspace.loadWorkspaces();
  await workspace.open(workspace.state.workspaces[0].id);
  return workspace;
}
function setup(workspace, { url, method = 'GET', body, auth, header, pre, test: tst } = {}) {
  const c = newCollection('C');
  c.variable = [{ key: 'base', value: urls.http }];
  const item = newRequest({ name: 'R', method, url });
  if (body) item.request.body = body;
  if (auth) item.request.auth = auth;
  if (header) item.request.header = header;
  if (pre) setScript(item, 'prerequest', pre);
  if (tst) setScript(item, 'test', tst);
  insertItem(c, item);
  workspace.addCollection(c);
  return { c, item };
}
const run = (workspace, c, item, extra = {}) => executeRequest(item, { workspace, collection: c, settings: settings(), sandbox, environmentId: workspace.state.meta.activeEnvironment, ...extra });
const json = (r) => JSON.parse(r.response.text);

test('GET resolves collection variables, query params and dynamic variables', async () => {
  const ws = await fresh();
  const { c, item } = setup(ws, { url: '{{base}}/get?a=1&id={{$randomInt}}&g={{$guid}}' });
  const r = await run(ws, c, item);
  assert.equal(r.error, null);
  assert.equal(r.response.status, 200);
  const j = json(r);
  assert.equal(j.args.a, '1');
  assert.match(j.args.id, /^\d+$/);
  assert.match(j.args.g, /^[0-9a-f-]{36}$/);
});

test('environment scope wins over collection scope; current values over initial ones', async () => {
  const ws = await fresh();
  const env = ws.addEnvironment(newEnvironment('Dev', [{ key: 'who', value: 'initial' }]));
  ws.setActiveEnvironment(env.id);
  ws.setCurrentValue(env.id, 'who', 'current');
  const { c, item } = setup(ws, { url: '{{base}}/get?who={{who}}' });
  c.variable.push({ key: 'who', value: 'collection' });
  const r = await run(ws, c, item);
  assert.equal(json(r).args.who, 'current');
});

test('POST raw JSON, urlencoded and GraphQL bodies with their content types', async () => {
  const ws = await fresh();
  let { c, item } = setup(ws, { url: '{{base}}/post', method: 'POST', body: { mode: 'raw', raw: '{"a":1,"t":"{{$timestamp}}"}', options: { raw: { language: 'json' } } } });
  let r = await run(ws, c, item);
  assert.equal(json(r).json.a, 1);
  assert.match(json(r).headers['content-type'], /application\/json/);
  ({ c, item } = setup(ws, { url: '{{base}}/post', method: 'POST', body: { mode: 'urlencoded', urlencoded: [{ key: 'x', value: 'y z' }, { key: 'off', value: '1', disabled: true }] } }));
  r = await run(ws, c, item);
  assert.deepEqual(json(r).form, { x: 'y z' });
  ({ c, item } = setup(ws, { url: '{{base}}/post', method: 'POST', body: { mode: 'graphql', graphql: { query: '{ hello }', variables: '{"v":1}' } } }));
  r = await run(ws, c, item);
  assert.equal(json(r).json.query, '{ hello }');
  assert.equal(json(r).json.variables.v, 1);
});

test('form-data text parts arrive as multipart', async () => {
  const ws = await fresh();
  const { c, item } = setup(ws, { url: '{{base}}/post', method: 'POST', body: { mode: 'formdata', formdata: [{ key: 'name', value: 'MyPostMaster', type: 'text' }, { key: 'k', value: '한글', type: 'text' }] } });
  const r = await run(ws, c, item);
  assert.equal(json(r).form.name, 'MyPostMaster');
  assert.equal(json(r).form.k, '한글');
});

test('auth: Basic, Bearer, API key (header and query) are accepted by the server', async () => {
  const ws = await fresh();
  let { c, item } = setup(ws, { url: '{{base}}/basic-auth/postman/password', auth: { type: 'basic', basic: [{ key: 'username', value: 'postman' }, { key: 'password', value: 'password' }] } });
  assert.equal(json(await run(ws, c, item)).authenticated, true);
  ({ c, item } = setup(ws, { url: '{{base}}/bearer', auth: { type: 'bearer', bearer: [{ key: 'token', value: 'abc' }] } }));
  assert.equal(json(await run(ws, c, item)).token, 'abc');
  ({ c, item } = setup(ws, { url: '{{base}}/get', auth: { type: 'apikey', apikey: [{ key: 'key', value: 'api_key' }, { key: 'value', value: 'k1' }, { key: 'in', value: 'query' }] } }));
  assert.equal(json(await run(ws, c, item)).args.api_key, 'k1');
  ({ c, item } = setup(ws, { url: '{{base}}/headers', auth: { type: 'apikey', apikey: [{ key: 'key', value: 'X-Api-Key' }, { key: 'value', value: 'k2' }, { key: 'in', value: 'header' }] } }));
  assert.equal(json(await run(ws, c, item)).headers['x-api-key'], 'k2');
});

test('auth: Digest answers the 401 challenge (MD5 and SHA-256, qop auth)', async () => {
  const ws = await fresh();
  for (const alg of ['MD5', 'SHA-256']) {
    const { c, item } = setup(ws, { url: `{{base}}/digest-auth/auth/user/pass/${alg}`, auth: { type: 'digest', digest: [{ key: 'username', value: 'user' }, { key: 'password', value: 'pass' }, { key: 'algorithm', value: alg }] } });
    const r = await run(ws, c, item);
    assert.equal(r.response.status, 200, `${alg}: ${r.response.text}`);
    assert.equal(json(r).authenticated, true);
  }
});

test('auth: OAuth 1.0a HMAC-SHA1 and Hawk signatures verify on the server', async () => {
  const ws = await fresh();
  let { c, item } = setup(ws, { url: '{{base}}/oauth1?x=1', auth: { type: 'oauth1', oauth1: [{ key: 'consumerKey', value: 'ck' }, { key: 'consumerSecret', value: 'secret' }, { key: 'signatureMethod', value: 'HMAC-SHA1' }, { key: 'addParamsToHeader', value: 'header' }] } });
  let r = await run(ws, c, item);
  assert.equal(r.response.status, 200, r.response.text);
  ({ c, item } = setup(ws, { url: '{{base}}/auth/hawk', auth: { type: 'hawk', hawk: [{ key: 'authId', value: HAWK_CREDENTIALS.id }, { key: 'authKey', value: HAWK_CREDENTIALS.key }, { key: 'algorithm', value: 'sha256' }] } }));
  r = await run(ws, c, item);
  assert.equal(r.response.status, 200, r.response.text);
});

test('auth is inherited: request → folder → collection', async () => {
  const ws = await fresh();
  const c = newCollection('C');
  c.auth = { type: 'bearer', bearer: [{ key: 'token', value: 'from-collection' }] };
  const f = newFolder('F');
  const item = newRequest({ url: `${urls.http}/bearer` });
  insertItem(f, item);
  insertItem(c, f);
  ws.addCollection(c);
  assert.equal(json(await run(ws, c, item)).token, 'from-collection');
  f.auth = { type: 'bearer', bearer: [{ key: 'token', value: 'from-folder' }] };
  assert.equal(json(await run(ws, c, item)).token, 'from-folder');
  item.request.auth = { type: 'noauth' };
  assert.equal((await run(ws, c, item)).response.status, 401);
});

test('scripts: collection → folder → request order, variables set by scripts persist as current values', async () => {
  const ws = await fresh();
  const env = ws.addEnvironment(newEnvironment('E'));
  ws.setActiveEnvironment(env.id);
  const c = newCollection('C');
  setScript(c, 'prerequest', 'pm.variables.set("order", "c");');
  const f = newFolder('F');
  setScript(f, 'prerequest', 'pm.variables.set("order", pm.variables.get("order") + "f");');
  const item = newRequest({ url: `${urls.http}/get?o={{order}}` });
  setScript(item, 'prerequest', 'pm.variables.set("order", pm.variables.get("order") + "r");');
  setScript(item, 'test', 'pm.test("status", () => pm.response.to.have.status(200)); pm.environment.set("lastArg", pm.response.json().args.o); pm.globals.set("g1", "yes");');
  insertItem(f, item); insertItem(c, f); ws.addCollection(c);
  const r = await run(ws, c, item);
  assert.equal(json(r).args.o, 'cfr');
  assert.deepEqual(r.tests.map((x) => [x.name, x.passed]), [['status', true]]);
  assert.equal(ws.currentValue(env.id, 'lastArg'), 'cfr');
  assert.equal(ws.currentValue('globals', 'g1'), 'yes');
  assert.ok(env.values.some((v) => v.key === 'lastArg'));
});

test('scripts: failing tests, script errors, pm.request changes, skipRequest', async () => {
  const ws = await fresh();
  let { c, item } = setup(ws, { url: '{{base}}/headers', pre: 'pm.request.headers.add({ key: "X-From-Script", value: "1" });', test: 'pm.test("fails", () => pm.expect(1).to.eql(2)); pm.test("header seen", () => pm.expect(pm.response.json().headers["x-from-script"]).to.eql("1"));' });
  let r = await run(ws, c, item);
  assert.deepEqual(r.tests.map((x) => x.passed), [false, true]);
  ({ c, item } = setup(ws, { url: '{{base}}/get', test: 'throw new Error("boom")' }));
  r = await run(ws, c, item);
  assert.equal(r.scriptErrors.length, 1);
  ({ c, item } = setup(ws, { url: '{{base}}/get', pre: 'pm.execution.skipRequest();' }));
  r = await run(ws, c, item);
  assert.equal(r.skipped, true);
  assert.equal(r.response, null);
});

test('pm.sendRequest from a script reaches the server', async () => {
  const ws = await fresh();
  const { c, item } = setup(ws, { url: '{{base}}/get', pre: `const r = await pm.sendRequest("${urls.http}/get?chained=1"); pm.variables.set("chained", r.json().args.chained);` });
  item.request.url = { raw: '{{base}}/get?c={{chained}}' };
  const send = async (def) => { const res = await fetch(typeof def === 'string' ? def : def.url); return { error: null, response: { code: res.status, status: res.statusText, headers: [...res.headers].map(([key, value]) => ({ key, value })), body: await res.text(), responseTime: 1 } }; };
  const r = await executeRequest(item, { workspace: ws, collection: c, settings: settings(), sandbox: { run: (p) => runScript({ ...p, sendRequest: send }) } });
  assert.equal(json(r).args.c, '1');
});

test('network errors are reported with a code; timeouts too', async () => {
  const ws = await fresh();
  let { c, item } = setup(ws, { url: 'http://127.0.0.1:1/nothing' });
  let r = await run(ws, c, item);
  assert.ok(r.error);
  ({ c, item } = setup(ws, { url: '{{base}}/delay/3' }));
  r = await executeRequest(item, { workspace: ws, collection: c, settings: { ...settings(), requestTimeout: 300 }, sandbox });
  assert.equal(r.error?.code, 'ETIMEDOUT');
});

test('responses: status codes, binary detection, charset decoding, gzip', async () => {
  const ws = await fresh();
  let { c, item } = setup(ws, { url: '{{base}}/status/418' });
  assert.equal((await run(ws, c, item)).response.status, 418);
  ({ c, item } = setup(ws, { url: '{{base}}/image/png' }));
  const img = (await run(ws, c, item)).response;
  assert.equal(img.text, null);
  assert.equal(img.bytes[1], 0x50);
  ({ c, item } = setup(ws, { url: '{{base}}/encoding/utf8' }));
  assert.match((await run(ws, c, item)).response.text, /한국어/);
  ({ c, item } = setup(ws, { url: '{{base}}/gzip' }));
  assert.equal(json(await run(ws, c, item)).gzipped, true);
  assert.equal(decodeBody(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]), ''), 'A');
  assert.equal(isTextual('application/vnd.api+json'), true);
  assert.equal(isTextual('application/octet-stream'), false);
});

test('auto headers: the app adds them and each can be switched off', () => {
  const resolved = { method: 'POST', url: 'http://x', headers: [{ key: 'Accept', value: 'text/plain' }], body: { mode: 'raw', raw: '{}', language: 'json' } };
  const keys = systemHeaders(resolved, defaultSettings('en')).map((h) => h.key);
  assert.ok(keys.includes('Content-Type') && keys.includes('User-Agent') && keys.includes('Postman-Token') && !keys.includes('Accept'));
  assert.ok(!systemHeaders(resolved, defaultSettings('en'), { 'postman-token': true }).some((h) => h.key === 'Postman-Token'));
  assert.equal(bodyText({ body: { mode: 'urlencoded', urlencoded: [{ key: 'a b', value: 'c&d' }] } }), 'a+b=c%26d');
});

test('runner: iterations with a CSV data file, data variables, stats', async () => {
  const ws = await fresh();
  const { c, item } = setup(ws, { url: '{{base}}/get?name={{name}}', test: 'pm.test("data", () => pm.expect(pm.response.json().args.name).to.eql(pm.iterationData.get("name")));' });
  void item;
  const data = parseDataFile('name,age\n"Kim, A",30\nLee,40\n', 'd.csv');
  assert.deepEqual(data, [{ name: 'Kim, A', age: '30' }, { name: 'Lee', age: '40' }]);
  const events = [];
  const r = await runCollection({ app: { workspace: ws, settings, sandbox, services: { networkOptions: () => ({}) }, logConsole: () => {} }, collection: c, data, iterations: 2, onEvent: (e) => events.push(e.type) });
  assert.equal(r.status, 'finished');
  assert.equal(r.stats.requests, 2);
  assert.equal(r.stats.passed, 2);
  assert.deepEqual(r.results.map((x) => x.iteration), [0, 1]);
  assert.ok(events.includes('start') && events.includes('done'));
  assert.deepEqual(parseDataFile('[{"a":1},{"a":2}]', 'x.json'), [{ a: 1 }, { a: 2 }]);
});

test('runner: setNextRequest jumps and stops, folder runs, stop on error, chosen requests', async () => {
  const ws = await fresh();
  const c = newCollection('Flow');
  const mk = (name, script) => { const it = newRequest({ name, url: `${urls.http}/get?n=${name}` }); if (script) setScript(it, 'test', script); insertItem(c, it); return it; };
  mk('A', 'pm.execution.setNextRequest("C");');
  mk('B');
  mk('C', 'postman.setNextRequest(null);');
  mk('D');
  ws.addCollection(c);
  const app = { workspace: ws, settings, sandbox, services: { networkOptions: () => ({}) }, logConsole: () => {} };
  let r = await runCollection({ app, collection: c });
  assert.deepEqual(r.results.map((x) => x.name), ['A', 'C']);
  r = await runCollection({ app, collection: c, requests: [c.item[1].id, c.item[3].id] });
  assert.deepEqual(r.results.map((x) => x.name), ['B', 'D']);
  const bad = newRequest({ name: 'Bad', url: 'http://127.0.0.1:1/' });
  c.item.unshift(bad);
  r = await runCollection({ app, collection: c, stopOnError: true });
  assert.equal(r.status, 'stopped');
  assert.equal(r.results.length, 1);
  const f = newFolder('F'); insertItem(f, newRequest({ name: 'InFolder', url: `${urls.http}/get` })); insertItem(c, f);
  assert.deepEqual(runOrder(c, f.id).map((x) => x.name), ['InFolder']);
});

test('runner: variable values are put back unless kept', async () => {
  const ws = await fresh();
  const { c } = setup(ws, { url: '{{base}}/get', test: 'pm.globals.set("runVar", "changed");' });
  const app = { workspace: ws, settings, sandbox, services: { networkOptions: () => ({}) }, logConsole: () => {} };
  await runCollection({ app, collection: c, keepVariableValues: false });
  assert.equal(ws.currentValue('globals', 'runVar'), undefined);
  await runCollection({ app, collection: c, keepVariableValues: true });
  assert.equal(ws.currentValue('globals', 'runVar'), 'changed');
});

test('performance test: virtual users, profile shapes, percentiles', async () => {
  assert.equal(usersAt('fixed', 10, 60, 5), 10);
  assert.ok(usersAt('ramp', 10, 60, 1) < 10 && usersAt('ramp', 10, 60, 30) === 10);
  assert.equal(usersAt('spike', 10, 60, 30), 10);
  assert.ok(usersAt('peak', 10, 60, 59) < 10);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9);
  const ws = await fresh();
  const { c } = setup(ws, { url: '{{base}}/get' });
  const r = await runPerformance({ app: { workspace: ws, settings, sandbox, services: { networkOptions: () => ({}) }, logConsole: () => {} }, collection: c, users: 3, durationSec: 2, profile: 'fixed' });
  assert.ok(r.total >= 3, `total ${r.total}`);
  assert.equal(r.errors, 0);
  assert.ok(r.p90 > 0 && r.throughput > 0);
});

test('mock servers: examples matched by method, path (params, {{vars}}), query, x-mock headers; 404; CORS preflight', () => {
  const c = newCollection('M');
  const get = newRequest({ name: 'Get user', url: '{{baseUrl}}/users/:id' });
  get.response = [exampleFrom('ok', get.request, { status: 200, statusText: 'OK', headers: [['Content-Type', 'application/json']], text: '{"id":"{{$randomInt}}"}' })];
  const list = newRequest({ name: 'List', url: 'https://api.x.com/users?page=2' });
  list.response = [exampleFrom('page2', list.request, { status: 200, headers: [], text: 'p2' }), exampleFrom('err', list.request, { status: 500, headers: [], text: 'boom' })];
  insertItem(c, get); insertItem(c, list);
  assert.equal(examplePath('{{baseUrl}}/users/:id'), '/users/:id');
  assert.ok(pathScore('/users/:id', '/users/7') > 0);
  assert.equal(pathScore('/users/:id', '/teams/7'), -1);
  assert.equal(matchMock(c, { method: 'GET', url: '/users/42', headers: [] }).ex.name, 'ok');
  assert.equal(matchMock(c, { method: 'GET', url: '/users?page=2', headers: [] }).ex.name, 'page2');
  assert.equal(matchMock(c, { method: 'GET', url: '/users?page=2', headers: [['x-mock-response-code', '500']] }).ex.name, 'err');
  assert.equal(matchMock(c, { method: 'GET', url: '/x', headers: [['x-mock-response-name', 'err']] }).ex.name, 'err');
  const answer = mockAnswer({}, c, { method: 'GET', url: '/users/1', headers: [] }, (s) => s.replace('{{$randomInt}}', '5'));
  assert.equal(answer.status, 200);
  assert.equal(answer.body, '{"id":"5"}');
  assert.equal(mockAnswer({}, c, { method: 'DELETE', url: '/none', headers: [] }).status, 404);
  assert.equal(mockAnswer({}, c, { method: 'OPTIONS', url: '/none', headers: [['origin', 'http://a']] }).status, 204);
});

test('in-app answers (web mock servers) go through the same send path', async () => {
  setLocalHandler(async (r) => (r.url.startsWith('http://mock.test.local') ? { status: 201, headers: [['Content-Type', 'text/plain']], body: 'local' } : null));
  const ws = await fresh();
  const { c, item } = setup(ws, { url: 'http://mock.test.local/x' });
  const r = await run(ws, c, item);
  setLocalHandler(null);
  assert.equal(r.response.status, 201);
  assert.equal(r.response.text, 'local');
});

test('workspace store: collections, environments, current values, history, workspaces survive a reopen', async () => {
  const backend = memoryStore();
  let ws = createWorkspace({ store: createStore(backend) });
  await ws.loadWorkspaces();
  await ws.open(ws.state.workspaces[0].id);
  const c = ws.addCollection(newCollection('Kept'));
  const env = ws.addEnvironment(newEnvironment('E', [{ key: 'k', value: 'v' }]));
  ws.setActiveEnvironment(env.id);
  ws.setCurrentValue(env.id, 'k', 'cur');
  ws.addHistory({ method: 'GET', url: 'http://x', status: 200 });
  const second = await ws.createWorkspace('Second');
  await ws.flush();
  ws = createWorkspace({ store: createStore(backend) });
  await ws.loadWorkspaces();
  await ws.open(ws.state.workspaces[0].id);
  assert.equal(ws.collection(c.info._postman_id).info.name, 'Kept');
  assert.equal(ws.activeEnvironment().name, 'E');
  assert.equal(ws.currentValue(env.id, 'k'), 'cur');
  assert.equal(ws.state.history.length, 1);
  await ws.open(second.id);
  assert.equal(ws.state.collections.length, 0);
  await ws.deleteWorkspace(second.id);
  assert.equal(ws.state.workspaces.length, 1);
});

test('vault: secrets encrypted with a password, wrong password refused, {{vault:key}} resolves', async () => {
  const ws = await fresh();
  await ws.saveVault([{ key: 'token', value: 's3cret', enabled: true }], 'pw');
  assert.ok(ws.state.vault.encrypted && !ws.state.vault.encrypted.includes('s3cret'));
  ws.lockVault();
  await assert.rejects(() => ws.unlockVault('nope'));
  await ws.unlockVault('pw');
  const { c, item } = setup(ws, { url: '{{base}}/get?t={{vault:token}}' });
  assert.equal(json(await run(ws, c, item)).args.t, 's3cret');
});

test('collection tree: find, chain, move guard, clone with fresh ids, counts, sort', () => {
  const c = newCollection('T');
  const f = newFolder('Z folder');
  const r = newRequest({ name: 'b' });
  insertItem(f, r); insertItem(c, f); insertItem(c, newRequest({ name: 'a' }));
  assert.equal(findItem(c, r.id).parent, f);
  assert.deepEqual(chainOf(c, r.id).map((n) => n.info?.name ?? n.name), ['T', 'Z folder', 'b']);
  assert.ok(contains(f, r.id));
  const copy = cloneFresh(f);
  assert.notEqual(copy.id, f.id);
  assert.notEqual(copy.item[0].id, r.id);
  assert.deepEqual(countItems(c), { folders: 1, requests: 2, examples: 0 });
  sortItems(c);
  assert.equal(c.item[0].name, 'Z folder');
  removeItem(c, r.id);
  assert.equal(countItems(c).requests, 1);
});

test('variables panel: scopes in order, shadowing, lookups and completion names (with dynamic ones)', async () => {
  const ws = await fresh();
  const env = ws.addEnvironment(newEnvironment('E', [{ key: 'x', value: 'env' }]));
  ws.setActiveEnvironment(env.id);
  ws.state.globals.values.push({ key: 'x', value: 'global', enabled: true });
  const c = newCollection('C');
  c.variable = [{ key: 'y', value: 'col' }];
  ws.addCollection(c);
  const list = variablesInScope(ws, c);
  assert.deepEqual(list.map((v) => [v.key, v.scope, v.shadowed]), [['x', 'environment', false], ['y', 'collection', false], ['x', 'globals', true]]);
  assert.equal(lookupFor(ws, c)('x').value, 'env');
  assert.ok(namesFor(ws, c).some((n) => n.name === '$guid'));
  const scopes = scopesFor(ws, { collection: c, environmentId: env.id });
  assert.equal(scopes.resolve('{{x}}-{{y}}'), 'env-col');
});

test('samples are valid collections; settings are repaired; documentation is generated', () => {
  for (const s of SAMPLE_COLLECTIONS) assert.ok(s.collection.info.name && s.collection.item.length, s.id);
  assert.equal(SAMPLE_ENVIRONMENTS[0]._postman_variable_scope, 'environment');
  const st = normalizeSettings({ requestTimeout: -5, httpVersion: 'h9', proxyMode: 'x', responseLayout: 'side', rightTab: 'nope', sidebarSection: 'mocks' }, 'en');
  assert.equal(st.requestTimeout, 0);
  assert.equal(st.httpVersion, 'auto');
  assert.equal(st.proxyMode, 'none');
  assert.equal(st.responseLayout, 'side');
  assert.equal(st.rightTab, 'docs');
  assert.equal(st.sidebarSection, 'mocks');
  const html = docsHtml(SAMPLE_COLLECTIONS[0].collection);
  assert.match(html, /<title>Postman Echo/);
  assert.match(html, /curl -X GET/);
});
