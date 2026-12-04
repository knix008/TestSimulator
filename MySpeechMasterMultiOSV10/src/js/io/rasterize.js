// Slide → bitmap: the slide's DOM is serialised into an SVG <foreignObject> (media inlined as
// data URLs) and drawn on a canvas. Used for image export, thumbnails in files, the movie
// export and the HTML export's poster.
import { renderSlide } from '../render/render.js';
import { bytesToBase64 } from '../core/util.js';
import { alignTabStops } from '../render/textfx.js';

const CSS = `.slide .tp{margin:0}.el-text-inner .tp::marker{color:var(--marker-color);font-size:var(--marker-size)}.slide .img-ph,.slide .video-badge,.slide .audio-badge{display:none}*{box-sizing:border-box}`;
export { CSS as RASTER_CSS };   // package textmore: Paste Special › Picture (SVG)
const dataUrlCache = new WeakMap();

function dataUrlOf(m) {
  if (!m) return '';
  let u = dataUrlCache.get(m);
  if (!u) { u = `data:${m.mime};base64,${bytesToBase64(m.data)}`; dataUrlCache.set(m, u); }
  return u;
}

export async function slideToCanvas(slide, doc, getMedia, width, { canvas = null, background = null } = {}) {
  const k = width / doc.size.w;
  const W = Math.round(doc.size.w * k), H = Math.round(doc.size.h * k);
  const el = renderSlide(slide, doc, { mode: 'print', mediaUrl: (id) => { const m = getMedia(id); return m && m.mime.startsWith('image/') ? dataUrlOf(m) : ''; } });
  // videos cannot be drawn this way: a dark frame stands in
  el.querySelectorAll('video').forEach((v) => { const d = document.createElement('div'); d.style.cssText = 'width:100%;height:100%;background:#111'; v.replaceWith(d); });
  el.querySelectorAll('audio').forEach((a) => a.remove());
  // tab stops are trued up on the laid-out text (text package), off screen
  if (el.querySelector('.tp-tab[data-stop]') && typeof document !== 'undefined') {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none';
    host.appendChild(el); document.body.appendChild(host);
    try { alignTabStops(el); } finally { host.remove(); el.remove(); }
  }
  el.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  const html = new XMLSerializer().serializeToString(el);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${doc.size.w} ${doc.size.h}"><foreignObject x="0" y="0" width="${doc.size.w}" height="${doc.size.h}"><div xmlns="http://www.w3.org/1999/xhtml"><style>${CSS}</style>${html}</div></foreignObject></svg>`;
  // a data: URL, not a blob: URL — the browser engine taints the canvas for foreignObject SVG from blobs
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  try {
    const img = new Image();
    img.decoding = 'sync';
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('render failed')); img.src = url; });
    const cv = canvas || document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    if (background) { g.fillStyle = background; g.fillRect(0, 0, W, H); }
    g.drawImage(img, 0, 0, W, H);
    return cv;
  } finally { /* data URL */ }
}

/** The file's preview picture (Explorer / desktop thumbnails, user report 2026-12-05) of a slide: a JPEG for the
 *  PPTX family (docProps/thumbnail.jpeg) and a 24-bit DIB for .ppt (its SummaryInformation preview). */
export async function previewPictures(slide, doc, getMedia, width = 256) {
  const cv = await slideToCanvas(slide, doc, getMedia, width, { background: '#ffffff' });
  const jpg = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.85));
  const w = cv.width, h = cv.height;
  const px = cv.getContext('2d').getImageData(0, 0, w, h).data;
  const row = Math.ceil((w * 3) / 4) * 4;
  const dib = new Uint8Array(40 + row * h);
  const dv = new DataView(dib.buffer);
  dv.setUint32(0, 40, true); dv.setInt32(4, w, true); dv.setInt32(8, h, true);   // bottom-up rows
  dv.setUint16(12, 1, true); dv.setUint16(14, 24, true); dv.setUint32(20, row * h, true);
  for (let y = 0; y < h; y++) {
    const o = 40 + (h - 1 - y) * row;
    for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; dib[o + x * 3] = px[i + 2]; dib[o + x * 3 + 1] = px[i + 1]; dib[o + x * 3 + 2] = px[i]; }
  }
  return { jpg: jpg ? new Uint8Array(await jpg.arrayBuffer()) : null, dib };
}

export async function slideToPng(slide, doc, getMedia, width, type = 'image/png', quality = 0.92) {
  const cv = await slideToCanvas(slide, doc, getMedia, width, { background: type === 'image/jpeg' ? '#ffffff' : null });
  const blob = await new Promise((res) => cv.toBlob(res, type, quality));
  if (!blob) throw new Error('canvas export blocked');
  return new Uint8Array(await blob.arrayBuffer());
}
