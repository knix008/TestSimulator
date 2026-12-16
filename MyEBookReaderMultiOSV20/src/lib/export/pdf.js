// A PDF of an e-book, page for page as the reader shows it.
//
// The reader's fonts are the system's and cannot be put in a file, so a page
// is a sharp picture with the text laid over it invisibly: it looks exactly
// like the book on screen, and can still be searched, selected and copied.
// Comic and picture pages keep their original picture, unchanged. Contents,
// links and the reader's highlights and comments go in as real PDF objects.
import {
  PDFDocument, PDFHexString, PDFName, PDFString,
  concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState,
} from 'pdf-lib';
import { applyWorkspaceMarkup, workspaceHasPdfMarkup } from '../pdf-write.js';
import { renderPage } from '../pdf.js';
import { canvasBytes, jpegOrientation, pictureMime } from './pictures.js';
import { breathe, checkCancelled, guessLanguage, pageScale } from './model.js';

/**
 * The pixels of a page as 16-level grey, packed two to a byte — or null when
 * the page has colour. Text compresses far better this way than as a JPEG,
 * and without its smudges.
 */
export function packGrey({ data, width, height }) {
  const row = (width + 1) >> 1;
  const out = new Uint8Array(row * height);
  for (let y = 0, i = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, i += 4) {
      const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 20) return null;
      const v = Math.round((r * 0.299 + g * 0.587 + b * 0.114) / 17);
      out[y * row + (x >> 1)] |= x & 1 ? v : v << 4;
    }
  }
  return out;
}

const num = (n) => (Math.round(n * 1000) / 1000).toString();
const hex4 = (n) => n.toString(16).padStart(4, '0');

/** A font with no glyphs: it only tells a PDF reader which characters are where. */
class TextFont {
  constructor(pdf) {
    this.pdf = pdf;
    this.codes = new Map();
    this.ref = pdf.context.nextRef();
  }

  encode(str) {
    let hex = '';
    let count = 0;
    for (const ch of str) {
      if (!this.codes.has(ch)) this.codes.set(ch, this.codes.size + 1);
      hex += hex4(this.codes.get(ch) & 0xffff);
      count += 1;
    }
    return { hex, count };
  }

  finish() {
    const { context } = this.pdf;
    const rows = [...this.codes].map(([ch, code]) => {
      let to = '';
      for (let i = 0; i < ch.length; i += 1) to += hex4(ch.charCodeAt(i));
      return `<${hex4(code)}> <${to}>`;
    });
    const maps = [];
    for (let i = 0; i < rows.length; i += 100) {
      const part = rows.slice(i, i + 100);
      maps.push(`${part.length} beginbfchar\n${part.join('\n')}\nendbfchar`);
    }
    const cmap = context.register(context.flateStream(`/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${maps.join('\n')}
endcmap
CMapName currentdict /CMap defineresource pop
end
end`));
    const descriptor = context.register(context.obj({
      Type: 'FontDescriptor', FontName: 'BookText', Flags: 4, FontBBox: [0, -200, 1000, 800],
      ItalicAngle: 0, Ascent: 800, Descent: -200, CapHeight: 700, StemV: 80,
    }));
    const cid = context.register(context.obj({
      Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'BookText', DW: 1000, CIDToGIDMap: 'Identity', FontDescriptor: descriptor,
      CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
    }));
    context.assign(this.ref, context.obj({
      Type: 'Font', Subtype: 'Type0', BaseFont: 'BookText', Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: cmap,
    }));
  }
}

/** The page's words as invisible text (rendering mode 3), each as wide as it looks. */
function textStream(content, font, fontName) {
  const ops = [];
  for (const item of content.items) {
    const size = item.transform[3];
    if (!item.str || !(size > 0) || !(item.width > 0)) continue;
    const { hex, count } = font.encode(item.str);
    ops.push(`/${fontName} ${num(size)} Tf ${num((item.width / (count * size)) * 100)} Tz`
      + ` 1 0 0 1 ${num(item.transform[4])} ${num(item.transform[5])} Tm <${hex}> Tj`);
  }
  return ops.length ? `q BT 3 Tr\n${ops.join('\n')}\nET Q` : '';
}

async function drawPicture(pdf, target, page, quality) {
  const { width, height } = target.getSize();
  const own = page.originalPicture?.();
  if (own) {
    const mime = pictureMime(own.bytes, own.mime);
    try {
      let image = null;
      if (mime === 'image/jpeg' && jpegOrientation(own.bytes) === 1) image = await pdf.embedJpg(own.bytes);
      else if (mime === 'image/png') image = await pdf.embedPng(own.bytes);
      if (image) {
        target.drawImage(image, { x: 0, y: 0, width, height });
        return;
      }
    } catch { /* a file the PDF cannot hold as it is: draw the page instead */ }
  }
  const canvas = document.createElement('canvas');
  const { task } = await renderPage({ page, canvas, scale: pageScale({ width, height }, quality), rotation: 0, dpr: 1 });
  await task.promise;
  const textOnly = !own && page.ebookImages && page.ebookImages().length === 0;
  const grey = textOnly ? packGrey(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)) : null;
  if (grey) {
    const ref = pdf.context.register(pdf.context.flateStream(grey, {
      Type: 'XObject', Subtype: 'Image', Width: canvas.width, Height: canvas.height, ColorSpace: 'DeviceGray', BitsPerComponent: 4,
    }));
    const name = target.node.newXObject('Page', ref);
    target.pushOperators(
      pushGraphicsState(), concatTransformationMatrix(width, 0, 0, height, 0, 0), drawObject(name), popGraphicsState(),
    );
  } else {
    const image = await pdf.embedJpg(await canvasBytes(canvas, 'image/jpeg', quality === 'high' ? 0.92 : 0.85));
    target.drawImage(image, { x: 0, y: 0, width, height });
  }
  canvas.width = 0;
}

/** The contents as a nested outline. `entries`: [{ title, dest, items }] from getOutline(). */
function writeOutline(pdf, entries) {
  if (!entries?.length) return;
  const { context } = pdf;
  const pages = pdf.getPages();
  const destOf = (dest) => {
    const at = pages[dest?.[0]];
    return at ? [at.ref, 'XYZ', null, Number.isFinite(dest[3]) ? dest[3] : at.getHeight(), null] : null;
  };
  const level = (items, parent) => {
    const refs = items.map(() => context.nextRef());
    items.forEach((e, i) => {
      const dict = { Title: PDFHexString.fromText(e.title || '—'), Parent: parent };
      const dest = destOf(e.dest);
      if (dest) dict.Dest = dest;
      if (i > 0) dict.Prev = refs[i - 1];
      if (i < refs.length - 1) dict.Next = refs[i + 1];
      if (e.items?.length) {
        const kids = level(e.items, refs[i]);
        // A negative count: the entry starts folded.
        Object.assign(dict, { First: kids[0], Last: kids[kids.length - 1], Count: -kids.length });
      }
      context.assign(refs[i], context.obj(dict));
    });
    return refs;
  };
  const root = context.nextRef();
  const refs = level(entries, root);
  context.assign(root, context.obj({ Type: 'Outlines', First: refs[0], Last: refs[refs.length - 1], Count: refs.length }));
  pdf.catalog.set(PDFName.of('Outlines'), root);
}

function writeLinks(pdf, links) {
  const pages = pdf.getPages();
  links.forEach((list, i) => {
    for (const l of list) {
      const to = l.url ? null : pages[l.dest?.[0]];
      if (!l.url && !to) continue;
      const action = l.url
        ? { A: { Type: 'Action', S: 'URI', URI: PDFString.of(encodeURI(l.url).replace(/%25/g, '%').replace(/[()\\]/g, '\\$&')) } }
        : { Dest: [to.ref, 'XYZ', null, Number.isFinite(l.dest[3]) ? l.dest[3] : to.getHeight(), null] };
      pages[i].node.addAnnot(pdf.context.register(pdf.context.obj({
        Type: 'Annot', Subtype: 'Link', Rect: l.rect, Border: [0, 0, 0], ...action,
      })));
    }
  });
}

export async function writePdf(doc, { quality, name = '', workspace, onProgress, signal } = {}) {
  const pdf = await PDFDocument.create();
  const font = new TextFont(pdf);
  const total = doc.numPages;
  const links = [];
  let sample = '';

  for (let p = 1; p <= total; p += 1) {
    checkCancelled(signal);
    onProgress?.({ done: p - 1, total, unit: 'count' });
    // eslint-disable-next-line no-await-in-loop
    const page = await doc.getPage(p);
    const view = page.getViewport({ scale: 1 });
    const target = pdf.addPage([view.width, view.height]);
    // eslint-disable-next-line no-await-in-loop
    await drawPicture(pdf, target, page, quality);
    // eslint-disable-next-line no-await-in-loop
    const content = await page.getTextContent();
    if (content.items.length) {
      const fontName = target.node.newFontDictionary('Text', font.ref).toString().slice(1);
      const ops = textStream(content, font, fontName);
      if (ops) target.node.addContentStream(pdf.context.register(pdf.context.flateStream(ops)));
      if (sample.length < 4000) sample += content.items.map((i) => i.str).join('');
    }
    // eslint-disable-next-line no-await-in-loop
    links.push(await page.getAnnotations());
    page.cleanup?.();
    // eslint-disable-next-line no-await-in-loop
    await breathe();
  }
  font.finish();
  writeLinks(pdf, links);
  // A comic's contents list is its file names, which says nothing.
  if (doc.reflowable) writeOutline(pdf, await doc.getOutline());

  const { info } = await doc.getMetadata();
  pdf.setTitle(info.Title || String(name).replace(/\.[^.]+$/, ''), { showInWindowTitleBar: true });
  if (info.Author) pdf.setAuthor(info.Author);
  if (info.Subject) pdf.setSubject(info.Subject);
  pdf.setLanguage(info.Language || guessLanguage(sample));
  pdf.setCreator('MyEBookReader');
  pdf.setProducer('MyEBookReader');
  if (workspaceHasPdfMarkup(workspace)) applyWorkspaceMarkup(pdf, workspace);
  checkCancelled(signal);
  return pdf.save();
}
