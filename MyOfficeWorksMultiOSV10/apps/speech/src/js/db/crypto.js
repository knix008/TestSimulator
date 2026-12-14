// Password protection of .myspeech files (File › Info › Protect Presentation), WebCrypto only, so the
// same code runs in the web build, the desktop page and Node (tests).
//
// Encrypted file:  "MSPENC1\0" | u32 LE headerLen | header JSON (UTF-8) | AES-256-GCM ciphertext
//   header = { v: 1, cipher: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iter, salt (base64, 16 B), iv (base64, 12 B) }
//   key    = PBKDF2-SHA256(password UTF-8, salt, iter) → 256 bits
//   plain  = the normal .myspeech zip; the magic + header are the GCM additional data (authenticated)
// A wrong password (or a changed byte anywhere) fails the GCM tag check → BadPassword.
//
// "Password to modify" is not encryption: the document stores { salt, hash, iter } of the password
// (PBKDF2-SHA256, 32 bytes) in doc.protection.modify; opening without it is read-only.

export const MAGIC = new Uint8Array([0x4d, 0x53, 0x50, 0x45, 0x4e, 0x43, 0x31, 0x00]); // MSPENC1\0
export const ITERATIONS = 250000;
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();

export class BadPassword extends Error { constructor() { super('bad password'); this.code = 'badPassword'; } }

const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function isEncrypted(bytes) {
  if (!bytes || bytes.length < MAGIC.length + 4) return false;
  for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC[i]) return false;
  return true;
}

async function deriveKey(password, salt, iter) {
  const base = await subtle().importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveKey', 'deriveBits']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptBytes(plain, password, { iterations = ITERATIONS } = {}) {
  if (!password) throw new Error('empty password');
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const header = enc.encode(JSON.stringify({ v: 1, cipher: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iter: iterations, salt: b64(salt), iv: b64(iv) }));
  const head = new Uint8Array(MAGIC.length + 4 + header.length);
  head.set(MAGIC, 0);
  new DataView(head.buffer).setUint32(MAGIC.length, header.length, true);
  head.set(header, MAGIC.length + 4);
  const key = await deriveKey(password, salt, iterations);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: head, tagLength: 128 }, key, plain));
  const out = new Uint8Array(head.length + ct.length);
  out.set(head, 0);
  out.set(ct, head.length);
  return out;
}

export function readHeader(bytes) {
  if (!isEncrypted(bytes)) throw new Error('not encrypted');
  const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(MAGIC.length, true);
  const end = MAGIC.length + 4 + len;
  if (end > bytes.length) throw new Error('damaged encrypted file');
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(MAGIC.length + 4, end)));
  if (header.v !== 1 || header.cipher !== 'AES-256-GCM' || header.kdf !== 'PBKDF2-SHA256') throw new Error(`unsupported encryption ${header.cipher}`);
  return { header, end };
}

export async function decryptBytes(bytes, password) {
  const { header, end } = readHeader(bytes);
  const key = await deriveKey(password, unb64(header.salt), header.iter);
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: unb64(header.iv), additionalData: bytes.subarray(0, end), tagLength: 128 }, key, bytes.subarray(end)));
  } catch { throw new BadPassword(); }
}

// ── password to modify ──
export async function hashPassword(password, { salt = null, iter = 200000 } = {}) {
  const s = salt ? unb64(salt) : globalThis.crypto.getRandomValues(new Uint8Array(16));
  const base = await subtle().importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: s, iterations: iter }, base, 256));
  return { salt: b64(s), hash: b64(bits), iter };
}
export async function verifyPassword(password, rec) {
  if (!rec?.hash) return false;
  const h = await hashPassword(password, { salt: rec.salt, iter: rec.iter || 200000 });
  // constant-time compare of the base64 text
  let d = h.hash.length ^ rec.hash.length;
  for (let i = 0; i < Math.min(h.hash.length, rec.hash.length); i++) d |= h.hash.charCodeAt(i) ^ rec.hash.charCodeAt(i);
  return d === 0;
}
