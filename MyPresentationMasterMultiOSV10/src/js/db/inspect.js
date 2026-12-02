// Inspect Document, Check Compatibility and document statistics (DOM-free, unit-tested).
//
// inspectDoc(doc)             → [{ id, count, items: [text] }] for each category below
// removeCategory(doc, id)     → removes that content (in place), returns how many things went
// compatibilityIssues(doc)    → [{ feature, count, slides: [n] }] what PowerPoint (.pptx) loses
// docStatistics(doc, media)   → slides, hidden, words, paragraphs, notes, comments, media count/bytes …

const walk = (list, fn, parent = null) => { for (const e of list || []) { fn(e, parent); if (e.type === 'group') walk(e.children, fn, e); } };

export function textOf(el) {
  if (!el) return '';
  if (el.text?.paragraphs) return el.text.paragraphs.map((p) => (p.runs || []).map((r) => r.text || '').join('')).join('\n');
  if (el.type === 'table') return (el.rows || []).map((r) => (r.cells || []).map((c) => textOf(c)).join(' ')).join('\n');
  return '';
}
const words = (s) => String(s || '').split(/\s+/).filter(Boolean).length;

export const PROPERTY_FIELDS = ['subject', 'manager', 'company', 'category', 'keywords', 'comments', 'status', 'lastModifiedBy'];
export const INSPECT_CATEGORIES = ['comments', 'properties', 'notes', 'hiddenSlides', 'offSlide', 'invisible', 'customData', 'recordings'];

/** Elements wholly outside the slide (rotation ignored, like PowerPoint's inspector). */
function isOffSlide(e, size) {
  return e.x + e.w <= 0 || e.y + e.h <= 0 || e.x >= size.w || e.y >= size.h;
}
const hasKeys = (o) => o && typeof o === 'object' && Object.keys(o).length > 0;

export function inspectDoc(doc) {
  const out = Object.fromEntries(INSPECT_CATEGORIES.map((id) => [id, { id, count: 0, items: [] }]));
  const add = (id, text) => { out[id].count++; if (out[id].items.length < 12) out[id].items.push(text); };
  doc.slides.forEach((s, i) => {
    const n = i + 1;
    for (const c of s.comments || []) { add('comments', `${n}: ${c.author || ''} — ${String(c.text || '').slice(0, 50)}`); for (const r of c.replies || []) add('comments', `${n}: ${r.author || ''} — ${String(r.text || '').slice(0, 50)}`); }
    if (String(s.notes || '').trim()) add('notes', `${n}: ${String(s.notes).trim().slice(0, 50)}`);
    if (s.hidden) add('hiddenSlides', `${n}`);
    walk(s.elements, (e, parent) => {
      if (!parent && isOffSlide(e, doc.size)) add('offSlide', `${n}: ${e.name || e.type}`);
      if (e.hidden) add('invisible', `${n}: ${e.name || e.type}`);
      if (hasKeys(e.tags)) add('customData', `${n}: ${e.name || e.type}`);
      if (e.recording) add('recordings', `${n}: ${e.name || e.type}`);
    });
    if (hasKeys(s.tags)) add('customData', `${n}`);
    if (s.recording || s.audio) add('recordings', `${n}`);
    if (Array.isArray(s.ink) && s.ink.length) add('recordings', `${n}: ink`);
  });
  if (hasKeys(doc.customData)) add('customData', Object.keys(doc.customData).join(', '));
  if (doc.author) add('properties', `author: ${doc.author}`);
  for (const k of PROPERTY_FIELDS) if (doc.properties?.[k]) add('properties', `${k}: ${String(doc.properties[k]).slice(0, 40)}`);
  for (const c of doc.properties?.custom || []) add('properties', `${c.name}: ${c.value}`);
  return INSPECT_CATEGORIES.map((id) => out[id]);
}

export function removeCategory(doc, id) {
  let n = 0;
  const filterEls = (list, drop) => (list || []).filter((e) => {
    if (drop(e)) { n++; return false; }
    if (e.type === 'group') e.children = filterEls(e.children, drop);
    return true;
  });
  switch (id) {
    case 'comments':
      for (const s of doc.slides) { n += (s.comments || []).length; s.comments = []; }
      break;
    case 'properties':
      if (doc.author) { doc.author = ''; n++; }
      doc.properties ||= {};
      for (const k of PROPERTY_FIELDS) if (doc.properties[k]) { doc.properties[k] = ''; n++; }
      n += (doc.properties.custom || []).length;
      doc.properties.custom = [];
      // personal information in comments: authors become "Author"
      for (const s of doc.slides) for (const c of s.comments || []) { c.author = 'Author'; for (const r of c.replies || []) r.author = 'Author'; }
      break;
    case 'notes':
      for (const s of doc.slides) if (String(s.notes || '').trim()) { s.notes = ''; n++; }
      break;
    case 'hiddenSlides': {
      const keep = doc.slides.filter((s) => !s.hidden);
      n = doc.slides.length - keep.length;
      if (!keep.length && doc.slides.length) { keep.push(doc.slides[0]); keep[0].hidden = false; n--; }
      const gone = new Set(doc.slides.filter((s) => !keep.includes(s)).map((s) => s.id));
      doc.slides = keep;
      doc.sections = (doc.sections || []).filter((sec) => !gone.has(sec.start));
      break;
    }
    case 'offSlide':
      for (const s of doc.slides) {
        const gone = new Set();
        s.elements = (s.elements || []).filter((e) => { if (isOffSlide(e, doc.size)) { n++; gone.add(e.id); return false; } return true; });
        s.animations = (s.animations || []).filter((a) => !gone.has(a.target));
      }
      break;
    case 'invisible':
      for (const s of doc.slides) {
        s.elements = filterEls(s.elements, (e) => !!e.hidden);
        const ids = new Set(); walk(s.elements, (e) => ids.add(e.id));
        s.animations = (s.animations || []).filter((a) => ids.has(a.target));
      }
      break;
    case 'customData':
      if (hasKeys(doc.customData)) { n++; doc.customData = {}; }
      for (const s of doc.slides) {
        if (hasKeys(s.tags)) { n++; delete s.tags; }
        walk(s.elements, (e) => { if (hasKeys(e.tags)) { n++; delete e.tags; } });
      }
      break;
    case 'recordings':
      for (const s of doc.slides) {
        if (s.recording) { n++; delete s.recording; }
        if (s.audio) { n++; delete s.audio; }
        if (Array.isArray(s.ink) && s.ink.length) { n++; delete s.ink; }
        s.elements = filterEls(s.elements, (e) => !!e.recording);
      }
      break;
    default: throw new Error(`unknown category ${id}`);
  }
  return n;
}

// ── compatibility with PowerPoint (.pptx) — what the core's exporter cannot keep (Architecture.md §3) ──
const PPTX_ENTRANCE = new Set(['appear', 'fade', 'fly', 'wipe', 'split', 'dissolve', 'zoom', 'pop', 'grow', 'float', 'rise', 'drop', 'bounce', 'spin']);
const PPTX_EXIT = new Set(['disappear', 'fade', 'fly', 'wipe', 'split', 'dissolve', 'zoom', 'shrink', 'float', 'drop', 'spin']);
const PPTX_EMPHASIS = new Set(['spin', 'grow', 'teeter', 'transparency', 'pulse']);
const NEW_TRANSITIONS = new Set(['transform', 'cube', 'flip', 'doors', 'gallery', 'swap', 'rotate', 'reveal']);

export function compatibilityIssues(doc) {
  const found = new Map();
  const add = (feature, n) => { const f = found.get(feature) || { feature, count: 0, slides: [] }; f.count++; if (n && !f.slides.includes(n)) f.slides.push(n); found.set(feature, f); };
  doc.slides.forEach((s, i) => {
    const n = i + 1;
    walk(s.elements, (e) => {
      if (e.type === 'icon') add('icon', n);
      const f = e.filters || {};
      if ((f.saturate != null && f.saturate !== 1) || f.sepia || f.blur) add('imageFilter', n);
    });
    for (const a of s.animations || []) {
      const ok = a.kind === 'entrance' ? PPTX_ENTRANCE.has(a.effect) : a.kind === 'exit' ? PPTX_EXIT.has(a.effect) : a.kind === 'emphasis' ? PPTX_EMPHASIS.has(a.effect) : true;
      if (!ok) add('animation', n);
    }
    if (NEW_TRANSITIONS.has(s.transition?.effect)) add('transition2010', n);
    for (const c of s.comments || []) { if ((c.replies || []).length) add('commentReplies', n); if (c.resolved) add('commentResolved', n); }
  });
  if (doc.protection?.modify) add('modifyPassword', 0);
  if (doc.protection?.final) add('markFinal', 0);
  if (hasKeys(doc.customData)) add('customData', 0);
  return [...found.values()];
}

// ── statistics (File › Info, Properties) ──
export function docStatistics(doc, media) {
  let w = 0, paragraphs = 0, notesWords = 0, notesSlides = 0, comments = 0, objects = 0, hidden = 0;
  for (const s of doc.slides) {
    if (s.hidden) hidden++;
    walk(s.elements, (e) => {
      objects++;
      if (e.text?.paragraphs) { paragraphs += e.text.paragraphs.filter((p) => (p.runs || []).some((r) => (r.text || '').trim())).length; }
      w += words(textOf(e));
    });
    if (String(s.notes || '').trim()) { notesSlides++; notesWords += words(s.notes); }
    comments += (s.comments || []).reduce((k, c) => k + 1 + (c.replies || []).length, 0);
  }
  let mediaBytes = 0, mediaCount = 0;
  if (media) for (const [id, m] of media) { if (doc.media?.[id] || !doc.media) { mediaCount++; mediaBytes += m.data?.length || 0; } }
  return { slides: doc.slides.length, hidden, words: w, paragraphs, notesSlides, notesWords, comments, objects, mediaCount, mediaBytes };
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
