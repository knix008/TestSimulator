// The spreadsheet core sends the plain cells of a sheet as one text (crates/sheetcore/src/packed.rs):
// half a million JSON objects would take seconds. Here they become the objects everyone reads.
const INPUT = 1;
const NO_INPUT = 2;
const TEXT = 4;
const VALUE = 8;
const EMPTY = 16;

function unpackSheet(sheet) {
  if (typeof sheet?.packed !== 'string') return;
  const rest = sheet.cells;
  const out = [];
  let next = 0;
  let r = 0;
  if (sheet.packed) {
    for (const line of sheet.packed.split('\n')) {
      if (line === '*') { out.push(rest[next++]); continue; }
      const f = line.split('\t');
      r += +f[0];
      const flags = +f[2];
      const d = f[4];
      const value = flags & VALUE ? f[flags & INPUT ? 6 : 5] : d;
      const cell = { r, c: +f[1], v: flags & EMPTY ? null : flags & TEXT ? value : +value, d, k: flags & EMPTY ? 'z' : flags & TEXT ? 's' : 'n' };
      if (!(flags & NO_INPUT)) cell.i = flags & INPUT ? f[5] : d;
      if (f[3] !== '0') cell.s = +f[3];
      out.push(cell);
    }
  }
  while (next < rest.length) out.push(rest[next++]);
  sheet.cells = out;
  delete sheet.packed;
}

/** Requests whose answer can hold whole sheets. */
export const hasSheets = (method) => /^sheet\.(open|new|template|snapshot|apply|undo|redo)$/.test(method);

/** The answer with its sheets' cells as objects. */
export function unpackCells(answer) {
  if (Array.isArray(answer?.sheets)) answer.sheets.forEach(unpackSheet);
  return answer;
}
