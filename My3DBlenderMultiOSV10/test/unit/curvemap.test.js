// Curve mappings and the arc functions, against numbers read out of the reference program and its renders.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapped, tabled } from '../../src/core/gn/mapping.js';
import { NODE_TYPES } from '../../src/core/nodes.js';

// The points of a curve, and its height at these places over 97.
const AT = [0, 9, 24, 33, 48, 61, 79, 97];
const CURVES = [
  [[[0,0.1],[0.4,0.9],[1,0.3]], [0.1,0.641143,0.841879,0.885889,0.904019,0.863555,0.679124,0.3]],
  [[[0,0],[0.5,0.2],[1,1]], [0,0.018261,0.057665,0.094959,0.195778,0.320616,0.57425,1]],
  [[[0,0.916],[0.13,0.474],[0.593,0.581],[1,0.606]], [0.916,0.502872,0.447899,0.47656,0.552761,0.585973,0.602452,0.606]],
  [[[0,0.591],[0.064,0.301],[0.671,0.031],[0.741,0.866],[0.758,0.473],[1,0.719]], [0.591,0.266514,0.110173,0.044182,-0.009826,0.009967,0.465588,0.719]],
  [[[0,0.615],[0.044,0.045],[1,0.718]], [0.615,0.025272,0.001026,0.01562,0.090643,0.205143,0.433589,0.718]],
  [[[0,0.301,"AUTO_CLAMPED"],[0.238,0.521,"VECTOR"],[0.431,0.339,"AUTO_CLAMPED"],[0.72,0.987,"AUTO_CLAMPED"],[1,0.02,"VECTOR"]], [0.301,0.386766,0.51136,0.382843,0.392507,0.872599,0.929515,0.02]],
  [[[0,0.844,"AUTO_CLAMPED"],[0.177,0.3,"AUTO_CLAMPED"],[0.185,0.105],[0.758,0.971,"VECTOR"],[1,0.735,"AUTO_CLAMPED"]], [0.844,0.59282,0.094566,0.109046,0.274201,0.654335,0.915966,0.735]],
  [[[0,0.328,"VECTOR"],[0.269,0.435,"VECTOR"],[0.654,0.097,"VECTOR"],[1,0.322,"AUTO_CLAMPED"]], [0.328,0.364906,0.426417,0.372486,0.236725,0.119065,0.201328,0.322]],
  [[[0,0.921],[0.346,0.2,"AUTO_CLAMPED"],[0.41,0.943,"VECTOR"],[0.417,0.987,"AUTO_CLAMPED"],[0.42,0.559,"VECTOR"],[1,0.222,"VECTOR"]], [0.921,0.371643,0.217024,0.200253,0.515512,0.437642,0.329821,0.222]],
  [[[0,0.341],[0.289,0.862,"VECTOR"],[0.519,0.971],[0.663,0.81],[0.837,0.035,"VECTOR"],[1,0.512]], [0.341,0.508267,0.787046,0.894561,0.973626,0.877712,0.158777,0.512]],
];
const near = (got, want, by, what) => [got].flat().forEach((x, k) => assert.ok(Math.abs(x - [want].flat()[k]) <= by, `${what}: ${got} for ${want}`));
const run = (type, values, ins) => NODE_TYPES[type].run((name) => ins[name], { values });

test('a curve has the height of the reference everywhere, with all three kinds of handles', () => {
  for (const [points, heights] of CURVES) AT.forEach((i, k) => {
    near(tabled(points, i / 97, -9, 9), heights[k], 1e-5, `${JSON.stringify(points)} at ${i}/97`);
    near(mapped(points, i / 97, -9, 9), heights[k], 4e-3, 'without the table');
  });
});

const RGB = { R: [[0, 0.1], [0.4, 0.9], [1, 0.3]], G: [[0, 0], [0.3, 0.6], [0.7, 0.2], [1, 1]], B: [[0.1, 0.05], [0.9, 0.8]], C: [[0, 0], [0.5, 0.2], [1, 0.9]] };
// Rendered: the pixel of 129 (x = (i + 0.5) / 129 * 2 - 1) and its color.
const SEEN = {
  EXTRAPOLATED: [[0, -2.663, -2.7493, -0.239], [40, -0.9361, -1.031, -0.117], [80, 0.5495, 0.3853, 0.014], [100, 0.8422, 0.5869, 0.1886], [128, 0.5589, 0.3237, 0.7848]],
  HORIZONTAL: [[0, 0.1, 0, 0.05], [80, 0.5495, 0.3853, 0.05], [100, 0.8422, 0.5869, 0.1886], [128, 0.5589, 0.3237, 0.7848]],
};
test('RGB Curves applies the combined curve before the channels, as rendered', () => {
  for (const [extend, list] of Object.entries(SEEN)) for (const [i, ...want] of list) { const x = ((i + 0.5) / 129) * 2 - 1; near(run('RGB_CURVES', { curves: RGB, extend }, { Fac: 1, Color: [x, x, x] }).Color, want, 3e-4, `${extend} ${i}`); }
  const x = (100.5 / 129) * 2 - 1; near(run('RGB_CURVES', { curves: RGB, extend: 'EXTRAPOLATED' }, { Fac: 0.6, Color: [x, x, x] }).Color, [0.7286, 0.5754, 0.3364], 3e-4, 'a factor of 0.6');
});
test('Arcsine and Arccosine hold what is outside -1..1 at the ends', () => {
  const go = (operation, A) => run('MATH', { operation }, { A, B: 0, C: 0 }).Value;
  for (const A of [1, 1.5, 40]) { near(go('ARCSINE', A), Math.PI / 2, 1e-12, 'asin'); near(go('ARCSINE', -A), -Math.PI / 2, 1e-12, 'asin'); near(go('ARCCOSINE', A), 0, 1e-12, 'acos'); near(go('ARCCOSINE', -A), Math.PI, 1e-12, 'acos'); }
  near(go('ARCSINE', 0.5), Math.PI / 6, 1e-12, 'asin');
});
