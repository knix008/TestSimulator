// The white a render is looked at with: doc.render.whiteBalance = { use, temperature (K), tint }. What was lit by a light of that colour is shown as if
// the light had been white; only the showing changes, not the light that is kept.
import { whiteMatrix, whiteOf } from './comp/white.js';

/** The white that changes nothing: the one of the colours themselves. */
export const PLAIN_WHITE = { use: false, temperature: 6500, tint: 10 };
let last = { key: '', matrix: null };

/** Nine numbers, or null while nothing is to change. */
export function viewWhite(w) {
  if (!w?.use) return null;
  const key = `${w.temperature ?? 6500}|${w.tint ?? 10}`;
  if (last.key !== key) last = { key, matrix: whiteMatrix(whiteOf(w.temperature ?? 6500, w.tint ?? 10), [0.95045593, 1, 1.08905775]) };
  return last.matrix;
}
