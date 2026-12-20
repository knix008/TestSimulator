// Light distributions measured by lamp makers (IES LM-63 text): how bright a lamp is in each direction.

// Candela to the watts a lamp's strength is given in: 4π over the 177.83 lumen that one watt of daylight makes.
const WATTS = 0.0706650768394;
const RAD = Math.PI / 180;
const near = (a, b) => Math.abs(a - b) < 1e-4;

/** Reads a file's text: { v: [angles up from straight down], h: [angles around], at: [h][v] } in radians, or null when it is not one. */
export function readIES(text) {
  const start = /^TILT=(.*)$/m.exec(text.replace(/\r/g, ''));
  if (!start) return null;
  const numbers = text.replace(/\r/g, '').slice(start.index + start[0].length).replace(/,/g, ' ').split(/\s+/).filter(Boolean).map(Number);
  let i = 0;
  const next = () => numbers[i++];
  if (start[1].trim().startsWith('INCLUDE')) { next(); i += 2 * next(); }
  next(); next();
  let factor = next();
  const [nv, nh, type] = [next(), next(), next()];
  next(); next(); next(); next();
  factor *= next();
  factor *= next();
  next();
  if (![1, 2, 3].includes(type) || !(nv > 0) || !(nh > 0)) return null;
  let v = Array.from({ length: nv }, next);
  let h = Array.from({ length: nh }, next);
  let at = Array.from({ length: nh }, () => Array.from({ length: nv }, () => next() * factor * WATTS));
  if (i > numbers.length || at.flat().some((x) => !Number.isFinite(x))) return null;
  if (type === 1) {
    // Some files run from 90° to 270°.
    if (near(h[0], 90)) h = h.map((x) => x - 90);
    if (h.length === 1) { h = [0, 360]; at = [at[0], at[0]]; }
    // A quarter or a half stands for the whole.
    for (const turn of [90, 180]) if (near(h.at(-1), turn)) { const n = h.length; for (let k = n - 2; k >= 0; k--) { h.push(2 * turn - h[k]); at.push(at[k]); } }
    if (near(h[0], 0) && !near(h.at(-1), 360)) { const gap = 360 - h.at(-1); if (near(h.at(-1) - h.at(-2), gap) || near(h[1] - h[0], gap)) { h.push(360); at.push(at[0]); } }
  } else {
    if (type === 2) { at = v.map((_, j) => h.map((__, k) => at[k][j])); [h, v] = [v, h]; }
    // −90°…90°, or only 0°…90° with the other side the same.
    const both = (list) => (near(list[0], 0) ? [...list.slice(1).reverse().map((x) => -x), ...list] : [...list]);
    const pick = (list) => (near(list[0], 0) ? [...list.keys()].slice(1).reverse().concat([...list.keys()]) : [...list.keys()]);
    const [rows, columns] = [pick(h), pick(v)];
    at = rows.map((r) => columns.map((c) => at[r][c]));
    [h, v] = [both(h), both(v)];
    v = v.map((x) => x + 90);
    if (type === 2) h = h.map((x) => x + 90); else { h = h.map((x) => 180 - x).reverse(); at.reverse(); }
  }
  return { v: v.map((x) => x * RAD), h: h.map((x) => x * RAD), at };
}

const seen = new Map();
/** The same, kept for texts already read. */
export function parseIES(text) {
  if (!text) return null;
  if (!seen.has(text)) { if (seen.size > 16) seen.clear(); seen.set(text, readIES(text)); }
  return seen.get(text);
}

const cubic = (p, t) => p[1] + 0.5 * t * (p[2] - p[0] + t * (2 * p[0] - 5 * p[1] + 4 * p[2] - p[3] + t * (3 * (p[1] - p[2]) + p[3] - p[0])));
/** How bright the lamp is towards a unit direction; straight down is −Z. */
export function iesAt({ v, h, at }, d) {
  const up = Math.acos(Math.max(-1, Math.min(1, -d[2])));
  const around = Math.atan2(d[0], d[1]) + Math.PI;
  if (up < v[0] || up >= v.at(-1) + 1e-6 || around < h[0] - 1e-6 || around > h.at(-1) + 1e-6) return 0;
  const cell = (list, x) => { let i = 0; while (i < list.length - 2 && x >= list[i + 1]) i++; return [i, list.length > 1 ? Math.min(1, Math.max(0, (x - list[i]) / (list[i + 1] - list[i]))) : 0]; };
  const [hi, hf] = cell(h, around);
  const [vi, vf] = cell(v, up);
  // Round the circle the neighbours go on; at either end of the height the last value stays.
  const full = near(h[0], 0) && Math.abs(h.at(-1) - 2 * Math.PI) < 1e-4;
  const row = (k) => { const n = h.length; if (k < 0) return full ? at[n - 2] : at[0]; if (k >= n) return full ? at[1 % n] : at[n - 1]; return at[k]; };
  const value = (r) => { const get = (j) => r[Math.max(0, Math.min(v.length - 1, j))]; return cubic([get(vi - 1), get(vi), get(vi + 1), get(vi + 2)], vf); };
  return Math.max(0, cubic([value(row(hi - 1)), value(row(hi)), value(row(hi + 1)), value(row(hi + 2))], hf));
}
