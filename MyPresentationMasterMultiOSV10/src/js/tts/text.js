// What a slide says aloud (package tts) — DOM-free, unit tested.
// The speaker notes (slide.notes, one paragraph per line) and optionally the slide's own text
// (titles / body in reading order) become paragraphs → sentences, grouped by build step:
// with builds, notes paragraph i is read at build step min(i, steps − 1) (the click advances
// with the speech); without builds everything is read, then the slide advances.
import { walkElements, plainText } from '../core/model.js';

/** Hangul → ko, kana → ja, Cyrillic → ru, … else the fallback. */
export function detectLang(text, fallback = 'en') {
  const s = String(text || '');
  if (/[가-힣ᄀ-ᇿ㄰-㆏]/.test(s)) return 'ko';
  if (/[぀-ヿ]/.test(s)) return 'ja';
  if (/[Ѐ-ӿ]/.test(s)) return /[іїєґ]/i.test(s) ? 'uk' : 'ru';
  if (/[Ͱ-Ͽ]/.test(s)) return 'el';
  if (/[؀-ۿ]/.test(s)) return 'ar';
  if (/[ऀ-ॿ]/.test(s)) return 'hi';
  if (/[一-鿿]/.test(s)) return 'ja';
  return fallback;
}

/** Text the engine should not read: URLs, bracketed stage directions, runs of symbols. */
export function speakable(text) {
  return String(text || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[•▪◦●■□◆◇►▶➤✓✔✗✘★☆]/g, ' ')
    .replace(/[\t ]+/g, ' ')
    .trim();
}

/** A paragraph → sentences [{ text, start, end }] (offsets in the paragraph). */
export function splitSentences(text) {
  const s = String(text || '');
  const out = [];
  const re = /[^.!?。！？…\n]+(?:[.!?。！？…]+["'”’)\]]*|$)/g;
  let m;
  while ((m = re.exec(s))) {
    if (!m[0]) { re.lastIndex++; continue; }
    let start = m.index, end = m.index + m[0].length;
    while (start < end && /\s/.test(s[start])) start++;
    while (end > start && /\s/.test(s[end - 1])) end--;
    // "e.g." / "3.5" / "Mr." do not end a sentence: glue to the next piece
    const prev = out.at(-1);
    if (prev && (/(^|[\s(])(etc|Mr|Mrs|Ms|Dr|Prof|vs|No|St|Jr|Sr|Inc|Ltd)\.$/i.test(prev.text) || /(^|[\s(])(\p{L}\.){1,3}$/u.test(prev.text) ||(/\d\.$/.test(prev.text) && /^\d/.test(s.slice(start))))) {
      prev.end = end; prev.text = s.slice(prev.start, end);
      continue;
    }
    if (end > start && /[\p{L}\p{N}]/u.test(s.slice(start, end))) out.push({ text: s.slice(start, end), start, end });
  }
  return out;
}

/** The slide's own text in reading order: [paragraph text]. */
export function slideTextParagraphs(slide) {
  const ids = (slide.elements || []).map((e) => e.id);
  const set = new Set(ids);
  const ro = (slide.readingOrder || []).filter((id) => set.has(id));
  const order = [...ro, ...ids.filter((id) => !ro.includes(id))];
  const rank = (id) => { const i = order.indexOf(id); return i < 0 ? 1e6 : i; };
  const bodies = [];
  walkElements(slide.elements || [], (e) => {
    if (e.hidden || e.alt?.decorative) return;
    if (e.type === 'table') e.rows?.forEach((row) => row.cells?.forEach((c) => { if (c.text && !c.merged) bodies.push({ el: e, tb: c.text }); }));
    else if (e.text?.paragraphs) bodies.push({ el: e, tb: e.text });
  });
  // a group's children sort with their group
  const top = (e) => { let r = rank(e.id); if (r === 1e6) { for (const s of slide.elements || []) { let hit = false; walkElements([s], (x) => { if (x.id === e.id) hit = true; }); if (hit) { r = rank(s.id); break; } } } return r; };
  bodies.sort((a, b) => top(a.el) - top(b.el));
  const out = [];
  for (const { tb } of bodies) for (const p of plainText(tb).split('\n')) if (p.trim()) out.push(p);
  return out;
}

/** The notes as paragraphs (blank ones kept, so an index is the notes paragraph index). */
export function notesParagraphs(slide) {
  const s = String(slide?.notes || '');
  return s.trim() ? s.split(/\r?\n/) : [];
}

/**
 * plan(slide, { source: 'notes' | 'notesSlide' | 'slide', steps, lang }) →
 *   { groups: [{ step, items: [{ kind: 'notes'|'slide', para, start, end, text, speak, lang }] }], empty }
 * `para` is the paragraph index within the notes (kind notes) or the slide text (kind slide).
 */
export function planSlide(slide, { source = 'notes', steps = 1, lang = 'auto', fallbackLang = 'en' } = {}) {
  const nSteps = Math.max(1, steps | 0);
  const groups = Array.from({ length: nSteps }, (_, i) => ({ step: i, items: [] }));
  const sentencesOf = (kind, paras) => paras.map((text, para) => splitSentences(text).map((s) => {
    const speak = speakable(s.text);
    return speak ? { kind, para, start: s.start, end: s.end, text: s.text, speak, lang: lang === 'auto' ? detectLang(speak, fallbackLang) : lang } : null;
  }).filter(Boolean)).filter((x) => x.length);
  const slideParas = source === 'notesSlide' || source === 'slide' ? sentencesOf('slide', slideTextParagraphs(slide)) : [];
  const noteParas = source === 'notes' || source === 'notesSlide' ? sentencesOf('notes', notesParagraphs(slide)) : [];
  for (const p of slideParas) groups[0].items.push(...p);
  if (nSteps === 1) for (const p of noteParas) groups[0].items.push(...p);
  else noteParas.forEach((p, i) => groups[Math.min(i, nSteps - 1)].items.push(...p));
  return { groups, empty: groups.every((g) => !g.items.length) };
}

/**
 * Timing of a narrated slide from the clip lengths: durations[g][i] seconds per item of group g.
 * Items of a group follow each other with `sentenceGap`, paragraphs with `gap`.
 * → { groupStarts: [s], duration, steps: [click times for step 1..] }
 */
export function narrationTiming(plan, durations, { gap = 0.5, sentenceGap = 0.15, lead = 0.3, tail = 0.6 } = {}) {
  let t = lead;
  const groupStarts = [], itemStarts = [];
  plan.groups.forEach((g, gi) => {
    groupStarts.push(t);
    itemStarts.push([]);
    g.items.forEach((it, i) => {
      if (i > 0) t += it.para !== g.items[i - 1].para || it.kind !== g.items[i - 1].kind ? gap : sentenceGap;
      itemStarts[gi].push(t);
      t += durations[gi]?.[i] || 0;
    });
    if (g.items.length && gi < plan.groups.length - 1) t += gap;
  });
  const duration = t + tail;
  const r3 = (x) => Math.round(x * 1000) / 1000;
  return { groupStarts, itemStarts, duration: r3(duration), steps: groupStarts.slice(1).map(r3) };
}

/** Cache key of one clip. */
export const clipKey = (text, o) => `${o.engine || 'supertonic'}|${o.model || ''}|${o.lang}|${o.voice}|${o.speed}|${o.steps || ''}|${text}`;
