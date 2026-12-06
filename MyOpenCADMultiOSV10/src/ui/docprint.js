// The help documents (user's guide, tutorial) for the print window: the page's own HTML without its top
// bar, table of contents and scripts, with a <base> so its pictures load from docs/, and every picture
// loaded at once (a "lazy" picture never loads inside the print preview and the layout would wait for it).
import { docUrl } from '../domain/helpdocs.js';

/** Print window parameters for a document kind and language: { title, html }, or null (an unknown kind). */
export async function docPrintParams(kind, language) {
  const url = docUrl(kind, language);
  if (!url) return null;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  for (const el of doc.querySelectorAll('script, noscript, .topbar, nav.toc, footer')) el.remove();
  for (const img of doc.querySelectorAll('img')) img.removeAttribute('loading');
  const base = doc.createElement('base');
  base.href = new URL(url, location.href).href;
  doc.head.prepend(base);
  // The print window speaks the document's language (an English guide: an English print window).
  return { title: doc.title, html: `<!doctype html>\n${doc.documentElement.outerHTML}`, uiLanguage: language === 'en' ? 'en' : 'ko' };
}
