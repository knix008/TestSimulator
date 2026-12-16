// Exports an open book to another format. Loaded when first needed.
import { contentChoices, exportTarget } from './targets.js';
import { buildModel } from './model.js';

/**
 * @param {object} doc  the open document (a PDF's, or an e-book dressed as one)
 * @param {object} options
 *   - `format`    an id of EXPORT_TARGETS
 *   - `content`   'text' | 'pictures', where the format leaves a choice
 *   - `quality`   'standard' | 'high', for pages that are drawn
 *   - `name`      the open file's name, for a book without a title
 *   - `workspace` highlights, comments and bookmarks, which a PDF can hold
 *   - `labels`    { contents } in the reader's language
 *   - `onProgress({ done, total, unit })`, `signal`
 * @returns {Promise<Uint8Array>} the exported file
 */
export async function exportDocument(doc, {
  format, content, quality = 'standard', name = '', workspace = null, labels = {}, onProgress, signal,
} = {}) {
  const target = exportTarget(format);
  const choices = contentChoices(doc, format);
  if (!target || !choices.length) throw new Error(`This book cannot be exported as "${format}".`);
  if (format === 'pdf') return (await import('./pdf.js')).writePdf(doc, { quality, name, workspace, onProgress, signal });
  if (format === 'cbz') return (await import('./cbz.js')).writeCbz(doc, { quality, onProgress, signal });

  const model = await buildModel(doc, {
    content: choices.includes(content) ? content : choices[0],
    quality,
    textOnly: !target.pictures,
    name,
    onProgress,
    signal,
  });
  const options = { labels, signal };
  switch (format) {
    case 'epub': return (await import('./epub.js')).writeEpub(model, options);
    case 'mobi': return (await import('./mobi.js')).writeMobi(model, options);
    case 'fb2': return (await import('./fb2.js')).writeFb2(model, options);
    case 'html': return (await import('./html.js')).writeHtml(model, options);
    case 'md': return (await import('./text.js')).writeMarkdown(model);
    default: return (await import('./text.js')).writeText(model);
  }
}
