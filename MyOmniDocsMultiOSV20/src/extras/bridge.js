// Tool windows (the macro editor, the cloud browser) talk to the main window, where the documents
// are: on the desktop by Tauri events — the window asks ("extras-call" to main) and main answers
// ("extras-reply" to the window) or tells it news ("extras-event"); in the browser the tool is drawn
// in the page and calls the handlers directly.
import { tauriApi } from '../platform/tauriapi.js';
import * as native from '../platform/native.js';

const handlers = new Map();
const watchers = new Map(); // window label → event name → true

/** Main window: what a tool window may ask for. */
export function handle(name, fn) { handlers.set(name, fn); }

/** Main window: answers the calls tool windows send (once, at start-up on the desktop). */
export async function serveToolWindows() {
  if (!native.desktop) return;
  const { listen, emitTo } = await tauriApi('event');
  await listen('extras-call', async (event) => {
    const { from, id, name, args } = event.payload ?? {};
    const fn = handlers.get(name);
    let reply;
    try {
      if (!fn) throw new Error(`unknown call ${name}`);
      reply = { id, ok: true, value: await fn(...(args ?? [])) };
    } catch (error) {
      reply = { id, ok: false, error: String(error?.message ?? error) };
    }
    if (name === 'watch') watchers.set(from, true);
    await emitTo(from, 'extras-reply', reply).catch(() => {});
  });
}

/** Main window: news for the tool windows (the macro runner's line, a new list). */
export async function broadcast(event, payload) {
  for (const fn of localListeners.get(event) ?? []) fn(payload);
  if (!native.desktop) return;
  const { emitTo } = await tauriApi('event');
  for (const label of watchers.keys()) emitTo(label, 'extras-event', { event, payload }).catch(() => watchers.delete(label));
}

const localListeners = new Map();
/** Tool (either place): listens for news from the main window. Returns a function that stops listening. */
export function on(event, fn) {
  if (!localListeners.has(event)) localListeners.set(event, new Set());
  localListeners.get(event).add(fn);
  return () => localListeners.get(event)?.delete(fn);
}

let windowSide = null;
/** Tool window (desktop): calls the main window and waits for the answer. */
async function windowCall(name, args) {
  if (!windowSide) {
    windowSide = (async () => {
      const [{ listen }, { getCurrentWindow }] = await Promise.all([tauriApi('event'), tauriApi('window')]);
      const label = getCurrentWindow().label;
      const pending = new Map();
      const me = await tauriApi('webviewWindow').then((m) => m.getCurrentWebviewWindow());
      await me.listen('extras-reply', (event) => {
        const { id, ok, value, error } = event.payload ?? {};
        const done = pending.get(id);
        if (!done) return;
        pending.delete(id);
        if (ok) done.resolve(value); else done.reject(new Error(error));
      });
      await me.listen('extras-event', (event) => {
        const { event: name, payload } = event.payload ?? {};
        for (const fn of localListeners.get(name) ?? []) fn(payload);
      });
      void listen;
      return { label, pending };
    })();
  }
  const side = await windowSide;
  const { emitTo } = await tauriApi('event');
  const id = Math.random().toString(36).slice(2);
  const answer = new Promise((resolve, reject) => side.pending.set(id, { resolve, reject }));
  await emitTo('main', 'extras-call', { from: side.label, id, name, args });
  return answer;
}

/** A tool calls the main window (directly in the page, by events from a window of its own). */
export function call(name, ...args) {
  if (globalThis.__MYOMNIDOCS_DIALOG__) return windowCall(name, args);
  const fn = handlers.get(name);
  if (!fn) return Promise.reject(new Error(`unknown call ${name}`));
  return Promise.resolve().then(() => fn(...args));
}
