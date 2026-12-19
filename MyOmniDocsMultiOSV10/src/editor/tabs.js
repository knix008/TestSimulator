// Tab stops. A paragraph's own stops are in its data-tabs attribute ("72:left,216:right:dot",
// positions in points from the left edge of the text area, as in the DOCX layout); without them a tab goes to
// the next multiple of 36 pt. A tab in the text is <span class="tab" data-tab="1">\t</span>; the
// layout gives each one the width that brings the text after it to its stop: left (the text starts
// there), center, right (it ends there) or decimal (its decimal point is there), with a leader
// (dots, hyphens or a line) filling the gap when the stop has one.
import { PT } from './docview.js';

export const KINDS = ['left', 'center', 'right', 'decimal'];
export const LEADERS = ['', 'dot', 'hyphen', 'underscore'];
/** The DOCX layout's default: a stop every half inch. */
export const DEFAULT_STOP = 36;

const BLOCK = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, figcaption, div.caption, td, th';

/** "72:left,216:right:dot" → [{ pos, kind, leader }] sorted by position (bad entries dropped). */
export function parseTabs(value) {
  if (!value) return [];
  return String(value).split(',').map((item) => {
    const [pos, kind = 'left', leader = ''] = item.trim().split(':');
    const n = Number(pos);
    if (!Number.isFinite(n) || n < 0 || pos.trim() === '') return null;
    return { pos: n, kind: KINDS.includes(kind) ? kind : 'left', leader: LEADERS.includes(leader) ? leader : '' };
  }).filter(Boolean).sort((a, b) => a.pos - b.pos);
}

/** The reverse of parseTabs. */
export function formatTabs(tabs) {
  return [...tabs].sort((a, b) => a.pos - b.pos)
    .map((tab) => [Math.round(tab.pos * 10) / 10, tab.kind || 'left', tab.leader || ''].filter((v, i) => i < 2 || v).join(':'))
    .join(',');
}

/** The paragraph a node is in (for its tab stops). */
export function tabBlock(node) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  return el?.closest?.(BLOCK) ?? null;
}

/** A paragraph's stops. */
export function tabsOf(block) {
  return parseTabs(block?.getAttribute?.('data-tabs'));
}

/** Gives a paragraph these stops (none: removes its own). */
export function setTabsOf(block, tabs) {
  if (tabs.length) block.setAttribute('data-tabs', formatTabs(tabs));
  else block.removeAttribute('data-tabs');
}

/** The width (layout px) of the text from `start` (after a tab) up to the next tab or the end. */
function segment(block, start, next, decimal, z) {
  const range = document.createRange();
  range.setStartAfter(start);
  if (next) range.setEndBefore(next); else range.setEnd(block, block.childNodes.length);
  const whole = range.getBoundingClientRect().width / z;
  if (!decimal) return { whole, before: whole };
  // The text up to the decimal point (Word: the first point or comma after a digit; else the end).
  const walker = document.createTreeWalker(range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentNode, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.data.length;
    const at = node.data.slice(from, to).search(/[.,]/);
    if (at >= 0) {
      const part = document.createRange();
      part.setStart(range.startContainer, range.startOffset);
      part.setEnd(node, from + at);
      return { whole, before: part.getBoundingClientRect().width / z };
    }
  }
  return { whole, before: whole };
}

/**
 * Lays out every tab under `root`. `originOf(block)` gives the screen x (px, zoomed) the block's
 * stops are measured from; `z` is the zoom.
 */
export function layoutTabs(root, originOf, z = 1) {
  const spans = root.querySelectorAll('span.tab[data-tab], span[data-tab="1"]');
  if (!spans.length) return;
  const byBlock = new Map();
  for (const span of spans) {
    const block = tabBlock(span.parentElement ?? span);
    if (!block) continue;
    if (!byBlock.has(block)) byBlock.set(block, []);
    byBlock.get(block).push(span);
  }
  for (const [block, list] of byBlock) {
    for (const span of list) { span.style.width = '0px'; span.removeAttribute('data-leader'); }
    const stops = tabsOf(block).map((tab) => ({ ...tab, at: tab.pos * PT }));
    const origin = originOf(block);
    // No stop stands past the end of the line: the text would go on to the next one.
    const cs = getComputedStyle(block);
    // (A centered line is laid out from the left like any other, and centered afterwards.)
    const own = block.getAttribute('style');
    const shifted = /center|right|end/.test(cs.textAlign);
    if (shifted) block.style.setProperty('text-align', 'left', 'important');
    const end = (block.getBoundingClientRect().right - origin) / z - (parseFloat(cs.paddingRight) || 0) - (parseFloat(cs.borderRightWidth) || 0) - 0.4;
    for (let i = 0; i < list.length; i += 1) {
      const span = list[i];
      const x = (span.getBoundingClientRect().left - origin) / z;
      let stop = stops.find((s) => s.at > x + 0.5);
      if (!stop) {
        // (Documents of the .hwp kind have one every 40 points.)
        const step = (block.closest('.lead-lists') ? 40 : DEFAULT_STOP) * PT;
        // A default stop the text all but reaches is skipped: the tab always shows as a gap.
        const after = Math.max(x + 3, stops.length ? stops[stops.length - 1].at : 0);
        stop = { at: (Math.floor(after / step + 1e-6) + 1) * step, kind: 'left', leader: '' };
      }
      let width = (stop.kind !== 'left' && end > x ? Math.min(stop.at, end) : stop.at) - x;
      if (stop.kind !== 'left') {
        const seg = segment(block, span, list[i + 1], stop.kind === 'decimal', z);
        if (stop.kind === 'center') width -= seg.whole / 2;
        else if (stop.kind === 'right') width -= seg.whole;
        else width -= seg.before;
      }
      span.style.width = `${Math.max(0, width)}px`;
      if (stop.leader && width > 4) span.setAttribute('data-leader', stop.leader);
    }
    if (shifted) { if (own === null) block.removeAttribute('style'); else block.setAttribute('style', own); }
  }
}
