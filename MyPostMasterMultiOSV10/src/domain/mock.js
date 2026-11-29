// Mock servers answer with the saved examples of a collection, matched the way Postman does:
//   1. x-mock-response-id / x-mock-response-name pick an example directly (x-mock-response-code narrows by status)
//   2. otherwise examples whose request method equals the call's, scored by the path (literal segments must match;
//      :param and {{var}} segments match anything), the query parameters (each one present and equal scores), and —
//      with x-mock-match-request-body / -headers: true — the body and headers
//   3. the best score wins; ties prefer 2xx examples
// The example body may use {{$dynamic}} variables and the mock's environment variables.
import { allRequests } from '../workspace/model.js';

const segs = (path) => String(path ?? '').split('?')[0].split('#')[0].split('/').filter(Boolean);

/** The path part of an example's request URL ({{baseUrl}} and the host removed). */
export function examplePath(url) {
  const raw = typeof url === 'string' ? url : url?.raw ?? ((url?.path ?? []).length ? `/${url.path.join('/')}` : '');
  let rest = raw.replace(/^\{\{[^}]+\}\}/, '');
  rest = rest.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '');
  if (!rest.startsWith('/')) { const i = rest.indexOf('/'); rest = i >= 0 ? rest.slice(i) : '/'; }
  return rest;
}
const queryOf = (raw) => { const i = String(raw ?? '').indexOf('?'); return i < 0 ? new URLSearchParams() : new URLSearchParams(String(raw).slice(i + 1).split('#')[0]); };
const isParam = (s) => /^:/.test(s) || /^\{\{.+\}\}$/.test(s) || /^\{[^}]+\}$/.test(s);

export function pathScore(examplePathText, callPath) {
  const a = segs(examplePathText);
  const b = segs(callPath);
  if (a.length !== b.length) return -1;
  let score = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === b[i] || decodeURIComponent(a[i]) === decodeURIComponent(b[i])) score += 10;
    else if (isParam(a[i])) score += 3;
    else if (a[i].toLowerCase() === b[i].toLowerCase()) score += 6;
    else return -1;
  }
  return score;
}

const header = (headers, name) => headers.find(([k]) => k.toLowerCase() === name)?.[1];

/** Finds the example for a call. call = { method, url (path + query), headers: [[k, v]], body (text) }. */
export function matchMock(collection, call) {
  const examples = [];
  for (const item of allRequests(collection)) for (const ex of item.response ?? []) examples.push({ item, ex });
  if (!examples.length) return null;
  const byId = header(call.headers, 'x-mock-response-id');
  const byName = header(call.headers, 'x-mock-response-name');
  const byCode = header(call.headers, 'x-mock-response-code');
  if (byId) { const hit = examples.find(({ ex }) => ex.id === byId); if (hit) return hit; }
  if (byName) { const hits = examples.filter(({ ex }) => ex.name === byName && (!byCode || String(ex.code) === String(byCode))); if (hits.length) return hits[0]; }
  const method = String(call.method).toUpperCase();
  const path = String(call.url).split('?')[0];
  const q = queryOf(call.url);
  const matchBody = /^true$/i.test(header(call.headers, 'x-mock-match-request-body') ?? '');
  const matchHeaders = /^true$/i.test(header(call.headers, 'x-mock-match-request-headers') ?? '');
  let best = null;
  for (const cand of examples) {
    const req = cand.ex.originalRequest ?? cand.item.request;
    if (String(req?.method ?? 'GET').toUpperCase() !== method) continue;
    if (byCode && String(cand.ex.code) !== String(byCode)) continue;
    const exPath = examplePath(req?.url);
    let score = pathScore(exPath, path);
    if (score < 0) continue;
    const exQuery = queryOf(typeof req?.url === 'string' ? req.url : req?.url?.raw);
    for (const [k, v] of exQuery) { if (q.get(k) === v) score += 2; else if (q.has(k)) score += 1; else score -= 1; }
    if (matchBody) { const want = String(req?.body?.raw ?? '').trim(); if (want && normalize(want) !== normalize(call.body ?? '')) continue; score += 5; }
    if (matchHeaders) { const want = (req?.header ?? []).filter((x) => !x.disabled); if (want.some((x) => String(header(call.headers, x.key.toLowerCase()) ?? '') !== String(x.value))) continue; score += want.length; }
    if (cand.ex.code >= 200 && cand.ex.code < 300) score += 0.5;
    if (!best || score > best.score) best = { ...cand, score };
  }
  return best;
}
const normalize = (text) => { try { return JSON.stringify(JSON.parse(text)); } catch { return String(text).replace(/\s+/g, ' ').trim(); } };

export const NOT_FOUND = (method, url) => ({ status: 404, headers: [['Content-Type', 'application/json; charset=utf-8']], body: JSON.stringify({ error: { name: 'mockRequestNotFoundError', message: `Double check your method and the request path and try again. No matching example for ${method} ${url}.` } }, null, 2) });

/** The answer of a mock server for a call (null example → 404, OPTIONS preflight → CORS). */
export function mockAnswer(mock, collection, call, resolve = (s) => s) {
  const cors = [['Access-Control-Allow-Origin', header(call.headers, 'origin') ?? '*'], ['Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS'], ['Access-Control-Allow-Headers', header(call.headers, 'access-control-request-headers') ?? '*'], ['Access-Control-Allow-Credentials', 'true']];
  const hit = collection ? matchMock(collection, call) : null;
  if (!hit && String(call.method).toUpperCase() === 'OPTIONS') return { status: 204, headers: cors, body: '', example: null };
  if (!hit) { const nf = NOT_FOUND(call.method, call.url); return { ...nf, headers: [...nf.headers, ...cors], example: null }; }
  const headers = (hit.ex.header ?? []).filter((x) => !x.disabled && !/^(content-length|transfer-encoding|content-encoding|connection)$/i.test(x.key)).map((x) => [x.key, resolve(String(x.value ?? ''))]);
  if (!headers.some(([k]) => k.toLowerCase() === 'content-type')) headers.push(['Content-Type', { json: 'application/json; charset=utf-8', html: 'text/html; charset=utf-8', xml: 'application/xml; charset=utf-8' }[hit.ex._postman_previewlanguage] ?? 'text/plain; charset=utf-8']);
  if (mock?.cors !== false) for (const c of cors) if (!headers.some(([k]) => k.toLowerCase() === c[0].toLowerCase())) headers.push(c);
  headers.push(['x-mock-matched-example', encodeURIComponent(hit.ex.name)]);
  return { status: hit.ex.code ?? 200, headers, body: resolve(String(hit.ex.body ?? '')), example: hit.ex, item: hit.item };
}
