// Letters narrower or wider than their font (장평, the style's --cw in %): the browser has no such thing,
// so every word (every Korean letter, which a line may break after) is drawn in a small box of its own,
// scaled, and takes as much room as it shows. The boxes are the screen's alone: cleanHtml takes them out.
import { keepSelection, selectionKeeper, shown } from './fragments.js';

export const SCALED = 'data-cw';
const BLOCK = 'p, h1, h2, h3, h4, h5, h6, li, dt, dd, pre, td, th, blockquote, div';
const LEAVE = '.math, .field, .ruby, .enclose, sup.fn-ref, span[data-tab]';
const done = new WeakMap();

/** Takes the boxes out of `root`; → how many there were. */
export function unscale(root) {
  const list = root.querySelectorAll(`[${SCALED}]`);
  for (const el of list) { const parent = el.parentNode; while (el.firstChild) parent.insertBefore(el.firstChild, el); el.remove(); }
  return list.length;
}

/** Takes them out of the text, the caret where it was. */
export function releaseScaled(view) {
  const blocks = new Set([...view.flow.querySelectorAll(`[${SCALED}]`)].map((el) => el.closest(BLOCK) ?? el.parentElement));
  for (const el of blocks) { keepSelection(view, el, () => { unscale(el); el.normalize(); }); done.delete(el); }
}

const scaleOf = (el) => { const v = parseFloat(getComputedStyle(el).getPropertyValue('--cw')); return v >= 10 && v <= 600 && v !== 100 ? v / 100 : 1; };
/** A Korean, Chinese or Japanese letter with the signs that stay with it, a piece of a drawn line, or a word. */
const PIECES = /[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7a3][.,!?:;)\]}'"”’…。、」』）]*|[\u2500-\u257f]|[^\s\u2500-\u257f\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7a3]+/gu;

const LOOK = ['fontStyle', 'fontWeight', 'fontStretch', 'fontSize', 'fontFamily', 'letterSpacing', 'fontKerning', 'fontVariantCaps', 'fontFeatureSettings', 'textTransform'];
const PROPS = LOOK.map((name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));

/** Widths measured before, by look and text, for each zoom: the headers of a long document ask for the same ones. */
const known = new Map();
globalThis.document?.fonts?.addEventListener?.('loadingdone', () => known.clear());

/**
 * How wide the texts `wanted` ([look, text]) for `root` show: a map by both. Each is measured once in a place
 * of its own, while the document waits: a page of Korean has a box for every letter.
 */
function measured(view, root, wanted) {
  const z = view.zoom || 1;
  if (!known.has(z)) { if (known.size > 4) known.clear(); known.set(z, new Map()); }
  const widths = known.get(z);
  if (widths.size > 50000) widths.clear();
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;white-space:pre;line-height:1;';
  const found = new Map();
  for (const [font, text] of wanted) {
    const key = `${font}\n${text}`;
    if (found.has(key) || widths.has(key)) continue;
    const span = document.createElement('span');
    span.style.cssText = `position:absolute;word-spacing:0 !important;${font.split('|').map((v, i) => `${PROPS[i]}:${v} !important`).join(';')}`;
    span.textContent = text;
    probe.append(span);
    found.set(key, span);
  }
  if (!found.size) return widths;
  const waiting = [...new Set([root, view.body])];
  for (const el of waiting) el.style.contentVisibility = 'hidden';
  view.stack.append(probe);
  for (const [key, span] of found) widths.set(key, span.getBoundingClientRect().width);
  probe.remove();
  for (const el of waiting) { el.style.contentVisibility = ''; if (!el.getAttribute('style')) el.removeAttribute('style'); }
  return widths;
}

/** Draws the scaled letters of `root` (the body, the notes, a header). */
export function scaleLetters(view, root) {
  // (Letters have no width while the page is not shown: it is laid out again when it is.)
  if (!root.querySelector('[style*="--cw"]') || !shown(view.stack)) return;
  const blocks = new Set([...root.querySelectorAll('[style*="--cw"]')].map((el) => (el.matches(BLOCK) && !el.querySelector(BLOCK) ? el : el.closest(BLOCK) ?? root)));
  const boxes = [];
  const half = Boolean(view.doc?.look?.x?.halfSpaces);
  // Everything is read first and written after: styles read between writes are worked out anew each time.
  const look = (block) => { const cs = getComputedStyle(block); return `${cs.fontFamily}|${cs.fontSize}|${cs.wordBreak}`; };
  const text = (block) => `${block.querySelectorAll(`[${SCALED}]`).length}|${[...block.querySelectorAll(`:not([${SCALED}]):not([data-frag])`)].map((x) => `${x.tagName}${x.getAttribute('style') ?? ''}${x.dataset.lw ?? ''}`).join()}|${block.dataset.lw ?? ''}|${block.textContent}`;
  const looks = new Map([...blocks].map((block) => [block, look(block)]));
  const changed = [...blocks].filter((block) => done.get(block) !== `${looks.get(block)}|${text(block)}`);
  if (!changed.length) return;
  // (In a header that is only shown there is no caret to keep.)
  const keeper = () => (view.flow.contains(root) || root.contains(document.activeElement) ? selectionKeeper(view) : (_, fn) => fn());
  const kept = keeper();
  for (const block of changed) if (block.querySelector(`[${SCALED}]`)) kept(block, () => { if (unscale(block)) block.normalize(); });
  const work = changed.map((block) => {
    const nodes = [];
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.data.trim() || n.parentElement.closest(LEAVE) || !n.parentElement.closest('[style*="--cw"]')) continue;
      const s = scaleOf(n.parentElement);
      if (s === 1) continue;
      const cs = getComputedStyle(n.parentElement);
      const size = parseFloat(cs.fontSize) || 14;
      nodes.push({ node: n, s, font: LOOK.map((name) => cs[name]).join('|'), split: cs.wordBreak === 'keep-all' ? /\S+/gu : cs.wordBreak === 'break-all' ? /\S/gu : PIECES, space: `calc(${(half ? (parseFloat(cs.wordSpacing) || 0) + (parseFloat(cs.getPropertyValue('--sp')) || 0) * 0.5 * size + 0.5 * size * (s - 1) : 0.27 * size * (s - 1)).toFixed(2)}px - var(--sp, 0) * ${(0.5 * s).toFixed(3)}em)` });
    }
    return { block, nodes };
  });
  const z = view.zoom || 1;
  const vertical = view.stack.classList.contains('vertical');
  for (const { nodes } of work) for (const n of nodes) n.pieces = [...n.node.data.matchAll(n.split)];
  const wide = vertical ? null : measured(view, root, work.flatMap(({ nodes }) => nodes.flatMap(({ font, pieces }) => pieces.map((m) => [font, m[0]]))));
  const fit = (box, s, width) => { box.style.transform = `scaleX(${s})`; box.style.marginInlineEnd = `${((width / z) * (s - 1)).toFixed(2)}px`; };
  const keep = keeper();
  for (const { block, nodes } of work) {
    if (nodes.length) keep(block, () => {
      for (const { node, s, pieces, space, font } of nodes) {
        const parts = document.createDocumentFragment();
        const gap = (letters) => { if (!letters) return; const span = document.createElement('span'); span.setAttribute(SCALED, ''); span.style.wordSpacing = space; span.textContent = letters; parts.append(span); };
        let from = 0;
        for (const m of pieces) {
          gap(node.data.slice(from, m.index));
          const box = document.createElement('span');
          box.setAttribute(SCALED, String(s));
          box.textContent = m[0];
          parts.append(box);
          if (wide) fit(box, s, wide.get(`${font}\n${m[0]}`)); else boxes.push([box, s]);
          from = m.index + m[0].length;
        }
        gap(node.data.slice(from));
        node.replaceWith(parts);
      }
    });
    done.set(block, `${looks.get(block)}|${text(block)}`);
  }
  const widths = boxes.map(([box]) => box.getBoundingClientRect().width);
  boxes.forEach(([box, s], i) => fit(box, s, widths[i]));
}
