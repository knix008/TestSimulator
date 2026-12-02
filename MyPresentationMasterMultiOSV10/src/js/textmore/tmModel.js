// Package textmore — document-level model helpers (DOM-free, unit-tested):
//   sections: sectionRange, removeSectionAndSlides, removeAllSections, moveSection, moveSectionBefore, SECTION_COLORS
//   named text styles (Keynote paragraph / character / list styles): doc.namedStyles
// Architecture.md › Extension: textmore.
import { uid, deepClone } from '../core/util.js';
import { normalizeNotes } from './notesModel.js';

export { normalizeNotes };

// ───────────── sections ─────────────

export const SECTION_COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#475569'];

const idxOf = (doc, id) => doc.slides.findIndex((s) => s.id === id);
/** Sections in slide order (sections whose start slide is gone are dropped). */
export function orderedSections(doc) {
  return (doc.sections || []).filter((s) => idxOf(doc, s.start) >= 0).sort((a, b) => idxOf(doc, a.start) - idxOf(doc, b.start));
}
/** [from, to) slide indexes of a section. */
export function sectionRange(doc, secId) {
  const list = orderedSections(doc);
  const i = list.findIndex((s) => s.id === secId);
  if (i < 0) return null;
  const from = idxOf(doc, list[i].start);
  const to = i + 1 < list.length ? idxOf(doc, list[i + 1].start) : doc.slides.length;
  return [from, to];
}
export function sectionColor(doc, sec) {
  if (sec?.color) return sec.color;
  const i = orderedSections(doc).findIndex((s) => s.id === sec?.id);
  return SECTION_COLORS[(i < 0 ? 0 : i) % SECTION_COLORS.length];
}
/** Remove a section and its slides. Returns the removed slide ids. */
export function removeSectionAndSlides(doc, secId) {
  const r = sectionRange(doc, secId);
  if (!r) return [];
  const removed = doc.slides.splice(r[0], r[1] - r[0]).map((s) => s.id);
  doc.sections = doc.sections.filter((s) => s.id !== secId);
  return removed;
}
export function removeAllSections(doc) { doc.sections = []; }

/** The blocks of the deck: the slides before the first section (sec null) and each section. */
function blocks(doc) {
  const list = orderedSections(doc);
  const out = [];
  const first = list.length ? idxOf(doc, list[0].start) : doc.slides.length;
  if (first > 0) out.push({ sec: null, slides: doc.slides.slice(0, first) });
  list.forEach((sec, i) => {
    const from = idxOf(doc, sec.start), to = i + 1 < list.length ? idxOf(doc, list[i + 1].start) : doc.slides.length;
    out.push({ sec, slides: doc.slides.slice(from, to) });
  });
  return out;
}
function rebuild(doc, bl, defaultName) {
  // a block without a section that is no longer first gets one (else it would join the section above)
  bl.forEach((b, i) => { if (!b.sec && i > 0 && b.slides.length) { b.sec = { id: uid('sec'), name: defaultName, start: b.slides[0].id }; doc.sections.push(b.sec); } });
  doc.slides = bl.flatMap((b) => b.slides);
  for (const b of bl) if (b.sec && b.slides.length) b.sec.start = b.slides[0].id;
}
/** Move a section (with its slides) one place up (-1) or down (+1). */
export function moveSection(doc, secId, dir, defaultName = 'Default Section') {
  const bl = blocks(doc);
  const i = bl.findIndex((b) => b.sec?.id === secId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= bl.length) return false;
  [bl[i], bl[j]] = [bl[j], bl[i]];
  rebuild(doc, bl, defaultName);
  return true;
}
/** Move a section before another one (beforeId null = to the end). */
export function moveSectionBefore(doc, secId, beforeId, defaultName = 'Default Section') {
  const bl = blocks(doc);
  const i = bl.findIndex((b) => b.sec?.id === secId);
  if (i < 0 || secId === beforeId) return false;
  const [b] = bl.splice(i, 1);
  const j = beforeId ? bl.findIndex((x) => x.sec?.id === beforeId) : bl.length;
  bl.splice(j < 0 ? bl.length : j, 0, b);
  rebuild(doc, bl, defaultName);
  return true;
}

// ───────────── named text styles (Keynote) ─────────────

const PARA_KEYS = ['align', 'lineHeight', 'lineExact', 'spaceBefore', 'spaceAfter', 'marL', 'indent'];
const RUN_KEYS = ['font', 'size', 'b', 'i', 'u', 's', 'color', 'highlight', 'caps', 'smallCaps', 'spacing', 'baseline'];
export const STYLE_KINDS = ['paragraph', 'character', 'list'];

const bul = (char) => ({ type: 'char', char });
const num = (style) => ({ type: 'num', style, start: 1 });
export function defaultNamedStyles() {
  return {
    paragraph: [
      { id: 'ps-title', name: { ko: '제목', en: 'Title' }, para: { align: 'left', spaceBefore: 0, spaceAfter: 6 }, run: { font: 'theme:heading', size: 40, b: true, color: 'theme:title' } },
      { id: 'ps-subtitle', name: { ko: '부제목', en: 'Subtitle' }, para: { align: 'left', spaceAfter: 4 }, run: { size: 24, color: 'theme:text' } },
      { id: 'ps-heading', name: { ko: '머리글', en: 'Heading' }, para: { align: 'left', spaceBefore: 12, spaceAfter: 4 }, run: { font: 'theme:heading', size: 28, b: true, color: 'theme:accent1' } },
      { id: 'ps-body', name: { ko: '본문', en: 'Body' }, para: { align: 'left', lineHeight: 1.2, spaceBefore: 6 }, run: { size: 20, color: 'theme:text' } },
      { id: 'ps-caption', name: { ko: '캡션', en: 'Caption' }, para: { align: 'left' }, run: { size: 14, i: true, color: 'theme:text' } },
      { id: 'ps-quote', name: { ko: '인용', en: 'Quote' }, para: { align: 'center', lineHeight: 1.3 }, run: { font: 'theme:heading', size: 28, i: true, color: 'theme:accent2' } },
    ],
    character: [
      { id: 'cs-emphasis', name: { ko: '강조', en: 'Emphasis' }, run: { i: true } },
      { id: 'cs-strong', name: { ko: '굵게 강조', en: 'Strong' }, run: { b: true } },
      { id: 'cs-accent', name: { ko: '강조 색', en: 'Accent' }, run: { b: true, color: 'theme:accent1' } },
      { id: 'cs-code', name: { ko: '코드', en: 'Code' }, run: { font: 'Consolas', highlight: '#e5e7eb' } },
    ],
    list: [
      { id: 'ls-bullet', name: { ko: '글머리 기호', en: 'Bullet' }, levels: ['•', '–', '▪', '•', '–', '▪', '•', '–', '▪'].map(bul) },
      { id: 'ls-numbered', name: { ko: '번호 매기기', en: 'Numbered' }, levels: ['1.', 'a.', 'i.', '1.', 'a.', 'i.', '1.', 'a.', 'i.'].map(num) },
      { id: 'ls-harvard', name: { ko: '하버드', en: 'Harvard' }, levels: ['I.', 'A.', '1.', 'a.', '(1)', '(a)', 'i.', '1.', 'a.'].map(num) },
      { id: 'ls-dash', name: { ko: '대시', en: 'Dash' }, levels: Array(9).fill(0).map(() => bul('–')) },
      { id: 'ls-check', name: { ko: '확인 표시', en: 'Check' }, levels: ['✓', '•', '–', '✓', '•', '–', '✓', '•', '–'].map(bul) },
    ],
  };
}

export function normalizeTextmoreDoc(d) {
  if (!d.namedStyles || typeof d.namedStyles !== 'object') d.namedStyles = defaultNamedStyles();
  for (const k of STYLE_KINDS) if (!Array.isArray(d.namedStyles[k])) d.namedStyles[k] = defaultNamedStyles()[k];
  for (const st of d.namedStyles.list) { st.levels = Array.isArray(st.levels) ? st.levels.slice(0, 9) : []; while (st.levels.length < 9) st.levels.push(st.levels.at(-1) || bul('•')); }
  return d;
}

export const styleName = (st, lang = 'en') => (typeof st?.name === 'string' ? st.name : st?.name?.[lang] || st?.name?.en || '');
export const findStyle = (doc, kind, id) => (doc.namedStyles?.[kind] || []).find((s) => s.id === id) || null;

const pick = (o, keys) => { const r = {}; for (const k of keys) if (o?.[k] !== undefined && o[k] !== null) r[k] = deepClone(o[k]); return r; };

/** Paragraph style → paragraph (its runs get the style's run properties). */
export function applyParagraphStyle(p, st) {
  for (const k of PARA_KEYS) delete p[k];
  Object.assign(p, deepClone(st.para || {}));
  p.pStyle = st.id;
  for (const r of p.runs) { for (const k of RUN_KEYS) if (!r.cStyle) delete r[k]; if (!r.cStyle) Object.assign(r, deepClone(st.run || {})); }
  return p;
}
export function applyCharacterStyle(r, st) {
  Object.assign(r, deepClone(st.run || {}));
  r.cStyle = st.id;
  return r;
}
export function applyListStyle(p, st) {
  const lv = Math.max(0, Math.min(8, p.level || 0));
  p.bullet = deepClone(st.levels[lv] || st.levels[0]);
  p.lStyle = st.id;
  return p;
}
export function clearStyleTags(p) { delete p.pStyle; delete p.lStyle; for (const r of p.runs) delete r.cStyle; return p; }

/** A new style from a paragraph / run (Create Style from Selection). */
export function styleFromParagraph(p, name) {
  return { id: uid('ps'), name, para: pick(p, PARA_KEYS), run: pick(p.runs?.[0], RUN_KEYS) };
}
export function styleFromRun(r, name) { return { id: uid('cs'), name, run: pick(r, RUN_KEYS) }; }
export function listStyleFromParagraphs(paras, name) {
  const levels = [];
  for (let lv = 0; lv < 9; lv++) {
    const p = paras.find((x) => (x.level || 0) === lv && x.bullet);
    levels.push(p ? deepClone(p.bullet) : levels.at(-1) || bul('•'));
  }
  return { id: uid('ls'), name, levels };
}

/** Every TextBody of a document (slides, masters / layouts, tables, notes). */
export function forEachBody(doc, fn) {
  const walk = (list) => { for (const e of list || []) { if (e.text?.paragraphs) fn(e.text); if (e.type === 'table') for (const r of e.rows || []) for (const c of r.cells || []) if (c.text?.paragraphs) fn(c.text); if (e.children) walk(e.children); } };
  for (const s of doc.slides) { walk(s.elements); if (s.notesBody?.paragraphs) fn(s.notesBody); }
  for (const m of doc.masters || []) { walk(m.elements); for (const l of m.layouts || []) walk(l.elements); }
}
/** Re-apply a style everywhere it is used (Update Style / Redefine from Selection). Returns the count. */
export function reapplyStyle(doc, kind, st) {
  let n = 0;
  forEachBody(doc, (tb) => {
    for (const p of tb.paragraphs) {
      if (kind === 'paragraph' && p.pStyle === st.id) { applyParagraphStyle(p, st); n++; }
      if (kind === 'list' && p.lStyle === st.id) { applyListStyle(p, st); n++; }
      if (kind === 'character') for (const r of p.runs) if (r.cStyle === st.id) { applyCharacterStyle(r, st); n++; }
    }
  });
  return n;
}
/** Delete a style: its tags go (the formatting stays). */
export function deleteStyle(doc, kind, id) {
  doc.namedStyles[kind] = doc.namedStyles[kind].filter((s) => s.id !== id);
  forEachBody(doc, (tb) => {
    for (const p of tb.paragraphs) {
      if (kind === 'paragraph' && p.pStyle === id) delete p.pStyle;
      if (kind === 'list' && p.lStyle === id) delete p.lStyle;
      if (kind === 'character') for (const r of p.runs) if (r.cStyle === id) delete r.cStyle;
    }
  });
}
/** Does a paragraph differ from its style (Keynote shows the style name with an asterisk)? */
export function styleOverridden(p, st) {
  if (!st) return false;
  for (const [k, v] of Object.entries(st.para || {})) if (JSON.stringify(p[k] ?? null) !== JSON.stringify(v)) return true;
  for (const r of p.runs) if (!r.cStyle) for (const [k, v] of Object.entries(st.run || {})) if (JSON.stringify(r[k] ?? null) !== JSON.stringify(v)) return true;
  return false;
}
