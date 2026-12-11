// The inference engine: ONNX Runtime Web (vendor/ort), the same in the browser and in the desktop
// app. Backends: WebAssembly (CPU, everywhere), WebGPU, WebGL and WebNN where the browser has them.
// One engine holds one model, in its own worker (engine-worker.js); the comparison view uses two.
// Nothing is started until a model is loaded, and switching models ends the old worker, so the
// memory of the previous model goes back to the system (WebAssembly memory never shrinks otherwise).
import { describeModel } from './models.js';
import { prepareInput } from './preprocess.js';
import { decode } from './postprocess.js';

export const BACKENDS = ['wasm', 'webgpu', 'webgl', 'webnn'];
const ORT_URL = new URL('../../vendor/ort/ort.all.min.mjs', import.meta.url).href;
const ORT_DIR = new URL('../../vendor/ort/', import.meta.url).href;
const WORKER_URL = new URL('./engine-worker.js', import.meta.url);

/**
 * Threads for one run. They need a cross-origin isolated page (SharedArrayBuffer); otherwise one.
 * At most half the cores, so the rest of the computer stays responsive while a video runs.
 */
export const runtimeThreads = () => (globalThis.crossOriginIsolated ? Math.min(4, Math.max(1, Math.floor((navigator.hardwareConcurrency ?? 4) / 2))) : 1);

/** The steps of a model load, in order (onStage gets these names). */
export const LOAD_STAGES = ['release', 'runtime', 'session', 'warmup'];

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

const now = () => (globalThis.performance?.now?.() ?? Date.now());

/** A worker running the runtime: call(type, message) → its answer. */
class RuntimeWorker {
  constructor(onStage) {
    this.worker = new Worker(WORKER_URL, { type: 'module', name: 'yolo-engine' });
    this.pending = new Map();
    this.next = 1;
    this.onStage = onStage;
    this.worker.onmessage = (event) => {
      const m = event.data;
      if (m.type === 'stage') { this.onStage?.(m.stage); return; }
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.ok) p.resolve(m.value);
      else {
        const error = new Error(m.error);
        if (m.stack) error.stack = m.stack;
        p.reject(error);
      }
    };
    this.worker.onerror = (event) => {
      event.preventDefault?.();
      this.fail(new Error(event.message || 'the inference worker stopped'));
    };
  }

  call(type, message = {}, transfer = []) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...message, id, type }, transfer);
    });
  }

  fail(error) {
    for (const p of this.pending.values()) p.reject(error);
    this.pending.clear();
  }

  terminate() {
    this.worker.terminate();
    this.fail(new Error('the model was released'));
  }
}

export class YoloEngine {
  constructor() {
    this.worker = null;
    this.model = null;
    this.info = null;
    this.backend = 'wasm';
    this.name = '';
    this.bytes = 0;
    this.runtime = '';
    // Calls wait their turn: a load during a run replaces the worker only after the run.
    this.turn = Promise.resolve();
  }

  get loaded() { return Boolean(this.worker && this.model); }

  exclusive(task) {
    const run = this.turn.then(task, task);
    this.turn = run.catch(() => {});
    return run;
  }

  /**
   * Loads a model file in a new worker (the old one, and its memory, is let go first).
   * `backend` falls back to WebAssembly when the browser cannot use it. `onStage(name)` is told each
   * step (LOAD_STAGES); `warmup` runs the model once so the first picture is not the slow one.
   * @returns the model description (models.js)
   */
  async load(data, { name = 'model.onnx', backend = 'wasm', onStage = null, warmup = false } = {}) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    return this.exclusive(async () => {
      onStage?.('release');
      this.#release();
      const worker = new RuntimeWorker(onStage);
      let info;
      let model;
      try {
        const answer = await worker.call('load', { bytes, backend, ortUrl: ORT_URL, ortDir: ORT_DIR, threads: runtimeThreads() });
        info = answer.info;
        model = describeModel(info, name);
        if (warmup && !model.dynamic) {
          onStage?.('warmup');
          const [h, w] = model.imgsz;
          const input = new Float32Array(3 * h * w);
          await worker.call('run', { input, dims: [1, 3, h, w], inputName: model.inputName, inputType: model.inputType, outputNames: model.outputNames }, [input.buffer]);
        }
        worker.onStage = null;
        this.worker = worker;
        this.backend = answer.backend;
        this.runtime = answer.runtime;
      } catch (error) {
        worker.terminate();
        throw error;
      }
      this.fellBack = this.backend !== backend;
      this.info = info;
      this.model = model;
      this.name = name;
      this.bytes = bytes.length;
      return model;
    });
  }

  /** Lets the model go: its worker ends and all of its memory is freed. */
  dispose() { return this.exclusive(() => this.#release()); }

  #release() {
    const w = this.worker;
    this.worker = null;
    this.model = null;
    this.info = null;
    this.name = '';
    this.bytes = 0;
    w?.terminate();
  }

  /** Runs the model on a prepared input (Float32 CHW); returns plain outputs in output order. */
  async infer(input, model = this.model) {
    return this.exclusive(async () => {
      if (!this.worker) throw new Error('no model loaded');
      const m = this.model;
      // Another model was loaded while this input waited: it was prepared for the old one.
      if (m !== model) return null;
      const dims = [1, 3, m.imgsz[0], m.imgsz[1]];
      const { outputs } = await this.worker.call('run', { input, dims, inputName: m.inputName, inputType: m.inputType, outputNames: m.outputNames }, [input.buffer]);
      return outputs;
    });
  }

  /**
   * One picture through the model: preparation, inference, decoding, with the time each took.
   * @returns {{ result, geometry, timing: { pre, infer, post, total } }}
   */
  async predict(source, options = {}) {
    for (let attempt = 0; ; attempt++) {
      if (!this.loaded) throw new Error('no model loaded');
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
