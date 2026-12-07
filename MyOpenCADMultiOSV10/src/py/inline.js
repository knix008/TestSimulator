// Python scripting without a worker: Pyodide on the main window's thread, for engines that have neither
// WebAssembly stack switching (JSPI) nor cross-origin isolation (the WebKit views of the macOS and Linux
// versions). Scripts are written the same way: a call the program answers at once (most of them — objects,
// properties, sketches, selection) is a plain call; a call that has to wait (recompute, shapes from the
// geometry kernel, files) ends the attempt, the answer is awaited, and the script runs again from the start
// with every answer it already had replayed (src/py/python/_bridge.py, PythonSession.attempts in runtime.js).
//
// Limits: a long pure-Python loop holds the window until it ends (Stop works while a script waits on the
// program); work done in Python before a wait is done again on every attempt; shape handles are released
// when Python restarts. The same interface as PythonClient (src/py/client.js).
import { startPython, replayHostCall } from './runtime.js';
import { pyodideBase } from './client.js';

// Every module under src/py/python (a module added there is found without a change here).
const FILES = import.meta.glob('./python/*.py', { query: '?raw', import: 'default', eager: true });
const SOURCES = Object.fromEntries(Object.entries(FILES).map(([p, text]) => [p.split('/').pop(), text]));

const RUNTIME_KEY = 'myopencad.python.runtime';

/**
 * Where Python runs: 'worker' (stack switching, or a shared buffer on a cross-origin isolated page) or
 * 'inline' (neither). `?pyruntime=inline` in the address, or the stored choice, forces the inline way (tests).
 */
export function pythonRuntimeKind() {
  let forced = null;
  try { forced = new URL(globalThis.location?.href ?? 'http://localhost/').searchParams.get('pyruntime'); } catch { /* none */ }
  try { forced ??= globalThis.localStorage?.getItem(RUNTIME_KEY); } catch { /* none */ }
  if (forced === 'inline' || forced === 'worker') return forced;
  const shared = Boolean(globalThis.crossOriginIsolated) && typeof SharedArrayBuffer === 'function';
  const jspi = typeof globalThis.WebAssembly?.Suspending === 'function';
  return shared || jspi ? 'worker' : 'inline';
}

export class InlinePythonClient {
  constructor({ host, onOutput = () => {}, onStage = () => {}, version = '1.0.0', macroDir = '', packageBaseUrl = '' }) {
    this.host = host;
    this.packageBaseUrl = packageBaseUrl;
    this.onOutput = onOutput;
    this.onStage = onStage;
    this.version = version;
    this.macroDir = macroDir;
    this.session = null;
    this.starting = null;
    this.queue = Promise.resolve();
    this.running = 0;
    this.generation = 0;
    this.inline = true;
  }

  get started() { return Boolean(this.session) && !this.starting; }
  get busy() { return this.running > 0; }

  start() {
    if (this.session && !this.starting) return Promise.resolve();
    this.starting ??= (async () => {
      try {
        const base = pyodideBase();
        const { loadPyodide } = await import(/* @vite-ignore */ `${base}pyodide.mjs`);
        const bridge = replayHostCall(this.host);
        const session = await startPython(loadPyodide, {
          indexURL: base, packageBaseUrl: this.packageBaseUrl, sources: SOURCES, hostCall: bridge.call, version: this.version, macroDir: this.macroDir,
          out: (text, stream) => this.onOutput(text, stream), onStage: (stage) => this.onStage(stage),
        });
        session.replay(bridge.take);
        this.session = session;
        this.generation++;
      } finally {
        this.starting = null;
      }
    })();
    return this.starting;
  }

  enqueue(work) {
    const job = this.queue.then(async () => {
      await this.start();
      this.running++;
      try { return await work(this.session); } finally { this.running--; }
    });
    this.queue = job.catch(() => {});
    return job;
  }

  run(code, { filename = '<console>', mode = 'exec', fresh = false, debug = null } = {}) { return this.enqueue((s) => s.run(code, { filename, mode, fresh, debug })); }

  loadPackages(code) { return this.enqueue((s) => s.loadPackages(code, (text, stream) => this.onOutput(text, stream))); }

  complete(text) { return this.enqueue((s) => s.complete(text)); }

  isComplete(code) { return this.enqueue((s) => s.isComplete(code)); }

  invoke(name) { return this.enqueue((s) => s.invoke(name)); }

  configure(macroDir) {
    this.macroDir = macroDir;
    return this.session ? this.enqueue((s) => s.configure({ macroDir })) : Promise.resolve();
  }

  reset() { return this.session ? this.enqueue((s) => s.reset()) : Promise.resolve(); }

  /** Python on the main thread cannot be ended: the session stays (with its add-on commands). */
  kill() {}

  /** Stops the running script at its next wait on the program. */
  stop() {
    if (!this.session || !this.busy) return false;
    this.session.stopRequested = true;
    return true;
  }
}
