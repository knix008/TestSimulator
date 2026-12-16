// A comic archive: one picture per page, named in reading order.
import { zipFiles } from '../ebook/zip-write.js';
import { pictureMime, EXT_OF } from './pictures.js';
import { breathe, checkCancelled, pagePicture } from './model.js';

export async function writeCbz(doc, { quality, onProgress, signal } = {}) {
  const total = doc.numPages;
  const digits = Math.max(3, String(total).length);
  const files = [];
  for (let p = 1; p <= total; p += 1) {
    checkCancelled(signal);
    onProgress?.({ done: p - 1, total, unit: 'count' });
    // eslint-disable-next-line no-await-in-loop
    const page = await doc.getPage(p);
    // eslint-disable-next-line no-await-in-loop
    const pic = await pagePicture(page, quality);
    page.cleanup?.();
    files.push({ name: `${String(p).padStart(digits, '0')}.${EXT_OF[pictureMime(pic.bytes, pic.mime)]}`, data: pic.bytes });
    // eslint-disable-next-line no-await-in-loop
    await breathe();
  }
  return zipFiles(files);
}
