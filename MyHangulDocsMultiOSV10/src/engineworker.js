// An engine beside the page: { id, method, args, bytes } in, { id, value, data } or { id, error } out, and
// { id, stage, done, total } on the way. See progress.js.
import { ask, onProgress, start } from './engine.js';

let ready = null; let now = 0;
onProgress((stage, done, total) => postMessage({ id: now, stage, done, total }));
globalThis.onmessage = async ({ data: m }) => {
  if (m.base) { ready = start(m.base); ready.catch(() => {}); return; }
  try {
    await ready;
    now = m.id;
    const { value, data } = ask(m.method, m.args, m.bytes);
    postMessage({ id: m.id, value, data }, data ? [data.buffer] : []);
  } catch (error) { postMessage({ id: m.id, error: String(error?.message ?? error) }); }
};
