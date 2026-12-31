// The user's guide (doc/UsersGuide*.md) and the pictures it may name (written images/…, kept in
// doc/images/). Both are served next to index.html (the web build copies
// doc/ along, the desktop app has them inside), so the guide works offline in its own window.

import { T } from './i18n.js';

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

/** A text in Markdown typeset as a small document of its own → { pdf, pages } of the engine. */
export async function typeset(markdown, title) {
  const [{ call }, { tex }] = await Promise.all([import('./engine.js'), import('./platform/backend.js')]);
  const korean = /[\uac00-\ud7a3]/.test(markdown) ? '\\usepackage{kotex}\n' : '';
  const body = call('from_markdown', { text: markdown.replace(/^!\[.*$/gm, ''), whole: true, title }); const whole = korean && !/kotex/.test(body) ? body.replace(/(\\documentclass[^\n]*\n)/, `$1${korean}`) : body;
  const { data } = await tex('typeset', {}, new TextEncoder().encode(whole)); return call('open_pdf', {}, data);
}
/** The guide in the print window: it comes typeset with the program (doc/*.pdf, cargo xtask guides). */
export async function printGuide(app, markdown, title, language, kind = 'guide') {
  const [{ call }, { openWindow }, { begin, end }] = await Promise.all([import('./engine.js'), import('./windows.js'), import('./progress.js')]);
  begin(T('인쇄할 쪽을 준비하는 중', 'Preparing the pages'), title); let made;
  try {
    const r = await fetch(new URL(`../${FILES[kind][language === 'en' ? 'en' : 'ko'].replace(/\.md$/, '.pdf')}`, import.meta.url)); const bytes = r.ok ? new Uint8Array(await r.arrayBuffer()) : new Uint8Array();
    // The desktop answers with the start page when a file is missing: only a PDF counts.
    made = String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-' ? call('open_pdf', {}, bytes) : await typeset(markdown, title);
  } finally { end(); }
  try { await openWindow('print', { engine: made.pdf, name: title, pages: made.pages.length, page: 0 }); } finally { call('close_pdf', { pdf: made.pdf }); }
}
