// Hole standards for the Part Design hole: thread profiles (ISO metric coarse and fine, unified coarse / fine /
// extra fine, pipe threads NPT, BSPP, BSPT) with their major diameters and pitches, clearance hole diameters
// (ISO 273 close / standard / wide), and the counterbore / countersink sizes for standard screw heads.
// Lengths in mm.

const IN = 25.4;

/** ISO metric coarse: [size, major, pitch]. */
const ISO_COARSE = [
  ['M1.6', 1.6, 0.35], ['M2', 2, 0.4], ['M2.5', 2.5, 0.45], ['M3', 3, 0.5], ['M3.5', 3.5, 0.6], ['M4', 4, 0.7], ['M5', 5, 0.8],
  ['M6', 6, 1], ['M8', 8, 1.25], ['M10', 10, 1.5], ['M12', 12, 1.75], ['M14', 14, 2], ['M16', 16, 2], ['M18', 18, 2.5],
  ['M20', 20, 2.5], ['M22', 22, 2.5], ['M24', 24, 3], ['M27', 27, 3], ['M30', 30, 3.5], ['M33', 33, 3.5], ['M36', 36, 4],
  ['M39', 39, 4], ['M42', 42, 4.5], ['M45', 45, 4.5], ['M48', 48, 5], ['M52', 52, 5], ['M56', 56, 5.5], ['M60', 60, 5.5], ['M64', 64, 6],
];
const ISO_FINE = [
  ['M8x1', 8, 1], ['M10x1', 10, 1], ['M10x1.25', 10, 1.25], ['M12x1.25', 12, 1.25], ['M12x1.5', 12, 1.5], ['M14x1.5', 14, 1.5],
  ['M16x1.5', 16, 1.5], ['M18x1.5', 18, 1.5], ['M20x1.5', 20, 1.5], ['M22x1.5', 22, 1.5], ['M24x2', 24, 2], ['M27x2', 27, 2], ['M30x2', 30, 2],
];
/** Unified threads: [size, major (inch), threads per inch]. */
const UNC = [['#1-64', 0.073, 64], ['#2-56', 0.086, 56], ['#4-40', 0.112, 40], ['#6-32', 0.138, 32], ['#8-32', 0.164, 32], ['#10-24', 0.19, 24], ['1/4-20', 0.25, 20], ['5/16-18', 0.3125, 18], ['3/8-16', 0.375, 16], ['7/16-14', 0.4375, 14], ['1/2-13', 0.5, 13], ['5/8-11', 0.625, 11], ['3/4-10', 0.75, 10], ['7/8-9', 0.875, 9], ['1-8', 1, 8]];
const UNF = [['#4-48', 0.112, 48], ['#6-40', 0.138, 40], ['#8-36', 0.164, 36], ['#10-32', 0.19, 32], ['1/4-28', 0.25, 28], ['5/16-24', 0.3125, 24], ['3/8-24', 0.375, 24], ['7/16-20', 0.4375, 20], ['1/2-20', 0.5, 20], ['5/8-18', 0.625, 18], ['3/4-16', 0.75, 16], ['7/8-14', 0.875, 14], ['1-12', 1, 12]];
const UNEF = [['1/4-32', 0.25, 32], ['5/16-32', 0.3125, 32], ['3/8-32', 0.375, 32], ['7/16-28', 0.4375, 28], ['1/2-28', 0.5, 28], ['5/8-24', 0.625, 24], ['3/4-20', 0.75, 20], ['7/8-20', 0.875, 20], ['1-20', 1, 20]];
/** Pipe threads: [size, major (mm), threads per inch]. */
const NPT = [['NPT 1/8', 10.287, 27], ['NPT 1/4', 13.716, 18], ['NPT 3/8', 17.145, 18], ['NPT 1/2', 21.336, 14], ['NPT 3/4', 26.67, 14], ['NPT 1', 33.401, 11.5]];
const BSP = [['G 1/8', 9.728, 28], ['G 1/4', 13.157, 19], ['G 3/8', 16.662, 19], ['G 1/2', 20.955, 14], ['G 3/4', 26.441, 14], ['G 1', 33.249, 11]];
const BSPT = BSP.map(([s, d, t]) => [s.replace('G', 'R'), d, t]);

/** Thread standards: id → { sizes: [[size, major mm, pitch mm]], angle (flank angle), taper (degrees, 0 = straight) }. */
export const THREAD_STANDARDS = {
  ISOMetricProfile: { sizes: ISO_COARSE, angle: 60, taper: 0 },
  ISOMetricFineProfile: { sizes: ISO_FINE, angle: 60, taper: 0 },
  UNC: { sizes: UNC.map(([s, d, t]) => [s, d * IN, IN / t]), angle: 60, taper: 0 },
  UNF: { sizes: UNF.map(([s, d, t]) => [s, d * IN, IN / t]), angle: 60, taper: 0 },
  UNEF: { sizes: UNEF.map(([s, d, t]) => [s, d * IN, IN / t]), angle: 60, taper: 0 },
  NPT: { sizes: NPT.map(([s, d, t]) => [s, d, IN / t]), angle: 60, taper: Math.atan(1 / 32) * (180 / Math.PI) },
  BSPP: { sizes: BSP.map(([s, d, t]) => [s, d, IN / t]), angle: 55, taper: 0 },
  BSPT: { sizes: BSPT.map(([s, d, t]) => [s, d, IN / t]), angle: 55, taper: Math.atan(1 / 32) * (180 / Math.PI) },
};
export const THREAD_TYPES = ['None', ...Object.keys(THREAD_STANDARDS)];
/** Every size of every standard (the hole's size choices). */
export const ALL_THREAD_SIZES = [...new Set(Object.values(THREAD_STANDARDS).flatMap((t) => t.sizes.map((s) => s[0])))];

/** The thread of a size: { size, major, pitch, minor, angle, taper } (minor: the tap drill's diameter), or null. */
export function threadOf(type, size) {
  const std = THREAD_STANDARDS[type] ?? THREAD_STANDARDS.ISOMetricProfile;
  const row = std.sizes.find((s) => s[0] === size);
  if (!row) return null;
  const [, major, pitch] = row;
  // Basic minor diameter: 60° threads d − 1.0825 P, 55° (Whitworth form) d − 1.2806 P.
  const minor = major - (std.angle === 55 ? 1.280654 : 1.082532) * pitch;
  return { size, major, pitch, minor, angle: std.angle, taper: std.taper, type };
}

/** The sizes of a standard. */
export const sizesOf = (type) => (THREAD_STANDARDS[type]?.sizes ?? []).map((s) => s[0]);

/** ISO 273 clearance holes [size, close (fine), standard (medium), wide (coarse)]. */
const ISO_273 = {
  'M1.6': [1.7, 1.8, 2], M2: [2.2, 2.4, 2.6], 'M2.5': [2.7, 2.9, 3.1], M3: [3.2, 3.4, 3.6], 'M3.5': [3.7, 3.9, 4.2], M4: [4.3, 4.5, 4.8],
  M5: [5.3, 5.5, 5.8], M6: [6.4, 6.6, 7], M8: [8.4, 9, 10], M10: [10.5, 11, 12], M12: [13, 13.5, 14.5], M14: [15, 15.5, 16.5],
  M16: [17, 17.5, 18.5], M18: [19, 20, 21], M20: [21, 22, 24], M22: [23, 24, 26], M24: [25, 26, 28], M27: [28, 30, 32],
  M30: [31, 33, 35], M33: [34, 36, 38], M36: [37, 39, 42], M39: [40, 42, 45], M42: [43, 45, 48], M45: [46, 48, 52],
  M48: [50, 52, 56], M52: [54, 56, 62], M56: [58, 62, 66], M60: [62, 66, 70], M64: [66, 70, 74],
};
export const CLEARANCE_FITS = ['Close', 'Standard', 'Wide'];

/** The clearance hole diameter for a screw size and fit (ISO 273 for metric sizes, else a proportional rule). */
export function clearanceOf(type, size, fit = 'Standard') {
  const i = Math.max(0, CLEARANCE_FITS.indexOf(fit));
  const key = String(size).replace(/x[\d.]+$/, '');
  if (ISO_273[key]) return ISO_273[key][i];
  const t = threadOf(type, size);
  if (!t) return null;
  return Math.round(t.major * [1.04, 1.08, 1.15][i] * 10 + 1) / 10;
}

/** Counterbore / countersink sizes for standard screw heads: cut type → size → { kind, diameter, depth, angle }. */
const HEADS = {
  'ISO 4762': { kind: 'Counterbore', rows: { M3: [6.5, 3.4], M4: [8, 4.4], M5: [10, 5.4], M6: [11, 6.4], M8: [15, 8.6], M10: [18, 10.6], M12: [20, 12.6], M16: [26, 16.6], M20: [33, 20.6], M24: [40, 24.8] } },
  'ISO 7380': { kind: 'Counterbore', rows: { M3: [6.5, 1.9], M4: [8.5, 2.5], M5: [10.5, 3.1], M6: [11.5, 3.7], M8: [15, 4.8], M10: [18.5, 5.9], M12: [22, 7] } },
  'ISO 10642': { kind: 'Countersink', angle: 90, rows: { M3: [6.9], M4: [9.2], M5: [11.5], M6: [13.7], M8: [18.3], M10: [22.7], M12: [27.2], M16: [34], M20: [40.7] } },
  'ISO 2009': { kind: 'Countersink', angle: 90, rows: { M3: [5.8], M4: [8.7], M5: [9.6], M6: [11.6], M8: [16.1], M10: [18.6] } },
  'ASME B18.3.1A': { kind: 'Counterbore', rows: { '#10-24': [0.402 * IN, 0.19 * IN], '1/4-20': [0.437 * IN, 0.25 * IN], '5/16-18': [0.531 * IN, 0.3125 * IN], '3/8-16': [0.625 * IN, 0.375 * IN], '1/2-13': [0.812 * IN, 0.5 * IN] } },
};
export const HOLE_CUT_TYPES = ['None', 'Counterbore', 'Countersink', 'Counterdrill', ...Object.keys(HEADS)];

/** The head cut of a standard screw at a size: { kind, diameter, depth, angle } or null (a plain cut type). */
export function headCutOf(cutType, size) {
  const h = HEADS[cutType];
  if (!h) return null;
  const key = String(size).replace(/x[\d.]+$/, '');
  const row = h.rows[key] ?? h.rows[size];
  if (!row) return null;
  return { kind: h.kind, diameter: row[0], depth: row[1] ?? 0, angle: h.angle ?? 90 };
}

/** Tap drill depth rule "Tapped (DIN 76)": the thread depth plus the run-out of about 3 pitches. */
export const tappedDepth = (threadDepth, pitch) => threadDepth + 3 * pitch;
