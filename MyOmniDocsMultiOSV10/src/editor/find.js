// Find and replace in the text (body and notes): plain text or a regular expression, match case,
// whole words. Matches are marked with the browser's highlight registry (nothing is written into
// the document); the current one is selected.

export const FIND_HIGHLIGHT = 'myomnidocs-find';
export const FIND_CURRENT = 'myomnidocs-find-current';

function pattern(query, { caseSensitive = false, wholeWord = false, regex = false }) {
  if (!query) return null;
  let source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  try {
    return new RegExp(source, `gu${caseSensitive ? '' : 'i'}`);
  } catch {
    return null;
  }
}

/** The text of each paragraph with its text nodes, so a match can cross formatting. */
function paragraphs(roots) {
  const out = [];
  for (const root of roots) {
    const blocks = root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, pre, td, th, caption');
    for (const block of blocks) {
      if (block.querySelector('p, h1, h2, h3, h4, h5, h6, li')) continue;
      const nodes = [];
      let text = '';
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest('.field, .math, sup.fn-ref, del[data-author]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
      for (let node = walker.nextNode(); node; node = walker.nextNode()) { nodes.push({ node, at: text.length }); text += node.data; }
      if (text) out.push({ block, nodes, text });
    }
  }
  return out;
}

function rangeFor(para, start, end) {
  const locate = (offset, isEnd) => {
    for (let i = para.nodes.length - 1; i >= 0; i -= 1) {
      const { node, at } = para.nodes[i];
      if (offset > at || (offset === at && !isEnd) || i === 0) return { node, offset: Math.min(node.length, offset - at) };
    }
    return null;
  };
  const a = locate(start, false);
  const b = locate(end, true);
  const range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  return range;
}

/** Every match: [Range]. */
export function findAll(roots, query, options = {}) {
  const re = pattern(query, options);
  if (!re) return [];
  const out = [];
  for (const para of paragraphs(roots)) {
    re.lastIndex = 0;
    for (let m = re.exec(para.text); m; m = re.exec(para.text)) {
      if (!m[0].length) { re.lastIndex += 1; continue; }
      out.push(rangeFor(para, m.index, m.index + m[0].length));
      if (out.length >= 5000) return out;
    }
  }
  return out;
}

/** Marks the matches (current one stronger) with the highlight registry. */
export function showMatches(ranges, current = -1) {
  const registry = globalThis.CSS?.highlights;
  if (!registry || typeof Highlight === 'undefined') return;
  registry.set(FIND_HIGHLIGHT, new Highlight(...ranges));
  registry.set(FIND_CURRENT, new Highlight(...(ranges[current] ? [ranges[current]] : [])));
}

export function clearMatches() {
  globalThis.CSS?.highlights?.delete(FIND_HIGHLIGHT);
  globalThis.CSS?.highlights?.delete(FIND_CURRENT);
}

export function selectMatch(range) {
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}

/** Replaces one match (the text takes the formatting of its first character). */
export function replaceRange(range, text, { regex = false, query = '', caseSensitive = false } = {}) {
  let replacement = text;
  if (regex) {
    try { replacement = range.toString().replace(new RegExp(query, caseSensitive ? 'u' : 'iu'), text); } catch { /* the plain text */ }
  }
  range.deleteContents();
  const node = document.createTextNode(replacement);
  range.insertNode(node);
  return node;
}

/** Replaces every match; returns how many. */
export function replaceAll(roots, query, text, options = {}) {
  const ranges = findAll(roots, query, options);
  // From the end, so earlier ranges stay valid.
  for (let i = ranges.length - 1; i >= 0; i -= 1) replaceRange(ranges[i], text, { ...options, query });
  for (const root of roots) root.normalize();
  return ranges.length;
}
