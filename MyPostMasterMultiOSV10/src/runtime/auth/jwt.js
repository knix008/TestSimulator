// JSON Web Token signing (JWS compact): HS/RS/PS/ES 256/384/512 through WebCrypto.
import { signBytes, b64url, b64urlText, b64ToBytes } from './hash.js';

export const JWT_ALGORITHMS = ['HS256', 'HS384', 'HS512', 'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512'];

function asObject(v, what) {
  if (v == null || v === '') return {};
  if (typeof v === 'object') return v;
  try {
    const o = JSON.parse(v);
    if (o && typeof o === 'object' && !Array.isArray(o)) return o;
  } catch (e) { throw new Error(`JWT ${what} is not valid JSON: ${e.message}`); }
  throw new Error(`JWT ${what} must be a JSON object`);
}

/**
 * Signs a JWT. opts: { algorithm, payload (object|JSON text), header (extra header fields, object|JSON text),
 * secret (HS*), isSecretBase64Encoded, privateKey (PEM, RS/PS/ES) }.
 */
export async function signJwt({ algorithm = 'HS256', payload = {}, header = {}, secret = '', isSecretBase64Encoded = false, privateKey = '' } = {}) {
  const alg = String(algorithm).toUpperCase();
  if (!JWT_ALGORITHMS.includes(alg)) throw new Error(`Unsupported JWT algorithm ${algorithm}`);
  const head = { alg, typ: 'JWT', ...asObject(header, 'header') };
  head.alg = alg;
  const body = asObject(payload, 'payload');
  const input = `${b64urlText(JSON.stringify(head))}.${b64urlText(JSON.stringify(body))}`;
  const key = alg.startsWith('HS') ? (isSecretBase64Encoded === true || isSecretBase64Encoded === 'true' ? b64ToBytes(secret) : String(secret ?? '')) : privateKey;
  const sig = await signBytes(alg, key, input);
  return `${input}.${b64url(sig)}`;
}

/** Decodes (without verifying) a compact JWT → { header, payload, signature }. */
export function decodeJwt(token) {
  const [h, p, s] = String(token).split('.');
  const dec = (x) => JSON.parse(new TextDecoder().decode(b64ToBytes(x)));
  return { header: dec(h), payload: dec(p), signature: s };
}
