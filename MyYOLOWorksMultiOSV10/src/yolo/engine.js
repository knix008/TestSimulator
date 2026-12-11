// The inference engine: ONNX Runtime Web (vendor/ort), the same in the browser and in the desktop
// app. Backends: WebAssembly (CPU, everywhere), WebGPU, WebGL and WebNN where the browser has them.
// One engine holds one model; the comparison view uses two.
import { readOnnxInfo } from './onnxmeta.js';
import { describeModel } from './models.js';
import { prepareInput } from './preprocess.js';
import { decode } from './postprocess.js';

export const BACKENDS = ['wasm', 'webgpu', 'webgl', 'webnn'];
const ORT_URL = new URL('../../vendor/ort/ort.all.min.mjs', import.meta.url).href;
const ORT_DIR = new URL('../../vendor/ort/', import.meta.url).href;

let ortPromise = null;

/** Loads the runtime once (about 30 MB of WebAssembly, cached by the browser afterwards). */
export function loadRuntime() {
  if (!ortPromise) {
    ortPromise = import(/* @vite-ignore */ ORT_URL).then((ort) => {
      ort.env.wasm.wasmPaths = ORT_DIR;
      // Threads need a cross-origin isolated page (SharedArrayBuffer); otherwise one thread.
      ort.env.wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(8, Math.max(1, (navigator.hardwareConcurrency ?? 4) - 1)) : 1;
      ort.env.logLevel = 'error';
      return ort;
    }).catch((error) => { ortPromise = null; throw error; });
  }
  return ortPromise;
}

export const runtimeVersion = async () => (await loadRuntime()).env.versions?.web ?? '';

/** The backends this browser can use, in BACKENDS order (WebAssembly always). */
export async function availableBackends() {
  const out = { wasm: typeof WebAssembly === 'object', webgpu: false, webgl: false, webnn: false };
  try { out.webgpu = Boolean(await navigator.gpu?.requestAdapter?.()); } catch { /* none */ }
  try {
    const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
    out.webgl = Boolean(c.getContext('webgl2'));
  } catch { /* none */ }
  out.webnn = Boolean(navigator.ml?.createContext);
  return BACKENDS.filter((b) => out[b]);
}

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
    let e = ((x >>> 23) & 0xff) - 127 + 15;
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

const now = () => (globalThis.performance?.now?.() ?? Date.now());

// The runtime's WebAssembly instance is shared by every session: creating, running and releasing
// sessions at the same time (a model switch during a run, the comparison view's two engines)
// ends in "Session mismatch". Every call into the runtime waits its turn here.
let turn = Promise.resolve();
function exclusive(task) {
  const run = turn.then(task, task);
  turn = run.catch(() => {});
  return run;
}

export class YoloEngine {
  constructor() {
    this.session = null;
    this.model = null;
    this.info = null;
    this.backend = 'wasm';
    this.name = '';
    this.bytes = 0;
  }

  get loaded() { return Boolean(this.session); }

  /**
   * Loads a model file. `backend` falls back to WebAssembly when the browser cannot use it.
   * @returns the model description (models.js)
   */
  async load(data, { name = 'model.onnx', backend = 'wasm' } = {}) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const info = readOnnxInfo(bytes);
    const model = describeModel(info, name);
    const ort = await loadRuntime();
    return exclusive(async () => {
      await this.#release();
      const tryBackends = backend === 'wasm' ? ['wasm'] : [backend, 'wasm'];
      let lastError = null;
      for (const ep of tryBackends) {
        try {
          this.session = await ort.InferenceSession.create(bytes, { executionProviders: [ep], graphOptimizationLevel: 'all', logSeverityLevel: 3 });
          this.backend = ep;
          break;
        } catch (error) {
          lastError = error;
        }
      }
      if (!this.session) throw lastError ?? new Error('the model could not be loaded');
      this.fellBack = this.backend !== backend;
      this.info = info;
      this.model = model;
      this.name = name;
      this.bytes = bytes.length;
      return model;
    });
  }

  dispose() { return exclusive(() => this.#release()); }

  async #release() {
    const s = this.session;
    this.session = null;
    if (s) await s.release?.().catch?.(() => {});
  }

  /** Runs the model on a prepared input (Float32 CHW); returns plain outputs in output order. */
  async infer(input, model = this.model) {
    const ort = await loadRuntime();
    const { result, m } = await exclusive(async () => {
      if (!this.session) throw new Error('no model loaded');
      const m = this.model;
      // Another model was loaded while this input waited: it was prepared for the old one.
      if (m !== model) return { result: null, m };
      const dims = [1, 3, m.imgsz[0], m.imgsz[1]];
      const half = m.inputType === 'float16';
      const tensor = new ort.Tensor(half ? 'float16' : 'float32', half ? toHalf(input) : input, dims);
      return { result: await this.session.run({ [m.inputName]: tensor }), m };
    });
    if (!result) return null;
    return m.outputNames.map((name) => {
      const t = result[name];
      const data = t.type === 'float16' ? fromHalf(t.data) : t.data instanceof Float32Array ? t.data : Float32Array.from(t.data);
      const out = { data, dims: t.dims.slice() };
      t.dispose?.();
      return out;
    });
  }

  /**
   * One picture through the model: preparation, inference, decoding, with the time each took.
   * @returns {{ result, geometry, timing: { pre, infer, post, total } }}
   */
  async predict(source, options = {}) {
    for (let attempt = 0; ; attempt++) {
      if (!this.session) throw new Error('no model loaded');
      const model = this.model;
      const t0 = now();
      const { data, geometry } = prepareInput(source, model);
      const t1 = now();
      const outputs = await this.infer(data, model);
      if (!outputs && attempt < 3) continue;
      if (!outputs) throw new Error('the model changed during the run');
      const t2 = now();
      const result = decode(outputs, model, geometry, options);
      const t3 = now();
      return { result, geometry, timing: { pre: t1 - t0, infer: t2 - t1, post: t3 - t2, total: t3 - t0 } };
    }
  }
}
