// Package textmore — text fields (DOM-free): Date & Time, Slide Number and Slide Count inside any
// text run. A field run is `{ text, field: { kind, format?, lang? } }` (Architecture.md › Extension:
// textmore); its `text` is the last value shown (search, PPTX fallback) and is recomputed on render.
//   formatDate(format, date, lang)   one of DATE_FORMATS (OOXML a:fld type datetime1 … datetime13)
//   fieldText(field, ctx)            the value a field shows (ctx: { now, slideNo, slideCount, lang })
//   applyFields(tb, ctx)             a copy of a TextBody with every field run's text up to date
//   hasFields(tb)                    any field run in the body?

export const DATE_FORMATS = ['datetime1', 'datetime2', 'datetime3', 'datetime4', 'datetime5', 'datetime6', 'datetime7', 'datetime8', 'datetime9', 'datetime10', 'datetime11', 'datetime12', 'datetime13'];
export const FIELD_LANGS = ['ko-KR', 'en-US', 'en-GB', 'ja-JP', 'zh-CN', 'de-DE', 'fr-FR', 'es-ES'];

const pad = (n, w = 2) => String(n).padStart(w, '0');
function parts(d, lang) {
  const loc = lang || 'en-US';
  const month = (style) => { try { return new Intl.DateTimeFormat(loc, { month: style }).format(d); } catch { return String(d.getMonth() + 1); } };
  const weekday = (style) => { try { return new Intl.DateTimeFormat(loc, { weekday: style }).format(d); } catch { return ''; } };
  const h12 = d.getHours() % 12 || 12;
  const ampm = d.getHours() < 12 ? 'AM' : 'PM';
  return { y: d.getFullYear(), M: d.getMonth() + 1, d: d.getDate(), H: d.getHours(), h12, m: pad(d.getMinutes()), s: pad(d.getSeconds()), ampm, MMMM: month('long'), MMM: month('short'), dddd: weekday('long') };
}

/** The 13 OOXML date / time formats, written the way PowerPoint writes them for the language. */
export function formatDate(format, date = new Date(), lang = 'en-US') {
  const p = parts(date, lang);
  const L = String(lang || 'en-US').slice(0, 2);
  if (L === 'ko') {
    const ap = p.H < 12 ? '오전' : '오후';
    switch (format) {
      case 'datetime2': return `${p.y}년 ${p.M}월 ${p.d}일 ${p.dddd}`;
      case 'datetime3': return `${p.y}년 ${p.M}월 ${p.d}일`;
      case 'datetime4': return `${p.y}/${pad(p.M)}/${pad(p.d)}`;
      case 'datetime5': return `${String(p.y).slice(2)}-${pad(p.M)}-${pad(p.d)}`;
      case 'datetime6': return `${p.y}년 ${p.M}월`;
      case 'datetime7': return `${String(p.y).slice(2)}년 ${p.M}월`;
      case 'datetime8': return `${p.y}-${pad(p.M)}-${pad(p.d)} ${ap} ${p.h12}:${p.m}`;
      case 'datetime9': return `${p.y}-${pad(p.M)}-${pad(p.d)} ${ap} ${p.h12}:${p.m}:${p.s}`;
      case 'datetime10': return `${p.H}:${p.m}`;
      case 'datetime11': return `${p.H}:${p.m}:${p.s}`;
      case 'datetime12': return `${ap} ${p.h12}:${p.m}`;
      case 'datetime13': return `${ap} ${p.h12}:${p.m}:${p.s}`;
      default: return `${p.y}-${pad(p.M)}-${pad(p.d)}`;
    }
  }
  if (L === 'ja' || L === 'zh') {
    const ap = p.H < 12 ? (L === 'ja' ? '午前' : '上午') : (L === 'ja' ? '午後' : '下午');
    switch (format) {
      case 'datetime2': case 'datetime3': return `${p.y}年${p.M}月${p.d}日${format === 'datetime2' ? p.dddd : ''}`;
      case 'datetime6': case 'datetime7': return `${p.y}年${p.M}月`;
      case 'datetime8': return `${p.y}/${p.M}/${p.d} ${ap}${p.h12}:${p.m}`;
      case 'datetime9': return `${p.y}/${p.M}/${p.d} ${ap}${p.h12}:${p.m}:${p.s}`;
      case 'datetime10': return `${p.H}:${p.m}`;
      case 'datetime11': return `${p.H}:${p.m}:${p.s}`;
      case 'datetime12': return `${ap}${p.h12}:${p.m}`;
      case 'datetime13': return `${ap}${p.h12}:${p.m}:${p.s}`;
      default: return `${p.y}/${p.M}/${p.d}`;
    }
  }
  const dmy = lang !== 'en-US' && L !== 'en' ? true : lang === 'en-GB';
  const short = dmy ? `${pad(p.d)}/${pad(p.M)}/${p.y}` : `${p.M}/${p.d}/${p.y}`;
  switch (format) {
    case 'datetime2': return dmy ? `${p.dddd}, ${p.d} ${p.MMMM} ${p.y}` : `${p.dddd}, ${p.MMMM} ${p.d}, ${p.y}`;
    case 'datetime3': return `${p.d} ${p.MMMM} ${p.y}`;
    case 'datetime4': return `${p.MMMM} ${p.d}, ${p.y}`;
    case 'datetime5': return `${p.d}-${p.MMM}-${String(p.y).slice(2)}`;
    case 'datetime6': return `${p.MMMM} ${String(p.y).slice(2)}`;
    case 'datetime7': return `${p.MMM}-${String(p.y).slice(2)}`;
    case 'datetime8': return `${short} ${p.h12}:${p.m} ${p.ampm}`;
    case 'datetime9': return `${short} ${p.h12}:${p.m}:${p.s} ${p.ampm}`;
    case 'datetime10': return `${p.H}:${p.m}`;
    case 'datetime11': return `${p.H}:${p.m}:${p.s}`;
    case 'datetime12': return `${p.h12}:${p.m} ${p.ampm}`;
    case 'datetime13': return `${p.h12}:${p.m}:${p.s} ${p.ampm}`;
    default: return short;
  }
}

/** UI language → default field language. */
export const fieldLangFor = (uiLang) => (uiLang === 'ko' ? 'ko-KR' : 'en-US');

/** The value a field shows. */
export function fieldText(field, { now = new Date(), slideNo = 0, slideCount = 0, lang = 'en' } = {}) {
  if (!field) return '';
  switch (field.kind) {
    case 'slidenum': return slideNo ? String(slideNo) : '‹#›';
    case 'slidecount': return slideCount ? String(slideCount) : '‹N›';
    case 'datetime': return formatDate(field.format || 'datetime1', now, field.lang || fieldLangFor(lang));
    default: return '';
  }
}

export function hasFields(tb) {
  return !!tb?.paragraphs?.some((p) => p.runs?.some((r) => r.field));
}

/** A copy of the body whose field runs show their current value (no copy when there is none). */
export function applyFields(tb, ctx) {
  if (!hasFields(tb)) return tb;
  return { ...tb, paragraphs: tb.paragraphs.map((p) => (p.runs.some((r) => r.field) ? { ...p, runs: p.runs.map((r) => (r.field ? { ...r, text: fieldText(r.field, ctx) || r.text } : r)) } : p)) };
}

/** Update the stored text of every field run of a document (before a save / export): mutates. */
export function refreshDocFields(doc, { now = new Date(), lang = 'en' } = {}) {
  const count = doc.slides.length;
  const walk = (list, slideNo) => {
    for (const e of list || []) {
      const bodies = [];
      if (e.text?.paragraphs) bodies.push(e.text);
      if (e.type === 'table') for (const r of e.rows || []) for (const c of r.cells || []) if (c.text?.paragraphs) bodies.push(c.text);
      for (const tb of bodies) for (const p of tb.paragraphs) for (const r of p.runs) if (r.field) r.text = fieldText(r.field, { now, slideNo, slideCount: count, lang });
      if (e.children) walk(e.children, slideNo);
    }
  };
  doc.slides.forEach((s, i) => walk(s.elements, i + 1));
  return doc;
}
