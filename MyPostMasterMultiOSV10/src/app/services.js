// Everything the main window does besides drawing: network options (proxy, certificates), pm.sendRequest, OAuth 2.0,
// GraphQL introspection, code snippets, examples and saved responses, import and workspaces, sample collections,
// mock servers (desktop: a real local HTTP server; web: answered inside the app), monitors (scheduled runs while the
// app is open), the capture proxy, documentation, printing, the request / response / examples menus.
import { icon } from '../icons.js';
import { t, locale } from '../i18n.js';
import { uid } from '../domain/ids.js';
import { send as httpSend, setLocalHandler, fromBase64, toBase64, headerValue } from '../net/http.js';
import { createScopes } from '../runtime/variables.js';
import { authParams } from '../runtime/auth/index.js';
import * as o2 from '../runtime/auth/oauth2.js';
import { matchMock, mockAnswer } from '../domain/mock.js';
import { runCollection } from '../runner/runner.js';
import { SAMPLE_COLLECTIONS, SAMPLE_ENVIRONMENTS } from '../domain/samples.js';
import { withParams } from '../views/authform.js';
import { docsHtml } from '../views/docs.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hostMatches = (pattern, host) => {
  const p = String(pattern ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  const hh = String(host ?? '').toLowerCase();
  if (!p) return false;
  if (p.startsWith('*.')) return hh.endsWith(p.slice(1)) || hh === p.slice(2);
  return hh === p.split(':')[0];
};

export function createServices(ref) {
  const app = () => ref.app;
  const ws = () => app().workspace.state;
  const S = () => app().settings();
  let codegenLib = null;
  let convertLib = null;
  const codegen = async () => (codegenLib ??= await import('../domain/codegen/index.js'));
  const convert = async () => (convertLib ??= await import('../domain/convert/index.js'));
  const mockServers = new Map();
  let monitorTimer = 0;
  let capture = null;
  let tauriEvents = null;
  const desktop = () => app().desktop;

  // ── network options
  function networkOptions() {
    const s = S();
    const certs = ws().certs ?? {};
    const proxy = s.proxyMode === 'custom' && s.proxyUrl ? { url: s.proxyUrl, username: s.proxyAuth ? s.proxyUser : undefined, password: s.proxyAuth ? s.proxyPassword : undefined, bypass: String(s.proxyBypass ?? '').split(/[,;\s]+/).filter(Boolean) } : null;
    return {
      tls: { caCertPaths: certs.ca?.enabled ? certs.ca.paths ?? [] : [] },
      clientCerts: (certs.client ?? []).filter((c) => c.enabled !== false),
      pickClientCert: (url) => { try { const u = new URL(url); return (certs.client ?? []).find((c) => c.enabled !== false && hostMatches(c.host, u.hostname) && (!c.port || String(c.port) === (u.port || (u.protocol === 'https:' ? '443' : '80')))) ?? null; } catch { return null; } },
      proxy,
      useSystemProxy: s.proxyMode === 'system',
    };
  }

  // ── pm.sendRequest from scripts
  async function scriptSendRequest(def) {
    try {
      const d = typeof def === 'string' ? { url: def } : (def ?? {});
      const headers = Array.isArray(d.header) ? d.header.map((x) => (typeof x === 'string' ? { key: x.split(':')[0].trim(), value: x.split(':').slice(1).join(':').trim() } : { key: x.key, value: String(x.value ?? '') })).filter((x) => !x.disabled)
        : Object.entries(d.header ?? d.headers ?? {}).map(([key, value]) => ({ key, value: String(value) }));
      let body = null;
      if (d.body) {
        const b = d.body;
        if (b.mode === 'raw' || typeof b.raw === 'string') body = { mode: 'raw', raw: typeof b.raw === 'string' ? b.raw : JSON.stringify(b.raw), language: b.options?.raw?.language };
        else if (b.mode === 'urlencoded') body = { mode: 'urlencoded', urlencoded: (b.urlencoded ?? []).filter((x) => !x.disabled).map((x) => ({ key: x.key, value: x.value })) };
        else if (b.mode === 'formdata') body = { mode: 'formdata', formdata: (b.formdata ?? []).filter((x) => !x.disabled).map((x) => ({ key: x.key, type: x.type ?? 'text', value: x.value, src: x.src })) };
        else if (b.mode === 'graphql') body = { mode: 'graphql', graphql: { query: b.graphql?.query ?? '', variables: typeof b.graphql?.variables === 'string' ? b.graphql.variables : JSON.stringify(b.graphql?.variables ?? {}) } };
        else if (typeof b === 'string') body = { mode: 'raw', raw: b };
      }
      const url = typeof d.url === 'string' ? d.url : d.url?.raw ?? String(d.url ?? '');
      const resolved = { method: String(d.method ?? 'GET').toUpperCase(), url: /^[a-z]+:\/\//i.test(url) ? url : `http://${url}`, headers, body, options: {} };
      const net = networkOptions();
      const r = await httpSend(resolved, { ...net, settings: S(), cookies: S().cookies !== false ? ws().cookies : null });
      if (r.cookies) ws().cookies = r.cookies;
      app().logConsole({ kind: 'network', method: resolved.method, url: resolved.url, status: r.status, time: r.time, size: r.size?.body, response: r, request: 'pm.sendRequest' });
      return { error: null, response: { code: r.status, status: r.statusText, headers: r.headers.map(([key, value]) => ({ key, value })), body: r.text ?? '', responseTime: Math.round(r.time), responseSize: r.size?.body ?? 0 } };
    } catch (error) {
      app().logConsole({ level: 'error', text: `pm.sendRequest: ${error.message}`, at: Date.now() });
      return { error: { name: error.code ?? 'Error', message: error.message }, response: null };
    }
  }

  // ── requests: resolved copies for code, introspection
  async function codeRequest(tab, { resolve = true } = {}) {
    const a = app();
    const draft = tab?.draft;
    if (!draft?.request || !['request'].includes(tab.kind)) return null;
    const collection = a.tabCollection(tab);
    const scopes = resolve ? a.scopesFor(a.workspace, { collection, environmentId: ws().meta.activeEnvironment }) : createScopes({});
    try {
      const resolved = a.resolveRequest(draft.request, scopes, { protocolProfileBehavior: draft.protocolProfileBehavior ?? {}, settings: S(), keepUnresolved: !resolve, dynamic: resolve });
      const chain = collection ? (a.chainOf(collection, tab.ref?.itemId) ?? [collection]).slice(0, -1) : [];
      const auth = a.resolveAuth([{ auth: draft.request.auth ?? null }, ...[...chain].reverse().map((n) => ({ auth: n.auth ?? null }))]);
      if (auth && resolve && !['oauth2', 'ntlm', 'digest'].includes(auth.type) || (auth && ['basic', 'bearer', 'apikey'].includes(auth.type))) {
        try { const out = await a.applyAuth(auth, resolved, { resolve: (x) => (resolve && typeof scopes.resolve === 'function' ? scopes.resolve(x) : x), now: () => Date.now(), tokens: ws().tokens, scopes }); return out.req ?? resolved; } catch { return resolved; }
      }
      if (auth?.type === 'oauth2') { const p = authParams(auth); if (p.accessToken) resolved.headers.push({ key: 'Authorization', value: `${p.headerPrefix ?? 'Bearer'} ${p.accessToken}`.trim() }); }
      return resolved;
    } catch { return null; }
  }

  async function introspect(tab) {
    const gql = await import('../protocols/graphql.js');
    const resolved = await codeRequest(tab, { resolve: true });
    if (!resolved) throw new Error('no request');
    const query = gql.INTROSPECTION_QUERY ?? gql.introspectionQuery ?? gql.introspectionQueryText?.();
    const req = { ...resolved, method: 'POST', headers: [...resolved.headers.filter((x) => x.key.toLowerCase() !== 'content-type'), { key: 'Content-Type', value: 'application/json' }], body: { mode: 'raw', raw: JSON.stringify({ query }) } };
    const r = await httpSend(req, { ...networkOptions(), settings: S(), cookies: null });
    if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
    const json = JSON.parse(r.text ?? '{}');
    if (json.errors?.length && !json.data) throw new Error(json.errors[0].message);
    return gql.schemaFromIntrospection(json.data ?? json);
  }

  // ── OAuth 2.0, JWT preview, reveal
  async function authAction(tab, act, value, ctx) {
    const a = app();
    const draft = tab.draft ?? null;
    const target = ctx?.node ?? draft?.request;
    if (act === 'reveal') { const input = document.querySelector(`.tab-pane:not([hidden]) [data-auth="${value}"]`); if (input) input.type = input.type === 'password' ? 'text' : 'password'; return; }
    if (act === 'oauth2-manage') { a.openTool('tokens', {}); return; }
    if (act === 'jwt-preview') {
      const resolved = { method: 'GET', url: 'https://example.com/', headers: [], body: null, options: {} };
      try {
        const scopes = a.scopesFor(a.workspace, { collection: a.tabCollection(tab), environmentId: ws().meta.activeEnvironment });
        const out = await a.applyAuth(target.auth, resolved, { resolve: (x) => scopes.resolve?.(x) ?? x, now: () => Date.now(), tokens: ws().tokens, scopes });
        const r = out.req ?? resolved;
        const token = (r.headers.find((x) => x.key.toLowerCase() === 'authorization')?.value ?? '').replace(/^\S+\s+/, '') || new URL(r.url).searchParams.values().next().value;
        a.openTool('jwt', { token });
      } catch (error) { a.notify('error', `JWT: ${error.message}`); }
      return;
    }
    if (act === 'oauth2-use') {
      const tok = ws().tokens.find((x) => x.id === value);
      if (!tok) return;
      setTokenOn(target, tok);
      if (draft) a.markDirty(tab); else ctx?.saved?.();
      ctx?.redraw?.();
      return;
    }
    if (act === 'oauth2-get' || act === 'oauth2-refresh') {
      try {
        const tok = await getOAuth2Token(tab, target.auth, act === 'oauth2-refresh');
        if (!tok) return;
        setTokenOn(target, tok);
        if (draft) a.markDirty(tab); else ctx?.saved?.();
        ctx?.redraw?.();
        a.notify('success', t('oauth.got', { name: tok.name }));
      } catch (error) { a.showError('error.oauth', error); }
    }
  }
  function setTokenOn(target, tok) {
    const p = authParams(target.auth);
    p.accessToken = tok.accessToken;
    if (tok.refreshToken) p.refreshToken = tok.refreshToken;
    if (tok.tokenType && /^bearer$/i.test(tok.tokenType)) p.headerPrefix ??= 'Bearer';
    p.tokenId = tok.id;
    target.auth = withParams('oauth2', p);
  }

  async function getOAuth2Token(tab, auth, refresh = false) {
    const a = app();
    const scopes = a.scopesFor(a.workspace, { collection: a.tabCollection(tab), environmentId: ws().meta.activeEnvironment });
    const raw = authParams(auth);
    const p = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === 'string' ? (scopes.resolve?.(v) ?? v) : v]));
    const sendToken = async (req) => {
      const r = await httpSend(req, { ...networkOptions(), settings: S(), cookies: null });
      a.logConsole({ kind: 'network', method: req.method, url: req.url, status: r.status, time: r.time, size: r.size?.body, response: r, request: 'OAuth 2.0' });
      const res = o2.parseTokenResponse(r.status, r.text ?? '');
      if (!res.ok) return { error: res.error, errorDescription: res.error_description };
      const tk = res.token;
      return { accessToken: tk.access_token, refreshToken: tk.refresh_token ?? null, tokenType: tk.token_type, expiresIn: Number.isFinite(tk.expires_in) ? tk.expires_in : null, scope: tk.scope, idToken: tk.id_token ?? null, raw: res.raw };
    };
    let parsed;
    if (refresh) {
      if (!p.refreshToken) throw new Error(t('oauth.noRefresh'));
      parsed = await sendToken(o2.tokenRequest({ ...p, grant_type: 'refresh_token', accessTokenUrl: p.refreshTokenUrl || p.accessTokenUrl }, { refreshToken: p.refreshToken }));
    } else if (['client_credentials', 'password_credentials'].includes(p.grant_type)) {
      parsed = await sendToken(o2.tokenRequest(p, {}));
    } else {
      const pkce = p.grant_type === 'authorization_code_with_pkce' ? (p.code_verifier ? { codeVerifier: p.code_verifier } : o2.pkcePair(p.challengeAlgorithm ?? 'S256')) : null;
      const state = p.state || uid();
      const url = await o2.authorizationUrl(p, { state, codeVerifier: pkce?.codeVerifier });
      const callbackUrl = await authorize(url, p.redirect_uri, p.useBrowser === true || p.useBrowser === 'true');
      if (!callbackUrl) return null;
      const cb = o2.parseCallback(callbackUrl);
      if (cb.error) throw new Error(`${cb.error}${cb.error_description ? `: ${cb.error_description}` : ''}`);
      if (cb.state && cb.state !== state) throw new Error(t('oauth.badState'));
      if (p.grant_type === 'implicit') parsed = { ok: true, accessToken: cb.access_token, tokenType: cb.token_type, expiresIn: Number(cb.expires_in) || null, scope: cb.scope, raw: cb };
      else parsed = await sendToken(o2.tokenRequest(p, { code: cb.code, codeVerifier: pkce?.codeVerifier }));
    }
    if (!parsed?.accessToken) throw new Error(parsed?.error ? `${parsed.error}${parsed.errorDescription ? `: ${parsed.errorDescription}` : ''}` : t('oauth.noToken'));
    const tok = {
      id: uid(), name: p.tokenName || 'Token', accessToken: parsed.accessToken, refreshToken: parsed.refreshToken ?? (refresh ? p.refreshToken : null), tokenType: parsed.tokenType ?? 'Bearer',
      idToken: parsed.idToken ?? null, scope: parsed.scope ?? p.scope ?? '', expiresAt: parsed.expiresIn ? Date.now() + parsed.expiresIn * 1000 : null, at: Date.now(), grant: p.grant_type, raw: parsed.raw ?? null,
    };
    ws().tokens.unshift(tok);
    app().workspace.changed('tokens');
    return tok;
  }

  /** The authorization step: an app window (desktop), the system browser + loopback, or a browser popup (web). */
  async function authorize(url, redirectUri, useBrowser) {
    const a = app();
    if (desktop()) {
      if (useBrowser) {
        const u = new URL(redirectUri || 'http://127.0.0.1/callback');
        const r = await a.native.invoke('oauth_loopback', { url, port: Number(u.port) || 0, path: u.pathname || '/callback' });
        void r;
        return new Promise((resolve) => {
          let stop = null;
          a.native.listen('oauth-callback', (e) => { stop?.(); resolve(e.payload?.url ?? e.url ?? null); }).then((un) => { stop = un; });
          setTimeout(() => { stop?.(); resolve(null); }, 10 * 60 * 1000);
        });
      }
      return a.native.invoke('oauth_window', { url, callbackPrefix: redirectUri || 'https://oauth.pstmn.io/v1/callback', title: t('oauth.windowTitle') });
    }
    globalThis.open(url, 'mypm-oauth', 'width=600,height=720');
    const pasted = await a.promptText({ title: t('oauth.pasteCallback'), value: '', placeholder: redirectUri, glyph: 'token' });
    return pasted || null;
  }

  // ── code snippet options, examples, response file, copy as
  async function codeOptions() {
    const a = app();
    const lib = await codegen();
    const lang = lib.LANGUAGES.find((l) => l.id === S().codeLanguage) ?? lib.LANGUAGES[0];
    const current = S().codeOptions?.[lang.id] ?? {};
    const fields = (lang.options ?? []).map((o) => (o.type === 'boolean' ? { key: o.id, type: 'check', label: o.label, value: current[o.id] ?? o.default } : o.type === 'enum' ? { key: o.id, type: 'select', label: o.label, value: current[o.id] ?? o.default, options: o.values.map((v) => [v, String(v)]) } : { key: o.id, type: 'text', label: o.label, value: String(current[o.id] ?? o.default ?? '') }));
    if (!fields.length) { a.notify('info', t('code.noOptions')); return; }
    const values = await a.askForm({ title: t('code.options', { name: lang.label }), icon: 'gear', fields, okLabel: t('common.ok') });
    if (!values) return;
    for (const o of lang.options ?? []) if (o.type === 'number') values[o.id] = Number(values[o.id]) || 0;
    a.updateSettings({ codeOptions: { ...(S().codeOptions ?? {}), [lang.id]: values } });
  }

  async function copyAs(tab, language, variant) {
    const lib = await codegen();
    const resolved = await codeRequest({ ...tab, kind: 'request' }, { resolve: S().codeResolveVars !== false });
    if (!resolved) return;
    const lang = lib.LANGUAGES.find((l) => l.id === language) ?? lib.LANGUAGES[0];
    app().copyText(lib.generate(resolved, lang.id, variant ?? lang.variants[0].id, { ...(S().codeOptions?.[lang.id] ?? {}) }));
  }

  async function saveExample(tab) {
    const a = app();
    const r = tab.result?.response;
    if (!r) return;
    const name = await a.promptText({ title: t('example.save'), value: `${tab.draft.name} ${r.status}`, glyph: 'example', selectStem: false });
    if (!name) return;
    const ex = a.exampleFrom(name, tab.result.resolved ? { ...tab.draft.request } : tab.draft.request, { status: r.status, statusText: r.statusText, headers: r.headers, text: r.text ?? '', time: r.time });
    const hit = tab.ref?.itemId ? a.workspace.locate(tab.ref.itemId) : null;
    if (hit) { (hit.item.response ??= []).push(ex); a.workspace.changed('collections', hit.collection.info._postman_id); }
    else (tab.draft.response ??= []).push(ex);
    (tab.draft.response ??= []);
    if (hit && !tab.draft.response.some((x) => x.id === ex.id)) tab.draft.response.push(structuredClone(ex));
    tab.view?.drawHead?.();
    a.notify('success', t('example.saved', { name }));
  }

  async function saveResponse(tab) {
    const a = app();
    const r = tab.result?.response;
    if (!r) return;
    const ct = headerValue(r.headers, 'content-type') ?? '';
    const ext = /json/.test(ct) ? 'json' : /html/.test(ct) ? 'html' : /xml/.test(ct) ? 'xml' : /png/.test(ct) ? 'png' : /jpe?g/.test(ct) ? 'jpg' : /pdf/.test(ct) ? 'pdf' : /text/.test(ct) ? 'txt' : 'bin';
    const fromHeader = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(headerValue(r.headers, 'content-disposition') ?? '')?.[1];
    const name = (fromHeader ? decodeURIComponent(fromHeader) : `${String(tab.draft.name || 'response').replace(/[\\/:*?"<>|]+/g, '_')}.${ext}`);
    if (desktop()) {
      const path = await a.native.chooseSavePath(name, ['all']);
      if (!path) return;
      await a.native.writeBase64File(path, toBase64(r.bytes), '');
      a.notify('success', t('notice.exported', { name: path.split(/[\\/]/).pop() }));
    } else await a.native.saveFileWeb(new Blob([r.bytes], { type: ct || 'application/octet-stream' }), { name, saveAs: true, mime: ct || 'application/octet-stream' });
  }

  // ── menus of the request view
  function requestMenu(tab, el) {
    const a = app();
    const handlers = {
      'custom:rename': () => (tab.ref?.itemId ? a.renameNode(tab.ref.collectionId, tab.ref.itemId) : a.promptText({ title: t('rq.rename'), value: tab.draft.name, glyph: 'rename' }).then((n) => { if (n) { tab.draft.name = n; a.markDirty(tab); tab.view?.drawHead(); a.renameTab(tab); } })),
      'custom:dup': () => a.newRequestTab(tab.draft.mypm?.protocol ?? 'http', { draft: a.cloneFresh(tab.draft), dirty: true }),
      'custom:curl': () => copyAs(tab, 'curl'),
      'custom:import-curl': async () => { const text = await a.promptText({ title: t('rq.pasteCurl'), value: '', placeholder: 'curl https://…', glyph: 'curl' }); if (!text) return; const { parseCurl } = await convert(); const item = parseCurl(text); tab.draft.request = item.request; a.markDirty(tab); tab.view?.redraw(); },
      'custom:reset': () => { const hit = tab.ref?.itemId ? a.workspace.locate(tab.ref.itemId) : null; if (!hit) return; tab.draft = structuredClone(hit.item); a.markClean(tab); a.remountTab(tab); },
      'custom:print': () => printTab(tab),
      'custom:del': () => tab.ref?.itemId && a.deleteNode(tab.ref.collectionId, tab.ref.itemId),
    };
    return a.showMenu([
      { id: 'custom:rename', label: t('action.rename'), icon: 'rename' }, { id: 'custom:dup', label: t('action.duplicate'), icon: 'duplicate' }, { separator: true },
      { id: 'custom:curl', label: t('rq.copyCurl'), icon: 'curl' }, { id: 'custom:import-curl', label: t('rq.pasteCurl'), icon: 'importFile' }, { separator: true },
      { id: 'custom:reset', label: t('rq.revert'), icon: 'undo', disabled: !tab.dirty || !tab.ref?.itemId }, { id: 'custom:print', label: t('action.print'), icon: 'print' }, { id: 'custom:del', label: t('common.delete'), icon: 'trash', disabled: !tab.ref?.itemId },
    ], a.anchorBelow(el), 'context', { handlers, header: { icon: 'newRequest', title: tab.draft.name } });
  }
  function responseMenu(tab, el) {
    const a = app();
    const r = tab.result?.response;
    const handlers = {
      'custom:copy': () => a.copyText(r?.text ?? ''), 'custom:copyHeaders': () => a.copyText((r?.headers ?? []).map(([k, v]) => `${k}: ${v}`).join('\n')),
      'custom:clear': () => { tab.result = null; tab.view?.response?.draw(); }, 'custom:compare': () => a.openTool('compare', { left: r?.text ?? '' }),
      'custom:visualize': () => { tab.respView = { ...(tab.respView ?? {}), part: 'body', mode: 'visualize' }; tab.view?.response?.draw(); },
      'custom:har': async () => { const { exportHar } = await convert(); const har = exportHar([{ request: tab.result.resolved, response: { status: r.status, statusText: r.statusText, httpVersion: r.httpVersion, headers: r.headers, bodyText: r.text ?? '', bodySize: r.size?.body, timings: r.timings, startedDateTime: new Date(r.timings?.start ?? Date.now()).toISOString() } }]); a.copyText(JSON.stringify(har, null, 2)); },
    };
    return a.showMenu([
      { id: 'custom:copy', label: t('resp.copyBody'), icon: 'copy', disabled: !r?.text }, { id: 'custom:copyHeaders', label: t('resp.copyHeaders'), icon: 'copy', disabled: !r },
      { id: 'custom:har', label: t('resp.copyHar'), icon: 'har', disabled: !r }, { id: 'custom:compare', label: t('resp.compare'), icon: 'compare', disabled: !r?.text },
      { id: 'custom:visualize', label: t('resp.visualize'), icon: 'chart', disabled: !tab.result?.visualizer }, { separator: true }, { id: 'custom:clear', label: t('resp.clear'), icon: 'clear' },
    ], a.anchorBelow(el), 'context', { handlers, header: { icon: 'download', title: t('resp.title') } });
  }
  function examplesMenu(tab, el) {
    const a = app();
    const list = (tab.ref?.itemId ? a.workspace.locate(tab.ref.itemId)?.item.response : tab.draft.response) ?? [];
    const handlers = { 'custom:add': () => (tab.result?.response ? saveExample(tab) : addEmptyExample(tab)) };
    const items = list.map((ex) => { handlers[`custom:ex:${ex.id}`] = () => (tab.ref?.itemId ? a.openExample(tab.ref.collectionId, tab.ref.itemId, ex.id) : null); return { id: `custom:ex:${ex.id}`, label: `${ex.name} (${ex.code ?? ''})`, icon: 'example', disabled: !tab.ref?.itemId }; });
    return a.showMenu([...items, ...(items.length ? [{ separator: true }] : []), { id: 'custom:add', label: tab.result?.response ? t('resp.saveExample') : t('example.add'), icon: 'plus' }], a.anchorBelow(el), 'context', { handlers, header: { icon: 'example', title: t('rq.examples', { n: list.length }) } });
  }
  async function addEmptyExample(tab) {
    const a = app();
    const hit = tab.ref?.itemId ? a.workspace.locate(tab.ref.itemId) : null;
    if (!hit) { a.notify('warning', t('example.saveFirst')); return; }
    const ex = a.exampleFrom(t('example.newName'), tab.draft.request, { status: 200, statusText: 'OK', headers: [['Content-Type', 'application/json']], text: '{\n  \n}' });
    (hit.item.response ??= []).push(ex);
    a.workspace.changed('collections', hit.collection.info._postman_id);
    a.openExample(hit.collection.info._postman_id, hit.item.id, ex.id);
  }

  // ── docs, info
  function docNode(tab) {
    const a = app();
    if (!tab) return null;
    if (tab.draft && (tab.kind === 'request' || tab.kind === 'realtime')) return { title: tab.draft.name, description: tab.draft.description ?? tab.draft.request?.description ?? '' };
    if (tab.kind === 'collection') { const c = a.workspace.collection(tab.ref.collectionId); return c ? { title: c.info.name, description: c.info.description ?? '' } : null; }
    if (tab.kind === 'folder') { const hit = a.workspace.locate(tab.ref.itemId); return hit ? { title: hit.item.name, description: hit.item.description ?? '' } : null; }
    return null;
  }
  function setDocText(tab, text) {
    const a = app();
    if (tab.draft && (tab.kind === 'request' || tab.kind === 'realtime')) { tab.draft.description = text; a.markDirty(tab); return; }
    if (tab.kind === 'collection') { const c = a.workspace.collection(tab.ref.collectionId); c.info.description = text; a.workspace.changed('collections', c.info._postman_id); return; }
    if (tab.kind === 'folder') { const hit = a.workspace.locate(tab.ref.itemId); hit.item.description = text; a.workspace.changed('collections', hit.collection.info._postman_id); }
  }
  function infoRows(tab) {
    const a = app();
    const rows = [[t('info.kind'), t(`tabkind.${tab.kind}`)]];
    if (tab.draft?.id) rows.push([t('info.id'), tab.draft.id, true]);
    if (tab.ref?.collectionId) { const c = a.workspace.collection(tab.ref.collectionId); if (c) rows.push([t('info.collection'), c.info.name], [t('info.collectionId'), c.info._postman_id, true]); }
    if (tab.ref?.itemId) rows.push([t('info.path'), a.pathName(a.workspace.collection(tab.ref.collectionId) ?? {}, tab.ref.itemId)]);
    if (tab.draft?.request) { rows.push([t('info.method'), tab.draft.request.method], [t('info.url'), tab.draft.request.url?.raw ?? '', true], [t('info.examples'), String(tab.draft.response?.length ?? 0)]); }
    if (tab.draft?.mypm?.protocol) rows.push([t('info.protocol'), tab.draft.mypm.protocol]);
    const r = tab.result?.response;
    if (r) rows.push([t('info.lastStatus'), `${r.status} ${r.statusText}`], [t('info.lastTime'), `${Math.round(r.time)} ms`], [t('info.remote'), r.remoteAddress || '—'], [t('info.httpVersion'), r.httpVersion ?? '']);
    return rows;
  }

  // ── import, samples, workspaces
  async function importText(text, name = '') {
    const a = app();
    const lib = await convert();
    const res = lib.importAny(text, name, { folderStrategy: S().importFolderStrategy ?? 'tags' });
    let n = 0;
    for (const c of res.collections ?? []) { a.workspace.addCollection(c); n += 1; }
    for (const e of res.environments ?? []) a.workspace.addEnvironment(e);
    if (res.globals?.values?.length) { const g = ws().globals; for (const v of res.globals.values) { const i = g.values.findIndex((x) => x.key === v.key); if (i >= 0) g.values[i] = v; else g.values.push(v); } a.workspace.changed('globals'); }
    for (const w of res.warnings ?? []) a.logConsole({ level: 'warn', text: `import ${name}: ${w}`, at: Date.now() });
    a.notify('success', t('import.done', { collections: n, environments: res.environments?.length ?? 0 }));
    if (res.collections?.[0]) { a.updateSettings({ sidebarSection: 'collections', showLeftPanel: true }); a.openCollection(res.collections[0].info._postman_id); }
    else if (res.environments?.[0]) { a.updateSettings({ sidebarSection: 'environments', showLeftPanel: true }); a.openEnvironment(res.environments[0].id); }
    return res;
  }
  async function importFile({ name, text }) { try { return await importText(text, name); } catch (error) { app().showError('error.import', error, name); return null; } }
  async function importPath(path) { try { const text = await app().native.readTextFile(path, ''); return await importText(text, path.split(/[\\/]/).pop()); } catch (error) { app().showError('error.import', error, path); return null; } }

  async function addSamples({ quiet = false } = {}) {
    const a = app();
    for (const s of SAMPLE_COLLECTIONS) if (!ws().collections.some((c) => c.info.name === s.collection.info.name)) a.workspace.addCollection(a.cloneFresh(s.collection));
    for (const e of SAMPLE_ENVIRONMENTS) if (!ws().environments.some((x) => x.name === e.name)) a.workspace.addEnvironment(structuredClone(e));
    if (!ws().meta.activeEnvironment && ws().environments[0]) a.workspace.setActiveEnvironment(ws().environments[0].id);
    if (!quiet) { a.notify('success', t('samples.added', { n: SAMPLE_COLLECTIONS.length })); a.updateSettings({ sidebarSection: 'collections', showLeftPanel: true }); }
  }
  async function addSample(id) {
    const a = app();
    const s = SAMPLE_COLLECTIONS.find((x) => x.id === id);
    if (!s) return;
    let c = ws().collections.find((x) => x.info.name === s.collection.info.name);
    if (!c) c = a.workspace.addCollection(a.cloneFresh(s.collection));
    for (const e of SAMPLE_ENVIRONMENTS.filter((x) => !s.environment || x.name === s.environment)) if (!ws().environments.some((x) => x.name === e.name)) a.workspace.addEnvironment(structuredClone(e));
    if (s.environment) { const env = ws().environments.find((x) => x.name === s.environment); if (env) a.workspace.setActiveEnvironment(env.id); }
    a.updateSettings({ sidebarSection: 'collections', showLeftPanel: true, sidebarOpen: [...new Set([...(S().sidebarOpen ?? []), c.info._postman_id])] }, { quiet: true });
    a.state.showStart = false;
    a.renderAll();
    const first = a.allRequests(c)[0];
    if (first) a.openItem(c.info._postman_id, first.id, { preview: false }); else a.openCollection(c.info._postman_id);
    return c;
  }

  async function newWorkspace() {
    const a = app();
    const values = await a.askForm({ title: t('ws.new'), icon: 'workspaceNew', fields: [{ key: 'name', type: 'text', label: t('ws.name'), value: t('ws.newName'), icon: 'workspace' }, { key: 'description', type: 'textarea', label: t('ws.description'), value: '', icon: 'docs' }], okLabel: t('common.create'), okIcon: 'plus' });
    if (!values?.name) return null;
    const entry = await a.workspace.createWorkspace(values.name, values.description);
    await switchWorkspace(entry.id);
    return entry;
  }
  async function switchWorkspace(id) {
    const a = app();
    if (id === ws().id) return;
    if (!(await (async () => { for (const tab of [...a.state.tabs]) if (!(await a.closeTab(tab))) return false; return true; })())) return;
    stopAllMocks();
    await a.workspace.open(id);
    a.updateSettings({ workspace: id }, { quiet: true });
    a.state.showStart = false;
    a.renderAll();
    a.notify('success', t('ws.switched', { name: a.workspace.current()?.name }));
  }

  // ── APIs, mocks, monitors, flows, captures
  async function newApi() {
    const a = app();
    const values = await a.askForm({ title: t('api.new'), icon: 'api', fields: [{ key: 'name', type: 'text', label: t('api.name'), value: 'My API', icon: 'api' }, { key: 'format', type: 'select', label: t('api.format'), value: 'openapi3', options: [['openapi3', 'OpenAPI 3.0 (YAML)'], ['openapi31', 'OpenAPI 3.1 (YAML)'], ['swagger2', 'Swagger 2.0 (JSON)'], ['graphql', 'GraphQL SDL'], ['asyncapi', 'AsyncAPI 2 (YAML)'], ['raml', 'RAML 1.0'], ['proto', 'Protobuf']], icon: 'docs' }], okLabel: t('common.create'), okIcon: 'plus' });
    if (!values) return null;
    const api = { id: uid(), name: values.name || 'API', format: values.format, text: API_TEMPLATES[values.format] ?? '', version: '1.0.0', collections: [], createdAt: Date.now() };
    ws().apis.push(api);
    a.workspace.changed('apis');
    a.updateSettings({ sidebarSection: 'apis', showLeftPanel: true });
    a.openSimple('api', api.id);
    return api;
  }

  async function newMock(collectionId = null) {
    const a = app();
    if (!ws().collections.length) { a.notify('warning', t('mock.needCollection')); return null; }
    const values = await a.askForm({
      title: t('mock.new'), icon: 'mock', message: t('mock.newHint'),
      fields: [
        { key: 'name', type: 'text', label: t('mock.name'), value: t('mock.newName'), icon: 'mock' },
        { key: 'collection', type: 'select', label: t('mock.collection'), value: collectionId ?? ws().collections[0].info._postman_id, options: ws().collections.map((c) => [c.info._postman_id, c.info.name, 'collection']), icon: 'collection' },
        { key: 'environment', type: 'select', label: t('mock.environment'), value: '', options: [['', t('env.noEnvironment')], ...ws().environments.map((e) => [e.id, e.name, 'environment'])], icon: 'environment' },
        { key: 'port', type: 'text', label: t('mock.port'), value: String(3000 + (ws().mocks.length % 50)), icon: 'network' },
        { key: 'delay', type: 'text', label: t('mock.delay'), value: '0', icon: 'clock' },
        { key: 'saveUrl', type: 'check', label: t('mock.saveUrl'), value: true },
      ],
      okLabel: t('common.create'), okIcon: 'plus',
    });
    if (!values) return null;
    const mock = { id: uid(), name: values.name || 'Mock', collectionId: values.collection, environmentId: values.environment || null, port: Number(values.port) || 0, delayMs: Number(values.delay) || 0, cors: true, saveUrl: values.saveUrl, log: [], createdAt: Date.now() };
    ws().mocks.push(mock);
    app().workspace.changed('mocks');
    await startMock(mock).catch((error) => a.showError('error.mock', error));
    a.updateSettings({ sidebarSection: 'mocks', showLeftPanel: true });
    a.openSimple('mock', mock.id);
    return mock;
  }

  const mockKey = (mock) => `http://mock.${mock.id}.local`;
  /** The answer delay of a mock: delayMs, plus up to jitterMs at random (so a load test sees a spread of times). */
  const mockDelay = (mock) => Math.max(0, Math.round((Number(mock.delayMs) || 0) + Math.random() * (Number(mock.jitterMs) || 0)));
  /** The mock server of a collection, started (made first if there is none): performance samples run against it. */
  async function ensureMock(collection, { delayMs = 0, jitterMs = 0 } = {}) {
    const a = app();
    const id = collection.info._postman_id;
    let mock = ws().mocks.find((m) => m.collectionId === id);
    if (!mock) {
      mock = { id: uid(), name: `${collection.info.name} mock`, collectionId: id, environmentId: '', port: 0, delayMs, jitterMs, cors: true, saveUrl: true, autoStart: false, log: [] };
      ws().mocks.push(mock);
      a.workspace.changed('mocks');
    }
    return startMock(mock);
  }
  async function startMock(mock) {
    const a = app();
    if (mock.running) return mock;
    if (desktop()) {
      const r = await a.native.invoke('mock_start', { id: mock.id, host: '127.0.0.1', port: mock.port || 0 });
      mock.url = r.url;
      mock.port = r.port;
    } else mock.url = mockKey(mock);
    mock.running = true;
    mockServers.set(mock.id, mock);
    if (mock.saveUrl !== false) saveMockUrl(mock);
    a.workspace.changed('mocks');
    a.notify('success', t('mock.started', { name: mock.name, url: mock.url }));
    return mock;
  }
  function saveMockUrl(mock) {
    const c = app().workspace.collection(mock.collectionId);
    if (!c) return;
    c.variable ??= [];
    const v = c.variable.find((x) => x.key === 'mockUrl');
    if (v) v.value = mock.url; else c.variable.push({ key: 'mockUrl', value: mock.url, type: 'string' });
    app().workspace.changed('collections', c.info._postman_id);
  }
  async function stopMock(mock) {
    const a = app();
    if (!mock.running) return;
    if (desktop()) await a.native.invoke('mock_stop', { id: mock.id }).catch(() => {});
    mock.running = false;
    mockServers.delete(mock.id);
    a.workspace.changed('mocks');
  }
  function stopAllMocks() { for (const m of [...mockServers.values()]) stopMock(m); }

  function answerMock(mock, call) {
    const a = app();
    const collection = a.workspace.collection(mock.collectionId);
    const scopes = a.scopesFor(a.workspace, { collection, environmentId: mock.environmentId });
    const answer = mockAnswer(mock, collection, call, (text) => (typeof scopes.resolve === 'function' ? scopes.resolve(text) : text));
    const entry = { at: Date.now(), method: call.method, url: call.url, status: answer.status, example: answer.example?.name ?? null };
    mock.log = [entry, ...(mock.log ?? [])].slice(0, 300);
    mock.calls = (mock.calls ?? 0) + 1;
    a.workspace.emit('mock-log', mock.id);
    return answer;
  }

  // in-app mocks of the web build: requests to http://mock.<id>.local/… are answered without the network
  setLocalHandler(async (resolved) => {
    const m = /^https?:\/\/mock\.([a-z0-9]+)\.local(\/[^#]*)?/i.exec(resolved.url);
    if (!m) return null;
    const mock = mockServers.get(m[1]);
    if (!mock) return null;
    const answer = answerMock(mock, { method: resolved.method, url: m[2] || '/', headers: resolved.headers.map((x) => [x.key, x.value]), body: resolved.body?.raw ?? '' });
    const delay = mockDelay(mock);
    if (delay) await new Promise((r) => setTimeout(r, delay));
    return { status: answer.status, statusText: answer.status === 404 ? 'Not Found' : 'OK', headers: answer.headers, body: answer.body };
  });

  async function listenEngine() {
    if (!desktop() || tauriEvents) return;
    const a = app();
    tauriEvents = [];
    tauriEvents.push(await a.native.listen('mock-request', async (p) => {
      const mock = mockServers.get(p.server);
      if (!mock) return;
      const body = p.body ? new TextDecoder().decode(fromBase64(p.body)) : '';
      const answer = answerMock(mock, { method: p.method, url: p.url, headers: p.headers ?? [], body });
      await a.native.invoke('mock_respond', { server: p.server, req: p.req, status: answer.status, headers: answer.headers, body: toBase64(new TextEncoder().encode(answer.body)), delayMs: mockDelay(mock) }).catch(() => {});
    }));
    tauriEvents.push(await a.native.listen('proxy-capture', (p) => {
      if (!capture || p.id !== capture.id) return;
      const e = p.entry;
      const session = ws().captures.find((x) => x.id === capture.sessionId);
      if (!session) return;
      if (capture.filter && !String(e.url).includes(capture.filter)) return;
      session.entries.unshift({ id: uid(), ...e, requestBody: e.requestBody ? new TextDecoder().decode(fromBase64(e.requestBody)).slice(0, 200000) : '', responseBody: e.responseBody ? new TextDecoder().decode(fromBase64(e.responseBody)).slice(0, 200000) : '' });
      if (session.entries.length > 2000) session.entries.length = 2000;
      app().workspace.changed('captures');
      a.workspace.emit('capture-entry', session.id);
    }));
  }

  async function newMonitor(collectionId = null) {
    const a = app();
    if (!ws().collections.length) { a.notify('warning', t('mock.needCollection')); return null; }
    const values = await a.askForm({
      title: t('monitor.new'), icon: 'monitor', message: t('monitor.newHint'),
      fields: [
        { key: 'name', type: 'text', label: t('monitor.name'), value: t('monitor.newName'), icon: 'monitor' },
        { key: 'collection', type: 'select', label: t('mock.collection'), value: collectionId ?? ws().collections[0].info._postman_id, options: ws().collections.map((c) => [c.info._postman_id, c.info.name, 'collection']), icon: 'collection' },
        { key: 'environment', type: 'select', label: t('mock.environment'), value: ws().meta.activeEnvironment ?? '', options: [['', t('env.noEnvironment')], ...ws().environments.map((e) => [e.id, e.name, 'environment'])], icon: 'environment' },
        { key: 'interval', type: 'select', label: t('monitor.interval'), value: '60', options: [['5', t('monitor.every', { n: 5 })], ['15', t('monitor.every', { n: 15 })], ['30', t('monitor.every', { n: 30 })], ['60', t('monitor.everyHour')], ['360', t('monitor.everyHours', { n: 6 })], ['1440', t('monitor.everyDay')]], icon: 'clock' },
        { key: 'notify', type: 'check', label: t('monitor.notifyFail'), value: true },
      ],
      okLabel: t('common.create'), okIcon: 'plus',
    });
    if (!values) return null;
    const mon = { id: uid(), name: values.name || 'Monitor', collectionId: values.collection, environmentId: values.environment || null, intervalMin: Number(values.interval) || 60, enabled: true, notify: values.notify, runs: [], lastRun: null, createdAt: Date.now() };
    ws().monitors.push(mon);
    a.workspace.changed('monitors');
    a.updateSettings({ sidebarSection: 'monitors', showLeftPanel: true });
    a.openSimple('monitor', mon.id);
    return mon;
  }
  const monitorRunning = new Set();
  async function runMonitor(mon, { manual = false } = {}) {
    const a = app();
    if (monitorRunning.has(mon.id)) return null;
    const collection = a.workspace.collection(mon.collectionId);
    if (!collection) return null;
    monitorRunning.add(mon.id);
    a.workspace.emit('monitor-run', mon.id);
    try {
      const run = await runCollection({ app: a, collection, environmentId: mon.environmentId, iterations: 1, keepVariableValues: mon.keepVariables === true, source: 'monitor', persistResponses: false });
      const record = { id: run.id, at: run.at, duration: run.duration, stats: run.stats, status: run.status, manual, results: run.results.map((r) => ({ name: r.name, status: r.status, time: r.time, passed: r.passed, failed: r.failed, error: r.error?.message ?? null })) };
      mon.runs = [record, ...(mon.runs ?? [])].slice(0, 100);
      mon.lastRun = run.at;
      mon.lastFailed = run.stats.failed > 0 || run.stats.errors > 0;
      a.workspace.changed('monitors');
      if (mon.lastFailed && mon.notify !== false) a.notify('warning', t('monitor.failed', { name: mon.name, failed: run.stats.failed, errors: run.stats.errors }));
      else if (manual) a.notify('success', t('monitor.passed', { name: mon.name }));
      return record;
    } finally { monitorRunning.delete(mon.id); a.workspace.emit('monitor-run', mon.id); }
  }
  function tickMonitors() {
    if (S().monitorsEnabled === false) return;
    for (const mon of ws().monitors) if (mon.enabled && (!mon.lastRun || Date.now() - mon.lastRun >= mon.intervalMin * 60000)) runMonitor(mon);
  }

  async function newFlow() {
    const a = app();
    const name = await a.promptText({ title: t('flow.new'), value: t('flow.newName'), glyph: 'flow', selectStem: true });
    if (name == null) return null;
    const flow = { id: uid(), name: name || 'Flow', blocks: [{ id: uid(), type: 'start' }], createdAt: Date.now() };
    ws().flows.push(flow);
    a.workspace.changed('flows');
    a.updateSettings({ sidebarSection: 'flows', showLeftPanel: true });
    a.openSimple('flow', flow.id);
    return flow;
  }

  async function startCapture({ port, filter, sessionName }) {
    const a = app();
    if (!desktop()) throw new Error(t('capture.desktopOnly'));
    if (capture) await stopCapture();
    const session = { id: uid(), name: sessionName || `${t('capture.session')} ${new Date().toLocaleString(locale())}`, entries: [], at: Date.now(), port };
    ws().captures.unshift(session);
    a.workspace.changed('captures');
    const id = `cap-${session.id}`;
    const r = await a.native.invoke('proxy_start', { id, host: '127.0.0.1', port: port == null || port === '' ? 5555 : Number(port) });
    capture = { id, sessionId: session.id, port: r.port, filter };
    session.port = r.port;
    a.renderStatus();
    a.openSimple('capture', session.id);
    a.notify('success', t('capture.started', { port: r.port }));
    return capture;
  }
  async function stopCapture() {
    if (!capture) return;
    await app().native.invoke('proxy_stop', { id: capture.id }).catch(() => {});
    capture = null;
    app().renderStatus();
    app().workspace.emit('capture-entry');
  }

  function deleteSimple(kind, id) {
    const a = app();
    const list = ws()[`${kind}s`];
    const entry = list.find((x) => x.id === id);
    if (!entry) return;
    a.ask({ kind: 'delete', icon: 'trash', title: t('confirm.deleteTitle'), message: t('confirm.deleteItem', { name: entry.name }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'delete', label: t('common.delete'), icon: 'trash', danger: true, primary: true }] }).then(async (choice) => {
      if (choice !== 'delete') return;
      if (kind === 'mock') await stopMock(entry);
      if (kind === 'capture' && capture?.sessionId === id) await stopCapture();
      ws()[`${kind}s`] = list.filter((x) => x.id !== id);
      for (const tab of a.state.tabs.filter((x) => x.kind === kind && x.ref?.simpleId === id)) a.closeTab(tab, { force: true });
      a.workspace.changed(`${kind}s`);
    });
  }

  // ── runner, docs, fork, paste, print, find
  function openRunner({ collectionId, folderId = null, performance = false } = {}) {
    const a = app();
    if (!collectionId) { a.notify('warning', t('runner.noCollection')); return null; }
    return a.openTab('runner', { runner: `${collectionId}:${folderId ?? ''}:${performance ? 'perf' : 'run'}` }, { config: { collectionId, folderId, performance }, title: `${performance ? t('perf.title') : t('runner.title')} · ${a.workspace.collection(collectionId)?.info.name ?? ''}`, preview: false });
  }
  /**
   * The performance test of one request: the request tab's draft (saved or not, as it is now). A request of a
   * collection keeps its collection and the folders on its path (their variables, auth and scripts apply); the other
   * requests are left out. The copy is not in the workspace: changing it changes nothing.
   */
  function openRequestPerformance(tab = app().activeTab()) {
    const a = app();
    if (!tab || tab.kind !== 'request' || !tab.draft?.request) { a.notify('warning', t('perf.needRequest')); return null; }
    const req = structuredClone(tab.draft);
    req.id = tab.ref?.itemId ?? req.id ?? `draft-${tab.id}`;
    req.name ||= t('rq.untitled');
    const origin = tab.ref?.collectionId ? a.workspace.collection(tab.ref.collectionId) : null;
    let adhoc;
    if (origin && tab.ref.itemId) {
      adhoc = structuredClone(origin);
      // keep the target and the folders around it: everything else goes
      const prune = (node) => {
        node.item = (node.item ?? []).flatMap((it) => {
          if (it.id === req.id) return [req];
          if (it.item) { prune(it); return it.item.length ? [it] : []; }
          return [];
        });
      };
      prune(adhoc);
    } else {
      adhoc = { info: { _postman_id: `adhoc-${req.id}`, name: req.name, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, item: [req], variable: [] };
    }
    return a.openTab('runner', { runner: `request:${req.id}:perf` }, { config: { collectionId: origin?.info._postman_id ?? null, folderId: null, performance: true, adhoc, adhocRequestId: req.id }, title: `${t('perf.title')} · ${req.name}`, preview: false });
  }
  function openDocs(collectionId) {
    const a = app();
    if (!collectionId) return null;
    return a.openTab('docs', { docs: collectionId }, { config: { collectionId }, title: `${t('docs.view')} · ${a.workspace.collection(collectionId)?.info.name ?? ''}`, preview: false });
  }
  function forkCollection(collectionId) {
    const a = app();
    const c = a.workspace.collection(collectionId);
    if (!c) return null;
    const fork = a.cloneFresh(c);
    fork.info.name = `${c.info.name} (${t('col.forkLabel')})`;
    fork.mypm = { ...(fork.mypm ?? {}), forkedFrom: collectionId, forkedAt: Date.now() };
    a.workspace.addCollection(fork);
    a.notify('success', t('col.forked', { name: fork.info.name }));
    a.openCollection(fork.info._postman_id);
    return fork;
  }
  function pasteInto(collectionId, folderId) {
    const a = app();
    const clip = a.state.clipboard;
    if (!clip || clip.kind === 'collection') return;
    const c = a.workspace.collection(collectionId);
    const parent = folderId ? a.findItem(c, folderId)?.item ?? c : c;
    a.insertItem(parent, a.cloneFresh(clip.value));
    a.workspace.changed('collections', collectionId);
  }
  async function printTab(tab) {
    const a = app();
    if (!tab) return;
    if (tab.kind === 'docs' || tab.kind === 'collection') { const c = a.workspace.collection(tab.config?.collectionId ?? tab.ref.collectionId); if (c) await a.printHtml(docsHtml(c, { print: true, workspace: a.workspace }), c.info.name); return; }
    if (tab.draft?.request) {
      const r = tab.result?.response;
      const resolved = await codeRequest(tab, { resolve: true });
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(tab.draft.name)}</title><style>body{font:10pt "Segoe UI",sans-serif;margin:0}h1{font-size:14pt}h2{font-size:11pt;margin:14pt 0 4pt;border-bottom:1px solid #ccc}pre{font:8.5pt Consolas,monospace;white-space:pre-wrap;word-break:break-all;background:#f6f6f6;padding:6pt}table{border-collapse:collapse;width:100%}td{border:1px solid #ddd;padding:2pt 4pt;font:8.5pt Consolas,monospace;vertical-align:top}</style></head><body>
        <h1>${esc(tab.draft.name)}</h1><p><b>${esc(resolved?.method ?? tab.draft.request.method)}</b> ${esc(resolved?.url ?? tab.draft.request.url?.raw)}</p>${tab.draft.description ? `<p>${esc(tab.draft.description)}</p>` : ''}
        <h2>${esc(t('rq.headers'))}</h2><table>${(resolved?.headers ?? []).map((x) => `<tr><td>${esc(x.key)}</td><td>${esc(x.value)}</td></tr>`).join('')}</table>
        ${resolved?.body ? `<h2>${esc(t('rq.part.body'))}</h2><pre>${esc(resolved.body.raw ?? JSON.stringify(resolved.body, null, 2))}</pre>` : ''}
        ${r ? `<h2>${esc(t('resp.title'))} — ${r.status} ${esc(r.statusText)} · ${Math.round(r.time)} ms</h2><table>${r.headers.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table><pre>${esc((r.text ?? '').slice(0, 100000))}</pre>` : ''}
        ${tab.result?.tests?.length ? `<h2>${esc(t('resp.tests'))}</h2><table>${tab.result.tests.map((x) => `<tr><td>${x.passed ? 'PASS' : x.skipped ? 'SKIP' : 'FAIL'}</td><td>${esc(x.name)}</td></tr>`).join('')}</table>` : ''}</body></html>`;
      await a.printHtml(html, tab.draft.name);
      return;
    }
    a.notify('info', t('print.nothing'));
  }
  async function findInWorkspace() {
    const a = app();
    const items = [];
    for (const c of ws().collections) {
      items.push({ id: `c:${c.info._postman_id}`, label: c.info.name, detail: t('tabkind.collection'), icon: 'collection' });
      const visit = (node, path) => { for (const it of node.item ?? []) { const p = `${path} / ${it.name}`; items.push({ id: `${a.isFolder(it) ? 'f' : 'r'}:${c.info._postman_id}:${it.id}`, label: it.name, detail: `${it.request ? `${it.request.method} ${it.request.url?.raw ?? ''} · ` : ''}${p}`, icon: a.isFolder(it) ? 'folder' : 'newRequest' }); if (it.item) visit(it, p); } };
      visit(c, c.info.name);
    }
    for (const e of ws().environments) items.push({ id: `e:${e.id}`, label: e.name, detail: t('tabkind.environment'), icon: 'environment' });
    for (const kind of ['api', 'mock', 'monitor', 'flow']) for (const x of ws()[`${kind}s`]) items.push({ id: `s:${kind}:${x.id}`, label: x.name, detail: t(`tabkind.${kind}`), icon: kind });
    const lower = (s) => String(s).toLowerCase();
    const pick = await a.openSuggest({ placeholder: t('find.workspace'), icon: 'search', items: (q) => items.filter((x) => !q || lower(x.label).includes(lower(q)) || lower(x.detail).includes(lower(q))).slice(0, 300) });
    if (!pick) return;
    const [k, ...rest] = pick.id.split(':');
    if (k === 'c') a.openCollection(rest[0]); else if (k === 'r') a.openItem(rest[0], rest[1], { preview: false }); else if (k === 'f') a.openFolder(rest[0], rest[1]); else if (k === 'e') a.openEnvironment(rest[0]); else if (k === 's') a.openSimple(rest[0], rest[1]);
  }
  function findInTab() {
    const a = app();
    const view = a.activeTab()?.view;
    if (view?.search) return view.search();
    const ed = document.activeElement?.closest?.('.cm-editor');
    if (ed) return undefined;
    return findInWorkspace();
  }

  async function renderVisualizer(v) {
    const sb = await import('../runtime/sandbox/visualizer.js');
    // a whole document with pm.getData already in <head>; only the default look is added
    const html = sb.renderVisualizer(v.template, v.data, v.options);
    const style = '<style>body{font:13px system-ui,sans-serif;margin:12px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}</style>';
    return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}${style}`) : `${style}${html}`;
  }
  let jsonPathLib = null;
  function jsonPath(path, json) {
    if (!jsonPathLib) { import('jsonpath-plus').then((m) => { jsonPathLib = m; }); throw new Error(t('resp.filterLoading')); }
    return jsonPathLib.JSONPath({ path, json, wrap: true });
  }
  import('jsonpath-plus').then((m) => { jsonPathLib = m; }).catch(() => {});

  return {
    networkOptions, scriptSendRequest, codeRequest, introspect, authAction, getOAuth2Token, codeOptions, copyAs, saveExample, saveResponse, requestMenu, responseMenu, examplesMenu,
    docNode, setDocText, infoRows, importText, importFile, importPath, addSamples, addSample, newWorkspace, switchWorkspace,
    newApi, newMock, ensureMock, startMock, stopMock, answerMock, newMonitor, runMonitor, monitorRunning: (id) => monitorRunning.has(id), newFlow, startCapture, stopCapture, captureRunning: () => Boolean(capture), captureInfo: () => capture,
    deleteSimple, openRunner, openRequestPerformance, openDocs, forkCollection, pasteInto, printTab, findInWorkspace, findInTab, renderVisualizer, jsonPath, matchMock,
    convert, codegen,
    async start() {
      await listenEngine();
      clearInterval(monitorTimer);
      monitorTimer = setInterval(tickMonitors, 30000);
      setTimeout(tickMonitors, 5000);
      for (const m of ws().mocks) if (m.autoStart) startMock(m).catch(() => {});
    },
    async stop() { clearInterval(monitorTimer); stopAllMocks(); await stopCapture(); for (const un of tauriEvents ?? []) un(); },
    settingsChanged() {},
  };
}

const API_TEMPLATES = {
  openapi3: 'openapi: 3.0.3\ninfo:\n  title: My API\n  version: 1.0.0\nservers:\n  - url: https://api.example.com/v1\npaths:\n  /items:\n    get:\n      summary: List items\n      tags: [items]\n      parameters:\n        - name: limit\n          in: query\n          schema: { type: integer, default: 10 }\n      responses:\n        "200":\n          description: OK\n          content:\n            application/json:\n              schema:\n                type: array\n                items: { $ref: "#/components/schemas/Item" }\n    post:\n      summary: Create an item\n      tags: [items]\n      requestBody:\n        content:\n          application/json:\n            schema: { $ref: "#/components/schemas/Item" }\n      responses:\n        "201": { description: Created }\n  /items/{id}:\n    get:\n      summary: Get an item\n      tags: [items]\n      parameters:\n        - name: id\n          in: path\n          required: true\n          schema: { type: string }\n      responses:\n        "200": { description: OK }\ncomponents:\n  schemas:\n    Item:\n      type: object\n      properties:\n        id: { type: string, example: "42" }\n        name: { type: string, example: Widget }\n        price: { type: number, example: 9.99 }\n',
  openapi31: 'openapi: 3.1.0\ninfo:\n  title: My API\n  version: 1.0.0\npaths:\n  /hello:\n    get:\n      responses:\n        "200":\n          description: OK\n',
  swagger2: '{\n  "swagger": "2.0",\n  "info": { "title": "My API", "version": "1.0.0" },\n  "host": "api.example.com",\n  "basePath": "/v1",\n  "schemes": ["https"],\n  "paths": {\n    "/items": {\n      "get": { "summary": "List items", "responses": { "200": { "description": "OK" } } }\n    }\n  }\n}\n',
  graphql: 'type Query {\n  books: [Book!]!\n  book(id: ID!): Book\n}\n\ntype Mutation {\n  addBook(title: String!, author: String!): Book\n}\n\ntype Book {\n  id: ID!\n  title: String!\n  author: String!\n}\n',
  asyncapi: 'asyncapi: 2.6.0\ninfo:\n  title: Events\n  version: 1.0.0\nchannels:\n  user/signedup:\n    subscribe:\n      message:\n        payload:\n          type: object\n          properties:\n            email: { type: string }\n',
  raml: '#%RAML 1.0\ntitle: My API\nbaseUri: https://api.example.com/{version}\nversion: v1\n/items:\n  get:\n    description: List items\n  /{id}:\n    get:\n      description: Get an item\n',
  proto: 'syntax = "proto3";\n\npackage demo;\n\nservice Greeter {\n  rpc SayHello (HelloRequest) returns (HelloReply);\n}\n\nmessage HelloRequest {\n  string name = 1;\n}\n\nmessage HelloReply {\n  string message = 1;\n}\n',
};
export { API_TEMPLATES };
void icon;
