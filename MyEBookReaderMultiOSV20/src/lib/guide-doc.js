// The program guide (doc/Guide*.html) as a document of fixed pages, so the
// print window previews and prints it exactly as it does a book.
import { openHtmlPages } from './ebook/document.js';

export const GUIDE_PAGES = ['Guide.html', 'Guide.en.html'];
export const guidePage = (name) => (GUIDE_PAGES.includes(name) ? name : GUIDE_PAGES[0]);
export const guideLanguage = (name) => (guidePage(name) === 'Guide.en.html' ? 'en' : 'ko');

// The printer's margins go round the page, so the page itself has next to none
// (`pad` keeps the last letter of a line off the cut). Its shape is A4 less
// 10 mm on every side.
const BOX = { width: 712, height: 1042, pad: 4 };
const FONT_SIZE = 14;

// On paper the guide is dark on white whatever the theme.
const CSS = `
.ebk-guide { font-family: 'Segoe UI', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans CJK KR', sans-serif;
  text-align: left; line-height: 1.6; color: #1a1a1a; }
.ebk-guide header.hero { display: flex; gap: 18px; align-items: center; padding: 14px 18px; margin-bottom: 16px; border: 1px solid #ccc; }
.ebk-guide header.hero img { width: 60px; height: 60px; flex: none; }
.ebk-guide header.hero h1 { margin: 0; font-size: 1.7em; }
.ebk-guide header.hero p { margin: 4px 0 0; color: #444; }
.ebk-guide h2 { font-size: 1.45em; margin: 1.5em 0 0.5em; padding-bottom: 0.25em; border-bottom: 2px solid #b3322b; }
.ebk-guide h3 { font-size: 1.14em; }
.ebk-guide .tip { margin: 0.8em 0; padding: 0.6em 0.9em; background: #faf1f0; border-left: 4px solid #b3322b; break-inside: avoid; }
.ebk-guide table { width: 100%; font-size: 0.92em; }
.ebk-guide th, .ebk-guide td { border: 0; border-bottom: 1px solid #ccc; padding: 0.35em 0.55em; }
.ebk-guide tr, .ebk-guide p, .ebk-guide li { break-inside: avoid; }
.ebk-guide tr:first-child { break-after: avoid; }
.ebk-guide kbd, .ebk-guide code { background: #f1f1f1; padding: 0 0.3em; }
.ebk-guide kbd { border: 1px solid #ccc; }
.ebk-guide figure { margin: 0.9em 0 1.1em; }
.ebk-guide figure img { display: block; margin: 0 auto; max-height: 440px; width: auto; }
.ebk-guide figure.narrow img { max-width: 380px; }
.ebk-guide .grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; break-inside: avoid; }
.ebk-guide .grid4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; align-items: start; break-inside: avoid; }
.ebk-guide .grid2 figure, .ebk-guide .grid4 figure { margin: 0.4em 0; }
.ebk-guide footer { margin-top: 2.4em; color: #666; font-size: 0.86em; }
`;

/** The guide's own text: no bar, no contents list, no scripts; picture addresses made absolute. */
export function guideContent(markup, baseUrl) {
  const page = new DOMParser().parseFromString(markup, 'text/html');
  const main = page.querySelector('main');
  if (!main) throw new Error('The program guide could not be read.');
  for (const el of main.querySelectorAll('script, style')) el.remove();
  for (const img of main.querySelectorAll('img')) img.setAttribute('src', new URL(img.getAttribute('src'), baseUrl).href);
  return { html: main.innerHTML, title: page.title };
}

/**
 * @param {string} name  Guide.html or Guide.en.html
 * @param {string} at    the id of the heading being read, for "current page"
 * @returns {Promise<{ doc: object, title: string, pageNumber: number }>}
 */
export async function openGuideDocument(name, at = '') {
  const url = new URL(`./doc/${guidePage(name)}`, document.baseURI).href;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The program guide could not be read (HTTP ${res.status}).`);
  const { html, title } = guideContent(await res.text(), url);
  const doc = await openHtmlPages({
    html,
    title,
    language: guideLanguage(name),
    fontSize: FONT_SIZE,
    box: BOX,
    className: 'ebk-guide',
    css: CSS,
    boxes: 'th, td, pre, h2, .tip, header.hero, kbd, code',
  });
  return { doc, title, pageNumber: doc.pageOfAnchor(at) };
}
