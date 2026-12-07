// The Python worker: Pyodide runs here so that a long script never freezes the window. Every call a script
// makes on the document goes to the main window (src/py/client.js → src/py/host.js) and the script waits for
// the answer — on WebAssembly stack switching, or on a shared buffer when the page is cross-origin isolated.
//
// In:  { type: 'init', baseUrl, packageBaseUrl, version, macroDir, shared? } · { id, type: 'loadPackages', code }  · { id, type: 'run', code, filename, mode, fresh, debug? }
//      { id, type: 'complete', text } · { id, type: 'isComplete', code } · { id, type: 'invoke', name }
//      { id, type: 'configure', macroDir } · { id, type: 'reset' } · { type: 'reply', callId, data }
// Out: { type: 'stage', stage } · { type: 'ready', canWait } · { type: 'out', text, stream } · { type: 'call', callId, op, args, sync }
//      { type: 'more', callId } · { id, type: 'done', value } · { id, type: 'failed', error }
import { MODULE_FILES, startPython } from './runtime.js';
import bridgePy from './python/_bridge.py?raw';
import unitsPy from './python/Units.py?raw';
import appPy from './python/App.py?raw';
import partPy from './python/Part.py?raw';
import sketcherPy from './python/Sketcher.py?raw';
import spreadsheetPy from './python/Spreadsheet.py?raw';
import meshPy from './python/Mesh.py?raw';
import draftPy from './python/Draft.py?raw';
import plotPy from './python/Plot.py?raw';
import guiPy from './python/Gui.py?raw';
import runnerPy from './python/_runner.py?raw';

const TEXTS = [bridgePy, unitsPy, appPy, partPy, sketcherPy, spreadsheetPy, meshPy, draftPy, plotPy, guiPy, runnerPy];
const SOURCES = Object.fromEntries(MODULE_FILES.map((name, i) => [name, TEXTS[i]]));

let session = null;
let callSeq = 0;
const waiting = new Map();
/** Shared buffer (cross-origin isolated pages): [0] answer ready, [1] byte length of this part, [2] more parts follow; data from byte 16. */
let shared = null;

const post = (message) => self.postMessage(message);

function hostCall(op, json) {
  const callId = ++callSeq;
  if (shared) {
    const flags = new Int32Array(shared, 0, 4);
    const bytes = new Uint8Array(shared, 16);
    const parts = [];
    Atomics.store(flags, 0, 0);
    post({ type: 'call', callId, op, args: json, sync: true });
    for (;;) {
      Atomics.wait(flags, 0, 0);
      const n = Atomics.load(flags, 1);
      parts.push(bytes.slice(0, n));
      const more = Atomics.load(flags, 2) === 1;
      Atomics.store(flags, 0, 0);
      if (!more) break;
      post({ type: 'more', callId });
    }
    const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let at = 0;
    for (const p of parts) { all.set(p, at); at += p.length; }
    return new TextDecoder().decode(all);
  }
  return new Promise((resolve) => {
    waiting.set(callId, resolve);
    post({ type: 'call', callId, op, args: json });
  });
}

async function init({ baseUrl, packageBaseUrl, version, macroDir, shared: buffer }) {
  if (buffer && typeof SharedArrayBuffer !== 'undefined' && buffer instanceof SharedArrayBuffer) shared = buffer;
  const { loadPyodide } = await import(/* @vite-ignore */ `${baseUrl}pyodide.mjs`);
  session = await startPython(loadPyodide, {
    indexURL: baseUrl, packageBaseUrl, sources: SOURCES, hostCall, version, macroDir,
    out: (text, stream) => post({ type: 'out', text, stream }),
    onStage: (stage) => post({ type: 'stage', stage }),
  });
  return { canWait: Boolean(shared) || session.canWait };
}

async function handle(m) {
  switch (m.type) {
    case 'init': return init(m);
    case 'run': return session.run(m.code, { filename: m.filename, mode: m.mode, fresh: m.fresh, debug: m.debug ?? null });
    case 'complete': return session.complete(m.text);
    case 'isComplete': return session.isComplete(m.code);
    case 'invoke': return session.invoke(m.name);
    case 'configure': session.configure({ macroDir: m.macroDir }); return null;
    case 'loadPackages': return session.loadPackages(m.code, (text, stream) => post({ type: 'out', text, stream }));
    case 'reset': session.reset(); return null;
    default: throw new Error(`unknown request ${m.type}`);
  }
}

self.onmessage = async (event) => {
  const m = event.data ?? {};
  if (m.type === 'reply') {
    const resolve = waiting.get(m.callId);
    waiting.delete(m.callId);
    resolve?.(m.data);
    return;
  }
  try {
    post({ id: m.id, type: 'done', value: await handle(m) });
  } catch (error) {
    post({ id: m.id, type: 'failed', error: String(error?.message ?? error) });
  }
};
