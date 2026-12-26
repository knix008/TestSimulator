// One of the workers that follow the light of a product picture (crates/draftcore/src/render.rs).
let wasm = null;
let ready = null;
let now = 0;
const answer = (at) => {
  const length = new DataView(wasm.memory.buffer).getUint32(at >>> 0, true);
  const copy = new Uint8Array(wasm.memory.buffer, (at >>> 0) + 4, length).slice();
  wasm.give(at);
  return copy;
};
async function start(module) {
  const wanted = {};
  for (const { module: from, name } of WebAssembly.Module.imports(module)) (wanted[from] ??= {})[name] = () => 0;
  wasm = (await WebAssembly.instantiate(module, wanted)).exports;
}
onmessage = async ({ data }) => {
  try {
    if (data.module) { ready = start(data.module); return; }
    await ready;
    if (data.scene) {
      now = data.turn;
      const at = wasm.take(data.scene.byteLength);
      new Uint8Array(wasm.memory.buffer, at, data.scene.byteLength).set(new Uint8Array(data.scene));
      const wrong = new TextDecoder().decode(answer(wasm.stage(at, data.scene.byteLength)));
      if (wrong) throw new Error(wrong);
      return;
    }
    // Work for a scene that is gone is not done.
    if (data.turn !== now) return;
    const rows = answer(wasm.look(data.from, data.to, data.round)).buffer;
    postMessage({ ...data, rows }, [rows]);
  } catch (e) { postMessage({ broken: String(e?.message ?? e), turn: data.turn }); }
};
