// The neural denoiser in the browser: a picture is cut into strips, one for each spare CPU, whose workers pass each other their border rows.
import { denoiseRuns, denoiseSpeed, denoiseTask, tilesFor, weightsFile } from '../core/denoise.js';

const REST = 45000; // Workers with nothing to do for this long are let go, and their memory with them.
const MOST = 1536; // Pixels a side at once: larger pictures go in parts.
const files = new Map();
let pool = [];
let cardWorker = null;
let cardFails = null; // Why this machine's graphics card is not asked again.
let resting = null;
let turn = Promise.resolve();
let report = null;

const base = () => new URL('denoise/', globalThis.document?.baseURI ?? globalThis.location.href);
/** The bytes of a weights file, fetched once. */
export function loadWeights(file) {
  if (!files.has(file)) {
    files.set(file, fetch(new URL(file, base())).then(async (r) => {
      if (!r.ok) throw new Error(`The denoiser's weights (${file}) could not be read`);
      return new Uint8Array(await r.arrayBuffer());
    }).catch((error) => { files.delete(file); throw error; }));
  }
  return files.get(file);
}

const release = () => { for (const w of pool) w.worker.terminate(); pool = []; cardWorker?.worker.terminate(); cardWorker = null; };
const aborted = () => Object.assign(new Error('Cancelled'), { cancelled: true });

function hire(count) {
  while (pool.length < count) pool.push({ worker: new Worker(new URL('./denoise-worker.js', import.meta.url), { type: 'module' }), has: new Set() });
  return pool.slice(0, count);
}

const rowsOf = (image, y0, y1) => image && { width: image.width, height: y1 - y0, data: image.data.slice(y0 * image.width * 4, y1 * image.width * 4) };

/** One area of the picture through the workers. */
function area(task, tile, file, weights, threads, out, signal, onStep) {
  const units = tile.h / 16;
  const count = Math.max(1, Math.min(threads, units));
  const workers = hire(count);
  const channels = Array.from({ length: count - 1 }, () => new MessageChannel());
  return new Promise((resolve, reject) => {
    let left = count;
    const stop = (error) => { signal?.removeEventListener('abort', onAbort); release(); reject(error); };
    const onAbort = () => stop(aborted());
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort);
    workers.forEach((w, i) => {
      const [top, bottom] = [Math.floor((i * units) / count) * 16, Math.floor(((i + 1) * units) / count) * 16];
      // The picture's rows of this strip; below the picture there are none, only the filling up to a multiple of 16.
      const [y0, y1] = [Math.min(task.height, tile.y + top), Math.min(task.height, tile.y + bottom)];
      w.worker.onerror = (e) => stop(new Error(e.message || 'The denoiser failed'));
      w.worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'failed') stop(new Error(m.message));
        else if (m.type === 'step') onStep?.(m.done);
        else if (m.type === 'done') {
          const [a, b] = [Math.max(y0, tile.from.y0), Math.min(y1, tile.from.y1)];
          for (let y = a; y < b; y++) out.data.set(m.data.subarray(((y - y0) * task.width + tile.from.x0) * 4, ((y - y0) * task.width + tile.from.x1) * 4), (y * task.width + tile.from.x0) * 4);
          if (--left === 0) { signal?.removeEventListener('abort', onAbort); resolve(); }
        }
      };
      const part = { ...task, height: y1 - y0, main: rowsOf(task.main, y0, y1), albedo: rowsOf(task.albedo, y0, y1), normal: rowsOf(task.normal, y0, y1) };
      const [above, below] = [channels[i - 1]?.port2 ?? null, channels[i]?.port1 ?? null];
      const fresh = !w.has.has(file);
      w.has.add(file);
      w.worker.postMessage({ job: i, file, weights: fresh ? weights : null, task: part, x: tile.x, w: tile.w, h: bottom - top, from: { x0: tile.from.x0, x1: tile.from.x1, y0: 0, y1: y1 - y0 }, above, below }, [above, below, part.main.data.buffer, part.albedo?.data.buffer, part.normal?.data.buffer].filter(Boolean));
    });
  });
}

/** The whole picture on the graphics card, in a worker of its own. */
function onCard(task, file, weights, signal, onStep) {
  cardWorker ??= { worker: new Worker(new URL('./denoise-worker.js', import.meta.url), { type: 'module' }), has: new Set() };
  const { worker, has } = cardWorker;
  return new Promise((resolve, reject) => {
    const end = (error, data = null) => { signal?.removeEventListener('abort', onAbort); if (error) { worker.terminate(); cardWorker = null; reject(error); } else resolve({ width: task.width, height: task.height, data }); };
    const onAbort = () => end(aborted());
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort);
    worker.onerror = (e) => end(new Error(e.message || 'The denoiser failed'));
    worker.onmessage = ({ data: m }) => { if (m.type === 'step') onStep?.(m.done); else if (m.type === 'failed') end(new Error(m.message)); else { report.card = m.name; end(null, m.data); } };
    worker.postMessage({ card: true, job: 0, file, weights: has.has(file) ? null : weights, task });
    has.add(file);
  });
}

async function once(request, quality, { threads, device, signal, onProgress }) {
  const task = denoiseTask(request);
  const file = weightsFile(task.kind, quality);
  const weights = await loadWeights(file);
  if (device === 'GPU' && !cardFails) {
    const made = await onCard(task, file, weights, signal, onProgress).catch((error) => { if (error.cancelled) throw error; cardFails = error.message; return null; });
    if (made) { report.device = 'GPU'; return made; }
  }
  if (signal?.aborted) throw aborted();
  report.device = 'CPU';
  const out = { width: task.width, height: task.height, data: new Float32Array(task.width * task.height * 4) };
  const tiles = tilesFor(task.width, task.height, file.includes('_large') ? 112 : 96, MOST);
  for (const [i, tile] of tiles.entries()) await area(task, tile, file, weights, threads, out, signal, (done) => onProgress?.((i + done) / tiles.length));
  return out;
}

/**
 * Denoises a picture. `color`: linear RGBA floats; `albedo`, `normal` (−1…1) help it; `prefilter`: 'NONE', 'FAST' or 'ACCURATE'; `quality`: 'HIGH',
 * 'BALANCED' or 'FAST'; `device`: 'CPU', or 'GPU' (the CPU takes over when the card cannot). Alpha is left as it is.
 */
export function denoise(request, { quality = 'HIGH', device = 'CPU', threads = 0, signal = null, onProgress = null } = {}) {
  const job = turn.then(async () => {
    clearTimeout(resting);
    if (signal?.aborted) throw aborted();
    const began = performance.now();
    report = { device: null, speed: denoiseSpeed(), ms: 0, quality };
    const count = threads || Math.max(1, Math.min(16, (navigator.hardwareConcurrency || 4) - 1));
    const runs = denoiseRuns(request);
    const done = {};
    try {
      for (const [i, run] of runs.entries()) done[run.name] = await once(run.request(done), quality, { threads: count, device, signal, onProgress: (f) => onProgress?.((i + f) / runs.length) });
    } finally { resting = setTimeout(release, REST); resting.unref?.(); }
    report.ms = performance.now() - began;
    return done.color;
  });
  turn = job.catch(() => {});
  return job;
}
/** How the last denoise went: { device, card, speed, ms, quality, cardFails }. */
export const denoiseReport = () => report && { ...report, cardFails };
