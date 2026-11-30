// The desktop E2E suite: the debug exe (Tauri + WebView2) driven over CDP, against the local test servers. It proves
// what only the desktop has: the Rust engine (exact headers, phase timings, cookie jar, files in bodies), WebSocket
// handshake headers, MQTT over raw TCP, gRPC over HTTP/2 with server reflection, a mock server on a real port, the
// capture proxy, the store as files, tool windows as OS windows.
import fs from 'node:fs';
import path from 'node:path';
import { listTargets } from './cdp.mjs';

const R = (app, body, timeout) => app.run(`const U = window.__urls; ${body}`, timeout);
const ok = (cond, message) => { if (!cond) throw new Error(message); };

export const desktopCases = [
  {
    group: 'Engine', name: 'Rust engine: timings, remote address and HTTP version on a real request',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/headers'); const res = await T.send(); const x = res.response;
        return { status: x.status, tm: x.timings, remote: x.remoteAddress, version: x.httpVersion, sent: x.request.headers.map(([k]) => k), echoed: Object.keys(JSON.parse(x.text).headers) };`);
      ok(r.status === 200, `status ${r.status}`);
      ok(r.tm && r.tm.total > 0 && 'dns' in r.tm && 'firstByte' in r.tm, `timings ${JSON.stringify(r.tm)}`);
      ok(/127\.0\.0\.1:\d+/.test(r.remote), `remote ${r.remote}`);
      ok(r.version === 'HTTP/1.1', `version ${r.version}`);
      ok(r.sent.includes('X-Request-Token') && r.sent.includes('User-Agent'), `engine headers ${r.sent}`);
    },
  },
  {
    group: 'Engine', name: 'cookie jar kept across requests and redirects; the cookie manager sees it',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); A.workspace.state.cookies = [];
        await T.newRequest(U.http + '/cookies/set?session=abc&theme=dark'); await T.send();
        T.setCode('[data-rq-url]', U.http + '/cookies'); const res = JSON.parse((await T.send()).response.text);
        return { jar: A.workspace.state.cookies.map((c) => c.name).sort(), echoed: res.cookies ?? res };`);
      ok(r.jar.join() === 'session,theme', `jar ${r.jar}`);
      ok(JSON.stringify(r.echoed).includes('abc'), `server did not get the cookie: ${JSON.stringify(r.echoed)}`);
    },
  },
  {
    group: 'Engine', name: 'form-data file part and binary body from disk',
    run: async (app) => {
      const file = path.join(app.work, 'upload.txt');
      fs.writeFileSync(file, 'file body ✓');
      const r = await R(app, `await T.reset({ start: false }); const t = await T.newRequest(U.http + '/post', 'POST');
        t.draft.request.body = { mode: 'formdata', formdata: [{ key: 'note', value: 'hi', type: 'text' }, { key: 'doc', type: 'file', src: ${JSON.stringify(file)} }] };
        const multi = JSON.parse((await T.send()).response.text);
        t.draft.request.body = { mode: 'file', file: { src: ${JSON.stringify(file)} } };
        const bin = JSON.parse((await T.send()).response.text);
        return { form: multi.form, files: Object.keys(multi.files ?? {}), data: bin.data };`);
      ok(r.form.note === 'hi' && r.files.includes('upload.txt'), `multipart ${JSON.stringify(r)}`);
      ok(r.data === 'file body ✓', `binary ${r.data}`);
    },
  },
  {
    group: 'Store', name: 'store writes JSON files in the data folder and reads them back',
    run: async (app) => {
      const id = await R(app, `const c = A.app.newCollection('Desktop stored'); A.workspace.addCollection(c); await A.workspace.flush(); return c.info._postman_id;`);
      const dir = path.join(app.work, 'data', 'store');
      const files = fs.readdirSync(dir);
      const file = files.find((f) => f.includes(id));
      ok(file, `no file for ${id} in ${files.slice(0, 10)}`);
      ok(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')).info.name === 'Desktop stored', 'content');
      const back = await R(app, `const ws = A.workspace.state.id; await A.workspace.open(ws); return A.workspace.collection(${JSON.stringify(id)})?.info.name;`);
      ok(back === 'Desktop stored', `reopen ${back}`);
    },
  },
  {
    group: 'Real-time', name: 'WebSocket through the engine sends custom headers and a subprotocol',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const t = A.app.newRequestTab('websocket'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url');
        T.setCode('[data-rt-url]', U.ws); t.draft.mypm.headers = [{ key: 'X-Desktop', value: 'yes' }]; t.draft.mypm.protocols = 'chat.v1';
        T.press('[data-rt-go]', T.pane()); await T.until(() => t.connected, 8000, 'connected');
        T.code('.rt-msg').setText('headers'); T.press('[data-rt-send]', T.pane());
        const msg = await T.until(() => t.log.find((e) => e.dir === 'in' && String(e.data).includes('x-desktop')), 5000, 'headers echo');
        T.press('[data-rt-go]', T.pane()); return JSON.parse(msg.data);`);
      ok(r.headers['x-desktop'] === 'yes', `header ${JSON.stringify(r.headers)}`);
      ok(r.protocol === 'chat.v1', `subprotocol ${r.protocol}`);
    },
  },
  {
    group: 'Real-time', name: 'MQTT over TCP through raw sockets: subscribe, publish, receive',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const t = A.app.newRequestTab('mqtt'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url');
        T.setCode('[data-rt-url]', U.mqtt); t.draft.mypm.version = 5; t.draft.mypm.topics = [{ topic: 'desk/#', qos: 2, enabled: true }];
        T.press('[data-rt-go]', T.pane()); await T.until(() => t.connected, 8000, 'connected'); await T.until(() => t.draft.mypm.topics[0].subscribed, 5000, 'subscribed');
        t.pub = { topic: 'desk/one', qos: 2, retain: false }; T.press('[data-rt-tab="publish"]', T.pane()); await T.frames(2);
        T.code('.rt-msg').setText('over tcp'); T.press('[data-rt-send]', T.pane());
        const got = await T.until(() => t.log.find((e) => e.dir === 'in' && e.topic === 'desk/one'), 6000, 'message'); T.press('[data-rt-go]', T.pane()); return got.data;`);
      ok(r === 'over tcp', `mqtt ${r}`);
    },
  },
  {
    group: 'Real-time', name: 'gRPC with server reflection: services listed, unary call over HTTP/2',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const t = A.app.newRequestTab('grpc'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url');
        T.setCode('[data-rt-url]', U.grpc); t.draft.mypm.proto = { source: 'reflection' }; t.part = 'schema'; T.press('[data-rt-tab="schema"]', T.pane()); await T.frames(2);
        T.press('[data-rt-load-schema]', T.pane()); await T.until(() => t.grpcSchema, 10000, 'reflection');
        const all = t.grpcSchema.services().flatMap((s) => s.methods.map((m) => [s.name, m])); const [svc, m] = all.find(([, x]) => x.kind === 'unary');
        t.draft.mypm.service = svc; t.draft.mypm.method = m.name; t.draft.mypm.message = JSON.stringify(t.grpcSchema.exampleMessage(m.requestType));
        T.press('[data-rt-go]', T.pane()); await T.until(() => t.log.some((e) => e.dir === 'sys' && /^0 OK/.test(e.data)), 10000, 'status OK');
        return { services: t.grpcSchema.services().map((s) => s.name), got: t.log.filter((e) => e.dir === 'in').length };`);
      ok(r.services.length >= 1 && r.got >= 1, JSON.stringify(r));
    },
  },
  {
    group: 'Mocks', name: 'mock server answers on a real port (outside the app too)',
    run: async (app) => {
      const url = await R(app, `await T.reset({ start: false }); const c = A.app.newCollection('Desk mock'); const req = A.app.newRequest({ name: 'Ping', url: '{{mockUrl}}/ping' });
        req.response = [A.app.exampleFrom('pong', req.request, { status: 200, statusText: 'OK', headers: [['Content-Type', 'text/plain']], text: 'pong {{$timestamp}}' })]; A.app.insertItem(c, req); A.workspace.addCollection(c);
        const mock = { id: 'dm' + Date.now().toString(36), name: 'Desk', collectionId: c.info._postman_id, port: 0, delayMs: 0, cors: true, saveUrl: true, log: [] }; A.workspace.state.mocks.push(mock);
        await A.services().startMock(mock); return mock.url;`);
      ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(url), `url ${url}`);
      const res = await fetch(`${url}/ping`);
      const text = await res.text();
      ok(res.status === 200 && /^pong \d+$/.test(text), `${res.status} ${text}`);
      const miss = await fetch(`${url}/nope`);
      ok(miss.status === 404, `miss ${miss.status}`);
      await R(app, 'for (const m of A.workspace.state.mocks) await A.services().stopMock(m); return 1;');
    },
  },
  {
    group: 'Capture', name: 'capture proxy records a request sent through it (custom proxy setting)',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const cap = await A.services().startCapture({ port: 0, sessionName: 'Desk capture' }); const port = cap.port;
        A.app.updateSettings({ proxyMode: 'custom', proxyUrl: 'http://127.0.0.1:' + port, proxyBypass: '' });
        await T.newRequest(U.http + '/get?through=proxy'); const res = await T.send();
        A.app.updateSettings({ proxyMode: 'none' }); const session = A.workspace.state.captures[0];
        await T.until(() => session.entries.length > 0, 5000, 'captured'); await A.services().stopCapture();
        return { status: res.response?.status, entry: session.entries[0].url, port };`, 60000);
      ok(r.status === 200, `status ${r.status}`);
      ok(/through=proxy/.test(r.entry), `entry ${r.entry}`);
    },
  },
  {
    group: 'Start', name: 'the start page shows at start when it is set to, also with restored tabs (desktop store and session)',
    run: async (app) => {
      await R(app, `await T.reset({ start: false }); A.app.updateSettings({ showStartPage: true, restoreTabs: true, showWelcome: false }); await T.newRequest(U.http + '/get?desk=1'); await T.sleep(800); return 1;`);
      await app.main.eval('location.reload(); 1').catch(() => {});
      await new Promise((r) => setTimeout(r, 1500));
      await app.ready();
      const r = await R(app, `await T.until(() => A.state.tabs.length, 10000, 'restored'); await T.frames(3); return { start: A.state.showStart, tabs: A.state.tabs.length, setting: A.state.settings.showStartPage, board: Boolean(document.querySelector('#start-page .start-board')) };`);
      ok(r.setting === true && r.tabs >= 1, JSON.stringify(r));
      ok(r.start && r.board, `start page not shown at start: ${JSON.stringify(r)}`);
    },
  },
  {
    group: 'Windows', name: 'the welcome window (tutorial offer) is an OS window only over the start page; a new tab closes it',
    run: async (app) => {
      const isWelcome = (t) => String(t.title).includes('popup-welcome') || String(t.url).includes('popup=welcome');
      const visible = async () => (await listTargets(app.port)).some(isWelcome) && await R(app, `return A.popups.isOpen('welcome');`);
      await R(app, `await T.reset({ start: false }); A.app.newRequestTab('http'); await T.frames(2); A.run('welcome'); await T.sleep(1200); return 1;`);
      ok(await R(app, 'return A.state.showStart;'), 'the welcome command did not bring the start page');
      ok(await visible(), 'welcome window did not open');
      await R(app, `A.app.newRequestTab('http'); await T.sleep(800); return 1;`);
      ok(!(await R(app, `return A.popups.isOpen('welcome');`)), 'welcome still open after a tab opened');
      await R(app, 'await A.popups.closeAll(); return 1;');
    },
  },
  {
    group: 'Windows', name: 'every tool window opens as an OS window of its own',
    run: async (app) => {
      const kinds = ['import', 'export', 'code', 'environments', 'cookies', 'vault', 'certificates', 'proxy', 'tokens', 'workspaces', 'capture', 'jwt', 'encoder', 'hash', 'timestamp', 'jsonpath', 'compare', 'dynamic'];
      for (const kind of kinds) {
        await R(app, `await T.reset({ start: false }); A.app.newRequestTab('http'); A.app.openTool(${JSON.stringify(kind)}); await T.sleep(700); return 1;`);
        const targets = await listTargets(app.port);
        ok(targets.some((t) => String(t.title).includes(`popup-${kind}`) || String(t.url).includes(`popup=${kind}`) || String(t.title) === `popup-${kind}`), `no window for ${kind}`);
        await R(app, 'await A.popups.closeAll(); return 1;');
      }
    },
  },
];
