// Printing a document (user's guide / tutorial): the same independent print window as slides
// (printing.js) with the options that fit a flowing document — printer, copies, page range, paper,
// orientation, margins, scale, pages per sheet, colour, header / footer, page numbers, watermark —
// the same preview, printer path and PDF. The pages come from printDoc.js.
import { openPrint } from './printing.js';
import { docSource } from './printDoc.js';

export function openDocPrint(title, html, base = '', { pdf = false } = {}) {
  return openPrint({ pdf, source: docSource(title, html, base) });
}
