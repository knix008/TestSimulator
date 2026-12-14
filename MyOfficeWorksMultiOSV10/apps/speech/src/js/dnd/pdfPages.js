// package dnd: PDF pages → pictures with the bundled pdf.js (src/vendor/dnd/pdfjs, Apache-2.0).
const BASE = new URL('../../vendor/dnd/pdfjs/', import.meta.url);
let lib = null;
async function pdfjs() {
  if (!lib) {
    lib = await import('../../vendor/dnd/pdfjs/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', BASE).href;
  }
  return lib;
}

/** Open PDF bytes → { count, page(n, maxPx) → { bytes (PNG), w, h (slide px at 96 dpi) }, close() }. */
export async function openPdf(bytes) {
  const L = await pdfjs();
  const task = L.getDocument({
    data: bytes.slice(), cMapUrl: new URL('cmaps/', BASE).href, cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', BASE).href, wasmUrl: new URL('wasm/', BASE).href, isEvalSupported: false,
  });
  const doc = await task.promise;
  return {
    count: doc.numPages,
    async page(n, maxPx = 2000) {
      const pg = await doc.getPage(n);
      const vp1 = pg.getViewport({ scale: 1 });
      const w = vp1.width * 96 / 72, h = vp1.height * 96 / 72;   // points → px
      const scale = Math.min(maxPx / Math.max(vp1.width, vp1.height), 3);
      const vp = pg.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const g = c.getContext('2d');
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: g, canvas: c, viewport: vp }).promise;
      pg.cleanup();
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      return { bytes: new Uint8Array(await blob.arrayBuffer()), w: Math.round(w), h: Math.round(h), canvas: c };
    },
    close() { try { task.destroy(); } catch { /* already gone */ } },
  };
}
