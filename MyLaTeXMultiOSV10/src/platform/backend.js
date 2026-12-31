// What the page asks of the computer that holds the projects: files, typesetting, packages, earlier versions and,
// on the web, accounts. The desktop program answers by itself, in a browser the server does; both take and give
// `[length: u32][JSON][bytes]`.
import { desktop } from './native.js';
import { tauriApi } from './tauriapi.js';

const enc = new TextEncoder(); const dec = new TextDecoder();
const listeners = new Map();
/** The number of this page's open connection to the server (live.js), so that it is told how far work is. */
let live = 0;
export const setLive = (id) => { live = id; };

/** → { value, data } */
export async function tex(method, v = {}, bytes = null) {
  const head = enc.encode(JSON.stringify({ m: method, v: desktop ? v : { ...v, live } }));
  const body = new Uint8Array(4 + head.length + (bytes?.length ?? 0));
  new DataView(body.buffer).setUint32(0, head.length, true); body.set(head, 4); if (bytes) body.set(bytes, 4 + head.length);
  let out;
  if (desktop) out = await (await tauriApi('core')).invoke('tex', body);
  else {
    let r;
    try { r = await fetch(new URL('api/call', document.baseURI), { method: 'POST', body, headers: { 'X-MyLaTeX': '1' }, credentials: 'same-origin' }); } catch { throw new Error('no connection to the server'); }
    if (!r.ok) throw new Error(r.status === 413 ? 'the file is too large' : `the server answered ${r.status}`);
    out = await r.arrayBuffer();
  }
  const all = new Uint8Array(out); const n = new DataView(all.buffer, all.byteOffset).getUint32(0, true);
  const reply = JSON.parse(dec.decode(all.subarray(4, 4 + n)));
  if ('error' in reply) throw new Error(reply.error);
  return { value: reply.ok, data: all.subarray(4 + n) };
}
export const ask = async (method, v, bytes) => (await tex(method, v, bytes)).value;

let count = 0; const RUN = Math.random().toString(36).slice(2, 8);
/** Long work: `heard(text)` is told how far it is. → { op, done: promise of the answer } */
export function work(method, v, heard, bytes = null) {
  count += 1; const op = `${RUN}${count}`; listeners.set(op, heard);
  return { op, stop: () => ask('stop', { op }).catch(() => {}), done: tex(method, { ...v, op }, bytes).finally(() => listeners.delete(op)) };
}
export const told = ({ op, text }) => listeners.get(op)?.(text);
export async function listen() { if (desktop) (await tauriApi('event')).listen('tex-progress', ({ payload }) => told(payload)); }
