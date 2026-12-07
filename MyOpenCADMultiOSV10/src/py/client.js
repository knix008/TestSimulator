// Python scripting, the main window's end: starts the Python worker the first time Python is used (the app's
// first start does not load it), answers the worker's calls with the host (src/py/host.js) and queues the
// requests (one script at a time). stop() ends a running script by ending the worker; the next use starts a
// new one.

/** Where the bundled Pyodide files are (dist/pyodide/, served by the dev server from node_modules). */
export const pyodideBase = () => new URL('./pyodide/', globalThis.location?.href ?? 'http://localhost/').href;

export class PythonClient {
  /**
   * host: createPyHost(…); onOutput(text, stream); onStage(stage) while starting ('runtime', 'modules', 'ready');
   * version, macroDir: what App.Version() and App.getUserMacroDir() say.
   */
  constructor({ host, onOutput = () => {}, onStage = () => {}, version = '1.0.0', macroDir = '', workerUrl = null, packageBaseUrl = '' }) {
    this.host = host;
    this.packageBaseUrl = packageBaseUrl;
    this.onOutput = onOutput;
    this.onStage = onStage;
    this.version = version;
    this.macroDir = macroDir;
    this.workerUrl = workerUrl;
    this.worker = null;
    this.starting = null;
    this.requests = new Map();
    this.seq = 0;
    this.queue = Promise.resolve();
    this.running = 0;
    this.shared = null;
    this.parts = new Map();
  }

  get started() { return Boolean(this.worker) && !this.starting; }
  get busy() { return this.running > 0; }

  /** Starts the worker and Python (once). */
  start() {
    if (this.worker && !this.starting) return Promise.resolve();
    this.starting ??= (async () => {
      const worker = this.workerUrl ? new Worker(this.workerUrl, { type: 'module' }) : new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      this.worker = worker;
      worker.onmessage = (event) => this.receive(event.data);
      worker.onerror = (event) => this.failAll(String(event?.message ?? 'the Python worker stopped'));
      // A shared buffer lets the worker wait without stack switching (cross-origin isolated pages only).
      this.shared = globalThis.crossOriginIsolated && typeof SharedArrayBuffer === 'function' ? new SharedArrayBuffer(16 + (1 << 20)) : null;
      try {
        const info = await this.request({ type: 'init', baseUrl: pyodideBase(), packageBaseUrl: this.packageBaseUrl, version: this.version, macroDir: this.macroDir, shared: this.shared });
        if (!info?.canWait) throw new Error('python.noStackSwitching');
        // Each start is a new Python: add-on scripts registered in an earlier one are not in it.
        this.generation = (this.generation ?? 0) + 1;
      } catch (error) {
        this.kill();
        throw error;
      } finally {
        this.starting = null;
      }
    })();
    return this.starting;
  }

  request(message) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.requests.set(id, { resolve, reject });
      this.worker.postMessage({ ...message, id });
    });
  }

  /** Queued: one request at a time (a script waiting on the host must not be interleaved with another). */
  enqueue(message) {
    const job = this.queue.then(async () => {
      await this.start();
      this.running++;
      try { return await this.request(message); } finally { this.running--; }
    });
    this.queue = job.catch(() => {});
    return job;
  }

  async receive(m) {
    if (m.type === 'call') {
      const answer = JSON.stringify(await this.host.call(m.op, JSON.parse(m.args)));
      if (m.sync && this.shared) this.writeShared(m.callId, new TextEncoder().encode(answer));
      else this.worker?.postMessage({ type: 'reply', callId: m.callId, data: answer });
      return;
    }
    if (m.type === 'more') { this.writeShared(m.callId, null); return; }
    if (m.type === 'out') { this.onOutput(m.text, m.stream); return; }
    if (m.type === 'stage') { this.onStage(m.stage); return; }
    const r = this.requests.get(m.id);
    if (!r) return;
    this.requests.delete(m.id);
    if (m.type === 'done') r.resolve(m.value);
    else r.reject(new Error(m.error));
  }

  /** Puts (the next part of) an answer in the shared buffer and wakes the worker. */
  writeShared(callId, bytes) {
    const flags = new Int32Array(this.shared, 0, 4);
    const room = this.shared.byteLength - 16;
    const rest = bytes ?? this.parts.get(callId) ?? new Uint8Array(0);
    const part = rest.subarray(0, room);
    new Uint8Array(this.shared, 16).set(part);
    const left = rest.subarray(part.length);
    if (left.length) this.parts.set(callId, left); else this.parts.delete(callId);
    Atomics.store(flags, 1, part.length);
    Atomics.store(flags, 2, left.length ? 1 : 0);
    Atomics.store(flags, 0, 1);
    Atomics.notify(flags, 0);
  }

  failAll(error) {
    for (const r of this.requests.values()) r.reject(new Error(error));
    this.requests.clear();
  }

  /** Runs code → { ok, error, stopped }. mode 'console' prints the last expression's value; fresh: own namespace. */
  run(code, { filename = '<console>', mode = 'exec', fresh = false, debug = null } = {}) {
    return this.enqueue({ type: 'run', code, filename, mode, fresh, debug });
  }

  /** Loads the packages `code` imports (numpy …) from packageBaseUrl. */
  loadPackages(code) { return this.enqueue({ type: 'loadPackages', code }); }

  complete(text) { return this.enqueue({ type: 'complete', text }); }

  isComplete(code) { return this.enqueue({ type: 'isComplete', code }); }

  invoke(name) { return this.enqueue({ type: 'invoke', name }); }

  configure(macroDir) {
    this.macroDir = macroDir;
    return this.worker ? this.enqueue({ type: 'configure', macroDir }) : Promise.resolve();
  }

  /** A fresh console namespace (the modules stay loaded). */
  reset() { return this.worker ? this.enqueue({ type: 'reset' }) : Promise.resolve(); }

  kill() {
    try { this.worker?.terminate(); } catch { /* gone */ }
    this.worker = null;
    this.host.reset?.();
  }

  /** Stops the running script (the worker ends; Python starts again on the next use). */
  stop() {
    if (!this.worker) return false;
    const wasBusy = this.busy;
    this.kill();
    this.starting = null;
    for (const r of this.requests.values()) r.resolve({ ok: false, error: 'KeyboardInterrupt', stopped: true });
    this.requests.clear();
    this.queue = Promise.resolve();
    this.running = 0;
    return wasBusy;
  }
}
