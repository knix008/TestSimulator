// Insomnia export v4 (JSON or YAML) → collections (one per workspace) + environments.
import { newCollection, newFolder, newRequestItem, rawBody, languageOf, makeAuth, uid, str } from './util.js';
import { parseUrl, setQuery, queryFromRaw } from '../url.js';

/** `{{ _.name }}` / `{{ name }}` / `{{_['name']}}` → `{{name}}` */
export function convertTemplate(s) {
  return str(s).replace(/\{\{\s*_\.([A-Za-z0-9_.$-]+)\s*\}\}/g, '{{$1}}').replace(/\{\{\s*_\[['"]([^'"]+)['"]\]\s*\}\}/g, '{{$1}}').replace(/\{\{\s*([A-Za-z0-9_.$-]+)\s*\}\}/g, '{{$1}}');
}

function auth(a) {
  if (!a || !a.type || a.disabled) return undefined;
  const t = convertTemplate;
  switch (a.type) {
    case 'none': return { type: 'noauth' };
    case 'basic': return makeAuth('basic', { username: t(a.username), password: t(a.password) });
    case 'digest': return makeAuth('digest', { username: t(a.username), password: t(a.password) });
    case 'ntlm': return makeAuth('ntlm', { username: t(a.username), password: t(a.password), domain: t(a.domain) });
    case 'bearer': return makeAuth('bearer', { token: t(a.token) });
    case 'apikey': return makeAuth('apikey', { key: t(a.key), value: t(a.value), in: a.addTo === 'queryParams' ? 'query' : 'header' });
    case 'oauth1': return makeAuth('oauth1', { consumerKey: t(a.consumerKey), consumerSecret: t(a.consumerSecret), token: t(a.tokenKey), tokenSecret: t(a.tokenSecret), signatureMethod: a.signatureMethod || 'HMAC-SHA1' });
    case 'oauth2': {
      const grant = { authorization_code: 'authorization_code', client_credentials: 'client_credentials', password: 'password_credentials', implicit: 'implicit' }[a.grantType] || 'authorization_code';
      return makeAuth('oauth2', { grant_type: grant, authUrl: t(a.authorizationUrl), accessTokenUrl: t(a.accessTokenUrl), clientId: t(a.clientId), clientSecret: t(a.clientSecret), scope: t(a.scope), addTokenTo: 'header' });
    }
    case 'hawk': return makeAuth('hawk', { authId: t(a.id), authKey: t(a.key), algorithm: a.algorithm || 'sha256' });
    case 'iam': return makeAuth('awsv4', { accessKey: t(a.accessKeyId), secretKey: t(a.secretAccessKey), region: t(a.region), service: t(a.service), sessionToken: t(a.sessionToken) });
    case 'asap': return makeAuth('asap', { kid: t(a.keyId), iss: t(a.issuer), sub: t(a.subject), aud: t(a.audience), privateKey: t(a.privateKey) });
    default: return undefined;
  }
}

function body(b, headers) {
  if (!b || (!b.mimeType && !b.text && !b.params)) return undefined;
  const mime = String(b.mimeType || '').toLowerCase();
  const t = convertTemplate;
  if (mime === 'application/x-www-form-urlencoded') return { mode: 'urlencoded', urlencoded: (b.params || []).map((p) => ({ key: t(p.name), value: t(p.value), ...(p.disabled ? { disabled: true } : {}), ...(p.description ? { description: p.description } : {}) })) };
  if (mime === 'multipart/form-data') {
    return {
      mode: 'formdata', formdata: (b.params || []).map((p) => {
        const f = p.type === 'file' ? { key: t(p.name), type: 'file', src: p.fileName || '' } : { key: t(p.name), type: 'text', value: t(p.value) };
        if (p.disabled) f.disabled = true;
        return f;
      }),
    };
  }
  if (mime === 'application/graphql') {
    let g = {};
    try { g = JSON.parse(b.text || '{}'); } catch { g = { query: b.text || '' }; }
    return { mode: 'graphql', graphql: { query: t(g.query || ''), variables: g.variables ? t(typeof g.variables === 'string' ? g.variables : JSON.stringify(g.variables, null, 2)) : '', ...(g.operationName ? { operationName: g.operationName } : {}) } };
  }
  if (b.fileName && !b.text) return { mode: 'file', file: { src: b.fileName } };
  if (b.text !== undefined) return rawBody(t(b.text), languageOf(mime || headers.find((h) => h.key.toLowerCase() === 'content-type')?.value));
  return undefined;
}

function envValues(data) {
  return Object.entries(data || {}).map(([key, value]) => ({ key, value: typeof value === 'string' ? convertTemplate(value) : JSON.stringify(value), type: 'default', enabled: true }));
}

export function importInsomnia(doc, warnings = []) {
  const res = (doc.resources || []).filter(Boolean);
  const byParent = new Map();
  for (const r of res) {
    if (!byParent.has(r.parentId)) byParent.set(r.parentId, []);
    byParent.get(r.parentId).push(r);
  }
  for (const list of byParent.values()) list.sort((a, b) => (a.metaSortKey ?? 0) - (b.metaSortKey ?? 0));
  const workspaces = res.filter((r) => r._type === 'workspace');
  if (!workspaces.length) {
    const roots = res.filter((r) => (r._type === 'request' || r._type === 'request_group') && !res.some((p) => p._id === r.parentId));
    workspaces.push({ _id: '__root', name: 'Insomnia import' });
    byParent.set('__root', roots);
  }
  const collections = [];
  const environments = [];
  const build = (parentId) => {
    const out = [];
    for (const r of byParent.get(parentId) || []) {
      if (r._type === 'request_group') {
        const f = newFolder(r.name || 'Folder', build(r._id), { description: r.description || undefined });
        const a = auth(r.authentication);
        if (a) f.auth = a;
        out.push(f);
      } else if (r._type === 'request') {
        const header = (r.headers || []).filter((h) => h.name).map((h) => ({ key: convertTemplate(h.name), value: convertTemplate(h.value), ...(h.disabled ? { disabled: true } : {}) }));
        const query = (r.parameters || []).filter((p) => p.name).map((p) => ({ key: convertTemplate(p.name), value: convertTemplate(p.value), ...(p.disabled ? { disabled: true } : {}) }));
        let raw = convertTemplate(r.url);
        let urlQuery;
        if (query.length) { const existing = queryFromRaw(raw); urlQuery = [...existing, ...query]; raw = setQuery(raw, urlQuery); }
        const url = parseUrl(raw);
        if (urlQuery) url.query = urlQuery;
        const b = body(r.body, header);
        if (b && r.body?.mimeType && !header.some((h) => h.key.toLowerCase() === 'content-type') && b.mode !== 'formdata' && b.mode !== 'graphql') header.push({ key: 'Content-Type', value: r.body.mimeType });
        if (b && b.mode === 'graphql' && !header.some((h) => h.key.toLowerCase() === 'content-type')) header.push({ key: 'Content-Type', value: 'application/json' });
        const item = newRequestItem({ name: r.name || raw, method: r.method || 'GET', url, header, body: b, auth: auth(r.authentication), description: r.description || undefined });
        if (b && b.mode === 'graphql') item.mypm = { protocol: 'graphql' };
        out.push(item);
      } else if (r._type === 'grpc_request' || r._type === 'websocket_request') warnings.push(`Insomnia: ${r._type} "${r.name}" not imported`);
    }
    return out;
  };
  for (const ws of workspaces) {
    const col = newCollection(ws.name || 'Insomnia', { description: ws.description || undefined });
    col.item = build(ws._id);
    const baseEnvs = (byParent.get(ws._id) || []).filter((r) => r._type === 'environment');
    for (const base of baseEnvs) {
      const vars = envValues(base.data);
      if (vars.length) col.variable = [...(col.variable || []), ...vars.map((v) => ({ key: v.key, value: v.value, type: 'string' }))];
      for (const sub of byParent.get(base._id) || []) if (sub._type === 'environment') environments.push({ id: uid(), name: sub.name || 'Environment', values: envValues(sub.data), _postman_variable_scope: 'environment', ...(sub.color ? { color: sub.color } : {}) });
    }
    collections.push(col);
  }
  return { collections, environments };
}
