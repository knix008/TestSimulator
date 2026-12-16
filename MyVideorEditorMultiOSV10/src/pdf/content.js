// The drawing orders of a PDF page (its content stream) read as far as editing needs it: where each order
// that shows text or a picture stands, so that it can be taken out without moving anything else. Pure.

const WHITE = new Set([0, 9, 10, 12, 13, 32]);
const DELIMITER = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));
const SHOWS = new Set(['Tj', 'TJ', "'", '"']);

/** The orders: [{ op, start, end, args: [{ start, end, name? }] }] — `start` is where the first operand begins. */
export function readOrders(bytes) {
  const orders = [];
  let args = [];
  let i = 0;
  const { length } = bytes;
  const text = (a, b) => { let s = ''; for (let k = a; k < b; k += 1) s += String.fromCharCode(bytes[k]); return s; };
  const skipString = () => { let depth = 0; while (i < length) { const c = bytes[i]; if (c === 92) i += 1; else if (c === 40) depth += 1; else if (c === 41) { depth -= 1; if (!depth) { i += 1; return; } } i += 1; } };
  while (i < length) {
    const c = bytes[i];
    if (WHITE.has(c)) { i += 1; continue; }
    if (c === 37) { while (i < length && bytes[i] !== 10 && bytes[i] !== 13) i += 1; continue; }
    const start = i;
    if (c === 40) { skipString(); args.push({ start, end: i }); continue; }
    if (c === 60 && bytes[i + 1] !== 60) { while (i < length && bytes[i] !== 62) i += 1; i += 1; args.push({ start, end: i }); continue; }
    if (c === 91 || c === 60) {
      // An array or a dictionary as one operand.
      let depth = 0;
      do {
        const x = bytes[i];
        if (x === 40) { skipString(); continue; }
        if (x === 37) { while (i < length && bytes[i] !== 10 && bytes[i] !== 13) i += 1; continue; }
        if (x === 91) depth += 1;
        else if (x === 93) depth -= 1;
        else if (x === 60 && bytes[i + 1] === 60) { depth += 1; i += 1; } else if (x === 62 && bytes[i + 1] === 62) { depth -= 1; i += 1; } else if (x === 60) while (i < length && bytes[i] !== 62) i += 1;
        i += 1;
      } while (depth > 0 && i < length);
      args.push({ start, end: i });
      continue;
    }
    if (c === 47) { i += 1; while (i < length && !WHITE.has(bytes[i]) && !DELIMITER.has(bytes[i])) i += 1; args.push({ start, end: i, name: text(start + 1, i) }); continue; }
    if (DELIMITER.has(c)) { i += 1; continue; }
    while (i < length && !WHITE.has(bytes[i]) && !DELIMITER.has(bytes[i])) i += 1;
    const word = text(start, i);
    if (/^[+-]?[\d.]+$|^[+-]?[\d.]+-/.test(word) || ['true', 'false', 'null'].includes(word)) { args.push({ start, end: i, word }); continue; }
    if (word === 'ID') {
      // The bytes of a picture inside the stream: they end at an EI of its own.
      i += 1;
      while (i < length && !(bytes[i] === 69 && bytes[i + 1] === 73 && WHITE.has(bytes[i - 1]) && (i + 2 >= length || WHITE.has(bytes[i + 2])) && plain(bytes, i + 2))) i += 1;
      i += 2;
      orders.push({ op: 'BI', start: orders.inline ?? start, end: i, args: [] });
      args = [];
      continue;
    }
    if (word === 'BI') { orders.inline = start; args = []; continue; }
    orders.push({ op: word, start: args[0]?.start ?? start, end: i, args });
    args = [];
  }
  return orders;
}
/** What follows the end of an inline picture looks like orders again, not like more of its bytes. */
const plain = (bytes, at) => { for (let k = at; k < Math.min(bytes.length, at + 12); k += 1) if (bytes[k] > 126 || (bytes[k] < 32 && !WHITE.has(bytes[k]))) return false; return true; };

const latin = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const num = (n) => String(Math.round(n * 1000) / 1000);

/** How many orders show text. */
export const countShows = (bytes) => readOrders(bytes).filter((o) => SHOWS.has(o.op)).length;

/**
 * The stream without some texts and pictures. `texts`: Map of the order's number (counted over those that
 * show text) → how far it moved, in thousandths of the text size; `pictures`: numbers counted over the
 * orders that draw something named in `pictureNames`.
 */
export function cutOrders(bytes, { texts = new Map(), pictures = new Set(), pictureNames = new Set() } = {}) {
  const parts = [];
  let at = 0;
  let show = -1;
  let picture = -1;
  const put = (order, replacement) => { parts.push(bytes.subarray(at, order.start), latin(replacement)); at = order.end; };
  for (const order of readOrders(bytes)) {
    if (SHOWS.has(order.op)) {
      show += 1;
      if (!texts.has(show)) continue;
      // The place after the text stays what it was: what follows may build on it.
      const move = `[${num(-texts.get(show))}] TJ`;
      const raw = (a) => String.fromCharCode(...bytes.subarray(a.start, a.end));
      if (order.op === "'") put(order, `T* ${move}`);
      else if (order.op === '"') put(order, `${raw(order.args[0])} Tw ${raw(order.args[1])} Tc T* ${move}`);
      else put(order, move);
    } else if (order.op === 'BI' || (order.op === 'Do' && pictureNames.has(order.args[0]?.name))) {
      picture += 1;
      if (pictures.has(picture)) put(order, '');
    }
  }
  parts.push(bytes.subarray(at));
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let to = 0;
  for (const part of parts) { out.set(part, to); to += part.length; }
  return out;
}
