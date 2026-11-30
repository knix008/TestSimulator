// OpenAPI 3.0 / 3.1 and Swagger 2.0 → collection, and collection → OpenAPI 3.x.
import YAML from 'yaml';
import {
  clone, isObj, prune, str, uid, newCollection, newFolder, newRequestItem, newExample, rawBody, HTTP_METHODS,
  STATUS_TEXT, authParams, walkRequests, headerValue, languageOf,
} from './util.js';
import { resolvePointer, deref, sampleFromSchema, inferSchema, refName, jsonToXml } from './schema-sample.js';
import { parseUrl } from '../url.js';

// ---------------- Swagger 2.0 → OpenAPI 3 ----------------

function rewriteRefs(node) {
  return JSON.parse(JSON.stringify(node)
    .replace(/"#\/definitions\//g, '"#/components/schemas/')
    .replace(/"#\/parameters\//g, '"#/components/parameters/')
    .replace(/"#\/responses\//g, '"#/components/responses/'));
}

function swaggerParamSchema(p) {
  return prune({ type: p.type === 'file' ? 'string' : p.type, format: p.type === 'file' ? 'binary' : p.format, items: p.items, enum: p.enum, default: p.default });
}

export function swagger2ToOas3(sw, warnings = []) {
  const src = sw;
  const scheme = (sw.schemes && sw.schemes[0]) || 'https';
  const server = sw.host ? `${scheme}://${sw.host}${sw.basePath || ''}` : sw.basePath || '';
  const out = {
    openapi: '3.0.3', info: clone(sw.info || {}), tags: clone(sw.tags), security: clone(sw.security),
    servers: server ? [{ url: server }] : [],
    components: { schemas: rewriteRefs(sw.definitions || {}), securitySchemes: {}, parameters: {}, responses: {} },
    paths: {},
  };
  for (const [name, d] of Object.entries(sw.securityDefinitions || {})) {
    if (d.type === 'basic') out.components.securitySchemes[name] = { type: 'http', scheme: 'basic', description: d.description };
    else if (d.type === 'apiKey') out.components.securitySchemes[name] = { type: 'apiKey', name: d.name, in: d.in, description: d.description };
    else if (d.type === 'oauth2') {
      const flowName = { implicit: 'implicit', password: 'password', application: 'clientCredentials', accessCode: 'authorizationCode' }[d.flow] || 'implicit';
      out.components.securitySchemes[name] = { type: 'oauth2', flows: { [flowName]: prune({ authorizationUrl: d.authorizationUrl, tokenUrl: d.tokenUrl, scopes: d.scopes || {} }) } };
    }
  }
  const resolveParam = (p) => (p && p.$ref ? resolvePointer(src, p.$ref) || {} : p);
  const resolveResp = (r) => (r && r.$ref ? resolvePointer(src, r.$ref) || {} : r);
  for (const [path, item0] of Object.entries(sw.paths || {})) {
    const item = item0.$ref ? resolvePointer(src, item0.$ref) || {} : item0;
    const outItem = {};
    const shared = (item.parameters || []).map(resolveParam);
    for (const m of HTTP_METHODS) {
      const op = item[m];
      if (!op) continue;
      const consumes = op.consumes || sw.consumes || ['application/json'];
      const produces = op.produces || sw.produces || ['application/json'];
      const params = [...shared.filter((s) => !(op.parameters || []).map(resolveParam).some((p) => p.name === s.name && p.in === s.in)), ...(op.parameters || []).map(resolveParam)];
      const o = prune({ tags: op.tags, summary: op.summary, description: op.description, operationId: op.operationId, security: op.security, deprecated: op.deprecated, parameters: [] });
      const form = [];
      for (const p of params) {
        if (p.in === 'body') {
          const ct = consumes.find((c) => /json/.test(c)) || consumes[0];
          o.requestBody = { description: p.description, required: p.required, content: { [ct]: prune({ schema: rewriteRefs(p.schema || {}), example: p['x-example'] }) } };
        } else if (p.in === 'formData') form.push(p);
        else o.parameters.push(prune({ name: p.name, in: p.in, required: p.required, description: p.description, schema: swaggerParamSchema(p), example: p['x-example'] }));
      }
      if (form.length) {
        const multipart = form.some((p) => p.type === 'file') || consumes.some((c) => /multipart/.test(c));
        const properties = {};
        for (const p of form) properties[p.name] = prune({ ...swaggerParamSchema(p), description: p.description, example: p['x-example'] });
        o.requestBody = { content: { [multipart ? 'multipart/form-data' : 'application/x-www-form-urlencoded']: { schema: { type: 'object', properties, required: form.filter((p) => p.required).map((p) => p.name) } } } };
      }
      if (!o.parameters.length) delete o.parameters;
      o.responses = {};
      for (const [code, r0] of Object.entries(op.responses || {})) {
        const r = resolveResp(r0);
        const resp = { description: r.description || '' };
        if (r.schema || r.examples) {
          const ct = produces.find((c) => /json/.test(c)) || produces[0];
          resp.content = { [ct]: prune({ schema: r.schema ? rewriteRefs(r.schema) : undefined, example: r.examples?.[ct] ?? (r.examples ? Object.values(r.examples)[0] : undefined) }) };
        }
        if (r.headers) resp.headers = Object.fromEntries(Object.entries(r.headers).map(([k, h]) => [k, { description: h.description, schema: swaggerParamSchema(h) }]));
        o.responses[code] = resp;
      }
      outItem[m] = o;
    }
    out.paths[path] = outItem;
  }
  if (!out.tags) delete out.tags;
  if (!out.security) delete out.security;
  if (sw.swagger !== '2.0') warnings.push(`unexpected swagger version ${sw.swagger}`);
  return out;
}

// ---------------- OpenAPI 3 → collection ----------------

function serverUrl(server) {
  if (!server) return '';
  let u = String(server.url || '');
  for (const [k, v] of Object.entries(server.variables || {})) u = u.split(`{${k}}`).join(String(v.default ?? ''));
  return u.replace(/\/+$/, '');
}

function paramValue(p, root) {
  const schema = deref(root, p.schema || {});
  let v = p.example;
  if (v === undefined && isObj(p.examples)) { const first = Object.values(p.examples)[0]; v = deref(root, first)?.value; }
  if (v === undefined) v = schema.example ?? schema.default ?? (Array.isArray(schema.enum) ? schema.enum[0] : undefined);
  if (v === undefined && schema.type === 'array') {
    const items = deref(root, schema.items || {});
    v = items.example ?? items.default ?? (Array.isArray(items.enum) ? items.enum[0] : undefined);
    if (v === undefined && items.format) v = sampleFromSchema(items, root);
  } else if (v === undefined && schema.format && schema.format !== 'binary') {
    const s = sampleFromSchema({ type: schema.type || 'string', format: schema.format }, root);
    if (s !== 'string' && s !== 0) v = s;
  }
  if (v === undefined) {
    const t = Array.isArray(schema.type) ? schema.type[0] : schema.type;
    return `<${t || 'string'}>`;
  }
  if (Array.isArray(v)) return v.join(',');
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

function convertPath(path) {
  return path.split('/').map((seg) => {
    const whole = /^\{([^{}]+)\}$/.exec(seg);
    if (whole) return `:${whole[1]}`;
    return seg.replace(/\{([^{}]+)\}/g, '{{$1}}');
  }).join('/');
}

function authFromSecurity(security, schemes, root) {
  if (!Array.isArray(security)) return undefined;
  if (!security.length || !Object.keys(security[0] || {}).length) return { type: 'noauth' };
  const [name, scopes] = Object.entries(security[0])[0];
  const s = deref(root, schemes[name]);
  if (!isObj(s) || !s.type) return undefined;
  const p = (key, value) => ({ key, value, type: 'string' });
  if (s.type === 'http') {
    const scheme = String(s.scheme || '').toLowerCase();
    if (scheme === 'basic') return { type: 'basic', basic: [p('username', '{{basicAuthUsername}}'), p('password', '{{basicAuthPassword}}')] };
    if (scheme === 'bearer') return { type: 'bearer', bearer: [p('token', '{{bearerToken}}')] };
    if (scheme === 'digest') return { type: 'digest', digest: [p('username', '{{digestAuthUsername}}'), p('password', '{{digestAuthPassword}}')] };
    return undefined;
  }
  if (s.type === 'apiKey') return { type: 'apikey', apikey: [p('key', s.name || 'X-API-Key'), p('value', '{{apiKey}}'), p('in', s.in === 'query' ? 'query' : 'header')] };
  if (s.type === 'oauth2' || s.type === 'openIdConnect') {
    const flows = s.flows || {};
    const [flowName, flow] = Object.entries(flows)[0] || ['authorizationCode', {}];
    const grant = { authorizationCode: 'authorization_code', clientCredentials: 'client_credentials', password: 'password_credentials', implicit: 'implicit' }[flowName] || 'authorization_code';
    const params = [p('grant_type', grant)];
    if (flow.authorizationUrl || s.openIdConnectUrl) params.push(p('authUrl', flow.authorizationUrl || s.openIdConnectUrl));
    if (flow.tokenUrl) params.push(p('accessTokenUrl', flow.tokenUrl));
    const scopeList = Array.isArray(scopes) && scopes.length ? scopes : Object.keys(flow.scopes || {});
    if (scopeList.length) params.push(p('scope', scopeList.join(' ')));
    params.push(p('addTokenTo', 'header'));
    return { type: 'oauth2', oauth2: params };
  }
  return undefined;
}

function pickContentType(content) {
  const keys = Object.keys(content || {});
  return keys.find((k) => /json/i.test(k)) || keys.find((k) => /x-www-form-urlencoded/i.test(k)) || keys.find((k) => /multipart/i.test(k))
    || keys.find((k) => /xml/i.test(k)) || keys.find((k) => /^text\//i.test(k)) || keys[0];
}

function mediaSamples(media, root) {
  const out = [];
  if (!isObj(media)) return out;
  if (media.example !== undefined) out.push({ name: null, value: media.example });
  if (isObj(media.examples)) for (const [n, e] of Object.entries(media.examples)) { const ex = deref(root, e); if (ex && ex.value !== undefined) out.push({ name: ex.summary || n, value: ex.value }); }
  if (!out.length) out.push({ name: null, value: sampleFromSchema(media.schema || {}, root) });
  return out;
}

function bodyText(ct, value, media, root) {
  if (/json/i.test(ct)) return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  if (/xml/i.test(ct)) {
    if (typeof value === 'string') return value;
    const s = media?.schema || {};
    const name = deref(root, s)?.xml?.name || refName(s.$ref) || 'root';
    return `<?xml version="1.0" encoding="UTF-8"?>\n${jsonToXml(name, value)}`;
  }
  return typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, 2);
}

function buildBody(rb, root) {
  if (!isObj(rb) || !isObj(rb.content)) return { body: undefined, ct: undefined };
  const ct = pickContentType(rb.content);
  if (!ct) return { body: undefined, ct: undefined };
  const media = rb.content[ct] || {};
  const schema = deref(root, media.schema || {});
  if (/x-www-form-urlencoded/i.test(ct) || /multipart\/form-data/i.test(ct)) {
    const sample = mediaSamples(media, root)[0].value;
    const props = isObj(schema.properties) ? schema.properties : {};
    const keys = Object.keys(props).length ? Object.keys(props) : Object.keys(isObj(sample) ? sample : {});
    const val = (k) => { const v = isObj(sample) ? sample[k] : undefined; return v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); };
    if (/multipart/i.test(ct)) {
      return {
        ct, body: {
          mode: 'formdata', formdata: keys.map((k) => {
            const ps = deref(root, props[k] || {});
            const isFile = ps.format === 'binary' || ps.format === 'base64' || ps.type === 'file' || (ps.type === 'array' && deref(root, ps.items || {}).format === 'binary');
            return prune(isFile ? { key: k, type: 'file', src: '', description: ps.description } : { key: k, value: val(k), type: 'text', description: ps.description });
          }),
        },
      };
    }
    return { ct, body: { mode: 'urlencoded', urlencoded: keys.map((k) => prune({ key: k, value: val(k), description: deref(root, props[k] || {}).description })) } };
  }
  if (/octet-stream|^image\/|^audio\/|^video\/|application\/pdf/i.test(ct)) return { ct, body: { mode: 'file', file: { src: '' } } };
  const sample = mediaSamples(media, root)[0].value;
  return { ct, body: rawBody(bodyText(ct, sample, media, root), languageOf(ct)) };
}

function responseExamples(op, request, root) {
  const examples = [];
  for (const [code0, r0] of Object.entries(op.responses || {})) {
    const r = deref(root, r0);
    const code = code0 === 'default' ? 500 : /^\dXX$/i.test(code0) ? Number(code0[0]) * 100 : Number(code0) || 200;
    const header = [];
    for (const [hn, h0] of Object.entries(r.headers || {})) { const h = deref(root, h0); header.push({ key: hn, value: paramValue(h, root) }); }
    const ct = pickContentType(r.content);
    if (!ct) { examples.push(newExample({ name: r.description || code0, request, code, header, body: '' })); continue; }
    const media = r.content[ct];
    header.unshift({ key: 'Content-Type', value: ct });
    for (const s of mediaSamples(media, root)) {
      examples.push(newExample({
        name: s.name ? `${r.description || code0} (${s.name})` : r.description || code0, request, code, status: STATUS_TEXT[code],
        header: clone(header), body: bodyText(ct, s.value, media, root), previewLanguage: languageOf(ct) === 'javascript' ? 'text' : languageOf(ct),
      }));
    }
  }
  return examples;
}

export function importOpenApi(doc0, options = {}, warnings = []) {
  const doc = doc0.swagger ? swagger2ToOas3(doc0, warnings) : doc0;
  const root = doc;
  const strategy = options.folderStrategy === 'paths' ? 'paths' : 'tags';
  const schemes = doc.components?.securitySchemes || {};
  const baseUrl = serverUrl(doc.servers?.[0]);
  const col = newCollection(doc.info?.title || 'OpenAPI', { description: doc.info?.description, version: doc.info?.version });
  col.variable = [{ key: 'baseUrl', value: baseUrl, type: 'string' }];
  const colAuth = authFromSecurity(doc.security, schemes, root);
  if (colAuth && colAuth.type !== 'noauth') col.auth = colAuth;
  const tagFolders = new Map();
  for (const t of doc.tags || []) if (t && t.name) tagFolders.set(t.name, newFolder(t.name, [], { description: t.description }));
  const pathRoot = { item: [] };
  const pathFolder = (segments) => {
    let node = pathRoot;
    for (const seg of segments) {
      let f = node.item.find((x) => x.item && x.name === seg);
      if (!f) { f = newFolder(seg); node.item.push(f); }
      node = f;
    }
    return node;
  };
  const rootItems = [];
  for (const [path, pi0] of Object.entries(doc.paths || {})) {
    const pathItem = deref(root, pi0);
    if (!isObj(pathItem)) continue;
    const shared = (pathItem.parameters || []).map((p) => deref(root, p));
    for (const m of HTTP_METHODS) {
      const op = pathItem[m];
      if (!isObj(op)) continue;
      const own = (op.parameters || []).map((p) => deref(root, p));
      const params = [...shared.filter((s) => !own.some((p) => p.name === s.name && p.in === s.in)), ...own];
      const query = [];
      const header = [];
      const cookies = [];
      const pathVars = [];
      for (const p of params) {
        const desc = p.description ? (p.required ? `(Required) ${p.description}` : p.description) : p.required ? '(Required)' : undefined;
        const kv = prune({ key: p.name, value: paramValue(p, root), description: desc });
        if (p.in === 'query') query.push(kv);
        else if (p.in === 'header') header.push(kv);
        else if (p.in === 'path') pathVars.push(kv);
        else if (p.in === 'cookie') cookies.push(`${p.name}=${kv.value}`);
      }
      if (cookies.length) header.push({ key: 'Cookie', value: cookies.join('; ') });
      const { body, ct } = buildBody(deref(root, op.requestBody), root);
      if (ct && !header.some((h) => h.key.toLowerCase() === 'content-type')) header.push({ key: 'Content-Type', value: ct });
      const acceptCt = (() => { for (const r of Object.values(op.responses || {})) { const c = pickContentType(deref(root, r)?.content); if (c) return c; } return undefined; })();
      if (acceptCt && !header.some((h) => h.key.toLowerCase() === 'accept')) header.push({ key: 'Accept', value: acceptCt });
      let raw = `{{baseUrl}}${convertPath(path)}`;
      if (query.length) raw += `?${query.map((q) => `${q.key}=${q.value}`).join('&')}`;
      const url = parseUrl(raw);
      if (query.length) url.query = query;
      if (url.variable) url.variable = url.variable.map((v) => pathVars.find((p) => p.key === v.key) || v);
      let auth;
      if (op.security !== undefined) {
        const a = authFromSecurity(op.security, schemes, root);
        if (a && JSON.stringify(a) !== JSON.stringify(col.auth || { type: 'noauth' })) auth = a;
      }
      const item = newRequestItem({ name: op.summary || op.operationId || `${m.toUpperCase()} ${path}`, method: m.toUpperCase(), url, header, body, auth, description: op.description });
      if (op.description) item.description = op.description;
      item.response = responseExamples(op, item.request, root);
      if (strategy === 'tags') {
        const tag = Array.isArray(op.tags) && op.tags[0];
        if (tag) {
          if (!tagFolders.has(tag)) tagFolders.set(tag, newFolder(tag));
          tagFolders.get(tag).item.push(item);
        } else rootItems.push(item);
      } else {
        const segs = path.split('/').filter(Boolean);
        pathFolder(segs).item.push(item);
      }
    }
  }
  col.item = strategy === 'tags' ? [...[...tagFolders.values()].filter((f) => f.item.length), ...rootItems] : pathRoot.item;
  return col;
}

// ---------------- collection → OpenAPI 3 ----------------

const SCHEME_NAMES = { basic: 'basicAuth', bearer: 'bearerAuth', digest: 'digestAuth', apikey: 'apiKeyAuth', oauth2: 'oauth2Auth', jwt: 'bearerAuth' };

function securityScheme(auth) {
  const p = authParams(auth);
  switch (auth.type) {
    case 'basic': return { type: 'http', scheme: 'basic' };
    case 'digest': return { type: 'http', scheme: 'digest' };
    case 'bearer': case 'jwt': return { type: 'http', scheme: 'bearer' };
    case 'apikey': return { type: 'apiKey', name: p.key || 'X-API-Key', in: p.in === 'query' ? 'query' : 'header' };
    case 'oauth2': {
      const grant = p.grant_type || 'authorization_code';
      const scopes = Object.fromEntries(String(p.scope || '').split(/\s+/).filter(Boolean).map((s) => [s, s]));
      if (grant === 'client_credentials') return { type: 'oauth2', flows: { clientCredentials: { tokenUrl: p.accessTokenUrl || '', scopes } } };
      if (grant === 'password_credentials') return { type: 'oauth2', flows: { password: { tokenUrl: p.accessTokenUrl || '', scopes } } };
      if (grant === 'implicit') return { type: 'oauth2', flows: { implicit: { authorizationUrl: p.authUrl || '', scopes } } };
      return { type: 'oauth2', flows: { authorizationCode: { authorizationUrl: p.authUrl || '', tokenUrl: p.accessTokenUrl || '', scopes } } };
    }
    default: return null;
  }
}

function tryJson(text) {
  try { return { ok: true, value: JSON.parse(text) }; } catch { /* fall through */ }
  try { return { ok: true, value: JSON.parse(String(text).replace(/(:\s*)\{\{([^{}]+)\}\}/g, '$1"{{$2}}"')) }; } catch { return { ok: false }; }
}

function guessType(v) {
  if (/^-?\d+$/.test(v)) return 'integer';
  if (/^-?\d+\.\d+$/.test(v)) return 'number';
  if (v === 'true' || v === 'false') return 'boolean';
  return 'string';
}

function exampleOf(v) {
  if (v == null) return undefined;
  const s = String(v);
  if (/^<[a-z]+>$/.test(s)) return undefined;
  return s;
}

function typedExample(v, type) {
  const e = exampleOf(v);
  if (e === undefined) return undefined;
  if (type === 'integer' || type === 'number') return Number(e);
  if (type === 'boolean') return e === 'true';
  return e;
}

function cleanDesc(d) {
  if (!d) return { description: undefined, required: undefined };
  const m = /^\(Required\)\s*(.*)$/s.exec(d);
  return m ? { description: m[1] || undefined, required: true } : { description: d, required: undefined };
}

function exportRequestBody(body, headers) {
  if (!body || body.mode === 'none' || body.disabled) return undefined;
  const ctHeader = headerValue(headers, 'content-type');
  switch (body.mode) {
    case 'raw': {
      const lang = body.options?.raw?.language;
      const ct = ctHeader ? ctHeader.split(';')[0].trim() : { json: 'application/json', xml: 'application/xml', html: 'text/html', javascript: 'application/javascript' }[lang] || 'text/plain';
      if (/json/i.test(ct)) {
        const j = tryJson(body.raw);
        if (j.ok) return { content: { [ct]: { schema: inferSchema(j.value), example: j.value } } };
      }
      return { content: { [ct]: { schema: { type: 'string' }, example: body.raw } } };
    }
    case 'urlencoded': {
      const properties = {};
      for (const kv of body.urlencoded || []) if (!kv.disabled) properties[kv.key] = prune({ type: 'string', example: exampleOf(kv.value), description: kv.description });
      return { content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', properties } } } };
    }
    case 'formdata': {
      const properties = {};
      for (const f of body.formdata || []) if (!f.disabled) properties[f.key] = f.type === 'file' ? prune({ type: 'string', format: 'binary', description: f.description }) : prune({ type: 'string', example: exampleOf(f.value), description: f.description });
      return { content: { 'multipart/form-data': { schema: { type: 'object', properties } } } };
    }
    case 'file': return { content: { [ctHeader || 'application/octet-stream']: { schema: { type: 'string', format: 'binary' } } } };
    case 'graphql': {
      const vars = tryJson(body.graphql?.variables || '{}');
      const example = { query: body.graphql?.query || '', variables: vars.ok ? vars.value : {} };
      return { content: { 'application/json': { schema: inferSchema(example), example } } };
    }
    default: return undefined;
  }
}

function exportResponses(examples) {
  const responses = {};
  for (const ex of examples || []) {
    const code = String(ex.code || 200);
    const ct = (headerValue(ex.header, 'content-type') || (ex._postman_previewlanguage === 'json' ? 'application/json' : 'text/plain')).split(';')[0].trim();
    const resp = responses[code] || { description: ex.name || ex.status || STATUS_TEXT[ex.code] || 'Response' };
    const headers = (ex.header || []).filter((h) => !/^content-(type|length)$/i.test(h.key));
    if (headers.length && !resp.headers) resp.headers = Object.fromEntries(headers.map((h) => [h.key, { schema: { type: 'string' }, example: h.value }]));
    if (ex.body !== undefined && ex.body !== '') {
      resp.content = resp.content || {};
      if (!resp.content[ct]) {
        const j = /json/i.test(ct) ? tryJson(ex.body) : { ok: false };
        resp.content[ct] = j.ok ? { schema: inferSchema(j.value), example: j.value } : { schema: { type: 'string' }, example: ex.body };
      }
    }
    responses[code] = resp;
  }
  if (!Object.keys(responses).length) responses['200'] = { description: 'Successful response' };
  return responses;
}

function operationId(name, used) {
  const base = String(name || 'operation').replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^[A-Z]/, (c) => c.toLowerCase()) || 'operation';
  let id = base;
  let n = 2;
  while (used.has(id)) id = `${base}${n++}`;
  used.add(id);
  return id;
}

/** Exports a collection as an OpenAPI 3.0.3 / 3.1.0 document string (JSON or YAML). */
export function exportOpenApi(collection, { version = '3.0.3', format = 'json' } = {}) {
  const vars = Object.fromEntries((collection.variable || []).map((v) => [v.key, v.value]));
  const doc = { openapi: version, info: prune({ title: collection.info?.name || 'API', description: collection.info?.description, version: collection.info?.version || '1.0.0' }), servers: [], tags: [], paths: {}, components: { securitySchemes: {} } };
  const servers = [];
  const used = new Set();
  const addScheme = (auth) => {
    if (!auth || !auth.type || auth.type === 'noauth') return null;
    const s = securityScheme(auth);
    if (!s) return null;
    const name = SCHEME_NAMES[auth.type] || `${auth.type}Auth`;
    doc.components.securitySchemes[name] = s;
    return name;
  };
  const colScheme = addScheme(collection.auth);
  if (colScheme) doc.security = [{ [colScheme]: [] }];
  const tagSet = new Set();
  walkRequests(collection.item, (item, folders) => {
    const r = item.request;
    const method = String(r.method || 'GET').toLowerCase();
    if (!HTTP_METHODS.includes(method)) return;
    const url = typeof r.url === 'string' ? parseUrl(r.url) : parseUrl(r.url?.raw ?? '');
    const urlObj = typeof r.url === 'object' && r.url ? r.url : url;
    const hostStr = (url.host || []).join('.');
    let server;
    const varHost = /^\{\{([^{}]+)\}\}$/.exec(hostStr);
    if (varHost && !url.protocol) server = vars[varHost[1]] != null && vars[varHost[1]] !== '' ? String(vars[varHost[1]]) : `{${varHost[1]}}`;
    else if (url.protocol || hostStr) server = `${url.protocol ? `${url.protocol}://` : ''}${hostStr}${url.port ? `:${url.port}` : ''}`;
    if (server !== undefined && !servers.includes(server)) servers.push(server);
    const segs = (url.path || []).filter((s, i, a) => s !== '' || i === a.length - 1);
    const params = [];
    const pathNames = [];
    const pathStr = `/${segs.map((s) => {
      if (/^:[^:/]+$/.test(s)) { pathNames.push(s.slice(1)); return `{${s.slice(1)}}`; }
      return s.replace(/\{\{([^{}]+)\}\}/g, (_, n) => { pathNames.push(n); return `{${n}}`; });
    }).join('/')}`.replace(/\/$/, '') || '/';
    for (const n of pathNames) {
      const v = (urlObj.variable || []).find((x) => x.key === n);
      const type = v && exampleOf(v.value) !== undefined ? guessType(String(v.value)) : 'string';
      const { description } = cleanDesc(v?.description);
      params.push(prune({ name: n, in: 'path', required: true, description, schema: { type }, example: typedExample(v?.value, type) }));
    }
    const seenQ = new Set();
    for (const q of urlObj.query || url.query || []) {
      if (!q.key || seenQ.has(q.key)) continue;
      seenQ.add(q.key);
      const type = exampleOf(q.value) !== undefined ? guessType(String(q.value)) : 'string';
      const { description, required } = cleanDesc(q.description);
      params.push(prune({ name: q.key, in: 'query', required, description, schema: { type }, example: typedExample(q.value, type) }));
    }
    for (const h of r.header || []) {
      if (h.disabled || /^(content-type|authorization|accept|cookie)$/i.test(h.key)) continue;
      const { description, required } = cleanDesc(h.description);
      params.push(prune({ name: h.key, in: 'header', required, description, schema: { type: 'string' }, example: exampleOf(h.value) }));
    }
    const op = {};
    const tag = folders.length ? folders[0].name : undefined;
    if (tag) { op.tags = [tag]; if (!tagSet.has(tag)) { tagSet.add(tag); doc.tags.push(prune({ name: tag, description: folders[0].description })); } }
    op.summary = item.name;
    const d = item.description || r.description;
    if (d) op.description = d;
    op.operationId = operationId(item.name, used);
    if (params.length) op.parameters = params;
    const rb = exportRequestBody(r.body, r.header);
    if (rb) op.requestBody = rb;
    op.responses = exportResponses(item.response);
    let auth = r.auth;
    if (auth === undefined || auth === null) for (let i = folders.length - 1; i >= 0; i--) if (folders[i].auth) { auth = folders[i].auth; break; }
    if (auth && auth.type === 'noauth' && colScheme) op.security = [];
    else if (auth && auth.type !== 'noauth') { const n = addScheme(auth); if (n && n !== colScheme) op.security = [{ [n]: [] }]; }
    doc.paths[pathStr] = doc.paths[pathStr] || {};
    if (!doc.paths[pathStr][method]) doc.paths[pathStr][method] = op;
  });
  doc.servers = servers.map((url) => ({ url }));
  if (!doc.servers.length) delete doc.servers;
  if (!doc.tags.length) delete doc.tags;
  if (!Object.keys(doc.components.securitySchemes).length) delete doc.components;
  return format === 'yaml' ? YAML.stringify(doc, { aliasDuplicateObjects: false }) : JSON.stringify(doc, null, 2);
}

export { uid };
