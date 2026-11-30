// HAR 1.2: import (entries → requests with the responses as examples) and export (sent requests + responses).
import { newCollection, newRequestItem, newExample, rawBody, languageOf, looksJson, STATUS_TEXT } from './util.js';
import { parseUrl } from '../url.js';

const SKIP_HEADERS = /^(:|content-length$|host$)/i;

export function importHar(har, warnings = []) {
  const log = har.log || har;
  const col = newCollection(log.pages?.[0]?.title || (log.creator?.name ? `HAR from ${log.creator.name}` : 'HAR import'));
  for (const e of log.entries || []) {
    const r = e.request || {};
    if (!r.url) { warnings.push('HAR: entry without request.url skipped'); continue; }
    const header = (r.headers || []).filter((h) => !SKIP_HEADERS.test(h.name)).map((h) => ({ key: h.name, value: String(h.value ?? '') }));
    if (!header.some((h) => h.key.toLowerCase() === 'cookie') && Array.isArray(r.cookies) && r.cookies.length) header.push({ key: 'Cookie', value: r.cookies.map((c) => `${c.name}=${c.value}`).join('; ') });
    let body;
    const pd = r.postData;
    if (pd) {
      const mime = String(pd.mimeType || '').toLowerCase();
      if (mime.includes('multipart/form-data') && Array.isArray(pd.params)) {
        body = { mode: 'formdata', formdata: pd.params.map((p) => (p.fileName ? { key: p.name, type: 'file', src: p.fileName, ...(p.contentType ? { contentType: p.contentType } : {}) } : { key: p.name, type: 'text', value: String(p.value ?? '') })) };
      } else if (mime.includes('x-www-form-urlencoded') && Array.isArray(pd.params) && pd.params.length) {
        body = { mode: 'urlencoded', urlencoded: pd.params.map((p) => ({ key: safeDecode(p.name), value: safeDecode(p.value ?? '') })) };
      } else if (mime.includes('x-www-form-urlencoded') && pd.text) {
        body = { mode: 'urlencoded', urlencoded: pd.text.split('&').filter(Boolean).map((s) => { const i = s.indexOf('='); return i < 0 ? { key: safeDecode(s), value: '' } : { key: safeDecode(s.slice(0, i)), value: safeDecode(s.slice(i + 1)) }; }) };
      } else if (pd.text !== undefined && pd.text !== '') {
        body = rawBody(pd.text, mime ? languageOf(mime) : looksJson(pd.text) ? 'json' : 'text');
      }
    }
    const url = parseUrl(r.url);
    const name = `${r.method || 'GET'} ${(url.path || []).join('/') ? `/${url.path.join('/')}` : r.url}`;
    const item = newRequestItem({ name, method: r.method || 'GET', url, header, body });
    const res = e.response;
    if (res && (res.status || res.content)) {
      const text = res.content?.encoding === 'base64' ? '' : res.content?.text ?? '';
      item.response.push(newExample({
        name: `${res.status} ${res.statusText || STATUS_TEXT[res.status] || ''}`.trim(), request: item.request, code: res.status || 200, status: res.statusText || STATUS_TEXT[res.status],
        header: (res.headers || []).filter((h) => !/^:/.test(h.name)).map((h) => ({ key: h.name, value: String(h.value ?? '') })), body: text,
        previewLanguage: languageOf(res.content?.mimeType) === 'javascript' ? 'text' : languageOf(res.content?.mimeType),
      }));
      if (typeof e.time === 'number') item.response[item.response.length - 1].responseTime = Math.round(e.time);
    }
    col.item.push(item);
  }
  return col;
}

function safeDecode(s) {
  try { return decodeURIComponent(String(s).replace(/\+/g, ' ')); } catch { return String(s); }
}

function encForm(s) {
  return encodeURIComponent(s).replace(/%20/g, '+');
}

function queryString(url) {
  const qi = url.indexOf('?');
  if (qi < 0) return [];
  const qs = url.slice(qi + 1).split('#')[0];
  return qs.split('&').filter(Boolean).map((p) => { const i = p.indexOf('='); return i < 0 ? { name: p, value: '' } : { name: p.slice(0, i), value: p.slice(i + 1) }; });
}

function cookiesOf(headers, name) {
  const out = [];
  for (const h of headers) {
    if (h.name.toLowerCase() !== name) continue;
    if (name === 'cookie') for (const part of h.value.split(';')) { const i = part.indexOf('='); if (i > 0) out.push({ name: part.slice(0, i).trim(), value: part.slice(i + 1).trim() }); }
    else { const first = h.value.split(';')[0]; const i = first.indexOf('='); if (i > 0) out.push({ name: first.slice(0, i).trim(), value: first.slice(i + 1).trim() }); }
  }
  return out;
}

function postData(body, headers) {
  if (!body) return undefined;
  const ct = headers.find((h) => h.name.toLowerCase() === 'content-type')?.value;
  switch (body.mode) {
    case 'raw': return { mimeType: ct || ({ json: 'application/json', xml: 'application/xml', html: 'text/html', javascript: 'application/javascript' }[body.language] || 'text/plain'), text: body.raw ?? '' };
    case 'urlencoded': {
      const params = (body.urlencoded || []).map((kv) => ({ name: kv.key, value: kv.value }));
      return { mimeType: ct || 'application/x-www-form-urlencoded', params, text: params.map((p) => `${encForm(p.name)}=${encForm(p.value)}`).join('&') };
    }
    case 'formdata':
      return { mimeType: ct || 'multipart/form-data', params: (body.formdata || []).map((f) => (f.type === 'file' ? { name: f.key, value: '', fileName: String(f.src || '').split(/[\\/]/).pop(), ...(f.contentType ? { contentType: f.contentType } : {}) } : { name: f.key, value: f.value ?? '' })), text: '' };
    case 'file': return { mimeType: ct || 'application/octet-stream', text: '' };
    case 'graphql': {
      let variables = {};
      try { variables = body.graphql?.variables ? JSON.parse(body.graphql.variables) : {}; } catch { /* keep {} */ }
      const o = { query: body.graphql?.query ?? '', variables };
      if (body.graphql?.operationName) o.operationName = body.graphql.operationName;
      return { mimeType: ct || 'application/json', text: JSON.stringify(o) };
    }
    default: return undefined;
  }
}

/** entries: [{ request: Resolved, response: { status, statusText, httpVersion, headers:[[k,v]], bodyText, bodySize, timings, startedDateTime } }] → HAR object */
export function exportHar(entries, { creator = { name: 'MyPostMaster', version: '1.0.0' } } = {}) {
  return {
    log: {
      version: '1.2', creator, pages: [],
      entries: (entries || []).map(({ request, response = {} }) => {
        const reqHeaders = (request.headers || []).map((h) => ({ name: h.key, value: String(h.value ?? '') }));
        const resHeaders = (response.headers || []).map((h) => (Array.isArray(h) ? { name: String(h[0]), value: String(h[1] ?? '') } : { name: h.key ?? h.name, value: String(h.value ?? '') }));
        const pd = postData(request.body, reqHeaders);
        const t = response.timings || {};
        const timings = { blocked: t.blocked ?? -1, dns: t.dns ?? -1, connect: t.connect ?? -1, ssl: t.ssl ?? t.tls ?? -1, send: t.send ?? 0, wait: t.wait ?? t.firstByte ?? 0, receive: t.receive ?? t.download ?? 0 };
        const time = typeof t.total === 'number' ? t.total : ['blocked', 'dns', 'connect', 'send', 'wait', 'receive'].reduce((s, k) => s + Math.max(0, timings[k]), 0);
        const mime = resHeaders.find((h) => h.name.toLowerCase() === 'content-type')?.value || 'application/octet-stream';
        const text = response.bodyText ?? '';
        const size = typeof response.bodySize === 'number' ? response.bodySize : new TextEncoder().encode(text).length;
        const httpVersion = response.httpVersion ? (String(response.httpVersion).startsWith('HTTP') ? response.httpVersion : `HTTP/${response.httpVersion}`) : 'HTTP/1.1';
        const entry = {
          startedDateTime: response.startedDateTime ? new Date(response.startedDateTime).toISOString() : new Date().toISOString(),
          time,
          request: {
            method: request.method, url: request.url, httpVersion, cookies: cookiesOf(reqHeaders, 'cookie'), headers: reqHeaders,
            queryString: queryString(request.url), headersSize: -1, bodySize: pd?.text ? new TextEncoder().encode(pd.text).length : pd ? -1 : 0,
          },
          response: {
            status: response.status ?? 0, statusText: response.statusText ?? STATUS_TEXT[response.status] ?? '', httpVersion, cookies: cookiesOf(resHeaders, 'set-cookie'), headers: resHeaders,
            content: { size, mimeType: mime, text }, redirectURL: resHeaders.find((h) => h.name.toLowerCase() === 'location')?.value || '', headersSize: -1, bodySize: size,
          },
          cache: {}, timings,
        };
        if (pd) entry.request.postData = pd;
        return entry;
      }),
    },
  };
}
