// package macros: the macro sandbox — a module Web Worker that runs one macro (macroRuntime.js)
// on a copy of the document. It has no DOM; before any macro code runs it removes the network,
// storage, worker and code-loading globals and the Function constructors. Everything outside the
// document goes through messages to the editor (macroHost.js): message boxes, Application.RunCommand,
// the slide show, the selection. The editor also enforces the time limit (it terminates the worker).
import { runMacro, MacroError } from './macroRuntime.js';
import { uid } from '../core/util.js';

const post = self.postMessage.bind(self);
const addListener = self.addEventListener.bind(self);

// ── lock the sandbox ──
const FN_PROTOS = [Function.prototype, (async () => {}).constructor.prototype, (function* g() {}).constructor.prototype, (async function* ag() {}).constructor.prototype];
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'Worker', 'SharedWorker', 'BroadcastChannel',
  'WebTransport', 'RTCPeerConnection', 'eval', 'navigator', 'open']) {
  try { Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false }); } catch { /* */ }
}
for (const proto of FN_PROTOS) {
  try { Object.defineProperty(proto, 'constructor', { value: undefined, writable: false, configurable: false }); } catch { /* */ }
}

let calls = 0;
const pending = new Map();
let job = null;   // { dirty, doc, newMedia, debug, showState, selection, slide }

function call(fn, args, withDoc = true) {
  const id = ++calls;
  const msg = { t: 'call', id, fn, args };
  if (withDoc && job?.dirty) { msg.doc = job.doc(); msg.media = job.takeMedia(); job.dirty = false; }
  post(msg);
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
function ui(fn, ...args) {
  const msg = { t: 'ui', fn, args };
  if (job?.dirty) { msg.doc = job.doc(); msg.media = job.takeMedia(); job.dirty = false; }
  post(msg);
}

addListener('message', async (ev) => {
  const m = ev.data || {};
  if (m.t === 'ret') {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.reject(new MacroError(m.error)); else p.resolve(m);
    return;
  }
  if (m.t === 'debug' && job?.debug) { job.debug.breakpoints = new Set(m.breakpoints || [...job.debug.breakpoints]); if (m.action && job.resume) { const r = job.resume; job.resume = null; r(m.action); } if (m.action === 'stop') job.debug.stopped = true; return; }
  if (m.t === 'show' && job) { job.showState = m.state; return; }
  if (m.t === 'immediate' && job?.debug?.evalImmediate) {
    try { await job.debug.evalImmediate(m.text); post({ t: 'immediate-done', id: m.id }); } catch (e) { post({ t: 'immediate-done', id: m.id, error: e.message || String(e) }); }
    return;
  }
  if (m.t === 'run') run(m);
});

async function run(m) {
  let doc = m.doc;
  const newMedia = [];
  job = {
    dirty: false, showState: m.show || { running: false }, selection: m.selection || null, slide: m.slide || null, view: m.view || 'normal',
    doc: () => doc, takeMedia: () => newMedia.splice(0),
    debug: m.debug ? { breakpoints: new Set(m.debug.breakpoints || []), mode: m.debug.mode || 'run', depth: 0, stopped: false } : null,
    resume: null,
  };
  if (job.debug) {
    job.debug.pause = (info) => new Promise((resolve) => {
      job.resume = resolve;
      const msg = { t: 'paused', module: info.module, line: info.line, reason: info.reason, locals: (info.locals || []).slice(0, 200) };
      if (job.dirty) { msg.doc = doc; msg.media = job.takeMedia(); job.dirty = false; }
      post(msg);
    });
  }
  const host = {
    changed: () => { job.dirty = true; },
    print: (text, nl = true) => post({ t: 'print', text: String(text), nl }),
    msgBox: (prompt, buttons, title) => call('msgBox', [prompt, buttons, title]).then((r) => r.value),
    inputBox: (prompt, title, def) => call('inputBox', [prompt, title, def]).then((r) => r.value),
    runCommand: async (id, cur) => { doc = cur; job.dirty = true; const r = await call('runCommand', [id]); return r.doc || null; },
    addMedia: (dataUrl) => {
      const mm = /^data:([^;,]+)[;,]/.exec(dataUrl);
      const id = uid('mm');
      newMedia.push({ id, dataUrl });
      doc.media ||= {};
      doc.media[id] = { mime: mm ? mm[1] : 'image/png', name: `macro-${id}` };
      return id;
    },
    showState: () => job.showState,
    showCommand: (c) => {
      // optimistic: the macro may read the position right after moving
      const st = job.showState;
      if (c.cmd === 'next') st.index = Math.min((st.order?.at?.(-1) ?? doc.slides.length - 1), (st.index ?? 0) + 1);
      else if (c.cmd === 'prev') st.index = Math.max(0, (st.index ?? 0) - 1);
      else if (c.cmd === 'goto') st.index = c.index;
      else if (c.cmd === 'end') st.running = false;
      else if (c.cmd === 'black' || c.cmd === 'white') st.mode = st.mode === c.cmd ? null : c.cmd;
      ui('showCommand', c);
    },
    startShow: (o) => { job.showState = { running: true, index: o?.from || 0, mode: null }; ui('startShow', o); },
    gotoSlide: (id) => { job.slide = id; job.selection = { slide: id, ids: [] }; ui('gotoSlide', id); },
    currentSlide: () => job.slide || doc.slides[0]?.id,
    select: (slideId, ids, replace = true) => { const prev = job.selection?.slide === slideId && !replace ? job.selection.ids : []; job.selection = { slide: slideId, ids: [...new Set([...prev, ...ids])] }; job.slide = slideId; ui('select', slideId, job.selection.ids); },
    selection: () => job.selection,
    view: () => job.view,
    setView: (k) => { job.view = k; ui('setView', k); },
    zoom: () => m.zoom || 100,
    setZoom: (z) => ui('setZoom', z),
    saved: () => !!m.saved,
    os: m.os || '',
  };
  post({ t: 'started' });
  try {
    const r = await runMacro({ doc, modules: m.modules, entry: m.entry, immediate: m.immediate ?? null, lang: m.lang || null, host, debug: job.debug });
    doc = r.doc;
    post({ t: 'done', doc, media: newMedia.splice(0), stopped: !!r.stopped, changed: true });
  } catch (e) {
    post({ t: 'done', doc, media: newMedia.splice(0), changed: true, error: { message: e.message || String(e), module: e.module || '', line: e.line || 0, kind: e.kind || 'runtime', number: e.number || 0 } });
  } finally {
    job = null;
  }
}
