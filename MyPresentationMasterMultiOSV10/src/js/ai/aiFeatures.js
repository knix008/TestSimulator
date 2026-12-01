// AI features: generate a deck from a topic, rewrite / shorten / expand / fix / translate text,
// speaker notes, summary, title ideas, quiz slide.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { plainText, newDoc, isTextEmpty } from '../core/model.js';
import { DECK_THEMES } from '../core/deckThemes.js';
import { chat, extractJson } from './ai.js';
import { openDialog, progressBox, alertBox, toast } from '../editor/dialogs.js';
import { h, select, numField, check } from '../editor/controls.js';
import { canvas } from '../editor/canvas.js';
import * as ops from '../editor/ops.js';
import { openBuilt } from '../io/files.js';

const langName = () => (getLang() === 'ko' ? 'Korean' : 'English');

function slideText(s) {
  return s.elements.filter((e) => e.text).map((e) => plainText(e.text)).filter(Boolean).join('\n');
}
function deckOutline(doc = store.doc) {
  return doc.slides.map((s, i) => `Slide ${i + 1}:\n${slideText(s)}`).join('\n\n');
}

async function withProgress(title, fn) {
  const pg = progressBox(title);
  pg.set(null, t('ai.generating'));
  try {
    return await fn(pg.signal, (txt) => pg.set(null, txt.slice(-160)));
  } catch (e) {
    if (pg.signal.aborted) return null;
    alertBox(t('ai.failed', { msg: e.message || e }), { kind: 'error', detail: t('ai.notConnected') });
    return null;
  } finally { pg.close(); }
}

export function generateDeckDialog() {
  const st = { topic: '', audience: '', count: 8, tone: 'professional', lang: getLang(), notes: true, theme: settings.get('defaultTheme') };
  const topic = h('textarea', { class: 'dlg-text', placeholder: getLang() === 'ko' ? '예: 2027년 친환경 도시 교통 전략' : 'e.g. A green urban transport strategy for 2027' });
  topic.addEventListener('keydown', (e) => e.stopPropagation());
  const aud = h('input', { type: 'text', placeholder: getLang() === 'ko' ? '예: 시청 공무원' : 'e.g. city officials' });
  aud.addEventListener('keydown', (e) => e.stopPropagation());
  const row = (label, ...c) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...c));
  const body = h('div', { class: 'dlg-form' },
    h('div', { class: 'dlg-row top' }, h('label', { class: 'dlg-label', text: t('ai.topic') }), h('div', { class: 'dlg-ctl' }, topic)),
    row(t('ai.audience'), aud),
    row(t('ai.slideCount'), numField(8, { min: 3, max: 30, onChange: (v) => { st.count = v; } })),
    row(t('ai.tone'), select(['professional', 'friendly', 'inspiring', 'academic'].map((v) => ({ value: v, label: t(`ai.tone${v[0].toUpperCase()}${v.slice(1)}`) })), st.tone, (v) => { st.tone = v; })),
    row(t('ai.lang'), select([{ value: 'ko', label: '한국어' }, { value: 'en', label: 'English' }], st.lang, (v) => { st.lang = v; })),
    row(t('i.theme'), select(DECK_THEMES.map((th) => ({ value: th.id, label: getLang() === 'ko' ? th.ko : th.en })), st.theme, (v) => { st.theme = v; })),
    row('', check(t('ai.withNotes'), true, (v) => { st.notes = v; })),
    h('div', { class: 'dlg-hint', text: `${t('set.aiProvider')}: ${settings.get('ai').provider}` }),
  );
  openDialog({ id: 'ai-gen', title: t('ai.genTitle'), icon: 'ai', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.create'), primary: true, icon: 'ai', action: () => {
    st.topic = topic.value.trim(); st.audience = aud.value.trim();
    if (!st.topic) { topic.focus(); return false; }
    generateDeck(st);
  } }] });
}

export async function generateDeck(st) {
  const lang = st.lang === 'en' ? 'English' : 'Korean';
  const system = 'You write presentation outlines. Answer with JSON only, no commentary.';
  const prompt = `Create a presentation in ${lang}.
Topic: ${st.topic}
Audience: ${st.audience || 'general'}
Tone: ${st.tone}
Number of slides: ${st.count}
Return JSON: {"title": string, "subtitle": string, "slides": [{"title": string, "bullets": [string] (3-5 short bullets, max 12 words each), "notes": string (${st.notes ? '2-4 sentences the presenter says' : 'empty'}), "layout": "title-content"|"two-content"|"section"|"quote"|"big-number"}]}.
The first slide is the title slide (it uses "title" and "subtitle"); the last slide is a summary / next steps.`;
  const raw = await withProgress(t('ai.genTitle'), (signal, onText) => chat([{ role: 'user', content: prompt }], { system, signal, json: true, onText: (_, all) => onText(all) }));
  if (!raw) return;
  let plan;
  try { plan = extractJson(raw); } catch { alertBox(t('ai.badJson'), { kind: 'error' }); return; }
  const doc = newDoc({ theme: st.theme, preset: settings.get('defaultSize'), title: plan.title || st.topic, author: settings.get('author') });
  await openBuilt(doc);
  const items = [{ title: plan.title || st.topic, subtitle: plan.subtitle || '', bullets: [], layout: 'title', notes: '' },
    ...(plan.slides || []).slice(plan.slides?.[0]?.title === plan.title ? 1 : 0).map((s) => ({ title: s.title, bullets: (s.bullets || []).map(String), notes: s.notes || '', layout: ['title-content', 'two-content', 'section', 'quote', 'big-number'].includes(s.layout) ? (s.layout === 'two-content' ? 'title-content' : s.layout) : 'title-content' }))];
  // quote / big-number / section use body text differently: fold bullets into the subtitle / body
  for (const it of items) if (['quote', 'big-number', 'section'].includes(it.layout)) { it.subtitle = it.bullets.join(' '); if (it.layout === 'quote') { it.quote = it.title; } }
  ops.insertOutlineSlides(items, { replaceDoc: true });
  for (const [i, it] of items.entries()) {
    if (it.layout !== 'quote') continue;
    const s = store.doc.slides[i];
    const body = s.elements.find((e) => e.placeholder === 'body');
    const cap = s.elements.find((e) => e.placeholder === 'caption');
    store.change(t('ai.applied'), () => { if (body) body.text.paragraphs[0].runs[0].text = it.title; if (cap) cap.text.paragraphs[0].runs[0].text = it.bullets.join(' '); });
  }
  toast(t('ai.applied'), { kind: 'ok' });
}

const PROMPTS = {
  rewrite: (l) => `Rewrite the following slide text to be clearer and more engaging. Keep the language (${l}), keep line breaks for bullets. Return only the text.`,
  shorten: (l) => `Shorten the following slide text to about half its length, keeping the key points. Keep the language (${l}) and line breaks. Return only the text.`,
  expand: (l) => `Expand the following slide text with more specific detail (about 1.5× longer). Keep the language (${l}) and one idea per line. Return only the text.`,
  fix: () => 'Fix spelling, grammar and punctuation of the following text. Change nothing else. Return only the text.',
  toKo: () => 'Translate the following text into natural Korean. Keep line breaks. Return only the translation.',
  toEn: () => 'Translate the following text into natural English. Keep line breaks. Return only the translation.',
};

/** Text action on the selected text (while editing) or the selected objects' text. */
export async function textAction(kind) {
  let range = null, source = '';
  if (canvas.editing) {
    const s = canvas.editing.el.ownerDocument.getSelection();
    if (s.rangeCount && !s.getRangeAt(0).collapsed) { range = s.getRangeAt(0).cloneRange(); source = s.toString(); }
  }
  const els = store.selected().filter((e) => e.text && !isTextEmpty(e.text));
  if (!range && !els.length) { toast(t('ai.noSelection')); return; }
  if (!range) {
    const results = new Map();
    for (const e of els) {
      const out = await withProgress(t(`cmd.ai${kind === 'toKo' ? 'ToKo' : kind === 'toEn' ? 'ToEn' : kind[0].toUpperCase() + kind.slice(1)}`), (signal) => chat([{ role: 'user', content: `${PROMPTS[kind](langName())}\n\n${plainText(e.text)}` }], { signal }));
      if (out == null) return;
      results.set(e.id, out.trim());
    }
    if (canvas.editing) canvas.endEdit();
    ops.updateSel(t('ai.applied'), (e) => {
      const out = results.get(e.id);
      if (!out) return;
      const proto = e.text.paragraphs[0];
      e.text.paragraphs = out.split('\n').filter((l, i, a) => l.trim() || a.length === 1).map((line) => ({ ...proto, runs: [{ ...proto.runs[0], text: line.replace(/^\s*[-•*]\s+/, '') }] }));
    });
    toast(t('ai.applied'), { kind: 'ok' });
    return;
  }
  const out = await withProgress(t('menu.ai'), (signal) => chat([{ role: 'user', content: `${PROMPTS[kind](langName())}\n\n${source}` }], { signal }));
  if (out == null || !canvas.editing) return;
  const doc = canvas.editing.el.ownerDocument;
  canvas.editing.el.focus();
  const sel = doc.getSelection(); sel.removeAllRanges(); sel.addRange(range);
  doc.execCommand('insertText', false, out.trim());
  canvas.commitEdit(false);
}

export async function notesForSlides(all) {
  const slides = all ? store.doc.slides : [store.slide];
  const notes = new Map();
  for (const [i, s] of slides.entries()) {
    const txt = slideText(s);
    if (!txt.trim()) continue;
    const out = await withProgress(`${t(all ? 'cmd.aiNotesAll' : 'cmd.aiNotes')} ${i + 1}/${slides.length}`, (signal) => chat([{ role: 'user', content: `Write speaker notes in ${langName()} (3-5 natural sentences the presenter says out loud) for this slide. Return only the notes.\n\nPresentation: ${store.doc.title}\nSlide:\n${txt}` }], { signal }));
    if (out == null) break;
    notes.set(s.id, out.trim());
  }
  if (!notes.size) return;
  store.change(t('bottom.notes'), (doc) => { for (const s of doc.slides) if (notes.has(s.id)) s.notes = notes.get(s.id); });
  toast(t('ai.applied'), { kind: 'ok' });
}

function showAnswer(title, text, actions = []) {
  const body = h('div', {}, h('div', { class: 'dlg-msg', style: 'max-height:420px;overflow:auto', text }));
  openDialog({ id: 'ai-answer', title, icon: 'ai', size: 'l', body, buttons: [
    { label: t('btn.copyText'), icon: 'copy', left: true, action: () => { navigator.clipboard?.writeText(text); toast(t('msg.copied')); return false; } },
    ...actions, { label: t('btn.close'), primary: true, value: null },
  ] });
}

export async function summarize() {
  const out = await withProgress(t('cmd.aiSummary'), (signal) => chat([{ role: 'user', content: `Summarize this presentation in ${langName()}: one sentence of purpose, then 5 key points, then the main takeaway.\n\n${deckOutline()}` }], { signal }));
  if (out) showAnswer(t('cmd.aiSummary'), out.trim(), [{ label: t('btn.insertSlide'), icon: 'newSlide', action: () => { const lines = out.trim().split('\n').map((l) => l.replace(/^\s*[-•*\d.]+\s*/, '').trim()).filter(Boolean); ops.insertOutlineSlides([{ title: lines[0].slice(0, 80), bullets: lines.slice(1, 7) }]); } }]);
}

export async function titleIdeas() {
  const out = await withProgress(t('cmd.aiTitles'), (signal) => chat([{ role: 'user', content: `Suggest 8 short, catchy titles in ${langName()} for this ${store.slide ? 'slide' : 'presentation'}. One per line, no numbering.\n\n${slideText(store.slide) || deckOutline()}` }], { signal }));
  if (!out) return;
  const list = out.split('\n').map((l) => l.replace(/^\s*[-•*\d.)]+\s*/, '').trim()).filter(Boolean);
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:6px' });
  for (const title of list) {
    const b = h('button', { type: 'button', class: 'ibtn', style: 'justify-content:flex-start;height:auto;padding:6px 10px;white-space:normal;text-align:left', text: title });
    b.addEventListener('click', () => {
      const ph = store.slide.elements.find((e) => e.placeholder === 'title');
      if (ph) ops.updateEl(ph.id, t('ai.applied'), (x) => { const p = x.text.paragraphs[0]; x.text.paragraphs = [{ ...p, runs: [{ ...p.runs[0], text: title }] }]; });
      else ops.insertText(title);
      ctx.close();
    });
    body.appendChild(b);
  }
  const ctx = openDialog({ id: 'ai-titles', title: t('cmd.aiTitles'), icon: 'lightbulb', size: 'm', body, buttons: [{ label: t('btn.close'), value: null }] });
}

export async function quizSlide() {
  const out = await withProgress(t('cmd.aiQuiz'), (signal) => chat([{ role: 'user', content: `Make one multiple-choice quiz question in ${langName()} about this presentation. JSON only: {"question": string, "choices": [4 strings], "answer": index 0-3, "explain": string}.\n\n${deckOutline()}` }], { signal, json: true }));
  if (!out) return;
  let q;
  try { q = extractJson(out); } catch { alertBox(t('ai.badJson'), { kind: 'error' }); return; }
  const letters = ['A', 'B', 'C', 'D'];
  ops.insertOutlineSlides([{ title: q.question, bullets: (q.choices || []).map((c, i) => `${letters[i]}. ${c}`), notes: `${letters[q.answer] || ''} — ${q.explain || ''}` }]);
}

/** Free chat with the deck as context (used by the AI panel). */
export function deckContext() {
  return `You are the AI assistant inside MySpeechMaster, a presentation editor. Answer in ${langName()} unless asked otherwise. Be concise.
Current presentation "${store.doc?.title || ''}" (${store.doc?.slides.length || 0} slides). Current slide ${store.slideIndex + 1}:
${store.slide ? slideText(store.slide) : ''}
Speaker notes: ${store.slide?.notes || ''}`;
}
