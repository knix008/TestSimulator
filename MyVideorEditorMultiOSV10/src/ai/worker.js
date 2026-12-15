// The AI worker: runs the speech recognition and cut-out models off the page's thread, so the editor
// stays responsive. The machine-learning library arrives as bytes from the page (downloaded once,
// cached) and is imported through a blob: URL; every file it fetches (its WebAssembly runtime, the
// models) goes through the page's cache (ai/store.js) by messages, so the second time nothing is
// downloaded and it works offline.
//
// page → worker  { id, type: 'init', library, wasmPaths, threads }
//                { id, type: 'load', what: 'speech' | 'cutout' | 'voice', model }
//                { id, type: 'transcribe', audio, rate, language, model, pieces }
//                { id, type: 'segment', rgba, width, height, model }
//                { id, type: 'speak', text, style, steps, speed, model }
//                { id, type: 'net', model, inputs: { name: { data, dims } } }
//                { type: 'cache-reply', rid, bytes }
// worker → page  { id, type: 'progress', data } · { id, type: 'result', data } · { id, type: 'error', message }
//                { type: 'cache-get', rid, key } · { type: 'cache-put', key, bytes }

let lib = null;
let pending = 0;
const waiting = new Map();
const loaded = new Map(); // key → Promise<pipeline | { model }>

function ask(key) {
  const rid = ++pending;
  return new Promise((resolve) => { waiting.set(rid, resolve); postMessage({ type: 'cache-get', rid, key }); });
}

/** The library's cache hook (match / put like the Web Cache API). */
const pageCache = {
  async match(request) {
    const key = typeof request === 'string' ? request : request.url;
    const bytes = await ask(key);
    return bytes ? new Response(bytes, { headers: { 'content-length': String(bytes.byteLength) } }) : undefined;
  },
  async put(request, response) {
    const key = typeof request === 'string' ? request : request.url;
    const bytes = await response.arrayBuffer();
    postMessage({ type: 'cache-put', key, bytes }, [bytes]);
  },
};

let currentId = 0;
const progress = (data) => postMessage({ id: currentId, type: 'progress', data });

async function init({ library, wasmPaths, threads }) {
  if (lib) return true;
  const url = URL.createObjectURL(new Blob([library], { type: 'text/javascript' }));
  lib = await import(url);
  const { env } = lib;
  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.useBrowserCache = false;
  env.useCustomCache = true;
  env.customCache = pageCache;
  env.useWasmCache = true;
  const wasm = env.backends.onnx.wasm;
  wasm.wasmPaths = { ...wasmPaths };
  wasm.numThreads = threads ?? 1;
  wasm.proxy = false;
  return true;
}

const fileProgress = (stage) => (event) => {
  if (event?.status === 'progress' || event?.status === 'done' || event?.status === 'initiate') progress({ stage, file: event.file, loaded: event.loaded ?? 0, total: event.total ?? 0, status: event.status });
};

function load(what, model) {
  const key = `${what}:${model.id}:${model.revision}:${JSON.stringify(model.dtype)}`;
  if (!loaded.has(key)) {
    const options = { revision: model.revision, dtype: model.dtype, device: 'wasm', progress_callback: fileProgress(what) };
    const promise = what === 'speech'
      ? lib.pipeline('automatic-speech-recognition', model.id, options)
      : what === 'voice' ? lib.pipeline('text-to-speech', model.id, options)
      : model.file
        // A repository with just the ONNX file: its place and a plain configuration are given here.
        ? lib.AutoModel.from_pretrained(model.id, { ...options, dtype: 'fp32', subfolder: model.folder ?? '', model_file_name: model.file, config: { model_type: 'custom' } }).then((m) => ({ model: m }))
        : lib.AutoModel.from_pretrained(model.id, { ...options, config: model.config }).then((m) => ({ model: m }));
    loaded.set(key, promise);
    promise.catch(() => loaded.delete(key));
  }
  return loaded.get(key);
}

async function transcribe({ audio, rate, language, model, pieces }) {
  const asr = await load('speech', model);
  const chunks = [];
  const list = pieces?.length ? pieces : [{ from: 0, to: audio.length }];
  for (let i = 0; i < list.length; i += 1) {
    progress({ stage: 'transcribe', done: i, total: list.length });
    const piece = audio.subarray(list[i].from, list[i].to);
    const offset = list[i].from / rate;
    const out = await asr(piece, { language: language || null, task: 'transcribe', return_timestamps: true, chunk_length_s: 30 });
    for (const chunk of out?.chunks ?? []) {
      const [start, end] = chunk.timestamp ?? [0, null];
      chunks.push({ text: chunk.text, timestamp: [start + offset, end == null ? null : end + offset] });
    }
    if (!out?.chunks?.length && out?.text?.trim()) chunks.push({ text: out.text, timestamp: [offset, list[i].to / rate] });
  }
  progress({ stage: 'transcribe', done: list.length, total: list.length });
  return { chunks };
}

async function segment({ rgba, width, height, model }) {
  const { model: net } = await load('cutout', model);
  const plane = width * height;
  const input = new Float32Array(plane * 3);
  // RGB, scaled to -1…1 (mean 0.5, deviation 0.5), channels first.
  for (let i = 0, j = 0; i < plane; i += 1, j += 4) {
    input[i] = rgba[j] / 127.5 - 1;
    input[plane + i] = rgba[j + 1] / 127.5 - 1;
    input[2 * plane + i] = rgba[j + 2] / 127.5 - 1;
  }
  const tensor = new lib.Tensor('float32', input, [1, 3, height, width]);
  const name = net.sessions?.model?.inputNames?.[0] ?? 'input';
  const outputs = await net({ [name]: tensor });
  const out = outputs.output ?? Object.values(outputs)[0];
  const values = out.data;
  const alpha = new Uint8Array(plane);
  for (let i = 0; i < plane; i += 1) alpha[i] = Math.max(0, Math.min(255, Math.round(values[i] * 255)));
  return { alpha, width, height };
}

/** One sentence aloud: `style` is the voice ([n × 128]). */
async function speak({ text, style, steps, speed, model }) {
  const tts = await load('voice', model);
  const said = await tts(text, { speaker_embeddings: new lib.Tensor('float32', style, [1, style.length / 128, 128]), num_inference_steps: steps, speed });
  const data = Float32Array.from(said.audio);
  return { data, dims: [1, data.length], rate: said.sampling_rate };
}

/** Runs a model as it is: plain arrays in, the first output out (`all`: every output by its name). */
async function net({ model, inputs, all = false }) {
  const { model: run } = await load('photo', model);
  const tensors = Object.fromEntries(Object.entries(inputs).map(([name, { data, dims }]) => [name, new lib.Tensor('float32', data, dims)]));
  const answer = await run(tensors);
  if (all) return Object.fromEntries(Object.entries(answer).map(([name, x]) => [name, { data: Float32Array.from(x.data), dims: [...x.dims] }]));
  const out = Object.values(answer)[0];
  return { data: Float32Array.from(out.data), dims: [...out.dims] };
}

const tasks = { init, load: ({ what, model }) => load(what, model).then(() => true), transcribe, segment, speak, net };

self.onmessage = async (event) => {
  const message = event.data;
  if (message?.type === 'cache-reply') {
    waiting.get(message.rid)?.(message.bytes ?? null);
    waiting.delete(message.rid);
    return;
  }
  const task = tasks[message?.type];
  if (!task) return;
  currentId = message.id;
  try {
    const data = await task(message);
    postMessage({ id: message.id, type: 'result', data }, data?.alpha ? [data.alpha.buffer] : data?.dims ? [data.data.buffer] : []);
  } catch (error) {
    postMessage({ id: message.id, type: 'error', message: String(error?.message ?? error), stack: String(error?.stack ?? '') });
  }
};
