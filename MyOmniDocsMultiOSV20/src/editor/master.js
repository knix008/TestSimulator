// A master document in the editor: the links to other files stand in the text as a pair of marks,
// <hr class="subdoc" data-href="…"> … <hr class="subdoc-end">, with the linked file's text (as read
// last) between them. That text belongs to its file: it is shown, counted, numbered, found and
// printed with the rest, but changed only by opening the file. What is set here (locked, folded
// away, labels) is the screen's own and never reaches the saved document.
// Reading the files and the commands: src/mastertools.js.
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';

export const START = 'hr.subdoc';
export const END = 'hr.subdoc-end';

export const hasParts = (body) => Boolean(body?.querySelector(`:scope > ${START}`));

/** "chapters/one%20two.docx" or "C:\\x\\one.docx" → the file's name. */
export const fileName = (href) => String(href ?? '').split(/[\\/]/).pop();

/** Every link of the text in order: { start, end, depth, parent, index } (depth 0: this document's own). */
export function regions(body) {
  const out = [];
  const open = [];
  for (const el of body?.children ?? []) {
    if (el.matches(START)) {
      const region = { start: el, end: null, depth: open.length, parent: open[open.length - 1] ?? null, index: out.length };
      out.push(region);
      open.push(region);
    } else if (el.matches(END) && open.length) open.pop().end = el;
  }
  return out;
}

/** What stands between a link's marks. */
export function inner(region) {
  const out = [];
  for (let el = region.start.nextSibling; el && el !== region.end; el = el.nextSibling) out.push(el);
  return out;
}

/** Whether there is text between a link's marks. */
export const filled = (region) => inner(region).some((el) => el.nodeType === 1 && !el.matches('hr'));

/** A link with its marks and all between them. */
export const whole = (region) => [region.start, ...inner(region), ...(region.end ? [region.end] : [])];

/** The innermost link whose text holds `node` (null: the master document's own text). */
export function regionAt(body, node) {
  let el = node?.nodeType === 1 ? node : node?.parentElement;
  while (el && el.parentElement !== body) el = el.parentElement;
  if (!el) return null;
  let found = null;
  for (const r of regions(body)) if (whole(r).includes(el)) found = r;
  return found;
}

/** A mark whose partner was deleted is put right: a link alone holds nothing, an end alone goes. */
function repair(body) {
  const open = [];
  for (const el of [...body.children]) {
    if (el.matches(START)) open.push(el);
    else if (el.matches(END) && !open.pop()) el.remove();
  }
  for (const start of open) { const end = document.createElement('hr'); end.className = 'subdoc-end'; start.after(end); }
}

const EMPTY = (el) => !el.textContent && el.childNodes.length <= 1 && (!el.firstChild || el.firstChild.nodeName === 'BR');

function labelOf(hr, text) {
  const name = hr.dataset.href || '?';
  const state = hr.dataset.state;
  if (['missing', 'cycle', 'unreadable'].includes(state)) return t(`master.mark.${state}${state === 'missing' && text ? 'Kept' : ''}`, { name });
  if (hr.dataset.collapsed === '1') return t('master.mark.collapsed', { name });
  return text ? name : t('master.mark.empty', { name });
}

/**
 * Locks the linked texts, folds away what is folded, names the marks and keeps a place to type after
 * the last link. `all` (printing): everything is shown and nothing is added.
 */
export function lockParts(body, notes, { all = false } = {}) {
  if (!body.querySelector(`:scope > hr.subdoc, :scope > hr.subdoc-end, :scope > [data-sub], :scope > [data-sub-gap]`)) return;
  repair(body);
  const set = (el, name, value) => { if (value === null) { if (el.hasAttribute(name)) el.removeAttribute(name); } else if (el.getAttribute(name) !== String(value)) el.setAttribute(name, value); };
  const mark = (el, depth, hidden) => {
    if (!depth && el.hasAttribute('data-sub') && !el.matches('.toc, hr')) el.removeAttribute('contenteditable');
    set(el, 'data-sub', depth || null);
    set(el, 'data-sub-hidden', hidden ? 1 : null);
    if (depth || el.matches('hr.subdoc, hr.subdoc-end')) set(el, 'contenteditable', 'false');
  };
  for (const el of body.querySelectorAll(':scope > [data-sub-gap]')) { if (!EMPTY(el)) el.removeAttribute('data-sub-gap'); else if (all || !(el.previousElementSibling?.matches(END) ?? true) || (el.nextElementSibling && !el.nextElementSibling.matches(START))) el.remove(); }
  const open = [];
  const held = new Map();
  for (const el of body.children) {
    if (el.matches(END)) { open.pop(); mark(el, open.length, open.some((f) => f)); continue; }
    const hidden = !all && open.some((f) => f);
    mark(el, open.length, hidden);
    if (open.length) for (const ref of el.querySelectorAll('sup.fn-ref[data-note]')) held.set(ref.dataset.note, hidden);
    if (el.matches(START)) open.push(!all && el.dataset.collapsed === '1');
  }
  for (const note of notes?.children ?? []) mark(note, held.has(note.dataset.noteBody) ? 1 : 0, held.get(note.dataset.noteBody));
  if (all) return;
  for (const r of regions(body)) {
    const text = filled(r);
    set(r.start, 'data-label', labelOf(r.start, text));
    set(r.start, 'data-bar', !text || r.start.dataset.collapsed === '1' || r.start.dataset.state ? 1 : null);
  }
  // Between two links, before the first and after the last there is a place for the caret.
  const gap = () => { const p = document.createElement('p'); p.dataset.subGap = '1'; p.innerHTML = '<br>'; return p; };
  for (const r of regions(body)) {
    if (r.depth) continue;
    if (!r.start.previousElementSibling || r.start.previousElementSibling.matches(END)) r.start.before(gap());
    if (!r.end.nextElementSibling) r.end.after(gap());
  }
}

/** Takes the screen's own off a copy of the text that is to be saved. */
export function unlockCopy(copy) {
  for (const el of copy.querySelectorAll('[data-sub-gap]')) { if (EMPTY(el)) el.remove(); else el.removeAttribute('data-sub-gap'); }
  for (const el of copy.querySelectorAll('[data-sub], [data-sub-hidden]')) { el.removeAttribute('data-sub'); el.removeAttribute('data-sub-hidden'); }
  for (const el of copy.querySelectorAll('hr.subdoc')) { el.removeAttribute('data-label'); el.removeAttribute('data-bar'); el.removeAttribute('data-picked'); }
}

/** Beside the text: a line along each linked text and its file's name in the margin (HTML for .flow-under). */
export function partMarks(view, flowLeft) {
  if (!hasParts(view.body) || !view.boxes?.length) return '';
  const origin = view.stack.getBoundingClientRect();
  const z = view.zoom || 1;
  const out = [];
  for (const r of regions(view.body)) {
    if (r.start.hasAttribute('data-bar') || r.start.hasAttribute('data-sub-hidden')) continue;
    const rects = inner(r).filter((el) => el.nodeType === 1).map((el) => el.getBoundingClientRect()).filter((b) => b.height > 0);
    if (!rects.length) continue;
    const top = (Math.min(...rects.map((b) => b.top)) - origin.top) / z;
    const bottom = (Math.max(...rects.map((b) => b.bottom)) - origin.top) / z;
    const first = view.pageAtY(top + 1);
    const last = view.pageAtY(bottom - 1);
    for (let i = first; i <= last; i += 1) {
      const box = view.boxes[i];
      const a = Math.max(top, box.top + box.p.top);
      const b = Math.min(bottom, box.top + box.p.height - box.p.bottom);
      if (b <= a) continue;
      const left = (box.p.x ?? 0) + box.p.left - flowLeft;
      out.push(`<div class="sub-line" style="left:${left - 12 - r.depth * 6}px;top:${a}px;height:${b - a}px"></div>`);
      if (i === first && !r.depth) out.push(`<div class="sub-tab" data-sub-tab="${r.index}" title="${escapeHtml(r.start.dataset.href ?? '')}" style="left:${(box.p.x ?? 0) + box.p.width - box.p.right - flowLeft + 10}px;top:${a}px;max-width:${Math.max(20, box.p.right - 18)}px">${escapeHtml(fileName(r.start.dataset.href))}</div>`);
    }
  }
  return out.join('');
}

// ───────────────────────── the linked texts stay as their files have them

/**
 * Before a command changes the text: what the linked texts are. → a function for after it, which puts
 * back every linked text the command changed (a link deleted whole, with all its text, stays deleted).
 * null: there are none.
 */
export function guardParts(body) {
  if (!hasParts(body)) return null;
  const before = regions(body).filter((r) => !r.depth).map((r) => { const nodes = whole(r); return { nodes, html: nodes.map((n) => n.outerHTML ?? n.data) }; });
  return () => {
    let put = 0;
    for (const { nodes, html } of before) {
      const left = nodes.filter((n) => n.parentNode === body);
      if (!left.length) continue;
      const same = left.length === nodes.length && nodes.every((n, i) => (n.outerHTML ?? n.data) === html[i] && (i === 0 || nodes[i - 1].nextSibling === n));
      if (same) continue;
      const place = document.createComment('');
      left[0].before(place);
      for (const n of nodes) n.remove();
      const holder = document.createElement('div');
      holder.innerHTML = html.join('');
      place.replaceWith(...holder.childNodes);
      put += 1;
    }
    return put;
  };
}

/**
 * What a deletion or a typed letter over `range` does to the linked texts: 'out' (none touched),
 * 'whole' (some, each with both its marks: they go, `links`), 'part' (not allowed).
 */
export function touch(body, range) {
  if (!hasParts(body)) return { kind: 'out', links: [] };
  const links = [];
  for (const r of regions(body)) {
    if (r.depth) continue;
    const all = document.createRange();
    all.setStartBefore(r.start);
    all.setEndAfter(r.end);
    if (range.compareBoundaryPoints(Range.END_TO_START, all) >= 0 || range.compareBoundaryPoints(Range.START_TO_END, all) <= 0) continue;
    if (range.compareBoundaryPoints(Range.START_TO_START, all) <= 0 && range.compareBoundaryPoints(Range.END_TO_END, all) >= 0) links.push(r);
    else return { kind: 'part', links: [] };
  }
  return { kind: links.length ? 'whole' : 'out', links };
}
