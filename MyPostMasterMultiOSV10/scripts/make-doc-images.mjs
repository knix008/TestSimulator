// Pictures for the user's guide (doc/UsersGuide*.md), the tutorial (doc/Tutorial*.md) and the in-app tour: the web
// build in headless Edge (the E2E harness) against the local test servers (test/servers/run.mjs), every scene in
// Korean and English, saved as WebP in doc/images/{ko,en}/:
//   guide-<name>.webp     one or more per chapter of the user's guide (GUIDE below)
//   tutorial-<name>.webp  one per step of the tutorial document (TUTORIAL below)
//   tour-<step>.webp      every step of the in-app tour (src/ui/tutorial.js)
// Only data the script makes (a collection and an environment for the local server, the built-in samples) — never
// the user's files; the browser has its own temporary profile. The print window is only shown, never printed.
// At the end every picture the four documents reference is checked to exist.
//   npm run docs:images                      all pictures, then npm run build:docs puts them in the pages
//   npm run docs:images -- --only guide|tutorial|tour
//   MYPM_DOC_SCENES=<regex>                  only the scenes whose name matches (e.g. after fixing one)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebApp } from '../test/e2e/web.harness.mjs';
import { startServers, stopServers } from '../test/servers/run.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const pick = process.env.MYPM_DOC_SCENES ? new RegExp(process.env.MYPM_DOC_SCENES) : null;
const WIDTH = 1440;
const HEIGHT = 900;

// Helpers installed in the page (window.__d): the sample data of the pictures and small steps the scenes share.
const HELPERS = String.raw`(() => {
  const A = window.__mypm; const T = window.__t; const U = window.__urls;
  const NAMES = {
    ko: { collection: '로컬 시험 서버', folder: '응답 형식', json: 'JSON 받기', query: '쿼리 매개변수', post: 'JSON 보내기', bearer: 'Bearer 인증', xml: 'XML 받기', env: '로컬', example: '성공 예시' },
    en: { collection: 'Local test server', folder: 'Response formats', json: 'Get JSON', query: 'Query params', post: 'Send JSON', bearer: 'Bearer auth', xml: 'Get XML', env: 'Local', example: 'Success example' },
  };
  const ev = (listen, code) => ({ listen, script: { type: 'text/javascript', exec: code.split('\n') } });
  const TEST = 'pm.test("Status code is 200", function () {\n    pm.response.to.have.status(200);\n});\npm.test("Body is JSON", function () {\n    pm.response.to.be.json;\n});\npm.test("Response time below 500 ms", function () {\n    pm.expect(pm.response.responseTime).to.be.below(500);\n});';
  const D = {
    ids: null, lang: 'ko',
    get n() { return NAMES[D.lang]; },
    /** The collection and environment of the pictures, made fresh in the current language. */
    async setup(lang) {
      D.lang = lang;
      if (D.ids) { await A.workspace.removeCollection(D.ids.col).catch(() => {}); A.workspace.removeEnvironment(D.ids.env); }
      const m = await import('/src/workspace/model.js');
      const n = D.n;
      const c = A.app.newCollection(n.collection);
      c.info.description = lang === 'en' ? 'Requests to the local test server (node test/servers/run.mjs).' : '로컬 시험 서버(node test/servers/run.mjs)로 보내는 요청입니다.';
      c.variable = [{ key: 'page', value: '1', type: 'string' }];
      const json = A.app.newRequest({ name: n.json, url: '{{base}}/json' }); json.event = [ev('test', TEST)];
      json.response = [A.app.exampleFrom(n.example, json.request, { status: 200, statusText: 'OK', headers: [['Content-Type', 'application/json']], text: '{\n  "id": 1,\n  "name": "MyPostMaster",\n  "tags": ["api", "client"]\n}' })];
      const query = A.app.newRequest({ name: n.query, url: '{{base}}/get?page={{page}}&size=10' }); query.event = [ev('test', 'pm.test("page echoed", function () {\n    pm.expect(pm.response.json().args.page).to.eql("1");\n});')];
      const post = A.app.newRequest({ name: n.post, method: 'POST', url: '{{base}}/post' });
      post.request.header = [{ key: 'Content-Type', value: 'application/json' }];
      post.request.body = { mode: 'raw', raw: '{\n  "name": "MyPostMaster",\n  "id": "{{$randomInt}}",\n  "when": "{{$isoTimestamp}}"\n}', options: { raw: { language: 'json' } } };
      post.event = [ev('test', 'pm.test("Body echoed", function () {\n    pm.expect(pm.response.json().json.name).to.eql("MyPostMaster");\n});')];
      const bearer = A.app.newRequest({ name: n.bearer, url: '{{base}}/bearer' }); bearer.request.auth = { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] };
      const xml = A.app.newRequest({ name: n.xml, url: '{{base}}/xml' });
      const folder = m.newFolder(n.folder);
      A.app.insertItem(folder, json); A.app.insertItem(folder, xml);
      A.app.insertItem(c, folder); A.app.insertItem(c, query); A.app.insertItem(c, post); A.app.insertItem(c, bearer);
      A.workspace.addCollection(c, 0);
      const env = A.workspace.addEnvironment({ id: 'docenv' + Date.now().toString(36), name: n.env, color: '#30a46c', _postman_variable_scope: 'environment',
        values: [{ key: 'base', value: U.http, type: 'default', enabled: true }, { key: 'token', value: 'secret-token', type: 'secret', enabled: true }, { key: 'user', value: 'ada', type: 'default', enabled: true }] });
      A.workspace.setActiveEnvironment(env.id);
      A.workspace.clearHistory();
      A.state.console.length = 0;
      D.ids = { col: c.info._postman_id, env: env.id, json: json.id, query: query.id, post: post.id, bearer: bearer.id, xml: xml.id, folder: folder.id };
      A.app.updateSettings({ sidebarOpen: [c.info._postman_id, folder.id] }, { quiet: true });
    },
    col: () => A.workspace.collection(D.ids.col),
    /** Panels: left / right / bottom shown or not, with their tabs. */
    panels({ left = true, right = false, bottom = false, rightTab = null, bottomTab = null, section = 'collections', side = false } = {}) {
      A.app.updateSettings({ showLeftPanel: left, showRightPanel: right, showBottomPanel: bottom, sidebarSection: section, responseLayout: side ? 'side' : 'bottom', ...(rightTab ? { rightTab } : {}), ...(bottomTab ? { bottomTab } : {}) });
    },
    /** Opens a request of the collection (key of D.ids) as a kept tab, showing a part. */
    async open(key, part = null) {
      const tab = A.app.openItem(D.ids.col, D.ids[key], { preview: false });
      await T.until(() => T.q('[data-rq-part]'), 8000, 'request parts');
      if (part) { T.press('[data-rq-part="' + part + '"]', T.pane()); await T.frames(2); }
      return tab;
    },
    /** A new (unsaved) request tab. */
    async fresh({ url, method = 'GET', name, header, body, auth, event, part = null, protocol = 'http' } = {}) {
      const item = A.app.newRequest({ name: name ?? T.tab?.()?.draft?.name ?? 'Request', method, url, protocol });
      if (header) item.request.header = header; if (body) item.request.body = body; if (auth) item.request.auth = auth; if (event) item.event = event;
      const tab = A.app.newRequestTab(protocol, { draft: item });
      await T.until(() => T.q(protocol === 'http' || protocol === 'graphql' ? '[data-rq-part]' : '[data-rt-url]'), 8000, 'tab');
      if (part) { T.press('[data-rq-part="' + part + '"]', T.pane()); await T.frames(2); }
      return tab;
    },
    async send() { const r = await T.send(30000); await T.sleep(250); return r; },
    respPart(part) { const b = T.q('[data-resp-part="' + part + '"]'); if (b) b.click(); return T.frames(2); },
  };
  window.__d = D;
})(); 1`;

const R = (body) => `const U = window.__urls; const D = window.__d; ${body}`;

/** Guide scenes: name → page script (A = app, T = test helpers, U = server URLs, D = the helpers above). */
const GUIDE = {
  overview: `await T.reset({ start: false }); D.panels({ right: true, bottom: true, rightTab: 'code', bottomTab: 'console' }); await D.open('json'); await D.send(); await T.sleep(400);`,
  start: `await T.reset(); await T.frames(4); await T.sleep(400);`,
  layout: `await T.reset({ start: false }); D.panels({ right: true, bottom: true, rightTab: 'docs', bottomTab: 'tests' }); await D.open('query'); await D.send(); A.app.openMenubarMenu('collection'); await T.until(() => document.querySelector('.web-popup-menu'), 5000, 'menu').catch(() => {}); await T.sleep(600);`,
  request: `await T.reset({ start: false }); D.panels(); await D.open('query', 'params'); await D.send();`,
  headers: `await T.reset({ start: false }); D.panels(); const tab = await D.open('post', 'headers'); const more = T.q('[data-rq-hidden]'); if (more) { more.click(); await T.frames(2); }`,
  body: `await T.reset({ start: false }); D.panels(); await D.open('post', 'body'); await D.send();`,
  settingsPart: `await T.reset({ start: false }); D.panels(); await D.open('json', 'settings');`,
  auth: `await T.reset({ start: false }); D.panels(); await D.fresh({ name: 'OAuth 2.0', url: U.http + '/bearer', auth: { type: 'oauth2', oauth2: [{ key: 'grant_type', value: 'client_credentials' }, { key: 'accessTokenUrl', value: U.oauth2.token }, { key: 'clientId', value: 'client' }, { key: 'clientSecret', value: 'secret' }, { key: 'scope', value: 'read' }, { key: 'tokenName', value: 'local' }, { key: 'addTokenTo', value: 'header' }] }, part: 'auth' });`,
  environment: `await T.reset({ start: false }); D.panels({ section: 'environments' }); A.app.openEnvironment(D.ids.env); await T.until(() => T.q('[data-env-table] input'), 5000, 'table'); await T.sleep(300);`,
  variables: `await T.reset({ start: false }); D.panels({ right: true, rightTab: 'variables' }); await D.open('query'); await T.sleep(500);`,
  vault: `await T.reset({ start: false }); D.panels(); await D.open('bearer'); A.app.openTool('vault'); await T.popupReady('vault'); await T.sleep(300);`,
  scripts: `await T.reset({ start: false }); D.panels(); await D.open('json', 'scripts'); T.press('[data-rq-script="test"]', T.pane()); await T.frames(2); await T.sleep(300);`,
  tests: `await T.reset({ start: false }); D.panels({ bottom: true, bottomTab: 'tests' }); await D.open('json'); await D.send(); await D.respPart('tests');`,
  response: `await T.reset({ start: false }); D.panels({ side: true }); await D.open('json'); await D.send(); await T.sleep(300);`,
  timeline: `await T.reset({ start: false }); D.panels({ side: true }); await D.open('query'); await D.send(); await D.respPart('timeline'); await T.sleep(200);`,
  collection: `await T.reset({ start: false }); D.panels(); A.app.openCollection(D.ids.col); await T.until(() => T.q('[data-col-part]'), 5000, 'collection'); await T.sleep(300);`,
  example: `await T.reset({ start: false }); D.panels(); const it = A.app.findItem(D.col(), D.ids.json).item; A.app.openExample(D.ids.col, D.ids.json, it.response[0].id); await T.sleep(600);`,
  history: `await T.reset({ start: false }); for (const k of ['json', 'query', 'post', 'xml']) { await D.open(k); await D.send(); } D.panels({ section: 'history' }); await T.sleep(300);`,
  workspaces: `await T.reset({ start: false }); D.panels(); await D.open('json'); A.app.openTool('workspaces'); await T.popupReady('workspaces'); await T.sleep(300);`,
  code: `await T.reset({ start: false }); D.panels({ right: true, rightTab: 'code' }); await D.open('post'); A.app.updateSettings({ codeLanguage: 'python', codeVariant: 'requests' }); await T.until(() => document.querySelector('#right-panel [data-code-lang]'), 5000, 'code'); await T.sleep(500);`,
  import: `await T.reset({ start: false }); D.panels(); A.app.openTool('import'); await T.popupReady('import'); await T.sleep(300);`,
  export: `await T.reset({ start: false }); D.panels(); A.app.openTool('export'); await T.popupReady('export'); await T.until(() => T.popupDoc('export').querySelector('[data-tw="what"]'), 5000, 'export'); await T.sleep(300);`,
  docs: `await T.reset({ start: false }); D.panels(); A.services().openDocs(D.ids.col); await T.until(() => T.q('.docs-frame')?.srcdoc, 8000, 'docs'); await T.sleep(800);`,
  runner: `await T.reset({ start: false }); D.panels(); const tab = A.services().openRunner({ collectionId: D.ids.col }); await T.frames(2); tab.config.iterations = 2; tab.view.redraw(); await T.frames(2); T.press('[data-run-go]', T.pane()); await T.until(() => tab.run?.status === 'finished', 30000, 'run'); await T.sleep(400);`,
  performance: `await T.reset({ start: false }); D.panels(); const tab = A.services().openRunner({ collectionId: D.ids.col, performance: true }); await T.frames(2); Object.assign(tab.config, { users: 4, durationSec: 4, rampUpSec: 1, timerMode: 'uniform', timerMs: 50, timerRange: 100, assertStatus: '2xx', thresholds: { p95Ms: 1000, errorRatePct: 1, minApdex: 0.8 } }); tab.view.redraw(); await T.frames(2); T.press('[data-run-go]', T.pane()); await T.until(() => tab.run?.status === 'finished', 30000, 'load'); await T.sleep(500);`,
  mock: `await T.reset({ start: false }); D.panels({ section: 'mocks' }); const mock = { id: 'docmock' + Date.now().toString(36), name: D.n.collection + ' mock', collectionId: D.ids.col, environmentId: null, port: 0, delayMs: 0, cors: true, saveUrl: true, log: [] };
    A.workspace.state.mocks.push(mock); await A.services().startMock(mock); await D.fresh({ name: 'mock', url: mock.url + '/json' }); await D.send(); await D.fresh({ name: 'mock', url: mock.url + '/missing' }); await D.send();
    A.app.openSimple('mock', mock.id); await T.sleep(500);`,
  monitor: `await T.reset({ start: false }); D.panels({ section: 'monitors' }); const mon = { id: 'docmon' + Date.now().toString(36), name: D.n.collection + ' monitor', collectionId: D.ids.col, environmentId: D.ids.env, intervalMin: 60, enabled: true, runs: [] }; A.workspace.state.monitors.push(mon);
    A.app.openSimple('monitor', mon.id); await T.frames(2); for (let i = 0; i < 2; i++) { T.press('[data-mon-run]', T.pane()); await T.until(() => mon.runs.length === i + 1, 20000, 'monitor run'); await T.sleep(300); } await T.sleep(300);`,
  flow: `await T.reset({ start: false }); D.panels({ section: 'flows' }); const flow = { id: 'docflow' + Date.now().toString(36), name: 'Flow', blocks: [{ id: 'b0', type: 'start' }, { id: 'b1', type: 'request', ref: D.ids.col + '|' + D.ids.json }, { id: 'b2', type: 'condition', expr: 'response.code === 200', otherwise: 'stop' }, { id: 'b3', type: 'setVar', scope: 'flow', key: 'code', value: '{{response.code}}' }, { id: 'b4', type: 'delay', ms: 200 }, { id: 'b5', type: 'log', text: 'code={{flow.code}}' }] };
    A.workspace.state.flows.push(flow); A.app.openSimple('flow', flow.id); await T.frames(2); T.press('[data-fl-run]', T.pane()); await T.until(() => T.tab().flowLog?.some((l) => l.includes('code=200')), 15000, 'flow'); await T.sleep(400);`,
  api: `await T.reset({ start: false }); D.panels({ section: 'apis' }); const { API_TEMPLATES } = await import('/src/app/services.js'); const api = { id: 'docapi' + Date.now().toString(36), name: 'Items API', format: 'openapi3', text: API_TEMPLATES.openapi3, collections: [] };
    A.workspace.state.apis.push(api); A.app.openSimple('api', api.id); await T.until(() => T.q('.api-outline .list-row'), 8000, 'outline'); await T.sleep(500);`,
  graphql: `await T.reset({ start: false }); D.panels(); const t = A.app.newRequestTab('graphql'); await T.until(() => T.q('[data-rq-url] .cm-content'), 5000, 'url'); T.setCode('[data-rq-url]', U.graphql); T.press('[data-rq-part="body"]', T.pane()); await T.frames(2);
    T.press('[data-rq-gql-schema]', T.pane()); await T.until(() => t.gqlSchema, 15000, 'schema'); await T.until(() => T.q('[data-gql-add]'), 5000, 'explorer'); T.q('[data-gql-add]').click(); await T.sleep(400); await D.send(); await T.sleep(300);`,
  websocket: `await T.reset({ start: false }); D.panels(); const t = A.app.newRequestTab('websocket'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url'); T.setCode('[data-rt-url]', U.ws);
    T.press('[data-rt-go]', T.pane()); await T.until(() => t.connected, 10000, 'connected');
    for (const m of ['hello MyPostMaster', '{"type":"ping","n":1}']) { T.code('.rt-msg').setText(m); T.press('[data-rt-send]', T.pane()); await T.until(() => t.log.some((e) => e.dir === 'in' && e.data === m), 6000, 'echo'); }
    await T.sleep(400);`,
  socketio: `await T.reset({ start: false }); D.panels(); const t = A.app.newRequestTab('socketio'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url'); T.setCode('[data-rt-url]', U.socketio);
    T.press('[data-rt-go]', T.pane()); await T.until(() => t.connected, 10000, 'connected');
    const ev = T.q('[data-rt-event]'); ev.value = 'echo'; ev.dispatchEvent(new Event('input', { bubbles: true })); T.set(T.q('[data-rt-ack]'), true);
    T.code('.rt-msg').setText('{"hello":"socket.io"}'); T.press('[data-rt-send]', T.pane()); await T.until(() => t.log.some((e) => e.dir === 'in'), 8000, 'incoming'); await T.sleep(400);`,
  sse: `await T.reset({ start: false }); D.panels(); const t = A.app.newRequestTab('sse'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url'); T.setCode('[data-rt-url]', U.http + '/sse?count=5');
    T.press('[data-rt-go]', T.pane()); await T.until(() => t.log.filter((e) => e.dir === 'in').length >= 5, 10000, 'events'); await T.sleep(400);`,
  mqtt: `await T.reset({ start: false }); D.panels(); const t = A.app.newRequestTab('mqtt'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url'); T.setCode('[data-rt-url]', U.mqttWs);
    t.draft.mypm.topics = [{ topic: 'demo/#', qos: 1, enabled: true }];
    T.press('[data-rt-go]', T.pane()); await T.until(() => t.connected, 10000, 'connected'); await T.until(() => t.draft.mypm.topics[0].subscribed, 6000, 'subscribed');
    t.pub = { topic: 'demo/sensor', qos: 1, retain: false }; t.part = 'publish'; T.press('[data-rt-tab="publish"]', T.pane()); await T.frames(2);
    T.code('.rt-msg').setText('{"temperature":21.5}'); T.press('[data-rt-send]', T.pane()); await T.until(() => t.log.some((e) => e.dir === 'in' && e.topic === 'demo/sensor'), 8000, 'received'); await T.sleep(400);`,
  grpc: `await T.reset({ start: false }); D.panels(); const t = A.app.newRequestTab('grpc'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url'); T.setCode('[data-rt-url]', U.grpcWeb);
    t.draft.mypm.proto = { source: 'file', text: window.__proto }; t.part = 'schema'; T.press('[data-rt-tab="schema"]', T.pane()); await T.frames(2); T.press('[data-rt-load-schema]', T.pane());
    await T.until(() => t.grpcSchema, 8000, 'schema'); const unary = t.grpcSchema.services().flatMap((s) => s.methods.map((m) => [s.name, m])).find(([, m]) => m.kind === 'unary');
    t.draft.mypm.service = unary[0]; t.draft.mypm.method = unary[1].name; t.draft.mypm.message = JSON.stringify(t.grpcSchema.exampleMessage(unary[1].requestType), null, 2);
    T.q('[data-rt-tab="message"]')?.click(); await T.frames(2); T.press('[data-rt-go]', T.pane()); await T.until(() => t.log.some((e) => e.dir === 'sys' && /OK/.test(e.data)), 10000, 'status OK'); await T.sleep(400);`,
  cookies: `await T.reset({ start: false }); D.panels(); await D.open('json'); A.app.openTool('cookies'); await T.popupReady('cookies'); await T.until(() => T.popupDoc('cookies').querySelector('[data-tw="newDomain"]'), 4000, 'cookies');
    if (!A.workspace.state.cookies.some((c) => c.domain === 'example.com')) { T.fill('cookies', '[data-tw="newDomain"]', 'example.com'); T.click('cookies', '[data-tw-act="ck-add-domain"]'); await T.until(() => T.popupDoc('cookies').querySelector('[data-tw="raw"]'), 3000, 'editor');
      T.fill('cookies', '[data-tw="raw"]', 'session=8f2a91; Path=/; HttpOnly'); T.click('cookies', '[data-tw-act="ck-save"]'); await T.until(() => A.workspace.state.cookies.some((c) => c.domain === 'example.com'), 3000, 'saved'); }
    await T.sleep(400);`,
  certificates: `await T.reset({ start: false }); D.panels(); await D.open('json'); A.app.openTool('certificates'); await T.popupReady('certificates'); await T.sleep(400);`,
  proxy: `await T.reset({ start: false }); D.panels(); await D.open('json'); A.app.openTool('proxy'); await T.popupReady('proxy'); await T.until(() => T.popupDoc('proxy').querySelector('[data-tw="mode"]'), 3000, 'proxy'); T.fill('proxy', '[data-tw="mode"]', 'custom'); await T.frames(2); T.fill('proxy', '[data-tw="url"]', 'http://proxy.example.com:8080'); await T.sleep(300);`,
  capture: `await T.reset({ start: false }); D.panels({ section: 'captures' }); A.app.openTool('capture'); await T.popupReady('capture'); await T.sleep(400);`,
  console: `await T.reset({ start: false }); D.panels({ bottom: true, bottomTab: 'console' }); A.app.updateSettings({ bottomHeight: 330 }); for (const k of ['json', 'post']) { await D.open(k); await D.send(); }
    await T.frames(2); const rows = document.querySelectorAll('#bottom-panel [data-con-net]'); rows[rows.length - 1]?.click(); await T.sleep(400);`,
  utilities: `await T.reset({ start: false }); D.panels(); A.app.openTool('jwt', { token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c' }); await T.popupReady('jwt');
    T.fill('jwt', '[data-tw="secret"]', 'your-256-bit-secret'); T.click('jwt', '[data-tw-act="jwt-verify"]'); await T.until(() => T.popupDoc('jwt').querySelector('.tw-jwt .ok'), 3000, 'verified'); await T.sleep(300);`,
  dynamic: `await T.reset({ start: false }); D.panels(); A.app.openTool('dynamic'); await T.popupReady('dynamic'); await T.until(() => T.popupDoc('dynamic').querySelectorAll('tr').length > 100, 5000, 'list'); await T.sleep(300);`,
  settings: `await T.reset(); A.popups.open('settings', { tab: 'requests' }); await T.popupReady('settings'); await T.sleep(400);`,
  shortcuts: `await T.reset(); A.popups.open('settings', { tab: 'shortcuts' }); await T.popupReady('settings'); await T.sleep(400);`,
  info: `await T.reset({ start: false }); D.panels({ right: true, rightTab: 'info', bottom: true, bottomTab: 'info' }); A.app.updateSettings({ bottomHeight: 260 }); await D.open('json'); await D.send(); await T.sleep(400);`,
  print: `await T.reset({ start: false }); D.panels(); await D.open('json'); await D.send(); A.run('print'); await T.popupReady('print'); await T.until(() => T.popupDoc('print').querySelector('.print-frame, iframe'), 10000, 'preview'); await T.sleep(1500);`,
};

/** Tutorial document scenes (doc/Tutorial*.md): the hands-on steps against the local server. */
const TUTORIAL = {
  start: `await T.reset(); await T.frames(4); await T.sleep(300);`,
  'first-request': `await T.reset({ start: false }); D.panels(); await T.newRequest(U.http + '/get?hello=world'); await D.send();`,
  params: `await T.reset({ start: false }); D.panels(); await T.newRequest(U.http + '/get?hello=world&page=2'); T.press('[data-rq-part="params"]', T.pane()); await T.frames(2); await D.send();`,
  headers: `await T.reset({ start: false }); D.panels(); await D.fresh({ name: 'Headers', url: U.http + '/headers', header: [{ key: 'X-Tutorial', value: 'MyPostMaster' }, { key: 'Accept-Language', value: 'ko-KR, en;q=0.8' }], part: 'headers' }); await D.send();`,
  body: `await T.reset({ start: false }); D.panels(); await D.fresh({ name: 'POST', method: 'POST', url: U.http + '/post', body: { mode: 'raw', raw: '{\\n  "name": "MyPostMaster",\\n  "id": 1\\n}', options: { raw: { language: 'json' } } }, part: 'body' }); await D.send();`,
  save: `await T.reset({ start: false }); D.panels(); const tab = await T.newRequest(U.http + '/get?hello=world'); A.app.saveTab(tab); await T.popupReady('form'); T.fill('form', '[data-tw-field="name"]', D.lang === 'en' ? 'Hello' : '인사'); T.fill('form', '[data-tw-field="target"]', D.ids.col); await T.sleep(400);`,
  collection: `await T.reset({ start: false }); D.panels(); A.app.openCollection(D.ids.col); await T.until(() => T.q('[data-col-part]'), 5000, 'collection'); await T.sleep(300);`,
  environment: `await T.reset({ start: false }); D.panels({ section: 'environments' }); A.app.openEnvironment(D.ids.env); await T.until(() => T.q('[data-env-table] input'), 5000, 'table'); await T.sleep(300);`,
  variables: `await T.reset({ start: false }); D.panels(); await D.open('query', 'params'); await D.send();`,
  test: `await T.reset({ start: false }); D.panels(); await D.open('json', 'scripts'); T.press('[data-rq-script="test"]', T.pane()); await T.frames(2); await T.sleep(300);`,
  'test-results': `await T.reset({ start: false }); D.panels(); await D.open('json'); await D.send(); await D.respPart('tests');`,
  runner: `await T.reset({ start: false }); D.panels(); const tab = A.services().openRunner({ collectionId: D.ids.col }); await T.frames(2); tab.config.iterations = 1; tab.view.redraw(); await T.frames(2); T.press('[data-run-go]', T.pane()); await T.until(() => tab.run?.status === 'finished', 30000, 'run'); await T.sleep(400);`,
  example: `await T.reset({ start: false }); D.panels(); const it = A.app.findItem(D.col(), D.ids.json).item; A.app.openExample(D.ids.col, D.ids.json, it.response[0].id); await T.sleep(600);`,
  mock: `await T.reset({ start: false }); D.panels({ section: 'mocks' }); const mock = { id: 'tutmock' + Date.now().toString(36), name: D.n.collection + ' mock', collectionId: D.ids.col, environmentId: null, port: 0, delayMs: 0, cors: true, saveUrl: true, log: [] };
    A.workspace.state.mocks.push(mock); await A.services().startMock(mock); window.__mockUrl = mock.url; A.app.openSimple('mock', mock.id); await T.sleep(500);`,
  'mock-request': `await T.reset({ start: false }); D.panels({ section: 'mocks' }); await T.newRequest((window.__mockUrl ?? '') + '/json'); await D.send();`,
  code: `await T.reset({ start: false }); D.panels({ right: true, rightTab: 'code' }); A.app.updateSettings({ codeLanguage: 'curl', codeVariant: 'curl' }); await D.open('post'); await T.until(() => document.querySelector('#right-panel [data-code-lang]'), 5000, 'code'); await T.sleep(500);`,
  websocket: GUIDE.websocket,
  export: `await T.reset({ start: false }); D.panels(); A.app.openTool('export'); await T.popupReady('export'); await T.until(() => T.popupDoc('export').querySelector('[data-tw="what"]'), 5000, 'export'); T.fill('export', '[data-tw="what"]', 'col:' + D.ids.col); await T.sleep(400);`,
};

async function shot(app, file) {
  const response = await app.main.send('Page.captureScreenshot', { format: 'webp', quality: 82 });
  if (response.error) throw new Error(response.error.message);
  const { data } = response.result;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
}

/** Every picture the four documents reference that is not in doc/. */
export function missingPictures() {
  const missing = [];
  for (const name of ['UsersGuide.md', 'UsersGuide.en.md', 'Tutorial.md', 'Tutorial.en.md']) {
    const text = fs.readFileSync(path.join(root, 'doc', name), 'utf8');
    for (const [, src] of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) if (!fs.existsSync(path.join(root, 'doc', src))) missing.push(`${name}: ${src}`);
  }
  return missing;
}

const { urls } = await startServers();
const app = new WebApp({ width: WIDTH, height: HEIGHT });
app.urls = urls;
const made = [];
const proto = fs.readFileSync(path.join(root, 'test', 'servers', 'echo.proto'), 'utf8');
try {
  await app.start();
  await app.run(`window.__proto = ${JSON.stringify(proto)}; return 1;`);
  await app.main.eval(HELPERS);
  for (const lang of ['ko', 'en']) {
    const dir = path.join(root, 'doc', 'images', lang);
    await app.run(`await T.reset(); A.app.updateSettings({ language: ${JSON.stringify(lang)}, theme: 'paper', animationSpeed: 0, showWelcome: false }); await T.frames(3); await window.__d.setup(${JSON.stringify(lang)}); return 1;`, 30000);
    const scenes = [...(only && only !== 'guide' ? [] : Object.entries(GUIDE).map(([n, s]) => [`guide-${n}`, s])), ...(only && only !== 'tutorial' ? [] : Object.entries(TUTORIAL).map(([n, s]) => [`tutorial-${n}`, s]))];
    for (const [name, script] of scenes) {
      if (pick && !pick.test(name)) continue;
      try {
        await app.run(R(script), 60000);
        await app.run('await T.frames(4); await T.sleep(250); return 1;');
        await shot(app, path.join(dir, `${name}.webp`));
        made.push(`${lang}/${name}`);
      } catch (error) { console.error(`[docs:images] ${lang} ${name}: ${error.message}`); process.exitCode = 1; }
      app.takeErrors();
    }
    if ((!only || only === 'tour') && (!pick || pick.test('tour'))) {
      const steps = await app.run('await T.reset(); return (await import("/src/ui/tutorial.js")).STEPS.map((s) => s.id);');
      await app.run(`A.state.settings.tutorialDone = false; A.run('tutorial'); await T.until(() => A.tutorial()?.state().active, 15000, 'tutorial'); return 1;`);
      for (const [index, id] of steps.entries()) {
        try {
          await app.run(`const tu = A.tutorial(); await tu.go(${index}); await T.until(() => !tu.state().busy && tu.state().index === ${index}, 20000, 'step'); await T.sleep(700); return 1;`, 30000);
          await shot(app, path.join(dir, `tour-${id}.webp`));
          made.push(`${lang}/tour-${id}`);
        } catch (error) { console.error(`[docs:images] ${lang} tour ${id}: ${error.message}`); process.exitCode = 1; }
      }
      await app.run('if (A.tutorial()?.state().active) await A.tutorial().stop(); return 1;');
    }
  }
} finally {
  await app.stop();
  await stopServers();
}
const counts = ['ko', 'en'].map((lang) => `${lang} ${made.filter((m) => m.startsWith(`${lang}/`)).length}`).join(', ');
console.log(`[docs:images] ${made.length} pictures in doc/images/{ko,en}/ (${counts})`);
const missing = missingPictures();
if (missing.length) { console.error(`[docs:images] ${missing.length} referenced pictures are missing:\n  ${missing.join('\n  ')}`); process.exitCode = 1; } else console.log('[docs:images] every picture the documents reference exists');
