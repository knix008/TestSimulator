// The user's guide (doc/UsersGuide*.md) and its pictures (doc/images/{ko,en}/*.webp, made by
// npm run doc:images), bundled so the app shows the guide offline in its own window.
import guideKo from '../doc/UsersGuide.md?raw';
import guideEn from '../doc/UsersGuide.en.md?raw';

const TEXTS = { guide: { ko: guideKo, en: guideEn } };

// '../doc/images/ko/start.webp' → the URL of the bundled file.
const PICTURES = import.meta.glob('../doc/images/*/*.webp', { eager: true, query: '?url', import: 'default' });

export const helpText = (kind, language) => TEXTS[kind]?.[language === 'en' ? 'en' : 'ko'] ?? '';

/** The URL of a picture the guide refers to as "images/ko/start.webp" (null when there is none). */
export function guidePicture(src) {
  const path = String(src ?? '').replace(/^\.\//, '');
  return PICTURES[`../doc/${path}`] ?? null;
}

/** The guide's HTML with its picture paths turned into the bundled files' URLs. */
export const withGuidePictures = (html) => html.replace(/(<img\b[^>]*?\bsrc=")(images\/[^"]+)(")/g, (m, a, src, b) => `${a}${guidePicture(src) ?? src}${b}`);
