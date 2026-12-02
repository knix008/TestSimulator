// package designfile — Office theme files: Save Current Theme (.thmx) and Browse for Themes.
// A .thmx is an OPC package whose main part is theme/theme/theme1.xml (a:theme, ECMA-376 §20.1.6).
// The theme's MySpeechMaster JSON (background, decoration) rides along in myspeech/theme.json so a
// theme saved here comes back exactly. Also: a ZIP writer with deflate (CompressionStream).
// DOM-free (Node tests).
import { crc32, readZip } from '../io/zip.js';
import { SLOTS, slotsOfTheme, fontNames, fontStack } from './themeSets.js';

const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const hex6 = (c) => String(c || '#000000').replace('#', '').slice(0, 6).toUpperCase().padEnd(6, '0');
const alphaOf = (c) => { const m = /^#[0-9a-f]{6}([0-9a-f]{2})$/i.exec(c || ''); return m ? parseInt(m[1], 16) / 255 : 1; };
const EMU = 12700;   // per pt; effects are in px here: 1 px = 9525 EMU
const pxE = (v) => Math.round((Number(v) || 0) * 9525);

function shadowXml(s) {
  if (!s) return '';
  const dist = Math.hypot(s.dx || 0, s.dy || 0);
  const dir = Math.round(((Math.atan2(s.dy || 0, s.dx || 0) * 180) / Math.PI + 360) % 360 * 60000);
  const clr = `<a:srgbClr val="${hex6(s.color)}"><a:alpha val="${Math.round(alphaOf(s.color) * 100000)}"/></a:srgbClr>`;
  if (s.kind === 'inner') return `<a:innerShdw blurRad="${pxE(s.blur)}" dist="${pxE(dist)}" dir="${dir}">${clr}</a:innerShdw>`;
  return `<a:outerShdw blurRad="${pxE(s.blur)}" dist="${pxE(dist)}" dir="${dir}" algn="ctr" rotWithShape="0">${clr}</a:outerShdw>`;
}
/** <a:effectStyle> of one theme effect style ({ shadow, glow, softEdge, reflection, format3d }). */
export function effectStyleXml(fx = {}) {
  let lst = '';
  if (fx.glow) lst += `<a:glow rad="${pxE(fx.glow.size || 8)}"><a:schemeClr val="phClr"><a:satMod val="175000"/><a:alpha val="40000"/></a:schemeClr></a:glow>`;
  if (fx.shadow) lst += shadowXml(fx.shadow);
  if (fx.reflection) lst += `<a:reflection blurRad="6350" stA="${Math.round((fx.reflection.opacity ?? 0.35) * 100000)}" endPos="${Math.round((fx.reflection.size ?? 40) * 1000)}" dist="${pxE(fx.reflection.gap ?? 2)}" dir="5400000" sy="-100000" algn="bl" rotWithShape="0"/>`;
  if (fx.softEdge > 0) lst += `<a:softEdge rad="${pxE(fx.softEdge)}"/>`;
  let three = '';
  const f3 = fx.format3d;
  if (f3?.bevel) three = `<a:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="${esc(f3.lighting || 'threePt')}" dir="t"/></a:scene3d><a:sp3d prstMaterial="${esc(f3.material || 'plastic')}"><a:bevelT w="${Math.round((f3.bevel.w || 6) * EMU)}" h="${Math.round((f3.bevel.h || 6) * EMU)}" prst="${esc(f3.bevel.kind || 'circle')}"/></a:sp3d>`;
  return `<a:effectStyle>${lst ? `<a:effectLst>${lst}</a:effectLst>` : '<a:effectLst/>'}${three}</a:effectStyle>`;
}

/** theme1.xml of a document theme (12 colours, major / minor fonts with the Korean face, 3 effect styles). */
export function themeXml(theme, name = theme?.name || 'MySpeechMaster') {
  const slots = slotsOfTheme(theme);
  const clr = SLOTS.map((s) => (s.slot === 'dk1' && /^#?000000$/i.test(slots.dk1) ? '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>'
    : s.slot === 'lt1' && /^#?ffffff$/i.test(slots.lt1) ? '<a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>'
      : `<a:${s.slot}><a:srgbClr val="${hex6(slots[s.slot])}"/></a:${s.slot}>`)).join('');
  const f = fontNames(theme);
  const font = (tag, latin, ea) => `<a:${tag}><a:latin typeface="${esc(latin || 'Calibri')}" panose="020F0502020204030204"/><a:ea typeface="${esc(ea || '')}"/><a:cs typeface=""/><a:font script="Hang" typeface="${esc(ea || '맑은 고딕')}"/><a:font script="Jpan" typeface="游ゴシック"/><a:font script="Hans" typeface="等线"/></a:${tag}>`;
  const fx = Array.isArray(theme?.effects) ? theme.effects : [{}, {}, { shadow: { kind: 'outer', color: '#00000063', blur: 8, dx: 0, dy: 3 } }];
  const fills = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:lumMod val="110000"/><a:satMod val="105000"/><a:tint val="67000"/></a:schemeClr></a:gs><a:gs pos="50000"><a:schemeClr val="phClr"><a:lumMod val="105000"/><a:satMod val="103000"/><a:tint val="73000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:lumMod val="105000"/><a:satMod val="109000"/><a:tint val="81000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:satMod val="103000"/><a:lumMod val="102000"/><a:tint val="94000"/></a:schemeClr></a:gs><a:gs pos="50000"><a:schemeClr val="phClr"><a:satMod val="110000"/><a:lumMod val="100000"/><a:shade val="100000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:lumMod val="99000"/><a:satMod val="120000"/><a:shade val="78000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>';
  const ln = (w) => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`;
  const bgFills = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="95000"/><a:satMod val="170000"/></a:schemeClr></a:solidFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:tint val="93000"/><a:satMod val="150000"/><a:shade val="98000"/><a:lumMod val="102000"/></a:schemeClr></a:gs><a:gs pos="50000"><a:schemeClr val="phClr"><a:tint val="98000"/><a:satMod val="130000"/><a:shade val="90000"/><a:lumMod val="103000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="63000"/><a:satMod val="120000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>';
  const clrName = theme?.colorSetName || theme?.colorSet || name;
  const fontName = theme?.fontSetName || theme?.fontSet || name;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<a:theme xmlns:a="${NS_A}" name="${esc(name)}"><a:themeElements>`
    + `<a:clrScheme name="${esc(String(clrName).replace(/^custom:/, ''))}">${clr}</a:clrScheme>`
    + `<a:fontScheme name="${esc(String(fontName).replace(/^custom:/, ''))}">${font('majorFont', f.latinHeading, f.eaHeading)}${font('minorFont', f.latinBody, f.eaBody)}</a:fontScheme>`
    + `<a:fmtScheme name="${esc(theme?.effectSet || 'Office')}"><a:fillStyleLst>${fills}</a:fillStyleLst><a:lnStyleLst>${ln(6350)}${ln(12700)}${ln(19050)}</a:lnStyleLst>`
    + `<a:effectStyleLst>${[0, 1, 2].map((i) => effectStyleXml(fx[i] || {})).join('')}</a:effectStyleLst><a:bgFillStyleLst>${bgFills}</a:bgFillStyleLst></a:fmtScheme>`
    + '</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>';
}

const enc = new TextEncoder();
/** The .thmx package: [Content_Types].xml, _rels/.rels, theme/theme/theme1.xml (+ the JSON, + thumbnail). */
export async function thmxBytes(theme, { name, json = null, thumbnail = null } = {}) {
  const files = [
    { name: '[Content_Types].xml', data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="json" ContentType="application/json"/><Override PartName="/theme/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>`) },
    { name: '_rels/.rels', data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="theme/theme/theme1.xml"/>${thumbnail ? '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/>' : ''}</Relationships>`) },
    { name: 'theme/theme/theme1.xml', data: enc.encode(themeXml(theme, name)) },
  ];
  if (thumbnail) files.push({ name: 'docProps/thumbnail.jpeg', data: thumbnail });
  if (json) files.push({ name: 'myspeech/theme.json', data: enc.encode(JSON.stringify(json)) });
  return zipDeflate(files);
}

// ── reading ──
const attr = (s, name) => { const m = new RegExp(`\\b${name}="([^"]*)"`).exec(s || ''); return m ? m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : null; };
const inner = (xml, tag) => { const m = new RegExp(`<a:${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</a:${tag}>`).exec(xml || ''); return m ? m[1] : null; };
function colorOf(x) {
  if (!x) return null;
  const s = /<a:srgbClr\b[^>]*val="([0-9A-Fa-f]{6})"/.exec(x);
  if (s) return `#${s[1].toLowerCase()}`;
  const y = /<a:sysClr\b[^>]*?(?:lastClr="([0-9A-Fa-f]{6})")?[^>]*\/?>/.exec(x);
  if (y) return `#${(y[1] || (/windowText/.test(y[0]) ? '000000' : 'ffffff')).toLowerCase()}`;
  return null;
}
function parseShadow(x, inner_) {
  const tag = inner_ ? 'innerShdw' : 'outerShdw';
  const m = new RegExp(`<a:${tag}\\b([^>]*)>([\\s\\S]*?)</a:${tag}>`).exec(x || '');
  if (!m) return null;
  const blur = Number(attr(m[1], 'blurRad') || 0) / 9525, dist = Number(attr(m[1], 'dist') || 0) / 9525, dir = Number(attr(m[1], 'dir') || 0) / 60000;
  const a = /<a:alpha val="(\d+)"/.exec(m[2]);
  const col = colorOf(m[2]) || '#000000';
  const al = Math.round((a ? Number(a[1]) / 100000 : 0.35) * 255).toString(16).padStart(2, '0');
  const rad = (dir * Math.PI) / 180;
  return { kind: inner_ ? 'inner' : 'outer', color: `${col}${al}`, blur: Math.round(blur * 10) / 10, dx: Math.round(Math.cos(rad) * dist * 10) / 10, dy: Math.round(Math.sin(rad) * dist * 10) / 10 };
}
/** a:theme XML → { name, colors, fonts { latinHeading, latinBody, eaHeading, eaBody }, effects[3], colorSetName, fontSetName }. */
export function parseThemeXml(xml) {
  if (!/<a:theme\b/.test(xml || '')) throw new Error('not an Office theme (a:theme)');
  const name = attr(/<a:theme\b[^>]*>/.exec(xml)[0], 'name') || 'Theme';
  const scheme = /<a:clrScheme\b[^>]*>([\s\S]*?)<\/a:clrScheme>/.exec(xml);
  const slots = {};
  for (const s of SLOTS) slots[s.slot] = colorOf(inner(scheme?.[1], s.slot));
  const colors = {};
  for (const s of SLOTS) if (slots[s.slot]) colors[s.key] = slots[s.slot];
  const fontOf = (tag) => {
    const x = inner(xml, tag) || '';
    const latin = attr(/<a:latin\b[^>]*>/.exec(x)?.[0], 'typeface') || '';
    let ea = attr(/<a:ea\b[^>]*>/.exec(x)?.[0], 'typeface') || '';
    if (!ea) ea = attr(/<a:font\b[^>]*script="Hang"[^>]*>/.exec(x)?.[0], 'typeface') || '';
    return { latin, ea };
  };
  const mj = fontOf('majorFont'), mn = fontOf('minorFont');
  const effects = [];
  const lst = /<a:effectStyleLst>([\s\S]*?)<\/a:effectStyleLst>/.exec(xml)?.[1] || '';
  for (const m of lst.matchAll(/<a:effectStyle>([\s\S]*?)<\/a:effectStyle>/g)) {
    const x = m[1];
    const fx = {};
    const os = parseShadow(x, false) || parseShadow(x, true); if (os) fx.shadow = os;
    const g = /<a:glow rad="(\d+)"/.exec(x); if (g) fx.glow = { color: 'theme:accent1', size: Math.round(Number(g[1]) / 9525) };
    const se = /<a:softEdge rad="(\d+)"/.exec(x); if (se) fx.softEdge = Math.round(Number(se[1]) / 9525);
    const rf = /<a:reflection\b([^>]*)\/?>/.exec(x); if (rf) fx.reflection = { opacity: Number(attr(rf[1], 'stA') || 35000) / 100000, gap: Math.round(Number(attr(rf[1], 'dist') || 0) / 9525), size: Math.round(Number(attr(rf[1], 'endPos') || 40000) / 1000) };
    const bt = /<a:bevelT\b([^>]*)\/?>/.exec(x);
    if (bt) fx.format3d = { bevel: { kind: attr(bt[1], 'prst') || 'circle', w: Math.round(Number(attr(bt[1], 'w') || 76200) / EMU), h: Math.round(Number(attr(bt[1], 'h') || 76200) / EMU) }, bevelB: null, depth: null, contour: null, material: attr(/<a:sp3d\b[^>]*>/.exec(x)?.[0], 'prstMaterial') || 'plastic', lighting: attr(/<a:lightRig\b[^>]*>/.exec(x)?.[0], 'rig') || 'threePt', lightAngle: 0 };
    effects.push(fx);
  }
  const clrName = attr(/<a:clrScheme\b[^>]*>/.exec(xml)?.[0], 'name');
  const fontName = attr(/<a:fontScheme\b[^>]*>/.exec(xml)?.[0], 'name');
  return { name, colors, slots, fonts: { latinHeading: mj.latin, latinBody: mn.latin, eaHeading: mj.ea, eaBody: mn.ea }, effects: effects.length === 3 ? effects : null, colorSetName: clrName, fontSetName: fontName };
}
/** Parsed theme → a document theme object (keeps `base`'s background when the file has none). */
export function themeFromParsed(p, base = {}) {
  const colors = { ...(base.colors || {}), ...p.colors };
  const gen = /Batang|바탕|Myeongjo|명조|Georgia|Cambria|Times|Garamond|Palatino|Serif/i.test(p.fonts.latinBody || '') ? 'serif' : 'sans-serif';
  return {
    ...base,
    id: base.id || 'imported', name: p.name,
    colors,
    fonts: { ...p.fonts, heading: fontStack(p.fonts.latinHeading || 'Calibri Light', p.fonts.eaHeading, gen), body: fontStack(p.fonts.latinBody || 'Calibri', p.fonts.eaBody, gen) },
    background: base.background && base.background.type !== 'solid' ? base.background : { type: 'solid', color: colors.bg || '#ffffff' },
    effects: p.effects || base.effects || null,
    colorSet: null, fontSet: null, effectSet: null, bgStyle: 0, variant: 0,
    colorSetName: p.colorSetName || null, fontSetName: p.fontSetName || null,
  };
}
/** .thmx bytes → { theme, json } (json = our own theme JSON when the file was saved here). */
export async function readThmx(bytes) {
  const z = await readZip(bytes);
  const part = [...z.keys()].find((k) => /^theme\/theme\/theme\d*\.xml$/i.test(k)) || [...z.keys()].find((k) => /theme\d*\.xml$/i.test(k));
  if (!part) throw new Error('no theme part in this file');
  const parsed = parseThemeXml(new TextDecoder().decode(z.get(part)));
  let json = null;
  if (z.has('myspeech/theme.json')) { try { json = JSON.parse(new TextDecoder().decode(z.get('myspeech/theme.json'))); } catch { json = null; } }
  return { parsed, json };
}

// ── ZIP with deflate ──
async function deflateRaw(u8) {
  if (typeof CompressionStream === 'undefined') return null;
  try { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); } catch { return null; }
}
/** files: [{ name, data, store? }] → ZIP bytes; entries are deflated when that makes them smaller. */
export async function zipDeflate(files) {
  const te = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = te.encode(f.name);
    const data = f.data instanceof Uint8Array ? f.data : te.encode(String(f.data));
    const crc = crc32(data);
    let body = data, method = 0;
    if (!f.store && data.length > 64) { const d = await deflateRaw(data); if (d && d.length < data.length) { body = d; method = 8; } }
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, method, true);
    lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, body.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
    parts.push(new Uint8Array(lh.buffer), name, body);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true);
    ch.setUint16(12, 0, true); ch.setUint16(14, 0x21, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, body.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let o = 0; for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}
/** Rewrites some entries of a ZIP (OPC package): edit(name, bytes) → bytes | null (drop) | undefined (keep); `add` = extra files. */
export async function rewriteZip(bytes, edit, add = []) {
  const z = await readZip(bytes);
  const out = [];
  const order = [...z.keys()].sort((a, b) => (a === '[Content_Types].xml' ? -1 : b === '[Content_Types].xml' ? 1 : 0));
  for (const name of order) {
    const r = await edit(name, z.get(name));
    if (r === null) continue;
    out.push({ name, data: r === undefined ? z.get(name) : r, store: /\.(png|jpe?g|gif|mp4|m4a|mp3|webm|fntdata|odttf)$/i.test(name) });
  }
  for (const f of add) out.push(f);
  return zipDeflate(out);
}
