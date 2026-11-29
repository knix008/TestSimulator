// Running one HTTP request the way Postman does:
//   1. pre-request scripts: collection → folders → request (they may change variables and the request)
//   2. variables resolved ({{…}}, dynamic, vault), path variables, query, body by mode
//   3. authorization (inherited through the folders), the app's own headers (User-Agent, Postman-Token, …)
//   4. sent (desktop engine / fetch), Digest answered on a 401 challenge, NTLM by the engine, cookies kept
//   5. test scripts: collection → folders → request
// Variable changes made by scripts are written back to the workspace (current values) at the end.
import { createScopes, resolve, resolveRequest } from '../runtime/variables.js';
import { applyAuth, digestAuthorization, resolveAuth, authParams } from '../runtime/auth/index.js';
import { chainOf, scriptOf } from '../workspace/model.js';
import { headerValue, send, systemHeaders } from '../net/http.js';
import { uid } from '../domain/ids.js';

/** The variable scopes of a run, from the workspace (current values). */
export function scopesFor(workspace, { collection, environmentId, iterationData = null, local = {} }) {
  const rows = (scopeId) => workspace.scopeRows(scopeId).filter((r) => r.enabled).map((r) => ({ key: r.key, value: r.value, type: r.type, enabled: true }));
  const env = environmentId ? workspace.environment(environmentId) : null;
  const scopes = createScopes({
    globals: rows('globals'),
    environment: env ? rows(env.id) : null,
    collection: collection ? rows(`col:${collection.info._postman_id}`) : [],
    data: iterationData,
    local,
    vault: workspace.state.vaultOpen ? workspace.vaultValues() : null,
  });
  scopes.resolve = (text) => resolve(text, scopes);
  return scopes;
}

/** Writes what scripts changed (globals, environment, collection variables) back as current values. */
export function persistScopes(workspace, scopes, { collection, environmentId, before }) {
  const write = (scope, scopeId, add) => {
    if (!scopeId) return;
    const was = before[scope] ?? {};
    const now = scopes.toObject(scope) ?? {};
    let changed = false;
    for (const [k, v] of Object.entries(now)) if (was[k] !== v) { add(k, v); changed = true; }
    for (const k of Object.keys(was)) if (!(k in now)) { workspace.setCurrentValue(scopeId, k, undefined); removeVariable(workspace, scopeId, k); changed = true; }
    return changed;
  };
  const addTo = (scopeId) => (k, v) => { ensureVariable(workspace, scopeId, k, v); workspace.setCurrentValue(scopeId, k, v); };
  write('globals', 'globals', addTo('globals'));
  if (environmentId) write('environment', environmentId, addTo(environmentId));
  if (collection) write('collection', `col:${collection.info._postman_id}`, addTo(`col:${collection.info._postman_id}`));
}

function ensureVariable(workspace, scopeId, key, value) {
  const s = workspace.state;
  const list = scopeId === 'globals' ? s.globals.values : scopeId.startsWith('col:') ? (workspace.collection(scopeId.slice(4)).variable ??= []) : workspace.environment(scopeId)?.values;
  if (!list || list.some((v) => v.key === key)) return;
  // a new variable set by a script: Postman adds it with an empty initial value (the value stays local)
  list.push(scopeId.startsWith('col:') ? { key, value: '', type: 'default' } : { key, value: '', type: 'default', enabled: true });
  workspace.changed(scopeId === 'globals' ? 'globals' : scopeId.startsWith('col:') ? 'collections' : 'environments', scopeId.startsWith('col:') ? scopeId.slice(4) : null);
  void value;
}
function removeVariable(workspace, scopeId, key) {
  const s = workspace.state;
  if (scopeId === 'globals') { s.globals.values = s.globals.values.filter((v) => v.key !== key); workspace.changed('globals'); }
  else if (scopeId.startsWith('col:')) { const c = workspace.collection(scopeId.slice(4)); if (c) { c.variable = (c.variable ?? []).filter((v) => v.key !== key); workspace.changed('collections', c.info._postman_id); } }
  else { const e = workspace.environment(scopeId); if (e) { e.values = e.values.filter((v) => v.key !== key); workspace.changed('environments'); } }
}

const snapshot = (scopes) => ({ globals: { ...(scopes.toObject('globals') ?? {}) }, environment: { ...(scopes.toObject('environment') ?? {}) }, collection: { ...(scopes.toObject('collection') ?? {}) } });

/** Response in the shape the script sandbox reads. */
export function scriptResponse(response) {
  if (!response) return null;
  return {
    code: response.status, status: response.statusText, headers: response.headers.map(([key, value]) => ({ key, value })),
    body: response.text ?? '', bodyBase64: null, responseTime: Math.round(response.time ?? 0), responseSize: response.size?.body ?? 0,
  };
}

/**
 * Runs `item` (a RequestItem, saved or a draft). ctx = { workspace, collection (or null), environmentId, settings,
 * sandbox, iterationData, iteration, iterationCount, local, console(entry), id, network (engine extras), signal,
 * skipScripts }. Returns { id, resolved, response, error, tests, console, nextRequest, skipped, visualizer, started }.
 */
export async function executeRequest(item, ctx) {
  const { workspace, collection, settings, sandbox } = ctx;
  const id = ctx.id ?? uid();
  const started = Date.now();
  const out = { id, item, started, resolved: null, response: null, error: null, tests: [], console: [], nextRequest: undefined, skipped: false, visualizer: null, scriptErrors: [] };
  const log = (level, text, extra = {}) => { const entry = { level, text, at: Date.now(), request: item.name, ...extra }; out.console.push(entry); ctx.console?.(entry); };
  // the item itself may be a draft (an open tab): its own scripts and auth are the draft's, the parents' the saved ones
  const found = collection ? chainOf(collection, item.id) : null;
  const chain = found ? [...found.slice(0, -1), item] : [collection, item].filter(Boolean);
  const scopes = ctx.scopes ?? scopesFor(workspace, { collection, environmentId: ctx.environmentId, iterationData: ctx.iterationData, local: ctx.local ?? {} });
  const before = snapshot(scopes);
  const info = { iteration: ctx.iteration ?? 0, iterationCount: ctx.iterationCount ?? 1, requestName: item.name, requestId: item.id };
  let request = structuredClone(item.request);

  const runScripts = async (eventName, response) => {
    for (const node of chain) {
      const code = scriptOf(node, eventName);
      if (!code.trim() || ctx.skipScripts) continue;
      const where = node.info ? 'collection' : node.request ? 'request' : 'folder';
      const r = await sandbox.run({
        code, eventName, request, response: scriptResponse(response), scopes, cookies: workspace.state.cookies, iterationData: ctx.iterationData ?? {}, timeoutMs: settings.scriptTimeout ?? 30000,
        info: { ...info, eventName }, location: [collection?.info?.name, node.info ? null : node.name].filter(Boolean),
      });
      for (const c of r.console ?? []) log(c.level, c.text, { source: `${eventName}:${where}` });
      if (eventName === 'prerequest' && r.request) request = r.request;
      out.tests.push(...(r.tests ?? []).map((tst) => ({ ...tst, source: where, node: node.info?.name ?? node.name })));
      if (r.cookies && settings.scriptCookies !== false) workspace.state.cookies = r.cookies;
      if (r.nextRequest !== undefined) out.nextRequest = r.nextRequest;
      if (r.visualizer) out.visualizer = r.visualizer;
      if (r.error) { out.scriptErrors.push({ eventName, where, node: node.info?.name ?? node.name, ...r.error }); log('error', `${eventName === 'prerequest' ? 'Pre-request' : 'Test'} script (${where} "${node.info?.name ?? node.name}"): ${r.error.name}: ${r.error.message}`, { source: `${eventName}:${where}` }); }
      if (r.skipRequest && eventName === 'prerequest') { out.skipped = true; return false; }
    }
    return true;
  };

  try {
    const go = await runScripts('prerequest', null);
    if (!go || out.skipped) { log('info', `request "${item.name}" skipped by pm.execution.skipRequest()`); return out; }
    const behavior = { ...(collection?.protocolProfileBehavior ?? {}), ...(item.protocolProfileBehavior ?? {}) };
    const resolved = resolveRequest(request, scopes, { protocolProfileBehavior: behavior, settings });
    // nearest first: the request, then its folders from the inside out, then the collection
    const authNode = resolveAuth([{ auth: request.auth ?? null }, ...chain.slice(0, -1).reverse().map((n) => ({ auth: n.auth ?? null }))]);
    const authCtx = { resolve: (text) => resolveText(scopes, text), now: () => Date.now(), tokens: workspace.state.tokens, scopes };
    const applied = authNode ? await applyAuth(authNode, resolved, authCtx) : { req: resolved, engine: {} };
    const final = applied.req ?? resolved;
    const disabled = behavior.disabledSystemHeaders ?? {};
    final.headers = [...final.headers, ...systemHeaders(final, settings, disabled).map(({ key, value }) => ({ key, value }))];
    out.resolved = final;
    const network = ctx.network ?? {};
    const jar = settings.cookies !== false && !behavior.disableCookies ? workspace.state.cookies : null;
    let response = await send(final, { ...network, id, settings, cookies: jar, ntlm: applied.engine?.ntlm ?? null });
    // Digest: answer the server's challenge once
    if (authNode?.type === 'digest' && response.status === 401) {
      const challenge = headerValue(response.headers, 'www-authenticate');
      if (challenge && /digest/i.test(challenge) && !(authParams(authNode).disableRetryRequest === true || authParams(authNode).disableRetryRequest === 'true')) {
        const u = new URL(final.url);
        const authorization = await digestAuthorization(resolveParams(authNode, scopes), { method: final.method, uri: `${u.pathname}${u.search}`, wwwAuthenticate: challenge, body: final.body?.raw ?? '' });
        final.headers = [...final.headers.filter((hh) => hh.key.toLowerCase() !== 'authorization'), { key: 'Authorization', value: authorization }];
        response = await send(final, { ...network, id: `${id}-digest`, settings, cookies: response.cookies ?? jar });
      }
    }
    if (response.cookies && jar) workspace.state.cookies = response.cookies;
    out.response = response;
    for (const w of response.warnings ?? []) log('warn', w);
    await runScripts('test', response);
  } catch (error) {
    out.error = { code: error?.code ?? 'EUNKNOWN', message: String(error?.message ?? error) };
    log('error', `${item.request?.method ?? ''} ${out.resolved?.url ?? item.request?.url?.raw ?? ''}: ${out.error.message}`, { source: 'network' });
  } finally {
    persistScopes(workspace, scopes, { collection, environmentId: ctx.environmentId, before });
    if (out.response) workspace.changed('cookies');
  }
  return out;
}

const resolveText = (scopes, text) => (typeof scopes.resolve === 'function' ? scopes.resolve(text) : text);
function resolveParams(auth, scopes) {
  const p = authParams(auth);
  return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === 'string' ? resolveText(scopes, v) : v]));
}
