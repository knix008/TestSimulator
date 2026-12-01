// Proofing over the document model (DOM-free, unit tested): where the text is, which
// language each run is in, spelling issues, replacing a range of a paragraph across runs,
// and word count statistics.
import { walkElements, plainText } from '../core/model.js';
import { tokenize, shouldCheck } from './spellEngine.js';

/**
 * Every text body of a slide: [{ el, cell: {r,c}|null, tb }] (groups and table cells included).
 */
export function slideTextBodies(slide) {
  const out = [];
  walkElements(slide.elements, (e) => {
    if (e.type === 'table') e.rows.forEach((row, r) => row.cells.forEach((c, ci) => { if (c.text && !c.merged) out.push({ el: e, cell: { r, c: ci }, tb: c.text }); }));
    else if (e.text?.paragraphs) out.push({ el: e, cell: null, tb: e.text });
  });
  return out;
}

/** The run that holds character `offset` of a paragraph (end of text → last run). */
export function runAt(p, offset) {
  let pos = 0;
  for (const r of p.runs) {
    const n = r.text.length;
    if (offset < pos + n) return r;
    pos += n;
  }
  return p.runs.at(-1);
}

/**
 * Replace characters [start, end) of a paragraph with `text`, keeping run formatting: the
 * replacement takes the formatting of the run where the range starts.
 */
export function replaceInParagraph(p, start, end, text) {
  const runs = [];
  let pos = 0, placed = false;
  for (const r of p.runs) {
    const a = pos, b = pos + r.text.length;
    pos = b;
    if (b <= start || a >= end) {
      // untouched (a zero-length range at a run boundary goes into the run that starts there)
      if (!placed && start === end && a === start && b > a) { runs.push({ ...r, text: text + r.text }); placed = true; continue; }
      runs.push(r);
      continue;
    }
    const before = r.text.slice(0, Math.max(0, start - a));
    const after = r.text.slice(Math.max(0, Math.min(r.text.length, end - a)));
    if (!placed) { runs.push({ ...r, text: before + text + after }); placed = true; } else if (after || before) runs.push({ ...r, text: before + after });
  }
  if (!placed) {
    const last = runs.at(-1) || { text: '' };
    if (runs.length) runs[runs.length - 1] = { ...last, text: last.text + text }; else runs.push({ text });
  }
  const kept = runs.filter((r, i) => r.text || i === 0);
  p.runs = kept.length ? kept : [{ ...(p.runs[0] || {}), text: '' }];
  return p;
}

/** Paragraph plain text. */
export const paraText = (p) => p.runs.map((r) => r.text).join('');

/**
 * Language of a word: the run's `lang` (BCP 47), else by script (Hangul → ko), else the
 * document default. Returns null when the run says "do not check" (noProof / lang 'zxx').
 */
export function wordLang(run, script, docLang = 'en-US') {
  if (run?.noProof || run?.lang === 'zxx') return null;
  if (run?.lang) {
    // a Hangul word inside a run marked English is still Korean (mixed text)
    if (script === 'hangul' && !/^ko/i.test(run.lang)) return 'ko-KR';
    if (script === 'latin' && /^ko/i.test(run.lang)) return docLang && !/^ko/i.test(docLang) ? docLang : 'en-US';
    return run.lang;
  }
  return script === 'hangul' ? 'ko-KR' : (docLang || 'en-US');
}

const occKey = (it) => `${it.slideId}|${it.elId || 'notes'}|${it.cell ? `${it.cell.r},${it.cell.c}` : ''}|${it.para}|${it.start}|${it.word}`;
export { occKey };

/**
 * Spelling issues of a document.
 *  checkerFor(lang) → engine with check(word) / suggest(word), or null (no dictionary)
 *  opts: { ignoreUpper, ignoreDigits, notes: true, ignored: Set(lowercase words), ignoredOnce: Set(occKey), slides: [ids] }
 * → [{ slideId, slideIndex, elId, cell, para, start, end, word, lang, notes }]
 */
export function findSpellingIssues(doc, checkerFor, opts = {}) {
  const out = [];
  const ignored = opts.ignored || new Set();
  const once = opts.ignoredOnce || new Set();
  const docLang = doc.proofLang || 'en-US';
  doc.slides.forEach((s, si) => {
    if (opts.slides && !opts.slides.includes(s.id)) return;
    for (const { el, cell, tb } of slideTextBodies(s)) {
      tb.paragraphs.forEach((p, pi) => {
        const text = paraText(p);
        for (const tok of tokenize(text)) {
          if (!shouldCheck(tok, opts)) continue;
          const lang = wordLang(runAt(p, tok.start), tok.script, docLang);
          if (!lang) continue;
          const eng = checkerFor(lang);
          if (!eng || ignored.has(tok.word.toLowerCase())) continue;
          if (eng.check(tok.word, { afterDigits: /\d$/.test(text.slice(0, tok.start)) })) continue;
          const it = { slideId: s.id, slideIndex: si, elId: el.id, cell, para: pi, start: tok.start, end: tok.end, word: tok.word, lang, notes: false };
          if (once.has(occKey(it))) continue;
          out.push(it);
        }
      });
    }
    if (opts.notes !== false && s.notes) {
      s.notes.split('\n').forEach((line, pi) => {
        for (const tok of tokenize(line)) {
          if (!shouldCheck(tok, opts)) continue;
          const lang = tok.script === 'hangul' ? 'ko-KR' : docLang;
          const eng = checkerFor(lang);
          if (!eng || ignored.has(tok.word.toLowerCase()) || eng.check(tok.word, { afterDigits: /\d$/.test(line.slice(0, tok.start)) })) continue;
          const it = { slideId: s.id, slideIndex: si, elId: null, cell: null, para: pi, start: tok.start, end: tok.end, word: tok.word, lang, notes: true };
          if (!once.has(occKey(it))) out.push(it);
        }
      });
    }
  });
  return out;
}

/** The paragraph an issue points at (model object), or null. */
export function issueParagraph(doc, it) {
  const s = doc.slides.find((x) => x.id === it.slideId);
  if (!s || it.notes) return null;
  let el = null;
  walkElements(s.elements, (e) => { if (e.id === it.elId) el = e; });
  if (!el) return null;
  const tb = it.cell ? el.rows?.[it.cell.r]?.cells?.[it.cell.c]?.text : el.text;
  return tb?.paragraphs?.[it.para] || null;
}

/** Replace one issue's word in the document (model only; the caller wraps it in store.change). True when replaced. */
export function applyReplacement(doc, it, text) {
  if (it.notes) {
    const s = doc.slides.find((x) => x.id === it.slideId);
    if (!s) return false;
    const lines = s.notes.split('\n');
    const line = lines[it.para] ?? '';
    if (line.slice(it.start, it.end) !== it.word) return false;
    lines[it.para] = line.slice(0, it.start) + text + line.slice(it.end);
    s.notes = lines.join('\n');
    return true;
  }
  const p = issueParagraph(doc, it);
  if (!p || paraText(p).slice(it.start, it.end) !== it.word) return false;
  replaceInParagraph(p, it.start, it.end, text);
  return true;
}

/** Replace every whole-word occurrence of `word` (exact case) in the document. Returns the count. */
export function replaceAllWord(doc, word, text) {
  let n = 0;
  const re = new RegExp(`(?<![\\p{L}\\p{N}'])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu');
  for (const s of doc.slides) {
    for (const { tb } of slideTextBodies(s)) for (const p of tb.paragraphs) {
      const hits = [...paraText(p).matchAll(re)].reverse();
      for (const m of hits) { replaceInParagraph(p, m.index, m.index + word.length, text); n++; }
    }
    if (s.notes && re.test(s.notes)) { re.lastIndex = 0; s.notes = s.notes.replace(re, () => { n++; return text; }); }
    re.lastIndex = 0;
  }
  return n;
}

/** Set a run property on every run of the document (Change language of all text). */
export function setAllRuns(doc, props) {
  let n = 0;
  const apply = (tb) => { for (const p of tb.paragraphs) for (const r of p.runs) { for (const [k, v] of Object.entries(props)) { if (v === null || v === undefined || v === false || v === '') delete r[k]; else r[k] = v; } n++; } };
  for (const s of doc.slides) for (const { tb } of slideTextBodies(s)) apply(tb);
  for (const { tb } of slideTextBodies({ elements: doc.master?.elements || [] })) apply(tb);
  return n;
}

// ── word count / statistics ──

const countWords = (s) => {
  let n = 0;
  for (const tok of tokenize(s)) if (tok.script !== 'number' || tok.word.length) n++;
  return n;
};

/** Statistics like PowerPoint's Properties › Statistics and Word Count. */
export function wordStats(doc) {
  const per = [];
  const tot = { slides: doc.slides.length, hiddenSlides: 0, words: 0, chars: 0, charsNoSpaces: 0, paragraphs: 0, lines: 0, notesWords: 0, notesPages: 0, images: 0, charts: 0, tables: 0, media: 0, shapes: 0, textBoxes: 0, korean: 0, latin: 0, sections: (doc.sections || []).length };
  doc.slides.forEach((s, i) => {
    const st = { index: i + 1, title: '', words: 0, chars: 0, paragraphs: 0, notesWords: countWords(s.notes || '') };
    if (s.hidden) tot.hiddenSlides++;
    for (const { tb } of slideTextBodies(s)) {
      for (const p of tb.paragraphs) {
        const txt = paraText(p);
        if (!txt.trim()) continue;
        st.paragraphs++;
        st.words += countWords(txt);
        st.chars += txt.length;
        tot.charsNoSpaces += txt.replace(/\s/g, '').length;
        tot.lines += txt.split('\n').length;
        for (const tok of tokenize(txt)) { if (tok.script === 'hangul') tot.korean++; else if (tok.script === 'latin') tot.latin++; }
      }
    }
    walkElements(s.elements, (e) => {
      if (e.type === 'image') tot.images++;
      else if (e.type === 'chart') tot.charts++;
      else if (e.type === 'table') tot.tables++;
      else if (e.type === 'media') tot.media++;
      else if (e.type === 'shape' || e.type === 'freeform' || e.type === 'line' || e.type === 'icon') tot.shapes++;
      else if (e.type === 'text') tot.textBoxes++;
    });
    const titleEl = s.elements.find((e) => e.placeholder === 'title');
    st.title = titleEl ? plainText(titleEl.text).split('\n')[0] : '';
    tot.words += st.words; tot.chars += st.chars; tot.paragraphs += st.paragraphs; tot.notesWords += st.notesWords;
    if ((s.notes || '').trim()) tot.notesPages++;
    per.push(st);
  });
  return { total: tot, slides: per };
}

// ── translation: keep run formatting with <rN>…</rN> tags ──

const runKey = (r) => JSON.stringify({ ...r, text: undefined });
/** Encode a paragraph for translation: one run → its text; several → <r0>…</r0><r1>…</r1>. */
export function encodePara(p) {
  const runs = p.runs.filter((r) => r.text);
  if (runs.length <= 1 || runs.every((r) => runKey(r) === runKey(runs[0]))) return { text: paraText(p), tagged: false };
  return { text: p.runs.map((r, i) => (r.text ? `<r${i}>${r.text}</r${i}>` : '')).join(''), tagged: true };
}
/** Write a translated string back into a paragraph's runs (lang = the target language tag). */
export function decodePara(p, out, tagged, lang) {
  const setLang = (r) => { if (lang) r.lang = lang; return r; };
  if (tagged) {
    const parts = new Map();
    let rest = String(out);
    for (const m of String(out).matchAll(/<r(\d+)>([\s\S]*?)<\/r\1>/g)) { parts.set(Number(m[1]), m[2]); rest = rest.replace(m[0], ''); }
    if (parts.size) {
      // text the model left outside the tags goes to the nearest following run
      let pending = '';
      const leftovers = String(out).split(/<r\d+>[\s\S]*?<\/r\d+>/);
      p.runs.forEach((r, i) => { if (parts.has(i)) { r.text = (leftovers.shift() || '') + parts.get(i); } else if (r.text) r.text = ''; setLang(r); });
      pending = leftovers.join('');
      if (pending.trim()) { const last = [...p.runs].reverse().find((r) => r.text) || p.runs[0]; last.text += pending; }
      const kept = p.runs.filter((r, i) => r.text || i === 0);
      p.runs = kept;
      return;
    }
  }
  const first = p.runs.find((r) => r.text) || p.runs[0];
  p.runs = [setLang({ ...first, text: String(out).replace(/<\/?r\d+>/g, '') })];
}


/** Validate an AI plan: every slide exactly once. → { order: [index], sections: [{ name, startIndex }] } | null */
export function normalizePlan(plan, n) {
  const secs = Array.isArray(plan?.sections) ? plan.sections : [];
  const order = [];
  const sections = [];
  for (const sec of secs) {
    const idx = (sec.slides || []).map((x) => Number(x) - 1).filter((i) => Number.isInteger(i) && i >= 0 && i < n && !order.includes(i));
    if (!idx.length) continue;
    sections.push({ name: String(sec.name || '').slice(0, 60) || `Section ${sections.length + 1}`, startIndex: order.length });
    order.push(...idx);
  }
  for (let i = 0; i < n; i++) if (!order.includes(i)) order.push(i);
  return order.length === n ? { order, sections } : null;
}

