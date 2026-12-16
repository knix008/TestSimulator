// Puts the PDF together from what the editor keeps: pages in their new order (from one file or several),
// turned and cropped, texts and pictures of the old pages taken out, new things drawn over, forms filled,
// marks on every page. The editor never changes a file itself; every save starts from the originals.
//
// state: { pages: [{ id, src, n, w, h, box, turn, rot, crop, cuts, pictureCuts, covers, items, shows, drawn }],
//          forms: { src: { name: value } }, marks, meta, flatten, dropNotes }
// A page's measure: points from the top left corner of its visible box, before it is turned.
import { countShows, cutOrders } from './content.js';

/** Wraps a text into lines of at most `width` (0: only where it breaks itself). `measure(text)` answers its width. */
export function wrapText(text, width, measure) {
  const out = [];
  for (const paragraph of String(text).replace(/\r/g, '').replace(/\t/g, '    ').split('\n')) {
    if (!width || measure(paragraph) <= width + 0.5) { out.push(paragraph); continue; }
    let line = '';
    // Hangul breaks between words first; a word longer than a line breaks anywhere.
    for (const word of paragraph.split(/(?<=\s)/)) {
      if (measure((line + word).trimEnd()) <= width + 0.5) { line += word; continue; }
      if (line) out.push(line.trimEnd());
      line = '';
      for (const c of word) { if (line && measure(line + c) > width + 0.5) { out.push(line); line = ''; } line += c; }
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** "1-3, 5, 8-" → page indexes (from 0); null when it is not a list of pages. */
export function parseRange(text, count) {
  const clean = String(text).trim();
  if (!clean) return Array.from({ length: count }, (_, i) => i);
  const out = [];
  for (const part of clean.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d*)(-?)(\d*)$/.exec(part);
    if (!m || (!m[1] && !m[3])) return null;
    const from = m[1] ? Number(m[1]) : 1;
    const to = m[2] ? (m[3] ? Number(m[3]) : count) : from;
    if (from < 1 || to > count || from > to) return null;
    for (let i = from; i <= to; i += 1) if (!out.includes(i - 1)) out.push(i - 1);
  }
  return out;
}

/** The words a header or footer may hold: {n} the page, {total}, {date}, {name}. */
export const fillMark = (text, { n, total, date = new Date(), name = '' }) => String(text).replace(/\{n\}/g, n).replace(/\{total\}/g, total).replace(/\{date\}/g, date.toLocaleDateString()).replace(/\{name\}/g, name);

/** The size of a page as it is seen: cropped and turned. */
export function seenSize(page) {
  const [, , w, h] = page.crop ?? [0, 0, page.w, page.h];
  return (page.turn + page.rot) % 180 ? [h, w] : [w, h];
}

const hex = (c, L) => { const n = parseInt(String(c).slice(1, 7).padEnd(6, '0'), 16); return L.rgb((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
const ELLIPSE = 0.5523;

/** Forgets what nothing leads to any more: pages taken out must not stay inside the file. */
export function sweep(doc, L) {
  const { context } = doc;
  const seen = new Set();
  const todo = [context.trailerInfo.Root, context.trailerInfo.Info, context.trailerInfo.ID].filter(Boolean);
  while (todo.length) {
    const thing = todo.pop();
    if (thing instanceof L.PDFRef) { if (seen.has(thing.tag)) continue; seen.add(thing.tag); const to = context.lookup(thing); if (to) todo.push(to); } else if (thing instanceof L.PDFDict) { for (const [, v] of thing.entries()) todo.push(v); } else if (thing instanceof L.PDFArray) todo.push(...thing.asArray()); else if (thing?.dict instanceof L.PDFDict) todo.push(thing.dict);
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!seen.has(ref.tag)) context.delete(ref);
}

/** The drawing orders of a page as one piece. */
export function contentOf(page, L) {
  const { context } = page.doc;
  const contents = page.node.Contents();
  const streams = contents instanceof L.PDFArray ? contents.asArray().map((r) => context.lookup(r)) : contents ? [contents] : [];
  const parts = streams.filter(Boolean).map((s) => (s instanceof L.PDFRawStream ? L.decodePDFRawStream(s).decode() : s.getUnencodedContents?.() ?? s.getContents()));
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length + 1, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; out[at] = 10; at += 1; }
  return out;
}

function imageNames(page, L) {
  const names = new Set();
  const objects = page.node.Resources()?.lookup(L.PDFName.of('XObject'));
  if (objects instanceof L.PDFDict) for (const [key, value] of objects.entries()) {
    const target = page.doc.context.lookup(value);
    if (String(target?.dict?.get(L.PDFName.of('Subtype'))) === '/Image') names.add(key.decodeText?.() ?? String(key).slice(1));
  }
  return names;
}

/** Takes texts and pictures out of the old page. Answers whether the orders could be counted as the reader did. */
function cutPage(page, from, L) {
  if (!from.cuts?.length && !from.pictureCuts?.length) return;
  const bytes = contentOf(page, L);
  if (countShows(bytes) !== from.shows) return; // covers hide them instead
  const { context } = page.doc;
  const texts = new Map((from.cuts ?? []).filter((c) => c.n >= 0).map((c) => [c.n, c.advance]));
  const out = cutOrders(bytes, { texts, pictures: new Set(from.pictureCuts ?? []), pictureNames: imageNames(page, L) });
  page.node.set(L.PDFName.of('Contents'), context.register(context.flateStream(out)));
}

/** Draws one page's things. `fontOf(id)` answers the embedded font, `imageOf(id)` the embedded picture. */
async function drawItems(page, from, { L, fontOf, imageOf, picture }) {
  const [bx, by, , bh] = from.box;
  const X = (x) => bx + x;
  const Y = (y) => by + bh - y;
  for (const c of from.covers ?? []) page.drawRectangle({ x: X(c.x), y: Y(c.y + c.h), width: c.w, height: c.h, color: hex(c.color, L) });
  for (const it of from.items ?? []) {
    const opacity = (it.opacity ?? 100) / 100;
    const turned = it.angle && it.w !== undefined;
    const [cx, cy] = [X(it.x + (it.w ?? 0) / 2), Y(it.y + (it.h ?? 0) / 2)];
    if (turned) {
      const r = (-it.angle * Math.PI) / 180;
      page.pushOperators(L.pushGraphicsState(), L.concatTransformationMatrix(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), cx - cx * Math.cos(r) + cy * Math.sin(r), cy - cx * Math.sin(r) - cy * Math.cos(r)));
    }
    switch (it.type) {
      case 'text': case 'stamp': {
        const id = it.type === 'stamp' ? 'sansBold' : it.font;
        const font = await fontOf(id);
        const known = new Set(font.getCharacterSet());
        if ([...it.text].some((c) => !/\s/.test(c) && !known.has(c.codePointAt(0)))) {
          // Letters the font lacks (other scripts, emoji): the screen draws them as a picture.
          const image = await page.doc.embedPng(await picture(it));
          page.drawImage(image, { x: X(it.x), y: Y(it.y + it.h), width: it.w, height: it.h, opacity });
          break;
        }
        if (it.type === 'stamp') {
          const line = Math.max(1.2, it.h * 0.06);
          page.drawSvgPath(roundRect(line / 2, line / 2, it.w - line, it.h - line, it.h * 0.16), { x: X(it.x), y: Y(it.y), borderColor: hex(it.color, L), borderWidth: line, borderOpacity: opacity });
          const size = Math.min(it.h * 0.55, (it.w - line * 6) / Math.max(0.01, font.widthOfTextAtSize(it.text, 1)));
          page.drawText(it.text, { x: X(it.x + (it.w - font.widthOfTextAtSize(it.text, size)) / 2), y: Y(it.y + it.h / 2 + size * 0.35), size, font, color: hex(it.color, L), opacity });
          break;
        }
        if (it.bg) page.drawRectangle({ x: X(it.x), y: Y(it.y + it.h), width: it.w, height: it.h, color: hex(it.bg, L), opacity });
        const leading = it.size * (it.leading ?? 1.25);
        wrapText(it.text, it.wrap ? it.w : 0, (s) => font.widthOfTextAtSize(s, it.size)).forEach((line, i) => {
          if (!line.trim()) return;
          const room = it.w - font.widthOfTextAtSize(line, it.size);
          page.drawText(line, { x: X(it.x + (it.align === 'center' ? room / 2 : it.align === 'right' ? room : 0)), y: Y(it.y + it.size * 0.95 + i * leading), size: it.size, font, color: hex(it.color, L), opacity });
        });
        break;
      }
      case 'image': page.drawImage(await imageOf(it.image), { x: X(it.x), y: Y(it.y + it.h), width: it.w, height: it.h, opacity }); break;
      case 'rect': case 'ellipse': {
        const [w, h] = [it.w, it.h];
        const e = ELLIPSE;
        const path = it.type === 'rect' ? `M0 0H${w}V${h}H0Z` : `M${w / 2} 0C${w / 2 * (1 + e)} 0 ${w} ${h / 2 * (1 - e)} ${w} ${h / 2}C${w} ${h / 2 * (1 + e)} ${w / 2 * (1 + e)} ${h} ${w / 2} ${h}C${w / 2 * (1 - e)} ${h} 0 ${h / 2 * (1 + e)} 0 ${h / 2}C0 ${h / 2 * (1 - e)} ${w / 2 * (1 - e)} 0 ${w / 2} 0Z`;
        page.drawSvgPath(path, { x: X(it.x), y: Y(it.y), ...(it.line ? { borderColor: hex(it.color, L), borderWidth: it.line, borderOpacity: opacity } : {}), ...(it.fill ? { color: hex(it.fill, L), opacity } : {}) });
        break;
      }
      case 'line': case 'arrow': for (const path of linePaths(it)) page.drawSvgPath(path.d, { x: X(0), y: Y(0), ...(path.fill ? { color: hex(it.color, L), opacity } : { borderColor: hex(it.color, L), borderWidth: it.line, borderOpacity: opacity, borderLineCap: L.LineCapStyle.Round }) }); break;
      case 'ink': page.drawSvgPath(inkPath(it.strokes), { x: X(0), y: Y(0), borderColor: hex(it.color, L), borderWidth: it.line, borderOpacity: opacity, borderLineCap: L.LineCapStyle.Round }); break;
      case 'mark': for (const [x, y, w, h] of it.rects) {
        if (it.style === 'highlight') page.drawRectangle({ x: X(x), y: Y(y + h), width: w, height: h, color: hex(it.color, L), opacity: 1, blendMode: L.BlendMode.Multiply });
        else { const at = it.style === 'strike' ? y + h * 0.55 : y + h * 0.93; page.drawLine({ start: { x: X(x), y: Y(at) }, end: { x: X(x + w), y: Y(at) }, thickness: Math.max(0.7, h * 0.06), color: hex(it.color, L) }); }
      } break;
      case 'redact': page.drawRectangle({ x: X(it.x), y: Y(it.y + it.h), width: it.w, height: it.h, color: hex(it.color ?? '#000000', L) }); break;
      case 'note': {
        const { context } = page.doc;
        const c = hex(it.color, L);
        annotate(page, L, { Type: 'Annot', Subtype: 'Text', Rect: [X(it.x), Y(it.y + 20), X(it.x + 20), Y(it.y)], Contents: L.PDFHexString.fromText(it.text), C: [c.red, c.green, c.blue], Name: 'Comment', F: 28, M: L.PDFString.fromDate(new Date()), CreationDate: L.PDFString.fromDate(new Date()), AP: noteLook(context, c) });
        break;
      }
      case 'link': annotate(page, L, { Type: 'Annot', Subtype: 'Link', Rect: [X(it.x), Y(it.y + it.h), X(it.x + it.w), Y(it.y)], Border: [0, 0, 0], ...(it.url ? { A: { S: 'URI', URI: L.PDFString.of(encodeURI(decodeURI(it.url))) } } : {}), goes: it.page }); break;
      default:
    }
    if (turned) page.pushOperators(L.popGraphicsState());
  }
}

/** The sign a note is drawn with, for readers that do not draw one themselves. */
function noteLook(context, c) {
  const stream = context.flateStream(`${c.red} ${c.green} ${c.blue} rg 0.25 0.25 0.25 RG 0.8 w 1 4 18 14 re B 5 4 m 5 0.6 l 9 4 l f 4 14 m 16 14 l 4 11 m 16 11 l 4 8 m 12 8 l S`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 20, 20] });
  return { N: context.register(stream) };
}

function annotate(page, L, { goes, ...dict }) {
  const { context } = page.doc;
  const made = context.obj(dict);
  if (goes) (page.doc.laterLinks ??= []).push([made, goes]);
  page.node.addAnnot(context.register(made));
}

const r2 = (n) => Math.round(n * 100) / 100;
export const roundRect = (x, y, w, h, r) => `M${r2(x + r)} ${r2(y)}H${r2(x + w - r)}Q${r2(x + w)} ${r2(y)} ${r2(x + w)} ${r2(y + r)}V${r2(y + h - r)}Q${r2(x + w)} ${r2(y + h)} ${r2(x + w - r)} ${r2(y + h)}H${r2(x + r)}Q${r2(x)} ${r2(y + h)} ${r2(x)} ${r2(y + h - r)}V${r2(y + r)}Q${r2(x)} ${r2(y)} ${r2(x + r)} ${r2(y)}Z`;
/** A line, and the head of an arrow: the paths the screen and the file both draw. */
export function linePaths({ type, p, line }) {
  const [[x1, y1], [x2, y2]] = p;
  const a = Math.atan2(y2 - y1, x2 - x1);
  if (type === 'line') return [{ d: `M${r2(x1)} ${r2(y1)}L${r2(x2)} ${r2(y2)}` }];
  const head = Math.max(8, line * 4);
  const at = (d, s) => `${r2(x2 - head * Math.cos(a) * d - head * s * Math.sin(a))} ${r2(y2 - head * Math.sin(a) * d + head * s * Math.cos(a))}`;
  return [{ d: `M${r2(x1)} ${r2(y1)}L${at(0.8, 0)}` }, { d: `M${r2(x2)} ${r2(y2)}L${at(1, 0.45)}L${at(1, -0.45)}Z`, fill: true }];
}
/** Strokes of a pen as smooth curves. */
export const inkPath = (strokes) => strokes.map((s) => {
  if (s.length < 3) { const [a, b = [a[0] + 0.1, a[1]]] = s; return `M${r2(a[0])} ${r2(a[1])}L${r2(b[0])} ${r2(b[1])}`; }
  let d = `M${r2(s[0][0])} ${r2(s[0][1])}`;
  for (let i = 1; i < s.length - 1; i += 1) d += `Q${r2(s[i][0])} ${r2(s[i][1])} ${r2((s[i][0] + s[i + 1][0]) / 2)} ${r2((s[i][1] + s[i + 1][1]) / 2)}`;
  return `${d}L${r2(s.at(-1)[0])} ${r2(s.at(-1)[1])}`;
}).join('');

/** Watermark, header, footer and page numbers, upright as the page is seen. */
async function drawMarks(page, from, index, total, marks, { L, fontOf, name }) {
  const turn = (((from.turn + from.rot) % 360) + 360) % 360;
  const [x0, y0, w0, h0] = from.crop ?? [0, 0, from.w, from.h];
  const [bx, by, , bh] = from.box;
  const left = bx + x0;
  const low = by + bh - y0 - h0;
  const [W, H] = turn % 180 ? [h0, w0] : [w0, h0];
  const frame = { 0: [1, 0, 0, 1, left, low], 90: [0, 1, -1, 0, left + w0, low], 180: [-1, 0, 0, -1, left + w0, low + h0], 270: [0, -1, 1, 0, left, low + h0] }[turn];
  page.pushOperators(L.pushGraphicsState(), L.concatTransformationMatrix(...frame));
  const { watermark: wm, lines } = marks;
  if (wm?.text) {
    const font = await fontOf('sansBold');
    const unit = font.widthOfTextAtSize(wm.text, 1);
    const size = wm.tile ? (Math.min(W, H) * wm.size) / 100 / Math.max(unit, 2.5) : Math.min((Math.hypot(W, H) * 0.86 * wm.size) / 100 / unit, H * 0.4);
    const a = ((wm.angle ?? 45) * Math.PI) / 180;
    const draw = (x, y) => page.drawText(wm.text, { x: x - (unit * size * Math.cos(a)) / 2 + size * 0.35 * Math.sin(a), y: y - (unit * size * Math.sin(a)) / 2 - size * 0.35 * Math.cos(a), size, font, color: hex(wm.color, L), opacity: wm.opacity / 100, rotate: L.radians(a) });
    if (wm.tile) { const [sx, sy] = [unit * size * 1.15, Math.max(size * 3.2, unit * size * 0.75)]; for (let j = 0, y = sy / 2; y < H + sy / 2; y += sy, j += 1) for (let x = (j % 2 ? 0 : sx / 2); x < W + sx; x += sx) draw(x, y); } else draw(W / 2, H / 2);
  }
  if (lines && !(lines.skipFirst && index === 0)) {
    const font = await fontOf('sans');
    const size = lines.size ?? 10;
    const edge = lines.margin ?? 28;
    const words = { n: index + (lines.start ?? 1), total, name };
    for (const [key, y] of [['head', H - edge], ['foot', edge - size * 0.7]]) for (const [i, text] of (lines[key] ?? []).entries()) {
      if (!text) continue;
      const said = fillMark(text, words);
      const w = font.widthOfTextAtSize(said, size);
      page.drawText(said, { x: i === 0 ? edge : i === 1 ? (W - w) / 2 : W - edge - w, y, size, font, color: hex(lines.color ?? '#444444', L) });
    }
  }
  page.pushOperators(L.popGraphicsState());
}

/** Fills the fields of a form; those the file does not know are left alone. */
function fillForm(doc, values, font, L) {
  const form = doc.getForm();
  for (const [name, value] of Object.entries(values)) {
    const field = form.getFieldMaybe(name);
    if (!field) continue;
    try {
      if (field instanceof L.PDFTextField) { const most = field.getMaxLength(); field.setText(most === undefined ? String(value) : String(value).slice(0, most)); } else if (field instanceof L.PDFCheckBox) { if (value) field.check(); else field.uncheck(); } else if (field instanceof L.PDFDropdown || field instanceof L.PDFOptionList) { if ([].concat(value).join('')) field.select(value); else field.clear(); } else if (field instanceof L.PDFRadioGroup) { if (value) field.select(String(value)); else field.clear(); }
    } catch { /* a value the field does not take */ }
  }
  form.updateFieldAppearances(font);
  return form;
}

/**
 * Answers the bytes of the new PDF. `sources`: id → { bytes, name }; `tools`: { L, fontkit, fontBytes(id),
 * image(id) → { bytes, png }, picture(item) → PNG bytes, rasterize(bytes, [indexes]) → [JPEG bytes] }.
 * `only`: indexes of the pages wanted.
 */
export async function compose(state, sources, tools, { only = null, plain = false, name = '' } = {}) {
  const { L } = tools;
  const pages = only ? only.map((i) => state.pages[i]) : state.pages;
  const used = [...new Set(pages.map((p) => p.src).filter(Boolean))];
  const load = (id) => L.PDFDocument.load(sources.get(id).bytes, { updateMetadata: false, throwOnInvalidObject: false, ignoreEncryption: true });
  const base = used[0] ?? null;
  const doc = base ? await load(base) : await L.PDFDocument.create();
  doc.registerFontkit(tools.fontkit);
  const fonts = new Map();
  const fontOf = (id) => { if (!fonts.has(id)) fonts.set(id, tools.fontBytes(id).then((bytes) => doc.embedFont(bytes, { subset: true }))); return fonts.get(id); };
  const images = new Map();
  const imageOf = (id) => { if (!images.has(id)) images.set(id, tools.image(id).then(({ bytes, png }) => (png ? doc.embedPng(bytes) : doc.embedJpg(bytes)))); return images.get(id); };

  const old = doc.getPages();
  const same = pages.length === old.length && pages.every((p, i) => p.src === base && p.n === i);
  let made = old;
  if (!same) {
    const taken = new Set();
    const wanted = new Map(); // source → [[place, page number]]
    made = Array(pages.length).fill(null);
    pages.forEach((p, i) => {
      if (!p.src) return;
      if (p.src === base && !taken.has(p.n)) { taken.add(p.n); made[i] = old[p.n]; return; }
      if (!wanted.has(p.src)) wanted.set(p.src, []);
      wanted.get(p.src).push([i, p.n]);
    });
    for (const [id, list] of wanted) { const from = await load(id); const copies = await doc.copyPages(from, list.map(([, n]) => n)); list.forEach(([i], k) => { made[i] = copies[k]; }); }
    // What a page has from its place in the old tree goes along with it.
    for (const page of old) for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) { const k = L.PDFName.of(key); if (!page.node.get(k)) { const v = page.node.getInheritableAttribute(k); if (v) page.node.set(k, v); } }
    made = made.map((page, i) => { if (page) return page; const blank = L.PDFPage.create(doc); blank.setSize(pages[i].w, pages[i].h); return blank; });
    // A new list of pages: one level, in the new order.
    const tree = L.PDFPageTree.withContext(doc.context);
    const at = doc.context.register(tree);
    tree.set(L.PDFName.of('Kids'), doc.context.obj(made.map((page) => page.ref)));
    tree.set(L.PDFName.of('Count'), doc.context.obj(made.length));
    for (const page of made) page.node.set(L.PDFName.of('Parent'), at);
    doc.catalog.set(L.PDFName.of('Pages'), at);
  }

  if (!plain && state.dropNotes) for (const page of made) {
    const notes = page.node.Annots();
    if (notes) for (let i = notes.size() - 1; i >= 0; i -= 1) { const kind = String(notes.lookup(i)?.get?.(L.PDFName.of('Subtype'))); if (!['/Widget', '/Link'].includes(kind)) notes.remove(i); }
  }
  const hidden = [];
  for (const [i, p] of pages.entries()) {
    const page = made[i];
    cutPage(page, p, L);
    if (p.covers?.length || p.items?.length) await drawItems(page, p, { L, fontOf, imageOf, picture: tools.picture });
    if (p.items?.some((x) => x.type === 'redact')) hidden.push(i);
    if (plain) continue;
    if (state.marks?.watermark?.text || state.marks?.lines) await drawMarks(page, p, i, pages.length, state.marks, { L, fontOf, name });
    const turn = (((p.turn + p.rot) % 360) + 360) % 360;
    if (page.getRotation().angle !== turn) page.setRotation(L.degrees(turn));
    if (p.crop) { const [x, y, w, h] = p.crop; const [bx, by, , bh] = p.box; page.setCropBox(bx + x, by + bh - y - h, w, h); }
  }
  for (const [link, to] of doc.laterLinks ?? []) { const page = made[Math.min(made.length, to) - 1]; link.set(L.PDFName.of('Dest'), doc.context.obj([page.ref, 'Fit'])); }
  const values = base ? state.forms?.[base] : null;
  if (values && Object.keys(values).length) fillForm(doc, values, await fontOf('sans'), L);
  if (!plain && state.flatten && base) { const form = doc.getForm(); if (form.getFields().length) { if (!values) form.updateFieldAppearances(await fontOf('sans')); form.flatten(); } }
  const { meta } = state;
  if (meta) {
    if (meta.title !== undefined) doc.setTitle(meta.title);
    if (meta.author !== undefined) doc.setAuthor(meta.author);
    if (meta.subject !== undefined) doc.setSubject(meta.subject);
    if (meta.keywords !== undefined) doc.setKeywords([meta.keywords]);
  }
  doc.setModificationDate(new Date());
  await doc.flush();
  sweep(doc, L);
  const bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  return hidden.length && !plain ? blacken(bytes, hidden, tools) : bytes;
}

/** Pages with something blacked out become pictures of themselves: nothing under the black stays in the file. */
async function blacken(bytes, indexes, { L, rasterize }) {
  const doc = await L.PDFDocument.load(bytes, { updateMetadata: false });
  const pictures = await rasterize(bytes, indexes);
  for (const [k, i] of indexes.entries()) {
    const page = doc.getPage(i);
    const { width, height } = page.getCropBox();
    const turn = page.getRotation().angle;
    const image = await doc.embedJpg(pictures[k]);
    for (const key of ['Contents', 'Annots', 'Thumb', 'PieceInfo', 'Metadata']) page.node.delete(L.PDFName.of(key));
    page.node.set(L.PDFName.of('Resources'), doc.context.obj({}));
    // The picture shows the page as it is seen: turned already.
    const [w, h] = turn % 180 ? [height, width] : [width, height];
    page.setMediaBox(0, 0, w, h);
    page.setCropBox(0, 0, w, h);
    page.setRotation(L.degrees(0));
    page.drawImage(image, { x: 0, y: 0, width: w, height: h });
  }
  await doc.flush();
  sweep(doc, L);
  return doc.save({ useObjectStreams: true });
}
