// Ids for pages, blocks, properties, options, views and comments: short, random, URL-safe.
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function newId(length = 12) {
  const bytes = new Uint8Array(length);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
  let id = '';
  for (const byte of bytes) id += ALPHABET[byte % ALPHABET.length];
  // Never starts with a digit (ids are also used in CSS selectors and as HTML ids).
  return /^[0-9]/.test(id) ? `p${id.slice(1)}` : id;
}

export const now = () => Date.now();
