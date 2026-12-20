// White light by its temperature and tint, and colours seen under another white.

// The line of glowing bodies and the slope across it (Robertson, 1968): mired, u, v, slope.
const LOCUS = [
  [0, 0.18006, 0.26352, -0.24341], [10, 0.18066, 0.26589, -0.25479], [20, 0.18133, 0.26846, -0.26876], [30, 0.18208, 0.27119, -0.28539], [40, 0.18293, 0.27407, -0.3047], [50, 0.18388, 0.27709, -0.32675], [60, 0.18494, 0.28021, -0.35156],
  [70, 0.18611, 0.28342, -0.37915], [80, 0.1874, 0.28668, -0.40955], [90, 0.1888, 0.28997, -0.44278], [100, 0.19032, 0.29326, -0.47888], [125, 0.19462, 0.30141, -0.58204], [150, 0.19962, 0.30921, -0.70471], [175, 0.20525, 0.31647, -0.84901],
  [200, 0.21142, 0.32312, -1.0182], [225, 0.21807, 0.32909, -1.2168], [250, 0.22511, 0.33439, -1.4512], [275, 0.23247, 0.33904, -1.7298], [300, 0.2401, 0.34308, -2.0637], [325, 0.24792, 0.34655, -2.4681], [350, 0.25591, 0.34951, -2.9641],
  [375, 0.264, 0.352, -3.5814], [400, 0.27218, 0.35407, -4.3633], [425, 0.28039, 0.35577, -5.3762], [450, 0.28863, 0.35714, -6.7262], [475, 0.29685, 0.35823, -8.5955], [500, 0.30505, 0.35907, -11.324], [525, 0.3132, 0.35968, -15.628],
  [550, 0.32129, 0.36011, -23.325], [575, 0.32931, 0.36038, -40.77], [600, 0.33724, 0.36051, -116.45],
];
const TO_XYZ = [0.4123908, 0.3575843, 0.1804808, 0.2126390, 0.7151687, 0.0721923, 0.0193308, 0.1191948, 0.9505322];
const CONES = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
export const times = (a, b) => Array.from({ length: 9 }, (_, i) => { const [r, c] = [(i / 3 | 0) * 3, i % 3]; return a[r] * b[c] + a[r + 1] * b[c + 3] + a[r + 2] * b[c + 6]; });
export const apply = (m, v) => [0, 3, 6].map((r) => m[r] * v[0] + m[r + 1] * v[1] + m[r + 2] * v[2]);
export function inverse3([a, b, c, d, e, f, g, h, i]) {
  const [A, B, C] = [e * i - f * h, f * g - d * i, d * h - e * g];
  const k = 1 / (a * A + b * B + c * C);
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((x) => x * k);
}

/** X, Y, Z of a white. Tint is how far it is off the line of glowing bodies, in three thousandths of the 1960 diagram. */
export function whiteOf(temperature, tint) {
  const mired = Math.max(0, Math.min(600, 1e6 / Math.max(1e-6, temperature)));
  let i = 1;
  while (i < LOCUS.length - 1 && LOCUS[i][0] < mired) i++;
  const [p, q] = [LOCUS[i - 1], LOCUS[i]];
  const f = (mired - p[0]) / (q[0] - p[0]);
  const across = ([, , , t]) => { const l = Math.hypot(1, t); return [1 / l, t / l]; };
  const [a, b] = [across(p), across(q)];
  const way = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  const l = Math.hypot(...way) || 1;
  const u = p[1] + (q[1] - p[1]) * f - (way[0] / l) * (tint / 3000);
  const v = p[2] + (q[2] - p[2]) * f - (way[1] / l) * (tint / 3000);
  const d = 2 * u - 8 * v + 4;
  const [x, y] = [(3 * u) / d, (2 * v) / d];
  return [x / y, 1, (1 - x - y) / y];
}

/** What turns colours seen under one white into those under another, for linear RGB. */
export function whiteMatrix(from, to) {
  const [a, b] = [apply(CONES, from), apply(CONES, to)];
  const scale = [b[0] / a[0], 0, 0, 0, b[1] / a[1], 0, 0, 0, b[2] / a[2]];
  return times(inverse3(TO_XYZ), times(inverse3(CONES), times(scale, times(CONES, TO_XYZ))));
}

/** Keeps the matrix of the last whites asked for: they seldom change from pixel to pixel. */
export function whiteBalance() {
  let key = [];
  let matrix = null;
  return (a, b, c, d) => {
    if (a !== key[0] || b !== key[1] || c !== key[2] || d !== key[3]) { key = [a, b, c, d]; matrix = whiteMatrix(whiteOf(a, b), whiteOf(c, d)); }
    return matrix;
  };
}
