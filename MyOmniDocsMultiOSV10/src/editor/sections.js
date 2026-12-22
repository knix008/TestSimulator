// The parts of a document under its headings: a heading with everything up to the next heading of the
// same or a higher level. The navigator moves them (dragged, or Move up / Move down), promotes and demotes
// them, and the text folds them away under a collapsed heading (wordviews.js). Only the headings that
// stand in the text itself count (not those in tables, text boxes or a table of contents).
import { OUTLINE, outlineLevel } from './numbers.js';
import { setBlockStyle } from './format.js';

/** Whether `el` is a heading of the text's own (a child of `body`). */
export const isHeading = (el, body) => Boolean(el && el.parentElement === body && el.matches(OUTLINE) && !el.matches('.toc, .toc *'));

/** The text's own headings, in order. */
export const headingsOf = (body) => [...body.children].filter((el) => isHeading(el, body));

/** A heading and what is under it: the elements up to the next heading of its level or a higher one. */
export function sectionOf(h) {
  const body = h.parentElement;
  const level = outlineLevel(h);
  const out = [h];
  for (let el = h.nextElementSibling; el; el = el.nextElementSibling) {
    if (isHeading(el, body) && outlineLevel(el) <= level) break;
    out.push(el);
  }
  return out;
}

/** The heading whose part holds `node` (null before the first heading). */
export function headingAt(body, node) {
  let el = node?.nodeType === 1 ? node : node?.parentElement;
  while (el && el.parentElement !== body) el = el.parentElement;
  for (; el; el = el.previousElementSibling) if (isHeading(el, body)) return el;
  return null;
}

/** Moves a heading's part before `before` (null: to the end). False where it cannot go (into itself). */
export function moveSection(h, before) {
  const part = sectionOf(h);
  if (before && part.includes(before)) return false;
  if (before === part[part.length - 1].nextElementSibling && before !== null) return false;
  const body = h.parentElement;
  for (const el of part) body.insertBefore(el, before);
  return true;
}

/** The element after a heading's part (null at the end). */
export const afterSection = (h) => sectionOf(h).at(-1).nextElementSibling;

/** The heading of the same level just before `h` under the same parent heading, or null. */
export function previousSibling(h) {
  const body = h.parentElement;
  const level = outlineLevel(h);
  for (let el = h.previousElementSibling; el; el = el.previousElementSibling) {
    if (!isHeading(el, body)) continue;
    const l = outlineLevel(el);
    if (l === level) return el;
    if (l < level) return null;
  }
  return null;
}

/** The heading of the same level just after `h`'s part, or null. */
export function nextSibling(h) {
  const next = afterSection(h);
  return next && isHeading(next, h.parentElement) && outlineLevel(next) === outlineLevel(h) ? next : null;
}

/** Moves a heading's part one up (-1) or down (+1) among the parts of its level; false where it cannot. */
export function stepSection(h, dir) {
  if (dir < 0) {
    const prev = previousSibling(h);
    return prev ? moveSection(h, prev) : false;
  }
  const next = nextSibling(h);
  return next ? moveSection(next, h) : false;
}

/** Whether a heading's part can be promoted (-1) or demoted (+1) as a whole. */
export function canShift(h, by) {
  const part = sectionOf(h).filter((el) => isHeading(el, h.parentElement));
  return part.every((el) => { const l = outlineLevel(el) + by; return l >= 1 && l <= (el.tagName === 'P' ? 9 : 6); });
}

/** Promotes (-1) or demotes (+1) a heading and the headings under it. Returns the heading (it may be a new element). */
export function shiftSection(h, by) {
  if (!canShift(h, by)) return null;
  const body = h.parentElement;
  let first = null;
  for (const el of sectionOf(h).filter((x) => isHeading(x, body))) {
    const level = outlineLevel(el) + by;
    const made = el.tagName === 'P' ? (el.dataset.ol = String(level), el) : setBlockStyle(el, `h${level}`);
    first ??= made;
  }
  return first;
}
