// End-to-end encryption of a meeting's chat, and the security code people compare.
//
// The meeting key (AES-GCM, 256 bits) is made by the first person in the meeting and handed to each
// other person over the direct, DTLS-encrypted data channel between the two computers, which the
// server cannot read. Should two keys meet (two people joined an empty meeting at once), everyone keeps
// the one whose hash is smaller, so all converge on the same key; older keys still open old messages.
//
// The security code is a hash of the key and the DTLS certificate fingerprints of everyone in the
// meeting: every computer gets the same digits only when it holds the same key and talks to the same
// certificates, so reading them aloud catches someone in the middle.

const enc = new TextEncoder();
const dec = new TextDecoder();
export const SEALED = 'e2ee:';

const toB64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));

/** The `a=fingerprint:` values of a session description. */
export function fingerprints(sdp = '') {
  return [...sdp.matchAll(/^a=fingerprint:(\S+) (\S+)/gim)].map((m) => `${m[1].toLowerCase()} ${m[2].toUpperCase()}`);
}

export class MeetingKey {
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.keys = []; // { raw, id, key }, the one in use first
  }

  get ready() { return this.keys.length > 0; }
  get raw() { return this.keys[0]?.raw ?? null; }

  clear() { this.keys = []; }

  /** A new key, for the first person in the meeting. */
  async generate() { return this.adopt(crypto.getRandomValues(new Uint8Array(32))); }

  /** A key from someone else (or a new one); true when it became the key in use. */
  async adopt(raw) {
    if (!(raw instanceof Uint8Array) || raw.length !== 32) return false;
    const id = hex(await sha256(raw));
    if (this.keys.some((k) => k.id === id)) return false;
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    this.keys.push({ raw, id, key });
    this.keys.sort((a, b) => (a.id < b.id ? -1 : 1));
    const inUse = this.keys[0].id === id;
    this.onChange(inUse);
    return inUse;
  }

  /** What is sent to another person over the data channel. */
  message() { return this.raw ? JSON.stringify({ t: 'key', key: toB64(this.raw) }) : ''; }

  /** A data-channel message from another person; true when it changed the key in use. */
  async receive(data) {
    try {
      const msg = JSON.parse(data);
      if (msg?.t === 'key' && typeof msg.key === 'string') return await this.adopt(fromB64(msg.key));
    } catch { /* not ours */ }
    return false;
  }

  /** `e2ee:` + base64(iv ‖ ciphertext). */
  async seal(text) {
    if (!this.ready) throw new Error('e2ee.noKey');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.keys[0].key, enc.encode(text)));
    const all = new Uint8Array(iv.length + ct.length);
    all.set(iv);
    all.set(ct, iv.length);
    return SEALED + toB64(all);
  }

  /** The text of a sealed message, or null when no key held opens it. */
  async open(sealed) {
    if (!sealed?.startsWith(SEALED)) return sealed;
    let all;
    try { all = fromB64(sealed.slice(SEALED.length)); } catch { return null; }
    if (all.length < 13) return null;
    for (const { key } of this.keys) {
      try { return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, key, all.subarray(12))); } catch { /* another key */ }
    }
    return null;
  }

  /** Eight groups of five digits from the key and the meeting's certificate fingerprints. */
  async securityCode(prints) {
    if (!this.raw) return '';
    const list = [...new Set(prints)].sort();
    const bytes = new Uint8Array([...this.raw, ...enc.encode(list.join('\n'))]);
    const digest = await sha256(bytes);
    const view = new DataView(digest.buffer);
    const groups = [];
    for (let i = 0; i < 8; i += 1) groups.push(String(view.getUint32(i * 4) % 100000).padStart(5, '0'));
    return groups.join(' ');
  }
}
