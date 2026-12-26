// The 3D engine works here, beside the page: a hard feature must not stop the window.
let wasm = null;
const encoder = new TextEncoder();

/** The engine is large: it is read once, with word of how much is there, and handed to the page. */
async function read() {
  const at = (name) => new URL(`../../${name}`, import.meta.url);
  const about = await fetch(at('solid.json')).then((r) => (r.ok ? r.json() : null), () => null);
  if (!about) throw new Error('solid.json');
  const answer = await fetch(at(`solid.bin?v=${about.mark}`));
  if (!answer.ok) throw new Error(`solid.bin: ${answer.status}`);
  let got = 0;
  let told = 0;
  const count = new TransformStream({ transform(part, to) { got += part.length; if (got - told > 2e6) { told = got; postMessage({ got: got / about.size }); } to.enqueue(part); } });
  const module = await WebAssembly.compileStreaming(new Response(answer.body.pipeThrough(count).pipeThrough(new DecompressionStream('gzip')), { headers: { 'Content-Type': 'application/wasm' } }));
  postMessage({ module });
  return module;
}
async function start(given) {
  const module = given ?? await read();
  // What its libraries want from a page: a clock and random numbers. Values of the page are handed
  // over as places in a list, 1 stands for the page itself.
  const memory = () => new Uint8Array(wasm.memory.buffer);
  const known = [
    [/getRandomValues|random_fill|randomFillSync/i, (...a) => { const [at, n] = a.slice(-2); if (n > 0 && n < 65537) crypto.getRandomValues(memory().subarray(at, at + n)); return 0; }],
    [/_now_/, () => performance.timeOrigin + performance.now()],
    [/is_undefined|is_null/, () => 0],
    [/is_object|is_function|is_string/, () => 1],
  ];
  const wanted = {};
  for (const { module: from, name, kind } of WebAssembly.Module.imports(module)) if (kind === 'function') (wanted[from] ??= {})[name] = known.find(([k]) => k.test(name))?.[1] ?? (() => 1);
  wasm = (await WebAssembly.instantiate(module, wanted)).exports;
}

let ready = null;
onmessage = async ({ data: { id, question, module } }) => {
  if (!question) { ready = start(module); ready.catch(() => {}); return; }
  try {
    await ready;
    const q = encoder.encode(JSON.stringify(question));
    const at = wasm.take(q.length);
    new Uint8Array(wasm.memory.buffer, at, q.length).set(q);
    const out = wasm.call(at, q.length) >>> 0;
    const length = new DataView(wasm.memory.buffer).getUint32(out, true);
    const copy = new Uint8Array(wasm.memory.buffer, out + 4, length).slice();
    wasm.give(out);
    postMessage({ id, answer: copy.buffer }, [copy.buffer]);
  } catch (e) { postMessage({ id, broken: String(e?.message ?? e) }); }
};
