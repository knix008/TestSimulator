// What a book can be exported to. Kept apart from the writers (./index.js),
// which are only loaded when something is exported.

// `pictures`: the format can hold a page as a picture; `text`: it can hold
// running text. Markdown and plain text are text only, CBZ is pictures only.
export const EXPORT_TARGETS = [
  { id: 'epub', label: 'EPUB', ext: 'epub', text: true, pictures: true },
  { id: 'pdf', label: 'PDF', ext: 'pdf', text: false, pictures: true },
  { id: 'mobi', label: 'MOBI', ext: 'mobi', text: true, pictures: true },
  { id: 'fb2', label: 'FB2', ext: 'fb2', text: true, pictures: true },
  { id: 'cbz', label: 'CBZ', ext: 'cbz', text: false, pictures: true },
  { id: 'html', label: 'HTML', ext: 'html', text: true, pictures: true },
  { id: 'md', label: 'Markdown', ext: 'md', text: true, pictures: false },
  { id: 'txt', label: 'TXT', ext: 'txt', text: true, pictures: false },
];

export function exportTarget(id) {
  return EXPORT_TARGETS.find((t) => t.id === id) || null;
}

/** 'flow' (a book laid out by the reader), 'pages' (PDF, DjVu) or 'pictures' (comics, scans as pictures). */
export function sourceKind(doc) {
  if (!doc?.isEbook || doc.format === 'djvu') return 'pages';
  return doc.reflowable ? 'flow' : 'pictures';
}

/** The formats an open book can be exported to: every one but its own. */
export function exportTargetsFor(doc) {
  if (!doc) return [];
  const kind = sourceKind(doc);
  const own = doc.isEbook ? doc.format : 'pdf';
  return EXPORT_TARGETS.filter((t) => {
    // "MOBI" here is the older book; a KF8 one (AZW3) still converts to it.
    if (t.id === own && !(own === 'mobi' && /KF8/i.test(doc.formatLabel || ''))) return false;
    return kind !== 'pictures' || t.pictures;
  });
}

/**
 * Whether the reader is asked for running text or page pictures: only for a
 * book with fixed pages that may carry text, going to a format that takes both.
 */
export function contentChoices(doc, id) {
  const target = exportTarget(id);
  if (!doc || !target) return [];
  const kind = sourceKind(doc);
  if (kind === 'pictures') return ['pictures'];
  if (!target.text) return ['pictures'];
  if (kind === 'flow' || !target.pictures) return ['text'];
  return ['text', 'pictures'];
}

/** True when pages are drawn for this export, so the picture quality matters. */
export function drawsPages(doc, id, content) {
  return !!doc && content === 'pictures' && sourceKind(doc) !== 'pictures';
}

/** "Book.epub" → "Book.pdf", never the name of the open file itself. */
export function exportFileName(sourceName, ext) {
  const source = String(sourceName || '').split(/[\\/]/).pop();
  const base = source.replace(/\.fb2\.zip$/i, '').replace(/\.[A-Za-z0-9]{1,8}$/, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'book';
  const name = `${base}.${ext}`;
  return name.toLowerCase() === source.toLowerCase() ? `${base}-export.${ext}` : name;
}
