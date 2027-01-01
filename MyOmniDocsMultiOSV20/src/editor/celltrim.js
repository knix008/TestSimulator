// Cells measured from letter to letter: tables of files whose rows do not count the space a line spacing
// puts over the first and under the last line of a cell (the table's `tight`, objx.rs). That space is
// taken out again with a margin before and after the cell's text, from style rules of this module: the
// text itself is not touched, and the attribute that names the rule is no part of the document.
const TIGHT = 'table[data-tx*=\'"tight":true\']';
export const TRIM = 'data-trim';
const DOWN = /^(UL|OL|LI|DIV|BLOCKQUOTE|DL|DT|DD)$/;
const known = new Set();
let sheet = null;

/** A rule for each pair of margins there is, in one style sheet of the page. */
function rule(key) {
  if (known.has(key)) return;
  known.add(key);
  if (!sheet?.isConnected) { sheet = document.createElement('style'); sheet.dataset.trims = ''; document.head.appendChild(sheet); }
  const [over, under] = key.split(' ');
  const part = (side, name, value) => (Number(value) ? `[${TRIM}="${key}"]${side} { content: ''; display: block; block-size: 0; ${name}: -${value}px; }\n` : '');
  sheet.append(part('::before', 'margin-block-end', over) + part(':not([data-kinds])::after', 'margin-block-start', under)
    // (Finer lines are drawn after the text of their cell: there the last paragraph gives the room.)
    + (Number(under) ? `[${TRIM}="${key}"][data-kinds] > :last-child { margin-block-end: -${under}px !important; }\n` : ''));
}

/** The first or last paragraph of a cell; null where a table or a picture stands there. */
function edge(cell, first) {
  let el = cell;
  for (;;) {
    const next = first ? el.firstElementChild : el.lastElementChild;
    if (!next || (el === cell && next.tagName !== 'P' && !DOWN.test(next.tagName) && !/^H[1-6]$/.test(next.tagName))) return el === cell ? null : el;
    if (el !== cell && !DOWN.test(next.tagName) && next.tagName !== 'P') return el;
    el = next;
    if (el.tagName === 'P' || /^H[1-6]$/.test(el.tagName)) return el;
  }
}

/** The space under the line of a table that ends a cell as a letter of it (its gap, tablefx.js). */
function gapOf(cell) {
  const last = cell.lastElementChild;
  if (last?.tagName !== 'TABLE') return 0;
  try {
    const { place } = JSON.parse(last.dataset.tx ?? '{}');
    return place?.asChar && place.gap > 0 ? Math.round(place.gap * 40 / 3) / 10 : 0;
  } catch { return 0; }
}

/** The space over or under the letters of a paragraph's line: half of what its line is taller than its letters. */
function spaceOf(block) {
  let size = 0;
  let line = 0;
  const add = (el) => { const cs = getComputedStyle(el); const fs = parseFloat(cs.fontSize) || 0; size = Math.max(size, fs); line = Math.max(line, parseFloat(cs.lineHeight) || fs); };
  add(block);
  let some = false;
  for (const el of block.querySelectorAll('span, b, i, u, s, a, strong, em, font')) if ([...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) { if (!some) { some = true; if (![...block.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) size = 0; } add(el); }
  return Math.max(0, Math.round((line - size) * 5) / 10);
}

/** Brings the margins of all cells under `root` up to date (before the pages are laid out). */
export function trimCells(root) {
  const old = new Set(root.querySelectorAll(`[${TRIM}]`));
  // First all is measured, then written: a rule or an attribute in between would make the browser work out every style anew.
  const found = new Map();
  for (const table of root.querySelectorAll(TIGHT)) {
    for (const row of table.rows) {
      for (const cell of row.cells) {
        const a = edge(cell, true);
        const b = edge(cell, false);
        // (Lines of the table take no room of the cell there: half of each stands in it here.)
        const cs = getComputedStyle(cell);
        const half = (side) => (cs[`border${side}Style`] === 'none' || cs[`border${side}Style`] === 'hidden' ? 0 : (parseFloat(cs[`border${side}Width`]) || 0) / 2);
        const tenth = (v) => Math.round(v * 10) / 10;
        const space = b ? spaceOf(b) : gapOf(cell);
        const under = tenth(space + half('Bottom'));
        const over = tenth((a && !a.querySelector('img, .shape, .math') ? (a === b ? space : spaceOf(a)) : 0) + half('Top'));
        if (!over && !under) continue;
        const key = `${over} ${under}`;
        found.set(cell, key);
        old.delete(cell);
      }
    }
  }
  for (const cell of old) cell.removeAttribute(TRIM);
  for (const [cell, key] of found) {
    rule(key);
    if (cell.getAttribute(TRIM) !== key) cell.setAttribute(TRIM, key);
  }
}
