// Hash, HMAC and signature helpers for the auth signers: synchronous digests through crypto-js (MD5 is not in
// WebCrypto), asymmetric signatures through WebCrypto (globalThis.crypto.subtle — Node 22 and the browser).
import CryptoJS from 'crypto-js';

const te = new TextEncoder();

// SHA-512/256 (FIPS 180-4): SHA-512 with its own initial hash value, truncated to 256 bits.
const X64 = CryptoJS.x64.Word;
const SHA512_256 = CryptoJS.algo.SHA512.extend({
  _doReset() {
    this._hash = new CryptoJS.x64.WordArray.init([
      X64.create(0x22312194, 0xfc2bf72c), X64.create(0x9f555fa3, 0xc84c64c2),
      X64.create(0x2393b86b, 0x6f53b151), X64.create(0x96387719, 0x5940eabd),
      X64.create(0x96283ee2, 0xa88effe3), X64.create(0xbe5e1e25, 0x53863992),
      X64.create(0x2b0199fc, 0x2c85b8aa), X64.create(0x0eb72ddc, 0x81c52ca2),
    ]);
  },
  _doFinalize() {
    const hash = CryptoJS.algo.SHA512._doFinalize.call(this);
    hash.sigBytes -= 32;
    return hash;
  },
});

const ALGOS = {
  md5: CryptoJS.algo.MD5, sha1: CryptoJS.algo.SHA1, sha224: CryptoJS.algo.SHA224, sha256: CryptoJS.algo.SHA256,
  sha384: CryptoJS.algo.SHA384, sha512: CryptoJS.algo.SHA512, 'sha512-256': SHA512_256,
};
const algoOf = (name) => {
  const a = ALGOS[String(name).toLowerCase().replace(/^sha-/, 'sha').replace(/_/g, '-')];
  if (!a) throw new Error(`Unsupported hash ${name}`);
  return a;
};

/** Text (UTF-8) or Uint8Array → crypto-js WordArray. */
export function wordArray(data) {
  if (data && typeof data === 'object' && 'sigBytes' in data) return data;
  const bytes = data instanceof Uint8Array ? data : te.encode(String(data ?? ''));
  const words = [];
  for (let i = 0; i < bytes.length; i++) words[i >>> 2] |= bytes[i] << (24 - (i % 4) * 8);
  return CryptoJS.lib.WordArray.create(words, bytes.length);
}

export function digest(alg, data) { return algoOf(alg).create().finalize(wordArray(data)); }
export function hmac(alg, key, data) { return CryptoJS.algo.HMAC.create(algoOf(alg), wordArray(key)).finalize(wordArray(data)); }
export const hex = (wa) => wa.toString(CryptoJS.enc.Hex);
export const b64 = (wa) => wa.toString(CryptoJS.enc.Base64);
export const hashHex = (alg, data) => hex(digest(alg, data));
export const hashB64 = (alg, data) => b64(digest(alg, data));
export const hmacHex = (alg, key, data) => hex(hmac(alg, key, data));
export const hmacB64 = (alg, key, data) => b64(hmac(alg, key, data));

export function wordArrayToBytes(wa) {
  const out = new Uint8Array(wa.sigBytes);
  for (let i = 0; i < wa.sigBytes; i++) out[i] = (wa.words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
  return out;
}

// ───────────────────────── base64 / base64url on bytes
export function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
export function b64ToBytes(b64s) {
  const s = atob(String(b64s).replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '') + '==='.slice((String(b64s).replace(/\s+/g, '').length + 3) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
export const b64url = (bytes) => bytesToB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const b64urlText = (text) => b64url(te.encode(text));
export const utf8 = (s) => te.encode(String(s ?? ''));
export const utf8ToB64 = (s) => bytesToB64(te.encode(String(s ?? '')));

export function randomString(n, set = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789') {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => set[b % set.length]).join('');
}

// ───────────────────────── PEM / DER (PKCS#1 and SEC1 keys are wrapped into PKCS#8 for WebCrypto)
function derLen(n) {
  if (n < 0x80) return [n];
  const out = [];
  while (n) { out.unshift(n & 0xff); n >>= 8; }
  return [0x80 | out.length, ...out];
}
const der = (tag, content) => Uint8Array.from([tag, ...derLen(content.length), ...content]);
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const OID_RSA = Uint8Array.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]);
const OID_EC = Uint8Array.from([0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01]);
const CURVE_OIDS = { '2a8648ce3d030107': 'P-256', '2b81040022': 'P-384', '2b81040023': 'P-521' };

function readTLV(bytes, at) {
  const tag = bytes[at];
  let len = bytes[at + 1];
  let off = at + 2;
  if (len & 0x80) { const n = len & 0x7f; len = 0; for (let i = 0; i < n; i++) len = len * 256 + bytes[off + i]; off += n; }
  return { tag, start: off, end: off + len };
}

export function pemToDer(pem) {
  const m = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/.exec(String(pem));
  if (!m) {
    const body = String(pem).replace(/\s+/g, '');
    if (/^[A-Za-z0-9+/=_-]+$/.test(body) && body.length > 40) return { label: 'PRIVATE KEY', der: b64ToBytes(body) };
    throw new Error('Not a PEM key (expected -----BEGIN … KEY-----)');
  }
  return { label: m[1], der: b64ToBytes(m[2].replace(/[^A-Za-z0-9+/=]/g, '')) };
}

function sec1Curve(derBytes) {
  // ECPrivateKey ::= SEQUENCE { version, privateKey OCTET STRING, [0] parameters OID, [1] publicKey }
  const seq = readTLV(derBytes, 0);
  let at = seq.start;
  while (at < seq.end) {
    const t = readTLV(derBytes, at);
    if (t.tag === 0xa0) {
      const oid = readTLV(derBytes, t.start);
      const hexOid = Array.from(derBytes.slice(oid.start, oid.end), (b) => b.toString(16).padStart(2, '0')).join('');
      return { curve: CURVE_OIDS[hexOid], oidBytes: derBytes.slice(t.start, oid.end) };
    }
    at = t.end;
  }
  return { curve: 'P-256', oidBytes: Uint8Array.from([0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07]) };
}

/** Curve of a PKCS#8 EC key (P-256/384/521) or null. */
function pkcs8Curve(derBytes) {
  const seq = readTLV(derBytes, 0);
  const ver = readTLV(derBytes, seq.start);
  const alg = readTLV(derBytes, ver.end);
  const oid1 = readTLV(derBytes, alg.start);
  if (oid1.end >= alg.end) return null;
  const oid2 = readTLV(derBytes, oid1.end);
  const hexOid = Array.from(derBytes.slice(oid2.start, oid2.end), (b) => b.toString(16).padStart(2, '0')).join('');
  return CURVE_OIDS[hexOid] ?? null;
}

/** PEM (PKCS#8, PKCS#1 "RSA PRIVATE KEY" or SEC1 "EC PRIVATE KEY") → { pkcs8: Uint8Array, kind: 'rsa'|'ec', curve? }. */
export function privateKeyPkcs8(pem) {
  const { label, der: d } = pemToDer(pem);
  if (label === 'RSA PRIVATE KEY') {
    const algId = der(0x30, concat(OID_RSA, Uint8Array.from([0x05, 0x00])));
    return { kind: 'rsa', pkcs8: der(0x30, concat(Uint8Array.from([0x02, 0x01, 0x00]), algId, der(0x04, d))) };
  }
  if (label === 'EC PRIVATE KEY') {
    const { curve, oidBytes } = sec1Curve(d);
    const algId = der(0x30, concat(OID_EC, oidBytes));
    return { kind: 'ec', curve, pkcs8: der(0x30, concat(Uint8Array.from([0x02, 0x01, 0x00]), algId, der(0x04, d))) };
  }
  const curve = (() => { try { return pkcs8Curve(d); } catch { return null; } })();
  return curve ? { kind: 'ec', curve, pkcs8: d } : { kind: 'rsa', pkcs8: d };
}

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto (crypto.subtle) is not available');
  return s;
};

/**
 * Signs `data` (string or bytes) with a PEM private key or an HMAC secret.
 * alg: JOSE name (HS256 RS256 PS256 ES256 … 512) or 'RS1' (RSASSA-PKCS1-v1_5 + SHA-1, OAuth 1 RSA-SHA1).
 * Returns the signature bytes (ECDSA as raw r‖s, as JWS wants).
 */
export async function signBytes(alg, key, data) {
  const bytes = typeof data === 'string' ? te.encode(data) : data;
  const kind = alg.slice(0, 2).toUpperCase();
  const bits = alg.slice(2);
  const hash = bits === '1' ? 'SHA-1' : `SHA-${bits}`;
  if (kind === 'HS') {
    const raw = key instanceof Uint8Array ? key : te.encode(String(key ?? ''));
    return wordArrayToBytes(hmac(`sha${bits}`, raw, bytes));
  }
  const pk = privateKeyPkcs8(key);
  if (kind === 'RS' || kind === 'PS') {
    const name = kind === 'RS' ? 'RSASSA-PKCS1-v1_5' : 'RSA-PSS';
    const k = await subtle().importKey('pkcs8', pk.pkcs8, { name, hash }, false, ['sign']);
    return new Uint8Array(await subtle().sign(kind === 'RS' ? name : { name, saltLength: Number(bits) / 8 }, k, bytes));
  }
  if (kind === 'ES') {
    const namedCurve = { 256: 'P-256', 384: 'P-384', 512: 'P-521' }[bits];
    const k = await subtle().importKey('pkcs8', pk.pkcs8, { name: 'ECDSA', namedCurve: pk.curve || namedCurve }, false, ['sign']);
    return new Uint8Array(await subtle().sign({ name: 'ECDSA', hash }, k, bytes));
  }
  throw new Error(`Unsupported signature algorithm ${alg}`);
}
