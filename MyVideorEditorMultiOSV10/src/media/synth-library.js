// Makes the sound of a library item ('music' or 'sound' and its id) on demand. The first presets keep
// their original recipes (synth.js); the rest come from synth-music.js and synth-sounds.js.
// `synthesize` runs here; `synthesizeAsync` runs it in a worker so the page never stalls while a long
// piece is written (falling back to this thread when workers are not available).
import { MUSIC, SOUNDS } from '../domain/presets.js';
import { musicById, soundById } from '../domain/presets-audio.js';
import { makeMusic, makeSound } from './synth.js';
import { makeGenreMusic } from './synth-music.js';
import { makeFamilySound } from './synth-sounds.js';

const OLD_SOUNDS = new Set(SOUNDS.map((s) => s.id));

/** { rate, channels } for a library item, or null when the kind is not audio. */
export function synthesize(kind, id) {
  if (kind === 'music') {
    const def = musicById(id) ?? MUSIC[0];
    return def.style ? makeMusic(def) : makeGenreMusic(def);
  }
  if (kind === 'sound') {
    const def = soundById(id);
    return !def || OLD_SOUNDS.has(id) ? makeSound(id) : makeFamilySound(def);
  }
  return null;
}

let worker = null;
let broken = false;
let next = 1;
const waiting = new Map();

function failAll() {
  broken = true;
  worker?.terminate();
  worker = null;
  for (const [, job] of waiting) { try { job.resolve(synthesize(job.kind, job.id)); } catch (error) { job.reject(error); } }
  waiting.clear();
}

function startWorker() {
  if (worker || broken) return worker;
  try {
    worker = new Worker(new URL('./synth-worker.js', import.meta.url), { type: 'module', name: 'myvideoeditor-synth' });
  } catch {
    broken = true;
    return null;
  }
  worker.onmessage = ({ data }) => {
    const job = waiting.get(data.seq);
    if (!job) return;
    waiting.delete(data.seq);
    if (data.error) job.reject(new Error(data.error));
    else job.resolve(data.channels ? { rate: data.rate, channels: data.channels } : null);
  };
  worker.onerror = (event) => { event.preventDefault?.(); failAll(); };
  return worker;
}

/** The same as `synthesize`, off the page's thread when it can be. */
export function synthesizeAsync(kind, id) {
  if (typeof Worker === 'undefined' || !startWorker()) return Promise.resolve().then(() => synthesize(kind, id));
  return new Promise((resolve, reject) => {
    const seq = next++;
    waiting.set(seq, { kind, id, resolve, reject });
    worker.postMessage({ seq, kind, id });
  });
}
