// MOBI 6: a Palm database of PalmDOC-compressed HTML, then the pictures.
// Links are byte positions in the uncompressed text, so the text is put
// together first and its links filled in afterwards.
import { pictureFor } from './pictures.js';
import { writeMarkup, escapeXml, usedPictures } from './markup.js';
import { joinBytes } from './html.js';
import { checkCancelled } from './model.js';

const ACCEPT = new Set(['image/jpeg', 'image/gif']);
const RECORD = 4096;
const NONE = 0xffffffff;

/** PalmDOC LZ77 — the inverse of palmDocDecompress in ../ebook/mobi.js. */
export function palmDocCompress(input) {
  const out = [];
  const last = new Map();            // three bytes → where they were last seen
  const prior = new Int32Array(input.length).fill(-1);
  const key = (i) => (input[i] << 16) | (input[i + 1] << 8) | input[i + 2];
  const note = (i) => {
    if (i + 2 >= input.length) return;
    const k = key(i);
    prior[i] = last.has(k) ? last.get(k) : -1;
    last.set(k, i);
  };
  let i = 0;
  while (i < input.length) {
    let best = 0;
    let from = 0;
    if (i + 2 < input.length) {
      let at = last.has(key(i)) ? last.get(key(i)) : -1;
      for (let tries = 0; at >= 0 && i - at <= 2047 && tries < 32 && best < 10; tries += 1) {
        let n = 3;
        while (n < 10 && i + n < input.length && input[at + n] === input[i + n]) n += 1;
        if (n > best) { best = n; from = at; }
        at = prior[at];
      }
    }
    if (best >= 3) {
      const pair = 0x8000 | ((i - from) << 3) | (best - 3);
      out.push(pair >> 8, pair & 0xff);
      for (let k = 0; k < best; k += 1) note(i + k);
      i += best;
      continue;
    }
    const b = input[i];
    if (b === 0x20 && input[i + 1] >= 0x40 && input[i + 1] <= 0x7f) {
      out.push(input[i + 1] ^ 0x80);
      note(i); note(i + 1);
      i += 2;
    } else if (b === 0 || (b >= 0x09 && b <= 0x7f)) {
      out.push(b);
      note(i);
      i += 1;
    } else {
      // Bytes that mean something else in the packed stream go in runs of 1–8.
      let n = 1;
      while (n < 8 && i + n < input.length && input[i + n] >= 0x80) n += 1;
      out.push(n);
      for (let k = 0; k < n; k += 1) { out.push(input[i + k]); note(i + k); }
      i += n;
    }
  }
  return Uint8Array.from(out);
}

function ascii(s) { return Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff); }
function u32(...values) {
  const b = new Uint8Array(values.length * 4);
  const v = new DataView(b.buffer);
  values.forEach((n, i) => v.setUint32(i * 4, n >>> 0));
  return b;
}

/** The text, with every link's ten digits filled in. */
function assemble(tokens) {
  const encoder = new TextEncoder();
  const parts = [];
  const places = new Map();
  const links = [];
  let length = 0;
  for (const t of tokens) {
    if (typeof t === 'string') {
      const b = encoder.encode(t);
      parts.push(b);
      length += b.length;
    } else if (t.place) {
      if (!places.has(t.place)) places.set(t.place, length);
    } else {
      links.push({ at: length, to: t.to });
      parts.push(new Uint8Array(10).fill(0x30));
      length += 10;
    }
  }
  const text = joinBytes(parts);
  for (const l of links) {
    const where = l.to.map((p) => places.get(p)).find((n) => n != null) ?? 0;
    text.set(ascii(String(where).padStart(10, '0')), l.at);
  }
  return text;
}

function exthBlock(entries) {
  const body = joinBytes(entries.map(([type, value]) => joinBytes([u32(type, value.length + 8), value])));
  const length = 12 + body.length;
  return joinBytes([ascii('EXTH'), u32(length, entries.length), body, new Uint8Array((4 - (length % 4)) % 4)]);
}

function writeTokens(model, recindex, contentsTitle) {
  const { chapters, toc } = model;
  const placesOf = (to) => [to.anchor && `${to.chapter}#${to.anchor}`, `${to.chapter}`].filter(Boolean);
  const tokens = [];
  const contents = toc.length > 1;
  tokens.push('<html><head><guide>');
  if (contents) tokens.push(`<reference type="toc" title="${escapeXml(contentsTitle)}" filepos=`, { to: ['toc'] }, '/>');
  tokens.push('<reference type="text" title="Start" filepos=', { to: ['0'] }, '/></guide></head><body>');
  chapters.forEach((c, i) => {
    if (i) tokens.push('<mbp:pagebreak/>');
    tokens.push({ place: `${i}` });
    const markup = writeMarkup(c.root, {
      mobi: true,
      src: (n) => (recindex.has(n) ? ` recindex="${String(recindex.get(n)).padStart(5, '0')}"` : ''),
    });
    for (const t of markup) {
      if (typeof t === 'string') tokens.push(t);
      else if ('section' in t) tokens.push({ to: placesOf(model.target(t.section, t.anchor) || { chapter: i }) });
      else tokens.push({ place: `${i}#${t.anchor}` });
    }
  });
  if (contents) {
    tokens.push('<mbp:pagebreak/>', { place: 'toc' }, `<h2>${escapeXml(contentsTitle)}</h2>`);
    const walk = (list, depth) => list.forEach((e) => {
      tokens.push('<p><a filepos=', { to: placesOf(e) }, `>${' '.repeat(depth * 4)}${escapeXml(e.title)}</a></p>`);
      walk(e.children, depth + 1);
    });
    walk(toc, 0);
  }
  tokens.push('</body></html>');
  return tokens;
}

export async function writeMobi(model, { labels = {}, signal } = {}) {
  const { meta } = model;

  // ── Pictures: numbered from 1 in the order they are stored ──
  const images = [];
  const recindex = new Map();
  const wanted = [...usedPictures(model)];
  if (model.cover >= 0 && !wanted.includes(model.cover)) wanted.unshift(model.cover);
  for (const n of wanted) {
    checkCancelled(signal);
    // eslint-disable-next-line no-await-in-loop
    const pic = await pictureFor(model.resources[n], ACCEPT, { upright: true, quality: 0.85 });
    if (pic) recindex.set(n, images.push(pic.bytes));
  }

  // ── Text ──
  const text = assemble(writeTokens(model, recindex, labels.contents || 'Contents'));
  const textRecords = [];
  for (let at = 0; at < text.length; at += RECORD) {
    if (at % (RECORD * 64) === 0) checkCancelled(signal);
    const end = Math.min(at + RECORD, text.length);
    // A character cut in two by the record's end is finished after the
    // compressed data, with a count, so a record can be read on its own.
    let over = end;
    while (over < text.length && (text[over] & 0xc0) === 0x80) over += 1;
    textRecords.push(joinBytes([palmDocCompress(text.subarray(at, end)), text.subarray(end, over), Uint8Array.of(over - end)]));
  }

  // ── Record 0: the headers, the catalogue data (EXTH) and the title ──
  const firstImage = 1 + textRecords.length;
  const flis = firstImage + images.length;
  if (flis + 3 > 0xffff) throw new Error('This book is too large for a MOBI file. Export it as EPUB instead.');
  const encoder = new TextEncoder();
  const title = encoder.encode(meta.title);
  const entries = [
    [100, meta.author], [101, meta.publisher], [103, meta.description], [105, meta.subject], [106, meta.date],
    [503, meta.title], [524, model.language],
  ].filter(([, value]) => value).map(([type, value]) => [type, encoder.encode(value)]);
  if (recindex.has(model.cover)) {
    const cover = u32(recindex.get(model.cover) - 1);
    entries.push([201, cover], [202, cover]);
  }
  const exth = exthBlock(entries);

  const HEADER = 232;
  const head = new Uint8Array(16 + HEADER);
  const v = new DataView(head.buffer);
  v.setUint16(0, 2);                           // PalmDOC compression
  v.setUint32(4, text.length);
  v.setUint16(8, textRecords.length);
  v.setUint16(10, RECORD);
  head.set(ascii('MOBI'), 16);
  v.setUint32(20, HEADER);
  v.setUint32(24, 2);                          // a book
  v.setUint32(28, 65001);                      // UTF-8
  v.setUint32(32, crypto.getRandomValues(new Uint32Array(1))[0]);
  v.setUint32(36, 6);                          // file version
  for (let at = 40; at < 80; at += 4) v.setUint32(at, NONE);   // no index tables
  v.setUint32(80, firstImage);                 // first record that is not text
  v.setUint32(84, head.length + exth.length);
  v.setUint32(88, title.length);
  const locales = { ko: 18, ja: 17, zh: 4, en: 9, de: 7, fr: 12, es: 10, it: 16, ru: 25 };
  v.setUint32(92, locales[model.language.slice(0, 2).toLowerCase()] || 9);
  v.setUint32(104, 6);                         // oldest reader version
  v.setUint32(108, firstImage);
  v.setUint32(128, 0x50);                      // EXTH present
  v.setUint32(164, NONE);
  v.setUint32(168, NONE);                      // no DRM
  v.setUint16(192, 1);
  v.setUint16(194, flis - 1);
  v.setUint32(196, 1);
  v.setUint32(200, flis + 1);                  // FCIS
  v.setUint32(204, 1);
  v.setUint32(208, flis);
  v.setUint32(212, 1);
  v.setUint32(224, NONE);
  v.setUint32(232, NONE);
  v.setUint32(236, NONE);
  v.setUint32(240, 1);                         // each text record ends with the cut character
  v.setUint32(244, NONE);
  const record0 = joinBytes([head, exth, title, new Uint8Array(2 + ((4 - ((title.length + 2) % 4)) % 4))]);

  const records = [
    record0, ...textRecords, ...images,
    joinBytes([ascii('FLIS'), u32(8, 0x00410000, 0, NONE, 0x00010003, 3, 1, NONE)]),
    joinBytes([ascii('FCIS'), u32(20, 16, 1, 0, text.length, 0, 32, 8, 0x00010001, 0)]),
    Uint8Array.of(0xe9, 0x8e, 0x0d, 0x0a),
  ];

  // ── The Palm database around them ──
  const db = new Uint8Array(78 + records.length * 8 + 2);
  const d = new DataView(db.buffer);
  const name = meta.title.normalize('NFKD').replace(/[^\x21-\x7e]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 31) || 'Book';
  db.set(ascii(name), 0);
  const now = (Math.floor(Date.now() / 1000) + 2082844800) >>> 0;   // Palm counts from 1904
  d.setUint32(36, now);
  d.setUint32(40, now);
  db.set(ascii('BOOKMOBI'), 60);
  d.setUint32(68, records.length * 2 - 1);
  d.setUint16(76, records.length);
  let at = db.length;
  records.forEach((r, i) => {
    d.setUint32(78 + i * 8, at);
    d.setUint32(82 + i * 8, i * 2);
    at += r.length;
  });
  return joinBytes([db, ...records]);
}
