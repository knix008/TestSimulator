// The user's guide and the tutorial (doc/*.md) with the pictures they name (images/…, kept in
// doc/images/). They are served next to index.html, so both work offline in windows of their own.
const FILES = {
  guide: { ko: 'doc/UsersGuide.md', en: 'doc/UsersGuide.en.md' },
  tutorial: { ko: 'doc/Tutorial.md', en: 'doc/Tutorial.en.md' },
};
const TEXTS = { guide: {}, tutorial: {} };

/** Fetches a guide in both languages (once); helpText() answers from what was fetched. */
export async function loadHelp(kind = 'guide') {
  await Promise.all(Object.entries(FILES[kind]).map(async ([language, file]) => {
    if (TEXTS[kind][language] !== undefined) return;
    const response = await fetch(new URL(`../${file}`, import.meta.url));
    TEXTS[kind][language] = response.ok ? await response.text() : '';
  }));
}
export const helpText = (kind, language) => TEXTS[kind]?.[language === 'en' ? 'en' : 'ko'] ?? '';

/** The HTML with its pictures (written as images/…) pointing at doc/images/…. */
export const withGuideImages = (html) => html.replace(/(<img[^>]*?\ssrc=")images\/([^"]+)"/g, (match, head, name) => `${head}${new URL(`../doc/images/${name}`, import.meta.url).href}"`);
