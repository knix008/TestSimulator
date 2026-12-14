// Review dialogs: Language (proofing language of the selected text), Change language of all
// text, Translate (selection / slide / whole deck, keeps formatting), Word Count & statistics.
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { openDialog, progressBox, alertBox, toast } from '../editor/dialogs.js';
import { h, check } from '../editor/controls.js';
import { canvas } from '../editor/canvas.js';
import * as ops from '../editor/ops.js';
import { icon } from '../editor/uiIcons.js';
import { langPicker, note } from './proofUi.js';
import { langName, langFlag } from './languages.js';
import { setAllRuns, wordStats } from './proofCore.js';
import { proofSettings, setProof } from './proofSettings.js';
import { prepareSlideTranslation, applySlideTranslation, translateStrings, aiErrorText } from './proofAi.js';
import { refreshSquiggles, hasDictionary } from './spell.js';

const row = (label, ...c) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...c));

/** The language of the selected text (first run), or ''. */
function currentRunLang() {
  if (canvas.editing) {
    const s = canvas.editing.el.ownerDocument.getSelection();
    const n = s.anchorNode && (s.anchorNode.nodeType === 3 ? s.anchorNode.parentElement : s.anchorNode);
    const sp = n?.closest?.('[data-r]');
    try { return JSON.parse(sp?.dataset.r || '{}').lang || ''; } catch { return ''; }
  }
  const e = store.selected().find((x) => x.text);
  return e?.text?.paragraphs?.[0]?.runs?.[0]?.lang || '';
}

/** Set run properties on the selected text (inline while editing, else the selected objects). */
export function setSelectionRunProps(props) {
  if (canvas.editing) {
    const ed = canvas.editing;
    const s = ed.el.ownerDocument.getSelection();
    if (!s.rangeCount || s.getRangeAt(0).collapsed) {
      // no selection: the whole text box
      const r = ed.el.ownerDocument.createRange(); r.selectNodeContents(ed.el); s.removeAllRanges(); s.addRange(r);
    }
    canvas.patchSelection(props);
    canvas.commitEdit(false);
    return true;
  }
  if (!store.selected().some((e) => e.text || e.type === 'table' || e.type === 'group')) return false;
  ops.formatText(props, t('proof.language'));
  return true;
}

/** Review › Language… : proofing language of the selection, "do not check spelling". */
export function languageDialog() {
  if (!canvas.editing && !store.selected().some((e) => e.text || e.type === 'table' || e.type === 'group')) { toast(t('proof.selectText')); return; }
  const st = { lang: currentRunLang() || proofSettings().docLang, noProof: false };
  const picker = langPicker(st.lang, (v) => { st.lang = v; hint.textContent = hasDictionary(v) ? t('proof.dictYes') : t('proof.dictNo'); });
  const hint = h('div', { class: 'dlg-hint', text: hasDictionary(st.lang) ? t('proof.dictYes') : t('proof.dictNo') });
  const body = h('div', { class: 'dlg-form' },
    row(t('proof.markAs'), picker), row('', hint),
    row('', check(t('proof.noProof'), false, (v) => { st.noProof = v; })),
    row('', check(t('proof.setDefault'), false, (v) => { st.def = v; })));
  openDialog({ id: 'proof-lang', title: t('proof.language'), icon: 'proofLang', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => {
      setSelectionRunProps({ lang: st.lang, noProof: st.noProof || null });
      if (st.def) { setProof({ docLang: st.lang }); if (store.doc) store.doc.proofLang = st.lang; }
      refreshSquiggles();
      toast(t('proof.langSet', { lang: langName(st.lang, getLang()) }), { kind: 'ok' });
    } },
  ] });
}

/** Review › Change language of all text. */
export function changeAllLanguageDialog() {
  if (!store.doc) return;
  const st = { lang: proofSettings().docLang };
  const body = h('div', { class: 'dlg-form' },
    row(t('proof.markAs'), langPicker(st.lang, (v) => { st.lang = v; })),
    note(t('proof.changeAllLangHint')));
  openDialog({ id: 'proof-lang-all', title: t('cmd.proofLanguageAll'), icon: 'proofLang', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => {
      if (canvas.editing) canvas.endEdit();
      let n = 0;
      store.change(t('cmd.proofLanguageAll'), (d) => { n = setAllRuns(d, { lang: st.lang, noProof: null }); d.proofLang = st.lang; });
      setProof({ docLang: st.lang });
      refreshSquiggles();
      toast(t('proof.langSetAll', { n, lang: langName(st.lang, getLang()) }), { kind: 'ok' });
    } },
  ] });
}

/** Review › Translate… (scope: 'selection' | 'slide' | 'deck'). */
export function translateDialog(scope = null) {
  if (!store.doc) return;
  const hasSel = canvas.editing ? !canvas.editing.el.ownerDocument.getSelection().isCollapsed : store.selected().some((e) => e.text || e.type === 'table');
  const st = { scope: scope || (hasSel ? 'selection' : 'slide'), lang: getLang() === 'ko' ? 'en-US' : 'ko-KR', notes: true };
  const scopes = h('div', { class: 'proof-seg' });
  for (const [v, ic] of [['selection', 'text'], ['slide', 'slide'], ['deck', 'slides']]) {
    const b = h('button', { type: 'button', class: `ibtn${st.scope === v ? ' active' : ''}`, 'data-scope': v, html: `${icon(ic)}<span>${escapeHtml(t(`proof.scope.${v}`))}</span>` });
    if (v === 'selection' && !hasSel) b.disabled = true;
    b.addEventListener('click', () => { st.scope = v; scopes.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b)); });
    scopes.appendChild(b);
  }
  const body = h('div', { class: 'dlg-form' },
    row(t('proof.translateTo'), langPicker(st.lang, (v) => { st.lang = v; })),
    row(t('proof.scope'), scopes),
    row('', check(t('proof.withNotes'), true, (v) => { st.notes = v; })),
    note(t('proof.translateHint')));
  // grab the editor selection now: the dialog takes the focus
  const range = canvas.editing ? canvas.editing.el.ownerDocument.getSelection().getRangeAt?.(0)?.cloneRange() : null;
  openDialog({ id: 'proof-translate', title: t('cmd.translate'), icon: 'translate', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('cmd.translate'), primary: true, icon: 'translate', action: () => { runTranslate(st, range); } },
  ] });
}

export async function runTranslate(st, range = null) {
  const pg = progressBox(t('cmd.translate'));
  pg.set(null, t('ai.generating'));
  try {
    if (st.scope === 'selection' && canvas.editing && range && !range.collapsed) {
      const [out] = await translateStrings([range.toString()], st.lang, { signal: pg.signal });
      const ed = canvas.editing;
      if (!ed) return;
      const doc = ed.el.ownerDocument;
      ed.el.focus();
      const s = doc.getSelection(); s.removeAllRanges(); s.addRange(range);
      doc.execCommand('insertText', false, out);
      canvas.commitEdit(false);
    } else {
      let ids;
      let elIds = null;
      if (st.scope === 'deck') ids = store.doc.slides.map((s) => s.id);
      else { ids = [store.slide.id]; if (st.scope === 'selection') elIds = new Set(store.selection); }
      if (canvas.editing) canvas.endEdit();
      let jobs = await prepareSlideTranslation(ids, st.lang, { notes: st.notes && st.scope !== 'selection', signal: pg.signal });
      if (elIds) jobs = jobs.filter((j) => elIds.has(j.elId));
      if (pg.signal.aborted) return;
      store.change(t('cmd.translate'), (d) => applySlideTranslation(d, jobs, st.lang));
    }
    toast(t('proof.translated', { lang: langName(st.lang, getLang()) }), { kind: 'ok' });
  } catch (e) {
    if (!pg.signal.aborted) alertBox(aiErrorText(e), { kind: 'error', title: t('cmd.translate') });
  } finally { pg.close(); }
}

/** Review › Word Count / statistics. */
export function wordCountDialog() {
  if (!store.doc) return;
  if (canvas.editing) canvas.commitEdit(false);
  const { total: T, slides } = wordStats(store.doc);
  const nf = (n) => Number(n).toLocaleString(getLang() === 'ko' ? 'ko-KR' : 'en-US');
  const cell = (label, v, ic) => h('div', { class: 'proof-stat', html: `<span class="ps-ico">${icon(ic)}</span><span class="ps-label">${escapeHtml(label)}</span><span class="ps-val">${escapeHtml(nf(v))}</span>` });
  const grid = h('div', { class: 'proof-stats' },
    cell(t('proof.st.slides'), T.slides, 'slides'), cell(t('proof.st.hidden'), T.hiddenSlides, 'hide'), cell(t('proof.st.words'), T.words, 'text'),
    cell(t('proof.st.chars'), T.chars, 'proofCount'), cell(t('proof.st.charsNoSpaces'), T.charsNoSpaces, 'proofCount'), cell(t('proof.st.paragraphs'), T.paragraphs, 'tAlignL'),
    cell(t('proof.st.notesWords'), T.notesWords, 'notes'), cell(t('proof.st.notesPages'), T.notesPages, 'notes'), cell(t('proof.st.sections'), T.sections, 'section'),
    cell(t('proof.st.images'), T.images, 'image'), cell(t('proof.st.charts'), T.charts, 'chart'), cell(t('proof.st.tables'), T.tables, 'table'),
    cell(t('proof.st.media'), T.media, 'video'), cell(t('proof.st.shapes'), T.shapes, 'shape'), cell(t('proof.st.hangul'), T.korean, 'proofLang'));
  const minutes = Math.max(1, Math.round((T.words + T.notesWords) / 130));
  const table = h('table', { class: 'proof-table' }, h('thead', { html: `<tr><th>#</th><th>${escapeHtml(t('proof.st.title'))}</th><th>${escapeHtml(t('proof.st.words'))}</th><th>${escapeHtml(t('proof.st.chars'))}</th><th>${escapeHtml(t('proof.st.notesWords'))}</th></tr>` }));
  const tbody = h('tbody');
  for (const s of slides) {
    const tr = h('tr', { html: `<td>${s.index}</td><td>${escapeHtml(s.title || '—')}</td><td>${nf(s.words)}</td><td>${nf(s.chars)}</td><td>${nf(s.notesWords)}</td>` });
    tr.addEventListener('click', () => { const sl = store.doc.slides[s.index - 1]; if (sl) store.goto(sl.id); });
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  const body = h('div', {}, grid, h('div', { class: 'dlg-hint', style: 'margin:8px 0', text: t('proof.st.speakTime', { min: minutes }) }), h('div', { style: 'max-height:240px;overflow:auto' }, table));
  openDialog({ id: 'proof-stats', title: t('cmd.wordCount'), icon: 'proofCount', size: 'l', body, buttons: [
    { label: t('btn.copyText'), icon: 'copy', left: true, action: () => { navigator.clipboard?.writeText(Object.entries(T).map(([k, v]) => `${k}\t${v}`).join('\n')); toast(t('msg.copied')); return false; } },
    { label: t('btn.close'), primary: true, value: null },
  ] });
}

export { langFlag };
