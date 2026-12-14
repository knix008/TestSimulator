// AI "Organize slides" (order + sections), "Add a slide about…", and Create presentation
// from a DOCX document / Markdown / text outline.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang, L } from '../core/i18n.js';
import { escapeHtml, uid } from '../core/util.js';
import { newDoc } from '../core/model.js';
import { DECK_THEMES } from '../core/deckThemes.js';
import { openDialog, progressBox, alertBox, promptBox, toast } from '../editor/dialogs.js';
import { h, select, check } from '../editor/controls.js';
import { canvas } from '../editor/canvas.js';
import * as ops from '../editor/ops.js';
import * as P from '../io/platform.js';
import { chat, extractJson } from '../ai/ai.js';
import { slideTitle } from './a11yCore.js';
import { aiErrorText } from './proofAi.js';
import { docxToOutline, markdownToOutline } from './outlineImport.js';
import { note } from './proofUi.js';

const langName = () => (getLang() === 'ko' ? 'Korean' : 'English');
const slideSummary = (s, i) => `${i + 1}. ${slideTitle(s) || '(untitled)'} — ${s.elements.filter((e) => e.text).map((e) => e.text.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join(' / ')).join(' | ').slice(0, 200)}`;

async function withProgress(title, fn) {
  const pg = progressBox(title);
  pg.set(null, t('ai.generating'));
  try { return await fn(pg.signal); } catch (e) { if (!pg.signal.aborted) alertBox(aiErrorText(e), { kind: 'error', title }); return null; } finally { pg.close(); }
}

import { normalizePlan } from './proofCore.js';
export { normalizePlan };

export async function organizeSlides() {
  const doc = store.doc;
  if (!doc || doc.slides.length < 2) { toast(t('org.tooFew')); return; }
  const out = await withProgress(t('cmd.aiOrganize'), (signal) => chat([{ role: 'user', content: `Organize this presentation for a clear story: group the slides into 2-6 sections with short names in ${langName()}, and order them logically (the title slide first, closing / summary last). Use every slide number exactly once.
JSON only: {"sections": [{"name": string, "slides": [slide numbers]}], "reason": string (one sentence in ${langName()})}
Slides:
${doc.slides.map(slideSummary).join('\n')}` }], { json: true, signal }));
  if (!out) return;
  let plan;
  try { plan = extractJson(out); } catch { alertBox(t('ai.badJson'), { kind: 'error' }); return; }
  const norm = normalizePlan(plan, doc.slides.length);
  if (!norm) { alertBox(t('ai.badJson'), { kind: 'error' }); return; }
  const st = { reorder: true };
  const list = h('div', { class: 'org-list' });
  norm.sections.forEach((sec, k) => {
    const end = norm.sections[k + 1]?.startIndex ?? norm.order.length;
    list.appendChild(h('div', { class: 'org-sec', html: `<b>${escapeHtml(sec.name)}</b>` }));
    for (const i of norm.order.slice(sec.startIndex, end)) list.appendChild(h('div', { class: 'org-slide', html: `<span class="org-n">${i + 1}</span>${escapeHtml(slideTitle(doc.slides[i]) || t('untitled'))}` }));
  });
  const body = h('div', {}, plan.reason ? note(String(plan.reason)) : null, h('div', { style: 'max-height:340px;overflow:auto' }, list), check(t('org.reorder'), true, (v) => { st.reorder = v; }));
  openDialog({ id: 'ai-organize', title: t('cmd.aiOrganize'), icon: 'section', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('org.apply'), primary: true, icon: 'section', action: () => applyPlan(norm, st.reorder) },
  ] });
}

export function applyPlan(norm, reorder = true) {
  if (canvas.editing) canvas.endEdit();
  store.change(t('cmd.aiOrganize'), (d) => {
    const old = d.slides;
    if (reorder) d.slides = norm.order.map((i) => old[i]);
    const pos = (i) => (reorder ? i : norm.order[i]);
    d.sections = norm.sections.map((sec) => ({ id: uid('sec'), name: sec.name, start: (reorder ? d.slides : old)[pos(sec.startIndex)].id }));
  });
  toast(t('org.done', { n: norm.sections.length }), { kind: 'ok' });
}

export async function addSlideAbout() {
  if (!store.doc) return;
  const topic = await promptBox(t('org.aboutPrompt'), '', { title: t('cmd.aiAddSlide'), icon: 'newSlide', hint: t('org.aboutHint') });
  if (!topic || !topic.trim()) return;
  const deck = store.doc.slides.map(slideSummary).join('\n').slice(0, 2500);
  const out = await withProgress(t('cmd.aiAddSlide'), (signal) => chat([{ role: 'user', content: `Write one new slide about: "${topic.trim()}" for this presentation, in ${/[가-힣]/.test(topic) ? 'Korean' : langName()}. Match its tone.
JSON only: {"title": string, "bullets": [3-5 short strings], "notes": string (2-4 sentences the presenter says)}
Presentation "${store.doc.title || ''}":
${deck}` }], { json: true, signal }));
  if (!out) return;
  let s;
  try { s = extractJson(out); } catch { alertBox(t('ai.badJson'), { kind: 'error' }); return; }
  ops.insertOutlineSlides([{ title: String(s.title || topic), bullets: (s.bullets || []).map(String), notes: String(s.notes || '') }]);
  toast(t('ai.applied'), { kind: 'ok' });
}

// ── create from outline / DOCX ──

/** File › New from Outline / DOCX document… (mode 'new') or Insert slides from outline (mode 'insert'). */
export async function outlineDialog(mode = 'new') {
  const [f] = await P.pickFiles({ filters: [{ name: t('outl.files'), extensions: ['docx', 'md', 'markdown', 'txt'] }] });
  if (!f) return;
  const st = { bodyAs: 'notes', theme: settings.get('defaultTheme'), mode: mode === 'insert' && store.doc ? 'insert' : 'new' };
  let items = [];
  const preview = h('div', { class: 'org-list', style: 'max-height:260px;overflow:auto' });
  const parse = async () => {
    try {
      items = /\.docx$/i.test(f.name) ? await docxToOutline(f.bytes, { bodyAs: st.bodyAs }) : markdownToOutline(new TextDecoder().decode(f.bytes), { bodyAs: st.bodyAs });
    } catch (e) { alertBox(`${t('outl.failed')} ${e.message || e}`, { kind: 'error' }); items = []; }
    preview.innerHTML = items.map((it, i) => `<div class="org-slide"><span class="org-n">${i + 1}</span><b>${escapeHtml(it.title || '—')}</b>${it.bullets.length ? ` <span class="dlg-hint">· ${it.bullets.length} ${escapeHtml(t('outl.bullets'))}</span>` : ''}${it.notes ? ` <span class="dlg-hint">· ${escapeHtml(t('bottom.notes'))}</span>` : ''}</div>`).join('') || `<div class="dlg-hint">${escapeHtml(t('outl.empty'))}</div>`;
    count.textContent = t('outl.count', { n: items.length, name: f.name });
  };
  const count = h('div', { class: 'proof-count' });
  const row = (label, ...c) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...c));
  const body = h('div', { class: 'dlg-form' },
    count,
    row(t('outl.bodyAs'), select([{ value: 'notes', label: t('outl.asNotes') }, { value: 'bullets', label: t('outl.asBullets') }, { value: 'skip', label: t('outl.skip') }], st.bodyAs, (v) => { st.bodyAs = v; parse(); })),
    row(t('outl.target'), select([{ value: 'new', label: t('outl.newDeck') }, ...(store.doc ? [{ value: 'insert', label: t('outl.insert') }] : [])], st.mode, (v) => { st.mode = v; })),
    row(t('i.theme'), select(DECK_THEMES.map((th) => ({ value: th.id, label: L(th) })), st.theme, (v) => { st.theme = v; })),
    preview);
  await parse();
  openDialog({ id: 'outline-import', title: t('cmd.newFromOutline'), icon: 'proofOutline', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.create'), primary: true, icon: 'newSlide', action: async () => { if (!items.length) return false; await createFromItems(items, st, f.name); } },
  ] });
}

export async function createFromItems(items, { mode = 'new', theme } = {}, name = '') {
  if (mode === 'insert' && store.doc) { ops.insertOutlineSlides(items); toast(t('msg.imported', { n: items.length }), { kind: 'ok' }); return; }
  const doc = newDoc({ theme: theme || settings.get('defaultTheme'), preset: settings.get('defaultSize'), title: items[0]?.title || name.replace(/\.[^.]+$/, ''), author: settings.get('author') });
  const { openBuilt } = await import('../io/files.js');
  await openBuilt(doc);
  const first = items[0]?.layout === 'title' ? items : [{ title: doc.title, subtitle: '', bullets: [], notes: '', layout: 'title' }, ...items];
  ops.insertOutlineSlides(first, { replaceDoc: true });
  toast(t('msg.imported', { n: first.length }), { kind: 'ok' });
}
