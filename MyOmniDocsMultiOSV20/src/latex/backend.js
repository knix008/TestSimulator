// What the page asks of the computer that holds the projects: files, typesetting, packages, earlier versions. The
// desktop program answers (src-tauri/src/tex.rs); question and answer are both `[length: u32][JSON][bytes]`. In a
// browser the files of a document are kept in the page (webdesk.js), and nothing is typeset.
import { desktop } from './native.js';
import { tauriApi } from '../platform/tauriapi.js';
import { answer } from './webdesk.js';

const enc = new TextEncoder(); const dec = new TextDecoder();
const listeners = new Map();

/** → { value, data } */
export async function tex(method, v = {}, bytes = null) {
  if (!desktop) return answer(method, v, bytes);
  const head = enc.encode(JSON.stringify({ m: method, v }));
  const body = new Uint8Array(4 + head.length + (bytes?.length ?? 0));
  new DataView(body.buffer).setUint32(0, head.length, true); body.set(head, 4); if (bytes) body.set(bytes, 4 + head.length);
  const all = new Uint8Array(await (await tauriApi('core')).invoke('tex', body)); const n = new DataView(all.buffer, all.byteOffset).getUint32(0, true);
  const reply = JSON.parse(dec.decode(all.subarray(4, 4 + n)));
  if ('error' in reply) throw new Error(reply.error);
  return { value: reply.ok, data: all.subarray(4 + n) };
}
export const ask = async (method, v, bytes) => (await tex(method, v, bytes)).value;

let listening = null;
/** Hears how far long work is, from the first of it on. */
const listen = () => { listening ??= desktop ? tauriApi('event').then((e) => e.listen('tex-progress', ({ payload: { op, text } }) => listeners.get(op)?.(text))) : Promise.resolve(); return listening; };

let count = 0; const RUN = Math.random().toString(36).slice(2, 8);
/** Long work: `heard(text)` is told how far it is. → { op, stop, done: promise of the answer } */
export function work(method, v, heard, bytes = null) {
  count += 1; const op = `${RUN}${count}`; listeners.set(op, heard);
  return { op, stop: () => ask('stop', { op }).catch(() => {}), done: listen().then(() => tex(method, { ...v, op }, bytes)).finally(() => listeners.delete(op)) };
}
