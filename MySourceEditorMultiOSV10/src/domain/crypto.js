// File encryption (UltraEdit "Encrypt file / Decrypt file"): AES-256-GCM with a key from the password through
// PBKDF2-HMAC-SHA-256 (310 000 rounds, a random 16-byte salt), a random 12-byte nonce. The file:
//   "MYSRCENC" (8) · version 1 (1) · rounds (4, big-endian) · salt (16) · nonce (12) · ciphertext + GCM tag
// The plain bytes are the document in its own encoding, so a decrypted file is the original byte for byte.
// WebCrypto: the same in the desktop app (WebView2 / WebKit), the browser and Node (the unit tests).
const MAGIC = new TextEncoder().encode('MYSRCENC');
const VERSION = 1;
const ROUNDS = 310_000;
const HEAD = MAGIC.length + 1 + 4 + 16 + 12;

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto is not available');
  return s;
};

/** Is this a file encrypted by MySourceEditor? */
export function isEncrypted(bytes) {
  if (!bytes || bytes.length < HEAD + 16) return false;
  for (let i = 0; i < MAGIC.length; i += 1) if (bytes[i] !== MAGIC[i]) return false;
  return true;
}

async function keyOf(password, salt, rounds) {
  const base = await subtle().importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Encrypts bytes with a password. `rounds` is for the tests (fewer rounds, faster). */
export async function encryptBytes(plain, password, { rounds = ROUNDS } = {}) {
  if (!password) throw new Error('no password');
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await keyOf(password, salt, rounds);
  const sealed = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));
  const out = new Uint8Array(HEAD + sealed.length);
  out.set(MAGIC, 0);
  out[MAGIC.length] = VERSION;
  new DataView(out.buffer).setUint32(MAGIC.length + 1, rounds, false);
  out.set(salt, MAGIC.length + 5);
  out.set(nonce, MAGIC.length + 21);
  out.set(sealed, HEAD);
  return out;
}

/** Decrypts; a wrong password (or a damaged file) throws an Error with code 'password'. */
export async function decryptBytes(bytes, password) {
  if (!isEncrypted(bytes)) throw Object.assign(new Error('not an encrypted file'), { code: 'format' });
  if (bytes[MAGIC.length] !== VERSION) throw Object.assign(new Error(`unknown version ${bytes[MAGIC.length]}`), { code: 'format' });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rounds = view.getUint32(MAGIC.length + 1, false);
  const salt = bytes.slice(MAGIC.length + 5, MAGIC.length + 21);
  const nonce = bytes.slice(MAGIC.length + 21, HEAD);
  const key = await keyOf(password, salt, rounds);
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: nonce }, key, bytes.slice(HEAD)));
  } catch {
    throw Object.assign(new Error('wrong password or damaged file'), { code: 'password' });
  }
}
