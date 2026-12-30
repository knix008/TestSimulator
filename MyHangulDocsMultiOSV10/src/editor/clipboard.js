// What is on the system's clipboard. The checks put their own here (__myhanguldocsClipboard), so that
// they never read the user's.
import * as native from '../platform/native.js';

/** RGBA pixels (base64) as a PNG file in a data: address. */
function rgbaToPng({ width, height, rgba }) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(native.fromBase64(rgba).buffer), width, height), 0, 0);
  return canvas.toDataURL('image/png');
}
const toDataUrl = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });

/** { text, html, picture: a data: address or '' } */
export async function readClipboard() {
  const fake = globalThis.__myhanguldocsClipboard;
  if (fake) return { html: fake.html ?? '', text: fake.text ?? '', picture: fake.picture ?? '' };
  if (native.desktop) {
    try {
      const all = await native.clipboardReadAll();
      return { html: all.html ?? '', text: all.text ?? '', picture: all.image ? rgbaToPng(all.image) : '' };
    } catch { /* the page's own way */ }
  }
  const out = { html: '', text: '', picture: '' };
  for (const item of await navigator.clipboard.read()) {
    if (!out.html && item.types.includes('text/html')) out.html = await (await item.getType('text/html')).text();
    if (!out.text && item.types.includes('text/plain')) out.text = await (await item.getType('text/plain')).text();
    const image = item.types.find((type) => type.startsWith('image/'));
    if (!out.picture && image) out.picture = await toDataUrl(await item.getType(image));
  }
  return out;
}
/** The same from the data of a paste event. */
export async function fromEvent(data) {
  const picture = [...(data?.files ?? [])].find((f) => f.type.startsWith('image/'));
  return { html: data?.getData('text/html') ?? '', text: data?.getData('text/plain') ?? '', picture: picture ? await toDataUrl(picture) : '' };
}
