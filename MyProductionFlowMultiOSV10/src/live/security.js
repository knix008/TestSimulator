// The security of an OPC UA connection: certificates, signing and encryption of the
// messages (WebCrypto does the arithmetic). Policies: Basic256Sha256,
// Aes128_Sha256_RsaOaep and Aes256_Sha256_RsaPss. The older SHA-1 policies are left out
// on purpose. No DOM, no network.
const POLICY = 'http://opcfoundation.org/UA/SecurityPolicy#';
export const POLICY_NONE = `${POLICY}None`;
const OAEP1 = { hash: 'SHA-1', overhead: 42, uri: 'http://www.w3.org/2001/04/xmlenc#rsa-oaep' };
const OAEP256 = { hash: 'SHA-256', overhead: 66, uri: 'http://opcfoundation.org/UA/security/rsa-oaep-sha2-256' };
const PKCS1 = { name: 'RSASSA-PKCS1-v1_5', uri: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256' };
const PSS = { name: 'RSA-PSS', saltLength: 32, uri: 'http://opcfoundation.org/UA/security/rsa-pss-sha2-256' };
/** What this app speaks, the strongest first. */
export const POLICIES = new Map([
  [`${POLICY}Aes256_Sha256_RsaPss`, { oaep: OAEP256, sign: PSS, aes: 32 }],
  [`${POLICY}Basic256Sha256`, { oaep: OAEP1, sign: PKCS1, aes: 32 }],
  [`${POLICY}Aes128_Sha256_RsaOaep`, { oaep: OAEP1, sign: PKCS1, aes: 16 }],
]);
export const MODES = { none: 1, sign: 2, encrypt: 3 };
const RANK = [...POLICIES.keys()];

const subtle = () => { const s = globalThis.crypto?.subtle; if (!s) throw new Error('live.noCrypto'); return s; };
const utf8 = new TextEncoder();
export const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
export const same = (a, b) => a?.length === b?.length && a.every((x, i) => x === b[i]);
const digest = async (hash, bytes) => new Uint8Array(await subtle().digest(hash, bytes));
/** SHA-256 of a certificate, as people compare it: "AB:12:…". */
export const fingerprint = async (cert) => [...await digest('SHA-256', cert)].map((x) => x.toString(16).padStart(2, '0')).join(':').toUpperCase();
export const thumbprint = (cert) => digest('SHA-1', cert);
export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

/** The strongest endpoint of a mode this app speaks, or null. */
export const chooseEndpoint = (endpoints, security) => endpoints.filter((e) => e.mode === MODES[security] && (security === 'none' || (POLICIES.has(e.policy) && e.cert?.length))).sort((a, b) => RANK.indexOf(a.policy) - RANK.indexOf(b.policy))[0] ?? null;

// ── DER: reading and writing the few structures of a certificate
function der(bytes, at = 0) {
  let n = bytes[at + 1]; let from = at + 2;
  if (n & 128) { const k = n & 127; if (k < 1 || k > 4) throw new Error('live.badCertificate'); n = 0; for (let i = 0; i < k; i++) n = n * 256 + bytes[from++]; }
  if (n === undefined || !(from + n <= bytes.length)) throw new Error('live.badCertificate');
  return { tag: bytes[at], from, end: from + n, raw: bytes.subarray(at, from + n), body: bytes.subarray(from, from + n) };
}
const children = (body) => { const out = []; for (let at = 0; at < body.length;) { const x = der(body, at); out.push(x); at = x.end; } return out; };
const wrap = (tag, ...parts) => { const body = concat(...parts.map((p) => (Array.isArray(p) ? new Uint8Array(p) : p))); const n = body.length; return concat(new Uint8Array(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body); };
const seq = (...p) => wrap(0x30, ...p);
const oid = (...list) => wrap(6, [list[0] * 40 + list[1], ...list.slice(2).flatMap((n) => { const out = [n & 127]; for (let v = n >> 7; v; v >>= 7) out.unshift((v & 127) | 128); return out; })]);

function when({ tag, body }) {
  const s = new TextDecoder().decode(body); const y = tag === 0x17 ? (Number(s.slice(0, 2)) >= 50 ? 1900 : 2000) + Number(s.slice(0, 2)) : Number(s.slice(0, 4)); const r = s.slice(tag === 0x17 ? 2 : 4);
  return Date.UTC(y, Number(r.slice(0, 2)) - 1, Number(r.slice(2, 4)), Number(r.slice(4, 6)), Number(r.slice(6, 8)), Number(r.slice(8, 10)) || 0);
}
/** { der, subject, from, until, spki, size } of a certificate; of a chain, its first one. `size` = bytes of the RSA key, 0 for other keys. */
export function readCertificate(bytes) {
  const whole = der(bytes); if (whole.tag !== 0x30) throw new Error('live.badCertificate');
  const tbs = children(children(whole.body)[0].body); if (tbs[0].tag === 0xa0) tbs.shift();
  const [, , , validity, subject, key] = tbs; if (!key) throw new Error('live.badCertificate');
  const names = children(subject.body).flatMap((set) => children(set.body)).map((x) => children(x.body)).filter((x) => x.length === 2);
  const name = (last) => names.find(([id]) => same(id.body, [0x55, 4, last]))?.[1].body;
  const title = name(3) ?? name(10); const [from, until] = children(validity.body).map(when);
  const [algorithm, bits] = children(key.body); let size = 0;
  if (same(children(algorithm.body)[0].body, [0x2a, 0x86, 0x48, 0x86, 0xf7, 13, 1, 1, 1])) { const n = children(der(bits.body, 1).body)[0].body; size = n.length - (n[0] === 0 ? 1 : 0); }
  return { der: whole.raw, subject: title ? new TextDecoder().decode(title) : '', from, until, spki: key.raw, size };
}

/** A new certificate of this app with its keys: { uri, der, until, keys }. The private keys cannot be read out again. */
export async function createIdentity(uri = `urn:myproductionflow:client:${[...randomBytes(6)].map((x) => x.toString(16).padStart(2, '0')).join('')}`, { years = 10 } = {}) {
  const s = subtle(); const RSA = { name: PKCS1.name, hash: 'SHA-256' };
  const pair = await s.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
  const spki = new Uint8Array(await s.exportKey('spki', pair.publicKey)); const pkcs8 = await s.exportKey('pkcs8', pair.privateKey);
  const algorithm = seq(oid(1, 2, 840, 113549, 1, 1, 11), [5, 0]);
  const name = seq(wrap(0x31, seq(oid(2, 5, 4, 3), wrap(12, utf8.encode('MyProductionFlow')))));
  const start = Date.now() - 86400000; const until = start + years * 365.25 * 86400000;
  const time = (ms) => { const d = new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14); return Number(d.slice(0, 4)) < 2050 ? wrap(0x17, utf8.encode(`${d.slice(2)}Z`)) : wrap(0x18, utf8.encode(`${d}Z`)); };
  const id = await digest('SHA-1', children(der(spki).body)[1].body.subarray(1)); const YES = [1, 1, 255];
  const extension = (code, body, ...critical) => seq(oid(2, 5, 29, code), ...critical, wrap(4, body));
  const serial = randomBytes(16); serial[0] = (serial[0] & 127) | 64;
  const tbs = seq(wrap(0xa0, wrap(2, [2])), wrap(2, serial), algorithm, name, seq(time(start), time(until)), name, spki, wrap(0xa3, seq(
    extension(19, seq(), YES), extension(15, wrap(3, [2, 0xf4]), YES), extension(37, seq(oid(1, 3, 6, 1, 5, 5, 7, 3, 2), oid(1, 3, 6, 1, 5, 5, 7, 3, 1))),
    extension(17, seq(wrap(0x86, utf8.encode(uri)), wrap(0x82, utf8.encode('localhost')))), extension(14, wrap(4, id)), extension(35, seq(wrap(0x80, id))))));
  const signature = new Uint8Array(await s.sign(PKCS1.name, pair.privateKey, tbs));
  const key = (algorithmName, hash, use) => s.importKey('pkcs8', pkcs8, { name: algorithmName, hash }, false, [use]);
  return { uri, der: seq(tbs, algorithm, wrap(3, [0], signature)), until, size: 256, keys: { [PKCS1.name]: await key(PKCS1.name, 'SHA-256', 'sign'), [PSS.name]: await key(PSS.name, 'SHA-256', 'sign'), 'SHA-1': await key('RSA-OAEP', 'SHA-1', 'decrypt'), 'SHA-256': await key('RSA-OAEP', 'SHA-256', 'decrypt') } };
}

// ── the arithmetic of a policy
const publicKey = async (cert, name, hash, use) => { if (cert.size < 128) throw new Error('live.badCertificate'); return subtle().importKey('spki', cert.spki, { name, hash }, false, [use]); };
export async function rsaEncrypt(policy, cert, plain) {
  const key = await publicKey(cert, 'RSA-OAEP', policy.oaep.hash, 'encrypt'); const step = cert.size - policy.oaep.overhead; const out = [];
  for (let at = 0; at < plain.length; at += step) out.push(new Uint8Array(await subtle().encrypt('RSA-OAEP', key, plain.subarray(at, at + step))));
  return concat(...out);
}
async function rsaDecrypt(policy, identity, data) {
  if (!data.length || data.length % identity.size) throw new Error('live.badSignature');
  const out = [];
  for (let at = 0; at < data.length; at += identity.size) out.push(new Uint8Array(await subtle().decrypt('RSA-OAEP', identity.keys[policy.oaep.hash], data.subarray(at, at + identity.size))));
  return concat(...out);
}
export const rsaSign = async (policy, identity, data) => new Uint8Array(await subtle().sign(policy.sign, identity.keys[policy.sign.name], data));
export const rsaVerify = async (policy, cert, signature, data) => subtle().verify(policy.sign, await publicKey(cert, policy.sign.name, 'SHA-256', 'verify'), signature, data);

const hmacKey = (raw, use) => subtle().importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, [use]);
/** P_SHA256 of the TLS standard: key material from two secrets. */
export async function derive(secret, seed, length) {
  const key = await hmacKey(secret, 'sign'); const mac = async (x) => new Uint8Array(await subtle().sign('HMAC', key, x));
  let a = seed; let out = new Uint8Array(0);
  while (out.length < length) { a = await mac(a); out = concat(out, await mac(concat(a, seed))); }
  return out.subarray(0, length);
}
/** The keys of one direction: they come from both sides' random numbers. */
export async function directionKeys(policy, secret, seed, use) {
  const all = await derive(secret, seed, 32 + policy.aes + 16);
  return { mac: await hmacKey(all.subarray(0, 32), use === 'send' ? 'sign' : 'verify'), aes: await subtle().importKey('raw', all.subarray(32, 32 + policy.aes), 'AES-CBC', false, ['encrypt', 'decrypt']), iv: all.slice(32 + policy.aes) };
}

// ── chunks. `head` is what stays readable in front (without the 8 bytes of type and size), `body` starts at the sequence number.
const start = (kind, size) => { const out = concat(utf8.encode(`${kind}F`), new Uint8Array(4)); new DataView(out.buffer).setUint32(4, size, true); return out; };
const padding = (length, block, extra) => { const p = (block - ((length + 1 + (extra ? 1 : 0)) % block)) % block; const out = new Uint8Array(1 + p + (extra ? 1 : 0)).fill(p & 255); if (extra) out[p + 1] = p >> 8; return out; };
function unpad(plain, signature, extra) {
  const end = plain.length - signature; const p = extra ? plain[end - 1] * 256 + plain[end - 2] : plain[end - 1]; const n = end - 1 - p - (extra ? 1 : 0);
  if (!(n >= 8)) throw new Error('live.badSignature');
  return plain.subarray(0, n);
}

/** OPN: signed with our key, encrypted for the server. */
export async function sealOpen(policy, identity, cert, head, body) {
  const block = cert.size - policy.oaep.overhead; const plain = concat(body, padding(body.length + identity.size, block, cert.size > 256));
  const first = start('OPN', 8 + head.length + ((plain.length + identity.size) / block) * cert.size);
  return concat(first, head, await rsaEncrypt(policy, cert, concat(plain, await rsaSign(policy, identity, concat(first, head, plain)))));
}
export async function unsealOpen(policy, identity, cert, packet, headLength) {
  const at = 8 + headLength; let plain;
  try { plain = await rsaDecrypt(policy, identity, packet.subarray(at)); } catch { throw new Error('live.badSignature'); }
  const n = plain.length - cert.size;
  if (n < 8 || !await rsaVerify(policy, cert, plain.subarray(n), concat(packet.subarray(0, at), plain.subarray(0, n)))) throw new Error('live.badSignature');
  return unpad(plain, cert.size, identity.size > 256);
}
/** MSG and CLO: signed, and encrypted when the mode says so. */
export async function seal(kind, mode, keys, head, body) {
  const plain = mode === 3 ? concat(body, padding(body.length + 32, 16, false)) : body; const first = start(kind, 8 + head.length + plain.length + 32);
  const all = concat(plain, new Uint8Array(await subtle().sign('HMAC', keys.mac, concat(first, head, plain))));
  if (mode !== 3) return concat(first, head, all);
  // WebCrypto always adds a block of padding of its own: it is cut off again.
  return concat(first, head, new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: keys.iv }, keys.aes, all)).subarray(0, all.length));
}
export async function unseal(mode, keys, packet, headLength) {
  const at = 8 + headLength; let all = packet.subarray(at);
  if (mode === 3) {
    if (all.length < 48 || all.length % 16) throw new Error('live.badSignature');
    // … and wants to find it when it decrypts: the encryption of nothing, chained to the last block, is that padding.
    const tail = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: all.slice(-16) }, keys.aes, new Uint8Array(0)));
    all = new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv: keys.iv }, keys.aes, concat(all, tail)));
  }
  const n = all.length - 32;
  if (n < 8 || !await subtle().verify('HMAC', keys.mac, all.subarray(n), concat(packet.subarray(0, at), all.subarray(0, n)))) throw new Error('live.badSignature');
  return mode === 3 ? unpad(all, 32, false) : all.subarray(0, n);
}

// ── the app's own certificate, kept by the browser engine (its private keys cannot be read out)
const store = (mode, work) => new Promise((resolve, reject) => {
  const open = indexedDB.open('live-identity', 1); open.onupgradeneeded = () => open.result.createObjectStore('identity'); open.onerror = () => reject(open.error);
  open.onsuccess = () => { const db = open.result; const request = work(db.transaction('identity', mode).objectStore('identity')); request.onsuccess = () => { resolve(request.result); db.close(); }; request.onerror = () => { reject(request.error); db.close(); }; };
});
let mine = null;
/** The certificate of this app on this computer: made once, renewed a month before it ends. */
export function ownIdentity() {
  mine ??= (async () => {
    const old = await store('readonly', (s) => s.get('app')).catch(() => null);
    if (old?.keys && old.until > Date.now() + 30 * 86400000) return old;
    const made = await createIdentity(old?.uri); await store('readwrite', (s) => s.put(made, 'app')); return made;
  })().catch((error) => { mine = null; throw error; });
  return mine;
}
