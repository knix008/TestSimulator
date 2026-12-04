// Edit › Column editor: the same text, or a number sequence, put on every line at one column.
// Numbers: start, step, how many times each repeats, base (10, 16, 8, 2), and padding to the widest
// value with zeros or spaces (or none).

/** The `count` values the column editor writes (strings). */
export function columnValues(count, { mode = 'text', text = '', start = 1, step = 1, repeat = 1, base = 10, pad = 'none', upper = true } = {}) {
  if (mode === 'text') return Array.from({ length: count }, () => String(text));
  const every = Math.max(1, Math.floor(repeat) || 1);
  const numbers = Array.from({ length: count }, (_, i) => Number(start) + Math.floor(i / every) * Number(step));
  const format = (n) => {
    const sign = n < 0 ? '-' : '';
    let digits = Math.abs(Math.trunc(n)).toString(base);
    if (base === 16 && upper) digits = digits.toUpperCase();
    return { sign, digits };
  };
  const parts = numbers.map(format);
  const width = Math.max(...parts.map((p) => p.sign.length + p.digits.length), 0);
  return parts.map(({ sign, digits }) => {
    const raw = sign + digits;
    if (pad === 'zeros') return sign + digits.padStart(width - sign.length, '0');
    if (pad === 'spaces') return raw.padStart(width, ' ');
    return raw;
  });
}

/** The visual column of an offset in a line (tabs to the next tab stop). */
export function visualColumn(line, offset, tabSize = 4) {
  let col = 0;
  for (let i = 0; i < offset && i < line.length; i += 1) col = line[i] === '\t' ? col + tabSize - (col % tabSize) : col + 1;
  return col;
}

/** The offset in a line at a visual column, and how many spaces must be added when the line is shorter. */
export function offsetAtColumn(line, column, tabSize = 4) {
  let col = 0;
  for (let i = 0; i < line.length; i += 1) {
    if (col >= column) return { offset: i, pad: 0 };
    col = line[i] === '\t' ? col + tabSize - (col % tabSize) : col + 1;
  }
  return { offset: line.length, pad: Math.max(0, column - col) };
}
