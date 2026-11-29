// Authorization types (Postman v2.1 layout), inheritance and applying auth to a Resolved request.
import { utf8ToB64, randomString } from './hash.js';
import { signJwt, JWT_ALGORITHMS } from './jwt.js';
import { digestAuthorization } from './digest.js';
import { oauth1Sign, oauthEncode } from './oauth1.js';
import { hawkHeader } from './hawk.js';
import { awsV4Sign } from './awsv4.js';
import { edgegridAuthorization } from './edgegrid.js';
import { bodyText } from '../body.js';

export { digestAuthorization, parseWwwAuthenticate } from './digest.js';
export { signJwt, decodeJwt, JWT_ALGORITHMS } from './jwt.js';
export { oauth1Sign, oauth1BaseString, oauth1Signature } from './oauth1.js';
export { hawkHeader, hawkPayloadHash } from './hawk.js';
export { awsV4Sign } from './awsv4.js';
export { edgegridAuthorization } from './edgegrid.js';
export * as oauth2 from './oauth2.js';

const t = (key, label, def = '', extra = {}) => ({ key, label, type: 'text', default: def, ...extra });
const pw = (key, label, def = '') => ({ key, label, type: 'password', default: def });
const bool = (key, label, def = false) => ({ key, label, type: 'boolean', default: def });
const sel = (key, label, options, def = options[0].value ?? options[0]) => ({ key, label, type: 'select', default: def, options: options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o)) });
const area = (key, label, def = '') => ({ key, label, type: 'textarea', default: def });
const adv = (p) => ({ ...p, advanced: true });

/** Every auth type with its parameter definitions (for the UI). `id` = Auth.type. */
export const AUTH_TYPES = [
  { id: 'inherit', label: 'Inherit auth from parent', params: [] },
  { id: 'noauth', label: 'No Auth', params: [] },
  { id: 'apikey', label: 'API Key', params: [t('key', 'Key'), t('value', 'Value'), sel('in', 'Add to', [{ value: 'header', label: 'Header' }, { value: 'query', label: 'Query Params' }])] },
  { id: 'bearer', label: 'Bearer Token', params: [pw('token', 'Token')] },
  { id: 'jwt', label: 'JWT Bearer', params: [
    sel('addTokenTo', 'Add JWT token to', [{ value: 'header', label: 'Request Header' }, { value: 'queryParam', label: 'Query Param' }]),
    sel('algorithm', 'Algorithm', JWT_ALGORITHMS),
    pw('secret', 'Secret'), bool('isSecretBase64Encoded', 'Secret Base64 encoded'),
    area('privateKey', 'Private key (PEM, RS/PS/ES)'),
    area('payload', 'Payload (JSON)', '{}'),
    adv(t('headerPrefix', 'Request header prefix', 'Bearer')), adv(t('queryParamKey', 'Query param name', 'token')),
    adv(area('header', 'JWT headers (JSON)', '{}')),
  ] },
  { id: 'basic', label: 'Basic Auth', params: [t('username', 'Username'), pw('password', 'Password')] },
  { id: 'digest', label: 'Digest Auth', params: [
    t('username', 'Username'), pw('password', 'Password'), bool('disableRetryRequest', 'Disable retrying the request'),
    adv(t('realm', 'Realm')), adv(t('nonce', 'Nonce')),
    adv(sel('algorithm', 'Algorithm', ['MD5', 'MD5-sess', 'SHA-256', 'SHA-256-sess', 'SHA-512-256', 'SHA-512-256-sess'])),
    adv(sel('qop', 'qop', [{ value: '', label: '(from server)' }, 'auth', 'auth-int'])),
    adv(t('nonceCount', 'Nonce count', '')), adv(t('clientNonce', 'Client nonce', '')), adv(t('opaque', 'Opaque', '')),
  ] },
  { id: 'oauth1', label: 'OAuth 1.0', params: [
    sel('signatureMethod', 'Signature method', ['HMAC-SHA1', 'HMAC-SHA256', 'HMAC-SHA512', 'RSA-SHA1', 'RSA-SHA256', 'RSA-SHA512', 'PLAINTEXT']),
    t('consumerKey', 'Consumer key'), pw('consumerSecret', 'Consumer secret'), t('token', 'Access token'), pw('tokenSecret', 'Token secret'),
    area('privateKey', 'Private key (RSA)'),
    bool('addParamsToHeader', 'Add authorization data to request headers', true),
    adv(t('callback', 'Callback URL')), adv(t('verifier', 'Verifier')), adv(t('timestamp', 'Timestamp')), adv(t('nonce', 'Nonce')),
    adv(t('version', 'Version', '1.0')), adv(t('realm', 'Realm')),
    adv(bool('includeBodyHash', 'Include body hash')), adv(bool('addEmptyParamsToSign', 'Add empty parameters to signature')),
    adv(bool('disableHeaderEncoding', 'Encode the parameters in the Authorization header (off)')),
  ] },
  { id: 'oauth2', label: 'OAuth 2.0', params: [
    sel('addTokenTo', 'Add authorization data to', [{ value: 'header', label: 'Request Headers' }, { value: 'queryParams', label: 'Request URL' }]),
    pw('accessToken', 'Access token'), t('headerPrefix', 'Header prefix', 'Bearer'), t('tokenName', 'Token name'),
    sel('grant_type', 'Grant type', [{ value: 'authorization_code', label: 'Authorization Code' }, { value: 'authorization_code_with_pkce', label: 'Authorization Code (With PKCE)' }, { value: 'implicit', label: 'Implicit' }, { value: 'password_credentials', label: 'Password Credentials' }, { value: 'client_credentials', label: 'Client Credentials' }]),
    t('redirect_uri', 'Callback URL'), t('authUrl', 'Auth URL'), t('accessTokenUrl', 'Access Token URL'),
    t('clientId', 'Client ID'), pw('clientSecret', 'Client Secret'), t('username', 'Username'), pw('password', 'Password'),
    sel('challengeAlgorithm', 'Code challenge method', ['S256', 'plain']), t('code_verifier', 'Code verifier'),
    t('scope', 'Scope'), t('state', 'State'),
    sel('client_authentication', 'Client authentication', [{ value: 'header', label: 'Send as Basic Auth header' }, { value: 'body', label: 'Send client credentials in body' }]),
    adv(t('refreshTokenUrl', 'Refresh token URL')), adv(t('audience', 'Audience')), adv(t('resource', 'Resource')),
    adv(bool('autoRefresh', 'Auto-refresh token', true)),
  ] },
  { id: 'hawk', label: 'Hawk Authentication', params: [
    t('authId', 'Hawk Auth ID'), pw('authKey', 'Hawk Auth Key'), sel('algorithm', 'Algorithm', ['sha256', 'sha1']),
    adv(t('user', 'User')), adv(t('nonce', 'Nonce')), adv(t('extraData', 'ext')), adv(t('app', 'app')), adv(t('delegation', 'dlg')),
    adv(t('timestamp', 'Timestamp')), adv(bool('includePayloadHash', 'Include payload hash')),
  ] },
  { id: 'awsv4', label: 'AWS Signature', params: [
    sel('addAuthDataToQuery', 'Add authorization data to', [{ value: false, label: 'Request Headers' }, { value: true, label: 'Request URL' }], false),
    t('accessKey', 'AccessKey'), pw('secretKey', 'SecretKey'),
    adv(t('region', 'AWS Region', 'us-east-1')), adv(t('service', 'Service Name')), adv(pw('sessionToken', 'Session Token')),
    adv(bool('unsignedPayload', 'Unsigned payload (S3)')), adv(t('expires', 'Presigned URL expiry (s)', '86400')),
  ] },
  { id: 'ntlm', label: 'NTLM Authentication', params: [t('username', 'Username'), pw('password', 'Password'), adv(t('domain', 'Domain')), adv(t('workstation', 'Workstation')), bool('disableRetryRequest', 'Disable retrying the request')] },
  { id: 'akamai', label: 'Akamai EdgeGrid', params: [
    t('accessToken', 'Access Token'), t('clientToken', 'Client Token'), pw('clientSecret', 'Client Secret'),
    adv(t('nonce', 'Nonce')), adv(t('timestamp', 'Timestamp')), adv(t('baseURL', 'Base URL')), adv(t('headersToSign', 'Headers to sign')),
    adv(t('maxBodySize', 'Max body size (bytes)', '131072')),
  ] },
  { id: 'asap', label: 'ASAP (Atlassian)', params: [
    sel('alg', 'Algorithm', ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512']),
    t('iss', 'Issuer'), t('aud', 'Audience'), t('kid', 'Key ID'), area('privateKey', 'Private key (PEM)'),
    adv(t('sub', 'Subject')), adv(area('claims', 'Additional claims (JSON)', '{}')), adv(t('exp', 'Expiry (s)', '3600')),
  ] },
];

const TYPE_ALIASES = { edgegrid: 'akamai' };
const authType = (type) => TYPE_ALIASES[type] || type;

/** Auth → { key: value } (also reads Postman's 'edgegrid' as 'akamai'; v2.0 objects accepted). */
export function authParams(auth) {
  if (!auth || !auth.type) return {};
  const list = auth[auth.type] ?? auth[authType(auth.type)] ?? (auth.type === 'akamai' ? auth.edgegrid : undefined);
  if (!list) return {};
  if (!Array.isArray(list)) return { ...list };
  const out = {};
  for (const p of list) if (p && p.key != null) out[p.key] = p.value;
  return out;
}

/** { key: value } → Auth (Postman v2.1 layout). */
export function setAuthParams(type, obj = {}) {
  const ty = authType(type);
  if (ty === 'noauth' || ty === 'inherit') return { type: ty };
  return {
    type: ty,
    [ty]: Object.entries(obj).filter(([, v]) => v !== undefined).map(([key, value]) => ({ key, value, type: typeof value === 'boolean' ? 'boolean' : typeof value === 'object' && value !== null ? 'any' : 'string' })),
  };
}

/**
 * The auth that applies to a request: walks the chain request item → folders (nearest first) → collection and
 * returns the first explicit auth (`{type:'noauth'}` included). Absent/null/'inherit' inherit. Null when none.
 * Each chain element is a RequestItem ({ request }), a Request ({ method, url }), a Folder or a Collection ({ auth }).
 */
export function resolveAuth(chain) {
  for (const node of chain || []) {
    if (!node) continue;
    const auth = node.request ? node.request.auth : node.auth;
    if (auth && auth.type && auth.type !== 'inherit') return auth;
  }
  return null;
}

// ───────────────────────── applying
const truthy = (v) => v === true || v === 'true' || v === 1 || v === '1';
const upsertHeader = (req, key, value) => {
  const h = req.headers.find((x) => x.key.toLowerCase() === key.toLowerCase());
  if (h) h.value = value; else req.headers.push({ key, value });
};
const qEnc = (s) => encodeURIComponent(String(s ?? ''));
function addQuery(url, pairs, enc = qEnc) {
  if (!pairs.length) return url;
  const hi = url.indexOf('#');
  const base = hi >= 0 ? url.slice(0, hi) : url;
  const hash = hi >= 0 ? url.slice(hi) : '';
  const q = pairs.map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&');
  return `${base}${base.includes('?') ? (base.endsWith('?') || base.endsWith('&') ? '' : '&') : '?'}${q}${hash}`;
}
const pathAndQuery = (url) => { try { const u = new URL(url); return u.pathname + u.search; } catch { return '/'; } };
const contentTypeOf = (req) => req.headers.find((h) => h.key.toLowerCase() === 'content-type')?.value ?? '';

function resolveParams(params, resolveFn) {
  if (!resolveFn) return params;
  const out = {};
  for (const [k, v] of Object.entries(params)) out[k] = typeof v === 'string' ? resolveFn(v) : v;
  return out;
}

async function lookupToken(params, ctx) {
  if (params.accessToken) return { access_token: params.accessToken, token_type: params.tokenType };
  const tk = ctx.tokens;
  let found = null;
  if (typeof tk === 'function') found = await tk(params);
  else if (Array.isArray(tk)) found = tk.find((x) => x && (x.name === params.tokenName || x.tokenName === params.tokenName)) ?? null;
  else if (tk && typeof tk === 'object') found = tk[params.tokenName] ?? null;
  if (!found) return null;
  if (typeof found === 'string') return { access_token: found };
  return { access_token: found.access_token ?? found.accessToken ?? found.token, token_type: found.token_type ?? found.tokenType };
}

/**
 * Applies `auth` to a Resolved request (mutated and returned).
 * ctx: { resolve?(str) → str, now?() → ms, tokens? (oauth2 token lookup: fn(params) | { [tokenName]: token } | token[]) }
 * → { req, engine: { ntlm? }, challenge?: 'digest' }  — for digest without a known nonce the request goes out
 *   unauthenticated and the caller answers a 401 with digestAuthorization(params, { method, uri, wwwAuthenticate, body }).
 */
export async function applyAuth(auth, req, ctx = {}) {
  const engine = {};
  if (!auth || !auth.type || auth.type === 'noauth' || auth.type === 'inherit') return { req, engine };
  req.headers ||= [];
  const now = ctx.now ? ctx.now() : Date.now();
  const p = resolveParams(authParams(auth), ctx.resolve);
  const type = authType(auth.type);
  switch (type) {
    case 'apikey': {
      if (!p.key) break;
      if (p.in === 'query') req.url = addQuery(req.url, [[p.key, p.value ?? '']]);
      else upsertHeader(req, p.key, p.value ?? '');
      break;
    }
    case 'basic':
      upsertHeader(req, 'Authorization', `Basic ${utf8ToB64(`${p.username ?? ''}:${p.password ?? ''}`)}`);
      break;
    case 'bearer':
      if (p.token) upsertHeader(req, 'Authorization', `Bearer ${String(p.token).trim()}`);
      break;
    case 'jwt': {
      const token = await signJwt({ algorithm: p.algorithm || 'HS256', payload: p.payload || '{}', header: p.header || '{}', secret: p.secret ?? '', isSecretBase64Encoded: truthy(p.isSecretBase64Encoded), privateKey: p.privateKey ?? '' });
      if (p.addTokenTo === 'queryParam') req.url = addQuery(req.url, [[p.queryParamKey || 'token', token]]);
      else {
        const prefix = p.headerPrefix === undefined || p.headerPrefix === null ? 'Bearer' : String(p.headerPrefix).trim();
        upsertHeader(req, 'Authorization', prefix ? `${prefix} ${token}` : token);
      }
      break;
    }
    case 'digest': {
      if (p.nonce && p.realm) {
        upsertHeader(req, 'Authorization', digestAuthorization(p, { method: req.method, uri: pathAndQuery(req.url), body: bodyText(req.body) ?? '' }));
      }
      if (!truthy(p.disableRetryRequest)) return { req, engine, challenge: 'digest' };
      break;
    }
    case 'oauth1': {
      const toHeader = p.addParamsToHeader === undefined ? true : truthy(p.addParamsToHeader);
      const isForm = req.body?.mode === 'urlencoded';
      const formParams = isForm ? req.body.urlencoded.map((kv) => [kv.key, kv.value ?? '']) : [];
      const text = bodyText(req.body);
      const { oauthParams, header } = await oauth1Sign({ ...p, includeBodyHash: truthy(p.includeBodyHash), addEmptyParamsToSign: truthy(p.addEmptyParamsToSign), disableHeaderEncoding: truthy(p.disableHeaderEncoding) },
        { method: req.method, url: req.url, formParams, bodyText: text, now });
      if (toHeader) upsertHeader(req, 'Authorization', header);
      else if (isForm && !['GET', 'HEAD'].includes(req.method)) req.body.urlencoded.push(...oauthParams.map(([key, value]) => ({ key, value })));
      else req.url = addQuery(req.url, oauthParams, oauthEncode);
      break;
    }
    case 'oauth2': {
      const tok = await lookupToken(p, ctx);
      if (!tok?.access_token) break;
      if (p.addTokenTo === 'queryParams' || p.addTokenTo === 'query') req.url = addQuery(req.url, [['access_token', tok.access_token]]);
      else {
        let prefix = p.headerPrefix === undefined || p.headerPrefix === null ? 'Bearer' : String(p.headerPrefix).trim();
        if (prefix && /^bearer$/i.test(prefix) && tok.token_type && !/^bearer$/i.test(tok.token_type) && p.headerPrefix === undefined) prefix = tok.token_type;
        upsertHeader(req, 'Authorization', prefix ? `${prefix} ${tok.access_token}` : tok.access_token);
      }
      break;
    }
    case 'hawk': {
      const text = bodyText(req.body);
      const { header } = hawkHeader({ ...p, includePayloadHash: truthy(p.includePayloadHash) }, { method: req.method, url: req.url, payload: text, contentType: contentTypeOf(req), now });
      upsertHeader(req, 'Authorization', header);
      break;
    }
    case 'awsv4': {
      const text = bodyText(req.body);
      const signed = awsV4Sign({ ...p, addAuthDataToQuery: truthy(p.addAuthDataToQuery), unsignedPayload: truthy(p.unsignedPayload) || text === null },
        { method: req.method, url: req.url, headers: req.headers, bodyText: text ?? '', now });
      req.url = signed.url;
      req.headers = signed.headers;
      break;
    }
    case 'ntlm':
      engine.ntlm = { username: p.username ?? '', password: p.password ?? '', domain: p.domain ?? '', workstation: p.workstation ?? '', disableRetryRequest: truthy(p.disableRetryRequest) };
      break;
    case 'akamai': {
      if (p.baseURL) {
        try { const base = new URL(p.baseURL); const u = new URL(req.url); req.url = `${base.origin}${u.pathname}${u.search}${u.hash}`; } catch { /* keep */ }
      }
      const { header } = edgegridAuthorization(p, { method: req.method, url: req.url, headers: req.headers, bodyText: bodyText(req.body) ?? '', now });
      upsertHeader(req, 'Authorization', header);
      break;
    }
    case 'asap': {
      const iat = Math.floor(now / 1000);
      let extra = {};
      if (p.claims) { try { extra = typeof p.claims === 'object' ? p.claims : JSON.parse(p.claims || '{}'); } catch (e) { throw new Error(`ASAP additional claims are not valid JSON: ${e.message}`); } }
      const payload = { iss: p.iss, ...(p.sub ? { sub: p.sub } : {}), aud: String(p.aud ?? '').includes(',') ? String(p.aud).split(',').map((s) => s.trim()) : p.aud, iat, nbf: iat, exp: iat + Number(p.exp || 3600), jti: globalThis.crypto?.randomUUID?.() ?? randomString(32), ...extra };
      const token = await signJwt({ algorithm: p.alg || 'RS256', header: { kid: p.kid }, payload, privateKey: p.privateKey ?? '' });
      upsertHeader(req, 'Authorization', `Bearer ${token}`);
      break;
    }
    default:
      throw new Error(`Unknown auth type ${auth.type}`);
  }
  return { req, engine };
}
