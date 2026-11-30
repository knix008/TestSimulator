// The Rust core (crates/srccore) in Node tests: public/srccore.wasm (npm run build:wasm / setup), one engine per
// `createCore()`, the same JSON API the app uses (src/core/core.js).
import { readFileSync } from 'node:fs';

const module = await WebAssembly.compile(readFileSync(new URL('../../../public/srccore.wasm', import.meta.url)));
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const b64 = (bytes) => Buffer.from(bytes).toString('base64');
export const unb64 = (text) => new Uint8Array(Buffer.from(text, 'base64'));

export function createCore() {
  const wasm = new WebAssembly.Instance(module, { env: { sc_progress: () => 1 } }).exports;
  const put = (bytes) => { const ptr = wasm.sc_alloc(bytes.length); new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes); return ptr; };
  const take = (ptr) => { const len = wasm.sc_result_len(ptr); const out = new Uint8Array(wasm.memory.buffer, ptr, len).slice(); wasm.sc_free(ptr, len); return out; };
  return function call(method, args = {}) {
    const bytes = encoder.encode(JSON.stringify({ method, args }));
    const ptr = put(bytes);
    const out = wasm.sc_call(ptr, bytes.length);
    wasm.sc_free(ptr, bytes.length);
    const reply = JSON.parse(decoder.decode(take(out)));
    if ('error' in reply) throw new Error(reply.error);
    return reply.ok;
  };
}
