// The macro sandbox: a dedicated Worker made from this text. The script runs there with no access to
// the page, the network, files or storage — those names are removed from the worker and shadowed in
// the macro's own scope. The only way out is the object model: every call (app.run, sheet.setValue…)
// is a message to the page, which does it and answers. The page can stop the worker at any time.

export const WORKER_SOURCE = String.raw`
'use strict';
const BLOCKED = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel', 'Worker', 'SharedWorker', 'WebTransport', 'RTCPeerConnection', 'navigator', 'location', 'Request', 'Response', 'Headers', 'FileReader', 'FileReaderSync', 'Notification', 'close'];
const post = self.postMessage.bind(self);
const listen = self.addEventListener.bind(self);
for (const name of BLOCKED) {
  try { Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false }); } catch (e) { try { self[name] = undefined; } catch (e2) { /* read-only */ } }
}
const HEADER_LINES = 3; // new Function's header (two lines) and the async wrapper's first line
let next = 1;
const pending = new Map();

function lineOf(stack) {
  const lines = String(stack || '').split('\n');
  for (const l of lines) {
    const m = /<anonymous>:(\d+):(\d+)/.exec(l) || /Function:(\d+):(\d+)/.exec(l);
    if (m) return Math.max(1, Number(m[1]) - HEADER_LINES);
  }
  return 0;
}

function call(name, args) {
  const line = lineOf(new Error().stack);
  const id = next++;
  post({ t: 'call', id, name, args: JSON.parse(JSON.stringify(args === undefined ? [] : args)), line });
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject, line }));
}

/** The object model: { 'app.run': true, 'sheet.getValue': true, … } becomes app.run(…), sheet.getValue(…). */
function build(names) {
  const roots = {};
  for (const full of names) {
    const parts = full.split('.');
    let node = roots;
    for (let i = 0; i < parts.length - 1; i += 1) node = node[parts[i]] = node[parts[i]] || {};
    node[parts[parts.length - 1]] = (...args) => call(full, args);
  }
  return roots;
}

listen('message', async (event) => {
  const m = event.data || {};
  if (m.t === 'reply') {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.resolve(m.value); else { const e = new Error(m.error); e.macroLine = p.line; p.reject(e); }
    return;
  }
  if (m.t !== 'run') return;
  const model = build(m.api);
  const names = Object.keys(model);
  const print = (...parts) => post({ t: 'print', text: parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ') });
  const shadow = [...BLOCKED, 'self', 'globalThis', 'postMessage', 'addEventListener', 'onmessage', 'Function'];
  try {
    const fn = new Function(...names, 'print', 'console', ...shadow, '"use strict"; return (async () => {\n' + m.code + '\n})();');
    const consoleLike = { log: print, info: print, warn: print, error: print };
    await fn(...names.map((n) => model[n]), print, consoleLike, ...shadow.map(() => undefined));
    post({ t: 'done' });
  } catch (error) {
    post({ t: 'error', message: String(error && error.message || error), line: (error && error.macroLine) || lineOf(error && error.stack) });
  }
});
`;
