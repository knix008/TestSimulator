// The clipboard, both ways. Copying a selected picture, shape or equation writes its HTML (MyOmniDocs and
// HTML editors take it back whole), its text (the TeX of an equation, a picture's alternative text) and,
// for a picture, a PNG of it (Word, Paint and image editors paste that). Pasting reads what is there —
// through the page (navigator.clipboard), or on the desktop through the OS (it never asks for
// permission there) — and chooses: the HTML when it has content of its own, else the picture, else
// the text. The DOCX layout puts a picture of copied text next to its HTML: the HTML wins, so text stays text.
import * as native from '../platform/native.js';

const blob = (text, type) => new Blob([text], { type });

/** A picture element drawn on a canvas at its own size: { png (Blob), canvas, width, height }, or null. */
export async function pictureBitmap(img) {
  if (!img.complete) await new Promise((resolve) => { img.addEventListener('load', resolve, { once: true }); img.addEventListener('error', resolve, { once: true }); });
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  if (!width || !height) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(img, 0, 0);
  const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return png ? { png, canvas, width, height } : null;
}

/** What a selected object puts on the clipboard: { html, text, img } (img: the picture, if it is one). */
export function objectData(el) {
  const clone = el.cloneNode(true);
  clone.classList.remove('object-selected');
  if (!clone.classList.length) clone.removeAttribute('class');
  clone.removeAttribute('contenteditable');
  if (el.classList.contains('math')) return { html: clone.outerHTML, text: el.dataset.tex ?? '', img: null };
  if (el.tagName === 'IMG') return { html: clone.outerHTML, text: el.getAttribute('alt') ?? '', img: el };
  return { html: clone.outerHTML, text: el.textContent ?? '', img: null };
}

/** Writes { html, text, img, svg } to the clipboard, all of it in one item (svg: the picture in lines, for a drawing). Resolves true when written. */
export async function writeData({ html, text, img, svg }) {
  const bitmap = img ? await pictureBitmap(img).catch(() => null) : null;
  try {
    const parts = { 'text/html': blob(html, 'text/html'), 'text/plain': blob(text, 'text/plain') };
    if (bitmap) parts['image/png'] = bitmap.png;
    if (svg && globalThis.ClipboardItem?.supports?.('image/svg+xml')) parts['image/svg+xml'] = blob(svg, 'image/svg+xml');
    await navigator.clipboard.write([new ClipboardItem(parts)]);
    return true;
  } catch { /* the OS's clipboard instead */ }
  if (!native.desktop) return false;
  if (bitmap) {
    const pixels = bitmap.canvas.getContext('2d').getImageData(0, 0, bitmap.width, bitmap.height).data;
    await native.clipboardWriteImage(bitmap.width, bitmap.height, native.toBase64(new Uint8Array(pixels.buffer)));
  } else {
    await native.clipboardWrite(text, html);
  }
  return true;
}

/** RGBA pixels (base64) as a PNG data URL. */
function rgbaToPng({ width, height, rgba }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const data = new ImageData(new Uint8ClampedArray(native.fromBase64(rgba).buffer), width, height);
  canvas.getContext('2d').putImageData(data, 0, 0);
  return canvas.toDataURL('image/png');
}

const toDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

/** What the clipboard holds: { html, text, rtf, picture } (picture: a data URL or ''; rtf: rich text, on the desktop). Throws when it cannot be read. */
export async function readClipboard() {
  // The checks (test/checks.js) put their own clipboard here, so they never read the user's.
  const fake = globalThis.__myomnidocsClipboard;
  if (fake) return { html: fake.html ?? '', text: fake.text ?? '', rtf: fake.rtf ?? '', picture: fake.picture ?? '' };
  if (native.desktop) {
    try {
      const all = await native.clipboardReadAll();
      return { html: all.html ?? '', text: all.text ?? '', rtf: all.rtf ?? '', picture: all.image ? rgbaToPng(all.image) : '' };
    } catch { /* the page's clipboard instead */ }
  }
  const out = { html: '', text: '', rtf: '', picture: '' };
  for (const item of await navigator.clipboard.read()) {
    if (!out.html && item.types.includes('text/html')) out.html = await (await item.getType('text/html')).text();
    if (!out.text && item.types.includes('text/plain')) out.text = await (await item.getType('text/plain')).text();
    const image = item.types.find((type) => type.startsWith('image/'));
    if (!out.picture && image) out.picture = await toDataUrl(await item.getType(image));
  }
  return out;
}

/** The visible text of an HTML fragment. */
const htmlText = (html) => new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';

/**
 * Which of the clipboard's forms to paste: 'html', 'picture', 'text' or ''. The HTML, unless all it
 * has is a picture that lives elsewhere (a web page's) and the picture itself is there too.
 */
export function pasteChoice({ html = '', text = '', picture = false }) {
  if (html && html.replace(/<!--[\s\S]*?-->/g, '').trim()) {
    const content = /<(img|math|table|svg)\b|class="?[^"]*\b(math|shape)\b/i.test(html) || htmlText(html).trim();
    const elsewhere = /<img\b/i.test(html) && !/<img\b[^>]*\bsrc=["']?data:/i.test(html) && !htmlText(html).trim();
    if (content && !(elsewhere && picture)) return 'html';
  }
  if (picture) return 'picture';
  return text ? 'text' : '';
}
