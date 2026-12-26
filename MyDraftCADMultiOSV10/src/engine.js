// The Rust engine as WebAssembly: ask('name', {…}) → value, bytes('name', {…}) → Uint8Array.
import { L } from './i18n.js';

let wasm = null;
/** Compiled once; the workers of product pictures use it too. */
export let module = null;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function start() {
  const answer = await fetch(new URL('../engine.wasm', import.meta.url));
  if (!answer.ok) throw new Error(`engine.wasm: ${answer.status}`);
  module = await WebAssembly.compile(await answer.arrayBuffer());
  // A library asks for the clock in a way made for other loaders; nothing in our files depends on it.
  const wanted = {};
  for (const { module: from, name } of WebAssembly.Module.imports(module)) (wanted[from] ??= {})[name] = () => 0;
  wasm = (await WebAssembly.instantiate(module, wanted)).exports;
}

function raw(name, args) {
  const question = encoder.encode(JSON.stringify({ do: name, ...args }));
  const at = wasm.take(question.length);
  new Uint8Array(wasm.memory.buffer, at, question.length).set(question);
  const out = wasm.call(at, question.length);
  const length = new DataView(wasm.memory.buffer).getUint32(out, true);
  const copy = new Uint8Array(wasm.memory.buffer, out + 4, length).slice();
  wasm.give(out);
  return copy;
}
/** What the engine says went wrong, in the language of the page. */
const wrong = (e) => (Array.isArray(e) ? new Error(L(e[0], e[1])) : new Error(String(e)));

export function bytes(name, args = {}) {
  const b = raw(name, args);
  if (b[0] === 0) return b.subarray(1);
  throw wrong(JSON.parse(decoder.decode(b)).error);
}
export const text = (name, args) => decoder.decode(bytes(name, args));

export function ask(name, args = {}) {
  const r = JSON.parse(decoder.decode(raw(name, args)));
  if ('error' in r) throw wrong(r.error);
  return r.ok;
}

/** What is drawn (api.rs `pack`) → { styles, texts, images, items: [{ id, kind, style, k, from, box }], n }. */
export function drawing(name, args) {
  const b = bytes(name, args).slice();
  const length = new DataView(b.buffer).getUint32(0, true);
  const head = JSON.parse(decoder.decode(b.subarray(4, 4 + length)));
  const n = new Float64Array(b.buffer, 4 + length);
  const items = [];
  for (let i = 0; i < n.length;) {
    const [id, kind, style, k] = [n[i], n[i + 1], n[i + 2], n[i + 3]];
    i += 4;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = (x, y) => { if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (x > box[2]) box[2] = x; if (y > box[3]) box[3] = y; };
    items.push({ id, kind, style, k, from: i, box });
    if (kind < 2) for (let r = 0; r < k; r++) { const m = n[i++]; for (let j = 0; j < m; j++, i += 2) grow(n[i], n[i + 1]); }
    else if (kind === 2) { const t = head.texts[k]; const far = t.height * (2 + t.lines.length * 2 + 1.4 * t.stretch * Math.max(...t.lines.map((l) => l.length))); grow(t.p[0] - far, t.p[1] - far); grow(t.p[0] + far, t.p[1] + far); }
    else if (kind === 3) { const { p, u, v } = head.images[k]; for (const [a, c] of [[0, 0], [1, 0], [0, 1], [1, 1]]) grow(p[0] + u[0] * a + v[0] * c, p[1] + u[1] * a + v[1] * c); }
    else { grow(n[i], n[i + 1]); i += 2; }
  }
  return { ...head, items, n };
}
