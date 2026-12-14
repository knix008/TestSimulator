// The help documents (user's guide, tutorial document), shown in their own windows
// (desktop: an OS window labelled "doc-<kind>"; web: a browser tab at
// index.html?viewer=<kind>; while the tutorial runs: a frame in the page).
// Pure helpers only: chapter lists, find in page, the printable copy of a page.

/** Document kinds: the HTML pages docs/<file>.html (Korean) and docs/<file>.en.html. */
export const DOC_KINDS = {
  guide: { file: 'UsersGuide', title: 'action.userGuide', glyph: 'userGuide', width: 1180, height: 820 },
  tutorial: { file: 'Tutorial', title: 'action.tutorialDoc', glyph: 'tutorialDoc', width: 1180, height: 820 },
};

export const isDocKind = (kind) => Object.hasOwn(DOC_KINDS, kind);

/** Window label of a document kind. */
export const docLabel = (kind) => `doc-${kind}`;

/** "docs/UsersGuide.en.html" (relative to the app page). */
export function docUrl(kind, language) {
  const info = DOC_KINDS[kind];
  if (!info?.file) return null;
  return `docs/${info.file}${language === 'en' ? '.en' : ''}.html`;
}

/** File name of the page inside docs/ ("Tutorial.html"). */
export const docFile = (kind, language) => docUrl(kind, language)?.slice('docs/'.length) ?? null;

/** The OS window title: "MyMDShare — 사용 설명서". */
export const docWindowTitle = (name) => `MyMDShare — ${name}`;

/** Heading text without the "#" anchor the page builder adds. */
export const headingText = (text) => String(text ?? '').replace(/\s*#\s*$/, '').replace(/\s+/g, ' ').trim();

/**
 * The chapter list of a document page from its headings (h2 and h3 with an id):
 * [{ id, level, text }]. `nodes` are elements (or { tagName, id, textContent }).
 */
export function chapterEntries(nodes) {
  const out = [];
  for (const node of nodes ?? []) {
    const level = Number(/^h([23])$/i.exec(String(node?.tagName ?? ''))?.[1]);
    const id = String(node?.id ?? '');
    const text = headingText(node?.textContent);
    if (!level || !id || !text) continue;
    out.push({ id, level, text });
  }
  return out;
}

/** The chapter that contains a scroll position: the last heading at or above `top` (tops in document order). */
export function currentChapter(entries, tops, top) {
  let current = null;
  entries.forEach((entry, i) => { if (tops[i] != null && tops[i] <= top) current = entry.id; });
  return current;
}

/** Start offsets of every match of `query` in `text`, ignoring case (find in the document). */
export function findOffsets(text, query) {
  const needle = String(query ?? '').toLocaleLowerCase();
  if (!needle) return [];
  const hay = String(text ?? '').toLocaleLowerCase();
  const out = [];
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) out.push(at);
  return out;
}

/** The next match index after `current` (wrapping), backwards with `back`. */
export const stepMatch = (count, current, back = false) => (count ? (back ? (current <= 0 ? count - 1 : current - 1) : (current + 1) % count) : -1);

/**
 * The printable copy of a document page's content (its <main> element) for the print window:
 * { title, html }. Pictures get absolute addresses (the print window is another page) and load at
 * once (a lazy picture never loads in a print preview); the heading "#" anchors are left out.
 */
export function printableDoc(main, title) {
  const copy = main.cloneNode(true);
  for (const anchor of copy.querySelectorAll('a.anchor')) anchor.remove();
  const originals = main.querySelectorAll('img');
  copy.querySelectorAll('img').forEach((img, i) => {
    img.removeAttribute('loading');
    if (originals[i]?.src) img.setAttribute('src', originals[i].src);
  });
  for (const link of copy.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href') ?? '';
    if (href.startsWith('#') || !/^[a-z][a-z0-9+.-]*:/i.test(href)) link.removeAttribute('href');
  }
  return { title: String(title ?? '').trim(), html: copy.innerHTML };
}
