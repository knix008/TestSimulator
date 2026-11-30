// The Authorization part of requests, folders and collections: every auth type with its collection-format parameter
// keys (v2.1 `auth.<type>` = [{ key, value, type }]), so imported collections keep working. Values may hold {{vars}}.
import { icon } from '../icons.js';
import { t, locale } from '../i18n.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ALGS_JWT = ['HS256', 'HS384', 'HS512', 'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512'];

// field: [key, type, default, options?, when?]  type: text | password | select | bool | area | number
export const AUTH_FORMS = {
  noauth: [],
  apikey: [['key', 'text', ''], ['value', 'password', ''], ['in', 'select', 'header', [['header', 'auth.header'], ['query', 'auth.queryParams']]]],
  bearer: [['token', 'password', '']],
  jwt: [['addTokenTo', 'select', 'header', [['header', 'auth.header'], ['queryParam', 'auth.queryParams']]], ['algorithm', 'select', 'HS256', ALGS_JWT.map((a) => [a, a])],
    ['secret', 'password', '', null, { algorithm: ['HS256', 'HS384', 'HS512'] }], ['isSecretBase64Encoded', 'bool', false, null, { algorithm: ['HS256', 'HS384', 'HS512'] }],
    ['privateKey', 'area', '', null, { algorithm: ALGS_JWT.filter((a) => !a.startsWith('HS')) }],
    ['payload', 'area', '{\n  "sub": "1234567890",\n  "name": "John Doe",\n  "iat": 1516239022\n}'], ['headerPrefix', 'text', 'Bearer', null, { addTokenTo: ['header'] }], ['queryParamKey', 'text', 'token', null, { addTokenTo: ['queryParam'] }], ['header', 'area', '{}']],
  basic: [['username', 'text', ''], ['password', 'password', '']],
  digest: [['username', 'text', ''], ['password', 'password', ''], ['disableRetryRequest', 'bool', false], ['realm', 'text', ''], ['nonce', 'text', ''], ['algorithm', 'select', 'MD5', [['MD5', 'MD5'], ['MD5-sess', 'MD5-sess'], ['SHA-256', 'SHA-256'], ['SHA-256-sess', 'SHA-256-sess'], ['SHA-512-256', 'SHA-512-256'], ['SHA-512-256-sess', 'SHA-512-256-sess']]],
    ['qop', 'text', ''], ['nonceCount', 'text', ''], ['clientNonce', 'text', ''], ['opaque', 'text', '']],
  oauth1: [['addParamsToHeader', 'select', 'header', [['header', 'auth.header'], ['body', 'auth.bodyOrUrl']]], ['signatureMethod', 'select', 'HMAC-SHA1', ['HMAC-SHA1', 'HMAC-SHA256', 'HMAC-SHA512', 'RSA-SHA1', 'RSA-SHA256', 'RSA-SHA512', 'PLAINTEXT'].map((a) => [a, a])],
    ['consumerKey', 'text', ''], ['consumerSecret', 'password', '', null, { signatureMethod: ['HMAC-SHA1', 'HMAC-SHA256', 'HMAC-SHA512', 'PLAINTEXT'] }], ['privateKey', 'area', '', null, { signatureMethod: ['RSA-SHA1', 'RSA-SHA256', 'RSA-SHA512'] }],
    ['token', 'text', ''], ['tokenSecret', 'password', ''], ['callback', 'text', ''], ['verifier', 'text', ''], ['timestamp', 'text', ''], ['nonce', 'text', ''], ['version', 'text', '1.0'], ['realm', 'text', ''],
    ['includeBodyHash', 'bool', false], ['addEmptyParamsToSign', 'bool', false]],
  oauth2: [['addTokenTo', 'select', 'header', [['header', 'auth.header'], ['queryParams', 'auth.queryParams']]], ['accessToken', 'password', ''], ['headerPrefix', 'text', 'Bearer', null, { addTokenTo: ['header'] }],
    ['_section', 'section', 'auth.oauth2.new'], ['tokenName', 'text', 'Token'], ['grant_type', 'select', 'authorization_code', [['authorization_code', 'auth.grant.code'], ['authorization_code_with_pkce', 'auth.grant.pkce'], ['implicit', 'auth.grant.implicit'], ['password_credentials', 'auth.grant.password'], ['client_credentials', 'auth.grant.client']]],
    ['useBrowser', 'bool', false, null, { grant_type: ['authorization_code', 'authorization_code_with_pkce', 'implicit'] }], ['redirect_uri', 'text', 'https://oauth.pstmn.io/v1/callback', null, { grant_type: ['authorization_code', 'authorization_code_with_pkce', 'implicit'] }],
    ['authUrl', 'text', '', null, { grant_type: ['authorization_code', 'authorization_code_with_pkce', 'implicit'] }], ['accessTokenUrl', 'text', '', null, { grant_type: ['authorization_code', 'authorization_code_with_pkce', 'password_credentials', 'client_credentials'] }],
    ['clientId', 'text', ''], ['clientSecret', 'password', '', null, { grant_type: ['authorization_code', 'authorization_code_with_pkce', 'password_credentials', 'client_credentials'] }],
    ['username', 'text', '', null, { grant_type: ['password_credentials'] }], ['password', 'password', '', null, { grant_type: ['password_credentials'] }],
    ['challengeAlgorithm', 'select', 'S256', [['S256', 'SHA-256'], ['plain', 'Plain']], { grant_type: ['authorization_code_with_pkce'] }], ['code_verifier', 'text', '', null, { grant_type: ['authorization_code_with_pkce'] }],
    ['scope', 'text', ''], ['state', 'text', ''], ['client_authentication', 'select', 'header', [['header', 'auth.clientHeader'], ['body', 'auth.clientBody']]],
    ['audience', 'text', ''], ['resource', 'text', ''], ['refreshTokenUrl', 'text', ''], ['autoRefresh', 'bool', true]],
  hawk: [['authId', 'text', ''], ['authKey', 'password', ''], ['algorithm', 'select', 'sha256', [['sha256', 'SHA256'], ['sha1', 'SHA1']]], ['user', 'text', ''], ['nonce', 'text', ''], ['extraData', 'text', ''], ['app', 'text', ''], ['delegation', 'text', ''], ['timestamp', 'text', ''], ['includePayloadHash', 'bool', false]],
  awsv4: [['addAuthDataToQuery', 'select', false, [[false, 'auth.header'], [true, 'auth.queryParams']]], ['accessKey', 'text', ''], ['secretKey', 'password', ''], ['region', 'text', 'us-east-1'], ['service', 'text', ''], ['sessionToken', 'password', ''], ['unsignedPayload', 'bool', false]],
  ntlm: [['username', 'text', ''], ['password', 'password', ''], ['domain', 'text', ''], ['workstation', 'text', ''], ['disableRetryRequest', 'bool', false]],
  edgegrid: [['accessToken', 'password', ''], ['clientToken', 'password', ''], ['clientSecret', 'password', ''], ['nonce', 'text', ''], ['timestamp', 'text', ''], ['baseURL', 'text', ''], ['headersToSign', 'text', ''], ['maxBody', 'number', 131072]],
  asap: [['alg', 'select', 'RS256', ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512'].map((a) => [a, a])], ['issuer', 'text', ''], ['subject', 'text', ''], ['audience', 'text', ''], ['kid', 'text', ''], ['privateKey', 'area', ''], ['claims', 'area', '{}'], ['expiry', 'text', '1h']],
};

export const AUTH_CHOICES = [
  ['noauth', 'auth.noauth'], ['basic', 'Basic Auth'], ['bearer', 'Bearer Token'], ['jwt', 'JWT Bearer'], ['digest', 'Digest Auth'], ['oauth1', 'OAuth 1.0'], ['oauth2', 'OAuth 2.0'],
  ['hawk', 'Hawk Authentication'], ['awsv4', 'AWS Signature'], ['ntlm', 'NTLM Authentication'], ['apikey', 'API Key'], ['edgegrid', 'Akamai EdgeGrid'], ['asap', 'ASAP (Atlassian)'],
].map(([id, label]) => ({ id, get label() { return label.includes('.') ? t(label) : label; } }));

export const authParamsOf = (auth) => Object.fromEntries((auth?.[auth?.type] ?? []).map((p) => [p.key, p.value]));
export function withParams(type, params) {
  return { type, [type]: Object.entries(params).map(([key, value]) => ({ key, value, type: typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'number' : 'string' })) };
}

/** The form of an auth object (`opts.tokens` = saved OAuth 2.0 tokens). */
export function authFormHtml(auth, opts = {}) {
  const fields = AUTH_FORMS[auth?.type] ?? [];
  if (auth?.type === 'noauth') return `<div class="empty-hint">${icon('unlock')}<span>${esc(t('auth.noauthBody'))}</span></div>`;
  const p = authParamsOf(auth);
  const value = (key, def) => (key in p ? p[key] : def);
  const visible = (when) => !when || Object.entries(when).every(([k, list]) => list.map(String).includes(String(value(k, (fields.find((f) => f[0] === k) ?? [])[2]))));
  const rows = fields.map(([key, type, def, options, when]) => {
    if (!visible(when)) return '';
    if (type === 'section') return `<h4 class="auth-section">${icon('token')}<span>${esc(t(def))}</span></h4>`;
    const v = value(key, def);
    const label = `<span class="row-label">${icon(`auth-${type}`)}<span>${esc(t(`authf.${auth.type}.${key}`, null, t(`authf.${key}`, null, key)))}</span></span>`;
    let control;
    if (type === 'select') control = `<select data-auth="${key}">${options.map(([val, l]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(String(l).includes('.') ? t(l) : l)}</option>`).join('')}</select>`;
    else if (type === 'bool') control = `<label class="switch"><input type="checkbox" data-auth="${key}" ${v === true || v === 'true' ? 'checked' : ''} /><span></span></label>`;
    else if (type === 'area') control = `<textarea data-auth="${key}" rows="${key === 'privateKey' ? 5 : 4}" spellcheck="false">${esc(typeof v === 'object' ? JSON.stringify(v, null, 2) : v)}</textarea>`;
    else control = `<input type="${type === 'password' ? 'password' : type === 'number' ? 'number' : 'text'}" data-auth="${key}" value="${esc(v)}" spellcheck="false" autocomplete="off" />${type === 'password' ? `<button class="icon-button" data-auth-act="reveal" data-value="${key}" title="${esc(t('kv.show'))}">${icon('eye')}</button>` : ''}`;
    return `<div class="row" data-auth-row="${key}">${label}<span class="row-control">${control}</span></div>`;
  }).join('');
  let extra = '';
  if (auth.type === 'oauth2') {
    const tokens = opts.tokens ?? [];
    extra = `<div class="auth-actions">
      <button class="button primary" data-auth-act="oauth2-get">${icon('token')}<span>${esc(t('auth.oauth2.get'))}</span></button>
      <button class="button" data-auth-act="oauth2-refresh" ${p.refreshToken ? '' : 'disabled'}>${icon('refresh')}<span>${esc(t('auth.oauth2.refresh'))}</span></button>
      <button class="button" data-auth-act="oauth2-manage">${icon('tokens')}<span>${esc(t('auth.oauth2.manage', { n: tokens.length }))}</span></button>
      ${tokens.length ? `<select data-auth-act-select="oauth2-use" aria-label="${esc(t('auth.oauth2.use'))}"><option value="">${esc(t('auth.oauth2.use'))}</option>${tokens.map((tk) => `<option value="${esc(tk.id)}">${esc(`${tk.name} · ${tk.expiresAt ? new Date(tk.expiresAt).toLocaleString(locale()) : t('auth.oauth2.noExpiry')}`)}</option>`).join('')}</select>` : ''}
      </div>`;
  }
  if (auth.type === 'jwt') extra = `<div class="auth-actions"><button class="button" data-auth-act="jwt-preview">${icon('eye')}<span>${esc(t('auth.jwt.preview'))}</span></button></div>`;
  return `<div class="auth-rows">${rows}</div>${extra}`;
}

/** Reads the form back into an auth object (keeps keys the form does not show). */
export function readAuthForm(auth, form) {
  if (!auth || !form) return auth;
  const fields = AUTH_FORMS[auth.type] ?? [];
  const p = authParamsOf(auth);
  for (const el of form.querySelectorAll('[data-auth]')) {
    const key = el.dataset.auth;
    const def = fields.find((f) => f[0] === key);
    if (el.type === 'checkbox') p[key] = el.checked;
    else if (def?.[1] === 'select' && (el.value === 'true' || el.value === 'false')) p[key] = el.value === 'true';
    else if (def?.[1] === 'number') p[key] = Number(el.value) || 0;
    else p[key] = el.value;
  }
  return withParams(auth.type, p);
}
