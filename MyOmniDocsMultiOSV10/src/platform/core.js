// The Rust document core in the browser: public/docscore.wasm (crates/docscore-wasm), loaded once.
// Its ABI is four functions — dc_alloc, dc_call, dc_result_len, dc_free — and one JSON request
// {"method", "args"} → {"ok": value} | {"error": message}, the same requests the desktop sends to
// the core_call command. The desktop app never loads this file's module.

let loading = null;

/** The module, loaded once: calls that come while it loads wait for the same one (a second one would have none of the documents opened in the first). */
function load() {
  loading ??= instantiate().catch((error) => { loading = null; throw error; });
  return loading;
}

async function instantiate() {
  const url = new URL('../../docscore.wasm', import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`docscore.wasm: ${response.status}`);
  const module = await WebAssembly.compile(await response.arrayBuffer());
  const { exports } = await WebAssembly.instantiate(module, stubImports(module, () => exports.memory));
  return exports;
}

/**
 * Two dependencies (zip's getrandom and cfb's web-time) are built with wasm-bindgen on this target,
 * which leaves a few placeholder imports in the module (the wasm-bindgen tool would normally rewrite
 * them). The core never reaches them — documents need no clock or randomness here — so each gets a
 * stand-in: a throw reports its message, everything else does nothing.
 */
function stubImports(module, memory) {
  const imports = {};
  for (const { module: from, name, kind } of WebAssembly.Module.imports(module)) {
    if (kind !== 'function') continue;
    imports[from] ??= {};
    imports[from][name] = /throw/.test(name)
      ? (ptr, len) => { throw new Error(decoder.decode(new Uint8Array(memory().buffer, ptr, len).slice())); }
      : () => 0;
  }
  return imports;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Runs one request in the WebAssembly core. Rejects with the core's message on an error. */
export async function wasmCall(method, args = {}) {
  const wasm = await load();
  const request = encoder.encode(JSON.stringify({ method, args }));
  const ptr = wasm.dc_alloc(request.length);
  new Uint8Array(wasm.memory.buffer, ptr, request.length).set(request);
  const reply = wasm.dc_call(ptr, request.length);
  wasm.dc_free(ptr, request.length);
  const length = wasm.dc_result_len(reply);
  // The memory may have grown during the call: take a fresh view.
  const text = decoder.decode(new Uint8Array(wasm.memory.buffer, reply, length).slice());
  wasm.dc_free(reply, length);
  const answer = JSON.parse(text);
  if ('error' in answer) throw new Error(answer.error);
  return answer.ok;
}
