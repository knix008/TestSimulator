// The one door to the server, the same commands in both hosts (core/src/api.rs):
//  - desktop app: Tauri command `vnc_api` and the event `vnc-event`;
//  - browser (admin console on the server's web port, /admin): POST /api/<command> with the admin token,
//    events from /api/events (server-sent events).
// The web admin token comes from the login (password) or from the address the server printed (#token=…).
import { invoke, listen } from './tauriapi.js';

export const isDesktop = () => Boolean(globalThis.__TAURI_INTERNALS__);
const TOKEN_KEY = 'myvncserver.adminToken';

let token = '';
try { token = globalThis.sessionStorage?.getItem(TOKEN_KEY) ?? ''; } catch { /* private mode */ }
const fromHash = /(?:^|[#&])token=([0-9a-f]+)/i.exec(globalThis.location?.hash ?? '');
if (fromHash) {
  token = fromHash[1];
  try { globalThis.sessionStorage?.setItem(TOKEN_KEY, token); } catch { /* private mode */ }
  history.replaceState(null, '', location.pathname + location.search);
}

export class ApiError extends Error {
  constructor(code, status = 0) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export const hasToken = () => Boolean(token);

/** Calls a server command; resolves with its result, rejects with ApiError(code). */
export async function call(command, args = {}) {
  if (isDesktop()) {
    try {
      return await invoke('vnc_api', { command, args });
    } catch (error) {
      throw new ApiError(String(error?.message ?? error));
    }
  }
  const response = await fetch(`/api/${command}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token },
    body: JSON.stringify(args ?? {}),
  });
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok || body?.error) throw new ApiError(body?.error ?? `http.${response.status}`, response.status);
  return body?.ok;
}

/** Web only: logs in with the admin password. */
export async function login(password) {
  const response = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.token) throw new ApiError(body.error ?? `http.${response.status}`, response.status);
  token = body.token;
  try { globalThis.sessionStorage?.setItem(TOKEN_KEY, token); } catch { /* private mode */ }
  return token;
}

export function logout() {
  token = '';
  try { globalThis.sessionStorage?.removeItem(TOKEN_KEY); } catch { /* private mode */ }
}

/** Subscribes to the server's events; returns an unsubscribe function. */
export function onEvent(handler) {
  if (isDesktop()) {
    let stop = null;
    let cancelled = false;
    listen('vnc-event', (event) => handler(event.payload)).then((unlisten) => { if (cancelled) unlisten(); else stop = unlisten; });
    return () => { cancelled = true; stop?.(); };
  }
  let source = null;
  let closed = false;
  let retry = 0;
  const open = () => {
    if (closed) return;
    source = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    source.onmessage = (message) => {
      retry = 0;
      try { handler(JSON.parse(message.data)); } catch { /* not JSON */ }
    };
    source.onerror = () => {
      source.close();
      handler({ type: 'connection', online: false });
      retry = Math.min(retry + 1, 10);
      setTimeout(() => { if (!closed) { handler({ type: 'connection', online: true, retry: true }); open(); } }, 500 * retry);
    };
  };
  open();
  return () => { closed = true; source?.close(); };
}

/** Desktop-only extras of the host (window, tray, files); no-ops in the browser. */
export async function host(command, args = {}) {
  if (!isDesktop()) return null;
  return invoke(command, args);
}
