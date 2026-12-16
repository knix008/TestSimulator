// The one door to the server in this program (src-tauri/src/engine.rs): the command `x_api` and the event
// `x-event` in the program's own window, the same over a WebSocket (src/xwin/link.js) in a browser.
import { call as webCall, hear, open, say } from '../xwin/link.js';
import { invoke, listen } from './tauriapi.js';

export const isDesktop = () => Boolean(globalThis.__TAURI_INTERNALS__);

/** Calls a server command; resolves with its result, rejects with the error's code. */
export async function call(command, args = {}) {
  if (!isDesktop()) { open(); return webCall(command, args); }
  try {
    return await invoke('x_api', { command, args });
  } catch (error) {
    throw new Error(String(error?.message ?? error));
  }
}

/** Hears the server's events. */
export function onEvent(handler) {
  if (!isDesktop()) { open(); hear((m) => { if (m.t === 'event') handler(m.event); }); return; }
  listen('x-event', (event) => handler(event.payload)).catch(() => {});
}

/** Called with true and false as the browser's connection comes and goes. */
export function onConnection(handler) {
  if (!isDesktop()) hear((m) => { if (m.t === 'hello') handler(true); else if (m.t === 'lost') handler(false); });
}

/** The window's own commands (window, tray, files); a browser does the few that mean something there. */
export async function host(command, args = {}) {
  if (isDesktop()) return invoke(command, args);
  if (command === 'save_text_file') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([args.text], { type: 'application/json' }));
    a.download = args.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return args.name;
  }
  if (command === 'app_exit') location.href = './logout';
  return null;
}

/** For the windows of a browser page. */
export const web = { hear, say };
