// The message protocol between the sandbox host (host.js, UI thread) and the worker (worker.js).
//   host → worker: { type: 'run', runId, params }            params: runScript params with scopes as serialize() data
//   worker → host: { type: 'sendRequest', runId, id, reqDef }
//   host → worker: { type: 'sendRequest:result', runId, id, result: { error, response } }
//   worker → host: { type: 'result', runId, result, changes }  changes: scopes.changes()
import { runScript } from './core.js';
import { createScopes } from '../variables.js';

const plainError = (e) => ({ name: e?.name || 'Error', message: e?.message ?? String(e), ...(e?.stack ? { stack: String(e.stack) } : {}) });

/** The worker side: returns onMessage(data); `post(message)` sends to the host. */
export function createWorkerHandler(post) {
  let seq = 0;
  const waiting = new Map();
  return async function onMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'sendRequest:result') {
      const w = waiting.get(msg.id);
      if (w) { waiting.delete(msg.id); w(msg.result); }
      return;
    }
    if (msg.type !== 'run') return;
    const { runId, params = {} } = msg;
    const ser = params.scopes || {};
    const scopes = createScopes(ser.scopes || ser, { names: ser.names || {} });
    const sendRequest = (reqDef) => new Promise((res) => {
      const id = ++seq;
      waiting.set(id, res);
      post({ type: 'sendRequest', runId, id, reqDef });
    });
    try {
      const result = await runScript({ ...params, scopes, sendRequest });
      post({ type: 'result', runId, result, changes: scopes.changes() });
    } catch (e) {
      post({ type: 'result', runId, result: null, error: plainError(e), changes: scopes.changes() });
    }
  };
}
