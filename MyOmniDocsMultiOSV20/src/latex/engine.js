// The engine of the page: Rust as WebAssembly (crates/latexcore-wasm). It knows LaTeX, BibTeX and PDF; what needs
// the computer (files, typesetting, packages) is asked of platform/backend.js. One call is one request
// {"m": method, "v": arguments} with bytes beside it, and one answer: JSON with bytes behind it.
// Everything the program does with a document goes through here, for menus, the assistant and outside
// programs alike.
let wasm = null;
const enc = new TextEncoder();
const dec = new TextDecoder();

function block(bytes) {
  if (!bytes?.length) return [0, 0];
  const p = wasm.lx_alloc(bytes.length);
  new Uint8Array(wasm.memory.buffer, p, bytes.length).set(bytes);
  return [p, bytes.length];
}

/** Runs one request → { value, data }. Throws an Error with the engine's words. */
export function ask(method, args = {}, bytes = null) {
  if (!wasm) throw new Error('the engine is not ready');
  const [p, n] = block(enc.encode(JSON.stringify({ m: method, v: args })));
  const [d, m] = block(bytes);
  let out;
  try { out = wasm.lx_call(p, n, d, m); } catch (error) { failed(error); throw error; }
  wasm.lx_free(p, n);
  if (m) wasm.lx_free(d, m);
  const len = wasm.lx_len();
  const view = new DataView(wasm.memory.buffer, out, len);
  const size = view.getUint32(0, true);
  const reply = JSON.parse(dec.decode(new Uint8Array(wasm.memory.buffer, out + 4, size)));
  const data = len > size + 4 ? new Uint8Array(wasm.memory.buffer, out + 4 + size, len - size - 4).slice() : null;
  wasm.lx_free(out, len);
  if ('error' in reply) throw new Error(reply.error);
  return { value: reply.ok, data };
}
/** The value of an answer, or its bytes. */
export const call = (method, args, bytes) => ask(method, args, bytes).value;
export const bytesOf = (method, args, bytes) => ask(method, args, bytes).data;

const watchers = new Set();
/** fn(error): the engine stopped (a fault inside it). */
export const onFault = (fn) => watchers.add(fn);
function failed(error) { for (const fn of watchers) fn(error); }

let starting = null;
/** Loads the engine, once. `base` is where index.html stands. */
export function start(base = globalThis.document?.baseURI) {
  starting ??= (async () => {
    const r = await fetch(new URL('latexcore.wasm', base)); if (!r.ok) throw new Error(`latexcore.wasm: ${r.status}`);
    const module = await WebAssembly.compile(await r.arrayBuffer());
    const imports = {};
    for (const { module: from, name, kind } of WebAssembly.Module.imports(module)) if (kind === 'function') (imports[from] ??= {})[name] = () => 0;
    wasm = (await WebAssembly.instantiate(module, imports)).exports;
  })().catch((error) => { starting = null; throw error; });
  return starting;
}
export const ready = () => Boolean(wasm);
