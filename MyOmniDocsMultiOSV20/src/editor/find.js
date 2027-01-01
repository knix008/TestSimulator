// Find and replace in the text (body and notes): plain text or a regular expression, match case,
// whole words. Matches are marked with the browser's highlight registry (nothing is written into
// the document); the current one is selected.

export const FIND_HIGHLIGHT = 'myomnidocs-find';
export const FIND_CURRENT = 'myomnidocs-find-current';

// Special characters typed as ^ codes (as word processors take them): ^t tab, ^l line break,
// ^s non-breaking space, ^~ non-breaking hyphen, ^- optional hyphen, ^+ em dash, ^= en dash,
// ^# any digit, ^$ any letter, ^? any character, ^w white space, ^^ the caret itself.
const SPECIALS = { t: '\\t', l: '\\n', s: '\\u00a0', '~': '\\u2011', '-': '\\u00ad', '+': '\\u2014', '=': '\\u2013', '#': '\\p{N}', $: '\\p{L}', '?': '[^]', w: '[\\s\\u00a0]+', '^': '\\^', p: '\\n', m: '\\f', n: '\\f' };
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** Plain text with ^ codes → a regular expression source. */
export function specialSource(query) {
  let out = '';
  for (let i = 0; i < query.length; i += 1) {
    const c = query[i];
    if (c === '^' && i + 1 < query.length && SPECIALS[query[i + 1]] !== undefined) { out += SPECIALS[query[i + 1]]; i += 1; } else out += escapeRe(c);
  }
  return out;
}

/**
 * Wildcards → a regular expression source: ? one character, * any run, @ one or more of the one
 * before, {n,m} (or {n;m}) n to m of it, [abc] [a-z] [!abc] one of (not of) them, < and > the start
 * and end of a word, ( ) a group (\1 in the replacement), \x the character x itself; ^ codes too.
 */
export function wildcardSource(query) {
  let out = '';
  for (let i = 0; i < query.length; i += 1) {
    const c = query[i];
    if (c === '\\' && i + 1 < query.length) { out += escapeRe(query[i + 1]); i += 1; }
    else if (c === '^' && i + 1 < query.length && SPECIALS[query[i + 1]] !== undefined) { out += SPECIALS[query[i + 1]]; i += 1; }
    else if (c === '?') out += '[^]';
    else if (c === '*') out += '[^]*?';
    else if (c === '@') out += '+';
    else if (c === '<') out += '(?<![\\p{L}\\p{N}_])(?=[\\p{L}\\p{N}_])';
    else if (c === '>') out += '(?<=[\\p{L}\\p{N}_])(?![\\p{L}\\p{N}_])';
    else if (c === '(' || c === ')') out += c;
    else if (c === '{') {
      const end = query.indexOf('}', i);
      if (end < 0) { out += '\\{'; continue; }
      out += `{${query.slice(i + 1, end).replace(';', ',')}}`;
      i = end;
    } else if (c === '[') {
      const end = query.indexOf(']', i + 1);
      if (end < 0) { out += '\\['; continue; }
      const inner = query.slice(i + 1, end);
      out += inner.startsWith('!') ? `[^${inner.slice(1).replace(/[\\\]^]/g, '\\$&')}]` : `[${inner.replace(/[\\\]^]/g, '\\$&')}]`;
      i = end;
    } else out += escapeRe(c);
  }
  return out;
}

/** The regular expression source a search uses. */
export function patternSource(query, { wholeWord = false, regex = false, wildcards = false } = {}) {
  let source = regex ? query : wildcards ? wildcardSource(query) : specialSource(query);
  if (wholeWord && !wildcards) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  return source;
}

function pattern(query, options = {}) {
  if (!query) return null;
  try {
    return new RegExp(patternSource(query, options), `gu${options.caseSensitive ? '' : 'i'}`);
  } catch {
    return null;
  }
}

/** A replacement typed with ^ codes (and, with wildcards, \1 groups) → the text String.replace takes. */
export function replacementText(text, { regex = false, wildcards = false } = {}) {
  if (regex) return text;
  const CODES = { '&': '$&', t: '\t', s: '\u00a0', '+': '\u2014', '=': '\u2013', '^': '^' };
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '^' && next !== undefined && CODES[next] !== undefined) { out += CODES[next]; i += 1; }
    else if (wildcards && c === '\\' && /\d/.test(next ?? '')) { out += `$${next}`; i += 1; }
    else if (c === '$') out += '$$';
    else out += c;
  }
  return out;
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
export function replaceRange(range, text, { regex = false, wildcards = false, query = '', caseSensitive = false } = {}) {
  let replacement = text;
  try { replacement = range.toString().replace(new RegExp(patternSource(query, { regex, wildcards }), caseSensitive ? 'u' : 'iu'), replacementText(text, { regex, wildcards })); } catch { /* the plain text */ }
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
