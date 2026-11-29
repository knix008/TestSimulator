// OAuth 2.0 helpers: authorization URL (code, code + PKCE, implicit), token requests (authorization_code,
// client_credentials, password, refresh_token), callback and token response parsing, PKCE pairs.
import { hashB64, randomString, utf8ToB64 } from './hash.js';

const GRANT_ALIASES = {
  authorization_code: 'authorization_code', authorization_code_with_pkce: 'authorization_code', code: 'authorization_code',
  implicit: 'implicit', token: 'implicit',
  password_credentials: 'password', password: 'password',
  client_credentials: 'client_credentials',
  refresh_token: 'refresh_token',
};
/** Postman grant_type values (authorization_code_with_pkce, password_credentials …) → RFC 6749 names. */
export const grantType = (g) => GRANT_ALIASES[String(g || 'authorization_code')] || String(g);
const usesPkce = (p) => p.grant_type === 'authorization_code_with_pkce' || p.usePkce === true || p.usePkce === 'true';
const toB64Url = (b64) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const VERIFIER_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';

/** code_challenge for a verifier (RFC 7636 §4.2). */
export function codeChallenge(verifier, method = 'S256') {
  return String(method).toUpperCase() === 'PLAIN' ? verifier : toB64Url(hashB64('sha256', verifier));
}

/** A new PKCE pair { codeVerifier (64 chars), codeChallenge, method }. */
export function pkcePair(method = 'S256') {
  const codeVerifier = randomString(64, VERIFIER_CHARS);
  const m = String(method).toUpperCase() === 'PLAIN' ? 'plain' : 'S256';
  return { codeVerifier, codeChallenge: codeChallenge(codeVerifier, m), method: m };
}

const extraParams = (list, where) => (Array.isArray(list) ? list : []).filter((kv) => kv && !kv.disabled && kv.key && (!where || !kv.send_as || kv.send_as === where));

/**
 * The URL to open for the authorization_code (with or without PKCE) and implicit grants.
 * params: Postman oauth2 params (authUrl, clientId, redirect_uri, scope, state, grant_type, challengeAlgorithm,
 *   code_verifier, authRequestParams [{key,value}], audience?, resource?)
 */
export function authorizationUrl(params, { state, codeVerifier } = {}) {
  const g = grantType(params.grant_type);
  if (g !== 'authorization_code' && g !== 'implicit') throw new Error(`The ${g} grant has no authorization URL`);
  const u = new URL(params.authUrl);
  const q = u.searchParams;
  q.set('response_type', g === 'implicit' ? 'token' : 'code');
  if (params.clientId) q.set('client_id', params.clientId);
  if (params.redirect_uri) q.set('redirect_uri', params.redirect_uri);
  if (params.scope) q.set('scope', params.scope);
  const st = state ?? params.state;
  if (st) q.set('state', st);
  if (g === 'authorization_code' && (usesPkce(params) || codeVerifier)) {
    const verifier = codeVerifier ?? params.code_verifier;
    if (!verifier) throw new Error('PKCE needs a code verifier (pkcePair())');
    const method = String(params.challengeAlgorithm || 'S256').toUpperCase() === 'PLAIN' ? 'plain' : 'S256';
    q.set('code_challenge', codeChallenge(verifier, method));
    q.set('code_challenge_method', method);
  }
  if (params.audience) q.set('audience', params.audience);
  if (params.resource) q.set('resource', params.resource);
  for (const kv of extraParams(params.authRequestParams)) q.set(kv.key, kv.value ?? '');
  return u.toString();
}

/**
 * The token request as a Resolved request (POST application/x-www-form-urlencoded).
 * With `refreshToken` the grant is refresh_token (refreshTokenUrl or accessTokenUrl).
 * Client authentication: params.client_authentication 'header' (Basic, default) or 'body'.
 */
export function tokenRequest(params, { code, codeVerifier, refreshToken } = {}) {
  const g = refreshToken ? 'refresh_token' : grantType(params.grant_type);
  const form = [['grant_type', g]];
  const add = (k, v) => { if (v !== undefined && v !== null && v !== '') form.push([k, String(v)]); };
  if (g === 'authorization_code') {
    add('code', code);
    add('redirect_uri', params.redirect_uri);
    add('code_verifier', codeVerifier ?? (usesPkce(params) ? params.code_verifier : undefined));
  } else if (g === 'password') {
    add('username', params.username);
    add('password', params.password);
    add('scope', params.scope);
  } else if (g === 'client_credentials') {
    add('scope', params.scope);
  } else if (g === 'refresh_token') {
    add('refresh_token', refreshToken);
    add('scope', params.scope);
  } else if (g === 'implicit') {
    throw new Error('The implicit grant has no token request');
  }
  add('audience', params.audience);
  add('resource', params.resource);
  const headers = [{ key: 'Accept', value: 'application/json' }, { key: 'Content-Type', value: 'application/x-www-form-urlencoded' }];
  const clientAuth = params.client_authentication === 'body' ? 'body' : 'header';
  if (clientAuth === 'header' && (params.clientId || params.clientSecret)) {
    headers.push({ key: 'Authorization', value: `Basic ${utf8ToB64(`${params.clientId ?? ''}:${params.clientSecret ?? ''}`)}` });
  } else {
    add('client_id', params.clientId);
    add('client_secret', params.clientSecret);
  }
  const extra = g === 'refresh_token' ? params.refreshRequestParams : params.tokenRequestParams;
  for (const kv of extraParams(extra)) {
    if (kv.send_as === 'request_header') headers.push({ key: kv.key, value: kv.value ?? '' });
    else if (kv.send_as !== 'request_url') form.push([kv.key, kv.value ?? '']);
  }
  let url = (g === 'refresh_token' && params.refreshTokenUrl) || params.accessTokenUrl || '';
  const inUrl = extraParams(extra).filter((kv) => kv.send_as === 'request_url');
  if (inUrl.length) { const u = new URL(url); for (const kv of inUrl) u.searchParams.set(kv.key, kv.value ?? ''); url = u.toString(); }
  return {
    method: 'POST', url, headers,
    body: { mode: 'urlencoded', urlencoded: form.map(([key, value]) => ({ key, value })) },
    options: { followRedirects: true, maxRedirects: 10, followOriginalHttpMethod: false, followAuthorizationHeader: false, strictSSL: true, timeoutMs: 0, protocolVersion: 'auto', disableCookies: true },
    name: 'OAuth 2.0 token',
  };
}

/** Parameters of a redirect/callback URL (query and #fragment): { code, state, access_token, error, … }. */
export function parseCallback(url) {
  const out = {};
  let u;
  try { u = new URL(url); } catch { return out; }
  for (const [k, v] of u.searchParams) out[k] = v;
  if (u.hash.length > 1) for (const [k, v] of new URLSearchParams(u.hash.slice(1))) out[k] = v;
  if (out.expires_in !== undefined && /^\d+$/.test(out.expires_in)) out.expires_in = Number(out.expires_in);
  return out;
}

/**
 * Parses a token endpoint response (JSON, or form-encoded as some providers send).
 * → { ok, token: { access_token, token_type, expires_in, refresh_token, scope, id_token, expiresAt, …rest } | null, error, error_description, raw }
 */
export function parseTokenResponse(status, bodyText, now = Date.now()) {
  let data = null;
  const text = String(bodyText ?? '').trim();
  try { data = JSON.parse(text); } catch {
    if (/^[^=&\s]+=[^&]*(&|$)/.test(text)) data = Object.fromEntries(new URLSearchParams(text));
  }
  if (!data || typeof data !== 'object') return { ok: false, token: null, error: 'invalid_response', error_description: `The token response is not JSON (HTTP ${status})`, raw: text };
  if (data.error || !(status >= 200 && status < 300) || !data.access_token) {
    return { ok: false, token: null, error: data.error || (data.access_token ? `http_${status}` : 'no_access_token'), error_description: data.error_description || data.message || `HTTP ${status}`, raw: data };
  }
  const token = { ...data };
  if (token.expires_in !== undefined) {
    token.expires_in = Number(token.expires_in);
    if (Number.isFinite(token.expires_in)) token.expiresAt = now + token.expires_in * 1000;
  }
  token.token_type ||= 'Bearer';
  return { ok: true, token, error: null, error_description: null, raw: data };
}
