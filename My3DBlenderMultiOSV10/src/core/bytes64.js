// Bytes as base64 text and back, the same in a page, a worker and node.
export function toBytes(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const fromBytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
