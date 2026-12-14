// The page that carries the rendered sheets to the printer. Kept apart from
// print.js (which pulls in pdf.js) so the desktop bridge, loaded before
// everything else, can import it without dragging pdf.js along.

export function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// One image per sheet, each on its own piece of paper. With `paperMm`
// ([width, height]) the images are whole composed sheets — margins included —
// so the page box is that paper with no margin of its own.
export function buildPrintHtml(sources, title, { paperMm = null } = {}) {
  const body = sources.map((s) => (
    `<div class="sheet"><img src="${s.src}" alt=""></div>`
  )).join('\n');
  const sized = Array.isArray(paperMm) && paperMm[0] > 0 && paperMm[1] > 0;
  const page = sized
    ? `@page { size: ${+paperMm[0].toFixed(1)}mm ${+paperMm[1].toFixed(1)}mm; margin: 0; }
  .sheet img { width: ${+paperMm[0].toFixed(1)}mm; max-width: none; }`
    : '@page { size: auto; margin: 8mm; }';

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${escapeHtml(title || 'Print')}</title>
<style>
  ${page}
  html, body { margin: 0; padding: 0; background: #fff; }
  .sheet {
    page-break-after: always; break-after: page;
    display: flex; align-items: center; justify-content: center;
  }
  .sheet:last-child { page-break-after: auto; break-after: auto; }
  .sheet img { max-width: 100%; display: block; }
  @media screen { .sheet img { max-height: 100vh; } }
</style></head>
<body>${body}</body></html>`;
}
