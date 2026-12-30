// The document engine: Rust as WebAssembly (crates/hangulcore-wasm). One call is one request
// {"m": method, "v": arguments} with bytes beside it, and one answer: JSON with bytes behind it.
// Everything the program does with a document goes through here, for menus, the assistant and outside
// programs alike.
let wasm = null;
const enc = new TextEncoder();
const dec = new TextDecoder();

function block(bytes) {
  if (!bytes?.length) return [0, 0];
  const p = wasm.hd_alloc(bytes.length);
  new Uint8Array(wasm.memory.buffer, p, bytes.length).set(bytes);
  return [p, bytes.length];
}

/** Runs one request → { value, data }. Throws an Error with the engine's words. */
export function ask(method, args = {}, bytes = null) {
  if (!wasm) throw new Error('the engine is not ready');
  const [p, n] = block(enc.encode(JSON.stringify({ m: method, v: args })));
  const [d, m] = block(bytes);
  let out;
  try { out = wasm.hd_call(p, n, d, m); } catch (error) { failed(error); throw error; }
  wasm.hd_free(p, n);
  if (m) wasm.hd_free(d, m);
  const len = wasm.hd_len();
  const view = new DataView(wasm.memory.buffer, out, len);
  const size = view.getUint32(0, true);
  const reply = JSON.parse(dec.decode(new Uint8Array(wasm.memory.buffer, out + 4, size)));
  const data = len > size + 4 ? new Uint8Array(wasm.memory.buffer, out + 4 + size, len - size - 4).slice() : null;
  wasm.hd_free(out, len);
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

let heard = null; let last = 0; let stage = 0;
/** fn(stage, done, total): how far long work of the engine is (stages: progress.js). */
export const onProgress = (fn) => { heard = fn; };
function progress(s, done, total) {
  const now = performance.now();
  if (!heard || (s === stage && now - last < 40)) return 0;
  last = now; stage = s; heard(s, done, total);
  return 0;
}

const FONTS = ['NanumMyeongjo-Regular', 'NanumMyeongjo-Bold', 'NanumGothic-Regular', 'NanumGothic-Bold', 'HangulDocsSigns', 'HangulDocsHanja', 'HangulDocsMath', 'HangulDocsMarks'];
let starting = null;
/** Loads the engine and its own fonts, once. `base` is where index.html stands. */
export function start(base = globalThis.document?.baseURI) {
  starting ??= (async () => {
    const file = async (name) => { const r = await fetch(new URL(name, base)); if (!r.ok) throw new Error(`${name}: ${r.status}`); return r; };
    const [module, names] = await Promise.all([
      file('hangulcore.wasm').then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b)),
      file('assets/fonts/list.json').then((r) => r.json()).catch(() => FONTS.map((f) => `${f}.ttf`)),
    ]);
    const imports = {};
    for (const { module: from, name, kind } of WebAssembly.Module.imports(module)) if (kind === 'function') (imports[from] ??= {})[name] = name === 'hd_progress' ? progress : () => 0;
    const fonts = await Promise.all(names.map((n) => file(`assets/fonts/${n}`).then((r) => r.arrayBuffer())));
    wasm = (await WebAssembly.instantiate(module, imports)).exports;
    setup();
    for (const f of fonts) call('add_font', {}, new Uint8Array(f));
  })().catch((error) => { starting = null; throw error; });
  return starting;
}
export const ready = () => Boolean(wasm);
/** The clock, the user's name and a handful of chance for the engine, which has none of its own. */
export function setup(author) {
  const now = Date.now();
  const seed = crypto.getRandomValues(new Uint8Array(64));
  call('setup', { now: Math.floor(now / 1000), zone: -new Date(now).getTimezoneOffset(), ...(author === undefined ? {} : { author }) }, seed);
}
