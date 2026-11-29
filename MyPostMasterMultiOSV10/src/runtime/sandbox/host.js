// The UI-thread side of the script sandbox: keeps one module worker, runs scripts one at a time, sends plain
// scope data in and applies the variable changes that come back, answers pm.sendRequest, and terminates and
// recreates the worker when a script does not finish in time (e.g. a synchronous endless loop).

const plainError = (e) => ({ name: e?.name || 'Error', message: e?.message ?? String(e) });
const emptyResult = (error) => ({ tests: [], request: undefined, console: [], nextRequest: undefined, skipRequest: false, visualizer: null, error, cookies: undefined, cookiesChanged: false, durationMs: 0 });
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/**
 * createSandboxHost({ sendRequest, createWorker?, graceMs? })
 *   sendRequest(reqDef) → Promise<{ error, response }>   (the transport for pm.sendRequest)
 *   createWorker()      → Worker-like { postMessage, onmessage, onerror, terminate } (default: the module worker)
 * → { run(params) → Promise<result>, terminate() }   params as runScript (scopes: a createScopes() object).
 */
export function createSandboxHost({ sendRequest, createWorker, graceMs = 1500 } = {}) {
  let worker = null;
  let current = null;
  let runSeq = 0;
  let queue = Promise.resolve();

  const make = () => (createWorker ? createWorker() : new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }));
  const drop = () => { if (worker) { try { worker.terminate(); } catch { /* gone */ } } worker = null; };

  function onMessage(event) {
    const m = event?.data ?? event;
    if (!current || !m || m.runId !== current.runId) return;
    if (m.type === 'sendRequest') {
      const w = worker;
      const runId = m.runId;
      Promise.resolve()
        .then(() => (typeof sendRequest === 'function' ? sendRequest(m.reqDef) : { error: { name: 'Error', message: 'pm.sendRequest is not available' } }))
        .then((r) => ({ error: r?.error ? plainError(r.error) : null, response: r?.error ? null : clone(r?.response ?? r) }), (e) => ({ error: plainError(e), response: null }))
        .then((result) => { if (w === worker && current?.runId === runId) w.postMessage({ type: 'sendRequest:result', runId, id: m.id, result }); });
    } else if (m.type === 'result') {
      current.finish(m);
    }
  }
  function onError(event) {
    const message = event?.message || 'The script worker failed';
    if (event?.preventDefault) event.preventDefault();
    drop();
    current?.fail({ name: 'Error', message });
  }
  const ensure = () => {
    if (!worker) {
      worker = make();
      worker.onmessage = onMessage;
      worker.onerror = onError;
    }
    return worker;
  };

  function runOne(params = {}) {
    const { scopes, sendRequest: _ignored, ...rest } = params;
    const timeoutMs = Number(rest.timeoutMs ?? 30000);
    const serialised = scopes && typeof scopes.serialize === 'function' ? scopes.serialize() : { scopes: scopes || {}, names: {} };
    const runId = ++runSeq;
    return new Promise((resolve) => {
      let timer = null;
      const done = (result) => { clearTimeout(timer); current = null; resolve(result); };
      current = {
        runId,
        finish(m) {
          if (m.changes && scopes && typeof scopes.applyChanges === 'function') scopes.applyChanges(m.changes);
          done(m.result ?? emptyResult(m.error ?? { name: 'Error', message: 'The script failed' }));
        },
        fail(error) { done(emptyResult(error)); },
      };
      timer = setTimeout(() => {
        drop(); // a synchronous loop never returns: start over with a fresh worker
        current?.fail({ name: 'TimeoutError', message: `Script execution timed out after ${timeoutMs} ms` });
      }, timeoutMs + graceMs);
      try {
        ensure().postMessage({ type: 'run', runId, params: { ...clone(rest), scopes: serialised } });
      } catch (e) {
        drop();
        current.fail(plainError(e));
      }
    });
  }

  return {
    run(params) {
      const p = queue.then(() => runOne(params));
      queue = p.catch(() => {});
      return p;
    },
    terminate() { drop(); current?.fail({ name: 'Error', message: 'The sandbox was terminated' }); },
  };
}
