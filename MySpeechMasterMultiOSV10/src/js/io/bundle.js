// The page ⇄ core bundle (Architecture.md §2), pure JS, DOM-free:
// "MSPB" | u32 version (1) | u32 jsonLen | json (UTF-8) | u32 count |
//   count × ( u32 idLen | id | u32 mimeLen | mime | u32 dataLen | data )   — little endian

const MAGIC = [0x4d, 0x53, 0x50, 0x42]; // "MSPB"
const VERSION = 1;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

/** { json: string, media: [{ id, mime, data: Uint8Array }] } → Uint8Array */
export function encodeBundle({ json, media = [] }) {
  const jsonBytes = enc.encode(typeof json === 'string' ? json : JSON.stringify(json));
  const parts = media.map((m) => ({ id: enc.encode(String(m.id)), mime: enc.encode(String(m.mime || 'application/octet-stream')), data: toU8(m.data) }));
  let size = 16 + jsonBytes.length;
  for (const p of parts) size += 12 + p.id.length + p.mime.length + p.data.length;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let o = 0;
  out.set(MAGIC, 0); o = 4;
  view.setUint32(o, VERSION, true); o += 4;
  const put = (bytes) => { view.setUint32(o, bytes.length, true); o += 4; out.set(bytes, o); o += bytes.length; };
  put(jsonBytes);
  view.setUint32(o, parts.length, true); o += 4;
  for (const p of parts) { put(p.id); put(p.mime); put(p.data); }
  return out;
}

/** Uint8Array → { json: string, media: [{ id, mime, data: Uint8Array }] } (data are views into `u8`). */
export function decodeBundle(u8) {
  const b = toU8(u8);
  if (b.length < 8 || b[0] !== MAGIC[0] || b[1] !== MAGIC[1] || b[2] !== MAGIC[2] || b[3] !== MAGIC[3]) {
    throw new Error('not a MySpeechMaster bundle (bad magic)');
  }
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 4;
  const u32 = () => { if (o + 4 > b.length) throw new Error('bundle is truncated'); const v = view.getUint32(o, true); o += 4; return v; };
  const bytes = () => { const n = u32(); if (o + n > b.length) throw new Error('bundle is truncated'); const s = b.subarray(o, o + n); o += n; return s; };
  const version = u32();
  if (version !== VERSION) throw new Error(`unsupported bundle version ${version}`);
  const json = dec.decode(bytes());
  const count = u32();
  const media = [];
  for (let i = 0; i < count; i++) {
    const id = dec.decode(bytes());
    const mime = dec.decode(bytes());
    const data = bytes();
    media.push({ id, mime, data });
  }
  return { json, media };
}

function toU8(d) {
  if (d instanceof Uint8Array) return d;
  if (d instanceof ArrayBuffer) return new Uint8Array(d);
  if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
  if (Array.isArray(d)) return Uint8Array.from(d);
  return new Uint8Array(0);
}
