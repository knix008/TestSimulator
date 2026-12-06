// Glyph outlines of text from a font file, for writers that draw text as vector paths (the drawing page's PDF with
// Korean and other non-Latin text). The font file is read with opentype.js (already used for sketch and SCAD text):
// TrueType (glyf / loca / cmap / hmtx) and CFF outlines. A font collection (.ttc, the usual form of system CJK fonts)
// is opened at one of its fonts by moving that font's table directory to the front (table offsets in a collection
// are from the start of the file, so the tables stay where they are).
//
// outlineText(font, text, size) → { commands, advance }: commands in text space — millimetres (or whatever unit
// `size` is in), x right, y down, the baseline's start at (0, 0) — as opentype.js gives them (M L Q C Z).
import * as ot from 'opentype.js';

const parseFont = ot.parse ?? ot.default?.parse;

const u32 = (v, o) => v.getUint32(o, false);

/** True when the bytes are a font collection ('ttcf'). */
export const isCollection = (bytes) => bytes.length >= 12 && String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'ttcf';

/** The number of fonts in a collection (1 for a single font). */
export function fontCount(bytes) {
  if (!isCollection(bytes)) return 1;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, false);
}

/**
 * The bytes of font `index` of a collection as a single font file (a copy whose start is that font's table
 * directory; the tables keep their offsets). A single font comes back as it is.
 */
export function collectionFont(bytes, index = 0) {
  if (!isCollection(bytes)) return bytes;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = u32(v, 8);
  if (index < 0 || index >= count) throw new Error(`font ${index} of ${count} in the collection`);
  const dir = u32(v, 12 + 4 * index);
  const tables = v.getUint16(dir + 4, false);
  const size = 12 + 16 * tables;
  // The directory must not land on table data: tables of a collection follow all the directories.
  let first = Infinity;
  for (let i = 0; i < tables; i++) first = Math.min(first, u32(v, dir + 12 + 16 * i + 8));
  if (first < size) throw new Error('the collection has table data where the directory goes');
  const out = new Uint8Array(bytes.length);
  out.set(bytes);
  out.set(bytes.subarray(dir, dir + size), 0);
  return out;
}

/** A parsed font (opentype.js Font) from font file bytes (TTF, OTF, WOFF, or one font of a TTC). */
export function loadOutlineFont(bytes, { index = 0 } = {}) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const single = collectionFont(u8, index);
  const buf = single.buffer.slice(single.byteOffset, single.byteOffset + single.byteLength);
  const font = parseFont(buf);
  if (!font?.unitsPerEm) throw new Error('not a font');
  return font;
}

/** True when the font has a glyph for every character of the text (spaces aside). */
export function covers(font, text) {
  for (const ch of String(text)) {
    if (/\s/.test(ch)) continue;
    const g = font.charToGlyph(ch);
    if (!g || g.index === 0) return false;
  }
  return true;
}

/** The outline of a line of text: { commands, advance } (see the file comment). */
export function outlineText(font, text, size) {
  const s = String(text ?? '');
  const path = font.getPath(s, 0, 0, size, { kerning: true });
  const commands = path.commands.map((c) => ({ ...c }));
  const advance = font.getAdvanceWidth(s, size, { kerning: true });
  return { commands, advance };
}

/** An outline function for the PDF writer (techdraw-compose pagePdf's `outline` option). */
export const outlineWith = (font) => (text, size) => outlineText(font, text, size);

/** Family names of system fonts with Hangul, tried in order (Windows, macOS, Linux). */
export const HANGUL_FAMILIES = ['Malgun Gothic', '맑은 고딕', 'Apple SD Gothic Neo', 'AppleSDGothicNeo', 'Noto Sans CJK KR', 'Noto Sans KR', 'Source Han Sans KR', 'NanumGothic', 'Nanum Gothic', 'UnDotum', 'Gulim', '굴림', 'Noto Sans CJK JP', 'Noto Sans CJK SC'];

/**
 * Splits what the desktop backend's system_font_file command returns: 4 bytes (the font's index in its file, little
 * endian) followed by the file → { bytes, index }.
 */
export function splitFontReply(data) {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (u8.length < 16) throw new Error('no font');
  const index = new DataView(u8.buffer, u8.byteOffset, 4).getUint32(0, true);
  return { bytes: u8.subarray(4), index };
}
