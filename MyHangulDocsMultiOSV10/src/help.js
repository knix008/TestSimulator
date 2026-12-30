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

/** The guide as a document of the engine, its pictures within it, in the print window. */
export async function printGuide(markdown, title) {
  const [{ call }, { openWindow }, { toBase64 }] = await Promise.all([import('./engine.js'), import('./windows.js'), import('./platform/native.js')]);
  const names = [...new Set([...markdown.matchAll(/\]\(images\/([^)\s]+)\)/g)].map((m) => m[1]))];
  const data = new Map(await Promise.all(names.map(async (n) => { const r = await fetch(new URL(`../doc/images/${n}`, import.meta.url)); return [n, r.ok ? `data:image/${/\.jpe?g$/i.test(n) ? 'jpeg' : 'png'};base64,${toBase64(new Uint8Array(await r.arrayBuffer()))}` : '']; })));
  const text = markdown.replace(/\]\(images\/([^)\s]+)\)/g, (m, n) => (data.get(n) ? `](${data.get(n)})` : m));
  const { doc } = call('open', { name: 'x.md' }, new TextEncoder().encode(text));
  try { await openWindow('print', { engine: doc, name: title, pages: call('pages', { doc }).length, page: 0 }); } finally { call('close', { doc }); }
}
