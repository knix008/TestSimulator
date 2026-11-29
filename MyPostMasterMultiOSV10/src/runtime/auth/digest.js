// HTTP Digest authentication (RFC 2617 / RFC 7616): MD5, MD5-sess, SHA-256, SHA-256-sess, SHA-512-256(-sess);
// qop auth / auth-int; nc, cnonce; userhash.
import { hashHex, randomString } from './hash.js';

/** Parses `WWW-Authenticate: Digest realm="…", nonce="…", …` (the Digest challenge when several are given). */
export function parseWwwAuthenticate(header) {
  const text = Array.isArray(header) ? header.join(', ') : String(header ?? '');
  const at = text.search(/\bdigest\s/i);
  const s = at >= 0 ? text.slice(at).replace(/^digest\s+/i, '') : text;
  const out = {};
  const re = /([A-Za-z0-9_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s]*))\s*(?:,|$)/g;
  let m;
  while ((m = re.exec(s))) {
    const key = m[1].toLowerCase();
    if (out[key] !== undefined) break; // next challenge scheme
    out[key] = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : m[3];
    if (re.lastIndex >= s.length) break;
  }
  return out;
}

function hashFor(algorithm) {
  const a = String(algorithm || 'MD5').toUpperCase().replace(/-SESS$/, '');
  if (a === 'MD5') return 'md5';
  if (a === 'SHA-256') return 'sha256';
  if (a === 'SHA-512-256') return 'sha512-256';
  if (a === 'SHA-512') return 'sha512';
  throw new Error(`Unsupported digest algorithm ${algorithm}`);
}

/**
 * The `Authorization` header value for a digest challenge.
 * params: { username, password, realm?, nonce?, algorithm?, qop?, nonceCount?, clientNonce?, opaque?, userhash? }
 * (values from the challenge win over empty params; non-empty params override the challenge, as in Postman).
 * request: { method, uri /* path?query *\/, wwwAuthenticate?: string, body?: string }
 */
export function digestAuthorization(params = {}, { method = 'GET', uri = '/', wwwAuthenticate, body = '' } = {}) {
  const ch = wwwAuthenticate ? parseWwwAuthenticate(wwwAuthenticate) : {};
  const pick = (p, c) => (p !== undefined && p !== null && p !== '' ? String(p) : c);
  const realm = pick(params.realm, ch.realm) ?? '';
  const nonce = pick(params.nonce, ch.nonce) ?? '';
  const opaque = pick(params.opaque, ch.opaque);
  const algorithm = pick(params.algorithm, ch.algorithm) || 'MD5';
  const offered = ch.qop ? ch.qop.split(',').map((q) => q.trim().toLowerCase()).filter(Boolean) : [];
  let qop = params.qop ? String(params.qop).toLowerCase() : '';
  if (offered.length) qop = offered.includes(qop) ? qop : offered.includes('auth') ? 'auth' : offered[0];
  const H = (s) => hashHex(hashFor(algorithm), s);
  const nc = pick(params.nonceCount, '00000001').padStart(8, '0');
  const cnonce = pick(params.clientNonce, randomString(16, '0123456789abcdef'));
  const userhash = params.userhash === true || String(params.userhash ?? ch.userhash).toLowerCase() === 'true';
  const username = String(params.username ?? '');

  let ha1 = H(`${username}:${realm}:${params.password ?? ''}`);
  if (/-sess$/i.test(algorithm)) ha1 = H(`${ha1}:${nonce}:${cnonce}`);
  const ha2 = qop === 'auth-int' ? H(`${method}:${uri}:${H(body ?? '')}`) : H(`${method}:${uri}`);
  const response = qop ? H(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : H(`${ha1}:${nonce}:${ha2}`);

  const q = (v) => `"${String(v).replace(/(["\\])/g, '\\$1')}"`;
  const parts = [
    `username=${q(userhash ? H(`${username}:${realm}`) : username)}`,
    `realm=${q(realm)}`, `nonce=${q(nonce)}`, `uri=${q(uri)}`, `algorithm=${algorithm}`,
  ];
  if (qop) parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce=${q(cnonce)}`);
  parts.push(`response=${q(response)}`);
  if (opaque !== undefined && opaque !== '') parts.push(`opaque=${q(opaque)}`);
  if (userhash) parts.push('userhash=true');
  return `Digest ${parts.join(', ')}`;
}
