// The user's guide (doc/UsersGuide*.md) and its pictures (doc/images/{ko,en}/*.webp, taken from the
// real app by `cargo xtask guide-images`). Both are served next to index.html (the web build copies
// doc/ along, the desktop app has them inside), so the guide works offline in its own window.

const FILES = { ko: 'doc/UsersGuide.md', en: 'doc/UsersGuide.en.md' };
const TEXTS = { guide: {} };

/** Fetches the guide in both languages (once); helpText() answers from what was fetched. */
export async function loadHelp() {
  await Promise.all(Object.entries(FILES).map(async ([language, file]) => {
    if (TEXTS.guide[language] !== undefined) return;
    const response = await fetch(new URL(`../${file}`, import.meta.url));
    TEXTS.guide[language] = response.ok ? await response.text() : '';
  }));
}

export const helpText = (kind, language) => TEXTS[kind]?.[language === 'en' ? 'en' : 'ko'] ?? '';

/** The guide's HTML with its pictures (written as images/…) pointing at doc/images/…. */
export const withGuideImages = (html) => html.replace(/(<img[^>]*?\ssrc=")images\/([^"]+)"/g, (match, head, name) => `${head}${new URL(`../doc/images/${name}`, import.meta.url).href}"`);
