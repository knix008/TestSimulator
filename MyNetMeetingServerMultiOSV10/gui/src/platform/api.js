// The one door to the meeting server, the same commands in both hosts (server/src/admin.rs):
//  - desktop app: the Tauri command `server_call` (the server runs inside the program);
//  - browser (the admin console the server itself serves at /admin): POST /api/admin/<command> with
//    the token of the login (the admin password).
// Neither pushes events: the window asks again every second or two (app.js poll).
import { invoke } from './tauriapi.js';

export const isDesktop = () => Boolean(globalThis.__TAURI_INTERNALS__);
const TOKEN_KEY = 'mynetmeetingserver.adminToken';

let token = '';
try { token = globalThis.sessionStorage?.getItem(TOKEN_KEY) ?? ''; } catch { /* private mode */ }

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
      return await invoke('server_call', { cmd: command, args: args ?? {} });
    } catch (error) {
      throw new ApiError(String(error?.message ?? error));
    }
  }
  let response;
  try {
    response = await fetch(`/api/admin/${command}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token },
      body: JSON.stringify(args ?? {}),
    });
  } catch {
    throw new ApiError('offline');
  }
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok || body?.error) throw new ApiError(body?.error ?? `http.${response.status}`, response.status);
  return body?.ok;
}

/** Web only: logs in with the admin console's ID and password (and the second step's code when it is on). */
export async function login(user, password, code = '') {
  let response;
  try {
    response = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user, password, code }) });
  } catch {
    throw new ApiError('offline');
  }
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

/** Logs out and loads the page anew. A question on its way keeps its token until then: no refused calls. */
export function logoutAndReload() {
  try { globalThis.sessionStorage?.removeItem(TOKEN_KEY); } catch { /* private mode */ }
  location.reload();
}

/** Desktop-only extras of the host (window, tray, files, start with the computer); null in the browser. */
export async function host(command, args = {}) {
  if (!isDesktop()) return null;
  return invoke(command, args);
}
