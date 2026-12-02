// package designfile — font embedding (File › Options › Embed fonts in the file).
// * TrueType files of the fonts the deck uses are found locally (desktop: the system font files via
//   extras_font_files; web: Local Font Access when the user allows it) and embedded only when the
//   font's OS/2 fsType allows it (not Restricted License, not bitmap-only).
// * PPTX: ppt/fonts/fontN.fntdata (Embedded OpenType, uncompressed — the form PPTX readers expect),
//   p:embeddedFontLst + p:presentation embedTrueTypeFonts="1", the font relationships and the
//   application/x-fontdata content type.
// * .spch: doc.embeddedFonts = [{ family, style, media }] with the TrueType bytes as media; the page
//   registers them with FontFace when the document opens.
// Parsing / packaging is DOM-free.

const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const u32 = (b, o) => ((b[o] << 24) >>> 0) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
const tag = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

/** Table directory of a TrueType / OpenType font (not a collection). */
export function fontTables(b) {
  if (b.length < 12) throw new Error('not a font file');
  const v = tag(b, 0);
  if (v === 'ttcf') throw new Error('font collections (.ttc) cannot be embedded');
  const n = u16(b, 4);
  const t = {};
  for (let i = 0; i < n; i++) { const o = 12 + i * 16; t[tag(b, o)] = { off: u32(b, o + 8), len: u32(b, o + 12) }; }
  return { version: v, tables: t };
}
function nameOf(b, nt, id) {
  const base = nt.off, count = u16(b, base + 2), strOff = base + u16(b, base + 4);
  let best = null;
  for (let i = 0; i < count; i++) {
    const r = base + 6 + i * 12;
    const pid = u16(b, r), eid = u16(b, r + 2), lid = u16(b, r + 4), nid = u16(b, r + 6), len = u16(b, r + 8), off = u16(b, r + 10);
    if (nid !== id) continue;
    let s = '';
    if (pid === 3 || pid === 0) { for (let k = 0; k < len; k += 2) s += String.fromCharCode(u16(b, strOff + off + k)); } else if (pid === 1) { for (let k = 0; k < len; k++) s += String.fromCharCode(b[strOff + off + k]); } else continue;
    const score = (pid === 3 ? 4 : pid === 0 ? 2 : 1) + (lid === 0x409 ? 1 : 0);
    if (!best || score > best.score) best = { s, score };
    void eid;
  }
  return best?.s || '';
}
/** What the embedding needs from a font file. */
export function fontInfo(b) {
  const { version, tables } = fontTables(b);
  const os2 = tables['OS/2'], head = tables.head, name = tables.name;
  const fsType = os2 ? u16(b, os2.off + 8) : 0;
  const fsSelection = os2 ? u16(b, os2.off + 62) : 0;
  const info = {
    trueType: !!tables.glyf && version !== 'OTTO',
    fsType,
    weight: os2 ? u16(b, os2.off + 4) : 400,
    italic: !!(fsSelection & 1),
    bold: !!(fsSelection & 0x20),
    panose: os2 ? b.slice(os2.off + 32, os2.off + 42) : new Uint8Array(10),
    unicodeRange: os2 ? [0, 1, 2, 3].map((i) => u32(b, os2.off + 42 + i * 4)) : [0, 0, 0, 0],
    codePageRange: os2 && u16(b, os2.off) >= 1 ? [u32(b, os2.off + 78), u32(b, os2.off + 82)] : [0, 0],
    checkSumAdjustment: head ? u32(b, head.off + 8) : 0,
    family: name ? nameOf(b, name, 1) : '',
    subfamily: name ? nameOf(b, name, 2) : '',
    fullName: name ? nameOf(b, name, 4) : '',
    versionName: name ? nameOf(b, name, 5) : '',
  };
  info.style = info.bold && info.italic ? 'boldItalic' : info.bold ? 'bold' : info.italic ? 'italic' : 'regular';
  return info;
}
/** OS/2 fsType: may the font be embedded in a document? (Restricted License and bitmap-only: no.) */
export function embeddingAllowed(fsType) {
  if ((fsType & 0x000f) === 0x0002) return false;
  if (fsType & 0x0200) return false;
  return true;
}
export function permissionName(fsType) {
  if ((fsType & 0x000f) === 0x0002) return 'restricted';
  if (fsType & 0x0008) return 'editable';
  if (fsType & 0x0004) return 'previewAndPrint';
  return 'installable';
}

/** Embedded OpenType around a TrueType file: version 0x00020002 (the header PPTX writers use in
 *  .fntdata), no MicroType Express compression, no XOR. */
export function toEot(ttf, info = fontInfo(ttf)) {
  const str = (s) => { const out = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { out[i * 2] = s.charCodeAt(i) & 255; out[i * 2 + 1] = s.charCodeAt(i) >> 8; } return out; };
  const fam = str(info.family), sty = str(info.subfamily), ver = str(info.versionName), full = str(info.fullName);
  const head = 82;
  const size = head + (2 + fam.length) + 2 + (2 + sty.length) + 2 + (2 + ver.length) + 2 + (2 + full.length) + 2 + 2 + 20 + ttf.length;   // names with their paddings, RootStringSize, the 2.2 fields
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, size, true); dv.setUint32(4, ttf.length, true); dv.setUint32(8, 0x00020002, true); dv.setUint32(12, 0, true);
  out.set(info.panose.subarray(0, 10), 16);
  out[26] = 1; out[27] = info.italic ? 1 : 0;
  dv.setUint32(28, info.weight, true); dv.setUint16(32, info.fsType, true); dv.setUint16(34, 0x504c, true);
  info.unicodeRange.forEach((v, i) => dv.setUint32(36 + i * 4, v, true));
  dv.setUint32(52, info.codePageRange[0], true); dv.setUint32(56, info.codePageRange[1], true);
  dv.setUint32(60, info.checkSumAdjustment, true);
  // 64..79 reserved, 80 padding1
  let o = 82;
  const put = (bytes) => { dv.setUint16(o, bytes.length, true); o += 2; out.set(bytes, o); o += bytes.length; };
  put(fam); o += 2; put(sty); o += 2; put(ver); o += 2; put(full); o += 2;
  dv.setUint16(o, 0, true); o += 2;   // RootStringSize (no root string)
  // version 2.2: RootStringCheckSum, EUDCCodePage, Padding6, SignatureSize (0), EUDCFlags, EUDCFontSize (0)
  o += 4; dv.setUint32(o, 0, true); o += 4; o += 2; dv.setUint16(o, 0, true); o += 2; dv.setUint32(o, 0, true); o += 4; dv.setUint32(o, 0, true); o += 4;
  out.set(ttf, o);
  return out;
}
/** TrueType bytes back out of an EOT (tests / round trip). */
export function fromEot(eot) {
  const dv = new DataView(eot.buffer, eot.byteOffset, eot.byteLength);
  const fontLen = dv.getUint32(4, true);
  return eot.slice(eot.length - fontLen);
}

const FONT_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/font';
const SLOT_ORDER = ['regular', 'bold', 'italic', 'boldItalic'];
/**
 * Adds embedded fonts to a .pptx (rewriteZip from thmx.js does the ZIP work).
 * fonts: [{ family, style, ttf }] → Promise<bytes>.
 */
export async function embedFontsInPptx(pptx, fonts, rewriteZip) {
  if (!fonts.length) return pptx;
  const byFamily = new Map();
  for (const f of fonts) { if (!byFamily.has(f.family)) byFamily.set(f.family, {}); byFamily.get(f.family)[f.style] ||= f; }
  const add = [];
  const rels = [];
  let n = 0;
  const lst = [];
  for (const [family, styles] of byFamily) {
    let entry = `<p:embeddedFont><p:font typeface="${family.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}" pitchFamily="34" charset="0"/>`;
    for (const st of SLOT_ORDER) {
      const f = styles[st];
      if (!f) continue;
      n++;
      const rid = `rIdDfFont${n}`;
      add.push({ name: `ppt/fonts/font${n}.fntdata`, data: toEot(f.ttf), store: false });
      rels.push(`<Relationship Id="${rid}" Type="${FONT_REL}" Target="fonts/font${n}.fntdata"/>`);
      entry += `<p:${st} r:id="${rid}"/>`;
    }
    lst.push(`${entry}</p:embeddedFont>`);
  }
  const dec = new TextDecoder(), enc = new TextEncoder();
  return rewriteZip(pptx, (name, data) => {
    if (name === '[Content_Types].xml') {
      let x = dec.decode(data);
      if (!/Extension="fntdata"/.test(x)) x = x.replace(/<Types\b[^>]*>/, (m) => `${m}<Default Extension="fntdata" ContentType="application/x-fontdata"/>`);
      return enc.encode(x);
    }
    if (name === 'ppt/_rels/presentation.xml.rels') return enc.encode(dec.decode(data).replace('</Relationships>', `${rels.join('')}</Relationships>`));
    if (name === 'ppt/presentation.xml') {
      let x = dec.decode(data).replace(/<p:embeddedFontLst>[\s\S]*?<\/p:embeddedFontLst>/, '');
      x = x.replace(/<p:presentation\b([^>]*)>/, (m, a) => `<p:presentation${a.replace(/\sembedTrueTypeFonts="[^"]*"/, '')} embedTrueTypeFonts="1">`);
      const block = `<p:embeddedFontLst>${lst.join('')}</p:embeddedFontLst>`;
      const before = ['<p:custShowLst', '<p:photoAlbum', '<p:custDataLst', '<p:kinsoku', '<p:defaultTextStyle', '<p:modifyVerifier', '<p:extLst', '</p:presentation>'];
      for (const b of before) { const i = x.indexOf(b); if (i >= 0) { x = x.slice(0, i) + block + x.slice(i); break; } }
      return enc.encode(x);
    }
    return undefined;
  }, add);
}

/** Font families a deck uses (theme fonts + run / table / equation fonts), first face of each stack. */
export function fontsUsed(doc) {
  const set = new Set();
  const first = (f) => String(f || '').split(',')[0].trim().replace(/^["']|["']$/g, '');
  const add = (f) => { const n = first(f); if (n && !n.startsWith('theme:') && !/^(sans-serif|serif|monospace|cursive)$/i.test(n)) set.add(n); };
  for (const th of [doc.theme, ...(doc.masters || []).map((m) => m.theme).filter(Boolean)]) {
    add(th.fonts?.heading); add(th.fonts?.body);
    if (th.fonts?.latinHeading) add(th.fonts.latinHeading);
    if (th.fonts?.latinBody) add(th.fonts.latinBody);
  }
  const walk = (list) => { for (const e of list || []) {
    for (const tb of [e.text, ...(e.rows || []).flatMap((r) => r.cells.map((c) => c.text))]) for (const p of tb?.paragraphs || []) for (const r of p.runs || []) add(r.font);
    if (e.children) walk(e.children);
  } };
  for (const s of doc.slides) walk(s.elements);
  for (const m of doc.masters || []) { walk(m.elements); for (const l of m.layouts || []) walk(l.elements); }
  return [...set];
}
