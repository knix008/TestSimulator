// Curves drawn by hand, kept as text: "x,y x,y,VECTOR …". Every place that has one reads it the same way: nodes, modifiers, strips, line styles.
import { mapped } from './gn/mapping.js';

export { mapped };
const KINDS = ['VECTOR', 'AUTO_CLAMPED'];
const read = new Map();
/** The points of such a text: [[x, y, kind?]]. The same text gives the same array, so that its line is worked out once. */
export function curvePoints(text) {
  const key = String(text ?? '');
  let points = read.get(key);
  if (points) return points;
  points = [...key.matchAll(/(-?[\d.]+(?:e-?\d+)?)\s*,\s*(-?[\d.]+(?:e-?\d+)?)(?:\s*,\s*([A-Z_]+))?/g)].map((m) => (KINDS.includes(m[3]) ? [Number(m[1]), Number(m[2]), m[3]] : [Number(m[1]), Number(m[2])]));
  if (!points.length) points = [[0, 0], [1, 1]];
  if (read.size > 256) read.clear();
  read.set(key, points);
  return points;
}
/**
 * The line such a text draws, as x → y. A text that starts with ~ or names a corner's kind is drawn as everywhere else now; one from
 * before that keeps the line it had, which `before(points, x)` gives.
 */
export function curveLine(text, before) {
  const points = curvePoints(text);
  return isDrawn(text) || !before ? (x) => mapped(points, x, -Infinity, Infinity) : (x) => before(points, x);
}
export const isDrawn = (text) => /^~|[A-Z]/.test(String(text ?? ''));
const short = (x) => Number(Number(x).toFixed(6));
export const curveText = (points) => points.map(([x, y, kind]) => `${short(x)},${short(y)}${KINDS.includes(kind) ? `,${kind}` : ''}`).join(' ');
