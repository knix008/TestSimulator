// The help documents (user's guide, tutorial) for the print window: the page's own HTML, without the
// table of contents, the top bar and scripts, with a <base> so its pictures load, and every picture
// loaded at once (a lazy picture would never load inside the print preview).
import { docUrl } from '../domain/helpdocs.js';

export async function docPrintHtml(kind, language) {
  const url = docUrl(kind, language);
  if (!url) return null;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const text = await response.text();
  const doc = new DOMParser().parseFromString(text, 'text/html');
  for (const el of doc.querySelectorAll('script, .topbar, nav.toc, aside, footer')) el.remove();
  for (const img of doc.querySelectorAll('img')) img.removeAttribute('loading');
  const base = doc.createElement('base');
  base.href = new URL(url, location.href).href;
  doc.head.prepend(base);
  return { title: doc.title, html: `<!doctype html>\n${doc.documentElement.outerHTML}` };
}
