// The curves a render is shown through: doc.render.viewCurves = { use, values: { curve, curveR, curveG, curveB }, black, white }. They bend the light
// itself, before exposure and view transform: what lies between `black` and `white` is spread to 0 … 1 first.
import { mapped, curvePoints } from './curvemap.js';

const STEPS = 1024;
const line = (text) => {
  const points = curvePoints(text ?? '~ 0,0 1,1');
  if (points.length === 2 && points[0][0] === 0 && points[0][1] === 0 && points[1][0] === 1 && points[1][1] === 1) return null;
  const at = (x) => mapped(points, x, -Infinity, Infinity);
  const table = Float64Array.from({ length: STEPS + 1 }, (_, i) => at(i / STEPS));
  return (x) => { if (!(x > 0 && x < 1)) return at(x); const k = x * STEPS; const i = Math.floor(k); return table[i] + (table[i + 1] - table[i]) * (k - i); };
};
export const plainViewCurves = () => ({ use: true, values: { curve: '~ 0,0 1,1', curveR: '~ 0,0 1,1', curveG: '~ 0,0 1,1', curveB: '~ 0,0 1,1' }, black: [0, 0, 0], white: [1, 1, 1] });

/**
 * The same as numbers for a shader: `table` holds `steps` + 1 colours of four, the lines of red, green, blue and of all, from 0 to 1; `below` and `above`
 * say how they go on outside that: a step down from 0 and up from 1. `black` and `scale` come before. Null where the curves change nothing.
 */
export function bendTable(curves, steps = 256) {
  if (!viewBend(curves)) return null;
  const { values = {}, black = [0, 0, 0], white = [1, 1, 1] } = curves;
  const lines = [values.curveR, values.curveG, values.curveB, values.curve].map((text) => line(text) ?? ((x) => x));
  return {
    table: Float32Array.from({ length: (steps + 1) * 4 }, (_, i) => lines[i % 4](Math.floor(i / 4) / steps)),
    below: lines.map((f) => f(0) - f(-1)), above: lines.map((f) => f(2) - f(1)),
    black: [...black], scale: black.map((b, i) => 1 / Math.max(1e-5, white[i] - b)),
  };
}

let held = { key: null, bend: null };
/** (value, channel) → value for a render's curves, or null where they change nothing. */
export function viewBend(curves) {
  if (!curves?.use) return null;
  const key = JSON.stringify([curves.values, curves.black, curves.white]);
  if (held.key === key) return held.bend;
  const { values = {}, black = [0, 0, 0], white = [1, 1, 1] } = curves;
  const all = line(values.curve);
  const own = [values.curveR, values.curveG, values.curveB].map(line);
  const scale = black.map((b, i) => 1 / Math.max(1e-5, white[i] - b));
  const still = !all && own.every((x) => !x) && black.every((b) => b === 0) && white.every((w) => w === 1);
  const bend = still ? null : (x, c) => { const v = (x - black[c]) * scale[c]; const w = all ? all(v) : v; return own[c] ? own[c](w) : w; };
  held = { key, bend };
  return bend;
}
