// Pictures on their way into an exported book: what they are, what size they
// are, and re-encoding the ones the target format cannot hold.

export const EXT_OF = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg',
};

/** The real type of a picture: the bytes decide, the declared type is the fallback. */
export function pictureMime(bytes, declared = '') {
  const b = bytes || [];
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42) return 'image/webp';
  return String(declared || '').split(';')[0].toLowerCase();
}

/** The EXIF orientation of a JPEG (1 = upright). A PDF or an old reader does not turn it. */
export function jpegOrientation(b) {
  if (!b || b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff && b[i + 1] !== 0xda) {
    const size = (b[i + 2] << 8) | b[i + 3];
    if (b[i + 1] === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
      const at = i + 10;
      const little = b[at] === 0x49;
      const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
      try {
        const ifd = at + v.getUint32(at + 4, little);
        const n = v.getUint16(ifd, little);
        for (let k = 0; k < n; k += 1) {
          if (v.getUint16(ifd + 2 + k * 12, little) === 0x0112) return v.getUint16(ifd + 10 + k * 12, little) || 1;
        }
      } catch { /* a cut-off EXIF block: take the picture as upright */ }
      return 1;
    }
    i += 2 + size;
  }
  return 1;
}

export function canvasBytes(canvas, mime = 'image/jpeg', quality = 0.85) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) { reject(new Error('The page picture could not be encoded.')); return; }
      blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
    }, mime, quality);
  });
}

function loadPicture(bytes, mime) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('A picture in this book could not be read.')); };
    img.src = url;
  });
}

/** A picture redrawn as PNG (when `accept` has it) or JPEG on white. */
async function redraw({ bytes, mime }, accept, quality) {
  const img = await loadPicture(bytes, mime);
  const width = img.naturalWidth || 1000;
  const height = img.naturalHeight || 1000;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const png = accept.has('image/png') && mime !== 'image/jpeg';
  if (!png) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height); }
  ctx.drawImage(img, 0, 0, width, height);
  const out = png ? 'image/png' : 'image/jpeg';
  return { bytes: await canvasBytes(canvas, out, quality), mime: out };
}

/**
 * The picture as the target can hold it: unchanged when its type is one of
 * `accept`, re-encoded otherwise. Null when it cannot be read at all — the
 * reader drops such a picture from the page too.
 */
export async function pictureFor(resource, accept, { upright = false, quality = 0.9 } = {}) {
  if (!resource?.bytes?.length) return null;
  const mime = pictureMime(resource.bytes, resource.mime);
  const turned = upright && mime === 'image/jpeg' && jpegOrientation(resource.bytes) !== 1;
  if (accept.has(mime) && !turned) return { bytes: resource.bytes, mime };
  try { return await redraw({ bytes: resource.bytes, mime }, accept, quality); } catch { return null; }
}
