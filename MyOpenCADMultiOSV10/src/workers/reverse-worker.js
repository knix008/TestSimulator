// Surface reconstruction off the main window's thread: normals, ball pivoting and the Poisson-style implicit
// surface (wb/reverse-recon.js) run here, so the window stays usable on large scans.
//
// In:  { id, kind: 'normals' | 'ballPivot' | 'poisson', points (Float32Array), normals?, options }
// Out: { id, type: 'done', result }  |  { id, type: 'error', message }
import { reconJob } from '../wb/reverse-recon.js';

self.onmessage = (event) => {
  const { id, ...message } = event.data ?? {};
  try {
    const result = reconJob(message);
    const transfer = Object.values(result).filter((v) => ArrayBuffer.isView(v)).map((v) => v.buffer);
    self.postMessage({ id, type: 'done', result }, transfer);
  } catch (error) {
    self.postMessage({ id, type: 'error', message: String(error?.message ?? error) });
  }
};
