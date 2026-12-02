// Loader for the wasm build of myspeech-core (Architecture.md §3). DOM-free: works in
// browsers and Node 22. Raw C ABI: ms_alloc(len) -> ptr, ms_free(ptr, len),
// ms_call(op, ptr, len) -> ptr to `u32 status | u32 len | bytes`.
//
//   const core = await loadCore();               // or loadCore(bytes | URL | string url)
//   const zip = core.pack(bundleU8);              // Uint8Array; throws Error(message) on failure

const OPS = { pack: 1, unpack: 2, exportPptx: 3, importPptx: 4, open: 5, exportAs: 6, detect: 7, crtxWrite: 8, crtxRead: 9 };   // 8 / 9: package charts
const DEFAULT_URL = new URL('../../wasm/myspeech_core.wasm', import.meta.url);

async function wasmBytes(src) {
  if (src instanceof Uint8Array || src instanceof ArrayBuffer) return src;
  if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
  const url = src instanceof URL ? src : new URL(String(src), DEFAULT_URL);
  if (url.protocol === 'file:') {
    // Node: read from disk (fetch() does not support file: URLs)
    const { readFile } = await import('node:fs/promises');
    return readFile(url);
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`cannot load ${url.href}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

let shared = null;

/** `u32 optsLen | opts JSON | payload` for ops 5 and 6. */
function withOpts(opts, payload) {
  const j = new TextEncoder().encode(JSON.stringify(opts));
  const data = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
  const out = new Uint8Array(4 + j.length + data.length);
  new DataView(out.buffer).setUint32(0, j.length, true);
  out.set(j, 4);
  out.set(data, 4 + j.length);
  return out;
}

/** 32 random bytes as hex (key material for password encryption). */
function randomSeed() {
  const b = new Uint8Array(32);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** Loads (once per source) and returns the core API. */
export async function loadCore(wasmBytesOrUrl) {
  if (!wasmBytesOrUrl && shared) return shared;
  const bytes = await wasmBytes(wasmBytesOrUrl || DEFAULT_URL);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const ex = instance.exports;
  const mem = () => new Uint8Array(ex.memory.buffer); // re-read: memory can grow on every allocation

  function call(op, input) {
    const data = input instanceof Uint8Array ? input : new Uint8Array(input);
    const len = data.length;
    const inPtr = ex.ms_alloc(len);
    if (!inPtr) throw new Error('myspeech-core: out of memory');
    mem().set(data, inPtr);
    let outPtr = 0;
    try {
      outPtr = ex.ms_call(op, inPtr, len);
    } finally {
      ex.ms_free(inPtr, len);
    }
    if (!outPtr) throw new Error('myspeech-core: out of memory');
    const m = mem();
    const view = new DataView(m.buffer, outPtr, 8);
    const status = view.getUint32(0, true);
    const outLen = view.getUint32(4, true);
    const out = m.slice(outPtr + 8, outPtr + 8 + outLen); // copy out of wasm memory
    ex.ms_free(outPtr, 8 + outLen);
    if (status !== 0) throw new Error(new TextDecoder().decode(out));
    return out;
  }

  const api = {
    /** bundle → .myspeech zip */
    pack: (bundle) => call(OPS.pack, bundle),
    /** .myspeech zip → bundle */
    unpack: (zip) => call(OPS.unpack, zip),
    /** bundle → .pptx */
    exportPptx: (bundle) => call(OPS.exportPptx, bundle),
    /** .pptx → bundle */
    importPptx: (pptx) => call(OPS.importPptx, pptx),
    /** any supported file (.myspeech .pptx .ppsx .potx .odp .ppt, password-protected .pptx) → bundle.
     *  Errors start with E_PASSWORD_REQUIRED / E_PASSWORD_WRONG for protected files. */
    open: (bytes, { password = '' } = {}) => call(OPS.open, withOpts({ password }, bytes)),
    /** bundle → file bytes; format pptx | ppsx | potx | odp | myspeech; password encrypts OOXML. */
    exportAs: (bundle, { format = 'pptx', password = '', seed = randomSeed() } = {}) => call(OPS.exportAs, withOpts({ format, password, seed }, bundle)),
    /** 'myspeech' | 'pptx' | 'odp' | 'encrypted' | 'ppt' | 'unknown' */
    detect: (bytes) => new TextDecoder().decode(call(OPS.detect, bytes)),
    /** package charts: chart model (+ template JSON) → Office chart template (.crtx) bytes */
    crtxWrite: (chart, template = null) => call(OPS.crtxWrite, new TextEncoder().encode(JSON.stringify({ chart, template }))),
    /** package charts: .crtx bytes → { chart, template } */
    crtxRead: (bytes) => JSON.parse(new TextDecoder().decode(call(OPS.crtxRead, bytes))),
  };
  if (!wasmBytesOrUrl) shared = api;
  return api;
}
