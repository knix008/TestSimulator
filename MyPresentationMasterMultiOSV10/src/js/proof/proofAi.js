// AI parts of proofing (Settings › AI provider: local AI server by default, or a cloud provider):
// grammar & style and Korean spelling checks, thesaurus, Smart Lookup / Define, and
// translation of a selection, a slide or the whole deck that keeps the run formatting.
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { chat, extractJson } from '../ai/ai.js';
import { slideTextBodies, paraText } from './proofCore.js';
import { langInfo } from './languages.js';
import { session } from './proofSettings.js';

const uiLangName = () => (getLang() === 'ko' ? 'Korean' : 'English');

/** A friendly error for "no AI" (offline, no model, no key). */
export function aiErrorText(e) {
  const msg = String(e?.message || e || '');
  return `${t('proof.aiOffline')}\n(${msg})`;
}

async function ask(prompt, { system = '', json = true, signal } = {}) {
  const out = await chat([{ role: 'user', content: prompt }], { system, json, signal, maxTokens: 4000 });
  return json ? extractJson(out) : out.trim();
}

// ── grammar / style / Korean spelling ──

/** Paragraph items of slides: [{ key: {slideId, elId, cell, para}, text }] */
function paragraphItems(slides) {
  const items = [];
  for (const s of slides) for (const { el, cell, tb } of slideTextBodies(s)) tb.paragraphs.forEach((p, para) => {
    const text = paraText(p);
    if (text.trim().length > 1) items.push({ key: { slideId: s.id, elId: el.id, cell, para }, text });
  });
  return items;
}

/**
 * Ask the AI for spelling / grammar / style problems. kind: 'grammar' (any language) |
 * 'korean' (Korean spelling and spacing, 맞춤법·띄어쓰기). Results are kept in session.aiIssues
 * (blue squiggles, Spelling pane) and returned.
 */
export async function aiProofCheck({ scope = 'slide', kind = 'grammar', signal } = {}) {
  const slides = scope === 'deck' ? store.doc.slides : [store.slide];
  const items = paragraphItems(slides).filter((x) => kind !== 'korean' || /[가-힣]/.test(x.text));
  if (!items.length) return [];
  const found = [];
  for (let i = 0; i < items.length; i += 40) {
    const chunk = items.slice(i, i + 40);
    const prompt = kind === 'korean'
      ? `너는 한국어 교정 전문가다. 아래 각 문단에서 맞춤법, 띄어쓰기, 문법 오류를 찾아라. 문체나 내용은 바꾸지 마라.
JSON만 답하라: {"issues":[{"i": 문단 번호, "text": "문단에 그대로 있는 틀린 부분", "suggestion": "고친 표현", "reason": "짧은 이유(한국어)"}]}. 오류가 없으면 {"issues":[]}.
문단:
${chunk.map((x, k) => `${k}: ${x.text}`).join('\n')}`
      : `You are a careful proofreader. For each numbered paragraph of slide text, find grammar, punctuation, word-choice and style problems (also obvious spelling mistakes). Slide text is often short bullet fragments: do not flag missing verbs or periods in fragments. Do not rewrite content.
Answer with JSON only: {"issues":[{"i": paragraph number, "text": "the exact wrong words as they appear", "suggestion": "the corrected words", "reason": "a short reason in ${uiLangName()}"}]} — or {"issues":[]}.
Paragraphs:
${chunk.map((x, k) => `${k}: ${x.text}`).join('\n')}`;
    const res = await ask(prompt, { signal });
    for (const is of res?.issues || []) {
      const it = chunk[Number(is.i)];
      if (!it || !is.text || is.suggestion == null || is.text === is.suggestion) continue;
      const start = it.text.indexOf(is.text);
      if (start < 0) continue;
      found.push({ ...it.key, start, end: start + is.text.length, word: String(is.text), suggestion: String(is.suggestion), reason: String(is.reason || ''), kind: kind === 'korean' ? 'spelling' : 'grammar', lang: kind === 'korean' ? 'ko-KR' : '' });
    }
  }
  const ids = new Set(slides.map((s) => s.id));
  session.aiIssues = [...session.aiIssues.filter((x) => !ids.has(x.slideId) || (kind === 'korean') !== (x.lang === 'ko-KR')), ...found];
  return found;
}

// ── thesaurus, define, smart lookup ──

/** { senses: [{ sense, synonyms: [] }], antonyms: [] } */
export async function thesaurus(word, context = '', { signal } = {}) {
  const lang = /[가-힣]/.test(word) ? 'Korean' : 'the language of the word';
  const r = await ask(`Thesaurus for the word or phrase "${word}"${context ? ` as used in: "${context.slice(0, 300)}"` : ''}.
Give synonyms in ${lang}, grouped by meaning (up to 4 meanings, up to 8 synonyms each, best first), and up to 6 antonyms.
Explain each meaning in a few words in ${uiLangName()}.
JSON only: {"senses":[{"sense": string, "synonyms": [string]}], "antonyms": [string]}`, { signal });
  return { senses: (r?.senses || []).filter((s) => s && Array.isArray(s.synonyms)).map((s) => ({ sense: String(s.sense || ''), synonyms: s.synonyms.map(String).filter(Boolean) })), antonyms: (r?.antonyms || []).map(String).filter(Boolean) };
}

/** kind: 'define' (dictionary definition) | 'lookup' (Smart Lookup: explanation, facts, related topics) → text */
export async function lookup(term, kind = 'define', context = '', { signal } = {}) {
  const prompt = kind === 'define'
    ? `Give a dictionary entry for "${term}" in ${uiLangName()}: part of speech, pronunciation (IPA, if a word), 1-3 numbered definitions with a short example sentence each. Plain text, no markdown headings.`
    : `Smart Lookup for "${term}"${context ? ` (in a presentation about: ${context.slice(0, 300)})` : ''}. In ${uiLangName()}: a 2-3 sentence explanation, then 3-5 key facts as "- " bullets, then a line "Related:" with 3-5 related topics. Plain text. Say so if you are not sure.`;
  return ask(prompt, { json: false, signal });
}

// ── translation ──

import { encodePara, decodePara } from './proofCore.js';
export { encodePara, decodePara };

/** Translate an array of strings (tags kept) into a language → array of the same length. */
export async function translateStrings(list, targetCode, { signal } = {}) {
  const info = langInfo(targetCode);
  const name = info?.ai || targetCode;
  const out = [];
  for (let i = 0; i < list.length; i += 30) {
    const chunk = list.slice(i, i + 30);
    const r = await ask(`Translate each string of this JSON array into ${name}. Keep every <rN>…</rN> tag around the words that correspond to it, keep line breaks, numbers, names, URLs, e-mail addresses and code as they are. Natural, concise presentation style.
Return JSON only: {"items": [exactly ${chunk.length} strings, same order]}.
${JSON.stringify(chunk)}`, { signal });
    let items = Array.isArray(r) ? r : r?.items;
    if (!Array.isArray(items) || items.length !== chunk.length) {
      // the model lost count: one by one
      items = [];
      for (const s of chunk) items.push(String(await ask(`Translate into ${name}. Keep <rN>…</rN> tags, numbers and names. Return only the translation.\n\n${s}`, { json: false, signal })).trim());
    }
    out.push(...items.map(String));
  }
  return out;
}

/**
 * Translate slides (ids) in place, keeping run formatting; also speaker notes when `notes`.
 * Model-only: call inside store.change after the strings were fetched — so this is split in
 * prepare (async, AI) and apply (sync).
 */
export async function prepareSlideTranslation(slideIds, targetCode, { notes = true, signal } = {}) {
  const jobs = [];
  for (const s of store.doc.slides.filter((x) => slideIds.includes(x.id))) {
    for (const { el, cell, tb } of slideTextBodies(s)) tb.paragraphs.forEach((p, para) => {
      if (!paraText(p).trim()) return;
      const enc = encodePara(p);
      jobs.push({ slideId: s.id, elId: el.id, cell, para, ...enc });
    });
    if (notes && s.notes?.trim()) jobs.push({ slideId: s.id, notes: true, text: s.notes, tagged: false });
  }
  const out = await translateStrings(jobs.map((j) => j.text), targetCode, { signal });
  jobs.forEach((j, i) => { j.out = out[i]; });
  return jobs;
}
export function applySlideTranslation(doc, jobs, targetCode) {
  for (const j of jobs) {
    const s = doc.slides.find((x) => x.id === j.slideId);
    if (!s) continue;
    if (j.notes) { s.notes = j.out; continue; }
    const el = findDeep(s.elements, j.elId);
    const tb = j.cell ? el?.rows?.[j.cell.r]?.cells?.[j.cell.c]?.text : el?.text;
    const p = tb?.paragraphs?.[j.para];
    if (p) decodePara(p, j.out, j.tagged, targetCode);
  }
}
function findDeep(list, id) {
  for (const e of list) { if (e.id === id) return e; if (e.type === 'group') { const f = findDeep(e.children || [], id); if (f) return f; } }
  return null;
}
