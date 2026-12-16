// Into and out of PDF: pictures and texts become a PDF; a PDF becomes pictures, text or a Word document;
// and the pictures inside a PDF are made smaller.
import { unzip, zipStore } from '../domain/zip.js';
import { wrapText } from './compose.js';
import { fontBytes, fontkit, openForReading, pack, reader, writer } from './lib.js';
import { pictureBox, readPage, textLines } from './runs.js';

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
export const blobOfCanvas = (canvas, type = 'image/png', quality = 0.9) => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas'))), type, quality));
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

/** The sizes of paper, in points. */
export const PAPERS = { a4: [595.28, 841.89], a3: [841.89, 1190.55], a5: [419.53, 595.28], b5: [498.9, 708.66], letter: [612, 792], legal: [612, 1008] };

/** A picture the page can draw → { bytes, png, width, height }: JPEG stays as it is, the rest becomes PNG (or JPEG when large and opaque). */
export async function pictureBytes(image, original = null) {
  const [width, height] = [image.naturalWidth || image.width, image.naturalHeight || image.height];
  if (original && original[0] === 0xff && original[1] === 0xd8 && !turnedJpeg(original)) return { bytes: original, png: false, width, height };
  const canvas = canvasOf(width, height);
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0, canvas.width, canvas.height);
  const { data } = g.getImageData(0, 0, canvas.width, canvas.height);
  let clear = false;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) { clear = true; break; }
  const photo = !clear && width * height > 400_000;
  return { bytes: await bytesOf(await blobOfCanvas(canvas, photo ? 'image/jpeg' : 'image/png', 0.92)), png: !photo, width, height };
}
/** A JPEG that only says which way up it is would lie on its side in a PDF: it is drawn anew. */
function turnedJpeg(b) {
  for (let i = 2; i + 4 < b.length && b[i] === 0xff && b[i + 1] !== 0xda;) {
    const size = (b[i + 2] << 8) | b[i + 3];
    if (b[i + 1] === 0xe1 && b[i + 4] === 0x45) {
      const view = new DataView(b.buffer, b.byteOffset + i + 10, Math.min(size - 8, b.length - i - 10));
      const little = view.getUint16(0) === 0x4949;
      const at = view.getUint32(4, little);
      for (let n = 0; n < view.getUint16(at, little); n += 1) if (view.getUint16(at + 2 + n * 12, little) === 0x112) return view.getUint16(at + 2 + n * 12 + 8, little) > 1;
    }
    i += size + 2;
  }
  return false;
}

/** Pictures → PDF, a page each. `paper`: 'fit' (as large as the picture) or one of PAPERS; `margin` in points. */
export async function picturesToPdf(pictures, { paper = 'a4', margin = 24 } = {}) {
  const L = await writer();
  const doc = await L.PDFDocument.create();
  for (const { bytes, png, width, height } of pictures) {
    const image = await (png ? doc.embedPng(bytes) : doc.embedJpg(bytes));
    if (paper === 'fit') { const k = Math.min(1, 1440 / Math.max(width, height)) * 0.75; doc.addPage([width * k, height * k]).drawImage(image, { x: 0, y: 0, width: width * k, height: height * k }); continue; }
    const [a, b] = PAPERS[paper];
    const [w, h] = width > height ? [b, a] : [a, b];
    const k = Math.min((w - margin * 2) / width, (h - margin * 2) / height);
    doc.addPage([w, h]).drawImage(image, { x: (w - width * k) / 2, y: (h - height * k) / 2, width: width * k, height: height * k });
  }
  return doc.save();
}

/** Paragraphs [{ text, size, bold, align, space }] → PDF. */
export async function paragraphsToPdf(paragraphs, { paper = 'a4', margin = 56 } = {}) {
  const L = await writer();
  const doc = await L.PDFDocument.create();
  doc.registerFontkit(await fontkit());
  const fonts = { false: await doc.embedFont(await fontBytes('sans'), { subset: true }), true: await doc.embedFont(await fontBytes('sansBold'), { subset: true }) };
  const known = new Set(fonts.false.getCharacterSet());
  const [w, h] = PAPERS[paper];
  let page = doc.addPage([w, h]);
  let y = h - margin;
  for (const { text, size = 11, bold = false, align = 'left', space = size * 0.35 } of paragraphs) {
    const font = fonts[Boolean(bold)];
    const clean = [...String(text)].map((c) => (c === '\n' || c === '\t' || known.has(c.codePointAt(0)) ? c : /\s/.test(c) ? ' ' : '□')).join('');
    for (const line of wrapText(clean, w - margin * 2, (s) => font.widthOfTextAtSize(s, size))) {
      if (y - size * 1.45 < margin) { page = doc.addPage([w, h]); y = h - margin; }
      y -= size * 1.45;
      const room = w - margin * 2 - font.widthOfTextAtSize(line, size);
      if (line.trim()) page.drawText(line, { x: margin + (align === 'center' ? room / 2 : align === 'right' ? room : 0), y: y + size * 0.3, size, font });
    }
    y -= space;
  }
  return doc.save();
}

/** The paragraphs of a Word document: its text with headings, bold lines and where they stand; no pictures. */
export async function readDocx(bytes) {
  const files = await unzip(bytes);
  const xml = files.get('word/document.xml');
  if (!xml) throw new Error('docx');
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(xml), 'application/xml');
  const all = (node, name) => [...node.getElementsByTagNameNS('*', name)];
  return all(doc, 'p').map((p) => {
    const value = (name) => { const el = all(p, name)[0]; return el?.getAttribute('w:val') ?? el?.getAttributeNS('*', 'val') ?? ''; };
    const runs = all(p, 'r');
    const text = runs.map((r) => [...r.childNodes].map((n) => (n.localName === 't' ? n.textContent : n.localName === 'tab' ? '\t' : n.localName === 'br' ? '\n' : '')).join('')).join('');
    const level = Number(/(?:heading|제목)\s*(\d)/i.exec(value('pStyle'))?.[1] ?? (/^\d$/.test(value('pStyle')) ? value('pStyle') : 0));
    const title = /^title$/i.test(value('pStyle'));
    const size = title ? 24 : level ? [0, 20, 16, 14, 12, 12, 12, 12, 12, 12][level] : Math.min(48, Number(value('sz')) / 2 || 11);
    const list = all(p, 'numPr').length > 0;
    return { text: (list ? '• ' : '') + text, size, bold: title || level > 0 || (runs.length > 0 && runs.every((r) => all(r, 'b').length > 0)), align: { center: 'center', right: 'right', end: 'right' }[value('jc')] ?? 'left' };
  });
}

// ───────────────────────── out of PDF

/** One page drawn at so many dots an inch. */
export async function drawPage(page, dpi, { background = '#ffffff', most = 60_000_000, forms = true } = {}) {
  let viewport = page.getViewport({ scale: dpi / 72 });
  const area = viewport.width * viewport.height;
  if (area > most) viewport = page.getViewport({ scale: (dpi / 72) * Math.sqrt(most / area) });
  const canvas = canvasOf(viewport.width, viewport.height);
  const pdfjs = await reader();
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, background, annotationMode: forms ? pdfjs.AnnotationMode.ENABLE : pdfjs.AnnotationMode.DISABLE }).promise;
  return canvas;
}

/** The text of every page, its lines from top to bottom. */
export async function pdfToText(bytes, onProgress) {
  const doc = await openForReading(bytes);
  const pages = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const { items } = await page.getTextContent();
    pages.push(items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').trim());
    onProgress?.(n / doc.numPages);
  }
  doc.loadingTask.destroy();
  return pages.join('\n\n');
}

/** What a picture of the page looks like: a canvas, or null when the reader does not give it. */
export async function pictureOf(page, id) {
  const store = String(id).startsWith('g_') ? page.commonObjs : page.objs;
  const image = await new Promise((resolve) => { const timer = setTimeout(() => resolve(null), 4000); try { store.get(id, (data) => { clearTimeout(timer); resolve(data); }); } catch { clearTimeout(timer); resolve(null); } });
  if (!image?.width) return null;
  const canvas = canvasOf(image.width, image.height);
  const g = canvas.getContext('2d');
  if (image.bitmap) { g.drawImage(image.bitmap, 0, 0); return canvas; }
  if (!image.data) return null;
  const out = g.createImageData(image.width, image.height);
  const { data, kind } = image;
  const count = image.width * image.height;
  if (kind === 1) { const row = (image.width + 7) >> 3; for (let i = 0; i < count; i += 1) { const x = i % image.width; const v = data[((i / image.width) | 0) * row + (x >> 3)] & (128 >> (x & 7)) ? 255 : 0; out.data.set([v, v, v, 255], i * 4); } } else if (kind === 2) for (let i = 0; i < count; i += 1) { out.data[i * 4] = data[i * 3]; out.data[i * 4 + 1] = data[i * 3 + 1]; out.data[i * 4 + 2] = data[i * 3 + 2]; out.data[i * 4 + 3] = 255; } else out.data.set(data.subarray(0, count * 4));
  g.putImageData(out, 0, 0);
  return canvas;
}

const xmlText = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** PDF → Word: the texts as paragraphs with their size, colour and weight, the pictures between them, page by page. */
export async function pdfToDocx(bytes, onProgress) {
  const doc = await openForReading(bytes);
  const pdfjs = await reader();
  const media = [];
  const body = [];
  let last = [612, 792];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const [x1, y1, x2, y2] = page.view;
    const box = [x1, y1, x2 - x1, y2 - y1];
    last = [box[2], box[3]];
    const found = readPage(await page.getOperatorList(), pdfjs.OPS, (f) => { try { return page.commonObjs.get(f); } catch { return null; } });
    const things = textLines(found.runs, box, { blocks: true }).map((l) => ({ y: l.box[1], x: l.x, line: l }));
    for (const p of found.pictures) {
      const [px, py, w, h] = pictureBox(p, box);
      if (!p.id || w < 12 || h < 12) continue;
      const canvas = await pictureOf(page, p.id);
      if (canvas) things.push({ y: py, x: px, picture: { w: Math.min(w, box[2] - 72), h: h * Math.min(1, (box[2] - 72) / w), png: await bytesOf(await blobOfCanvas(canvas)) } });
    }
    things.sort((a, b) => (Math.abs(a.y - b.y) < 4 ? a.x - b.x : a.y - b.y));
    for (const { line, picture, x } of things) {
      if (picture) {
        media.push(picture.png);
        const id = media.length;
        const [cx, cy] = [Math.round(picture.w * 12700), Math.round(picture.h * 12700)];
        body.push(`<w:p><w:r><w:drawing><wp:inline><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`);
        continue;
      }
      const font = (() => { try { return page.commonObjs.get(line.font); } catch { return null; } })();
      const bold = font?.bold || font?.black || /bold|black|heavy/i.test(font?.name ?? '');
      const size = Math.max(2, Math.round(line.size * 2));
      const props = `<w:rPr>${bold ? '<w:b/>' : ''}${font?.italic ? '<w:i/>' : ''}${line.color !== '#000000' ? `<w:color w:val="${line.color.slice(1)}"/>` : ''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`;
      // Lines that fill the paragraph flow again in Word.
      const text = line.text.split('\n').reduce((sum, part) => (/[\s-]$/.test(sum) || !sum ? sum + part : `${sum} ${part}`), '');
      body.push(`<w:p><w:pPr><w:spacing w:after="${Math.round(line.size * 6)}"/><w:ind w:left="${Math.max(0, Math.round((x - 36) * 20))}"/></w:pPr><w:r>${props}<w:t xml:space="preserve">${xmlText(text)}</w:t></w:r></w:p>`);
    }
    if (n < doc.numPages) body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    onProgress?.(n / doc.numPages);
  }
  doc.loadingTask.destroy();
  const names = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const relations = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const parts = [
    ['[Content_Types].xml', `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relations}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${media.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${relations}/image" Target="media/image${i + 1}.png"/>`).join('')}</Relationships>`],
    ['word/document.xml', `${head}<w:document ${names}><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="${Math.round(last[0] * 20)}" w:h="${Math.round(last[1] * 20)}"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr></w:body></w:document>`],
    ...media.map((png, i) => [`word/media/image${i + 1}.png`, png]),
  ];
  const bytesFrom = (x) => (typeof x === 'string' ? new TextEncoder().encode(x) : x);
  return new Blob([zipStore(parts.map(([name, content]) => ({ name, bytes: bytesFrom(content) })))], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

// ───────────────────────── smaller

export const SQUEEZE = { low: { side: 2400, quality: 0.85 }, medium: { side: 1600, quality: 0.72 }, high: { side: 1000, quality: 0.55 } };

/** Undoes the PNG prediction of a Flate picture. */
export function unpredict(data, { predictor = 1, columns, colors }) {
  if (predictor < 10) return predictor === 1 ? data : null;
  const row = columns * colors;
  const rows = Math.floor(data.length / (row + 1));
  const out = new Uint8Array(rows * row);
  for (let y = 0; y < rows; y += 1) {
    const type = data[y * (row + 1)];
    for (let x = 0; x < row; x += 1) {
      const raw = data[y * (row + 1) + 1 + x];
      const a = x >= colors ? out[y * row + x - colors] : 0;
      const b = y ? out[(y - 1) * row + x] : 0;
      const c = x >= colors && y ? out[(y - 1) * row + x - colors] : 0;
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      out[y * row + x] = raw + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][type];
    }
  }
  return out;
}

async function canvasOfStream(stream, L, context) {
  const get = (key) => context.lookup(stream.dict.get(L.PDFName.of(key)));
  const [width, height] = [get('Width')?.asNumber?.(), get('Height')?.asNumber?.()];
  if (!width || !height || width * height < 40_000) return null;
  const filter = get('Filter');
  const name = String(filter instanceof L.PDFArray ? (filter.size() === 1 ? filter.lookup(0) : '') : filter ?? '');
  const space = String(get('ColorSpace') instanceof L.PDFArray ? get('ColorSpace').lookup(0) : get('ColorSpace'));
  const icc = space === '/ICCBased' ? context.lookup(get('ColorSpace').get(1))?.dict.get(L.PDFName.of('N'))?.asNumber?.() : 0;
  const colors = space === '/DeviceRGB' || space === '/CalRGB' || icc === 3 ? 3 : space === '/DeviceGray' || space === '/CalGray' || icc === 1 ? 1 : 0;
  if (!colors || get('Decode') || get('ImageMask')) return null;
  const contents = stream.getContents();
  if (name === '/DCTDecode') return { canvas: await createImageBitmap(new Blob([contents], { type: 'image/jpeg' }), { imageOrientation: 'none' }), size: contents.length };
  if (name !== '/FlateDecode' || get('BitsPerComponent')?.asNumber?.() !== 8) return null;
  let parms = get('DecodeParms');
  if (parms instanceof L.PDFArray) parms = parms.lookup(0);
  const parm = (key, other) => parms?.lookup?.(L.PDFName.of(key))?.asNumber?.() ?? other;
  const flat = new Uint8Array(await new Response(new Blob([contents]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const data = unpredict(flat, { predictor: parm('Predictor', 1), columns: parm('Columns', width), colors: parm('Colors', colors) });
  if (!data || data.length < width * height * colors) return null;
  const canvas = canvasOf(width, height);
  const g = canvas.getContext('2d');
  const out = g.createImageData(width, height);
  for (let i = 0; i < width * height; i += 1) { for (let k = 0; k < 3; k += 1) out.data[i * 4 + k] = data[i * colors + (colors === 3 ? k : 0)]; out.data[i * 4 + 3] = 255; }
  g.putImageData(out, 0, 0);
  return { canvas, size: contents.length };
}

/** Makes the pictures inside smaller and packs the rest. Answers the bytes, never more than before. */
export async function squeeze(bytes, level = 'medium', onProgress) {
  const L = await writer();
  const { side, quality } = SQUEEZE[level];
  const doc = await L.PDFDocument.load(bytes, { updateMetadata: false });
  const { context } = doc;
  const streams = context.enumerateIndirectObjects().filter(([, o]) => o instanceof L.PDFRawStream && String(o.dict.get(L.PDFName.of('Subtype'))) === '/Image');
  for (const [k, [ref, stream]] of streams.entries()) {
    try {
      const found = await canvasOfStream(stream, L, context);
      if (found) {
        const { canvas: image, size } = found;
        const scale = Math.min(1, side / Math.max(image.width, image.height));
        const canvas = canvasOf(image.width * scale, image.height * scale);
        const g = canvas.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(image, 0, 0, canvas.width, canvas.height);
        const jpeg = await bytesOf(await blobOfCanvas(canvas, 'image/jpeg', quality));
        if (jpeg.length < size * 0.9) {
          const dict = stream.dict.clone(context);
          for (const key of ['DecodeParms', 'Length', 'ColorSpace', 'Filter', 'Width', 'Height', 'BitsPerComponent']) dict.delete(L.PDFName.of(key));
          for (const [key, value] of Object.entries({ ColorSpace: 'DeviceRGB', Filter: 'DCTDecode', Width: canvas.width, Height: canvas.height, BitsPerComponent: 8 })) dict.set(L.PDFName.of(key), context.obj(value));
          context.assign(ref, L.PDFRawStream.of(dict, jpeg));
        }
      }
    } catch { /* a picture that cannot be read stays as it is */ }
    onProgress?.((k + 1) / streams.length);
  }
  const made = await pack(await doc.save({ useObjectStreams: true, updateFieldAppearances: false }));
  return made.length < bytes.length ? made : bytes;
}
