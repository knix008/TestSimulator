// AWS Signature Version 4 (header signing and query-string presigning).
import CryptoJS from 'crypto-js';
import { hashHex, hmac, wordArray, hex } from './hash.js';

const rfc3986 = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

export function amzDate(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function canonicalPath(pathname, service) {
  const s3 = service === 's3';
  let segs = pathname.split('/');
  if (!s3) {
    // normalise . and .. (RFC 3986 §5.2.4), collapse empty segments
    const out = [];
    for (const seg of segs.slice(1)) {
      if (seg === '.' || seg === '') continue;
      if (seg === '..') out.pop(); else out.push(seg);
    }
    const trailing = pathname.length > 1 && pathname.endsWith('/') && out.length ? '/' : '';
    segs = ['', ...out];
    const once = segs.map((seg) => rfc3986(safeDecode(seg))).join('/') || '/';
    return (once === '' ? '/' : once) + trailing;
  }
  return segs.map((seg) => rfc3986(safeDecode(seg))).join('/') || '/';
}

function canonicalQuery(search) {
  const pairs = (search.startsWith('?') ? search.slice(1) : search).split('&').filter(Boolean).map((p) => {
    const i = p.indexOf('=');
    const k = i < 0 ? p : p.slice(0, i);
    const v = i < 0 ? '' : p.slice(i + 1);
    return [rfc3986(safeDecode(k.replace(/\+/g, '%20'))), rfc3986(safeDecode(v.replace(/\+/g, '%20')))];
  });
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return pairs.map(([k, v]) => `${k}=${v}`).join('&');
}

export function signingKey(secret, date, region, service) {
  const kDate = hmac('sha256', `AWS4${secret}`, date);
  const kRegion = CryptoJS.HmacSHA256(region, kDate);
  const kService = CryptoJS.HmacSHA256(service, kRegion);
  return CryptoJS.HmacSHA256('aws4_request', kService);
}

/**
 * Signs a request. p: { accessKey, secretKey, region, service, sessionToken?, addAuthDataToQuery?, unsignedPayload?, expires? (s, presign) }
 * req: { method, url, headers: {key,value}[], bodyText: string|null, now?: ms }
 * Returns { url, headers (new list), authorization?, canonicalRequest, stringToSign, signature }.
 */
export function awsV4Sign(p, { method, url, headers = [], bodyText = '', now = Date.now() }) {
  const region = p.region || 'us-east-1';
  const service = p.service || 'execute-api';
  const u = new URL(url);
  const out = headers.map((h) => ({ ...h }));
  const get = (k) => out.find((h) => h.key.toLowerCase() === k);
  const set = (k, v) => { const h = get(k.toLowerCase()); if (h) h.value = v; else out.push({ key: k, value: v }); };
  const existingDate = get('x-amz-date')?.value;
  const stamp = existingDate || amzDate(now);
  const date = stamp.slice(0, 8);
  const scope = `${date}/${region}/${service}/aws4_request`;
  const presign = Boolean(p.addAuthDataToQuery);
  const unsigned = presign || p.unsignedPayload;
  const payloadHash = unsigned ? 'UNSIGNED-PAYLOAD' : hashHex('sha256', bodyText ?? '');
  const host = u.host;

  if (!presign) {
    if (!existingDate) set('X-Amz-Date', stamp);
    if (p.sessionToken) set('X-Amz-Security-Token', p.sessionToken);
    if (service === 's3' || p.unsignedPayload) set('X-Amz-Content-Sha256', payloadHash);
  }
  // headers to sign: host + every header except a few transport ones
  const skip = new Set(['authorization', 'content-length', 'user-agent', 'expect', 'connection', 'x-amzn-trace-id']);
  const signed = new Map([['host', host]]);
  if (!presign) {
    for (const h of out) {
      const k = h.key.toLowerCase();
      if (skip.has(k) || k === 'host') continue;
      const v = String(h.value).trim().replace(/\s+/g, ' ');
      signed.set(k, signed.has(k) ? `${signed.get(k)},${v}` : v);
    }
  }
  const names = [...signed.keys()].sort();
  const signedHeaders = names.join(';');
  if (presign) {
    const add = [['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'], ['X-Amz-Credential', `${p.accessKey}/${scope}`], ['X-Amz-Date', stamp], ['X-Amz-Expires', String(p.expires || 86400)], ['X-Amz-SignedHeaders', signedHeaders]];
    if (p.sessionToken) add.push(['X-Amz-Security-Token', p.sessionToken]);
    for (const [k, v] of add) u.searchParams.delete(k);
    const extra = add.map(([k, v]) => `${rfc3986(k)}=${rfc3986(v)}`).join('&');
    u.search = u.search ? `${u.search.slice(1)}&${extra}` : extra;
  }
  const canonicalRequest = [
    method.toUpperCase(), canonicalPath(u.pathname, service), canonicalQuery(u.search),
    names.map((n) => `${n}:${signed.get(n)}\n`).join(''), signedHeaders, payloadHash,
  ].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', stamp, scope, hashHex('sha256', canonicalRequest)].join('\n');
  const signature = hex(CryptoJS.HmacSHA256(wordArray(stringToSign), signingKey(p.secretKey ?? '', date, region, service)));
  if (presign) {
    const finalUrl = `${u.origin}${u.pathname}?${u.search.slice(1)}&X-Amz-Signature=${signature}${u.hash}`;
    return { url: finalUrl, headers: out, canonicalRequest, stringToSign, signature };
  }
  const authorization = `AWS4-HMAC-SHA256 Credential=${p.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  set('Authorization', authorization);
  return { url, headers: out, authorization, canonicalRequest, stringToSign, signature };
}
