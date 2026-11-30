// Private id generator for the importers (same shape as the app's uid(): time-ordered, 20 chars [0-9a-z]).
const A = '0123456789abcdefghijklmnopqrstuvwxyz';
let lastTime = 0;
let seq = 0;

function randomChars(n) {
  const bytes = new Uint8Array(n);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
  let s = '';
  for (const b of bytes) s += A[b % 36];
  return s;
}

export function uid() {
  const now = Date.now();
  if (now === lastTime) seq++; else { lastTime = now; seq = 0; }
  const t = now.toString(36).padStart(9, '0').slice(-9);
  const s = (seq % 1296).toString(36).padStart(2, '0');
  return t + s + randomChars(9);
}
