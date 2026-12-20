// Reaching AI servers and programs. On the desktop the Rust side sends (src-tauri/src/ai.rs) and the keys live in the system's
// credential store; in a browser the page sends by itself, and a key is kept only until the tab is closed.
import { AiError, KEY } from '../ai/providers.js';
import { invoke, isTauri, listen } from './native.js';

const message = (e) => String(e?.message ?? e);
let next = 0;
const lines = new Map();
let listening = null;

/** Rejects as soon as `signal` fires, and tells the other side to stop. */
function stoppable(op, signal, work) {
  if (signal?.aborted) return Promise.reject(new AiError('stopped', 'stopped'));
  return new Promise((resolve, reject) => {
    const stop = () => { invoke('ai_stop', { op }).catch(() => {}); reject(new AiError('stopped', 'stopped')); };
    signal?.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal?.removeEventListener('abort', stop));
  });
}

async function sendDesktop(request, { onLine, signal } = {}) {
  listening ??= listen('ai-chunk', ({ op, text, done }) => { const l = lines.get(op); if (done) l?.end(); else l?.onLine(text); });
  await listening;
  const op = `ai-${Date.now().toString(36)}-${++next}`;
  // The answer of the call may overtake the last lines: they end with a mark.
  let end;
  const ended = new Promise((resolve) => { end = resolve; });
  lines.set(op, { onLine: onLine ?? (() => {}), end });
  try {
    const answer = await stoppable(op, signal, invoke('ai_http', { request: { op, ...request } }));
    if (request.stream && answer.status < 300) await ended;
    return answer;
  } catch (e) {
    throw e instanceof AiError ? e : new AiError(message(e), 'offline');
  } finally {
    lines.delete(op);
  }
}

const tabKey = (provider) => `my3d.ai.key.${provider}`;
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/;

async function sendWeb(request, { onLine, signal } = {}) {
  const headers = {};
  for (const [name, value] of Object.entries(request.headers)) {
    if (!value.includes(KEY)) { headers[name] = value; continue; }
    const key = sessionStorage.getItem(tabKey(request.provider));
    if (!key) continue;
    if (!request.url.startsWith('https://') && !LOCAL.test(request.url)) throw new AiError('An API key is only sent to an https address.', 'http');
    headers[name] = value.replace(KEY, key);
  }
  try {
    const response = await fetch(request.url, { method: request.method, headers, body: request.body, signal, redirect: 'error' });
    if (!request.stream || !response.ok) return { status: response.status, body: await response.text() };
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    for (;;) {
      const { value, done } = await reader.read();
      const parts = (rest + (value ?? '')).split('\n');
      rest = done ? '' : parts.pop();
      for (const line of parts) onLine?.(line);
      if (done) return { status: response.status, body: '' };
    }
  } catch (e) {
    if (signal?.aborted) throw new AiError('stopped', 'stopped');
    throw new AiError(message(e), 'offline');
  }
}

export const aiSend = isTauri ? sendDesktop : sendWeb;

export const hasKey = async (provider) => (isTauri ? invoke('ai_key_has', { provider }) : Boolean(sessionStorage.getItem(tabKey(provider))));
export async function setKey(provider, key) {
  if (isTauri) { await invoke('ai_key_set', { provider, key }); return; }
  if (key.trim()) sessionStorage.setItem(tabKey(provider), key.trim());
  else sessionStorage.removeItem(tabKey(provider));
}

/** { found, signedIn, detail } of a command line assistant, or of the local model server's program. */
export const programState = (kind) => (isTauri ? invoke('ai_program', { kind }) : Promise.resolve({ found: false, signedIn: false, detail: '' }));
export const programModels = (kind) => invoke('ai_program_models', { kind });
export const signIn = (kind) => invoke('ai_sign_in', { kind });
export const startServer = () => (isTauri ? invoke('ai_start_server') : Promise.resolve(false));
export async function askProgram(kind, { model, system, prompt }, { signal } = {}) {
  const op = `ai-${Date.now().toString(36)}-${++next}`;
  try {
    return await stoppable(op, signal, invoke('ai_ask_program', { op, kind, model, system, prompt }));
  } catch (e) {
    throw e instanceof AiError ? e : new AiError(message(e));
  }
}
