// The user's guide (doc/UsersGuide*.md) and its pictures (doc/images/{ko,en}/*.webp, made by
// scripts/make-guide-images.mjs), bundled so the app shows the guide offline in its own window.
import guideKo from '../doc/UsersGuide.md?raw';
import guideEn from '../doc/UsersGuide.en.md?raw';

const TEXTS = { guide: { ko: guideKo, en: guideEn } };
const IMAGES = import.meta.glob('../doc/images/*/*.webp', { eager: true, query: '?url', import: 'default' });

export const helpText = (kind, language) => TEXTS[kind]?.[language === 'en' ? 'en' : 'ko'] ?? '';

/** The guide's HTML with its pictures (written as images/…) pointing at the bundled files. */
export const withGuideImages = (html) => html.replace(/(<img[^>]*?\ssrc=")images\/([^"]+)"/g, (match, head, name) => {
  const url = IMAGES[`../doc/images/${name}`];
  return url ? `${head}${url}"` : match;
});
