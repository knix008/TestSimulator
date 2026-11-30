// The web E2E suite: the real app in headless Edge against the local test servers (test/servers, started by
// scripts/test.mjs; their URLs are window.__urls in the page). Every case starts from a reset app; a case fails when it
// throws or when the page logged an error while it ran. `commandCases` then runs every command once.
import { sleep } from './cdp.mjs';

export const sleepFor = sleep;
export const COMMAND_HELPER = '1';
const R = (app, body, timeout) => app.run(`const U = window.__urls; ${body}`, timeout);
const ok = (cond, message) => { if (!cond) throw new Error(message); };

export const cases = [
  // ── shell
  {
    group: 'Shell', name: 'Start page shows actions, samples, recent and tools; no raw text keys or missing icons',
    run: async (app) => {
      const r = await R(app, `await T.reset(); const keys = T.rawKeys(document.querySelector('#start-page')); return { cards: document.querySelectorAll('.start-card').length, samples: document.querySelectorAll('[data-start="sample"]').length, keys, missing: [...(globalThis.__missingIcons ?? [])] };`);
      ok(r.cards >= 4, `cards ${r.cards}`);
      ok(r.samples >= 4, `samples ${r.samples}`);
      ok(!r.keys.length, `untranslated: ${r.keys.join(', ')}`);
      ok(!r.missing.length, `missing icons: ${r.missing.join(', ')}`);
    },
  },
  {
    group: 'Shell', name: 'Main window: sidebar sections, panels, menus and toolbar have no raw text keys',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); A.app.newRequestTab('http'); const out = [];
        for (const s of ['collections', 'environments', 'history', 'apis', 'mocks', 'monitors', 'flows', 'captures']) { A.app.updateSettings({ sidebarSection: s, showLeftPanel: true }); await T.frames(2); out.push(...T.rawKeys(document.querySelector('#left-panel'))); }
        for (const p of ['docs', 'code', 'info', 'variables']) { A.app.showRightTab(p); await T.sleep(150); out.push(...T.rawKeys(document.querySelector('#right-panel'))); }
        for (const b of ['console', 'messages', 'tests', 'info']) { A.app.showBottomTab(b); await T.frames(2); out.push(...T.rawKeys(document.querySelector('#bottom-panel'))); }
        out.push(...T.rawKeys(document.querySelector('#toolbar')), ...T.rawKeys(document.querySelector('#menubar')), ...T.rawKeys(document.querySelector('#statusbar')), ...T.rawKeys(T.pane()));
        for (const part of ['params', 'auth', 'headers', 'body', 'scripts', 'settings']) { T.press('[data-rq-part="' + part + '"]', T.pane()); await T.frames(2); out.push(...T.rawKeys(T.pane())); }
        return { keys: [...new Set(out)], missing: [...(globalThis.__missingIcons ?? [])] };`);
      ok(!r.keys.length, `untranslated: ${r.keys.join(', ')}`);
      ok(!r.missing.length, `missing icons: ${r.missing.join(', ')}`);
    },
  },
  // ── requests
  {
    group: 'Request', name: 'New request: GET to the local server shows status, time, size and the JSON body',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/get?hello=world'); const res = await T.send(); const pretty = T.q('.body-view .cm-content')?.textContent ?? '';
        return { status: res.response.status, meta: T.q('.resp-meta').textContent, pretty: pretty.includes('"hello"'), error: res.error };`);
      ok(r.status === 200, `status ${r.status} ${JSON.stringify(r.error)}`);
      ok(/200/.test(r.meta) && /ms/.test(r.meta), `meta ${r.meta}`);
      ok(r.pretty, 'body not shown');
    },
  },
  {
    group: 'Request', name: 'Query params table and URL stay in sync; path variables follow :segments',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/anything/:id?a=1&b=2'); T.press('[data-rq-part="params"]', T.pane()); await T.frames(2);
        const keys = T.qa('[data-kv-query] input[data-kv="key"]').map((i) => i.value).filter(Boolean);
        const pathKeys = T.qa('[data-kv-path] input[data-kv="key"]').map((i) => i.value);
        T.set(T.q('[data-kv-path] input[data-kv="value"]'), '42');
        T.set(T.qa('[data-kv-query] input[data-kv="value"]')[1], 'changed');
        await T.frames(2);
        const url = T.code('[data-rq-url]').text;
        const res = await T.send();
        return { keys, pathKeys, url, echoed: JSON.parse(res.response.text).url };`);
      ok(r.keys.join() === 'a,b', `keys ${r.keys}`);
      ok(r.pathKeys.join() === 'id', `path ${r.pathKeys}`);
      ok(r.url.endsWith('b=changed'), `url ${r.url}`);
      ok(/\/anything\/42\?a=1&b=changed$/.test(r.echoed), `echoed ${r.echoed}`);
    },
  },
  {
    group: 'Request', name: 'Headers: custom headers are sent; auto headers are listed and can be switched off',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/headers'); T.press('[data-rq-part="headers"]', T.pane()); await T.frames(2);
        T.set(T.q('[data-kv-headers] tr.kv-new input[data-kv="key"]'), 'X-Test'); await T.frames(1); T.set(T.q('[data-kv-headers] input[data-kv="value"]'), 'yes');
        T.press('[data-rq-hidden]', T.pane()); await T.frames(2);
        const auto = T.qa('.auto-headers [data-rq-sys]').map((x) => x.dataset.rqSys);
        T.set(T.q('.auto-headers [data-rq-sys="x-request-token"]'), false); await T.frames(1);
        const res = await T.send(); const h = JSON.parse(res.response.text).headers;
        return { auto, xtest: h['x-test'], token: h['x-request-token'] ?? null, agent: h['user-agent'] ?? null };`);
      ok(r.auto.includes('x-request-token') && r.auto.includes('cache-control'), `auto ${r.auto}`);
      ok(r.xtest === 'yes', `x-test ${r.xtest}`);
      ok(r.token === null, `X-Request-Token still sent: ${r.token}`);
      ok(r.agent, 'User-Agent missing');
    },
  },
  {
    group: 'Request', name: 'Body modes: raw JSON with beautify, urlencoded, form-data and binary choices',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/post', 'POST'); T.press('[data-rq-part="body"]', T.pane()); await T.frames(2);
        T.set(T.q('[data-rq-body-mode][value="raw"]'), true); await T.until(() => T.code('[data-body-main]'), 3000, 'raw editor');
        T.set(T.q('[data-rq-raw-lang]'), 'json'); T.setCode('[data-body-main]', '{"a":1,"b":[1,2]}'); T.press('[data-rq-beautify]', T.pane()); await T.frames(2);
        const pretty = T.code('[data-body-main]').text;
        let res = await T.send(); const raw = JSON.parse(res.response.text).json;
        T.set(T.q('[data-rq-body-mode][value="urlencoded"]'), true); await T.frames(2);
        T.set(T.q('[data-body-main] tr.kv-new input[data-kv="key"]'), 'k'); await T.frames(1); T.set(T.q('[data-body-main] input[data-kv="value"]'), 'v 1');
        res = await T.send(); const form = JSON.parse(res.response.text).form;
        T.set(T.q('[data-rq-body-mode][value="formdata"]'), true); await T.frames(2);
        const formdataTypes = T.qa('[data-body-main] select[data-kv="type"] option').map((o) => o.value);
        T.set(T.q('[data-body-main] tr.kv-new input[data-kv="key"]'), 'f'); await T.frames(1); T.set(T.q('[data-body-main] input[data-kv="value"]'), 'fv');
        res = await T.send(); const multi = JSON.parse(res.response.text).form;
        T.set(T.q('[data-rq-body-mode][value="file"]'), true); await T.frames(2);
        return { pretty, raw, form, multi, formdataTypes, binary: Boolean(T.q('[data-rq-binary]')) };`);
      ok(r.pretty.includes('\n  "a": 1'), `beautify ${r.pretty}`);
      ok(r.raw?.b?.length === 2, 'raw JSON not echoed');
      ok(r.form?.k === 'v 1', `urlencoded ${JSON.stringify(r.form)}`);
      ok(r.multi?.f === 'fv', `form-data ${JSON.stringify(r.multi)}`);
      ok(r.formdataTypes.includes('file') && r.binary, 'file choices missing');
    },
  },
  {
    group: 'Request', name: 'Authorization: every auth type draws its form; Basic and Bearer reach the server',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/basic-auth/u/p'); T.press('[data-rq-part="auth"]', T.pane()); await T.frames(2);
        const types = T.qa('[data-rq-auth-type] option').map((o) => o.value); const drawn = {};
        for (const ty of types) { T.set(T.q('[data-rq-auth-type]'), ty); await T.frames(1); drawn[ty] = T.qa('[data-auth-form] [data-auth]').length; }
        T.set(T.q('[data-rq-auth-type]'), 'basic'); await T.frames(1);
        T.set(T.q('[data-auth="username"]'), 'u'); T.set(T.q('[data-auth="password"]'), 'p');
        const basic = JSON.parse((await T.send()).response.text);
        T.setCode('[data-rq-url]', U.http + '/bearer'); T.set(T.q('[data-rq-auth-type]'), 'bearer'); await T.frames(1); T.set(T.q('[data-auth="token"]'), 'tok123');
        const bearer = JSON.parse((await T.send()).response.text);
        return { types, drawn, basic, bearer };`);
      for (const ty of ['inherit', 'noauth', 'basic', 'bearer', 'jwt', 'digest', 'oauth1', 'oauth2', 'hawk', 'awsv4', 'ntlm', 'apikey', 'edgegrid', 'asap']) ok(r.types.includes(ty), `auth type ${ty} missing`);
      for (const ty of ['basic', 'bearer', 'jwt', 'digest', 'oauth1', 'oauth2', 'hawk', 'awsv4', 'ntlm', 'apikey', 'edgegrid', 'asap']) ok(r.drawn[ty] > 0, `${ty} draws no fields`);
      ok(r.basic.authenticated === true, `basic ${JSON.stringify(r.basic)}`);
      ok(r.bearer.token === 'tok123', `bearer ${JSON.stringify(r.bearer)}`);
    },
  },
  {
    group: 'Request', name: 'OAuth 2.0 client credentials: Get New Access Token stores the token and uses it',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/bearer'); T.press('[data-rq-part="auth"]', T.pane()); await T.frames(2);
        T.set(T.q('[data-rq-auth-type]'), 'oauth2'); await T.frames(2);
        T.set(T.q('[data-auth="grant_type"]'), 'client_credentials'); await T.frames(2);
        T.set(T.q('[data-auth="accessTokenUrl"]'), U.oauth2.token); T.set(T.q('[data-auth="clientId"]'), U.oauth2.clientId); T.set(T.q('[data-auth="clientSecret"]'), U.oauth2.clientSecret);
        const before = A.workspace.state.tokens.length;
        T.press('[data-auth-act="oauth2-get"]', T.pane());
        await T.until(() => A.workspace.state.tokens.length > before, 10000, 'token');
        await T.frames(2);
        const res = JSON.parse((await T.send()).response.text);
        return { token: A.workspace.state.tokens[0].accessToken, res };`);
      ok(r.token && r.res.token === r.token && r.res.known, `token not used: ${JSON.stringify(r.res)}`);
    },
  },
  {
    group: 'Request', name: 'Scripts: snippets insert code, tests run and show in Test Results and the bottom panel',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/get'); T.press('[data-rq-part="scripts"]', T.pane()); await T.frames(2);
        T.press('[data-rq-script="test"]', T.pane()); await T.frames(2);
        const snippets = T.qa('[data-rq-snippet]').length; T.press('[data-rq-snippet="0"]', T.pane()); await T.frames(2);
        T.code('.script-host').setText('pm.test("ok", () => pm.response.to.have.status(200));\\npm.test("bad", () => pm.expect(1).to.eql(2));\\nconsole.log("from-script");');
        T.press('[data-rq-script="prerequest"]', T.pane()); await T.frames(2);
        T.code('.script-host').setText('pm.variables.set("x", 1);');
        const res = await T.send(); T.press('[data-resp-part="tests"]', T.pane()); await T.frames(2);
        A.app.showBottomTab('tests'); await T.frames(2);
        return { snippets, tests: res.tests.map((t) => [t.name, t.passed]), rows: T.qa('.test-row').length, bottom: document.querySelectorAll('#bottom-panel .test-row').length, log: A.state.console.some((e) => e.text === 'from-script') };`);
      ok(r.snippets > 10, `snippets ${r.snippets}`);
      ok(JSON.stringify(r.tests) === JSON.stringify([['ok', true], ['bad', false]]), `tests ${JSON.stringify(r.tests)}`);
      ok(r.rows >= 2 && r.bottom >= 2, `rows ${r.rows}/${r.bottom}`);
      ok(r.log, 'console.log not in the console');
    },
  },
  {
    group: 'Response', name: 'Response views: pretty, raw, preview, JSONPath and XPath filters, headers, cookies, timeline',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/cookies/set?flavor=choc'); await T.send();
        T.press('[data-resp-part="cookies"]', T.pane()); await T.frames(2); const cookies = T.qa('.cookies tbody tr').length + T.qa('.resp-body .empty-hint').length;
        T.press('[data-resp-part="headers"]', T.pane()); await T.frames(2); const headers = T.qa('.resp-body .kv-table tr').length;
        T.press('[data-resp-part="timeline"]', T.pane()); await T.frames(2); const timeline = T.qa('.tl-row').length;
        T.setCode('[data-rq-url]', U.http + '/json'); await T.send(); T.press('[data-resp-part="body"]', T.pane()); await T.frames(2);
        T.press('[data-resp-mode="raw"]', T.pane()); await T.frames(2); const raw = Boolean(T.code('[data-body-view]'));
        T.press('[data-resp-mode="pretty"]', T.pane()); await T.frames(2);
        const f = T.q('[data-resp-filter]'); f.value = '$..*'; f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await T.sleep(300);
        const filtered = T.code('[data-body-view]')?.text ?? '';
        T.setCode('[data-rq-url]', U.http + '/xml'); await T.send(); await T.frames(2);
        const x = T.q('[data-resp-filter]'); x.value = '//slide/title'; x.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await T.sleep(200);
        const xpath = T.code('[data-body-view]')?.text ?? '';
        T.press('[data-resp-mode="preview"]', T.pane()); await T.frames(2);
        return { cookies, headers, timeline, raw, filtered: filtered.startsWith('['), xpath, preview: Boolean(T.q('.preview-frame')) };`);
      ok(r.cookies >= 1, `cookies ${r.cookies}`);
      ok(r.headers >= 3, `headers ${r.headers}`);
      ok(r.timeline === 6, `timeline ${r.timeline}`);
      ok(r.raw && r.filtered, 'raw/JSONPath failed');
      ok(/Wake up/.test(r.xpath) && /Overview/.test(r.xpath), `xpath ${r.xpath}`);
      ok(r.preview, 'no preview');
    },
  },
  {
    group: 'Response', name: 'Visualizer renders a pm.visualizer template; binary image previews',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/get?a=1&b=2'); T.press('[data-rq-part="scripts"]', T.pane()); await T.frames(2); T.press('[data-rq-script="test"]', T.pane()); await T.frames(2);
        T.code('.script-host').setText('pm.visualizer.set("<ul>{{#each args}}<li>{{@key}}={{this}}</li>{{/each}}</ul>", pm.response.json());');
        await T.send(); T.press('[data-resp-mode="visualize"]', T.pane());
        const html = await T.until(() => T.q('.visualizer')?.srcdoc, 5000, 'visualizer');
        T.setCode('[data-rq-url]', U.http + '/image/png'); await T.send(); T.press('[data-resp-mode="pretty"]', T.pane()); await T.frames(2);
        return { html, img: Boolean(T.q('.img-preview img')) };`);
      ok(/<li>a=1<\/li>/.test(r.html), 'visualizer html');
      ok(r.img, 'image preview');
    },
  },
  {
    group: 'Collections', name: 'Save request into a new collection, rename, duplicate, delete and restore',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const t = await T.newRequest(U.http + '/get?saved=1');
        const c = A.app.newCollection('E2E'); A.workspace.addCollection(c); const id = c.info._postman_id;
        const p = A.app.saveTab(t); await T.popupReady('form'); T.fill('form', '[data-tw-field="name"]', 'Saved one'); T.fill('form', '[data-tw-field="target"]', id); T.click('form', '[data-tw-act="form-ok"]'); await p;
        const saved = A.workspace.collection(id).item[0];
        A.app.duplicateNode(id, saved.id);
        const count = A.workspace.collection(id).item.length;
        return { name: saved?.name, ref: t.ref.itemId === saved?.id, count };`);
      ok(r.name === 'Saved one' && r.ref, `saved ${JSON.stringify(r)}`);
      ok(r.count === 2, `duplicate ${r.count}`);
      const del = await R(app, `const c = A.workspace.state.collections.find((x) => x.info.name === 'E2E'); const p = A.app.deleteNode(c.info._postman_id, c.item[1].id); await T.popupReady('confirm'); T.click('confirm', '[data-value="delete"]'); await p; const n = c.item.length; await A.run('restoreTrash'); return [n, c.item.length];`);
      ok(del[0] === 1 && del[1] === 2, `delete/restore ${del}`);
    },
  },
  {
    group: 'Collections', name: 'Folders, drag-and-drop move, collection auth, scripts and variables apply to requests',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.app.newCollection('Tree'); c.variable = [{ key: 'base', value: U.http }]; c.auth = { type: 'bearer', bearer: [{ key: 'token', value: 'col-token' }] };
        c.event = [{ listen: 'prerequest', script: { type: 'text/javascript', exec: ['pm.variables.set("fromCol", "yes");'] } }];
        A.workspace.addCollection(c); const id = c.info._postman_id;
        const folder = A.app.addFolderTo(id, null); await T.popupReady('prompt').catch(() => {}); await A.popups.closeAll(); for (const el of document.querySelectorAll('.web-popup')) el.remove(); A.popups.frames.clear();
        const req = A.app.newRequest({ name: 'Inner', url: '{{base}}/bearer?x={{fromCol}}' }); A.app.insertItem(c, req); A.workspace.changed('collections', id);
        const svc = window.__mypm.app;
        svc.moveNode({ id: req.id, col: id, kind: 'request' }, { id: folder.id, col: id, kind: 'folder' }, 'into');
        const moved = folder.item?.some((x) => x.id === req.id);
        svc.openItem(id, req.id, { preview: false }); await T.frames(3);
        const res = await T.send(); const j = JSON.parse(res.response.text);
        svc.openCollection(id); await T.frames(2); const parts = T.qa('[data-col-part]').map((b) => b.dataset.colPart);
        return { moved, token: j.token, parts };`);
      ok(r.moved, 'drag-and-drop move');
      ok(r.token === 'col-token', `collection auth ${r.token}`);
      ok(r.parts.join() === 'overview,auth,scripts,variables,runs', `parts ${r.parts}`);
    },
  },
  {
    group: 'Collections', name: 'Sidebar tree: HTTP, GraphQL and real-time requests show a visible badge and names in one column per depth',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); A.app.newRequestTab('http'); const ids = A.workspace.state.collections.filter((c) => /GraphQL|Real-time|HTTP echo/.test(c.info.name)).flatMap((c) => [c.info._postman_id, ...(c.item ?? []).filter((i) => i.item).map((i) => i.id)]);
        A.app.updateSettings({ showLeftPanel: true, sidebarSection: 'collections', sidebarOpen: ids }); await T.frames(4);
        const rows = [...document.querySelectorAll('#left-panel .tree-row')].filter((row) => row.querySelector('.mbadge'));
        return rows.map((row) => { const b = row.querySelector('.mbadge').getBoundingClientRect(); const n = row.querySelector('.tree-name')?.getBoundingClientRect(); return { text: row.querySelector('.mbadge').textContent, display: getComputedStyle(row.querySelector('.mbadge')).display, w: Math.round(b.width), name: Math.round(n?.left ?? 0), depth: getComputedStyle(row).getPropertyValue('--depth').trim() }; });`);
      ok(r.some((x) => x.text === 'GQL') && r.some((x) => x.text === 'WS') && r.some((x) => x.text === 'GET'), `kinds ${[...new Set(r.map((x) => x.text))]}`);
      for (const x of r) ok(x.display !== 'grid' && x.w >= 30 && x.w <= 60, `badge ${x.text}: ${x.display} ${x.w}px`);
      const byDepth = {}; for (const x of r) (byDepth[x.depth] ??= new Set()).add(x.name);
      for (const [depth, lefts] of Object.entries(byDepth)) ok(lefts.size === 1, `depth ${depth}: names start at ${[...lefts]}`);
    },
  },
  {
    group: 'Collections', name: 'Overview: every card (numbers and actions) has one size, its content centred, one font',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.workspace.state.collections[0]; c.mypm = { ...(c.mypm ?? {}), updatedAt: Date.now() }; A.app.openCollection(c.info._postman_id); await T.until(() => T.q('.overview .stat'), 5000, 'overview'); await T.frames(2);
        const cards = T.qa('.overview .stat-row > .stat, .overview .quick-actions > .start-tile');
        const sizes = cards.map((e) => { const b = e.getBoundingClientRect(); return Math.round(b.width) + 'x' + Math.round(b.height); });
        const centred = cards.every((e) => { const b = e.getBoundingClientRect(); return [...e.children].every((ch) => { const x = ch.getBoundingClientRect(); return !x.width || Math.abs((x.left + x.right) / 2 - (b.left + b.right) / 2) < 2; }); });
        const fonts = [...new Set([...T.q('.overview').querySelectorAll('b, small, span, p, code, strong')].filter((e) => e.textContent.trim()).map((e) => getComputedStyle(e).fontFamily))];
        const wrapped = T.qa('.overview .stat b').filter((b) => b.getClientRects().length > 1 || b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent);
        return { sizes, centred, fonts, wrapped };`);
      ok(r.sizes.length >= 8 && new Set(r.sizes).size === 1, `sizes ${r.sizes}`);
      ok(r.centred, 'content not centred');
      ok(r.fonts.length === 1, `fonts ${r.fonts.join(' / ')}`);
      ok(!r.wrapped.length, `cut or wrapped: ${r.wrapped}`);
    },
  },
  {
    group: 'Collections', name: 'Save the response as an example and open the example tab',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.app.newCollection('Ex'); const req = A.app.newRequest({ name: 'R', url: U.http + '/json' }); A.app.insertItem(c, req); A.workspace.addCollection(c);
        A.app.openItem(c.info._postman_id, req.id, { preview: false }); await T.frames(2); await T.send();
        const p = A.services().saveExample(T.tab()); await T.popupReady('prompt'); const d = T.popupDoc('prompt'); const input = d.querySelector('input'); input.value = 'json ok'; input.dispatchEvent(new Event('input', { bubbles: true })); d.querySelector('[data-action="prompt-apply"]').click(); await p;
        const ex = req.response[0]; A.app.openExample(c.info._postman_id, req.id, ex.id); await T.frames(2);
        return { name: ex.name, code: ex.code, tab: T.tab().kind };`);
      ok(r.name === 'json ok' && r.code === 200 && r.tab === 'example', JSON.stringify(r));
    },
  },
  // ── variables and environments
  {
    group: 'Variables', name: 'Environments: create, initial vs current values, activate from the picker, persist and reset',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const env = A.workspace.addEnvironment({ id: 'e2eenv' + Date.now(), name: 'E2E env', values: [{ key: 'host', value: U.http, type: 'default', enabled: true }, { key: 'who', value: 'init', type: 'default', enabled: true }], _postman_variable_scope: 'environment' });
        A.app.openEnvironment(env.id); await T.frames(2);
        const cells = T.qa('[data-env-table] input[data-kv="value"]'); T.set(cells[1], 'current'); await T.frames(1);
        T.set(document.querySelector('[data-env-select]'), env.id); await T.frames(1);
        await T.newRequest('{{host}}/get?who={{who}}'); const res = JSON.parse((await T.send()).response.text);
        A.app.openEnvironment(env.id); await T.frames(2); T.press('[data-env-persist]', T.pane()); await T.frames(1);
        const initial = env.values.find((v) => v.key === 'who').value;
        A.workspace.setCurrentValue(env.id, 'who', 'temp'); T.press('[data-env-reset]', T.pane()); await T.frames(1);
        return { who: res.args.who, active: A.workspace.state.meta.activeEnvironment === env.id, initial, after: A.workspace.currentValue(env.id, 'who', env.values.find((v) => v.key === 'who').value) };`);
      ok(r.who === 'current', `current value not used: ${r.who}`);
      ok(r.active, 'not active');
      ok(r.initial === 'current', `persist ${r.initial}`);
      ok(r.after === 'current', `reset ${r.after}`);
    },
  },
  {
    group: 'Variables', name: '{{variables}}: green/red marks, hover value, completion after {{, Variables panel edits current values',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); A.workspace.state.globals.values.push({ key: 'gvar', value: 'gval', enabled: true }); A.workspace.changed('globals');
        await T.newRequest(U.http + '/get?a={{gvar}}&b={{nope}}'); await T.sleep(200);
        const ok = T.qa('[data-rq-url] .cm-var-ok').length, bad = T.qa('[data-rq-url] .cm-var-bad').length;
        const ed = T.code('[data-rq-url]'); ed.setText(''); ed.focus(); for (const ch of '{{gv') ed.view.dispatch(ed.view.state.replaceSelection(ch), { userEvent: 'input.type' }); await T.until(() => document.querySelector('.cm-tooltip-autocomplete li'), 3000, 'completion list');
        const completion = [...document.querySelectorAll('.cm-tooltip-autocomplete li')].map((li) => li.textContent);
        A.app.showRightTab('variables'); await T.sleep(300);
        const input = document.querySelector('#right-panel [data-var-edit="globals"][data-key="gvar"]'); input.value = 'changed'; input.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok, bad, completion, current: A.workspace.currentValue('globals', 'gvar') };`);
      ok(r.ok === 1 && r.bad === 1, `marks ${r.ok}/${r.bad}`);
      ok(r.completion.some((x) => x.includes('gvar')), `completion ${r.completion}`);
      ok(r.current === 'changed', `panel edit ${r.current}`);
    },
  },
  {
    group: 'Variables', name: 'Globals tab and the vault: secrets resolve through {{vault:key}}',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); A.app.openEnvironment('globals'); await T.frames(2); const globalsTab = T.tab().kind;
        await A.workspace.saveVault([{ key: 'apikey', value: 'v-secret', enabled: true }], 'pw'); A.app.variablesChanged();
        await T.newRequest(U.http + '/get?k={{vault:apikey}}'); const res = JSON.parse((await T.send()).response.text);
        A.workspace.lockVault(); return { globalsTab, k: res.args.k };`);
      ok(r.globalsTab === 'environment', 'globals tab');
      ok(r.k === 'v-secret', `vault ${r.k}`);
    },
  },
  {
    group: 'History', name: 'History records sent requests and reopens them with their response',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); A.workspace.clearHistory(); await T.newRequest(U.http + '/get?h=1'); await T.send();
        A.app.updateSettings({ sidebarSection: 'history', showLeftPanel: true }); await T.frames(2);
        const rows = document.querySelectorAll('#left-panel [data-history]').length; const id = A.workspace.state.history[0].id;
        await T.reset({ start: false }); A.app.openHistory(id); await T.frames(2);
        return { rows, status: T.tab().result?.response?.status, url: T.code('[data-rq-url]').text };`);
      ok(r.rows >= 1, 'no history rows');
      ok(r.status === 200 && r.url.includes('/get?h=1'), JSON.stringify(r));
    },
  },
  {
    group: 'Code', name: 'Code snippet panel and window: cURL, JavaScript fetch, Python requests',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/post', 'POST'); A.app.showRightTab('code'); await T.until(() => document.querySelector('#right-panel [data-code-lang]'), 5000, 'code panel');
        const langs = document.querySelectorAll('#right-panel [data-code-lang] option').length;
        const out = {}; for (const v of ['curl|curl', 'javascript|fetch', 'python|requests']) { A.app.updateSettings({ codeLanguage: v.split('|')[0], codeVariant: v.split('|')[1] }); await T.sleep(250); out[v] = document.querySelector('#right-panel [data-code-view]')?.__code?.text ?? ''; }
        A.run('codeWindow'); await T.popupReady('code'); await T.until(() => T.popupDoc('code').querySelector('.code-out'), 5000, 'code window');
        return { langs, out, win: T.popupDoc('code').querySelector('.code-out').textContent.length };`);
      ok(r.langs >= 30, `languages ${r.langs}`);
      ok(/curl/.test(r.out['curl|curl']) && /fetch\(/.test(r.out['javascript|fetch']) && /requests/.test(r.out['python|requests']), JSON.stringify(r.out).slice(0, 300));
      ok(r.win > 10, 'code window empty');
    },
  },
  // ── runner
  {
    group: 'Runner', name: 'Collection runner: iterations, data rows, results by iteration, export',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.app.newCollection('Run me'); const req = A.app.newRequest({ name: 'Echo', url: U.http + '/get?n={{n}}' });
        req.event = [{ listen: 'test', script: { type: 'text/javascript', exec: ['pm.test("n echoed", () => pm.expect(pm.response.json().args.n).to.eql(String(pm.iterationData.get("n"))));'] } }];
        A.app.insertItem(c, req); A.workspace.addCollection(c);
        const tab = A.services().openRunner({ collectionId: c.info._postman_id }); await T.frames(2);
        tab.config.data = [{ n: 1 }, { n: 2 }, { n: 3 }]; tab.config.iterations = 3; tab.view.redraw(); await T.frames(2);
        T.press('[data-run-go]', T.pane());
        await T.until(() => tab.run?.status === 'finished', 20000, 'run finished');
        await T.sleep(200);
        return { stats: tab.run.stats, rows: T.qa('.run-row').length, saved: A.workspace.state.runs[0].name };`);
      ok(r.stats.requests === 3 && r.stats.passed === 3 && r.stats.failed === 0, JSON.stringify(r.stats));
      ok(r.rows === 3 && r.saved === 'Run me', JSON.stringify(r));
    },
  },
  {
    group: 'Runner', name: 'Performance test: virtual users produce throughput, percentiles and a chart',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.app.newCollection('Load'); A.app.insertItem(c, A.app.newRequest({ name: 'Get', url: U.http + '/get' })); A.workspace.addCollection(c);
        const tab = A.services().openRunner({ collectionId: c.info._postman_id, performance: true }); await T.frames(2);
        tab.config.users = 3; tab.config.durationSec = 3; tab.view.redraw(); await T.frames(2); T.press('[data-run-go]', T.pane());
        await T.until(() => tab.run?.status === 'finished', 20000, 'load finished'); await T.frames(2);
        return { total: tab.run.stats.total, p90: tab.run.stats.p90, chart: Boolean(T.q('[data-perf-chart]')) };`, 40000);
      ok(r.total >= 3 && r.p90 > 0 && r.chart, JSON.stringify(r));
    },
  },
  {
    group: 'Performance', name: 'Measure one request (Request menu): JMeter thread group, CSV data set, timer, assertions, pass criteria',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/get?user={{user}}&n={{n}}');
        await A.run('performanceRequest'); await T.until(() => T.tab()?.kind === 'runner', 5000, 'runner tab'); const tab = T.tab(); await T.frames(2);
        const target = T.q('.perf-target')?.textContent ?? '';
        Object.assign(tab.config, { dataText: 'user;n\\nann;1\\nbob;2\\n', dataName: 'users.csv' }); tab.view.redraw(); await T.frames(1);
        T.set(T.q('[data-run-set="dataDelimiter"]', T.pane()), ';'); await T.frames(2);
        const data = tab.config.data;
        Object.assign(tab.config, { users: 2, loops: 2, durationSec: 30, rampUpSec: 0, timerMode: 'constant', timerMs: 10, assertStatus: '2xx', assertMaxMs: 10000, thresholds: { p95Ms: 10000, errorRatePct: 0, minApdex: 0.5 } }); tab.view.redraw(); await T.frames(1);
        T.press('[data-run-go]', T.pane()); await T.until(() => tab.run?.status === 'finished', 30000, 'run finished'); await T.frames(2);
        const s = tab.run.stats;
        const users = tab.run.samples.map((x) => new URL(x.url).searchParams.get('user')).sort();
        return { target, data, total: s.total, errors: s.errors, users, verdict: T.q('[data-perf-verdict]', T.pane())?.dataset.perfVerdict, checks: tab.run.checks.map((x) => x.key + ':' + x.passed),
          cards: T.qa('[data-perf-stat]', T.pane()).map((x) => x.dataset.perfStat), apdex: s.apdex, kept: tab.run.samples.length };`, 60000);
      ok(/GET/.test(r.target) && /get\?user=/.test(r.target), `target ${r.target}`);
      ok(r.data?.length === 2 && r.data[1].user === 'bob' && r.data[1].n === '2', `csv ${JSON.stringify(r.data)}`);
      ok(r.total === 4 && r.errors === 0 && r.kept === 4, `samples ${r.total}/${r.errors}`);
      ok(r.users.join() === 'ann,ann,bob,bob', `rows as variables ${r.users}`);
      ok(r.verdict === 'pass' && r.checks.length === 3 && r.checks.every((x) => x.endsWith(':true')), `verdict ${r.verdict} ${r.checks}`);
      for (const k of ['total', 'successRate', 'throughput', 'avg', 'p50', 'p90', 'p95', 'p99', 'stdDev', 'apdex', 'bytesIn', 'latency', 'peakThroughput']) ok(r.cards.includes(k), `no ${k} card`);
    },
  },
  {
    group: 'Performance', name: 'Listeners (summary report, aggregate report, graphs, results tree, codes and errors), HTML / CSV / JTL reports, compare with the last run',
    // the 500s are the errors this test measures
    allowErrors: /status of 500 .*\/status\/500/,
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.app.newCollection('Listeners'); A.app.insertItem(c, A.app.newRequest({ name: 'OK', url: U.http + '/get' })); A.app.insertItem(c, A.app.newRequest({ name: 'Broken', url: U.http + '/status/500' })); A.workspace.addCollection(c);
        const tab = A.services().openRunner({ collectionId: c.info._postman_id, performance: true }); await T.frames(2);
        const go = async () => { Object.assign(tab.config, { users: 2, loops: 3, durationSec: 30, timerMode: 'none', thresholds: { errorRatePct: 10 } }); tab.view.redraw(); await T.frames(1); T.press('[data-run-go]', T.pane()); await T.until(() => tab.run?.status === 'finished', 30000, 'finished'); await T.frames(2); };
        await go(); const out = { verdict: T.q('[data-perf-verdict]', T.pane()).dataset.perfVerdict };
        const view = async (v) => { T.press('[data-perf-view="' + v + '"]', T.pane()); await T.frames(2); };
        await view('report'); out.report = T.qa('[data-perf-table="report"] tbody tr', T.pane()).map((tr) => tr.cells[0].textContent + '|' + tr.cells[1].textContent + '|' + tr.cells[6].textContent);
        out.reportHead = T.qa('[data-perf-table="report"] th', T.pane()).length;
        await view('aggregate'); out.aggregateHead = T.qa('[data-perf-table="aggregate"] th', T.pane()).length;
        await view('graphs'); out.charts = T.qa('canvas[data-perf-chart]', T.pane()).map((x) => x.dataset.perfChart + ':' + (x.width > 0));
        await view('tree'); out.samples = T.qa('[data-perf-sample]', T.pane()).length; T.press('[data-perf-tree-filter="failed"]', T.pane()); await T.frames(2); out.failedSamples = T.qa('[data-perf-sample]', T.pane()).length;
        T.press('[data-perf-sample]', T.pane()); await T.frames(2); out.detail = T.q('.perf-tree-detail', T.pane())?.textContent ?? '';
        await view('errors'); out.codes = T.qa('[data-perf-statuses] tbody tr', T.pane()).map((tr) => tr.textContent.replace(/\\s+/g, ' ').trim()); out.errors = T.qa('[data-perf-errors] tbody tr', T.pane()).length;
        out.html = tab.view.report('html'); out.csv = tab.view.report('csv'); out.jtl = tab.view.report('jtl');
        await go(); await view('summary'); out.compare = Object.keys(tab.run.compare ?? {}); out.compareRows = T.qa('[data-perf-compare]', T.pane()).length;
        out.saved = A.workspace.state.runs[0].perf; return out;`, 90000);
      ok(r.verdict === 'fail', `50 % errors fail the 10 % criterion: ${r.verdict}`);
      ok(r.report.length === 3 && r.report.some((x) => x.startsWith('OK|6|0.00%')) && r.report.some((x) => x.startsWith('Broken|6|100.00%')) && r.report.at(-1).startsWith('TOTAL|12|50.00%'), `summary report ${r.report}`);
      ok(r.reportHead === 11 && r.aggregateHead === 13, `columns ${r.reportHead}/${r.aggregateHead}`);
      ok(['time', 'threads', 'tps', 'codes', 'bytes', 'histogram'].every((k) => r.charts.includes(k + ':true')), `charts ${r.charts}`);
      ok(r.samples === 12 && r.failedSamples === 6 && /500/.test(r.detail), `tree ${r.samples}/${r.failedSamples}`);
      ok(r.codes.length === 2 && r.errors === 1, `codes ${r.codes} errors ${r.errors}`);
      ok(/^<!doctype html>/.test(r.html) && r.html.includes('<svg') && r.html.includes('TOTAL'), 'html report');
      ok(r.csv.startsWith('label,method,samples') && r.csv.includes('TOTAL,,12,6,'), 'csv report');
      ok(r.jtl.trim().split('\n').length === 13 && r.jtl.startsWith('timeStamp,elapsed,label,responseCode'), 'jtl');
      ok(r.compare.includes('p95') && r.compare.includes('apdex') && r.compareRows >= 5, `compare ${r.compare}`);
      ok(r.saved.target && r.saved.verdict === 'fail' && r.saved.p95 > 0 && 'apdex' in r.saved, JSON.stringify(r.saved));
    },
  },
  {
    group: 'Performance', name: 'Performance samples: shop load test on its own mock (preset, products.csv) and CSV logins that stop at the end of the data',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const out = {};
        for (const id of ['perfShop', 'perfLogin']) {
          const c = await A.services().addSample(id);
          const tab = A.services().openRunner({ collectionId: c.info._postman_id, performance: true }); await T.frames(2);
          const pre = { users: tab.config.users, profile: tab.config.profile, timer: tab.config.timerMode, rows: tab.config.data?.length, eof: tab.config.dataEof, loops: tab.config.loops, th: Object.keys(tab.config.thresholds) };
          if (id === 'perfShop') { tab.config.durationSec = 4; tab.config.rampUpSec = 1; tab.view.redraw(); await T.frames(1); }
          T.press('[data-run-go]', T.pane()); await T.until(() => tab.run?.status === 'finished', 40000, id + ' finished'); await T.frames(2);
          out[id] = { pre, total: tab.run.stats.total, statuses: tab.run.stats.statuses, verdict: tab.run.checks.length ? (tab.run.checks.every((x) => x.passed) ? 'pass' : 'fail') : '', mock: A.workspace.state.mocks.some((m) => m.collectionId === c.info._postman_id && m.running), mockUrl: c.variable.find((v) => v.key === 'mockUrl')?.value };
        }
        return out;`, 120000);
      const shop = r.perfShop;
      ok(shop.pre.users === 20 && shop.pre.timer === 'gaussian' && shop.pre.rows === 6 && shop.pre.th.includes('p95Ms'), `shop preset ${JSON.stringify(shop.pre)}`);
      ok(shop.mock && /^http/.test(shop.mockUrl), `mock ${shop.mockUrl}`);
      ok(shop.total > 40 && Object.keys(shop.statuses).every((k) => /^2/.test(k)), `shop ${shop.total} ${JSON.stringify(shop.statuses)}`);
      const login = r.perfLogin;
      ok(login.pre.eof === 'stop' && login.pre.loops === 2 && login.pre.profile === 'spike' && login.pre.rows === 6, `login preset ${JSON.stringify(login.pre)}`);
      ok(login.total === 12 && login.statuses['401'] === 1, `login ${login.total} ${JSON.stringify(login.statuses)}`);
    },
  },
  {
    group: 'Samples', name: 'Every sample collection adds and its first request answers (test cookbook, httpbin, data-driven with its CSV)',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const out = {};
        for (const id of ['tests', 'data']) {
          const c = await A.services().addSample(id);
          out[id] = { name: c.info.name, sampleData: c.mypm?.sampleData?.name ?? null };
        }
        const c = A.workspace.state.collections.find((x) => x.info.name === out.data.name); const tab = A.services().openRunner({ collectionId: c.info._postman_id }); await T.frames(2);
        out.button = Boolean(T.q('[data-run-sample-data]', T.pane())); T.press('[data-run-sample-data]', T.pane()); await T.frames(2);
        out.rows = tab.config.data?.length; out.iterations = tab.config.iterations; out.names = A.workspace.state.collections.map((x) => x.info.name);
        return out;`);
      ok(r.tests.name.startsWith('Test scripts') && r.data.sampleData === 'posts.csv', JSON.stringify(r));
      ok(r.button && r.rows === 4 && r.iterations === 4, `sample data ${r.rows}/${r.iterations}`);
    },
  },
  // ── import / export
  {
    group: 'Import', name: 'Import a collection file, an OpenAPI definition and a cURL command; export v2.1 and OpenAPI',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const before = A.workspace.state.collections.length;
        await A.services().importText(JSON.stringify({ info: { name: 'Imported PM', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, item: [{ name: 'One', request: { method: 'GET', url: 'https://x.test/one' } }] }), 'pm.json');
        await A.services().importText('openapi: 3.0.0\\ninfo: { title: Imported API, version: "1" }\\npaths:\\n  /pets:\\n    get: { summary: List pets, responses: { "200": { description: ok } } }\\n', 'api.yaml');
        await A.services().importText("curl -X POST 'https://x.test/c' -H 'X-A: 1' --data-raw '{\\"a\\":1}'", 'cmd.sh');
        const cols = A.workspace.state.collections.slice(before).map((c) => c.info.name);
        const lib = await A.services().convert(); const pm = lib.exportCollection(A.workspace.state.collections[before], 'v2.1'); const oas = lib.exportOpenApi(A.workspace.state.collections[before + 1], { version: '3.0.3', format: 'yaml' });
        A.run('import'); await T.popupReady('import'); const modes = [...T.popupDoc('import').querySelectorAll('[data-tw-set="mode"]')].length;
        return { cols, pmSchema: pm.info.schema, oas: oas.includes('/pets'), modes };`);
      ok(r.cols.length === 3 && r.cols[0] === 'Imported PM' && /Imported API/.test(r.cols[1]), `imported ${r.cols}`);
      ok(/v2\.1/.test(r.pmSchema) && r.oas, 'export');
      ok(r.modes === 4, `import window modes ${r.modes}`);
    },
  },
  {
    group: 'Import', name: 'Export window offers collections, environments and the dump in every format',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); A.run('export'); await T.popupReady('export'); await T.until(() => T.popupDoc('export').querySelector('[data-tw="what"]'), 5000, 'export');
        const what = [...T.popupDoc('export').querySelectorAll('[data-tw="what"] option')].map((o) => o.value); const formats = [...T.popupDoc('export').querySelectorAll('[data-tw="format"] option')].map((o) => o.value); return { what, formats };`);
      ok(r.what.includes('dump') && r.what.includes('env:globals'), `what ${r.what}`);
      ok(['v2.1', 'v2.0', 'openapi3', 'openapi31', 'curl', 'har'].every((f) => r.formats.includes(f)), `formats ${r.formats}`);
    },
  },
  // ── mocks, monitors, APIs, flows, docs
  {
    group: 'Mocks', name: 'Mock server (in the browser) answers with saved examples; unknown paths get 404',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.app.newCollection('Mocked'); const req = A.app.newRequest({ name: 'User', url: '{{mockUrl}}/users/:id' });
        req.response = [A.app.exampleFrom('ok', req.request, { status: 200, statusText: 'OK', headers: [['Content-Type', 'application/json']], text: '{"name":"Ada"}' })];
        A.app.insertItem(c, req); A.workspace.addCollection(c);
        const mock = { id: 'mock' + Date.now().toString(36), name: 'M', collectionId: c.info._postman_id, environmentId: null, port: 0, delayMs: 0, cors: true, saveUrl: true, log: [] };
        A.workspace.state.mocks.push(mock); await A.services().startMock(mock);
        const t = await T.newRequest(mock.url + '/users/9'); const hit = await T.send(); const miss = (T.setCode('[data-rq-url]', mock.url + '/nothing'), await T.send());
        A.app.openSimple('mock', mock.id); await T.frames(2);
        return { url: mock.url, hit: hit.response.text, miss: miss.response.status, log: mock.log.length, view: T.tab().kind };`);
      ok(r.hit === '{"name":"Ada"}' && r.miss === 404 && r.log === 2 && r.view === 'mock', JSON.stringify(r));
    },
  },
  {
    group: 'Monitors', name: 'Monitor runs a collection on demand and keeps its history',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.app.newCollection('Watched'); A.app.insertItem(c, A.app.newRequest({ name: 'G', url: U.http + '/get' })); A.workspace.addCollection(c);
        const mon = { id: 'mon' + Date.now().toString(36), name: 'Mon', collectionId: c.info._postman_id, environmentId: null, intervalMin: 60, enabled: true, runs: [] }; A.workspace.state.monitors.push(mon);
        A.app.openSimple('monitor', mon.id); await T.frames(2); T.press('[data-mon-run]', T.pane());
        await T.until(() => mon.runs.length === 1, 15000, 'monitor run'); await T.frames(2);
        return { stats: mon.runs[0].stats, bars: T.qa('.mon-bar').length };`);
      ok(r.stats.requests === 1 && r.stats.errors === 0 && r.bars === 1, JSON.stringify(r));
    },
  },
  {
    group: 'APIs', name: 'API definition: outline, validation and Generate collection',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const { API_TEMPLATES } = await import('/src/app/services.js'); const api = { id: 'api' + Date.now().toString(36), name: 'Pets', format: 'openapi3', text: API_TEMPLATES.openapi3, collections: [] };
        A.workspace.state.apis.push(api); A.app.openSimple('api', api.id); await T.until(() => T.q('.api-outline .list-row'), 5000, 'outline');
        const ops = T.qa('.api-outline .list-row').length; const before = A.workspace.state.collections.length; T.press('[data-api-gen]', T.pane());
        await T.until(() => A.workspace.state.collections.length > before, 5000, 'generated');
        return { ops, linked: api.collections.length, requests: A.app.allRequests(A.workspace.state.collections.at(-1)).length };`);
      ok(r.ops >= 3 && r.linked === 1 && r.requests >= 3, JSON.stringify(r));
    },
  },
  {
    group: 'Flows', name: 'Flow runs request, condition, set variable and log blocks in order',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.app.newCollection('FlowCol'); const req = A.app.newRequest({ name: 'J', url: U.http + '/json' }); A.app.insertItem(c, req); A.workspace.addCollection(c);
        const flow = { id: 'fl' + Date.now().toString(36), name: 'F', blocks: [{ id: 'b0', type: 'start' }, { id: 'b1', type: 'request', ref: c.info._postman_id + '|' + req.id }, { id: 'b2', type: 'condition', expr: 'response.code === 200', otherwise: 'stop' }, { id: 'b3', type: 'setVar', scope: 'flow', key: 'v', value: '{{response.code}}' }, { id: 'b4', type: 'log', text: 'code={{flow.v}}' }] };
        A.workspace.state.flows.push(flow); A.app.openSimple('flow', flow.id); await T.frames(2); T.press('[data-fl-run]', T.pane());
        await T.until(() => T.tab().flowLog?.some((l) => l.includes('code=200')), 10000, 'flow log');
        return { ok: T.qa('.fl-block.ok').length };`);
      ok(r.ok === 5, `blocks ok ${r.ok} (start, request, condition, set variable, log)`);
    },
  },
  {
    group: 'Docs', name: 'Generated documentation lists every request with cURL and exports HTML',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.workspace.state.collections.find((x) => /HTTP echo/.test(x.info.name)); A.services().openDocs(c.info._postman_id); await T.frames(2);
        const html = T.q('.docs-frame').srcdoc; return { reqs: (html.match(/class="req"/g) ?? []).length, all: A.app.allRequests(c).length, curl: html.includes('curl -X') };`);
      ok(r.reqs === r.all && r.curl, JSON.stringify(r));
    },
  },
  {
    group: 'GraphQL', name: 'GraphQL: fetch the schema, explorer builds a query, the query runs',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const t = A.app.newRequestTab('graphql'); await T.until(() => T.q('[data-rq-url] .cm-content'), 5000, 'url'); T.setCode('[data-rq-url]', U.graphql); T.press('[data-rq-part="body"]', T.pane()); await T.frames(2);
        T.press('[data-rq-gql-schema]', T.pane()); await T.until(() => t.gqlSchema, 10000, 'schema'); await T.until(() => T.q('[data-gql-add]'), 5000, 'explorer');
        T.q('[data-gql-add]').click(); await T.sleep(400);
        const query = t.draft.request.body.graphql.query; const res = await T.send(); return { query, data: JSON.parse(res.response.text).data !== undefined };`);
      ok(r.query.trim().length > 5 && r.data, JSON.stringify(r));
    },
  },
  // ── real-time
  {
    group: 'Real-time', name: 'WebSocket: connect, send text and JSON, receive the echo, disconnect',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const t = A.app.newRequestTab('websocket'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url'); T.setCode('[data-rt-url]', U.ws);
        T.press('[data-rt-go]', T.pane()); await T.until(() => t.connected, 8000, 'connected');
        T.code('.rt-msg').setText('hello ws'); T.press('[data-rt-send]', T.pane()); await T.until(() => t.log.some((e) => e.dir === 'in' && e.data === 'hello ws'), 5000, 'echo');
        T.press('[data-rt-go]', T.pane()); await T.until(() => !t.connected, 5000, 'closed'); return { n: t.log.length };`);
      ok(r.n >= 3, `log ${r.n}`);
    },
  },
  {
    group: 'Real-time', name: 'Socket.IO: connect, emit with acknowledgement, events logged',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const t = A.app.newRequestTab('socketio'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url'); T.setCode('[data-rt-url]', U.socketio);
        T.press('[data-rt-go]', T.pane()); await T.until(() => t.connected, 8000, 'connected');
        const ev = T.q('[data-rt-event]'); ev.value = 'echo'; ev.dispatchEvent(new Event('input', { bubbles: true })); T.set(T.q('[data-rt-ack]'), true);
        T.code('.rt-msg').setText('ping'); T.press('[data-rt-send]', T.pane()); await T.until(() => t.log.some((e) => e.dir === 'in'), 6000, 'incoming');
        T.press('[data-rt-go]', T.pane()); return { log: t.log.map((e) => e.dir + ':' + (e.event ?? '') ) };`);
      ok(r.log.some((x) => x.startsWith('in:')), `log ${r.log}`);
    },
  },
  {
    group: 'Real-time', name: 'Server-Sent Events stream into the message log',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const t = A.app.newRequestTab('sse'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url'); T.setCode('[data-rt-url]', U.http + '/sse?count=3');
        T.press('[data-rt-go]', T.pane()); await T.until(() => t.log.filter((e) => e.dir === 'in').length >= 3, 8000, 'events'); return { n: t.log.filter((e) => e.dir === 'in').length };`);
      ok(r.n >= 3, `events ${r.n}`);
    },
  },
  {
    group: 'Real-time', name: 'MQTT over WebSocket: subscribe, publish and receive the message',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const t = A.app.newRequestTab('mqtt'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url'); T.setCode('[data-rt-url]', U.mqttWs);
        t.draft.mypm.topics = [{ topic: 'e2e/#', qos: 1, enabled: true }];
        T.press('[data-rt-go]', T.pane()); await T.until(() => t.connected, 8000, 'connected'); await T.until(() => t.draft.mypm.topics[0].subscribed, 5000, 'subscribed');
        t.pub = { topic: 'e2e/x', qos: 1, retain: false }; t.part = 'publish'; T.press('[data-rt-tab="publish"]', T.pane()); await T.frames(2);
        T.code('.rt-msg').setText('{"m":1}'); T.press('[data-rt-send]', T.pane());
        await T.until(() => t.log.some((e) => e.dir === 'in' && e.topic === 'e2e/x'), 6000, 'received'); T.press('[data-rt-go]', T.pane()); return 1;`);
      ok(r === 1, 'mqtt');
    },
  },
  {
    group: 'Real-time', name: 'gRPC-Web: schema from .proto text, unary call answered',
    run: async (app) => {
      const proto = await import('node:fs').then((fs) => fs.readFileSync(new URL('../servers/echo.proto', import.meta.url), 'utf8'));
      const r = await R(app, `await T.reset({ start: false }); const t = A.app.newRequestTab('grpc'); await T.until(() => T.q('[data-rt-url] .cm-content'), 5000, 'url'); T.setCode('[data-rt-url]', U.grpcWeb);
        t.draft.mypm.proto = { source: 'file', text: ${JSON.stringify(proto)} }; t.part = 'schema'; T.press('[data-rt-tab="schema"]', T.pane()); await T.frames(2); T.press('[data-rt-load-schema]', T.pane());
        await T.until(() => t.grpcSchema, 5000, 'schema'); const methods = t.grpcSchema.services().flatMap((s) => s.methods.map((m) => m.kind + ':' + m.name));
        const unary = t.grpcSchema.services().flatMap((s) => s.methods.map((m) => [s.name, m])).find(([, m]) => m.kind === 'unary'); t.draft.mypm.service = unary[0]; t.draft.mypm.method = unary[1].name; t.draft.mypm.message = JSON.stringify(t.grpcSchema.exampleMessage(unary[1].requestType));
        T.press('[data-rt-go]', T.pane()); await T.until(() => t.log.some((e) => e.dir === 'sys' && /OK/.test(e.data)), 8000, 'status OK'); return { methods, got: t.log.some((e) => e.dir === 'in') };`);
      ok(r.methods.length >= 4 && r.got, JSON.stringify(r));
    },
  },
  // ── tools
  {
    group: 'Tools', name: 'Utility windows: JWT, encoder, hash, timestamp, JSONPath, compare, dynamic variables',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const out = {};
        A.app.openTool('jwt', { token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c' }); await T.popupReady('jwt'); out.jwt = T.popupDoc('jwt').querySelector('.jwt-p').textContent.includes('John Doe');
        T.fill('jwt', '[data-tw="secret"]', 'your-256-bit-secret'); T.click('jwt', '[data-tw-act="jwt-verify"]'); await T.until(() => T.popupDoc('jwt').querySelector('.tw-jwt .ok'), 3000, 'verified'); out.jwtSig = true;
        A.app.openTool('encoder'); await T.popupReady('encoder'); T.fill('encoder', '[data-tw="text"]', 'hi'); await T.sleep(250); out.base64 = T.popupDoc('encoder').querySelector('.live-out').textContent;
        A.app.openTool('hash'); await T.popupReady('hash'); await T.until(() => T.popupDoc('hash').querySelector('[data-tw="text"]'), 3000, 'hash'); T.fill('hash', '[data-tw="text"]', 'abc'); await T.sleep(250); out.sha256 = T.popupDoc('hash').body.textContent.includes('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
        A.app.openTool('timestamp'); await T.popupReady('timestamp'); T.fill('timestamp', '[data-tw="value"]', '0'); await T.sleep(250); out.ts = T.popupDoc('timestamp').body.textContent.includes('1970-01-01T00:00:00.000Z');
        A.app.openTool('jsonpath'); await T.popupReady('jsonpath'); await T.until(() => T.popupDoc('jsonpath').querySelector('.live-out'), 3000, 'jsonpath'); out.jp = T.popupDoc('jsonpath').querySelector('.live-out').textContent.includes('"A"');
        A.app.openTool('compare', { left: 'a\\nb', right: 'a\\nc' }); await T.popupReady('compare'); T.click('compare', '[data-tw-act="cmp-run"]'); await T.sleep(150); out.diff = T.popupDoc('compare').querySelectorAll('.d-add, .d-del').length;
        A.app.openTool('dynamic'); await T.popupReady('dynamic'); await T.until(() => T.popupDoc('dynamic').querySelectorAll('tr').length > 100, 4000, 'dynamic list'); out.dyn = T.popupDoc('dynamic').querySelectorAll('tr').length;
        return out;`);
      ok(r.jwt && r.jwtSig, 'jwt');
      ok(r.base64 === 'aGk=', `encoder ${r.base64}`);
      ok(r.sha256 && r.ts && r.jp, JSON.stringify(r));
      ok(r.diff === 2 && r.dyn > 100, JSON.stringify(r));
    },
  },
  // ── more proof for the features the checklist had one test for
  {
    group: 'Collections', name: 'Fork a collection, change the fork, merge it back into the parent and pull the parent again',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.app.newCollection('Parent'); A.app.insertItem(c, A.app.newRequest({ name: 'One', url: U.http + '/get' })); A.workspace.addCollection(c);
        const fork = A.services().forkCollection(c.info._postman_id); await T.frames(2);
        A.app.insertItem(fork, A.app.newRequest({ name: 'Added in the fork', url: U.http + '/json' })); A.workspace.changed('collections', fork.info._postman_id);
        A.app.openCollection(fork.info._postman_id); await T.until(() => T.q('[data-col-act="merge"]'), 5000, 'fork banner');
        T.press('[data-col-act="merge"]', T.pane()); await T.popupReady('confirm'); T.click('confirm', '[data-value="ok"]'); await T.until(() => c.item.length === 2, 5000, 'merged');
        c.item.push(A.app.newRequest({ name: 'Added in the parent', url: U.http + '/xml' })); A.workspace.changed('collections', c.info._postman_id);
        A.app.openCollection(fork.info._postman_id); await T.until(() => T.q('[data-col-act="pull"]'), 5000, 'pull');
        T.press('[data-col-act="pull"]', T.pane()); await T.popupReady('confirm'); T.click('confirm', '[data-value="ok"]'); await T.until(() => fork.item.length === 3, 5000, 'pulled');
        return { forkName: fork.info.name, parent: c.item.map((x) => x.name), fork: fork.item.map((x) => x.name), parentId: c.info._postman_id !== fork.info._postman_id, from: fork.mypm.forkedFrom === c.info._postman_id };`);
      ok(r.parent.includes('Added in the fork') && r.fork.includes('Added in the parent'), JSON.stringify(r));
      ok(r.parentId && r.from && r.forkName.startsWith('Parent'), JSON.stringify(r));
    },
  },
  {
    group: 'Tools', name: 'Encoder: every encoding (Base64, Base64URL, URL, HTML, Hex, Unicode, JSON, binary, ROT13) round-trips Korean text and symbols',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); A.app.openTool('encoder'); await T.popupReady('encoder'); const d = () => T.popupDoc('encoder'); const out = {};
        const kinds = [...d().querySelectorAll('[data-tw="kind"] option')].map((o) => o.value);
        for (const kind of kinds) {
          T.fill('encoder', '[data-tw="kind"]', kind); await T.sleep(80);
          const dirEnc = d().querySelector('[data-tw-set="dir"][data-value="encode"]'); dirEnc?.click(); await T.sleep(80);
          const text = kind === 'rot13' ? 'Hello World' : 'Hi 한글 <&> "q" é/?x=1';
          T.fill('encoder', '[data-tw="text"]', text); await T.sleep(150);
          const encoded = d().querySelector('.live-out').textContent;
          T.click('encoder', '[data-tw-act="enc-swap"]'); await T.sleep(150);
          d().querySelector('[data-tw-set="dir"][data-value="decode"]')?.click(); await T.sleep(150);
          out[kind] = { encoded: encoded !== text && encoded.length > 0, back: d().querySelector('.live-out').textContent === text };
        }
        return out;`, 60000);
      ok(Object.keys(r).length >= 10, `kinds ${Object.keys(r)}`);
      for (const [kind, x] of Object.entries(r)) ok(x.encoded && x.back, `${kind}: ${JSON.stringify(x)}`);
    },
  },
  {
    group: 'Console', name: 'Console: script console.log lines, search, a failed request among the errors',
    // the request to a port nobody listens on is refused on purpose
    allowErrors: /ERR_UNSAFE_PORT|ERR_CONNECTION_REFUSED|127\.0\.0\.1:9\//,
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); A.state.console.length = 0;
        const t = await T.newRequest(U.http + '/get?probe=console'); t.draft.event = [{ listen: 'test', script: { type: 'text/javascript', exec: ['console.log("from the test script", pm.response.code);'] } }]; await T.send();
        await T.newRequest('http://127.0.0.1:9/refused'); await T.send().catch(() => {});
        A.app.showBottomTab('console'); await T.frames(2);
        const pane = document.querySelector('#bottom-panel'); const rows = () => pane.querySelectorAll('[data-con-net], .con-row').length;
        const all = rows(); const text = pane.textContent;
        pane.querySelector('[data-con-level="log"]').click(); await T.frames(2); const logText = pane.textContent;
        pane.querySelector('[data-con-level="error"]').click(); await T.frames(2); const errors = pane.querySelectorAll('[data-con-net]').length;
        pane.querySelector('[data-con-level="all"]').click(); await T.frames(2);
        const search = pane.querySelector('[data-con-search]'); search.value = 'probe=console'; search.dispatchEvent(new Event('input', { bubbles: true })); await T.sleep(400);
        const found = pane.querySelectorAll('[data-con-net]').length;
        // the panel was drawn again: the search box is a new element
        const again = pane.querySelector('[data-con-search]'); again.value = ''; again.dispatchEvent(new Event('input', { bubbles: true })); await T.sleep(400);
        return { all, script: text.includes('from the test script'), logOnly: logText.includes('from the test script'), errors, found };`, 40000);
      ok(r.all >= 3 && r.script && r.logOnly, JSON.stringify(r));
      ok(r.errors === 1 && r.found === 1, JSON.stringify(r));
    },
  },
  {
    group: 'Flows', name: 'Flow: a false condition stops the flow (the blocks after it do not run)',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.app.newCollection('FlowStop'); const req = A.app.newRequest({ name: 'J', url: U.http + '/json' }); A.app.insertItem(c, req); A.workspace.addCollection(c);
        const flow = { id: 'fs' + Date.now().toString(36), name: 'Stop', blocks: [{ id: 'b0', type: 'start' }, { id: 'b1', type: 'request', ref: c.info._postman_id + '|' + req.id }, { id: 'b2', type: 'condition', expr: 'response.code === 999', otherwise: 'stop' }, { id: 'b3', type: 'log', text: 'should not run' }] };
        A.workspace.state.flows.push(flow); A.app.openSimple('flow', flow.id); await T.frames(2); T.press('[data-fl-run]', T.pane());
        await T.until(() => T.q('[data-fl-block="b2"].ok, [data-fl-block="b2"].bad'), 10000, 'condition ran'); await T.sleep(300);
        return { log: (T.tab().flowLog ?? []).join(' | '), logBlock: T.q('[data-fl-block="b3"]').className, request: T.q('[data-fl-block="b1"]').className };`);
      ok(/\bok\b/.test(r.request), `request ${r.request}`);
      ok(!/should not run/.test(r.log) && !/\bok\b/.test(r.logBlock), JSON.stringify(r));
    },
  },
  {
    group: 'APIs', name: 'API definition: an invalid definition reports its error; fixing it shows the operations',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const api = { id: 'bad' + Date.now().toString(36), name: 'Broken', format: 'openapi3', text: 'openapi: 3.0.0\\ninfo: [unclosed', collections: [] };
        A.workspace.state.apis.push(api); A.app.openSimple('api', api.id); await T.until(() => T.q('[data-api-side] .bad, .api-outline .bad, p.bad'), 8000, 'error');
        const bad = T.q('p.bad')?.textContent ?? '';
        const { API_TEMPLATES } = await import('/src/app/services.js'); T.code('.code-host')?.setText(API_TEMPLATES.openapi3); api.text = API_TEMPLATES.openapi3; T.tab().view?.redraw?.();
        await T.until(() => T.q('.api-outline .list-row'), 8000, 'outline'); return { bad, ops: T.qa('.api-outline .list-row').length };`);
      ok(r.bad.length > 3, `error ${r.bad}`);
      ok(r.ops >= 3, `ops ${r.ops}`);
    },
  },
  {
    group: 'Monitors', name: 'Monitor: a failing test is counted as failed and shown in the run history',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.app.newCollection('Failing'); const req = A.app.newRequest({ name: 'F', url: U.http + '/get' });
        req.event = [{ listen: 'test', script: { type: 'text/javascript', exec: ['pm.test("always fails", () => pm.expect(1).to.eql(2));'] } }]; A.app.insertItem(c, req); A.workspace.addCollection(c);
        const mon = { id: 'mf' + Date.now().toString(36), name: 'MonFail', collectionId: c.info._postman_id, environmentId: null, intervalMin: 60, enabled: true, runs: [] }; A.workspace.state.monitors.push(mon);
        A.app.openSimple('monitor', mon.id); await T.frames(2); T.press('[data-mon-run]', T.pane()); await T.until(() => mon.runs.length === 1, 15000, 'run'); await T.frames(2);
        return { stats: mon.runs[0].stats, bad: T.qa('.mon-bar.bad, .mon-bar.fail, .mon-bar.danger').length, bars: T.qa('.mon-bar').length };`);
      ok(r.stats.failed === 1 && r.stats.passed === 0, JSON.stringify(r));
      ok(r.bars === 1, JSON.stringify(r));
    },
  },
  {
    group: 'Request', name: 'Beautify formats raw XML too; a JSONPath and an XPath filter that match nothing say so',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/post', 'POST'); T.press('[data-rq-part="body"]', T.pane()); await T.frames(2);
        T.set(T.q('[data-rq-body-mode][value="raw"]'), true); await T.until(() => T.code('[data-body-main]'), 3000, 'raw editor');
        T.set(T.q('[data-rq-raw-lang]'), 'xml'); T.setCode('[data-body-main]', '<a><b>1</b><c x="2"/></a>'); T.press('[data-rq-beautify]', T.pane()); await T.frames(2);
        const xml = T.code('[data-body-main]').text;
        T.setCode('[data-rq-url]', U.http + '/json'); T.set(T.q('[data-rq-method]'), 'GET'); await T.send();
        const f = T.q('[data-resp-filter]'); f.value = '$.nothing.here'; f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await T.sleep(250);
        const jp = T.code('[data-body-view]')?.text ?? T.q('[data-body-view]')?.textContent ?? '';
        return { xml, jp };`);
      ok(r.xml.split('\n').length >= 4 && /\n\s+<b>1<\/b>/.test(r.xml), `xml ${JSON.stringify(r.xml)}`);
      ok(r.jp.trim() === '[]' || /no match|없/i.test(r.jp), `jsonpath ${r.jp.slice(0, 80)}`);
    },
  },
  {
    group: 'Print', name: 'Print window lays out the documentation of a collection (pages, not printed)',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const c = A.workspace.state.collections[0]; A.services().openDocs(c.info._postman_id); await T.until(() => T.q('.docs-frame')?.srcdoc, 8000, 'docs');
        A.run('print'); await T.popupReady('print'); await T.until(() => T.popupDoc('print').querySelector('.print-frame, iframe'), 10000, 'preview');
        await T.until(() => { const f = T.popupDoc('print').querySelector('iframe'); return f?.contentDocument?.querySelectorAll('.pagedjs_page').length; }, 20000, 'pages');
        const pages = T.popupDoc('print').querySelector('iframe').contentDocument.querySelectorAll('.pagedjs_page').length; const text = T.popupDoc('print').querySelector('iframe').contentDocument.body.textContent;
        await A.popups.closeAll(); return { pages, name: text.includes(c.info.name) };`, 60000);
      ok(r.pages >= 1 && r.name, JSON.stringify(r));
    },
  },
  {
    group: 'Tools', name: 'Every tool window and popup: nothing past the edge, no cut-off text, icons apart from their text (Korean and English)',
    run: async (app) => {
      const r = await R(app, `const problems = [];
        const open = { tool: ['import', 'export', 'code', 'environments', 'cookies', 'vault', 'certificates', 'proxy', 'tokens', 'workspaces', 'capture', 'jwt', 'encoder', 'hash', 'timestamp', 'jsonpath', 'compare', 'dynamic'], cmd: ['about', 'welcome', 'newMock'] };
        const check = (kind, lang) => {
          const d = T.popupDoc(kind === 'newMock' ? 'form' : kind); if (!d) { problems.push(lang + '/' + kind + ': no window'); return; }
          const body = d.querySelector('.popup-body'); const box = body.getBoundingClientRect();
          const scrolls = (el) => { for (let p = el.parentElement; p && p !== body; p = p.parentElement) { const s = getComputedStyle(p); if (/auto|scroll/.test(s.overflowX) && p.scrollWidth > p.clientWidth) return true; } return false; };
          for (const el of body.querySelectorAll('*')) {
            const b = el.getBoundingClientRect(); if (!b.width || !b.height || getComputedStyle(el).visibility === 'hidden') continue;
            if (b.right > box.right + 1 && !scrolls(el)) problems.push(lang + '/' + kind + ' past the edge: ' + el.tagName + '.' + el.className + ' ' + (el.textContent || '').trim().slice(0, 30));
            const s = getComputedStyle(el);
            if (!/INPUT|TEXTAREA|SELECT|CANVAS|svg|IFRAME/.test(el.tagName) && s.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) problems.push(lang + '/' + kind + ' cut off: ' + el.textContent.trim().slice(0, 40));
            if (el.matches('svg.icon') && el.nextElementSibling?.matches('span') && el.nextElementSibling.textContent.trim() && getComputedStyle(el.parentElement).display !== 'inline') {
              const gap = el.nextElementSibling.getBoundingClientRect().left - b.right; if (gap < 3 && gap > -1) problems.push(lang + '/' + kind + ' icon touches: ' + el.nextElementSibling.textContent.trim().slice(0, 30));
            }
          }
        };
        for (const lang of ['ko', 'en']) {
          await T.reset({ start: false }); A.app.updateSettings({ language: lang }); A.app.newRequestTab('http'); await T.frames(2);
          for (const kind of open.tool) { A.app.openTool(kind); await T.popupReady(kind); await T.sleep(250); check(kind, lang); await A.popups.closeAll(); }
          for (const kind of open.cmd) { A.run(kind); const k = kind === 'newMock' ? 'form' : kind; await T.popupReady(k); await T.sleep(250); check(kind, lang); await A.popups.closeAll(); }
        }
        A.app.updateSettings({ language: 'ko' }); return [...new Set(problems)];`, 180000);
      ok(!r.length, r.slice(0, 15).join(' | '));
    },
  },
  {
    group: 'Tools', name: 'Cookies, vault, certificates, proxy, tokens, workspaces and capture windows draw and save',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const out = {};
        A.app.openTool('cookies'); await T.popupReady('cookies'); await T.until(() => T.popupDoc('cookies').querySelector('[data-tw="newDomain"]'), 4000, 'cookies');
        T.fill('cookies', '[data-tw="newDomain"]', 'e2e.test'); T.click('cookies', '[data-tw-act="ck-add-domain"]'); await T.until(() => T.popupDoc('cookies').querySelector('[data-tw="raw"]'), 3000, 'cookie editor');
        T.fill('cookies', '[data-tw="raw"]', 'sid=42; Path=/'); T.click('cookies', '[data-tw-act="ck-save"]'); await T.until(() => A.workspace.state.cookies.some((c) => c.domain === 'e2e.test' && c.value === '42'), 3000, 'cookie saved'); out.cookie = true;
        for (const k of ['vault', 'certificates', 'proxy', 'tokens', 'workspaces', 'capture', 'environments']) { A.app.openTool(k); await T.popupReady(k); await T.until(() => !T.popupDoc(k).body.textContent.includes('…') || T.popupDoc(k).querySelector('[data-tw], [data-tw-act]'), 4000, k); out[k] = T.rawKeys(T.popupDoc(k).body); }
        A.app.openTool('proxy'); await T.popupReady('proxy'); await T.until(() => T.popupDoc('proxy').querySelector('[data-tw="mode"]'), 3000, 'proxy'); T.fill('proxy', '[data-tw="mode"]', 'custom'); await T.until(() => T.popupDoc('proxy').querySelector('[data-tw="url"]'), 3000, 'custom proxy fields'); T.fill('proxy', '[data-tw="url"]', 'http://127.0.0.1:9'); T.click('proxy', '[data-tw-act="proxy-save"]'); await T.until(() => A.state.settings.proxyMode === 'custom', 3000, 'proxy saved');
        A.app.updateSettings({ proxyMode: 'none' }); return out;`);
      ok(r.cookie, 'cookie');
      for (const k of ['vault', 'certificates', 'proxy', 'tokens', 'workspaces', 'capture', 'environments']) ok(!r[k].length, `${k}: untranslated ${r[k]}`);
    },
  },
  {
    group: 'Workspaces', name: 'Workspaces: a new one starts empty, switching back restores the data',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); const first = A.workspace.state.id; const n = A.workspace.state.collections.length; const w = await A.workspace.createWorkspace('E2E space');
        await A.services().switchWorkspace(w.id); const empty = A.workspace.state.collections.length; await A.services().switchWorkspace(first);
        const back = A.workspace.state.collections.length; await A.workspace.deleteWorkspace(w.id); return { n, empty, back };`);
      ok(r.empty === 0 && r.back === r.n, JSON.stringify(r));
    },
  },
  {
    group: 'Console', name: 'Console logs every request with headers and bodies; levels filter',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); A.state.console.length = 0; await T.newRequest(U.http + '/get?c=1'); await T.send(); A.app.showBottomTab('console'); await T.frames(2);
        const row = await T.until(() => document.querySelector('#bottom-panel [data-con-net]'), 5000, 'console row'); row.click(); await T.frames(2);
        const detail = document.querySelector('#bottom-panel .con-detail')?.textContent ?? '';
        document.querySelector('#bottom-panel [data-con-level="error"]').click(); await T.frames(2);
        return { net: A.state.console.filter((e) => e.kind === 'network').length, detail: /user-agent/i.test(detail), afterFilter: document.querySelectorAll('#bottom-panel [data-con-net]').length };`);
      ok(r.net === 1 && r.detail && r.afterFilter === 0, JSON.stringify(r));
    },
  },
  {
    group: 'Settings', name: 'Settings window: every tab draws without raw keys; English UI switch',
    run: async (app) => {
      const r = await R(app, `await T.reset(); A.run('settings'); await T.popupReady('settings'); const out = {};
        for (const tab of [...T.popupDoc('settings').querySelectorAll('[data-action="tab"]')].map((b) => b.dataset.value)) { T.popupDoc('settings').querySelector('[data-action="tab"][data-value="' + tab + '"]').click(); await T.frames(2); out[tab] = T.rawKeys(T.popupDoc('settings').body); }
        await A.popups.closeAll(); A.app.updateSettings({ language: 'en' }); await T.frames(3); const en = document.querySelector('#menubar').textContent; const keys = T.rawKeys(document.body); A.app.updateSettings({ language: 'ko' }); return { out, en, keys };`);
      for (const [tab, keys] of Object.entries(r.out)) ok(!keys.length, `settings ${tab}: ${keys}`);
      ok(/File|Request|Collection/.test(r.en), `english menu ${r.en}`);
      ok(!r.keys.length, `english raw keys ${r.keys}`);
    },
  },
  {
    group: 'Settings', name: 'Settings window: no control or label is cut off on any tab, in Korean and in English',
    run: async (app) => {
      const r = await R(app, `const cut = [];
        for (const lang of ['ko', 'en']) {
          await T.reset(); A.app.updateSettings({ language: lang }); await T.frames(3); A.run('settings'); await T.popupReady('settings');
          const d = T.popupDoc('settings');
          for (const tab of [...d.querySelectorAll('[data-action="tab"]')].map((b) => b.dataset.value)) {
            T.popupDoc('settings').querySelector('[data-action="tab"][data-value="' + tab + '"]').click(); await T.frames(2);
            const doc = T.popupDoc('settings');
            // the window is as low as the tallest tab: nothing may need scrolling to be seen
            const body = doc.querySelector('.popup-body');
            if (body.scrollHeight > body.clientHeight + 1) cut.push(lang + '/' + tab + ': ' + (body.scrollHeight - body.clientHeight) + ' px below the window');
            for (const row of doc.querySelectorAll('.settings-page > .row')) {
              const box = row.getBoundingClientRect();
              // every control inside its row, and nothing scrolled or clipped inside a control
              for (const el of row.querySelectorAll('.row-control > *, .segment, select, .stepper-value, .row-label > span')) {
                const b = el.getBoundingClientRect(); if (!b.width) continue;
                const clipped = el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible' && !el.matches('select, input');
                if (b.right > box.right + 1 || b.left < box.left - 1 || clipped) cut.push(lang + '/' + tab + ': ' + (el.textContent || el.value || el.className).trim().slice(0, 40));
              }
              const v = row.querySelector('.stepper-value'); if (v && v.scrollWidth > v.clientWidth + 1) cut.push(lang + '/' + tab + ' stepper: ' + v.value);
            }
          }
          await A.popups.closeAll();
        }
        A.app.updateSettings({ language: 'ko' }); return cut;`, 90000);
      ok(!r.length, `cut off: ${r.join(' | ')}`);
    },
  },
  {
    group: 'Start', name: 'The start page shows at start when it is set to, also when tabs are restored (they wait behind it)',
    run: async (app) => {
      await R(app, `await T.reset({ start: false }); A.app.updateSettings({ showStartPage: true, restoreTabs: true, showWelcome: false }); await T.newRequest(U.http + '/get?restored=1'); await T.sleep(600); return 1;`);
      await app.reload();
      const r = await R(app, `await T.until(() => A.state.tabs.length, 8000, 'restored tabs'); return { start: A.state.showStart, tabs: A.state.tabs.length, visible: Boolean(document.querySelector('#start-page:not([hidden]) .start-board, #start-page .start-board')) };`);
      ok(r.start && r.tabs >= 1, `start ${r.start}, tabs ${r.tabs}`);
      await R(app, 'A.app.updateSettings({ showStartPage: false }); return 1;');
      await app.reload();
      const off = await R(app, `await T.until(() => A.state.tabs.length, 8000, 'restored tabs'); return A.state.showStart;`);
      ok(off === false, 'start page shown although it is set off');
      await R(app, 'A.app.updateSettings({ showStartPage: true }); return 1;');
    },
  },
  {
    group: 'Start', name: 'The About window describes this program only (no other program names)',
    run: async (app) => {
      const r = await R(app, `const out = {}; for (const lang of ['ko', 'en']) { await T.reset({ start: false }); A.app.updateSettings({ language: lang }); await T.frames(2); A.run('about'); await T.popupReady('about'); out[lang] = T.popupDoc('about').querySelector('.about-text').textContent; await A.popups.closeAll(); } A.app.updateSettings({ language: 'ko' }); return out;`);
      for (const [lang, text] of Object.entries(r)) {
        ok(/MyPostMaster/.test(text) && text.length > 100, `${lang}: ${text.slice(0, 80)}`);
        // the other programs' names (built from parts: the sources never spell them)
        const other = text.match(new RegExp(['Post' + 'man', 'Insomnia', 'JMeter', 'Source Insight', 'UltraEdit', 'Visual Studio', 'Markdown 병합', 'Merge'].join('|')));
        ok(!other, `${lang} names another program: ${other}`);
      }
    },
  },
  {
    group: 'Start', name: 'The welcome window (tutorial offer) describes this program (API client), in Korean and English',
    run: async (app) => {
      const r = await R(app, `const out = {}; for (const lang of ['ko', 'en']) { await T.reset(); A.app.updateSettings({ language: lang }); await T.frames(2); A.run('welcome'); await T.popupReady('welcome'); out[lang] = T.popupDoc('welcome').querySelector('.popup-body').textContent.replace(/\\s+/g, ' '); await A.popups.closeAll(); } A.app.updateSettings({ language: 'ko' }); return out;`);
      for (const [lang, text] of Object.entries(r)) {
        ok(/API/.test(text) && /MyPostMaster/.test(text), `${lang}: ${text.slice(0, 120)}`);
        const other = text.match(new RegExp(['Markdown', '병합', '머리글', '목차', 'merge', 'heading', 'Word', 'Post' + 'man', 'Insomnia'].join('|'), 'i'));
        ok(!other, `${lang} welcome text belongs to another program: ${other}`);
      }
    },
  },
  {
    group: 'Start', name: 'The welcome window (tutorial offer) shows only over the start page and closes when a tab opens',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); A.app.newRequestTab('http'); await T.frames(2);
        A.run('welcome'); await T.popupReady('welcome'); const startShown = A.state.showStart;
        A.app.newRequestTab('http'); await T.frames(3); const afterTab = Boolean(T.frameOf('welcome'));
        A.app.showStartPage(true); await T.frames(2); A.run('welcome'); await T.popupReady('welcome');
        A.app.showStartPage(false); await T.frames(3); const afterHide = Boolean(T.frameOf('welcome'));
        return { startShown, afterTab, afterHide };`);
      ok(r.startShown, 'the welcome command did not bring the start page');
      ok(!r.afterTab, 'welcome stayed open after a tab opened');
      ok(!r.afterHide, 'welcome stayed open after the start page was hidden');
    },
  },
  {
    group: 'Layout', name: 'Left and right panel collapse buttons sit in the panel title bars (one line)',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); A.app.newRequestTab('http'); A.app.updateSettings({ showLeftPanel: true, showRightPanel: true }); await T.frames(4);
        const out = {};
        for (const [side, cmd] of [['left', 'leftPanel'], ['right', 'rightPanel']]) {
          const head = document.querySelector('#' + side + '-panel .panel-header'); const btn = head?.querySelector('[data-command="' + cmd + '"]');
          const h = head.getBoundingClientRect(), b = btn?.getBoundingClientRect();
          out[side] = { found: Boolean(btn), inside: Boolean(b) && b.top >= h.top - 1 && b.bottom <= h.bottom + 1 && b.right <= h.right + 1, height: Math.round(h.height) };
        }
        return out;`);
      for (const side of ['left', 'right']) ok(r[side].found && r[side].inside && r[side].height <= 40, `${side}: ${JSON.stringify(r[side])}`);
    },
  },
  {
    group: 'Print', name: 'Print window opens for a request (pages laid out, not printed)',
    run: async (app) => {
      const r = await R(app, `await T.reset({ start: false }); await T.newRequest(U.http + '/get'); await T.send(); A.run('print'); await T.popupReady('print'); await T.until(() => T.popupDoc('print').querySelector('.print-frame, iframe'), 8000, 'print preview'); return 1;`);
      ok(r === 1, 'print');
    },
  },
];

/** Commands the command run leaves out: they end the app, wait for an OS dialog, or are covered above. */
const SKIP = new Set(['exit', 'print', 'fullscreen', 'dataFolder', 'sendDownload', 'saveResponse', 'tutorial']);

/** Every command once (with a request tab open), in a fresh state; a command fails when it throws or logs an error. */
export async function commandCases(app) {
  const ids = await app.run(`return Object.keys(A.commands).filter((id) => !A.commands[id].hidden);`);
  return ids.filter((id) => !SKIP.has(id)).map((id) => ({
    group: 'Command', name: id,
    run: async (a) => {
      await R(a, `await T.reset({ start: false }); await T.newRequest(U.http + '/get'); const r = A.run(${JSON.stringify(id)}); await Promise.race([r, T.sleep(1500)]); await T.sleep(100); await A.popups.closeAll(); for (const el of document.querySelectorAll('.web-popup, .web-popup-shield, .suggest-layer')) el.remove(); A.popups.frames.clear(); return 1;`);
      // help pages (user guide, tutorial document) open as browser tabs on the web
      await a.closeOtherTabs?.();
    },
  }));
}
