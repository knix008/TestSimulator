// Spell checking in the editor: loads the bundled Hunspell en_US dictionary
// (assets/dict, SCOWL / LibreOffice, see LICENSE-en_US.txt), draws red squiggles under
// misspelled words on the canvas (CSS Custom Highlight API — the text DOM is not touched, so
// editing and parseTextDom are unaffected), blue squiggles under AI grammar / Korean
// findings, and offers suggestions in the right-click menu.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { debounce } from '../core/util.js';
import { icon } from '../editor/uiIcons.js';
import { canvas } from '../editor/canvas.js';
import { toast } from '../editor/dialogs.js';
import { SpellEngine, tokenize, shouldCheck } from './spellEngine.js';
import { wordLang, findSpellingIssues, applyReplacement, replaceAllWord } from './proofCore.js';
import { proofSettings, setProof, session } from './proofSettings.js';
import { grammarIssues, grammarKey } from './grammar.js';

let engine = null;
let loading = null;
const listeners = new Set();

/** Load the English dictionary once (≈120 k word forms). */
export function loadDictionary() {
  if (engine) return Promise.resolve(engine);
  if (!loading) {
    const base = new URL('../../assets/dict/', import.meta.url);
    loading = Promise.all(['en_US.aff', 'en_US.dic'].map((f) => fetch(new URL(f, base)).then((r) => { if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return r.text(); })))
      .then(([aff, dic]) => {
        engine = new SpellEngine(aff, dic);
        engine.setUserWords(proofSettings().customWords);
        for (const fn of listeners) fn();
        return engine;
      })
      .catch((e) => { loading = null; console.warn('dictionary', e); throw e; });
  }
  return loading;
}
export const dictionaryReady = () => !!engine;
export const onDictionary = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

/** The checker for a language: English → the Hunspell engine; other languages have no offline dictionary (Korean: AI check). */
export function checkerFor(lang) {
  if (!lang) return null;
  if (/^en/i.test(lang)) return engine;
  if (/^ko/i.test(lang)) { if (!koEngine) loadKorean().catch(() => {}); return koEngine; }
  return null;
}
export const hasDictionary = (lang) => /^(en|ko)/i.test(lang || '');

// Korean: hunspell-dict-ko (GPL-3, see LICENSE-ko.md) — ~14 MB, loaded the first time Korean text is checked
let koEngine = null;
let koLoading = null;
export function loadKorean() {
  if (koEngine) return Promise.resolve(koEngine);
  if (!koLoading) {
    const base = new URL('../../assets/dict/', import.meta.url);
    koLoading = Promise.all([import('./spellKo.js'), ...['ko.aff', 'ko.dic'].map((f) => fetch(new URL(f, base)).then((r) => { if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return r.text(); }))])
      .then(([m, aff, dic]) => {
        koEngine = new m.AffixSpell(aff, dic);
        koEngine.setUserWords(proofSettings().customWords);
        for (const fn of listeners) fn();
        refreshSoon();
        return koEngine;
      })
      .catch((e) => { koLoading = null; console.warn('Korean dictionary', e); throw e; });
  }
  return koLoading;
}
export const koreanReady = () => !!koEngine;

export function issueOpts() {
  const p = proofSettings();
  return { ignoreUpper: p.ignoreUpper, ignoreDigits: p.ignoreDigits, notes: p.checkNotes, ignored: session.ignored, ignoredOnce: session.ignoredOnce };
}
/** All spelling issues of the open document. */
export function documentIssues(extra = {}) {
  if (!store.doc) return [];
  store.doc.proofLang = store.doc.proofLang || proofSettings().docLang;
  return findSpellingIssues(store.doc, checkerFor, { ...issueOpts(), ...extra });
}

export function suggest(word, lang = 'en-US') {
  const eng = checkerFor(lang) || engine;
  return eng ? eng.suggest(word, 8) : [];
}

export function addToDictionary(word) {
  const p = proofSettings();
  if (!p.customWords.some((w) => w.toLowerCase() === word.toLowerCase())) setProof({ customWords: [...p.customWords, word].sort((a, b) => a.localeCompare(b)) });
  engine?.setUserWords(proofSettings().customWords); koEngine?.setUserWords(proofSettings().customWords);
  refreshSquiggles();
}
export function removeFromDictionary(word) {
  setProof({ customWords: proofSettings().customWords.filter((w) => w !== word) });
  engine?.setUserWords(proofSettings().customWords); koEngine?.setUserWords(proofSettings().customWords);
  refreshSquiggles();
}
export function ignoreAll(word) { session.ignored.add(word.toLowerCase()); refreshSquiggles(); }

// ── canvas DOM ⇄ model text positions ──

/** Text containers of the canvas: [{ el (DOM .el), id, cell, paras: [.tp] }] */
function canvasContainers(root = canvas.slideEl) {
  const out = [];
  if (!root) return out;
  for (const node of root.querySelectorAll('.el[data-id]')) {
    const id = node.dataset.id;
    for (const inner of node.querySelectorAll('.el-text-inner')) if (inner.closest('.el') === node) out.push({ node, id, cell: null, box: inner });
    for (const td of node.querySelectorAll('td[data-r][data-c]')) if (td.closest('.el') === node) out.push({ node, id, cell: { r: Number(td.dataset.r), c: Number(td.dataset.c) }, box: td });
  }
  for (const c of out) c.paras = [...c.box.children].filter((p) => p.classList.contains('tp') && !p.classList.contains('tp-prompt'));
  return out;
}

/** Text nodes of a paragraph with their offsets; BR counts as one character ('\n'). */
function paraNodes(p) {
  const leaves = [];
  const walk = (n) => {
    if (n.nodeType === 3) leaves.push(n);
    else if (n.nodeType === 1) { if (n.tagName === 'BR') leaves.push(n); else for (const c of n.childNodes) walk(c); }
  };
  walk(p);
  // a trailing <br> is the placeholder of an empty line, not text
  if (leaves.length && leaves.at(-1).nodeType === 1) leaves.pop();
  const list = [];
  let pos = 0, text = '';
  for (const n of leaves) {
    if (n.nodeType === 3) { list.push({ node: n, start: pos, len: n.nodeValue.length }); text += n.nodeValue; pos += n.nodeValue.length; } else { list.push({ node: n, start: pos, len: 0, br: true }); text += '\n'; pos += 1; }
  }
  return { list, text };
}
function pointAt(list, off) {
  for (const x of list) {
    if (x.br) continue;
    if (off <= x.start + x.len) return [x.node, Math.max(0, off - x.start)];
  }
  const last = [...list].reverse().find((x) => !x.br);
  return last ? [last.node, last.len] : null;
}
function makeRange(p, start, end) {
  const { list } = paraNodes(p);
  const a = pointAt(list, start), b = pointAt(list, end);
  if (!a || !b) return null;
  const r = p.ownerDocument.createRange();
  try { r.setStart(a[0], a[1]); r.setEnd(b[0], b[1]); } catch { return null; }
  return r;
}
/** Run properties (data-r JSON) of the span around a text node. */
function domRun(node) {
  const sp = (node.nodeType === 3 ? node.parentElement : node)?.closest('[data-r],[data-patch]');
  let props = {};
  for (let el = sp; el && !el.classList?.contains('tp'); el = el.parentElement?.closest('[data-r],[data-patch]')) {
    try { if (el.dataset.patch) props = { ...JSON.parse(el.dataset.patch), ...props }; if (el.dataset.r) props = { ...JSON.parse(el.dataset.r), ...props }; } catch { /* */ }
  }
  return props;
}

/** A DOM Range on the canvas for model text (element, cell, paragraph, offsets), or null. */
export function canvasRange(elId, cell, para, start, end) {
  const c = canvasContainers().find((x) => x.id === elId && (!cell ? !x.cell : x.cell && x.cell.r === cell.r && x.cell.c === cell.c));
  const p = c?.paras[para];
  return p ? makeRange(p, start, end) : null;
}

// ── squiggles ──

const HL = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';
let current = [];     // [{ range, word, lang, elId, cell, para, start, end, kind, suggestion }]

function setHighlight(name, ranges) {
  if (!HL) return;
  if (!ranges.length) { CSS.highlights.delete(name); return; }
  CSS.highlights.set(name, new Highlight(...ranges));
}
export { setHighlight };

function caretWord() {
  const ed = canvas.editing;
  if (!ed) return null;
  const s = ed.el.ownerDocument.getSelection();
  if (!s.rangeCount || !s.isCollapsed) return null;
  return { node: s.anchorNode, offset: s.anchorOffset };
}

/** Recompute the squiggles of the slide on the canvas. */
export function refreshSquiggles() {
  current = [];
  const p = proofSettings();
  const base = !p.hideErrors && store.doc && !document.getElementById('start-page')?.offsetParent;
  const spellOn = base && p.checkAsYouType && settings.get('spell') !== false;
  const grammarOn = base && p.grammarCheck;
  if ((!spellOn && !grammarOn) || !canvas.slideEl) { setHighlight('msm-spell', []); setHighlight('msm-grammar', []); return; }
  if (!engine) { loadDictionary().then(() => refreshSquiggles()).catch(() => {}); }
  const docLang = store.doc.proofLang || p.docLang;
  const caret = caretWord();
  const opts = issueOpts();
  const slideId = store.slide?.id;
  const ai = grammarOn ? session.aiIssues.filter((x) => x.slideId === slideId) : [];
  const rules = p.grammarRules || {};
  for (const c of canvasContainers()) {
    c.paras.forEach((pEl, pi) => {
      const { list, text } = paraNodes(pEl);
      for (const tok of spellOn ? tokenize(text) : []) {
        if (!shouldCheck(tok, opts)) continue;
        const at = pointAt(list, tok.start);
        const lang = wordLang(at ? domRun(at[0]) : {}, tok.script, docLang);
        if (!lang) continue;
        const eng = checkerFor(lang);
        if (!eng || opts.ignored.has(tok.word.toLowerCase()) || eng.check(tok.word, { afterDigits: /\d$/.test(text.slice(0, tok.start)) })) continue;
        if (opts.ignoredOnce.has(`${slideId}|${c.id}|${c.cell ? `${c.cell.r},${c.cell.c}` : ''}|${pi}|${tok.start}|${tok.word}`)) continue;
        const range = makeRange(pEl, tok.start, tok.end);
        if (!range) continue;
        // the word being typed is not flagged until the caret leaves it
        if (caret && range.comparePoint && range.comparePoint(caret.node, caret.offset) === 0) continue;
        current.push({ range, word: tok.word, lang, elId: c.id, cell: c.cell, para: pi, start: tok.start, end: tok.end, kind: 'spelling' });
      }
      // offline grammar & style rules
      if (grammarOn && p.grammarAsYouType) for (const g of grammarIssues(text, rules)) {
        const at = pointAt(list, g.start);
        const run = at ? domRun(at[0]) : {};
        if (run.noProof || run.lang === 'zxx') continue;
        if (session.ignoredGrammar.has(`${g.rule}|${g.word}`) || opts.ignoredOnce.has(grammarKey({ slideId, elId: c.id, cell: c.cell, para: pi, start: g.start, word: g.word }))) continue;
        const range = makeRange(pEl, g.start, g.end);
        if (!range || (caret && range.comparePoint && range.comparePoint(caret.node, caret.offset) === 0 && g.rule !== 'repeated')) continue;
        current.push({ range, word: g.word, elId: c.id, cell: c.cell, para: pi, start: g.start, end: g.end, kind: 'grammar', suggestion: g.suggestion, reason: t(`gram.${g.rule}`), rule: g.rule });
      }
      for (const it of ai) {
        if (it.elId !== c.id || it.para !== pi || (it.cell?.r ?? -1) !== (c.cell?.r ?? -1) || (it.cell?.c ?? -1) !== (c.cell?.c ?? -1)) continue;
        // the text may have moved: find the phrase nearest to where it was
        let s = text.indexOf(it.word, Math.max(0, it.start - 40));
        if (s < 0) s = text.indexOf(it.word);
        if (s < 0) continue;
        const range = makeRange(pEl, s, s + it.word.length);
        if (range) current.push({ range, word: it.word, lang: it.lang, elId: c.id, cell: c.cell, para: pi, start: s, end: s + it.word.length, kind: 'grammar', suggestion: it.suggestion, reason: it.reason, ai: it });
      }
    });
  }
  setHighlight('msm-spell', current.filter((x) => x.kind === 'spelling').map((x) => x.range));
  setHighlight('msm-grammar', current.filter((x) => x.kind === 'grammar').map((x) => x.range));
}
export const squiggles = () => current;

const refreshSoon = debounce(refreshSquiggles, 160);

// ── right-click menu ──

let lastPoint = null;
function hitSquiggle(pt) {
  if (!pt) return null;
  for (const it of current) {
    for (const r of it.range.getClientRects()) if (pt.x >= r.left - 1 && pt.x <= r.right + 1 && pt.y >= r.top - 2 && pt.y <= r.bottom + 3) return it;
  }
  return null;
}

/** Replace a squiggled word: in the live editor when it is being edited, else in the model. */
export function replaceSquiggle(it, text) {
  const ed = canvas.editing;
  if (ed && ed.id === it.elId && (ed.cell?.r ?? -1) === (it.cell?.r ?? -1) && (ed.cell?.c ?? -1) === (it.cell?.c ?? -1)) {
    const doc = ed.el.ownerDocument;
    ed.el.focus();
    const s = doc.getSelection(); s.removeAllRanges(); s.addRange(it.range);
    doc.execCommand('insertText', false, text);
    canvas.commitEdit(false);
    refreshSquiggles();
    return true;
  }
  let ok = false;
  store.change(t('proof.change'), (d) => { ok = applyReplacement(d, { slideId: store.slide.id, elId: it.elId, cell: it.cell, para: it.para, start: it.start, end: it.end, word: it.word }, text); });
  if (it.ai) session.aiIssues = session.aiIssues.filter((x) => x !== it.ai);
  return ok;
}

/** Items for the top of the element context menu when the click is on a squiggled word. */
export function spellContextItems() {
  const it = hitSquiggle(lastPoint);
  lastPoint = null;
  if (!it) return [];
  if (it.kind === 'grammar') {
    return [
      it.suggestion != null ? { label: it.suggestion.trim() || t('proof.deleteWord'), detail: it.reason || '', icon: icon('proofGrammar'), action: () => replaceSquiggle(it, it.suggestion) } : { label: it.reason || it.word, icon: icon('info'), disabled: true },
      { label: t('proof.ignoreOnce'), icon: icon('proofIgnore'), action: () => { if (it.ai) session.aiIssues = session.aiIssues.filter((x) => x !== it.ai); else session.ignoredOnce.add(grammarKey({ slideId: store.slide.id, ...it })); refreshSquiggles(); } },
      ...(it.rule ? [{ label: t('proof.ignoreRuleWord'), icon: icon('proofIgnore'), action: () => { session.ignoredGrammar.add(`${it.rule}|${it.word}`); refreshSquiggles(); } }] : []),
      { label: t('proof.grammarOptions'), icon: icon('settings'), action: () => import('../editor/settingsDialog.js').then((m) => m.openSettings('proofing')) },
      { separator: true },
    ];
  }
  const sug = suggest(it.word, it.lang);
  const items = sug.length ? sug.slice(0, 6).map((w) => ({ label: w, icon: icon('spell'), action: () => replaceSquiggle(it, w) })) : [{ label: t('proof.noSuggestions'), icon: icon('info'), disabled: true }];
  items.push(
    { label: t('proof.changeAll'), icon: icon('replaceAll'), disabled: !sug.length, action: () => { const n = changeAll(it.word, sug[0]); toast(t('proof.changedN', { n })); } },
    { label: t('proof.ignoreAll'), icon: icon('proofIgnore'), action: () => ignoreAll(it.word) },
    { label: t('proof.addToDict'), icon: icon('proofDict'), action: () => addToDictionary(it.word) },
    { label: t('cmd.spelling'), icon: icon('proofSpell'), action: () => import('./reviewPane.js').then((m) => m.showReviewPane('spelling')) },
    { separator: true },
  );
  return items;
}

export function changeAll(word, to) {
  if (canvas.editing) canvas.endEdit();
  let n = 0;
  store.change(t('proof.changeAll'), (d) => { n = replaceAllWord(d, word, to); });
  return n;
}

// ── wiring ──

let wired = false;
export function initSpell() {
  if (wired) return;
  wired = true;
  const host = document.getElementById('canvas-slide-host');
  if (host) new MutationObserver(() => refreshSoon()).observe(host, { childList: true });
  store.on('change', refreshSoon); store.on('slide', refreshSoon); store.on('doc', () => { session.reset(); refreshSoon(); });
  canvas.on('editStart', (ed) => { try { ed.el.spellcheck = false; } catch { /* */ } refreshSoon(); });
  canvas.on('editEnd', refreshSoon);
  // optional: the AI grammar check of the slide after each edit (Settings › Proofing)
  const aiAuto = debounce(() => {
    const p = proofSettings();
    if (!p.grammarCheck || !p.grammarAi || !p.grammarAiAuto || !store.doc || canvas.editing) return;
    import('./proofAi.js').then((m) => m.aiProofCheck({ scope: 'slide', kind: 'grammar' })).then(() => refreshSquiggles()).catch(() => {});
  }, 2500);
  canvas.on('editEnd', aiAuto);
  canvas.on('textInput', refreshSoon);
  canvas.on('zoom', refreshSoon);
  document.addEventListener('selectionchange', () => { if (canvas.editing) refreshSoon(); });
  settings.on('change', (k) => { if (k === 'proof' || k === 'spell' || k === '*') { engine?.setUserWords(proofSettings().customWords); koEngine?.setUserWords(proofSettings().customWords); refreshSoon(); } });
  // F7 / Shift+F7 / Ctrl+Alt+Space also while typing in a text box (the editor keeps other keys to itself)
  document.addEventListener('keydown', (e) => {
    if (!canvas.editing || !canvas.editing.el.contains(e.target)) return;
    const id = e.key === 'F7' && !e.ctrlKey && !e.altKey ? (e.shiftKey ? 'thesaurus' : 'spelling') : (e.code === 'Space' && (e.ctrlKey || e.metaKey) && e.altKey ? 'readAloud' : null);
    if (!id) return;
    e.preventDefault(); e.stopPropagation();
    import('../editor/commands.js').then((m) => m.run(id));
  }, true);
  // remember where the right-click was (the menu is built right after)
  document.getElementById('canvas-scroll')?.addEventListener('contextmenu', (e) => { lastPoint = { x: e.clientX, y: e.clientY }; }, true);
  // dictionary in the background once the page is idle
  setTimeout(() => (window.requestIdleCallback ? window.requestIdleCallback(() => loadDictionary().catch(() => {}), { timeout: 3000 }) : loadDictionary().catch(() => {})), 1500);
}
