// The user's guide (doc/UsersGuide*.md) and the pictures it may name (written images/…, kept in
// doc/images/). Both are served next to index.html (the web build copies
// doc/ along, the desktop app has them inside), so the guide works offline in its own window.

// The user's guide and the tutorial, each in Korean and English.
const FILES = {
  guide: { ko: 'doc/UsersGuide.md', en: 'doc/UsersGuide.en.md' },
  tutorial: { ko: 'doc/Tutorial.md', en: 'doc/Tutorial.en.md' },
};
const TEXTS = { guide: {}, tutorial: {} };

/** Fetches one of the documents in both languages (once); helpText() answers from what was fetched. */
export async function loadHelp(kind = 'guide') {
  await Promise.all(Object.entries(FILES[kind] ?? FILES.guide).map(async ([language, file]) => {
    if (TEXTS[kind][language] !== undefined) return;
    const response = await fetch(new URL(`../${file}`, import.meta.url));
    TEXTS[kind][language] = response.ok ? await response.text() : '';
  }));
}

export const helpText = (kind, language) => TEXTS[kind]?.[language === 'en' ? 'en' : 'ko'] ?? '';

/** The guide's HTML with its pictures (written as images/…) pointing at doc/images/…. */
export const withGuideImages = (html) => html.replace(/(<img[^>]*?\ssrc=")images\/([^"]+)"/g, (match, head, name) => `${head}${new URL(`../doc/images/${name}`, import.meta.url).href}"`);
