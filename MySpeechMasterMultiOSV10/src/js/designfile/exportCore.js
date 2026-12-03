// package designfile — DOM-free parts of the exports (Node tests): Outline / RTF, Strict Open XML.
import { plainText, titleElement } from '../core/model.js';
import { rewriteZip } from './thmx.js';

const enc = new TextEncoder();
// ── Outline / RTF ──
const rtfText = (s) => String(s).replace(/[\\{}]/g, (m) => `\\${m}`).replace(/\t/g, '\\tab ').replace(/[^\x00-\x7f]/g, (c) => { const n = c.charCodeAt(0); return `\\u${n > 32767 ? n - 65536 : n}?`; });
/** RTF outline: slide titles = Heading 1 (outline level 0); body paragraphs = Heading 2..9 by level. */
export function outlineRtf(doc, slides = doc.slides) {
  const fonts = new Map([['Calibri', 0]]);
  const fontIdx = (f) => { const n = String(f || '').split(',')[0].trim().replace(/^["']|["']$/g, ''); if (!n || n.startsWith('theme:')) return 0; if (!fonts.has(n)) fonts.set(n, fonts.size); return fonts.get(n); };
  const colors = ['#000000'];
  const colIdx = (c) => { if (!/^#[0-9a-f]{6}/i.test(c || '')) return 0; const k = c.slice(0, 7).toLowerCase(); let i = colors.indexOf(k); if (i < 0) { colors.push(k); i = colors.length - 1; } return i; };
  const runRtf = (r) => {
    let pre = '';
    if (r.b) pre += '\\b'; if (r.i) pre += '\\i'; if (r.u) pre += '\\ul';
    if (r.font) pre += `\\f${fontIdx(r.font)}`;
    if (r.size) pre += `\\fs${Math.round(r.size * 2)}`;
    if (r.color && !String(r.color).startsWith('theme:')) pre += `\\cf${colIdx(r.color) + 1}`;   // \colortbl starts with the automatic colour
    return pre ? `{${pre} ${rtfText(r.text || '')}}` : rtfText(r.text || '');
  };
  const body = [];
  slides.forEach((s) => {
    const te = titleElement(s);
    const title = te ? plainText(te.text).replace(/\s*\n\s*/g, ' ').trim() : '';
    body.push(`{\\pard\\s1\\outlinelevel0\\sb240\\sa60\\keepn\\b\\fs40 ${rtfText(title || ' ')}\\par}`);
    for (const e of s.elements) {
      if (!e.text || e === te || e.placeholder === 'number' || ['date', 'footer'].includes(e.placeholder)) continue;
      for (const p of e.text.paragraphs) {
        const txt = p.runs.map((r) => r.text).join('');
        if (!txt.trim()) continue;
        const lv = Math.min(8, (p.level || 0) + 1);
        body.push(`{\\pard\\s${lv + 1}\\outlinelevel${lv}\\li${lv * 360}\\sa40\\fs${Math.max(20, 32 - lv * 2)} ${p.runs.map(runRtf).join('')}\\par}`);
      }
    }
  });
  const fonttbl = [...fonts.entries()].map(([n, i]) => `{\\f${i}\\fswiss\\fcharset0 ${rtfText(n)};}`).join('');
  const colortbl = colors.map((c) => `\\red${parseInt(c.slice(1, 3), 16)}\\green${parseInt(c.slice(3, 5), 16)}\\blue${parseInt(c.slice(5, 7), 16)};`).join('');
  const styles = ['{\\s0 Normal;}', ...Array.from({ length: 9 }, (_, i) => `{\\s${i + 1}\\outlinelevel${i} heading ${i + 1};}`)].join('');
  return `{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1{\\fonttbl${fonttbl}}{\\colortbl;${colortbl}}{\\stylesheet${styles}}{\\info{\\title ${rtfText(doc.title || '')}}{\\author ${rtfText(doc.author || '')}}}\\viewkind4\n${body.join('\n')}\n}`;
}
// ── Strict Open XML ──
const STRICT_NS = [
  ['http://schemas.openxmlformats.org/presentationml/2006/main', 'http://purl.oclc.org/ooxml/presentationml/main'],
  ['http://schemas.openxmlformats.org/drawingml/2006/main', 'http://purl.oclc.org/ooxml/drawingml/main'],
  ['http://schemas.openxmlformats.org/drawingml/2006/chart', 'http://purl.oclc.org/ooxml/drawingml/chart'],
  ['http://schemas.openxmlformats.org/drawingml/2006/diagram', 'http://purl.oclc.org/ooxml/drawingml/diagram'],
  ['http://schemas.openxmlformats.org/drawingml/2006/picture', 'http://purl.oclc.org/ooxml/drawingml/picture'],
  ['http://schemas.openxmlformats.org/drawingml/2006/chartDrawing', 'http://purl.oclc.org/ooxml/drawingml/chartDrawing'],
  ['http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'http://purl.oclc.org/ooxml/spreadsheetml/main'],
  ['http://schemas.openxmlformats.org/officeDocument/2006/extended-properties', 'http://purl.oclc.org/ooxml/officeDocument/extendedProperties'],
  ['http://schemas.openxmlformats.org/officeDocument/2006/custom-properties', 'http://purl.oclc.org/ooxml/officeDocument/customProperties'],
  ['http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes', 'http://purl.oclc.org/ooxml/officeDocument/docPropsVTypes'],
  ['http://schemas.openxmlformats.org/officeDocument/2006/math', 'http://purl.oclc.org/ooxml/officeDocument/math'],
  ['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://purl.oclc.org/ooxml/officeDocument/relationships'],
];
const PCT_ATTR = /<(a:(?:alpha|alphaMod|alphaOff|lumMod|lumOff|tint|shade|satMod|satOff|hueMod|redMod|greenMod|blueMod|spcPct|buSzPct))\b([^>]*?)\bval="(-?\d+)"/g;
/** One XML part → Strict: namespaces, relationship types, percentages as "n%" (ST_Percentage in Strict). */
export function toStrictXml(name, x) {
  for (const [a, b] of STRICT_NS) x = x.split(a).join(b);
  if (/\.xml$/.test(name)) {
    x = x.replace(PCT_ATTR, (m, tag, mid, v) => `<${tag}${mid}val="${+(Number(v) / 1000).toFixed(3)}%"`);
    x = x.replace(/<a:gs\b([^>]*?)\bpos="(\d+)"/g, (m, mid, v) => `<a:gs${mid}pos="${+(Number(v) / 1000).toFixed(3)}%"`);
  }
  if (name === 'ppt/presentation.xml') x = x.replace(/<p:presentation\b([^>]*)>/, (m, a) => `<p:presentation${a.replace(/\sconformance="[^"]*"/, '')} conformance="strict">`);
  return x;
}
export async function strictPptx(bytes) {
  const dec = new TextDecoder();
  return rewriteZip(bytes, (name, data) => (/\.(xml|rels)$/.test(name) ? enc.encode(toStrictXml(name, dec.decode(data))) : undefined));
}
