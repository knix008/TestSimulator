// The engine that holds the land. It answers in the order it is asked.
import { load, call } from './engine.js';

let wasm;
let now = 0;
let turn = Promise.resolve();
onmessage = ({ data: { source, id, name, args, data } }) => {
  if (source) { turn = load(source, (share) => postMessage({ id: now, share })).then((w) => { wasm = w; w.listen(); }); turn.catch(() => {}); return; }
  turn = turn.catch(() => {}).then(() => {
    try {
      if (!wasm) throw new Error('the engine did not start');
      now = id;
      const r = call(wasm, name, args, data);
      postMessage({ id, ok: r.ok, buffer: r.buffer, from: r.from }, [r.buffer]);
    } catch (e) { postMessage({ id, error: String(e.message ?? e) }); }
  });
};
