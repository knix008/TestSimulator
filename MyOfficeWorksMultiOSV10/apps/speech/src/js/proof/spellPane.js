// Spelling pane (F7): walks every misspelled word of the deck (slides, tables, groups and
// speaker notes) with suggestions and Change / Change All / Ignore Once / Ignore All /
// Add to Dictionary, plus AI grammar & style and Korean spelling checks.
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { h } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { canvas } from '../editor/canvas.js';
import { toast } from '../editor/dialogs.js';
import { pbtn, btnGrid, note, busy } from './proofUi.js';
import { loadDictionary, dictionaryReady, documentIssues, suggest, addToDictionary, ignoreAll, changeAll, canvasRange, setHighlight, refreshSquiggles } from './spell.js';
import { applyReplacement, issueParagraph, paraText, occKey } from './proofCore.js';
import { session, proofSettings } from './proofSettings.js';
import { documentGrammarIssues, grammarKey } from './grammar.js';
import { readingOrderOf } from './a11yCore.js';
import { aiProofCheck, aiErrorText } from './proofAi.js';
import { langName } from './languages.js';

let curKey = null;
let focusedKey = null;
let chosen = null;
let ai = { busy: false, msg: null, kind: 'info' };
let ctl = null;

const keyOf = (it) => `${occKey(it)}|${it.kind || 'spelling'}`;

/** Spelling issues (dictionary) and AI findings, in document order. */
export function allIssues() {
  const P = proofSettings();
  const sp = documentIssues().map((x) => ({ ...x, kind: 'spelling' }));
  const order = new Map(store.doc.slides.map((s, i) => [s.id, i]));
  const aiList = P.grammarCheck ? session.aiIssues.filter((x) => order.has(x.slideId)).map((x) => ({ ...x, slideIndex: order.get(x.slideId), ai: x })) : [];
  const gr = P.grammarCheck ? documentGrammarIssues(store.doc, { rules: P.grammarRules || {}, ignoredOnce: session.ignoredOnce, ignored: session.ignoredGrammar, notes: P.checkNotes }).map((x) => ({ ...x, reason: t(`gram.${x.rule}`) })) : [];
  // document order: slides, then elements in reading order, paragraphs, offsets
  const elOrder = new Map();
  store.doc.slides.forEach((s) => readingOrderOf(s).forEach((id, i) => elOrder.set(id, i)));
  const eo = (x) => elOrder.get(x.elId) ?? 999;
  return [...sp, ...gr, ...aiList].sort((a, b) => a.slideIndex - b.slideIndex || (a.notes ? 1 : 0) - (b.notes ? 1 : 0) || eo(a) - eo(b) || (a.cell ? a.cell.r * 100 + a.cell.c : 0) - (b.cell ? b.cell.r * 100 + b.cell.c : 0) || a.para - b.para || a.start - b.start);
}

export async function renderSpelling(el, o = {}) {
  if (o.soft === false) focusedKey = null;   // opened (F7): go to the issue again
  if (!store.doc) { el.replaceChildren(); return; }
  if (!dictionaryReady()) {
    el.replaceChildren(busy(t('proof.loadingDict')));
    try { await loadDictionary(); } catch (e) { el.replaceChildren(note(`${t('proof.dictFailed')} ${e.message || e}`, 'error')); return; }
  }
  const issues = allIssues();
  let idx = Math.max(0, issues.findIndex((x) => keyOf(x) === curKey));
  if (curKey && issues.findIndex((x) => keyOf(x) === curKey) < 0) {
    // the current one was fixed: continue with the next one after it in document order
    idx = Math.min(idx, issues.length - 1);
  }
  const it = issues[idx] || null;
  curKey = it ? keyOf(it) : null;
  const nSp = issues.filter((x) => x.kind === 'spelling' && !x.ai).length, nAi = issues.length - nSp;
  // the count, its split, and — nothing left — a green check whose tooltip says so (no empty-looking box)
  const out = [h('div', { class: 'proof-count', html: `<span class="pc-num"><b>${issues.length}</b> ${escapeHtml(t('proof.issues'))}</span><span class="dlg-hint">${escapeHtml(t('proof.issueSplit', { s: nSp, g: nAi }))}</span>${it ? '' : `<span class="proof-ok" title="${escapeHtml(t('proof.done'))}">${icon('check')}</span>`}` })];

  if (!it) {
    setHighlight('msm-spell-current', []);
  } else {
    // move to the issue only when it becomes the current one (a redraw after an unrelated edit must not steal the selection)
    if (focusedKey !== curKey) { focusedKey = curKey; focusIssue(it); } else requestAnimationFrame(() => { const r = it.notes ? null : canvasRange(it.elId, it.cell, it.para, it.start, it.end); setHighlight('msm-spell-current', r ? [r] : []); });
    const p = it.notes ? null : issueParagraph(store.doc, it);
    const ctxText = it.notes ? (store.doc.slides[it.slideIndex].notes.split('\n')[it.para] || '') : p ? paraText(p) : '';
    const a = Math.max(0, it.start - 50), b = Math.min(ctxText.length, it.end + 50);
    const ctxHtml = `${a > 0 ? '…' : ''}${escapeHtml(ctxText.slice(a, it.start))}<mark class="${it.kind === 'grammar' ? 'pg' : 'ps'}">${escapeHtml(ctxText.slice(it.start, it.end))}</mark>${escapeHtml(ctxText.slice(it.end, b))}${b < ctxText.length ? '…' : ''}`;
    const kindLabel = it.ai ? (it.kind === 'grammar' ? t('proof.kindGrammar') : t('proof.kindAiSpelling')) : it.kind === 'grammar' ? t('proof.kindGrammarRule') : t('proof.kindSpelling');
    out.push(h('div', { class: 'proof-card' },
      h('div', { class: 'pc-head', html: `<span class="pc-kind ${it.kind}">${escapeHtml(kindLabel)}</span><span class="pc-where">${escapeHtml(t('proof.where', { n: it.slideIndex + 1 }))}${it.notes ? ` · ${escapeHtml(t('bottom.notes'))}` : ''}${it.lang ? ` · ${escapeHtml(langName(it.lang, getLang()))}` : ''}</span><span class="pc-pos">${idx + 1}/${issues.length}</span>` }),
      h('div', { class: 'pc-word', text: it.word }),
      h('div', { class: 'pc-context', html: ctxHtml }),
      it.reason ? h('div', { class: 'dlg-hint', text: it.reason }) : null));
    const sugs = it.ai || it.rule ? [it.suggestion].filter((x) => x != null) : suggest(it.word, it.lang);
    if (!sugs.includes(chosen)) chosen = sugs[0] ?? null;
    const list = h('div', { class: 'proof-sugs', role: 'listbox' });
    if (!sugs.length) list.appendChild(h('div', { class: 'dlg-hint', text: t('proof.noSuggestions') }));
    for (const s of sugs) {
      const b = h('button', { type: 'button', class: `proof-sug${s === chosen ? ' active' : ''}`, text: s || t('proof.deleteWord') });
      b.addEventListener('click', () => { chosen = s; list.querySelectorAll('.proof-sug').forEach((x) => x.classList.toggle('active', x === b)); });
      b.addEventListener('dblclick', () => { chosen = s; change(it, s); });
      list.appendChild(b);
    }
    out.push(h('div', { class: 'proof-sub', text: t('proof.suggestions') }), list);
    out.push(btnGrid(2,
      pbtn('proofChange', t('proof.change'), () => chosen != null && change(it, chosen), { primary: true }),
      it.rule ? null : pbtn('replaceAll', t('proof.changeAll'), () => { if (chosen == null) return; const n = changeAll(it.word, chosen); toast(t('proof.changedN', { n })); }),
      pbtn('proofIgnore', t('proof.ignoreOnce'), () => ignoreOnce(it)),
      it.ai ? null : pbtn('proofIgnore', it.rule ? t('proof.ignoreRuleWord') : t('proof.ignoreAll'), () => { if (it.rule) { session.ignoredGrammar.add(`${it.rule}|${it.word}`); refreshSquiggles(); } else ignoreAll(it.word); rerender(el); }),
      it.ai || it.rule ? null : pbtn('proofDict', t('proof.addToDict'), () => { addToDictionary(it.word); toast(t('proof.added', { w: it.word }), { kind: 'ok' }); rerender(el); }),
      pbtn('proofNext', t('proof.next'), () => { const n = issues[(idx + 1) % issues.length]; curKey = keyOf(n); chosen = null; rerender(el); }),
    ));
  }

  // AI checks (how they work, and "grammar is off", are the tooltip of the heading's ⓘ)
  const P = proofSettings();
  const aiTip = [!P.grammarCheck ? t('proof.grammarOff') : null, t('proof.koreanNote')].filter(Boolean).join(String.fromCharCode(10, 10));
  out.push(h('div', { class: 'proof-sub proof-sub-tip' }, h('span', { text: t('proof.aiChecks') }), h('span', { class: 'proof-sub-info', title: aiTip, html: icon('info') })));
  const aiGr = P.grammarCheck && P.grammarAi;
  out.push(btnGrid(2,
    aiGr ? pbtn('proofGrammar', t('proof.aiGrammarSlide'), () => runAi(el, 'slide', 'grammar')) : null,
    aiGr ? pbtn('proofGrammar', t('proof.aiGrammarDeck'), () => runAi(el, 'deck', 'grammar')) : null,
    P.koreanAi ? pbtn('proofLang', t('proof.aiKoreanSlide'), () => runAi(el, 'slide', 'korean')) : null,
    P.koreanAi ? pbtn('proofLang', t('proof.aiKoreanDeck'), () => runAi(el, 'deck', 'korean')) : null,
  ));
  if (ai.busy) out.push(busy(t('ai.generating')), btnGrid(1, pbtn('stop', t('btn.stop'), () => ctl?.abort())));
  else if (ai.msg) out.push(note(ai.msg, ai.kind));
  out.push(btnGrid(2,
    pbtn('settings', t('proof.grammarOptions'), () => import('../editor/settingsDialog.js').then((m) => m.openSettings('grammar'))),
    pbtn('refresh', t('proof.recheck'), () => { session.ignoredOnce.clear(); session.ignored.clear(); session.ignoredGrammar.clear(); curKey = null; rerender(el); refreshSquiggles(); }),
  ));
  el.replaceChildren(...out);
}

function rerender(el) { renderSpelling(el); }

function focusIssue(it) {
  if (store.slide?.id !== it.slideId) store.goto(it.slideId);
  if (it.notes) {
    if (ui().bottomTab !== 'notes') ui().setBottomTab('notes');
    setHighlight('msm-spell-current', []);
    return;
  }
  if (!canvas.editing || canvas.editing.id !== it.elId) store.select([it.elId]);
  requestAnimationFrame(() => {
    const r = canvasRange(it.elId, it.cell, it.para, it.start, it.end);
    setHighlight('msm-spell-current', r ? [r] : []);
  });
}
let _ui = null;
const ui = () => _ui;
import('../editor/ui.js').then((m) => { _ui = m.ui; });

function change(it, text) {
  if (canvas.editing) canvas.endEdit();
  let ok = false;
  store.change(t('proof.change'), (d) => { ok = applyReplacement(d, it, text); });
  if (it.ai) session.aiIssues = session.aiIssues.filter((x) => x !== it.ai);
  if (!ok) toast(t('proof.changedElsewhere'));
  chosen = null;
}

function ignoreOnce(it) {
  if (it.ai) session.aiIssues = session.aiIssues.filter((x) => x !== it.ai);
  else if (it.rule) session.ignoredOnce.add(grammarKey(it));
  else session.ignoredOnce.add(occKey(it));
  curKey = null;
  refreshSquiggles();
  const host = document.querySelector('.review-body');
  if (host) renderSpelling(host);
}

async function runAi(el, scope, kind) {
  if (ai.busy) return;
  if (canvas.editing) canvas.endEdit();
  ai = { busy: true, msg: null };
  ctl = new AbortController();
  renderSpelling(el);
  try {
    const found = await aiProofCheck({ scope, kind, signal: ctl.signal });
    ai = { busy: false, msg: found.length ? t('proof.aiFound', { n: found.length }) : t('proof.aiNone'), kind: found.length ? 'warn' : 'ok' };
    curKey = null;
  } catch (e) {
    ai = { busy: false, msg: ctl.signal.aborted ? t('proof.aiStopped') : aiErrorText(e), kind: 'error' };
  }
  ctl = null;
  refreshSquiggles();
  renderSpelling(el);
}
