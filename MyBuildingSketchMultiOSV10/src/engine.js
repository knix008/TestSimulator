// The Rust engine as WebAssembly: ask('name', {…}) → value, bytes('name', {…}) → Uint8Array.
let wasm = null;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function start() {
  const answer = await fetch(new URL('../engine.wasm', import.meta.url));
  if (!answer.ok) throw new Error(`engine.wasm: ${answer.status}`);
  wasm = (await WebAssembly.instantiate(await answer.arrayBuffer(), {})).instance.exports;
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

export function bytes(name, args = {}) {
  const b = raw(name, args);
  if (b[0] === 0) return b.subarray(1);
  throw new Error(JSON.parse(decoder.decode(b)).error ?? 'no bytes');
}

export function ask(name, args = {}) {
  const r = JSON.parse(decoder.decode(raw(name, args)));
  if ('error' in r) throw new Error(r.error);
  return r.ok;
}

/** A packed scene (api.rs `pack`) → { head, floats(at, n), ints(at, n) }. */
export function scene(args = {}, name = 'scene') {
  const b = bytes(name, args).slice();
  const n = new DataView(b.buffer).getUint32(0, true);
  const head = JSON.parse(decoder.decode(b.subarray(4, 4 + n)));
  const from = 4 + n;
  // The numbers start one byte before a multiple of four (the leading zero is gone): copy them once.
  const data = b.buffer.slice(from);
  return { head, floats: (at, count) => new Float32Array(data, at, count), ints: (at, count) => new Uint32Array(data, at, count) };
}
