// A long screenshot from pictures taken while the user scrolls: each picture is laid where it overlaps
// the one before. Rows are compared by a short signature (the mean grey of 16 columns), so this is quick.
// Parts that stay put while the page moves (a title bar above, a bar below) are found and used once.
const COLUMNS = 16;

/** Signatures of every row of an RGBA picture: Float32Array(height × 16). */
export function rowSignatures({ data, width, height }) {
  const out = new Float32Array(height * COLUMNS);
  const step = width / COLUMNS;
  for (let y = 0; y < height; y += 1) {
    for (let c = 0; c < COLUMNS; c += 1) {
      const from = Math.floor(c * step);
      const to = Math.max(from + 1, Math.floor((c + 1) * step));
      let sum = 0;
      for (let x = from; x < to; x += 1) { const i = (y * width + x) * 4; sum += data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11; }
      out[y * COLUMNS + c] = sum / (to - from);
    }
  }
  return out;
}

const difference = (a, ya, b, yb) => { let d = 0; for (let c = 0; c < COLUMNS; c += 1) d += Math.abs(a[ya * COLUMNS + c] - b[yb * COLUMNS + c]); return d / COLUMNS; };
const SAME = 2.5;

/** Rows at the top and bottom that are the same in both pictures (they did not scroll). */
export function fixedEdges(a, b, height) {
  let top = 0;
  while (top < height * 0.4 && difference(a, top, b, top) < SAME) top += 1;
  let bottom = 0;
  while (bottom < height * 0.4 && difference(a, height - 1 - bottom, b, height - 1 - bottom) < SAME) bottom += 1;
  return { top, bottom };
}

/**
 * How far picture `b` scrolled down from `a` (rows): 0 = nothing moved, null = no overlap was found.
 * Rows without any structure (plain paper) say nothing and are left out.
 */
export function scrollBetween(a, b, height, { top = 0, bottom = 0 } = {}) {
  const plain = (s, y) => { let low = Infinity; let high = -Infinity; for (let c = 0; c < COLUMNS; c += 1) { const v = s[y * COLUMNS + c]; if (v < low) low = v; if (v > high) high = v; } return high - low < 3; };
  const end = height - bottom;
  let best = null;
  for (let shift = 0; shift <= end - top - 12; shift += 1) {
    let sum = 0;
    let count = 0;
    let marks = 0;
    const rows = end - top - shift;
    const stride = Math.max(1, Math.floor(rows / 160));
    for (let y = top; y < end - shift; y += stride) {
      const p = plain(a, y + shift) && plain(b, y);
      const d = difference(a, y + shift, b, y);
      if (!p) marks += 1;
      sum += d * (p ? 0.25 : 1);
      count += p ? 0.25 : 1;
      if (count > 24 && sum / count > 14) break;
    }
    const score = sum / Math.max(1, count);
    if (marks >= 4 && score < SAME && (!best || score < best.score - 0.05)) best = { shift, score };
  }
  return best ? best.shift : null;
}

/**
 * Where each picture goes: [{ index, from, rows, at }] (rows `from` … of picture `index` laid at `at`)
 * and the total height. Pictures without overlap or movement are skipped.
 */
export function stitchPlan(pictures) {
  if (!pictures.length) return { parts: [], height: 0 };
  const { height } = pictures[0];
  const signs = pictures.map(rowSignatures);
  let edges = null;
  for (let i = 1; i < pictures.length; i += 1) {
    const found = fixedEdges(signs[i - 1], signs[i], height);
    if (found.top + found.bottom < height * 0.75) edges = edges ? { top: Math.min(edges.top, found.top), bottom: Math.min(edges.bottom, found.bottom) } : found;
  }
  const { top, bottom } = edges ?? { top: 0, bottom: 0 };
  const parts = [{ index: 0, from: 0, rows: height - bottom, at: 0 }];
  let at = height - bottom;
  let last = 0;
  for (let i = 1; i < pictures.length; i += 1) {
    const shift = scrollBetween(signs[last], signs[i], height, { top, bottom });
    if (!shift) continue; // nothing new, or a jump too far (the next picture may still fit)
    parts.push({ index: i, from: height - bottom - shift, rows: shift, at });
    at += shift;
    last = i;
  }
  if (bottom) { parts.push({ index: last, from: height - bottom, rows: bottom, at }); at += bottom; }
  return { parts, height: at };
}
