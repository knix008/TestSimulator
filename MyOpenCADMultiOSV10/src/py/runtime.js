// Python scripting, the Pyodide side: starts a Python (Pyodide) with the program's modules (App, Gui, Part …)
// and runs code, completions and add-on commands. The worker (src/py/worker.js) uses it in the app, the tests
// use it under Node. `hostCall(op, json)` is the way to the program: it answers with JSON text, or a promise
// of it (Python then waits on WebAssembly stack switching).
import { servePackagesFromCache } from '../platform/web-packages.js';

/** The Python module files (name → source) live under /myapp in Python's file system. */
export const MODULE_DIR = '/myapp';

/**
 * Starts Python. loadPyodide: Pyodide's loader; indexURL: where its files are; sources: { 'App.py': text … };
 * hostCall(op, json) → text | Promise<text>; out(text, stream) receives printed lines.
 */
export async function startPython(loadPyodide, { indexURL, packageBaseUrl = '', sources, hostCall, out, version = '1.0.0', macroDir = '', onStage = () => {} }) {
  onStage('runtime');
  // Web version: wheels installed in Settings › Packages come from the browser's cache, not the internet.
  servePackagesFromCache();
  // packageBaseUrl: where its packages (numpy …) are — the app's package folder, or the CDN of the same release on the web.
  const py = await loadPyodide({ indexURL, ...(packageBaseUrl ? { packageBaseUrl } : {}), fullStdLib: false, stdout: (line) => out(line, 'stdout'), stderr: (line) => out(line, 'stderr') });
  onStage('modules');
  py.FS.mkdirTree(MODULE_DIR);
  for (const [name, text] of Object.entries(sources)) py.FS.writeFile(`${MODULE_DIR}/${name}`, text);
  py.registerJsModule('_myapp_host', { call: hostCall });
  py.globals.set('_myapp_setup', py.toPy([version, macroDir]));
  py.runPython(`import sys\nif '${MODULE_DIR}' not in sys.path: sys.path.insert(0, '${MODULE_DIR}')\nimport _runner\n_runner.setup(*_myapp_setup)\ndel _myapp_setup`);
  onStage('ready');
  return new PythonSession(py);
}

export class PythonSession {
  constructor(py) {
    this.py = py;
    this.runner = py.pyimport('_runner');
  }

  /** Loads the packages a script imports (numpy …) before it runs: they must be where packageBaseUrl points. */
  async loadPackages(code, out = () => {}) {
    await this.py.loadPackagesFromImports(code, { messageCallback: (text) => out(text, 'stdout'), errorCallback: (text) => out(text, 'stderr') });
    return true;
  }

  /** Can a script wait for the program here (stack switching)? */
  get canWait() {
    try { return Boolean(this.py.runPython('from pyodide.ffi import can_run_sync\ncan_run_sync')); } catch { return false; }
  }

  /**
   * Replay mode (no stack switching, Python on the main thread): `take()` gives the promise of the call the
   * program answers later (replayHostCall). Calls then never wait inside Python: the attempt stops, the answer
   * is awaited here, and the script runs again from the start with every earlier answer replayed.
   */
  replay(take) {
    this.take = take;
    this.stopRequested = false;
    this.runner.replay_mode();
  }

  async attempts(fn, args) {
    const bridge = this.py.pyimport('_bridge');
    this.stopRequested = false;
    for (let n = 1; ; n++) {
      this.py.globals.set('_myapp_args', this.py.toPy([fn, ...args]));
      let text;
      try { text = this.py.runPython('import _runner\n_runner.attempt(*_myapp_args)'); } finally { try { this.py.globals.delete('_myapp_args'); } catch { /* gone */ } }
      const r = JSON.parse(text);
      if (!r.pending) return r.value;
      const waiting = this.take?.();
      if (!waiting) { this.runner.abandon(); throw new Error('the program did not answer a call'); }
      const answer = await waiting;
      // A long script gives the window a moment now and then (input, Stop).
      if (n % 25 === 0) await new Promise((resolve) => { setTimeout(resolve, 0); });
      if (this.stopRequested) { this.runner.abandon(); this.stopRequested = false; return JSON.stringify({ ok: false, error: 'KeyboardInterrupt', stopped: true }); }
      bridge.feed(answer);
    }
  }

  async callAsync(fn, args) {
    if (this.take) return this.attempts(fn, args);
    // runPythonAsync gives the call a stack that can be suspended while the program answers.
    this.py.globals.set('_myapp_args', this.py.toPy(args));
    try {
      return await this.py.runPythonAsync(`import _runner\n_runner.${fn}(*_myapp_args)`);
    } finally {
      try { this.py.globals.delete('_myapp_args'); } catch { /* gone */ }
    }
  }

  /**
   * Runs source text. mode: 'console' (the last expression's value is printed) or 'exec'; fresh: a namespace of
   * its own (a macro file). → { ok, error }
   */
  async run(code, { filename = '<console>', mode = 'exec', fresh = false, debug = null } = {}) {
    return JSON.parse(await this.callAsync('run', [String(code), filename, mode, fresh, debug ? JSON.stringify(debug) : null]));
  }

  isComplete(code) {
    return Boolean(this.runner.is_complete(String(code)));
  }

  /** Completions of the name or attribute path at the end of `text`. */
  async complete(text) {
    return JSON.parse(await this.callAsync('complete', [String(text)]));
  }

  /** Runs an add-on command (Gui.addCommand). */
  async invoke(name) {
    return JSON.parse(await this.callAsync('invoke', [String(name)]));
  }

  reset() { this.runner.reset(); }

  configure({ macroDir = null } = {}) { this.runner.configure(macroDir); }
}

/**
 * The host's side of replay mode: `call(op, json)` answers at once when the program can (text), else hands
 * Python a promise (Python stops the attempt) that `take()` then gives to the waiting loop.
 */
export function replayHostCall(host) {
  let pending = null;
  return {
    call(op, json) {
      const r = host.callNow(op, JSON.parse(json));
      if (r && typeof r.then === 'function') { pending = r.then((x) => JSON.stringify(x)); return pending; }
      return JSON.stringify(r);
    },
    take() { const p = pending; pending = null; return p; },
  };
}

/** The script modules in load order (each file's text comes from the build or the file system). */
export const MODULE_FILES = ['_bridge.py', 'Units.py', 'App.py', 'Part.py', 'Sketcher.py', 'Spreadsheet.py', 'Mesh.py', 'Draft.py', 'Plot.py', 'Gui.py', '_runner.py'];
