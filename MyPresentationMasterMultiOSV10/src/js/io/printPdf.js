// Save as PDF in the web build (package print): every printed sheet becomes a JPEG picture on a
// PDF page of the paper's size. The desktop app asks the Windows webview for a vector PDF instead
// (printing.rs print_pdf) and only falls back to this.
import { bytesToBase64 } from '../core/util.js';

const MM_PT = 72 / 25.4;

/** pages: [{ jpeg: Uint8Array, width, height (px), widthMm, heightMm }] → PDF bytes. */
export function pdfFromJpegPages(pages, { title = '' } = {}) {
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [];
  let length = 0;
  const push = (chunk) => { const b = typeof chunk === 'string' ? enc.encode(chunk) : chunk; parts.push(b); length += b.length; };
  const obj = (num, body) => { offsets[num] = length; push(`${num} 0 obj\n`); for (const b of [].concat(body)) push(b); push('\nendobj\n'); };
  const pageObj = (i) => 4 + i * 3;
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  const safe = String(title).replace(/[^\x20-\x7e]/g, '').replace(/[()\\]/g, '');
  obj(3, `<< /Title (${safe}) /Producer (MySpeechMaster) >>`);
  pages.forEach((page, i) => {
    const w = +(page.widthMm * MM_PT).toFixed(2);
    const h = +(page.heightMm * MM_PT).toFixed(2);
    const p = pageObj(i);
    obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im${i} ${p + 1} 0 R >> >> /Contents ${p + 2} 0 R >>`);
    obj(p + 1, [`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`, page.jpeg, '\nendstream']);
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im${i} Do Q`;
    obj(p + 2, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  const size = 4 + pages.length * 3;
  const xref = length;
  let table = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let k = 1; k < size; k++) table += `${String(offsets[k]).padStart(10, '0')} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${size} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let o = 0;
  for (const b of parts) { out.set(b, o); o += b.length; }
  return out;
}

/** Page sizes (pt) of a PDF, read from its /MediaBox entries (tests and checks). */
export function pdfPageSizes(bytes) {
  const text = new TextDecoder('latin1').decode(bytes);
  return [...text.matchAll(/\/Type\s*\/Page[^s][\s\S]*?\/MediaBox\s*\[\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s*\]/g)]
    .map((m) => ({ w: Number(m[3]) - Number(m[1]), h: Number(m[4]) - Number(m[2]) }));
}

/** A data: URL for a media item (pictures inside an SVG picture must be inline). */
export function mediaDataUrl(m) {
  return m && m.mime && m.mime.startsWith('image/') ? `data:${m.mime};base64,${bytesToBase64(m.data)}` : '';
}

/** One sheet element (built with data-URL media) → JPEG bytes at dpi. */
export async function sheetToJpeg(sheet, mm, dpi = 150) {
  const W = Math.round((mm.w / 25.4) * dpi), H = Math.round((mm.h / 25.4) * dpi);
  const pxW = sheet.style.width ? parseFloat(sheet.style.width) : (mm.w * 96) / 25.4;
  const pxH = sheet.style.height ? parseFloat(sheet.style.height) : (mm.h * 96) / 25.4;
  sheet.querySelectorAll('video').forEach((v) => { const d = sheet.ownerDocument.createElement('div'); d.style.cssText = 'width:100%;height:100%;background:#111'; v.replaceWith(d); });
  sheet.querySelectorAll('audio').forEach((a) => a.remove());
  sheet.style.transform = 'none';
  sheet.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  const html = new XMLSerializer().serializeToString(sheet);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${pxW} ${pxH}"><foreignObject x="0" y="0" width="${pxW}" height="${pxH}"><div xmlns="http://www.w3.org/1999/xhtml"><style>.slide .tp{margin:0}.slide .img-ph,.slide .video-badge,.slide .audio-badge{display:none}*{box-sizing:border-box}</style>${html}</div></foreignObject></svg>`;
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('sheet picture')); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; });
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  g.drawImage(img, 0, 0, W, H);
  const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.9));
  if (!blob) throw new Error('canvas export blocked');
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: W, height: H, widthMm: mm.w, heightMm: mm.h };
}
