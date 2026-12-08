// Links to other pages ([[page:ID]] in the text) while writing: a chip with the page's name that the
// editor keeps as one piece (domain/htmlmd.js writes it back as [[page:ID]]).

import { renderMarkdown } from '../domain/markdown.js';

const esc = (text) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The chip for a link to a page (a dimmed one when the page is gone). */
export function pageChip(ws, id) {
  const page = (ws?.articles || []).find((item) => item.id === id && !item.trashed);
  const name = page ? `${page.icon ? `${page.icon} ` : ''}${page.title}` : id;
  return `<span class="page-chip${page ? '' : ' missing'}" data-page-link="${esc(id)}" contenteditable="false">${esc(name)}</span>`;
}

/** A page's Markdown as the editor shows it: blocks open for writing, page links as chips. */
export function editorPageHtml(ws, markdown, files = []) {
  // Code keeps the marker as it is written.
  return renderMarkdown(markdown, files, { editing: true }).split(/(<pre[\s\S]*?<\/pre>)/).map((part) => (part.startsWith('<pre') ? part : part.replace(/\[\[page:([A-Za-z0-9_-]+)\]\]/g, (_match, id) => pageChip(ws, id)))).join('');
}
