// Akamai EdgeGrid (EG1-HMAC-SHA256) request signing.
import { hmacB64, hashB64, randomString } from './hash.js';

/** yyyyMMddTHH:mm:ss+0000 */
export function edgegridTimestamp(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}+0000`;
}

/**
 * p: { clientToken, accessToken, clientSecret, nonce?, timestamp?, headersToSign? (comma list), maxBodySize? (bytes, 131072) }
 * req: { method, url, headers: {key,value}[], bodyText, now }
 * → { header, signature, dataToSign }
 */
export function edgegridAuthorization(p, { method, url, headers = [], bodyText = '', now = Date.now() }) {
  const u = new URL(url);
  const timestamp = p.timestamp || edgegridTimestamp(now);
  const nonce = p.nonce || globalThis.crypto?.randomUUID?.() || randomString(32);
  const authPrefix = `EG1-HMAC-SHA256 client_token=${p.clientToken ?? ''};access_token=${p.accessToken ?? ''};timestamp=${timestamp};nonce=${nonce};`;
  const names = String(p.headersToSign ?? '').split(/[,;\s]+/).filter(Boolean);
  const canon = names.map((n) => {
    const h = headers.find((x) => x.key.toLowerCase() === n.toLowerCase());
    return h ? `${n.toLowerCase()}:${String(h.value).trim().replace(/\s+/g, ' ')}` : null;
  }).filter(Boolean).join('\t');
  let contentHash = '';
  if (String(method).toUpperCase() === 'POST' && bodyText) {
    const max = Number(p.maxBodySize || 131072);
    const bytes = new TextEncoder().encode(bodyText);
    contentHash = hashB64('sha256', bytes.length > max ? bytes.slice(0, max) : bytes);
  }
  const dataToSign = [String(method).toUpperCase(), u.protocol.replace(':', ''), u.host, u.pathname + u.search, canon, contentHash, authPrefix].join('\t');
  const signingKey = hmacB64('sha256', p.clientSecret ?? '', timestamp);
  const signature = hmacB64('sha256', signingKey, dataToSign);
  return { header: `${authPrefix}signature=${signature}`, signature, dataToSign };
}
