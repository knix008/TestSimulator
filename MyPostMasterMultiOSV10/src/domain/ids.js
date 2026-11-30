// Identifiers: time-ordered, 20 characters [0-9a-z] (sorting by id sorts by creation), unique enough for a
// workspace (8 random base-36 characters after the time). `uuid()` is an RFC 4122 v4 UUID (collection ids, $guid).
let last = 0;
let seq = 0;

export function uid() {
  const now = Date.now();
  seq = now === last ? seq + 1 : 0;
  last = now;
  const time = now.toString(36).padStart(9, '0');
  const count = seq.toString(36).padStart(3, '0').slice(-3);
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8));
  const rand = [...bytes].map((b) => (b % 36).toString(36)).join('');
  return `${time}${count}${rand}`;
}

export function uuid() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
