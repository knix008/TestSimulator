// The web build's solver: the Rust core compiled to WebAssembly, run off the page's thread.
// Messages in: { id, job } | { skip: id } · out: { id, progress: [fraction, key] } | { id, result: ArrayBuffer } | { id, error }.
//
// Jobs wait in a queue and the next one is taken only after every message that has come meanwhile is
// read: a job superseded before it started ({ skip: id }, a newer preview mesh of the same model) is
// answered 'superseded' at once instead of being computed for nothing.
import init, { run_job } from './pkg/sim_wasm.js';

let ready = null;
let current = null;
const queue = [];
const skipped = new Set();
let pumping = false;
globalThis.__simProgress = (fraction, key) => {
  if (current) postMessage({ id: current, progress: [fraction, key] });
  return true;
};

async function pump() {
  pumping = false;
  const next = queue.shift();
  if (!next) return;
  const { id, job } = next;
  if (skipped.delete(id)) {
    postMessage({ id, error: 'superseded' });
  } else {
    try {
      ready ??= init();
      await ready;
      current = id;
      const bytes = run_job(typeof job === 'string' ? job : JSON.stringify(job));
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      postMessage({ id, result: buffer }, [buffer]);
    } catch (error) {
      postMessage({ id, error: String(error?.message ?? error) });
    } finally {
      current = null;
    }
  }
  schedule();
}

/** The next job after the messages waiting now are read (a macrotask: they are delivered first). */
function schedule() {
  if (pumping || !queue.length) return;
  pumping = true;
  setTimeout(pump, 0);
}

self.onmessage = (event) => {
  const { id, job, skip } = event.data;
  if (skip) { if (queue.some((q) => q.id === skip)) skipped.add(skip); return; }
  queue.push({ id, job });
  schedule();
};
