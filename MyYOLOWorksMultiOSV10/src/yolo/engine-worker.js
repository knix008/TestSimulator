// The worker that holds one model (engine.js starts it). ONNX Runtime Web lives here, off the page's
// thread, so a run never stalls the window. WebAssembly memory only grows while its instance lives:
// ending this worker is the one way to give a model's memory back, and engine.js does that on every
// model switch and when a view lets go of its model.
import { readOnnxInfo } from './onnxmeta.js';

let ort = null;
let session = null;

// float16 tensors: the browser's Float16Array where it exists, otherwise bit conversion.
const F16 = globalThis.Float16Array;
function toHalf(values) {
  if (F16) return new F16(values);
  const out = new Uint16Array(values.length);
  const f = new Float32Array(1);
  const u = new Uint32Array(f.buffer);
  for (let i = 0; i < values.length; i += 1) {
    f[0] = values[i];
    const x = u[0];
    const sign = (x >>> 16) & 0x8000;
    const e = ((x >>> 23) & 0xff) - 127 + 15;
    const m = x & 0x7fffff;
    if (e <= 0) out[i] = sign;
    else if (e >= 31) out[i] = sign | 0x7c00;
    else out[i] = sign | (e << 10) | (m >>> 13);
  }
  return out;
}
function fromHalf(values) {
  if (F16 && values instanceof F16) return Float32Array.from(values);
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i += 1) {
    const h = values[i];
    const s = h & 0x8000 ? -1 : 1;
    const e = (h >> 10) & 0x1f;
    const m = h & 0x3ff;
    out[i] = e === 0 ? s * 2 ** -14 * (m / 1024) : e === 31 ? (m ? NaN : s * Infinity) : s * 2 ** (e - 15) * (1 + m / 1024);
  }
  return out;
}

const stage = (name) => postMessage({ type: 'stage', stage: name });

const GLUE = 'ort-wasm-simd-threaded.jsep.mjs';
const WASM = 'ort-wasm-simd-threaded.jsep.wasm';

async function runtime({ ortUrl, ortDir, threads }) {
  if (!ort) {
    ort = await import(ortUrl);
    ort.env.wasm.numThreads = threads;
    ort.env.logLevel = 'error';
    if (threads > 1) {
      // The runtime's threads are workers started from this worker. In the desktop app a worker
      // started by a worker cannot load its script from the program's files (the request never
      // reaches the program), so they would wait forever: they get in-memory copies instead.
      const [glue, wasm] = await Promise.all([
        fetch(new URL(GLUE, ortDir)).then((r) => r.text()),
        fetch(new URL(WASM, ortDir)).then((r) => r.arrayBuffer()),
      ]);
      ort.env.wasm.wasmPaths = { mjs: URL.createObjectURL(new Blob([glue], { type: 'text/javascript' })), wasm: new URL(WASM, ortDir).href };
      ort.env.wasm.wasmBinary = wasm;
    } else {
      ort.env.wasm.wasmPaths = ortDir;
    }
  }
  return ort;
}

async function run({ input, dims, inputName, inputType, outputNames }) {
  const half = inputType === 'float16';
  const tensor = new ort.Tensor(half ? 'float16' : 'float32', half ? toHalf(input) : input, dims);
  const result = await session.run({ [inputName]: tensor });
  tensor.dispose?.();
  const outputs = outputNames.map((name) => {
    const t = result[name];
    const data = t.type === 'float16' ? fromHalf(t.data) : t.data instanceof Float32Array ? t.data.slice() : Float32Array.from(t.data);
    const out = { data, dims: t.dims.slice() };
    t.dispose?.();
    return out;
  });
  for (const t of Object.values(result)) t.dispose?.();
  return outputs;
}

const handlers = {
  async load(message) {
    // The model's description is read here too: a big file would hold up the window for seconds.
    const info = readOnnxInfo(message.bytes);
    stage('runtime');
    await runtime(message);
    stage('session');
    const tryBackends = message.backend === 'wasm' ? ['wasm'] : [message.backend, 'wasm'];
    let lastError = null;
    let used = null;
    for (const ep of tryBackends) {
      try {
        session = await ort.InferenceSession.create(message.bytes, {
          executionProviders: [ep],
          graphOptimizationLevel: 'all',
          logSeverityLevel: 3,
          // Waiting threads sleep instead of spinning: a spinning pool keeps cores busy between runs.
          extra: { session: { intra_op: { allow_spinning: '0' }, inter_op: { allow_spinning: '0' } } },
        });
        used = ep;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!session) throw lastError ?? new Error('the model could not be loaded');
    return { info, backend: used, runtime: ort.env.versions?.web ?? '' };
  },
  async run(message) {
    if (!session) throw new Error('no model loaded');
    const outputs = await run(message);
    return { outputs, transfer: outputs.map((o) => o.data.buffer) };
  },
};

// One message at a time: the runtime's instance cannot create and run sessions at once.
let turn = Promise.resolve();
self.onmessage = (event) => {
  const message = event.data;
  turn = turn.then(async () => {
    try {
      const value = await handlers[message.type](message);
      const transfer = value?.transfer ?? [];
      if (value) delete value.transfer;
      postMessage({ id: message.id, ok: true, value }, transfer);
    } catch (error) {
      postMessage({ id: message.id, ok: false, error: String(error?.message ?? error), stack: String(error?.stack ?? '') });
    }
  });
};
