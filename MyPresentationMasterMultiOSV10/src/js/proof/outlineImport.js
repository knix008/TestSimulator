// Create a presentation from a Word document (.docx: Title / Heading 1 → slides, Heading 2…
// and list paragraphs → bullet levels, body text → speaker notes or bullets), from Markdown
// or from a plain-text outline. The .docx parser is DOM-free (regex over WordprocessingML).
import { readZip } from '../io/zip.js';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m));
const attr = (tag, name) => { const m = new RegExp(`${name}="([^"]*)"`).exec(tag); return m ? unxml(m[1]) : null; };

/** Styles: id → { level: 0..8 | null (outline level), kind: 'title'|'subtitle'|'heading'|'list'|null } */
export function parseDocxStyles(xml) {
  const map = new Map();
  for (const m of String(xml || '').matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    const id = attr(m[1], 'w:styleId');
    if (!id) continue;
    const name = (attr(/<w:name\b[^>]*\/>/.exec(m[2])?.[0] || '', 'w:val') || '').toLowerCase();
    const ol = /<w:outlineLvl\b[^>]*w:val="(\d)"/.exec(m[2]);
    const based = attr(/<w:basedOn\b[^>]*\/>/.exec(m[2])?.[0] || '', 'w:val');
    let kind = null, level = ol ? Number(ol[1]) : null;
    if (name === 'title' || /^title$/i.test(id)) kind = 'title';
    else if (name === 'subtitle' || /^subtitle$/i.test(id)) kind = 'subtitle';
    else if (/^heading\s*(\d)$/.exec(name)) { kind = 'heading'; level = Number(/(\d)$/.exec(name)[1]) - 1; }
    else if (level != null && level < 9) kind = 'heading';
    else if (/list/.test(name)) kind = 'list';
    map.set(id, { kind, level, based });
  }
  // inherit through basedOn
  for (const s of map.values()) {
    let b = s.based, guard = 0;
    while (b && !s.kind && guard++ < 10) { const p = map.get(b); if (!p) break; if (p.kind) { s.kind = p.kind; s.level = p.level; } b = p.based; }
  }
  return map;
}

/** Paragraphs of document.xml: [{ text, kind, level, list, ilvl }] */
export function parseDocxParagraphs(docXml, styles = new Map()) {
  const out = [];
  const body = String(docXml).replace(/<w:tbl\b[\s\S]*?<\/w:tbl>/g, (tbl) => tbl.replace(/<w:p\b/g, '<w:p data-table="1"'));
  for (const m of body.matchAll(/<w:p\b([^>]*)>([\s\S]*?)<\/w:p>/g)) {
    const inner = m[2];
    const pPr = /<w:pPr\b[\s\S]*?<\/w:pPr>/.exec(inner)?.[0] || '';
    const styleId = attr(/<w:pStyle\b[^>]*\/>/.exec(pPr)?.[0] || '', 'w:val');
    const st = (styleId && styles.get(styleId)) || {};
    const ol = /<w:outlineLvl\b[^>]*w:val="(\d)"/.exec(pPr);
    const numPr = /<w:numPr\b[\s\S]*?<\/w:numPr>/.exec(pPr)?.[0];
    const ilvl = numPr ? Number(attr(/<w:ilvl\b[^>]*\/>/.exec(numPr)?.[0] || '', 'w:val') || 0) : 0;
    let text = '';
    for (const r of inner.replace(/<w:pPr\b[\s\S]*?<\/w:pPr>/, '').matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\b[^>]*\/>|<w:delText\b[\s\S]*?<\/w:delText>/g)) {
      if (r[0].startsWith('<w:delText')) continue;
      text += r[1] != null ? unxml(r[1]) : r[0].startsWith('<w:tab') ? '\t' : ' ';
    }
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    let kind = st.kind || null, level = st.level ?? null;
    if (ol && Number(ol[1]) < 9) { kind = kind === 'title' ? kind : 'heading'; level = Number(ol[1]); }
    out.push({ text, kind, level, list: !!numPr || kind === 'list', ilvl, table: /data-table/.test(m[1]) });
  }
  return out;
}

/**
 * Paragraphs → outline items for ops.insertOutlineSlides:
 * [{ title, subtitle?, bullets: [{ text, level }], notes, layout? }]
 * opts.bodyAs: 'notes' (default, like PowerPoint keeps slides short) | 'bullets' | 'skip'
 */
export function outlineFromParagraphs(paras, { bodyAs = 'notes' } = {}) {
  const items = [];
  paras = paras.map((p) => ({ ...p }));
  let headLevels = paras.filter((p) => p.kind === 'heading').map((p) => p.level);
  let top = headLevels.length ? Math.min(...headLevels) : null;
  // one top heading that opens the document, with lower headings below it = the deck title
  const tops = paras.filter((p) => p.kind === 'heading' && p.level === top);
  if (!paras.some((p) => p.kind === 'title') && tops.length === 1 && paras[0] === tops[0] && headLevels.some((l) => l > top)) {
    tops[0].kind = 'title';
    headLevels = paras.filter((p) => p.kind === 'heading').map((p) => p.level);
    top = Math.min(...headLevels);
  }
  let cur = null;
  const title = paras.find((p) => p.kind === 'title');
  const subtitle = paras.find((p) => p.kind === 'subtitle');
  if (title) items.push({ title: title.text, subtitle: subtitle?.text || '', bullets: [], notes: '', layout: 'title' });
  const newSlide = (t) => { cur = { title: t, bullets: [], notes: '' }; items.push(cur); };
  for (const p of paras) {
    if (p === title || p === subtitle) continue;
    if (p.kind === 'heading' && top != null) {
      if (p.level === top) { newSlide(p.text); continue; }
      if (!cur) newSlide('');
      cur.bullets.push({ text: p.text, level: Math.min(4, p.level - top - 1) });
      continue;
    }
    if (top == null && !p.list) {
      // no headings at all: every non-list paragraph starts a slide, list paragraphs are its bullets
      // (a long paragraph after a short one is that slide's notes)
      if (bodyAs === 'notes' && cur && !cur.bullets.length && p.text.length > 120) { cur.notes += (cur.notes ? '\n' : '') + p.text; continue; }
      newSlide(p.text.length > 120 ? `${p.text.slice(0, 100)}…` : p.text);
      if (p.text.length > 120) cur.notes = p.text;
      continue;
    }
    if (!cur) newSlide('');
    if (p.list || p.table) { cur.bullets.push({ text: p.text, level: Math.min(4, p.ilvl + (headLevels.some((l) => l > top) ? 1 : 0)) }); continue; }
    if (bodyAs === 'bullets') cur.bullets.push({ text: p.text, level: 0 });
    else if (bodyAs === 'notes') cur.notes += (cur.notes ? '\n' : '') + p.text;
  }
  return items.filter((it) => it.title || it.bullets.length);
}

export async function docxToOutline(bytes, opts = {}) {
  const files = await readZip(bytes, { only: (n) => n === 'word/document.xml' || n === 'word/styles.xml' });
  const docXml = files.get('word/document.xml');
  if (!docXml) throw new Error('word/document.xml is missing (not a Word document)');
  const dec = new TextDecoder();
  const styles = parseDocxStyles(files.has('word/styles.xml') ? dec.decode(files.get('word/styles.xml')) : '');
  return outlineFromParagraphs(parseDocxParagraphs(dec.decode(docXml), styles), opts);
}

/** Markdown / plain text outline → items (headings, nested lists, numbered lists, body text → notes). */
export function markdownToOutline(text, { bodyAs = 'notes' } = {}) {
  const paras = [];
  let inCode = false;
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    if (/^\s*```/.test(raw)) { inCode = !inCode; continue; }
    if (inCode || !raw.trim()) continue;
    const hm = /^(#{1,6})\s+(.*)$/.exec(raw);
    if (hm) { paras.push({ text: clean(hm[2]), kind: 'heading', level: hm[1].length - 1 }); continue; }
    const lm = /^(\s*)(?:[-*+•]|\d+[.)])\s+(.*)$/.exec(raw);
    if (lm) { paras.push({ text: clean(lm[2]), list: true, ilvl: Math.floor(lm[1].replace(/\t/g, '  ').length / 2) }); continue; }
    if (/^\s/.test(raw) && paras.length) { paras.push({ text: clean(raw), list: true, ilvl: Math.floor(/^\s*/.exec(raw)[0].replace(/\t/g, '  ').length / 2) }); continue; }
    paras.push({ text: clean(raw), kind: null, list: false });
  }
  // a plain outline without # headings: unindented lines are slide titles
  if (!paras.some((p) => p.kind === 'heading')) for (const p of paras) if (!p.list) { p.kind = 'heading'; p.level = 0; }
  return outlineFromParagraphs(paras, { bodyAs });
}
const clean = (s) => String(s).replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
