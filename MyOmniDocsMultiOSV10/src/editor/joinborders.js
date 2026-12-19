// Paragraphs one under the other with the same borders make one box: the lines between them are left out,
// unless one of them says it has borders of its own (data-px "apart"). What was found stands in data-join
// (a mark of the screen, never saved).
// In documents of the .hwp kind the room between a box and its text lies in the space before and after the
// paragraph: it takes none of its own (data-lift, the margins that are left; also only for the screen).

export const JOIN = 'data-join';
export const LIFT = 'data-lift';
const known = new Set();
let sheet = null;

/** The margins (px) of the paragraphs that begin or end a box, less the room within it. */
function lift(root, list, marks) {
  for (const p of root.querySelectorAll(`[${LIFT}]`)) p.removeAttribute(LIFT);
  if (!root.closest('.lead-lists')) return;
  const found = list.map((p) => {
    const c = getComputedStyle(p);
    const less = (margin, pad, joined) => { const m = parseFloat(margin) || 0; return Math.round((joined ? m : m - (parseFloat(pad) || 0)) * 100) / 100; };
    const own = [parseFloat(c.marginTop) || 0, parseFloat(c.marginBottom) || 0];
    const now = [less(c.marginTop, c.paddingTop, /up/.test(marks.get(p))), less(c.marginBottom, c.paddingBottom, /down/.test(marks.get(p)))];
    return own.some((v, i) => Math.abs(v - now[i]) > 0.02) ? now.join(' ') : '';
  });
  list.forEach((p, i) => { if (found[i]) p.setAttribute(LIFT, found[i]); });
  if (!sheet?.isConnected) { sheet = document.createElement('style'); sheet.dataset.lifts = ''; document.head.append(sheet); known.clear(); }
  for (const key of new Set(found)) {
    if (!key || known.has(key)) continue;
    known.add(key);
    const [top, bottom] = key.split(' ');
    sheet.append(`[${LIFT}="${key}"] { margin-top: ${top}px !important; margin-bottom: ${bottom}px !important; }\n`);
  }
}

const SIDES = ['Top', 'Right', 'Bottom', 'Left'];

/** The borders of a paragraph, and where its sides stand if it has lines there. */
function looks(p) {
  const s = p.style;
  const sides = SIDES.map((side) => s[`border${side}`]);
  const beside = sides[1] || sides[3] ? `${s.marginLeft}|${s.marginRight}` : '';
  return `${sides.join('|')}|${beside}`;
}

/** Marks the paragraphs under `root` that go on the box of the one before ("up") or have theirs gone on ("down"). */
export function joinBorders(root) {
  const marks = new Map();
  const list = [...root.querySelectorAll('[data-pb]')];
  const open = (p) => !/(^| )apart( |$)/.test(p.dataset.px ?? '');
  for (const p of list) {
    const next = p.nextElementSibling;
    if (!next?.hasAttribute('data-pb') || !open(p) || !open(next) || looks(p) !== looks(next)) continue;
    marks.set(p, `${marks.get(p) ?? ''} down`.trim());
    marks.set(next, 'up');
  }
  for (const p of root.querySelectorAll(`[${JOIN}]`)) if (!marks.has(p)) p.removeAttribute(JOIN);
  for (const [p, mark] of marks) if (p.getAttribute(JOIN) !== mark) p.setAttribute(JOIN, mark);
  if (list.length) lift(root, list, marks);
}
