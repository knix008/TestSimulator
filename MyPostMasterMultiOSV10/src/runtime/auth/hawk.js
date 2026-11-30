// Hawk HTTP authentication (https://github.com/mozilla/hawk), header scheme version 1.
import { hmacB64, hashB64, randomString } from './hash.js';

const alg = (a) => (String(a || 'sha256').toLowerCase().replace('-', '') === 'sha1' ? 'sha1' : 'sha256');

/** Payload hash: base64(H("hawk.1.payload\n<content-type>\n<payload>\n")). */
export function hawkPayloadHash(payload, contentType, algorithm = 'sha256') {
  const ct = String(contentType ?? '').split(';')[0].trim().toLowerCase();
  return hashB64(alg(algorithm), `hawk.1.payload\n${ct}\n${payload ?? ''}\n`);
}

export function hawkNormalized({ ts, nonce, method, resource, host, port, hash = '', ext = '', app, dlg }) {
  let s = `hawk.1.header\n${ts}\n${nonce}\n${String(method).toUpperCase()}\n${resource}\n${host.toLowerCase()}\n${port}\n${hash}\n${String(ext).replace(/\\/g, '\\\\').replace(/\n/g, '\\n')}\n`;
  if (app) s += `${app}\n${dlg || ''}\n`;
  return s;
}

/**
 * The `Authorization: Hawk …` header.
 * p: { authId, authKey, algorithm: 'sha1'|'sha256', user?, nonce?, extraData? (ext), app?, delegation? (dlg), timestamp?, includePayloadHash? }
 * req: { method, url, payload?: string|null, contentType?: string, now?: ms }
 */
export function hawkHeader(p, { method, url, payload = null, contentType = '', now = Date.now() }) {
  const u = new URL(url);
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  const ts = p.timestamp ? String(p.timestamp) : String(Math.floor(now / 1000));
  const nonce = p.nonce ? String(p.nonce) : randomString(6);
  const hash = p.includePayloadHash && payload !== null ? hawkPayloadHash(payload, contentType, p.algorithm) : '';
  const ext = p.extraData ?? p.ext ?? '';
  const app = p.app || '';
  const dlg = p.delegation ?? p.dlg ?? '';
  const mac = hmacB64(alg(p.algorithm), p.authKey ?? '', hawkNormalized({ ts, nonce, method, resource: u.pathname + u.search, host: u.hostname, port, hash, ext, app, dlg }));
  const esc = (v) => String(v).replace(/(["\\])/g, '\\$1');
  let h = `Hawk id="${esc(p.authId ?? '')}", ts="${ts}", nonce="${esc(nonce)}"`;
  if (hash) h += `, hash="${hash}"`;
  if (ext) h += `, ext="${esc(ext)}"`;
  h += `, mac="${mac}"`;
  if (app) { h += `, app="${esc(app)}"`; if (dlg) h += `, dlg="${esc(dlg)}"`; }
  return { header: h, mac, ts, nonce, hash };
}
