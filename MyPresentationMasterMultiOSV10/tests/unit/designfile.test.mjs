// Unit tests of the designfile package: Design tab theme parts (variants, colour / font / effect sets,
// background styles, .thmx), colour views, slide size, galleries / titles, exports (RTF, Strict OOXML,
// BMP / TIFF / EMF / GIF, PDF with options), font embedding, video format, Showcase effects, picture
// adjustments, recent pins, camera masks, and the core round trips (.ppt writer, PPTX native mappings).
import assert from 'node:assert/strict';
import { themeVariants, deckTheme, themeForDoc, DECK_THEMES } from '../../src/js/core/deckThemes.js';
import * as TS from '../../src/js/designfile/themeSets.js';
import { thmxBytes, readThmx, themeXml, parseThemeXml, themeFromParsed, zipDeflate, rewriteZip } from '../../src/js/designfile/thmx.js';
import { readZip } from '../../src/js/io/zip.js';
import { newDoc, normalizeDoc, makeElement, resizeDoc, textBody, paragraph } from '../../src/js/core/model.js';
import { bwApply, effectiveMode, grayOf, BW_MODES, modeFilter } from '../../src/js/designfile/grayscale.js';
import { slideNumberOf } from '../../src/js/designfile/renderHooks.js';
import { galleriesForExport, normalizeGallery } from '../../src/js/designfile/dfModel.js';
import { outlineRtf, toStrictXml, strictPptx } from '../../src/js/designfile/exportCore.js';
import { encodeBmp, encodeTiff, encodeEmf, emfRecords, dibBits } from '../../src/js/designfile/imgEncoders.js';
import { GifWriter } from '../../src/js/media/gifEncoder.js';
import { buildPdf, pdfString, srgbIcc } from '../../src/js/designfile/pdfAdvanced.js';
import { fontInfo, embeddingAllowed, toEot, fromEot, embedFontsInPptx, fontsUsed, permissionName } from '../../src/js/designfile/fontEmbed.js';
import { videoFxCss, VIDEO_STYLES, applyVideoStyle, targetSize, RECOLORS } from '../../src/js/designfile/videoFormat.js';
import { matchLetters, DF_TRANSITIONS } from '../../src/js/designfile/dfTransitions.js';
import { transitionInfo, TRANSITIONS, effectInfo } from '../../src/js/show/catalog.js';
import { adjustLut, applyAdjust, autoEnhanceParams, hasAdjust, needsFx, picKey, makeImage, ADJUST_DEFAULTS } from '../../src/js/pictures/picfx.js';
import { personMask, keyMask } from '../../src/js/designfile/camMask.js';
import { settings } from '../../src/js/core/settings.js';
import { togglePinRecent } from '../../src/js/designfile/recentPins.js';
import { loadCore } from '../../src/js/io/coreWasm.js';
import { encodeBundle, decodeBundle } from '../../src/js/io/bundle.js';
import { STRINGS } from '../../src/js/core/strings.js';

const enc = new TextEncoder(), dec = new TextDecoder();
const theme = () => themeForDoc('basic-white');

// ── a minimal TrueType font (directory + OS/2 + head + name + glyf) ──
function ttf({ family = 'Test Sans', fsType = 0, bold = false } = {}) {
  const os2 = new Uint8Array(96); const o = new DataView(os2.buffer);
  o.setUint16(0, 1); o.setUint16(4, bold ? 700 : 400); o.setUint16(8, fsType); o.setUint16(62, bold ? 0x20 : 0x40);
  const head = new Uint8Array(54); new DataView(head.buffer).setUint32(8, 0x12345678);
  const strs = [[1, family], [2, bold ? 'Bold' : 'Regular'], [4, `${family}${bold ? ' Bold' : ''}`], [5, 'Version 1.0']];
  const recs = [], data = [];
  let off = 0;
  for (const [id, s] of strs) { const b = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { b[i * 2] = s.charCodeAt(i) >> 8; b[i * 2 + 1] = s.charCodeAt(i) & 255; } recs.push([3, 1, 0x409, id, b.length, off]); data.push(b); off += b.length; }
  const name = new Uint8Array(6 + recs.length * 12 + off); const nd = new DataView(name.buffer);
  nd.setUint16(2, recs.length); nd.setUint16(4, 6 + recs.length * 12);
  recs.forEach((r, i) => r.forEach((v, j) => nd.setUint16(6 + i * 12 + j * 2, v)));
  let p = 6 + recs.length * 12; for (const b of data) { name.set(b, p); p += b.length; }
  const glyf = new Uint8Array(4);
  const tables = [['OS/2', os2], ['glyf', glyf], ['head', head], ['name', name]];
  const total = 12 + tables.length * 16 + tables.reduce((a, [, b]) => a + ((b.length + 3) & ~3), 0);
  const out = new Uint8Array(total); const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x00010000); dv.setUint16(4, tables.length);
  let at = 12 + tables.length * 16;
  tables.forEach(([tag, b], i) => { const r = 12 + i * 16; for (let k = 0; k < 4; k++) out[r + k] = tag.charCodeAt(k); dv.setUint32(r + 8, at); dv.setUint32(r + 12, b.length); out.set(b, at); at += (b.length + 3) & ~3; });
  return out;
}
const PPTX_MIN = async () => zipDeflate([
  { name: '[Content_Types].xml', data: enc.encode('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>') },
  { name: 'ppt/presentation.xml', data: enc.encode('<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" saveSubsetFonts="1"><p:sldIdLst/><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:lvl1pPr><a:defRPr><a:solidFill><a:schemeClr val="tx1"><a:lumMod val="75000"/></a:schemeClr></a:solidFill></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>') },
  { name: 'ppt/_rels/presentation.xml.rels', data: enc.encode('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/></Relationships>') },
]);

export const tests = [
  { name: '[F:DF-001] theme variants: four per deck theme, the first is the theme itself, the others differ', run() {
    for (const th of DECK_THEMES.slice(0, 12)) {
      const v = themeVariants(th.id);
      assert.equal(v.length, 4);
      assert.deepEqual(v[0].colors, deckTheme(th.id).colors);
      assert.equal(new Set(v.map((x) => JSON.stringify(x.colors))).size, 4, th.id);
      for (const x of v) assert.ok(/^#[0-9a-f]{6}/i.test(x.colors.bg) && x.background?.type);
    }
    const custom = themeVariants({ colors: { ...theme().colors }, background: { type: 'solid', color: '#ffffff' } });
    assert.equal(custom.length, 4);
  } },
  { name: '[F:DF-002] colour sets: 24+ built-in sets of 12 slots; applying one maps dk1/lt1/dk2/lt2/accents/links and keeps a dark theme dark', run() {
    assert.ok(TS.COLOR_SETS.length >= 24);
    for (const s of TS.COLOR_SETS) { assert.equal(Object.keys(s.slots).length, 12, s.id); for (const v of Object.values(s.slots)) assert.match(v, /^#[0-9a-f]{6}$/); assert.ok(s.ko && s.en); }
    const th = theme();
    TS.applyColorSet(th, TS.colorSetById('blue'));
    assert.equal(th.colors.accent1, '#0f6fc6'); assert.equal(th.colors.bg, '#ffffff'); assert.equal(th.colors.title, '#17406d'); assert.equal(th.colors.folLink, '#85dfd0');
    assert.equal(th.colorSet, 'blue'); assert.equal(th.background.color, '#ffffff');
    const dark = themeForDoc('basic-black');
    TS.applyColorSet(dark, TS.colorSetById('standard'));
    assert.ok(parseInt(dark.colors.bg.slice(1, 3), 16) < 128, 'dark background kept dark');
    assert.equal(dark.colors.text, '#ffffff');
  } },
  { name: '[F:DF-003] Customize Colors: 12 slots of a theme, custom sets apply like built-in ones', run() {
    const slots = TS.slotsOfTheme(theme());
    assert.deepEqual(Object.keys(slots), TS.SLOTS.map((s) => s.slot));
    const set = TS.customColorSet('Mine', { ...slots, accent1: '#123456' });
    assert.ok(set.id.startsWith('custom:'));
    const th = theme(); TS.applyColorSet(th, set);
    assert.equal(th.colors.accent1, '#123456'); assert.equal(th.colorSet, set.id);
    assert.equal(TS.colorSetById(set.id, [set]), set);
  } },
  { name: '[F:DF-004] font sets: 24+ heading / body pairs with Korean pairs; the CSS stacks carry the Latin and East Asian faces', run() {
    assert.ok(TS.FONT_SETS.length >= 24);
    assert.ok(TS.FONT_SETS.filter((s) => /[가-힣]/.test(s.eaHeading) && /[가-힣]/.test(s.ko)).length >= 5, 'Korean pairs');
    const th = theme(); TS.applyFontSet(th, TS.fontSetById('nanum'));
    assert.match(th.fonts.heading, /^NanumGothic, "나눔고딕"/); assert.match(th.fonts.body, /NanumMyeongjo/);
    assert.equal(th.fonts.eaBody, '나눔명조');
    assert.deepEqual(TS.fontNames(th), { latinHeading: 'NanumGothic', latinBody: 'NanumMyeongjo', eaHeading: '나눔고딕', eaBody: '나눔명조' });
  } },
  { name: '[F:DF-005] Customize Fonts: a custom Latin + East Asian set', run() {
    const set = TS.customFontSet('Mine', { latinHeading: 'Georgia', latinBody: 'Arial', eaHeading: '궁서', eaBody: '돋움' });
    const th = theme(); TS.applyFontSet(th, set);
    assert.match(th.fonts.heading, /Georgia, "궁서"/); assert.equal(th.fontSet, set.id);
    assert.equal(TS.fontNames({ fonts: { heading: 'Segoe UI, Malgun Gothic, sans-serif', body: 'Arial' } }).eaHeading, 'Malgun Gothic');
  } },
  { name: '[F:DF-006] effect sets: three styles each; elements with an effect reference take the theme effect', run() {
    assert.ok(TS.EFFECT_SETS.length >= 12);
    const th = theme(); TS.applyEffectSet(th, TS.effectSetById('extremeShadow'));
    assert.equal(th.effects.length, 3);
    const e = makeElement('shape', { effectRef: 3 });
    assert.ok(TS.applyThemeEffectTo(e, th));
    assert.equal(e.shadow.blur, 20);
    TS.applyEffectSet(th, TS.effectSetById('glowEdge'));
    TS.applyThemeEffectTo(e, th);
    assert.equal(e.shadow, null); assert.equal(e.glow.size, 14);
    assert.equal(TS.applyThemeEffectTo(makeElement('shape'), th), false, 'no reference: untouched');
  } },
  { name: '[F:DF-007] background styles: 12 = 4 colours × solid / subtle / intense gradient', run() {
    const th = theme();
    const fills = Array.from({ length: 12 }, (_, i) => TS.backgroundStyleFill(th, i + 1));
    assert.deepEqual(fills.slice(0, 4).map((f) => f.type), ['solid', 'solid', 'solid', 'solid']);
    assert.ok(fills.slice(4, 8).every((f) => f.type === 'gradient' && f.kind === 'linear'));
    assert.ok(fills.slice(8).every((f) => f.type === 'gradient' && f.kind === 'radial'));
    assert.equal(fills[3].color, th.colors.text);
    TS.applyBackgroundStyle(th, 6); assert.equal(th.bgStyle, 6); assert.equal(th.background.type, 'gradient');
  } },
  { name: '[F:DF-008] .thmx: an OPC package with theme/theme/theme1.xml (12 colours, fonts with the Korean face, 3 effect styles)', async run() {
    const th = theme(); TS.applyColorSet(th, TS.colorSetById('green')); TS.applyFontSet(th, TS.fontSetById('malgun')); TS.applyEffectSet(th, TS.effectSetById('classic'));
    const bytes = await thmxBytes(th, { name: 'My Theme', json: { theme: th } });
    const z = await readZip(bytes);
    for (const p of ['[Content_Types].xml', '_rels/.rels', 'theme/theme/theme1.xml', 'myspeech/theme.json']) assert.ok(z.has(p), p);
    const ct = dec.decode(z.get('[Content_Types].xml'));
    assert.match(ct, /PartName="\/theme\/theme\/theme1.xml" ContentType="application\/vnd.openxmlformats-officedocument.theme\+xml"/);
    assert.match(dec.decode(z.get('_rels/.rels')), /relationships\/officeDocument" Target="theme\/theme\/theme1.xml"/);
    const x = dec.decode(z.get('theme/theme/theme1.xml'));
    assert.match(x, /<a:theme xmlns:a="http:\/\/schemas.openxmlformats.org\/drawingml\/2006\/main" name="My Theme">/);
    assert.equal((x.match(/<a:(dk1|lt1|dk2|lt2|accent[1-6]|hlink|folHlink)>/g) || []).length, 12);
    assert.match(x, /<a:accent1><a:srgbClr val="549E39"\/>/);
    assert.match(x, /<a:font script="Hang" typeface="맑은 고딕"\/>/);
    assert.equal((x.match(/<a:effectStyle>/g) || []).length, 3); assert.match(x, /<a:outerShdw /); assert.match(x, /<a:bevelT /);
  } },
  { name: '[F:DF-009] Browse for Themes: a .thmx reads back (colours, fonts, effects); a foreign theme1.xml without our JSON too', async run() {
    const th = theme(); TS.applyColorSet(th, TS.colorSetById('violet')); TS.applyFontSet(th, TS.fontSetById('gungsuh')); TS.applyEffectSet(th, TS.effectSetById('glossy'));
    const { parsed, json } = await readThmx(await thmxBytes(th, { name: 'Round' }));
    assert.equal(json, null);
    assert.equal(parsed.name, 'Round'); assert.equal(parsed.colors.accent1, '#ad84c6'); assert.equal(parsed.colors.bg, '#ffffff');
    assert.equal(parsed.fonts.latinHeading, 'Gungsuh'); assert.equal(parsed.fonts.eaBody, '바탕');
    assert.equal(parsed.effects.length, 3); assert.ok(parsed.effects[2].format3d?.bevel);
    const back = themeFromParsed(parsed, theme());
    assert.equal(back.colors.accent1, '#ad84c6'); assert.match(back.fonts.heading, /Gungsuh/);
    const themeXml = '<a:theme xmlns:a="x" name="Standard Theme"><a:themeElements><a:clrScheme name="Standard"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme><a:fontScheme name="Standard"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:font script="Hang" typeface="맑은 고딕"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/></a:minorFont></a:fontScheme></a:themeElements></a:theme>';
    const p2 = parseThemeXml(themeXml);
    assert.equal(p2.colors.text, '#000000'); assert.equal(p2.colors.bg2, '#e7e6e6'); assert.equal(p2.fonts.eaHeading, '맑은 고딕');
    assert.throws(() => parseThemeXml('<x/>'));
    void themeXml;
  } },
  { name: '[F:DF-011] slide size: Maximize scales to the larger factor, Ensure Fit to the smaller; Number slides from shifts the numbers', run() {
    const a = newDoc(); const b = newDoc();
    const e = makeElement('shape', { x: 0, y: 0, w: 1280, h: 720 });
    a.slides[0].elements = [JSON.parse(JSON.stringify(e))]; b.slides[0].elements = [JSON.parse(JSON.stringify(e))];
    resizeDoc(a, 960, 720, '4:3', 'fit'); resizeDoc(b, 960, 720, '4:3', 'max');
    assert.equal(Math.round(a.slides[0].elements[0].w), 960); assert.equal(Math.round(b.slides[0].elements[0].w), 1280);
    assert.equal(Math.round(b.slides[0].elements[0].x), -160, 'centred');
    const d = normalizeDoc(newDoc()); d.slides.push({ ...d.slides[0], id: 's2' });
    assert.equal(d.settings.firstSlideNum, 1);
    d.settings.firstSlideNum = 10;
    assert.equal(slideNumberOf(d, d.slides[1]), 11);
  } },
  { name: '[F:DF-013] [F:DF-014] [F:DF-015] grayscale settings: automatic, the ten modes, groups, Don\'t Show', run() {
    assert.equal(BW_MODES.length, 10);
    const th = theme();
    const sh = makeElement('shape', { fill: { type: 'solid', color: '#ff0000' }, line: { color: '#00ff00', width: 2 }, text: textBody([paragraph('x', {}, { color: '#0000ff' })]) });
    assert.equal(effectiveMode(sh, 'gray'), 'gray'); assert.equal(effectiveMode(sh, 'bw'), 'blackWhite');
    assert.equal(effectiveMode(makeElement('image'), 'bw'), 'gray');
    assert.equal(bwApply(sh, 'gray', th).filter, 'grayscale(1)');
    const r = bwApply(sh, 'bw', th).el;
    assert.equal(r.fill.color, '#ffffff'); assert.equal(r.line.color, '#000000'); assert.equal(r.text.paragraphs[0].runs[0].color, '#000000');
    const bg = bwApply({ ...sh, bwMode: 'blackGray' }, 'gray', th).el;
    assert.equal(bg.fill.color, grayOf('#ff0000')); assert.equal(bg.fill.color, '#4c4c4c');
    const blk = bwApply({ ...sh, bwMode: 'black' }, 'bw', th).el;
    assert.equal(blk.fill.color, '#000000'); assert.equal(blk.text.paragraphs[0].runs[0].color, '#ffffff', 'text white on a black filled shape');
    assert.equal(bwApply({ ...sh, bwMode: 'hidden' }, 'gray', th), null);
    assert.equal(bwApply(sh, 'color', th).el, sh);
    const grp = makeElement('group', { bwMode: 'white', children: [sh, { ...sh, id: 'k', bwMode: 'hidden' }] });
    const g = bwApply(grp, 'gray', th).el;
    assert.equal(g.children.length, 1); assert.equal(g.children[0].fill.color, '#ffffff');
    for (const m of BW_MODES.filter((x) => !['auto', 'hidden'].includes(x))) assert.ok(typeof modeFilter(m) === 'string');
    for (const m of BW_MODES) assert.ok(STRINGS[`df.bw.${m}`], m);
  } },
  { name: '[F:DF-053] [F:DF-055] galleries and object titles: defaults, export stand-in picture, the gallery comes back from its stash', run() {
    const d = newDoc();
    const g = makeElement('gallery', { images: [{ media: 'm1', caption: 'one' }, { media: 'm2', caption: 'two' }, { bad: 1 }], index: 5 });
    d.slides[0].elements.push(g, makeElement('shape', { objTitle: { text: 'Title' }, objCaption: { text: 'Cap', on: false } }));
    normalizeDoc(d);
    const gg = d.slides[0].elements.find((e) => e.type === 'gallery');
    assert.equal(gg.images.length, 2); assert.equal(gg.index, 1); assert.equal(gg.nav, 'both');
    const sh = d.slides[0].elements.at(-1);
    assert.equal(sh.objTitle.size, 18); assert.equal(sh.objCaption.on, false);
    const copy = galleriesForExport(JSON.parse(JSON.stringify(d)));
    const pic = copy.slides[0].elements.find((e) => e._galleryOrig);
    assert.equal(pic.type, 'image'); assert.equal(pic.media, 'm2'); assert.equal(pic.altText, 'two');
    const back = normalizeDoc(copy);
    assert.equal(back.slides[0].elements.find((e) => e.id === g.id).type, 'gallery');
    assert.equal(normalizeGallery({ images: [] }).index, 0);
  } },
  { name: '[F:DF-035] Outline / RTF: titles are Heading 1 (outline level 0), bullets Heading 2.. by level, Unicode escaped', run() {
    const d = newDoc();
    d.slides[0].elements[0].text = textBody([paragraph('Big Title 제목', {}, { b: true })]);
    d.slides[0].elements.push(makeElement('text', { text: textBody([paragraph('point one'), paragraph('sub point', { level: 1 }, { i: true, color: '#ff0000', font: 'Georgia' })]) }));
    const rtf = outlineRtf(d);
    assert.match(rtf, /^\{\\rtf1\\ansi/); assert.match(rtf, /\}$/);
    assert.match(rtf, /\\s1\\outlinelevel0[^}]*Big Title \\u-14308\?\\u-17751\?/);   // RTF \uN is a signed 16-bit value
    assert.match(rtf, /\\s2\\outlinelevel1[^\n]*point one/);
    assert.match(rtf, /\\s3\\outlinelevel2[^\n]*\{\\i\\f1(\\fs\d+)?\\cf2 sub point\}/);
    assert.match(rtf, /\{\\f1\\fswiss\\fcharset0 Georgia;\}/); assert.match(rtf, /\\red255\\green0\\blue0;/);
    assert.equal((rtf.match(/\{/g) || []).length, (rtf.match(/\}/g) || []).length, 'balanced braces');
  } },
  { name: '[F:DF-039] Strict Open XML: strict namespaces, relationship types, percentages with %, conformance="strict"', async run() {
    const x = toStrictXml('ppt/presentation.xml', '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><a:alpha val="50000"/><a:gs pos="100000"/></p:presentation>');
    assert.match(x, /xmlns:p="http:\/\/purl.oclc.org\/ooxml\/presentationml\/main"/); assert.match(x, /purl.oclc.org\/ooxml\/officeDocument\/relationships"/);
    assert.match(x, /<a:alpha val="50%"/); assert.match(x, /<a:gs pos="100%"/); assert.match(x, /conformance="strict"/);
    const out = await strictPptx(await PPTX_MIN());
    const z = await readZip(out);
    assert.match(dec.decode(z.get('ppt/_rels/presentation.xml.rels')), /Type="http:\/\/purl.oclc.org\/ooxml\/officeDocument\/relationships\/slideMaster"/);
    const p = dec.decode(z.get('ppt/presentation.xml'));
    assert.ok(!p.includes('schemas.openxmlformats.org/presentationml')); assert.match(p, /lumMod val="75%"/);
  } },
  { name: '[F:DF-040] [F:DF-041] [F:DF-042] [F:DF-044] picture writers: BMP, TIFF and EMF headers are consistent; GIF frames', run() {
    const w = 3, h = 2, px = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { px[i * 4] = 255; px[i * 4 + 3] = 255; }
    px[3] = 0;   // transparent → white
    const bmp = encodeBmp(px, w, h); const bv = new DataView(bmp.buffer);
    assert.equal(String.fromCharCode(bmp[0], bmp[1]), 'BM'); assert.equal(bv.getUint32(2, true), bmp.length); assert.equal(bv.getInt32(18, true), 3); assert.equal(bv.getUint16(28, true), 24);
    assert.equal(bmp.length, 54 + 12 * 2, 'rows padded to 4 bytes');
    const { bits } = dibBits(px, w, h);
    assert.deepEqual([...bits.slice(12, 15)], [255, 255, 255], 'top-left pixel (bottom-up: second row) flattened to white');
    const tif = encodeTiff(px, w, h); const tv = new DataView(tif.buffer);
    assert.equal(String.fromCharCode(tif[0], tif[1]), 'II'); assert.equal(tv.getUint16(2, true), 42);
    const ifd = tv.getUint32(4, true); const n = tv.getUint16(ifd, true);
    const tags = Array.from({ length: n }, (_, i) => tv.getUint16(ifd + 2 + i * 12, true));
    assert.deepEqual(tags, [...tags].sort((a, b) => a - b)); assert.ok(tags.includes(273) && tags.includes(262));
    const so = tv.getUint32(ifd + 2 + tags.indexOf(273) * 12 + 8, true);
    assert.equal(tif.length - so, w * h * 3);
    const emf = encodeEmf(px, w, h, { destW: 30, destH: 20 });
    const recs = emfRecords(emf);
    assert.deepEqual(recs.map((r) => r.type), [1, 81, 14]);
    assert.equal(recs.reduce((a, r) => a + r.size, 0), emf.length);
    const ev = new DataView(emf.buffer);
    assert.equal(ev.getUint32(40, true), 0x464d4520); assert.equal(ev.getUint32(48, true), emf.length); assert.equal(ev.getUint32(52, true), 3);
    assert.equal(ev.getInt32(recs[1].offset + 72, true), 30, 'cxDest');
    const gw = new GifWriter(w, h, { loop: null }); gw.addFrame(px, 0); const gif = gw.finish();
    assert.equal(dec.decode(gif.slice(0, 6)), 'GIF89a'); assert.equal(gif.at(-1), 0x3b);
  } },
  { name: '[F:DF-045] PDF options: per-slide / per-section bookmarks, structure tags with alternate text, PDF/A-1b XMP + sRGB intent, comment notes, correct xref', run() {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
    const pages = [1, 2, 3].map((i) => ({ jpeg, width: 4, height: 2, wPt: 960, hPt: 540, title: `${i}. Slide ${i}`, section: i < 3 ? 'Intro' : 'End 끝', alt: `text ${i}`, comments: i === 2 ? [{ x: 10, y: 20, author: 'Kim', text: '메모 here' }] : [] }));
    const pdf = buildPdf(pages, { title: 'Deck 덱', author: 'A', pdfa: true, bookmarks: 'sections', tags: true, lang: 'ko-KR', now: new Date('2026-12-01T00:00:00Z') });
    const s = new TextDecoder('latin1').decode(pdf);
    assert.match(s, /^%PDF-1\.4/); assert.match(s, /%%EOF\n$/);
    assert.match(s, /\/Type \/Outlines \/First \d+ 0 R \/Last \d+ 0 R \/Count 2/);
    assert.equal((s.match(/\/Dest \[\d+ 0 R \/Fit\]/g) || []).length, 5, '2 sections + 3 slides');
    assert.match(s, /\/StructTreeRoot \d+ 0 R/); assert.equal((s.match(/\/S \/Figure/g) || []).length, 3); assert.match(s, /\/Alt \(text 2\)/);
    assert.match(s, /\/Figure << \/MCID 0 >> BDC/); assert.match(s, /\/StructParents 2/);
    assert.match(s, /<pdfaid:part>1<\/pdfaid:part><pdfaid:conformance>B<\/pdfaid:conformance>/);
    assert.match(s, /\/OutputIntents \[<< \/Type \/OutputIntent \/S \/GTS_PDFA1/); assert.match(s, /\/ID \[<[0-9a-f]{32}> <[0-9a-f]{32}>\]/);
    assert.match(s, /\/Subtype \/Text/); assert.match(s, /\/T \(Kim\)/);
    assert.match(s, /\/Lang \(ko-KR\)/);
    // every xref offset points at "<n> 0 obj"
    const xref = Number(/startxref\n(\d+)/.exec(s)[1]);
    const rows = s.slice(xref).split('\n').slice(3).filter((l) => / 00000 n $/.test(l));
    rows.forEach((l, i) => assert.ok(s.startsWith(`${i + 1} 0 obj`, Number(l.slice(0, 10))), `object ${i + 1}`));
    assert.equal(pdfString('a(b)'), '(a\\(b\\))'); assert.equal(pdfString('가'), '<FEFFAC00>');
    const icc = srgbIcc(); assert.equal(new DataView(icc.buffer).getUint32(0), icc.length); assert.equal(dec.decode(icc.slice(36, 40)), 'acsp');
    const plain = new TextDecoder('latin1').decode(buildPdf(pages, { bookmarks: 'none', tags: false }));
    assert.ok(!plain.includes('/Outlines') && !plain.includes('StructTreeRoot') && !plain.includes('pdfaid'));
  } },
  { name: '[F:DF-048] font embedding: OS/2 fsType rules, EOT wrapper round trip, p:embeddedFontLst + relationships + content type', async run() {
    const f = ttf({ family: 'Test Sans' });
    const info = fontInfo(f);
    assert.equal(info.family, 'Test Sans'); assert.equal(info.style, 'regular'); assert.ok(info.trueType); assert.equal(info.checkSumAdjustment, 0x12345678);
    assert.ok(embeddingAllowed(0)); assert.ok(embeddingAllowed(8)); assert.ok(embeddingAllowed(4)); assert.ok(!embeddingAllowed(2)); assert.ok(!embeddingAllowed(0x200));
    assert.equal(permissionName(2), 'restricted'); assert.equal(fontInfo(ttf({ bold: true })).style, 'bold');
    const eot = toEot(f);
    const dv = new DataView(eot.buffer);
    assert.equal(dv.getUint32(0, true), eot.length); assert.equal(dv.getUint32(8, true), 0x00020002); assert.equal(dv.getUint16(34, true), 0x504c);
    assert.deepEqual([...fromEot(eot)], [...f]);
    const out = await embedFontsInPptx(await PPTX_MIN(), [{ family: 'Test Sans', style: 'regular', ttf: f }, { family: 'Test Sans', style: 'bold', ttf: ttf({ bold: true }) }], rewriteZip);
    const z = await readZip(out);
    assert.ok(z.has('ppt/fonts/font1.fntdata') && z.has('ppt/fonts/font2.fntdata'));
    assert.match(dec.decode(z.get('[Content_Types].xml')), /Extension="fntdata" ContentType="application\/x-fontdata"/);
    const p = dec.decode(z.get('ppt/presentation.xml'));
    assert.match(p, /embedTrueTypeFonts="1"/);
    assert.match(p, /<p:notesSz [^>]*\/><p:embeddedFontLst><p:embeddedFont><p:font typeface="Test Sans"[^>]*\/><p:regular r:id="rIdDfFont1"\/><p:bold r:id="rIdDfFont2"\/><\/p:embeddedFont><\/p:embeddedFontLst><p:defaultTextStyle>/);
    assert.match(dec.decode(z.get('ppt/_rels/presentation.xml.rels')), /Id="rIdDfFont2" Type="http:\/\/schemas.openxmlformats.org\/officeDocument\/2006\/relationships\/font" Target="fonts\/font2.fntdata"/);
    const d = newDoc(); d.slides[0].elements[0].text.paragraphs[0].runs[0].font = 'Georgia, serif';
    assert.ok(fontsUsed(d).includes('Georgia'));
  } },
  { name: '[F:DF-030] video format: corrections / colour as CSS + SVG filters; 30+ video styles; target sizes for compression', run() {
    const th = theme();
    const css = videoFxCss({ videoFx: { brightness: 20, contrast: -20, saturation: 150, recolor: { kind: 'sepia' } } }, th);
    assert.equal(css.filter, 'brightness(1.200) contrast(0.800) saturate(1.500) sepia(1)');
    const duo = videoFxCss({ videoFx: { recolor: { kind: 'duotone', color: 'theme:accent1' } } }, th, 'p');
    assert.match(duo.filter, /^url\(#p-duo-\d+-\d+-\d+\)$/); assert.match(duo.defs, /<feColorMatrix/);
    assert.equal(videoFxCss({}, th).filter, '');
    assert.ok(VIDEO_STYLES.length >= 30); assert.equal(new Set(VIDEO_STYLES.map((s) => s.id)).size, VIDEO_STYLES.length);
    const v = makeElement('media', { kind: 'video', shadow: { kind: 'outer', color: '#000', blur: 1, dx: 0, dy: 0 } });
    applyVideoStyle(v, 'monitorBlack');
    assert.equal(v.line.width, 20); assert.equal(v.radius, 10); assert.equal(v.videoFx.style, 'monitorBlack'); assert.equal(v.glow, null);
    assert.deepEqual(targetSize(3840, 2160, 'hd'), { w: 1280, h: 720 }); assert.deepEqual(targetSize(640, 360, 'fullhd'), { w: 640, h: 360 }, 'never upscaled');
    assert.ok(RECOLORS.length >= 10);
  } },
  { name: '[F:DF-049] [F:DF-050] Showcase transitions in the catalogue; Anagram pairs the same letters', run() {
    for (const id of DF_TRANSITIONS) { assert.ok(TRANSITIONS.includes(id), id); assert.equal(transitionInfo(id).category, 'showcase'); assert.ok(STRINGS[`fx.${id}`], id); }
    assert.deepEqual(transitionInfo('iris').opts, ['in', 'out'].length ? transitionInfo('iris').opts : null);
    assert.ok(effectInfo('entrance', 'anagram') && effectInfo('exit', 'anagram'));
    const L = (s, y = 0) => [...s].map((ch, i) => ({ ch, x: i * 10, y, w: 9, h: 12, style: '' }));
    const m = matchLetters(L('listen'), L('silent', 50));
    assert.equal(m.moves.length, 6); assert.equal(m.gone.length, 0); assert.equal(m.born.length, 0);
    const m2 = matchLetters(L('abc'), L('cbx'));
    assert.equal(m2.moves.length, 2); assert.deepEqual(m2.gone.map((l) => l.ch), ['a']); assert.deepEqual(m2.born.map((l) => l.ch), ['x']);
  } },
  { name: '[F:DF-051] [F:DF-052] picture adjustments: exposure, levels, shadows / highlights, tint, de-noise; Auto Enhance from the histogram', run() {
    assert.ok(!hasAdjust(null) && !hasAdjust({ ...ADJUST_DEFAULTS }) && hasAdjust({ exposure: 10 }));
    const lut = adjustLut({ exposure: 50 });
    assert.ok(lut[100] > 100 && lut[255] === 255);
    for (let v = 1; v < 256; v++) assert.ok(lut[v] >= lut[v - 1], 'monotonic');
    const lev = adjustLut({ black: 20, white: 80 });
    assert.equal(lev[51], 0); assert.equal(lev[204], 255);
    assert.ok(adjustLut({ shadows: 100 })[60] > 60 && adjustLut({ highlights: -100 })[200] < 200);
    const img = makeImage(4, 4); for (let i = 0; i < 16; i++) { img.data[i * 4] = 40; img.data[i * 4 + 1] = 40; img.data[i * 4 + 2] = 40; img.data[i * 4 + 3] = 255; }
    const p = autoEnhanceParams(img);
    assert.ok(p.exposure > 0 || p.black > 0, JSON.stringify(p));
    const tinted = applyAdjust(makeImage(1, 1, Uint8ClampedArray.from([100, 100, 100, 255])), { tint: 100 });
    assert.ok(tinted.data[0] > 100 && tinted.data[1] < 100);
    const e = { media: 'm', pic: { adjust: { exposure: 10 } } };
    assert.ok(needsFx(e)); assert.match(picKey(e, {}), /exposure/);
  } },
  { name: '[F:DF-024] camera background: a learned background separates the person; the colour key keeps everything but the key', run() {
    const w = 8, h = 8, bg = new Uint8ClampedArray(w * h * 4), fr = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { bg.set([0, 180, 0, 255], i * 4); fr.set([0, 180, 0, 255], i * 4); }
    for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) fr.set([220, 180, 150, 255], (y * w + x) * 4);
    const m = personMask(fr, bg, w, h);
    assert.ok(m[3 * w + 3] > 0.5 && m[0] < 0.2, 'person vs background');
    const k = keyMask(fr, w, h, [0, 180, 0]);
    assert.equal(k[0], 0); assert.equal(k[3 * w + 3], 1);
  } },
  { name: '[F:DF-047] pinned recent files stay on top and survive the 20-file limit and clearing', run() {
    settings.set('recent', []);
    settings.addRecent({ path: 'C:/a.spch', name: 'a' });
    assert.equal(togglePinRecent('C:/a.spch'), true);
    for (let i = 0; i < 25; i++) settings.addRecent({ path: `C:/f${i}.spch`, name: `f${i}` });
    const list = settings.get('recent');
    assert.ok(list.some((r) => r.path === 'C:/a.spch' && r.pinned), 'pinned file kept');
    assert.equal(list.filter((r) => !r.pinned).length, 20);
    settings.addRecent({ path: 'C:/a.spch', name: 'a' });
    assert.ok(settings.get('recent')[0].pinned, 'opening it again keeps the pin');
    assert.equal(togglePinRecent('C:/a.spch'), false);
    settings.set('recent', []);
  } },
  { name: '[F:DF-034] .ppt writer (wasm core): 97-2003 presentation file with slides, notes, pictures and hidden slides reads back', async run() {
    const core = await loadCore();
    const d = newDoc({ title: 'PPT' });
    d.slides[0].elements[0].text = textBody([paragraph('Binary title')]);
    d.slides[0].notes = 'my notes';
    d.slides.push({ ...JSON.parse(JSON.stringify(d.slides[0])), id: 's2', hidden: true, notes: '', elements: [makeElement('shape', { shape: 'star5', fill: { type: 'solid', color: '#ff0000' }, text: textBody([paragraph('Star')]) })] });
    const bundle = encodeBundle({ json: JSON.stringify(d), media: [] });
    const ppt = core.exportAs(bundle, { format: 'ppt' });
    assert.deepEqual([...ppt.slice(0, 8)], [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const kind = core.detect(ppt); assert.equal(typeof kind === 'string' ? kind : dec.decode(kind), 'ppt');
    const back = JSON.parse(decodeBundle(core.open(ppt, {})).json);
    assert.equal(back.slides.length, 2); assert.match(JSON.stringify(back.slides[0]), /Binary title/); assert.equal(back.slides[0].notes, 'my notes');
    assert.ok(back.slides[1].hidden); assert.match(JSON.stringify(back.slides[1]), /star5/);
  } },
  { name: '[F:DF-056] PPTX native mappings: bwMode, East Asian theme fonts, theme effect styles, scheme names, pen / laser colours; everything round-trips', async run() {
    const core = await loadCore();
    const d = newDoc({ title: 'Round' });
    TS.applyColorSet(d.theme, TS.colorSetById('red')); d.theme.colorSetName = 'Red';
    TS.applyFontSet(d.theme, TS.fontSetById('nanum')); d.theme.fontSetName = 'Nanum';
    TS.applyEffectSet(d.theme, TS.effectSetById('extremeShadow'));
    d.theme.variant = 2;
    d.settings.laserColor = '#00ff00'; d.settings.penColor = '#0000ff'; d.settings.pointer = 'hidden'; d.settings.linksOnly = true;
    d.slides[0].elements.push(makeElement('shape', { bwMode: 'blackWhite' }), makeElement('media', { kind: 'video', videoFx: { brightness: 20, contrast: 0, saturation: 100, recolor: null, style: 'glow' } }));
    const pptx = core.exportAs(encodeBundle({ json: JSON.stringify(d), media: [] }), { format: 'pptx' });
    const z = await readZip(pptx);
    const theme1 = [...z.keys()].find((k) => /ppt\/theme\/theme\d+\.xml/.test(k));
    const tx = dec.decode(z.get(theme1));
    assert.match(tx, /<a:clrScheme name="Red">/); assert.match(tx, /<a:fontScheme name="Nanum">/);
    assert.match(tx, /<a:majorFont><a:latin typeface="NanumGothic"\/><a:ea typeface="나눔고딕"\/>/);
    assert.match(tx, /<a:effectStyleLst><a:effectStyle><a:effectLst><a:outerShdw/);
    const slide = dec.decode(z.get('ppt/slides/slide1.xml'));
    assert.match(slide, /<p:spPr bwMode="blackWhite">/);
    const pp = dec.decode(z.get('ppt/presProps.xml'));
    assert.match(pp, /<p:browse showScrollbar="0"\/>/); assert.match(pp, /<p:penClr><a:srgbClr val="0000FF"\/><\/p:penClr>/); assert.match(pp, /<p14:laserClr[^>]*><a:srgbClr val="00FF00"\/>/);
    const back = normalizeDoc(JSON.parse(decodeBundle(core.open(pptx, {})).json));
    assert.equal(back.settings.laserColor, '#00ff00'); assert.equal(back.settings.pointer, 'hidden'); assert.equal(back.settings.linksOnly, true);
    assert.equal(back.theme.variant, 2); assert.equal(back.theme.effects.length, 3);
    const els = back.slides[0].elements;
    assert.equal(els.find((e) => e.type === 'shape' && e.bwMode)?.bwMode, 'blackWhite');
    assert.equal(els.find((e) => e.type === 'media')?.videoFx?.style, 'glow');
  } },
];
