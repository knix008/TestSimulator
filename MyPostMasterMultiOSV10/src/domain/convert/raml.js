// RAML 1.0 (basic: resources, methods, uri/query parameters, headers, bodies, responses, securedBy basic/bearer).
import YAML from 'yaml';
import { newCollection, newFolder, newRequestItem, newExample, rawBody, languageOf, isObj, str, makeAuth } from './util.js';
import { parseUrl } from '../url.js';

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace', 'connect'];
const includeTag = { tag: '!include', resolve: (s) => `!include ${s}` };

export function parseRamlText(text) {
  return YAML.parse(text, { customTags: [includeTag], strict: false, uniqueKeys: false, logLevel: 'error' });
}

function sampleOfParam(p) {
  if (!isObj(p)) return typeof p === 'string' ? `<${p}>` : '';
  if (p.example !== undefined) return isObj(p.example) && 'value' in p.example ? str(p.example.value) : str(p.example);
  if (p.default !== undefined) return str(p.default);
  if (Array.isArray(p.enum) && p.enum.length) return str(p.enum[0]);
  return `<${typeof p.type === 'string' ? p.type : 'string'}>`;
}

function exampleOf(media, types) {
  if (!isObj(media)) return undefined;
  if (media.example !== undefined) return isObj(media.example) && 'value' in media.example && Object.keys(media.example).length <= 3 ? media.example.value : media.example;
  if (isObj(media.examples)) { const first = Object.values(media.examples)[0]; return isObj(first) && 'value' in first ? first.value : first; }
  const t = typeof media.type === 'string' ? types[media.type] : media.type;
  if (isObj(t)) return exampleOf(t, types) ?? sampleFromProps(t.properties, types);
  if (isObj(media.properties)) return sampleFromProps(media.properties, types);
  return undefined;
}

function sampleFromProps(props, types, depth = 0) {
  if (!isObj(props) || depth > 6) return undefined;
  const o = {};
  for (const [k0, p] of Object.entries(props)) {
    const k = k0.replace(/\?$/, '');
    const type = isObj(p) ? p.type : p;
    if (isObj(p) && p.example !== undefined) o[k] = p.example;
    else if (typeof type === 'string' && types[type]) o[k] = exampleOf(types[type], types) ?? sampleFromProps(types[type].properties, types, depth + 1) ?? {};
    else if (type === 'integer' || type === 'number') o[k] = 0;
    else if (type === 'boolean') o[k] = true;
    else if (type === 'array' || (typeof type === 'string' && type.endsWith('[]'))) o[k] = [];
    else if (type === 'object' || (isObj(p) && p.properties)) o[k] = sampleFromProps(p.properties, types, depth + 1) ?? {};
    else o[k] = 'string';
  }
  return o;
}

function bodyText(example, ct) {
  if (example === undefined || example === null) return '';
  if (typeof example === 'string') return example;
  return /json/.test(ct) ? JSON.stringify(example, null, 2) : JSON.stringify(example, null, 2);
}

export function importRaml(text, warnings = []) {
  const doc = typeof text === 'string' ? parseRamlText(text) : text;
  if (!isObj(doc)) throw new Error('RAML: not a document');
  const types = { ...(doc.types || {}), ...(doc.schemas || {}) };
  const defaultMedia = Array.isArray(doc.mediaType) ? doc.mediaType[0] : doc.mediaType || 'application/json';
  let baseUri = str(doc.baseUri).replace(/\{version\}/g, str(doc.version)).replace(/\/+$/, '');
  for (const [k, p] of Object.entries(doc.baseUriParameters || {})) baseUri = baseUri.split(`{${k}}`).join(sampleOfParam(p));
  const col = newCollection(doc.title || 'RAML API', { description: doc.description, version: doc.version !== undefined ? String(doc.version) : undefined });
  col.variable = [{ key: 'baseUrl', value: baseUri, type: 'string' }];
  const schemes = doc.securitySchemes || {};
  const authFor = (securedBy) => {
    if (!Array.isArray(securedBy) || !securedBy.length) return undefined;
    const name = isObj(securedBy[0]) ? Object.keys(securedBy[0])[0] : securedBy[0];
    if (name === null || name === 'null') return { type: 'noauth' };
    const s = schemes[name];
    const type = isObj(s) ? s.type : '';
    if (/basic/i.test(type)) return makeAuth('basic', { username: '{{username}}', password: '{{password}}' });
    if (/digest/i.test(type)) return makeAuth('digest', { username: '{{username}}', password: '{{password}}' });
    if (/oauth 2/i.test(type)) return makeAuth('oauth2', { grant_type: 'authorization_code', authUrl: str(s.settings?.authorizationUri), accessTokenUrl: str(s.settings?.accessTokenUri), addTokenTo: 'header' });
    if (/oauth 1/i.test(type)) return makeAuth('oauth1', { consumerKey: '', consumerSecret: '', signatureMethod: 'HMAC-SHA1' });
    if (/pass through|x-/i.test(type)) {
      const h = Object.keys(s.describedBy?.headers || {})[0];
      if (h) return makeAuth('apikey', { key: h, value: '{{apiKey}}', in: 'header' });
    }
    warnings.push(`RAML: security scheme "${name}" (${type}) not mapped`);
    return undefined;
  };
  const rootAuth = authFor(doc.securedBy);
  if (rootAuth && rootAuth.type !== 'noauth') col.auth = rootAuth;
  const walk = (node, path, uriParams, target) => {
    for (const [key, val] of Object.entries(node)) {
      if (!key.startsWith('/') || !isObj(val)) continue;
      const fullPath = path + key;
      const params = { ...uriParams, ...(val.uriParameters || {}) };
      const folder = newFolder(val.displayName || key, [], { description: val.description });
      for (const m of METHODS) {
        if (!(m in val)) continue;
        const op = isObj(val[m]) ? val[m] : {};
        const segs = fullPath.split('/').map((s) => { const w = /^\{([^{}]+)\}$/.exec(s); return w ? `:${w[1]}` : s.replace(/\{([^{}]+)\}/g, '{{$1}}'); }).join('/');
        const query = Object.entries(op.queryParameters || {}).map(([k, p]) => ({ key: k.replace(/\?$/, ''), value: sampleOfParam(p), ...(isObj(p) && p.description ? { description: p.description } : {}) }));
        let raw = `{{baseUrl}}${segs}`;
        if (query.length) raw += `?${query.map((q) => `${q.key}=${q.value}`).join('&')}`;
        const url = parseUrl(raw);
        if (query.length) url.query = query;
        if (url.variable) url.variable = url.variable.map((v) => { const p = params[v.key]; return { key: v.key, value: p ? sampleOfParam(p) : '', ...(isObj(p) && p.description ? { description: p.description } : {}) }; });
        const header = Object.entries(op.headers || {}).map(([k, p]) => ({ key: k.replace(/\?$/, ''), value: sampleOfParam(p), ...(isObj(p) && p.description ? { description: p.description } : {}) }));
        let body;
        if (isObj(op.body)) {
          const mediaKeys = Object.keys(op.body).filter((k) => k.includes('/'));
          const ct = mediaKeys[0] || defaultMedia;
          const media = mediaKeys.length ? op.body[ct] : op.body;
          if (/x-www-form-urlencoded/.test(ct) || /multipart\/form-data/.test(ct)) {
            const props = isObj(media?.properties) ? media.properties : isObj(media?.formParameters) ? media.formParameters : {};
            if (/multipart/.test(ct)) body = { mode: 'formdata', formdata: Object.entries(props).map(([k, p]) => ((isObj(p) ? p.type : p) === 'file' ? { key: k.replace(/\?$/, ''), type: 'file', src: '' } : { key: k.replace(/\?$/, ''), type: 'text', value: sampleOfParam(p) })) };
            else body = { mode: 'urlencoded', urlencoded: Object.entries(props).map(([k, p]) => ({ key: k.replace(/\?$/, ''), value: sampleOfParam(p) })) };
          } else body = rawBody(bodyText(exampleOf(media, types), ct), languageOf(ct));
          if (!header.some((h) => h.key.toLowerCase() === 'content-type')) header.push({ key: 'Content-Type', value: ct });
        }
        const opAuth = authFor(op.securedBy ?? val.securedBy);
        const item = newRequestItem({ name: op.displayName || `${m.toUpperCase()} ${fullPath}`, method: m, url, header, body, auth: opAuth && JSON.stringify(opAuth) !== JSON.stringify(col.auth) ? opAuth : undefined, description: op.description });
        for (const [code, r] of Object.entries(op.responses || {})) {
          const rb = isObj(r) ? r.body : undefined;
          const ct = isObj(rb) ? Object.keys(rb).find((k) => k.includes('/')) || defaultMedia : defaultMedia;
          const media = isObj(rb) ? (rb[ct] ?? rb) : undefined;
          item.response.push(newExample({ name: (isObj(r) && r.description) || String(code), request: item.request, code: Number(code) || 200, header: media ? [{ key: 'Content-Type', value: ct }] : [], body: bodyText(exampleOf(media, types), ct), previewLanguage: media ? languageOf(ct) : undefined }));
        }
        folder.item.push(item);
      }
      walk(val, fullPath, params, folder.item);
      if (folder.item.length) target.push(folder);
    }
  };
  walk(doc, '', {}, col.item);
  return col;
}
