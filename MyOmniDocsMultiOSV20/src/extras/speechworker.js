// The recogniser of the web build (crates/speech-wasm → public/speech.wasm) in a worker of its own:
// the model and the sound stay in this tab. Messages in: load { module url, model }, start { options },
// push { sound, rate }, finish, stop. Out: ready | started | events { events } | done | error { message }.
let wasm = null;
let running = false;
let finishing = false;
let turn = 0;
const decoder = new TextDecoder();

function withBytes(bytes, fn) {
  const ptr = wasm.sw_alloc(bytes.byteLength);
  if (!ptr) throw new Error('out of memory');
  new Uint8Array(wasm.memory.buffer, ptr, bytes.byteLength).set(bytes);
  try { return fn(ptr, bytes.byteLength); } finally { wasm.sw_free(ptr, bytes.byteLength); }
}

function take() {
  const ptr = wasm.sw_take();
  return JSON.parse(decoder.decode(new Uint8Array(wasm.memory.buffer, ptr, wasm.sw_taken()).slice()));
}

function check(failed) {
  if (failed) throw new Error(take().error ?? 'the recogniser failed');
}

function deliver() {
  const events = take();
  if (events.length) postMessage({ t: 'events', events });
}

/** Works until nothing is left, letting new sound in between the pieces. */
const channel = new MessageChannel();
channel.port1.onmessage = (event) => {
  if (event.data !== turn || !running) return;
  try {
    const more = wasm.sw_step();
    deliver();
    if (more) channel.port2.postMessage(turn);
    else if (finishing) { running = false; postMessage({ t: 'done' }); }
  } catch (error) { failed(error); }
};
function work() { turn += 1; channel.port2.postMessage(turn); }

function failed(error) {
  running = false;
  postMessage({ t: 'error', message: String(error?.message ?? error) });
}

async function load(m) {
  wasm = null;
  const response = await fetch(m.url);
  if (!response.ok) throw new Error(`speech.wasm: ${response.status}`);
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
  wasm = instance.exports;
  check(withBytes(new Uint8Array(await m.model.arrayBuffer()), (p, n) => wasm.sw_load(p, n)));
  postMessage({ t: 'ready' });
}

addEventListener('message', async (event) => {
  const m = event.data;
  try {
    if (m.t === 'load') await load(m);
    if (m.t === 'start') {
      check(withBytes(new TextEncoder().encode(JSON.stringify(m.options)), (p, n) => wasm.sw_start(p, n)));
      running = true;
      finishing = false;
      postMessage({ t: 'started' });
    }
    if (m.t === 'push' && running) {
      withBytes(new Uint8Array(m.sound.buffer, m.sound.byteOffset, m.sound.byteLength), (p) => wasm.sw_push(p, m.sound.length, m.rate));
      deliver();
      work();
    }
    if (m.t === 'finish' && running) { wasm.sw_finish(); finishing = true; work(); }
    if (m.t === 'stop') { running = false; turn += 1; }
  } catch (error) { failed(error); }
});
