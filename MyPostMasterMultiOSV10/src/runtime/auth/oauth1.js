// OAuth 1.0a request signing (RFC 5849): HMAC-SHA1/256/512, RSA-SHA1/256/512, PLAINTEXT.
import { hmacB64, hashB64, signBytes, bytesToB64, randomString } from './hash.js';

/** RFC 3986 percent-encoding (RFC 5849 §3.6). */
export const oauthEncode = (s) => encodeURIComponent(String(s ?? '')).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const decode = (s) => { try { return decodeURIComponent(String(s).replace(/\+/g, ' ')); } catch { return String(s); } };

function parseQuery(qs) {
  if (!qs) return [];
  return qs.split('&').filter(Boolean).map((p) => {
    const i = p.indexOf('=');
    return i < 0 ? [decode(p), ''] : [decode(p.slice(0, i)), decode(p.slice(i + 1))];
  });
}

/** Base string URI (§3.4.1.2): scheme and host lowercase, default port dropped, no query/fragment. */
export function baseStringUri(url) {
  const u = new URL(url);
  const port = u.port && !((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) ? `:${u.port}` : '';
  return `${u.protocol.toLowerCase()}//${u.hostname.toLowerCase()}${port}${u.pathname || '/'}`;
}

/**
 * Signature base string (§3.4.1). `params` = [[name, value]] — oauth_* params (without oauth_signature) plus any
 * form-body params; the URL's query is added here.
 */
export function oauth1BaseString(method, url, params) {
  const q = new URL(url).search.slice(1);
  const all = [...parseQuery(q), ...params].map(([k, v]) => [oauthEncode(k), oauthEncode(v)]);
  all.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const norm = all.map(([k, v]) => `${k}=${v}`).join('&');
  return `${String(method).toUpperCase()}&${oauthEncode(baseStringUri(url))}&${oauthEncode(norm)}`;
}

/** Signature for a base string. method: HMAC-SHA1 | HMAC-SHA256 | HMAC-SHA512 | RSA-SHA1 | RSA-SHA256 | RSA-SHA512 | PLAINTEXT. */
export async function oauth1Signature(signatureMethod, baseString, { consumerSecret = '', tokenSecret = '', privateKey = '' } = {}) {
  const key = `${oauthEncode(consumerSecret)}&${oauthEncode(tokenSecret)}`;
  const m = String(signatureMethod || 'HMAC-SHA1').toUpperCase();
  if (m === 'PLAINTEXT') return key;
  const hm = /^HMAC-SHA(1|256|512)$/.exec(m);
  if (hm) return hmacB64(`sha${hm[1]}`, key, baseString);
  const rm = /^RSA-SHA(1|256|512)$/.exec(m);
  if (rm) return bytesToB64(await signBytes(`RS${rm[1]}`, privateKey, baseString));
  throw new Error(`Unsupported OAuth 1.0 signature method ${signatureMethod}`);
}

/**
 * Computes the OAuth 1.0a parameters for a request and returns { oauthParams: [[k, v]] (incl. oauth_signature),
 * header: 'OAuth …', baseString }.
 * p: { consumerKey, consumerSecret, token, tokenSecret, signatureMethod, timestamp, nonce, version, realm,
 *      callback, verifier, privateKey, includeBodyHash, addEmptyParamsToSign, disableHeaderEncoding }
 * req: { method, url, formParams?: [[k, v]] (urlencoded body, signed), bodyText?: string|null (for oauth_body_hash) }
 */
export async function oauth1Sign(p, { method, url, formParams = [], bodyText = null, now = Date.now() }) {
  const sm = String(p.signatureMethod || 'HMAC-SHA1').toUpperCase();
  const params = [
    ['oauth_consumer_key', p.consumerKey ?? ''],
    ['oauth_token', p.token ?? ''],
    ['oauth_signature_method', sm],
    ['oauth_timestamp', p.timestamp ? String(p.timestamp) : String(Math.floor(now / 1000))],
    ['oauth_nonce', p.nonce ? String(p.nonce) : randomString(11)],
    ['oauth_version', p.version ?? '1.0'],
    ['oauth_callback', p.callback ?? ''],
    ['oauth_verifier', p.verifier ?? ''],
  ];
  if (p.includeBodyHash && bodyText !== null && !formParams.length) {
    const h = sm.endsWith('512') ? 'sha512' : sm.endsWith('256') ? 'sha256' : 'sha1';
    params.push(['oauth_body_hash', hashB64(h, bodyText ?? '')]);
  }
  const keep = params.filter(([k, v]) => v !== '' || (p.addEmptyParamsToSign && (k === 'oauth_token' || k === 'oauth_version')));
  const baseString = oauth1BaseString(method, url, [...keep, ...formParams]);
  const signature = await oauth1Signature(sm, baseString, p);
  const oauthParams = [...keep, ['oauth_signature', signature]];
  const enc = p.disableHeaderEncoding ? String : oauthEncode;
  const head = [];
  if (p.realm) head.push(`realm="${p.realm}"`);
  for (const [k, v] of oauthParams) head.push(`${k}="${enc(v)}"`);
  return { oauthParams, header: `OAuth ${head.join(',')}`, baseString, signature };
}
