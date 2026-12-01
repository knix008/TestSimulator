// Web Worker for the heavy picture jobs (adjustments, artistic effects, background removal).
import { runOp } from './picOps.js';

self.onmessage = async (ev) => {
  const { id, op, args } = ev.data || {};
  try {
    const result = await runOp(op, args);
    self.postMessage({ id, ok: true, result });
  } catch (e) {
    self.postMessage({ id, ok: false, error: String(e?.message || e) });
  } finally {
    for (const v of Object.values(args || {})) if (v && typeof v.close === 'function' && typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap) v.close();
  }
};
