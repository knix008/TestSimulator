// The Rust engine as WebAssembly, twice: here for quick questions (ask), and in a worker for the
// land itself (land), so that the page never waits for a mountain.
let wasm = null;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function load(source, tell = () => {}) {
  const answer = await fetch(source);
  if (!answer.ok) throw new Error(`engine.wasm: ${answer.status}`);
  return (await WebAssembly.instantiate(await answer.arrayBuffer(), { env: { tell } })).instance.exports;
}

/** One question: JSON and bytes there, JSON and bytes back (api.rs `answer`). */
export function call(w, name, args, data) {
  const text = encoder.encode(JSON.stringify({ do: name, ...args }));
  const length = 4 + text.length + (data?.length ?? 0);
  const at = w.take(length);
  const q = new Uint8Array(w.memory.buffer, at, length);
  new DataView(w.memory.buffer).setUint32(at, text.length, true);
  q.set(text, 4);
  if (data) q.set(data, 4 + text.length);
  const out = w.call(at, length);
  const size = new DataView(w.memory.buffer).getUint32(out, true);
  const copy = new Uint8Array(w.memory.buffer, out + 4, size).slice();
  w.give(out);
  const n = new DataView(copy.buffer).getUint32(0, true);
  const r = JSON.parse(decoder.decode(copy.subarray(4, 4 + n)));
  if ('error' in r) throw new Error(r.error);
  return { ok: r.ok, buffer: copy.buffer, from: 4 + n };
}

const binary = () => new URL('../engine.wasm', import.meta.url).href;
/** An engine in a worker of its own. Answers with the way to ask it. */
function hire() {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const open = new Map(); let count = 0;
  worker.onmessage = ({ data: { id, ok, buffer, from, error, share } }) => {
    const [yes, no, tell] = open.get(id) ?? [];
    if (share !== undefined) { tell?.(share); return; }
    open.delete(id);
    if (error !== undefined) no(new Error(error)); else yes(answer({ ok, buffer, from }));
  };
  worker.onerror = (e) => { for (const [, no] of open.values()) no(new Error(e.message || 'the engine stopped')); open.clear(); };
  worker.postMessage({ source: binary() });
  return (name, args = {}, data, tell) => new Promise((yes, no) => { const id = ++count; open.set(id, [yes, no, tell]); worker.postMessage({ id, name, args, data }); });
}
let main = null;
let second = null;

export async function start() {
  main = hire();
  wasm = await load(binary());
}

const answer = ({ ok, buffer, from }) => ({
  ok,
  bytes: new Uint8Array(buffer, from),
  floats: (at = 0, n = (buffer.byteLength - from) / 4 - at) => new Float32Array(buffer, from + at * 4, n),
  ints: (at, n) => new Uint32Array(buffer, from + at * 4, n),
});

/** At once: addresses of tiles, the sun, distances. */
export const ask = (name, args = {}, data) => call(wasm, name, args, data).ok;
export const full = (name, args = {}, data) => answer(call(wasm, name, args, data));
/** Everything about the land. Questions are answered in turn. `tell` hears how far long ones have come. */
export const land = (...q) => main(...q);
/** The same for the land behind the start page, which must not disturb the land of the map. */
export const scenery = (...q) => (second ??= hire())(...q);
