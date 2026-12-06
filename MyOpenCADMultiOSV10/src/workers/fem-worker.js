// FEM analyses off the main window's thread: a gathered study (wb/fem-solve.js gatherStudy — plain data) is meshed
// and solved here (wb/fem-run.js solveStudy), progress goes back as messages, and the result data comes back to be
// stored in the analysis's result object.
//
// In:  { study }
// Out: { type: 'progress', f, stage } … then { type: 'done', result: { data, summary (ranIn: 'worker'), warnings, ms } }
//      or { type: 'error', message, code, detail }
import { solveStudy } from '../wb/fem-run.js';

self.onmessage = (event) => {
  const { study } = event.data ?? {};
  let last = 0;
  const onProgress = (f, stage) => {
    const now = Date.now();
    if (now - last < 80 && f < 1) return;
    last = now;
    self.postMessage({ type: 'progress', f, stage: typeof stage === 'string' ? stage : '' });
  };
  try {
    const { model, ...result } = solveStudy(study, { onProgress });
    // Where it ran (kept in the result's summary): the E2E tests check the window did not solve it itself.
    result.summary.ranIn = 'worker';
    self.postMessage({ type: 'done', result });
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message ?? error), code: error?.code ?? 'fem.solveFailed', detail: error?.detail ?? String(error?.message ?? '') });
  }
};
