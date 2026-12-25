// A second engine beside the page: the long analyses run here, on a copy of the building.
// In: { text, tasks: [[name, args]…], keep }   Out: { ready }, { at, value | error, ms }… and { end, text }.
import { start, ask, bytes } from './engine.js';

const ready = start();
self.onmessage = async ({ data }) => {
  try {
    await ready;
    ask('open', { text: data.text });
  } catch (e) { self.postMessage({ fail: String(e?.message ?? e) }); return; }
  for (const [at, [name, args]] of data.tasks.entries()) {
    const from = performance.now();
    self.postMessage({ begin: at });
    try { self.postMessage({ at, value: ask(name, args), ms: performance.now() - from }); } catch (e) { self.postMessage({ at, error: String(e?.message ?? e), ms: performance.now() - from }); }
  }
  self.postMessage({ end: true, text: data.keep ? new TextDecoder().decode(bytes('save')) : null });
};
