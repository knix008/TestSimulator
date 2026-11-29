// The script sandbox: runs a Postman pre-request / test script with Postman's `pm` API, the legacy globals and
// require(). Works in Node 22 directly (tests) and inside the module Web Worker (worker.js).
// A synchronous endless loop cannot be stopped here — the worker host (host.js) terminates the worker for that;
// asynchronous work (timers, pm.sendRequest, async tests) is bounded by `timeoutMs` here.
import { createScopes, resolve } from '../variables.js';
import { Request, Response, PropertyList } from './objects.js';
import { loadModule, requiredModules, isKnownModule, canonicalModule, Buffer, format } from './libs.js';
import { makePostmanChai } from './postman-chai.js';

export { renderVisualizer } from './visualizer.js';

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const realSetTimeout = globalThis.setTimeout.bind(globalThis);
const realClearTimeout = globalThis.clearTimeout.bind(globalThis);
const realSetInterval = globalThis.setInterval.bind(globalThis);
const realClearInterval = globalThis.clearInterval.bind(globalThis);

// Names a script must not reach through the global object (host access, network outside pm.sendRequest).
const BLOCKED = new Set(['process', 'module', 'exports', '__dirname', '__filename', 'importScripts', 'postMessage', 'document', 'fetch', 'XMLHttpRequest',
  'WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'indexedDB', 'localStorage', 'sessionStorage', 'caches', 'Deno', 'Bun', 'close', 'onmessage', 'navigator', 'location', 'open', 'opener', 'parent', 'top', 'frames', '__TAURI__', '__TAURI_INTERNALS__']);
const SELF_NAMES = new Set(['globalThis', 'window', 'self', 'global']);

let baseLibsPromise = null;
/** chai (with Postman's plugins), lodash, crypto-js and ajv — always loaded. */
function baseLibs() {
  baseLibsPromise ||= (async () => {
    const [chai, lodash, CryptoJS, Ajv] = await Promise.all([loadModule('chai'), loadModule('lodash'), loadModule('crypto-js'), loadModule('ajv')]);
    chai.use(makePostmanChai({ Ajv, get: lodash.get }));
    return { chai, lodash, CryptoJS, Ajv };
  })();
  return baseLibsPromise;
}

const toErr = (e) => {
  if (e && typeof e === 'object') return { name: e.name || 'Error', message: e.message ?? String(e), ...(e.stack ? { stack: String(e.stack) } : {}) };
  return { name: 'Error', message: String(e) };
};
const plain = (v) => { if (v === undefined) return undefined; try { return JSON.parse(JSON.stringify(v)); } catch { return String(v); } };

function domainMatch(host, domain) {
  if (!domain) return false;
  host = String(host).toLowerCase();
  domain = String(domain).toLowerCase().replace(/^\./, '');
  return host === domain || host.endsWith(`.${domain}`);
}
const pathMatch = (reqPath, cookiePath) => { const p = cookiePath || '/'; return reqPath === p || reqPath.startsWith(p.endsWith('/') ? p : `${p}/`) || p === '/'; };
const cookieMatches = (c, u) => (c.hostOnly ? u.hostname.toLowerCase() === String(c.domain).toLowerCase() : domainMatch(u.hostname, c.domain)) && pathMatch(u.pathname, c.path) && (!c.secure || u.protocol === 'https:');

function normaliseReqDef(def) {
  if (typeof def === 'string') return { url: def, method: 'GET', header: [], body: null };
  const d = def || {};
  let url = d.url;
  if (url && typeof url === 'object') url = url.raw ?? (typeof url.toString === 'function' ? url.toString() : '');
  let header = d.header ?? d.headers ?? [];
  if (typeof header === 'string') header = header.split(/\r?\n/).filter(Boolean);
  if (!Array.isArray(header)) header = Object.entries(header).map(([key, value]) => ({ key, value: String(value) }));
  header = header.map((h) => {
    if (typeof h === 'string') { const i = h.indexOf(':'); return { key: h.slice(0, i).trim(), value: h.slice(i + 1).trim() }; }
    return { key: h.key, value: h.value == null ? '' : String(h.value), ...(h.disabled ? { disabled: true } : {}) };
  });
  let body = d.body ?? null;
  if (body && typeof body === 'object') {
    body = { ...body };
    for (const k of ['urlencoded', 'formdata']) {
      if (body[k] && !Array.isArray(body[k])) body[k] = Object.entries(body[k]).map(([key, value]) => ({ key, value: String(value), ...(k === 'formdata' ? { type: 'text' } : {}) }));
    }
    if (body.mode === 'raw' && body.raw != null && typeof body.raw !== 'string') body.raw = JSON.stringify(body.raw);
    if (body.mode === 'graphql' && body.graphql && typeof body.graphql.variables === 'object') body.graphql = { ...body.graphql, variables: JSON.stringify(body.graphql.variables) };
  } else if (typeof body === 'string') body = { mode: 'raw', raw: body };
  const out = { url: String(url ?? ''), method: String(d.method || 'GET').toUpperCase(), header, body };
  if (d.auth) out.auth = d.auth;
  if (d.timeout) out.timeout = d.timeout;
  if (d.name) out.name = d.name;
  return out;
}

/**
 * Runs one script. See dev/DATA-MODEL.md and the module header. Variable changes go into `scopes`
 * (a createScopes() object; plain scope data is accepted too) and are visible through scopes.changes().
 */
export async function runScript({
  code, eventName = 'test', request, response, scopes, cookies = [], info = {}, iterationData, timeoutMs = 30000,
  sendRequest, visualizerAllowed,
} = {}) {
  const startedAt = Date.now();
  if (!scopes || typeof scopes.get !== 'function') scopes = createScopes(scopes || {});
  if (iterationData && !scopes.list('data').length) for (const [k, v] of Object.entries(iterationData)) scopes.set('data', k, v);
  const source = Array.isArray(code) ? code.join('\n') : String(code ?? '');
  const result = { tests: [], request: undefined, console: [], nextRequest: undefined, skipRequest: false, visualizer: null, error: null, cookies: undefined, cookiesChanged: false, durationMs: 0 };

  const libs = await baseLibs();
  const { chai, lodash, CryptoJS } = libs;

  // modules the script requires (and the legacy globals it mentions) are loaded before it runs
  const mods = {};
  const wanted = new Set(requiredModules(source));
  if (/\btv4\b/.test(source)) wanted.add('tv4');
  if (/\bcheerio\b/.test(source)) wanted.add('cheerio');
  if (/\bxml2Json\b/.test(source)) wanted.add('xml2js');
  for (const n of wanted) if (isKnownModule(n)) mods[n] = await loadModule(n).catch((e) => e);

  // ── pending work (timers, requests, async tests, cookie jar calls)
  let pending = 0;
  let finished = false;
  let idleResolve = null;
  const hold = () => { pending++; };
  const release = () => { pending--; if (pending <= 0 && idleResolve) idleResolve(); };
  const reportError = (e) => { if (!result.error) result.error = toErr(e); };
  const callUser = (fn, ...args) => { if (finished) return undefined; try { return fn(...args); } catch (e) { reportError(e); return undefined; } };

  // ── console
  const log = (level) => (...args) => { if (!finished) result.console.push({ level, text: format(...args), at: Date.now() }); };
  const sbConsole = { log: log('log'), info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug'), trace: log('debug'), table: log('log'), dir: log('log'),
    assert: (cond, ...a) => { if (!cond) log('error')('Assertion failed', ...a); }, time() {}, timeEnd() {}, group() {}, groupEnd() {}, clear() {}, count: log('log') };

  // ── timers
  const timers = new Map();
  let timerSeq = 0;
  const sbSetTimeout = (fn, ms = 0, ...args) => {
    const id = ++timerSeq;
    hold();
    const h = realSetTimeout(() => {
      timers.delete(id);
      try { if (typeof fn === 'function') callUser(fn, ...args); } finally { release(); }
    }, Number(ms) || 0);
    timers.set(id, { h, interval: false });
    return id;
  };
  const sbClear = (id) => {
    const t = timers.get(id);
    if (!t) return;
    (t.interval ? realClearInterval : realClearTimeout)(t.h);
    timers.delete(id);
    release();
  };
  const sbSetInterval = (fn, ms = 0, ...args) => {
    const id = ++timerSeq;
    hold();
    const h = realSetInterval(() => { if (typeof fn === 'function') callUser(fn, ...args); }, Math.max(1, Number(ms) || 0));
    timers.set(id, { h, interval: true });
    return id;
  };
  const timersModule = { setTimeout: sbSetTimeout, clearTimeout: sbClear, setInterval: sbSetInterval, clearInterval: sbClear, setImmediate: (fn, ...a) => sbSetTimeout(fn, 0, ...a), clearImmediate: sbClear };

  // ── tests
  const pendingTests = new Set();
  const addTest = (name, fn, skipped = false) => {
    const entry = { name: String(name ?? ''), passed: true, skipped: false, error: null };
    result.tests.push(entry);
    if (skipped || typeof fn !== 'function') { entry.skipped = true; return; }
    const fail = (e) => { entry.passed = false; entry.error = { name: e?.name || 'Error', message: e?.message ?? String(e) }; };
    if (fn.length >= 1) {
      hold();
      pendingTests.add(entry);
      let called = false;
      const done = (err) => { if (called) return; called = true; pendingTests.delete(entry); if (err) fail(err); release(); };
      try { fn(done); } catch (e) { fail(e); done(); }
      return;
    }
    try {
      const r = fn();
      if (r && typeof r.then === 'function') {
        hold();
        pendingTests.add(entry);
        Promise.resolve(r).then(() => {}, fail).finally(() => { pendingTests.delete(entry); release(); });
      }
    } catch (e) { fail(e); }
  };

  // ── variables
  const scopeApi = (scope) => {
    const view = { get: (k) => scopes.get(k, scope), has: (k) => scopes.has(k, scope) };
    return {
      get name() { return scopes.names?.[scope]; },
      get: (k) => scopes.get(k, scope),
      set: (k, v) => { if (k === undefined || k === null) throw new TypeError(`pm.${scope}.set needs a key`); scopes.set(scope, k, v); },
      unset: (k) => scopes.unset(scope, k),
      has: (k) => scopes.has(k, scope),
      clear: () => scopes.clear(scope),
      toObject: () => scopes.toObject(scope),
      toJSON: () => ({ name: scopes.names?.[scope], values: scopes.list(scope).map(({ key, value, enabled, type }) => ({ key, value, enabled, ...(type ? { type } : {}) })) }),
      replaceIn: (s) => (s == null ? s : resolve(s, view)),
      values: { each: (fn) => scopes.list(scope).forEach(fn), count: () => scopes.list(scope).length, toObject: () => scopes.toObject(scope) },
    };
  };
  const variables = {
    get: (k) => scopes.get(k),
    set: (k, v) => scopes.set('local', k, v),
    unset: (k) => scopes.unset('local', k),
    has: (k) => scopes.has(k),
    clear: () => scopes.clear('local'),
    toObject: () => scopes.toObject(),
    toJSON: () => scopes.toObject(),
    replaceIn: (s) => (s == null ? s : resolve(s, scopes)),
  };
  const iterationApi = (() => {
    const d = scopeApi('data');
    return { get: d.get, has: d.has, unset: d.unset, toObject: d.toObject, toJSON: () => d.toObject(), replaceIn: d.replaceIn };
  })();
  const vault = {
    get: async (k) => scopes.vault ? scopes.vault(k) : scopes.get(k, 'vault'),
    set: async (k, v) => scopes.set('vault', k, v),
    unset: async (k) => scopes.unset('vault', k),
  };

  // ── request / response
  const reqObj = new Request(request || {}, { id: info.requestId, name: info.requestName });
  Object.defineProperty(reqObj, 'to', { get: () => chai.expect(reqObj).to });
  const resObj = response ? new Response(response) : undefined;
  if (resObj) {
    Object.defineProperty(resObj, 'to', { get: () => chai.expect(resObj).to });
    Object.defineProperty(resObj, 'be', { get: () => chai.expect(resObj).to.be });
  }

  // ── cookies
  const jar = (cookies || []).map((c) => ({ ...c }));
  const requestUrl = (() => {
    const candidates = [typeof request?.url === 'string' ? request.url : null, reqObj.url.toString()];
    for (const c of candidates) {
      if (!c) continue;
      try { return new URL(resolve(c, scopes, { dynamic: false })); } catch { try { return new URL(`http://${resolve(c, scopes, { dynamic: false })}`); } catch { /* next */ } }
    }
    return null;
  })();
  const pmCookies = new PropertyList([], { kind: 'cookie' });
  if (requestUrl) for (const c of jar) if (cookieMatches(c, requestUrl)) pmCookies.add({ ...c, key: c.name });
  if (resObj) for (const c of resObj.cookies.members) { pmCookies.remove((m) => m.name === c.name); pmCookies.add({ ...c, key: c.name }); }
  const jarApi = () => {
    const op = (work) => (...args) => {
      const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
      hold();
      return new Promise((res, rej) => {
        let out;
        let err = null;
        try { out = work(...args); } catch (e) { err = e; }
        queueMicrotask(() => {
          try { if (cb) callUser(cb, err, err ? undefined : out); } finally { release(); }
          if (err) rej(err); else res(out);
        });
      }).catch((e) => { if (!cb) throw e; return undefined; });
    };
    const urlOf = (u) => { try { return new URL(String(u).includes('://') ? String(u) : `http://${u}`); } catch { throw new Error(`Invalid URL ${u}`); } };
    return {
      get: op((u, name) => { const url = urlOf(u); const c = jar.find((x) => x.name === name && cookieMatches(x, url)); return c ? c.value : undefined; }),
      getAll: op((u) => { const url = urlOf(u); return jar.filter((x) => cookieMatches(x, url)).map((c) => ({ ...c })); }),
      set: op((u, nameOrCookie, value) => {
        const url = urlOf(u);
        const c = typeof nameOrCookie === 'object' && nameOrCookie ? { ...nameOrCookie, name: nameOrCookie.name ?? nameOrCookie.key } : { name: String(nameOrCookie), value: value == null ? '' : String(value) };
        delete c.key;
        if (c.domain) {
          c.domain = String(c.domain).replace(/^\./, '');
          if (!domainMatch(url.hostname, c.domain)) throw new Error(`CookieStore: cookie domain "${c.domain}" does not match the URL host "${url.hostname}"`);
          c.hostOnly = false;
        } else { c.domain = url.hostname; c.hostOnly = true; }
        c.path ||= '/';
        const i = jar.findIndex((x) => x.name === c.name && String(x.domain).toLowerCase() === c.domain.toLowerCase() && (x.path || '/') === c.path);
        if (i >= 0) jar[i] = c; else jar.push(c);
        result.cookiesChanged = true;
        return { ...c };
      }),
      unset: op((u, name) => {
        const url = urlOf(u);
        for (let i = jar.length - 1; i >= 0; i--) if (jar[i].name === name && cookieMatches(jar[i], url)) { jar.splice(i, 1); result.cookiesChanged = true; }
      }),
      clear: op((u) => {
        const url = urlOf(u);
        for (let i = jar.length - 1; i >= 0; i--) if (cookieMatches(jar[i], url)) { jar.splice(i, 1); result.cookiesChanged = true; }
      }),
    };
  };
  pmCookies.jar = jarApi;

  // ── pm.sendRequest
  const pmSendRequest = (def, cb) => {
    const reqDef = normaliseReqDef(def);
    hold();
    const p = (async () => {
      if (typeof sendRequest !== 'function') throw new Error('pm.sendRequest is not available here');
      const out = await sendRequest(reqDef);
      if (out && out.error) {
        const e = new Error(out.error.message ?? String(out.error));
        e.name = out.error.name || 'Error';
        if (out.error.code) e.code = out.error.code;
        throw e;
      }
      const res = new Response(out?.response ?? out ?? {});
      Object.defineProperty(res, 'to', { get: () => chai.expect(res).to });
      return res;
    })();
    p.then((res) => { if (cb) callUser(cb, null, res); }, (err) => { if (cb) callUser(cb, err, null); }).finally(release);
    p.catch(() => {});
    return p;
  };

  // ── pm
  const location = Array.isArray(info.location) ? info.location.slice() : [info.requestName].filter(Boolean);
  location.current = info.current ?? location[location.length - 1];
  const allowVisualizer = visualizerAllowed ?? eventName === 'test';
  const setNext = (name) => { result.nextRequest = name === undefined ? null : name === null ? null : String(name); };
  const pm = {
    info: Object.freeze({ eventName: info.eventName ?? eventName, iteration: info.iteration ?? 0, iterationCount: info.iterationCount ?? 1, requestName: info.requestName ?? reqObj.name, requestId: info.requestId ?? reqObj.id }),
    environment: scopeApi('environment'),
    globals: scopeApi('globals'),
    collectionVariables: scopeApi('collection'),
    variables,
    iterationData: iterationApi,
    vault,
    request: reqObj,
    response: resObj,
    cookies: pmCookies,
    test: Object.assign((name, fn) => { addTest(name, fn); return pm; }, { skip: (name, fn) => { addTest(name, fn, true); return pm; } }),
    expect: chai.expect,
    sendRequest: pmSendRequest,
    execution: {
      setNextRequest: setNext,
      skipRequest: () => { if (eventName === 'prerequest') result.skipRequest = true; else sbConsole.warn('pm.execution.skipRequest() only works in pre-request scripts'); },
      location,
    },
    visualizer: {
      set: (template, data, options) => {
        if (!allowVisualizer) { sbConsole.warn('pm.visualizer is only available in test (post-response) scripts'); return; }
        result.visualizer = { template: String(template ?? ''), data: plain(data) ?? null, options: plain(options) ?? null };
      },
      clear: () => { result.visualizer = null; },
    },
    require: (name) => sbRequire(name),
  };
  pm.setNextRequest = setNext;

  // ── require
  const assertFn = Object.assign((v, msg) => chai.assert.ok(v, msg), chai.assert, { strict: chai.assert, AssertionError: chai.AssertionError, equal: chai.assert.equal, deepEqual: chai.assert.deepEqual, strictEqual: chai.assert.strictEqual, notStrictEqual: chai.assert.notStrictEqual });
  function sbRequire(name) {
    const n = canonicalModule(String(name));
    if (n === 'timers') return timersModule;
    if (n === 'assert') return assertFn;
    if (n === 'chai') return chai;
    if (n === 'lodash') return lodash;
    if (n === 'crypto-js') return CryptoJS;
    if (n === 'ajv') return libs.Ajv;
    if (n in mods) { if (mods[n] instanceof Error) throw mods[n]; return mods[n]; }
    if (isKnownModule(n)) throw new Error(`Module '${name}' was not preloaded — require it with a literal name, e.g. require('${name}')`);
    throw new Error(`Cannot find module '${name}'`);
  }

  // ── legacy globals
  const legacyEnv = scopes.toObject('environment');
  const legacyGlobals = scopes.toObject('globals');
  const legacyData = scopes.toObject('data');
  const legacyRequest = (() => {
    const j = reqObj.toJSON('postman');
    const b = j.body;
    let data = {};
    if (b?.mode === 'raw') data = b.raw ?? '';
    else if (b?.mode === 'urlencoded' || b?.mode === 'formdata') data = Object.fromEntries((b[b.mode] || []).filter((x) => !x.disabled).map((x) => [x.key, x.value]));
    return { id: reqObj.id, name: reqObj.name, description: reqObj.description, url: reqObj.url.toString(), method: reqObj.method, headers: reqObj.headers.toObject(), data, dataMode: b?.mode === 'urlencoded' ? 'urlencoded' : b?.mode === 'formdata' ? 'params' : b?.mode === 'raw' ? 'raw' : b?.mode === 'file' ? 'binary' : undefined };
  })();
  const postman = {
    setEnvironmentVariable: (k, v) => scopes.set('environment', k, v),
    getEnvironmentVariable: (k) => scopes.get(k, 'environment'),
    clearEnvironmentVariable: (k) => scopes.unset('environment', k),
    clearEnvironmentVariables: () => scopes.clear('environment'),
    setGlobalVariable: (k, v) => scopes.set('globals', k, v),
    getGlobalVariable: (k) => scopes.get(k, 'globals'),
    clearGlobalVariable: (k) => scopes.unset('globals', k),
    clearGlobalVariables: () => scopes.clear('globals'),
    getVariable: (k) => scopes.get(k),
    setNextRequest: setNext,
    getResponseHeader: (k) => resObj?.headers.get(k),
    getResponseCookie: (k) => { const c = resObj?.cookies.members.find((x) => x.name === k) ?? pmCookies.members.find((x) => x.name === k); return c ? { ...c } : undefined; },
  };
  const xml2Json = (xml) => {
    const x = mods.xml2js;
    if (!x || x instanceof Error) throw new Error('xml2Json is not available');
    try { return x.convert(xml, { explicitArray: false, explicitRoot: true, trim: true }); } catch { return undefined; }
  };

  const sb = {
    pm, postman, console: sbConsole, require: sbRequire,
    ...timersModule,
    _: lodash, CryptoJS, Buffer,
    atob: (s) => globalThis.atob(String(s)), btoa: (s) => globalThis.btoa(String(s)),
    tests: {},
    responseBody: resObj ? resObj.text() : undefined,
    responseCode: resObj ? { code: resObj.code, name: resObj.status, detail: resObj.status } : undefined,
    responseHeaders: resObj ? resObj.headers.toObject() : undefined,
    responseTime: resObj ? resObj.responseTime : undefined,
    responseCookies: resObj ? resObj.cookies.members.map((c) => ({ ...c })) : undefined,
    request: legacyRequest,
    environment: legacyEnv, globals: legacyGlobals, data: legacyData,
    iteration: info.iteration ?? 0,
    xml2Json,
    tv4: mods.tv4 instanceof Error ? undefined : mods.tv4,
    cheerio: mods.cheerio instanceof Error ? undefined : mods.cheerio,
  };
  let proxy;
  proxy = new Proxy(sb, {
    // Unknown names are not claimed, so reading them throws ReferenceError and typeof gives 'undefined' as usual;
    // assignments to undeclared names land on the global object and are removed again when the script ends.
    has: (target, key) => typeof key !== 'string' || Object.prototype.hasOwnProperty.call(target, key) || SELF_NAMES.has(key) || BLOCKED.has(key) || key in globalThis,
    get(target, key) {
      if (key === Symbol.unscopables) return undefined;
      if (Object.prototype.hasOwnProperty.call(target, key)) return target[key];
      if (typeof key !== 'string') return globalThis[key];
      if (SELF_NAMES.has(key)) return proxy;
      if (BLOCKED.has(key)) return undefined;
      return globalThis[key];
    },
    set(target, key, value) { target[key] = value; return true; },
    deleteProperty(target, key) { delete target[key]; return true; },
  });

  // ── run
  const globalsBefore = new Set(Object.getOwnPropertyNames(globalThis));
  let fn;
  try {
    fn = new AsyncFunction('__mypm_scope__', `with (__mypm_scope__) {\n${source}\n}`);
  } catch (e) {
    result.error = toErr(e);
  }
  if (fn) {
    let timeoutId;
    const timedOut = new Promise((res) => { timeoutId = realSetTimeout(() => res('timeout'), Math.max(1, Number(timeoutMs) || 30000)); });
    const idle = new Promise((res) => { idleResolve = res; });
    hold();
    fn.call(proxy, proxy).then(() => {}, reportError).finally(release);
    const outcome = await Promise.race([idle.then(() => 'idle'), timedOut]);
    realClearTimeout(timeoutId);
    if (outcome === 'timeout') {
      const what = [timers.size && `${timers.size} timer(s)`, pendingTests.size && `${pendingTests.size} async test(s)`].filter(Boolean).join(', ');
      if (!result.error) result.error = { name: 'TimeoutError', message: `Script execution timed out after ${timeoutMs} ms${what ? ` (still waiting for ${what})` : ''}` };
      for (const entry of pendingTests) { entry.passed = false; entry.error = { name: 'TimeoutError', message: 'The test did not finish before the script timed out' }; }
    }
  }
  finished = true;
  for (const k of Object.getOwnPropertyNames(globalThis)) if (!globalsBefore.has(k)) { try { delete globalThis[k]; } catch { /* non-configurable */ } }
  for (const t of timers.values()) (t.interval ? realClearInterval : realClearTimeout)(t.h);
  timers.clear();

  // legacy tests["name"] = boolean
  const legacyTests = sb.tests;
  if (legacyTests && typeof legacyTests === 'object') {
    for (const [name, value] of Object.entries(legacyTests)) {
      result.tests.push({ name, passed: Boolean(value), skipped: false, error: value ? null : { name: 'AssertionError', message: `expected "${name}" to be truthy` } });
    }
  }
  result.request = reqObj.toJSON();
  result.cookies = jar;
  result.durationMs = Date.now() - startedAt;
  return result;
}
