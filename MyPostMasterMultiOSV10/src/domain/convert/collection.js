// The collection file formats: collection v1 / v2.0 / v2.1, environment, globals, data dump — import and export.
import {
  uid, clone, isObj, prune, str, descr, normCollection, normHeaders, normKV, parseHeaderLines, scriptEvents, normEvents,
  normVariables, normAuth, mapAuthDeep, languageOf, headerValue, SCHEMA_21, SCHEMA_20,
} from './util.js';
import { parseUrl, setQuery } from '../url.js';

export function collectionVersion(obj) {
  if (!isObj(obj)) return null;
  const schema = obj.info?.schema;
  if (typeof schema === 'string') {
    if (schema.includes('v2.1')) return 'v2.1';
    if (schema.includes('v2.0')) return 'v2.0';
    if (schema.includes('v1')) return 'v1';
  }
  if (obj.info && Array.isArray(obj.item)) return 'v2.1';
  if (Array.isArray(obj.requests) && (obj.order || obj.folders || obj.name)) return 'v1';
  return null;
}

// ---------- v1 → v2 ----------

function v1Auth(r) {
  if (isObj(r.auth) && r.auth.type) return normAuth(r.auth);
  const h = r.currentHelper;
  const a = r.helperAttributes || {};
  if (!h || h === 'normal' || h === null) return undefined;
  if (h === 'basicAuth') return { type: 'basic', basic: [{ key: 'username', value: str(a.username), type: 'string' }, { key: 'password', value: str(a.password), type: 'string' }] };
  if (h === 'bearerAuth') return { type: 'bearer', bearer: [{ key: 'token', value: str(a.token), type: 'string' }] };
  if (h === 'digestAuth') return { type: 'digest', digest: Object.entries(a).filter(([k]) => k !== 'id').map(([key, value]) => ({ key, value, type: 'string' })) };
  return undefined;
}

function v1Body(r, headers) {
  const mode = r.dataMode;
  if (!mode) return undefined;
  if ((mode === 'params' || mode === 'urlencoded') && !(Array.isArray(r.data) && r.data.length)) return undefined;
  if (mode === 'raw') {
    const raw = r.rawModeData ?? (typeof r.data === 'string' ? r.data : '');
    if (raw === '' && !r.rawModeData) return undefined;
    const b = { mode: 'raw', raw: str(raw) };
    const lang = r.dataOptions?.raw?.language || languageOf(headerValue(headers, 'content-type'));
    if (lang) b.options = { raw: { language: lang } };
    return b;
  }
  if (mode === 'urlencoded') return { mode: 'urlencoded', urlencoded: (r.data || []).map((d) => { const kv = normKV(d); delete kv.type; return kv; }) };
  if (mode === 'params') {
    return {
      mode: 'formdata', formdata: (r.data || []).map((d) => {
        const f = { key: str(d.key), type: d.type === 'file' ? 'file' : 'text' };
        if (f.type === 'file') f.src = d.src ?? d.value ?? ''; else f.value = str(d.value);
        if (d.enabled === false || d.disabled) f.disabled = true;
        if (d.contentType) f.contentType = d.contentType;
        return f;
      }),
    };
  }
  if (mode === 'binary') return { mode: 'file', file: { src: str(r.rawModeData) } };
  if (mode === 'graphql') {
    const g = r.graphqlModeData || {};
    return { mode: 'graphql', graphql: { query: str(g.query), variables: typeof g.variables === 'string' ? g.variables : g.variables ? JSON.stringify(g.variables) : '' } };
  }
  return undefined;
}

function v1Request(r) {
  const header = Array.isArray(r.headerData) && r.headerData.length ? normHeaders(r.headerData) : parseHeaderLines(r.headers);
  let raw = str(r.url);
  if (Array.isArray(r.queryParams) && r.queryParams.length && !raw.includes('?')) raw = setQuery(raw, r.queryParams.map((q) => normKV(q, true)));
  const url = parseUrl(raw);
  if (Array.isArray(r.queryParams) && r.queryParams.length) url.query = r.queryParams.map((q) => { const kv = normKV(q, true); delete kv.type; return kv; });
  const pv = Array.isArray(r.pathVariableData) ? r.pathVariableData : isObj(r.pathVariables) ? Object.entries(r.pathVariables).map(([key, value]) => ({ key, value })) : [];
  if (pv.length && url.variable) url.variable = url.variable.map((v) => { const f = pv.find((p) => p.key === v.key); return f ? prune({ key: v.key, value: str(f.value), description: descr(f.description) }) : v; });
  const request = { method: String(r.method || 'GET').toUpperCase(), url, header };
  const body = v1Body(r, header);
  if (body) request.body = body;
  const auth = v1Auth(r);
  if (auth) request.auth = auth;
  const d = descr(r.description);
  if (d) request.description = d;
  return request;
}

function v1ToV2(c) {
  const reqs = new Map((c.requests || []).map((r) => [r.id, r]));
  const folders = new Map((c.folders || []).map((f) => [f.id, f]));
  const usedReq = new Set();
  const builtFolders = new Map();
  const reqItem = (r) => {
    usedReq.add(r.id);
    const request = v1Request(r);
    const item = { name: str(r.name) || request.url.raw, request };
    const ev = Array.isArray(r.events) ? r.events : scriptEvents(r.preRequestScript, r.tests);
    if (ev) item.event = ev;
    item.response = (r.responses || []).map((x) => ({
      name: x.name, originalRequest: isObj(x.request) ? v1Request(x.request) : request,
      code: x.responseCode?.code ?? x.code ?? 200, status: x.responseCode?.name ?? x.status ?? '',
      header: normHeaders(x.headers), body: x.text ?? x.body ?? '', _postman_previewlanguage: x.language,
    }));
    return item;
  };
  const referenced = new Set();
  for (const f of folders.values()) for (const id of f.folders_order || []) referenced.add(id);
  const folderItem = (f, seen = new Set()) => {
    if (seen.has(f.id)) return null;
    seen.add(f.id);
    const items = [];
    for (const id of f.folders_order || []) if (folders.has(id)) { const sub = folderItem(folders.get(id), seen); if (sub) items.push(sub); }
    for (const id of f.order || []) if (reqs.has(id) && !usedReq.has(id)) items.push(reqItem(reqs.get(id)));
    const out = { name: f.name, item: items };
    if (f.description) out.description = f.description;
    if (f.auth) out.auth = f.auth;
    const ev = Array.isArray(f.events) ? f.events : scriptEvents(f.preRequestScript, f.tests);
    if (ev) out.event = ev;
    builtFolders.set(f.id, out);
    return out;
  };
  const root = [];
  const rootFolders = Array.isArray(c.folders_order) && c.folders_order.length ? c.folders_order : [...folders.keys()].filter((id) => !referenced.has(id));
  for (const id of rootFolders) if (folders.has(id)) { const f = folderItem(folders.get(id)); if (f) root.push(f); }
  for (const f of folders.values()) if (!builtFolders.has(f.id)) { const x = folderItem(f); if (x) root.push(x); }
  for (const id of c.order || []) if (reqs.has(id) && !usedReq.has(id)) root.push(reqItem(reqs.get(id)));
  for (const r of reqs.values()) {
    if (usedReq.has(r.id)) continue;
    const target = r.folder && builtFolders.get(r.folder);
    (target ? target.item : root).push(reqItem(r));
  }
  return {
    info: { name: c.name, description: c.description },
    item: root,
    auth: isObj(c.auth) ? c.auth : undefined,
    event: Array.isArray(c.events) ? c.events : undefined,
    variable: Array.isArray(c.variables) ? c.variables : undefined,
  };
}

export function importCollectionFile(obj) {
  const v = collectionVersion(obj);
  if (v === 'v1') return normCollection(v1ToV2(obj));
  return normCollection(obj);
}

// ---------- environments / globals ----------

function normValues(values) {
  return (values || []).filter((v) => v && (v.key ?? v.name) !== undefined).map((v) => prune({
    key: str(v.key ?? v.name), value: v.value === undefined || v.value === null ? '' : v.value,
    type: v.type === 'secret' ? 'secret' : 'default', enabled: v.enabled !== false && v.disabled !== true, description: descr(v.description),
  }));
}

export function importEnvironment(e) {
  const out = { id: uid(), name: str(e.name) || 'Environment', values: normValues(e.values), _postman_variable_scope: 'environment' };
  if (e.color) out.color = e.color;
  return out;
}

export function importGlobals(g) {
  const values = Array.isArray(g) ? g : g?.values;
  return { id: 'globals', name: 'Globals', values: normValues(values), _postman_variable_scope: 'globals' };
}

export function importDump(d, warnings) {
  const collections = [];
  for (const c of d.collections || []) {
    try { collections.push(importCollectionFile(c)); } catch (e) { warnings.push(`collection skipped: ${e.message}`); }
  }
  const environments = (d.environments || []).map(importEnvironment);
  let globals = null;
  if (Array.isArray(d.globals) && d.globals.length) globals = importGlobals(d.globals);
  else if (isObj(d.globals)) globals = importGlobals(d.globals);
  return { collections, environments, globals };
}

// ---------- export ----------

function authToV20(a) {
  const type = a.type === 'akamai' ? 'edgegrid' : a.type;
  const out = { type };
  if (type === 'noauth') return out;
  const o = {};
  for (const p of a[a.type] || []) o[p.key] = p.value;
  out[type] = o;
  return out;
}

function authToV21(a) {
  if (a.type !== 'akamai') return a;
  return { type: 'edgegrid', edgegrid: a.akamai || [] };
}

/** Exports a collection as a v2.1 (default) or v2.0 collection JSON object. */
export function exportCollection(collection, version = 'v2.1') {
  const c = clone(collection);
  c.info = { ...(c.info || {}), schema: version === 'v2.0' ? SCHEMA_20 : SCHEMA_21 };
  if (!c.info._postman_id) c.info._postman_id = uid();
  const out = mapAuthDeep(c, version === 'v2.0' ? authToV20 : authToV21);
  return out;
}

const EXPORTED_USING = 'MyPostMaster/1.0.0';

function exportValues(values) {
  return (values || []).map((v) => prune({ key: v.key, value: v.value, type: v.type === 'secret' ? 'secret' : 'default', enabled: v.enabled !== false, description: v.description || undefined }));
}

export function exportEnvironment(env) {
  return { id: env.id || uid(), name: env.name, values: exportValues(env.values), _postman_variable_scope: 'environment', _postman_exported_at: new Date().toISOString(), _postman_exported_using: EXPORTED_USING };
}

export function exportGlobals(globals) {
  return { id: globals?.id || 'globals', name: 'Globals', values: exportValues(globals?.values), _postman_variable_scope: 'globals', _postman_exported_at: new Date().toISOString(), _postman_exported_using: EXPORTED_USING };
}

export function exportDump({ collections = [], environments = [], globals = null } = {}) {
  return {
    version: 1,
    collections: collections.map((c) => exportCollection(c, 'v2.1')),
    environments: environments.map(exportEnvironment),
    headerPresets: [],
    globals: exportValues(globals?.values),
  };
}

export { normEvents, normVariables };
