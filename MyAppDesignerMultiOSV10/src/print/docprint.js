// Printing a help document (user's guide, tutorial document) in the print window, like a design:
// the page's HTML is laid out at the width of the paper, split into sheets between its blocks
// (paragraphs, headings, tables, pictures) and each sheet drawn as an SVG with the text in a
// foreignObject, so the preview, the header and footer, PDF and direct printing are those of the
// design print. The document's own CSS is scoped to `.mapd-doc`, so it never touches the window.

export const DOC_SCOPE = 'mapd-doc';

/**
 * The document's CSS with every rule under `.mapd-doc`: `:root`, `html` and `body` become the scope
 * itself, other selectors are put inside it. Dark-mode blocks are dropped (paper is white), and so are
 * other at-rules except plain @media blocks, whose rules are scoped the same way.
 */
export function scopeCss(css, scope = `.${DOC_SCOPE}`) {
  const text = String(css ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
  let out = '';
  let i = 0;
  const scopeSelector = (selector) => selector.split(',').map((part) => {
    const s = part.trim();
    if (!s) return '';
    if (/^(?::root|html|body)$/.test(s)) return scope;
    const rest = s.replace(/^(?::root|html|body)(?=[\s>.:#[])/, '').trim();
    return rest === s ? `${scope} ${s}` : `${scope} ${rest}`;
  }).filter(Boolean).join(', ');
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const head = text.slice(i, open).trim();
    // The block's end, counting nested braces.
    let depth = 1;
    let j = open + 1;
    while (j < text.length && depth) { if (text[j] === '{') depth += 1; else if (text[j] === '}') depth -= 1; j += 1; }
    const body = text.slice(open + 1, j - 1);
    if (head.startsWith('@')) {
      if (/^@media\b/.test(head) && !/prefers-color-scheme:\s*dark/.test(head)) out += `${head} {\n${scopeCss(body, scope)}}\n`;
    } else if (head) {
      out += `${scopeSelector(head)} {${body}}\n`;
    }
    i = j;
  }
  return out;
}

/** What the sheets need besides the document's own CSS: no page frame, no anchors, pictures within a sheet. */
export function sheetCss(scope = `.${DOC_SCOPE}`) {
  return `${scope} { background: #ffffff; color: #1d2330; color-scheme: light; text-align: left; }
${scope} main { border: 0 !important; box-shadow: none !important; border-radius: 0 !important; padding: 0 !important; margin: 0 !important; background: transparent !important; }
${scope} main > :first-child { margin-top: 0 !important; }
${scope} .anchor { display: none !important; }
${scope} img { max-height: var(--doc-sheet-height, 900px); width: auto; object-fit: contain; }
${scope} a { color: inherit; }`;
}

/**
 * The CSS and the content (the inside of <main>) of a document page. `base` is the page's address:
 * pictures and links get absolute addresses, pictures load at once (no lazy loading).
 */
export function documentParts(html, base) {
  const doc = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  const css = [...doc.querySelectorAll('style')].map((s) => s.textContent).join('\n');
  const main = doc.querySelector('main') ?? doc.body;
  for (const img of main.querySelectorAll('img')) {
    img.removeAttribute('loading');
    const src = img.getAttribute('src');
    if (src) img.setAttribute('src', new URL(src, base).href);
  }
  for (const a of main.querySelectorAll('a[href]')) a.setAttribute('href', new URL(a.getAttribute('href'), base).href);
  for (const a of main.querySelectorAll('.anchor')) a.remove();
  const title = doc.querySelector('h1')?.textContent?.trim() || doc.title || '';
  return { css: `${scopeCss(css)}\n${sheetCss()}`, content: main.innerHTML, title };
}

/**
 * Splits blocks (in order: { top, bottom } in the laid-out column) into sheets of `height`:
 * [[firstIndex, lastIndex], …]. A block that does not fit starts a new sheet; a heading never ends a
 * sheet when the block after it moves on; a block taller than a sheet gets one of its own.
 */
export function splitBlocks(blocks, height, isHeading = () => false) {
  const sheets = [];
  let start = 0;
  while (start < blocks.length) {
    const top = blocks[start].top;
    let end = start;
    while (end + 1 < blocks.length && blocks[end + 1].bottom - top <= height) end += 1;
    // Keep a heading with what follows it.
    while (end > start && end + 1 < blocks.length && isHeading(end)) end -= 1;
    sheets.push([start, end]);
    start = end + 1;
  }
  return sheets;
}
