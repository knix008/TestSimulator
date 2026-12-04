// Comparing two texts (Tools › Compare): a line diff (Myers' O(ND) algorithm on the lines), turned into
// side-by-side rows — equal lines, lines only on the left (deleted), only on the right (added) and changed
// pairs, with the changed characters of each pair marked. Options: ignore case, ignore white space.

/** The shortest edit script between two arrays (equal by key), as [op, aIndex, bIndex] with op '=', '-', '+'. */
export function diffSequences(a, b, key = (x) => x) {
  const ka = a.map(key);
  const kb = b.map(key);
  // Trim the common start and end: most comparisons differ in a few places.
  let start = 0;
  while (start < ka.length && start < kb.length && ka[start] === kb[start]) start += 1;
  let endA = ka.length;
  let endB = kb.length;
  while (endA > start && endB > start && ka[endA - 1] === kb[endB - 1]) { endA -= 1; endB -= 1; }
  const middle = myers(ka.slice(start, endA), kb.slice(start, endB));
  const out = [];
  for (let i = 0; i < start; i += 1) out.push(['=', i, i]);
  for (const [op, i, j] of middle) out.push([op, i + start, j + start]);
  for (let i = endA, j = endB; i < ka.length; i += 1, j += 1) out.push(['=', i, j]);
  return out;
}

function myers(a, b) {
  const n = a.length;
  const m = b.length;
  if (!n) return b.map((_, j) => ['+', 0, j]);
  if (!m) return a.map((_, i) => ['-', i, 0]);
  const max = n + m;
  const offset = max;
  let v = new Int32Array(2 * max + 2);
  const trace = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d += 1) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x += 1; y += 1; }
      v[offset + k] = x;
      if (x >= n && y >= m) { found = d; break; }
    }
  }
  trace.push(v.slice());
  // Walk back through the saved frontiers.
  const ops = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d -= 1) {
    const prev = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && prev[offset + k - 1] < prev[offset + k + 1]) ? k + 1 : k - 1;
    const prevX = prev[offset + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) { x -= 1; y -= 1; ops.push(['=', x, y]); }
    if (x === prevX) { y -= 1; ops.push(['+', x, y]); } else { x -= 1; ops.push(['-', x, y]); }
  }
  while (x > 0 && y > 0) { x -= 1; y -= 1; ops.push(['=', x, y]); }
  return ops.reverse();
}

/** The changed parts of two lines: [{ text, changed }] for each side (characters, with whole words kept together). */
export function diffChars(left, right) {
  const tokens = (s) => s.match(/[\p{L}\p{N}_]+|\s+|./gu) ?? [];
  const a = tokens(left);
  const b = tokens(right);
  const ops = diffSequences(a, b);
  const l = [];
  const r = [];
  const push = (list, text, changed) => {
    const last = list[list.length - 1];
    if (last && last.changed === changed) last.text += text; else list.push({ text, changed });
  };
  for (const [op, i, j] of ops) {
    if (op === '=') { push(l, a[i], false); push(r, b[j], false); } else if (op === '-') push(l, a[i], true); else push(r, b[j], true);
  }
  return { left: l, right: r };
}

/**
 * Side-by-side rows of two texts: { kind: 'same' | 'changed' | 'deleted' | 'added', left, right, leftNo, rightNo,
 * parts? } (left/right null where a side has no line), plus the start row of each difference block.
 */
export function compareTexts(leftText, rightText, { ignoreCase = false, ignoreSpace = false } = {}) {
  const a = splitLines(leftText);
  const b = splitLines(rightText);
  const key = (line) => { let k = ignoreSpace ? line.replace(/\s+/g, '') : line; if (ignoreCase) k = k.toLowerCase(); return k; };
  return compareRows(a, b, diffSequences(a, b, key));
}

/** The lines of a text: \r\n and \r count as \n, no empty last line (the Rust diff splits the same way). */
export const splitLines = (t) => { const lines = String(t ?? '').replace(/\r\n?/g, '\n').split('\n'); if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop(); return lines; };

const OPS = ['=', '-', '+'];

/**
 * compareTexts with the line diff done elsewhere: `lineDiff(left, right, options)` resolves to a flat
 * [op, i, j]* list (op 0 '=', 1 '-', 2 '+'), as the desktop app's Rust diff (src-tauri/src/diff.rs) returns.
 */
export async function compareTextsWith(lineDiff, leftText, rightText, options = {}) {
  const flat = await lineDiff(String(leftText ?? ''), String(rightText ?? ''), options);
  const ops = [];
  for (let n = 0; n + 2 < flat.length; n += 3) ops.push([OPS[flat[n]], flat[n + 1], flat[n + 2]]);
  return compareRows(splitLines(leftText), splitLines(rightText), ops);
}

/** Side-by-side rows from the lines of both texts and their edit script. */
function compareRows(a, b, ops) {
  const rows = [];
  let i = 0;
  while (i < ops.length) {
    const [op, ai, bi] = ops[i];
    if (op === '=') { rows.push({ kind: 'same', left: a[ai], right: b[bi], leftNo: ai + 1, rightNo: bi + 1 }); i += 1; continue; }
    // A run of deletions and additions: pair them up as changed lines, the rest stay deleted / added.
    const dels = [];
    const adds = [];
    while (i < ops.length && ops[i][0] !== '=') { if (ops[i][0] === '-') dels.push(ops[i][1]); else adds.push(ops[i][2]); i += 1; }
    const pairs = Math.min(dels.length, adds.length);
    for (let p = 0; p < pairs; p += 1) rows.push({ kind: 'changed', left: a[dels[p]], right: b[adds[p]], leftNo: dels[p] + 1, rightNo: adds[p] + 1, parts: diffChars(a[dels[p]], b[adds[p]]) });
    for (let p = pairs; p < dels.length; p += 1) rows.push({ kind: 'deleted', left: a[dels[p]], right: null, leftNo: dels[p] + 1, rightNo: null });
    for (let p = pairs; p < adds.length; p += 1) rows.push({ kind: 'added', left: null, right: b[adds[p]], leftNo: null, rightNo: adds[p] + 1 });
  }
  const blocks = [];
  rows.forEach((row, index) => { if (row.kind !== 'same' && (index === 0 || rows[index - 1].kind === 'same')) blocks.push(index); });
  const count = (kind) => rows.filter((row) => row.kind === kind).length;
  return { rows, blocks, stats: { changed: count('changed'), deleted: count('deleted'), added: count('added'), same: count('same') } };
}
