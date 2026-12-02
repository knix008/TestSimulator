// Package textmore — equations: the equation editor's input format (LaTeX ⇄ UnicodeMath) and
// display (Professional / Linear), Equation › Conversions (Professional ⇄ Linear for equation
// objects), and inline equations inside text boxes (an equation run in a paragraph, drawn as MathML,
// double-click to edit, PPTX a14:m inside the paragraph).
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { seg } from '../editor/controls.js';
import { toast } from '../editor/dialogs.js';
import { canvas } from '../editor/canvas.js';
import * as ops from '../editor/ops.js';
import { unicodeMathToLatex, latexToUnicodeMath, linearText } from './unicodeMath.js';
import { atomRunHtml } from './atoms.js';
import { insertHtmlAtCaret, commitKeepingCaret } from './caret.js';

/** Equation editor: LaTeX ⇄ UnicodeMath input (the text is converted when switching). */
export function eqInputSeg(st, ta, draw) {
  const s = seg([{ value: 'latex', label: 'LaTeX', title: t('eq.inLatex') }, { value: 'unicode', label: t('eq.unicodeMath'), title: t('eq.inUnicode') }], st.input, (v) => {
    if (v === st.input) return;
    const latex = st.input === 'unicode' ? unicodeMathToLatex(ta.value) : ta.value;
    ta.value = v === 'unicode' ? latexToUnicodeMath(latex) : latex;
    st.input = v;
    settings.set('eqInput', v);
    ta.dispatchEvent(new Event('input'));
    draw?.();
  });
  s.classList.add('tm-eq-input');
  s.dataset.testid = 'eq-input-format';
  return s;
}
/** Equation editor: Professional (built up) / Linear (one line of UnicodeMath) display of the object. */
export function eqFormatSeg(st) {
  const s = seg([{ value: 'professional', label: t('eq.professional'), title: t('eq.professionalTip') }, { value: 'linear', label: t('eq.linear'), title: t('eq.linearTip') }], st.format, (v) => { st.format = v; });
  s.classList.add('tm-eq-format');
  s.dataset.testid = 'eq-display-format';
  return s;
}

const selEquations = () => store.selected().filter((e) => e.type === 'equation');
export const hasEquation = () => selEquations().length > 0 || !!mathAtCaret();
/** Equation › Conversions: Professional / Linear for the selected equation objects. */
export function setEquationFormat(format) {
  const els = selEquations();
  if (!els.length) { toast(t('eq.selectEq'), { kind: 'warn' }); return; }
  ops.updateSel(format === 'linear' ? t('cmd.eqToLinear') : t('cmd.eqToProfessional'), (x) => { if (x.type === 'equation') { if (format === 'linear') x.format = 'linear'; else delete x.format; } });
}

// ───────────── inline equations ─────────────
export function mathAtCaret() {
  const ed = canvas.editing;
  if (!ed) return null;
  const s = ed.el.ownerDocument.getSelection();
  const n = s?.anchorNode;
  const el = n && (n.nodeType === 1 ? n : n.parentElement);
  return el?.closest?.('.tp-math') || ed.el.querySelector('.tp-math.tm-picked') || null;
}
function mathRunHtml(latex) {
  const run = { text: linearText(latex), math: { latex } };
  return atomRunHtml(run, '', escapeHtml(JSON.stringify({ math: { latex } })), null);
}
/** Insert › Equation › Inline in Text: an equation in the paragraph at the caret (selected text = UnicodeMath). */
export async function insertInlineEquation() {
  const ed = canvas.editing;
  if (!ed) {
    // no caret: a selected text box gets the equation at its end
    const el = store.selected().find((e) => e.text);
    if (!el) { toast(t('eq.inlineNeedsText'), { kind: 'warn' }); return; }
    canvas.beginEdit(el.id);
    const r = document.createRange(); r.selectNodeContents(canvas.editing.el); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    return insertInlineEquation();
  }
  const d = ed.el.ownerDocument;
  const s = d.getSelection();
  const saved = s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
  const selected = saved && !saved.collapsed ? saved.toString() : '';
  const put = (latex) => {
    const cur = canvas.editing;
    if (!cur || !latex.trim()) return;
    cur.el.focus();
    if (saved) { s.removeAllRanges(); s.addRange(saved); }
    insertHtmlAtCaret(cur.el, mathRunHtml(latex));
    commitKeepingCaret(canvas);
  };
  if (selected.trim()) { put(unicodeMathToLatex(selected)); return; }
  const { openEquationEditor } = await import('../editor/equationEditor.js');
  openEquationEditor(null, '', { onDone: put });
}
/** Edit the inline equation (double-click on it while editing the text). */
export async function editInlineEquation(span) {
  const ed = canvas.editing;
  if (!ed || !span) return;
  let props = {};
  try { props = JSON.parse(span.dataset.r || '{}'); } catch { /* */ }
  const { openEquationEditor } = await import('../editor/equationEditor.js');
  openEquationEditor(null, props.math?.latex || '', { onDone: (latex) => {
    if (!canvas.editing || !document.contains(span)) return;
    if (!latex.trim()) { span.remove(); commitKeepingCaret(canvas); return; }
    const tmp = document.createElement('div');
    tmp.innerHTML = atomRunHtml({ ...props, text: linearText(latex), math: { latex } }, span.getAttribute('style') || '', escapeHtml(JSON.stringify({ ...props, math: { latex } })), null);
    span.replaceWith(tmp.firstElementChild);
    commitKeepingCaret(canvas);
  } });
}
/** Linear ⇄ Professional for the inline equation at the caret: as typed text and back. */
export function toggleInlineLinear() {
  const span = mathAtCaret();
  const ed = canvas.editing;
  if (!ed) return false;
  const d = ed.el.ownerDocument;
  if (span) {
    // Professional → Linear: the equation becomes its UnicodeMath text, selected
    let props = {};
    try { props = JSON.parse(span.dataset.r || '{}'); } catch { /* */ }
    const txt = latexToUnicodeMath(props.math?.latex || '');
    const r = d.createRange(); r.selectNode(span);
    const s = d.getSelection(); s.removeAllRanges(); s.addRange(r);
    d.execCommand('insertText', false, txt);
    commitKeepingCaret(canvas);
    return true;
  }
  const s = d.getSelection();
  if (s.rangeCount && !s.isCollapsed) { insertHtmlAtCaret(ed.el, mathRunHtml(unicodeMathToLatex(s.toString()))); commitKeepingCaret(canvas); return true; }
  toast(t('eq.selectLinear'), { kind: 'warn' });
  return false;
}

export function initMath() {
  canvas.on('editStart', (ed) => {
    if (!ed?.el || ed.el.dataset.tmMath) return;
    ed.el.dataset.tmMath = '1';
    ed.el.addEventListener('dblclick', (e) => { const sp = e.target.closest?.('.tp-math'); if (sp) { e.preventDefault(); e.stopPropagation(); editInlineEquation(sp); } });
    ed.el.addEventListener('click', (e) => { ed.el.querySelectorAll('.tm-picked').forEach((x) => x.classList.remove('tm-picked')); const sp = e.target.closest?.('.tp-math'); if (sp) sp.classList.add('tm-picked'); });
    ed.el.addEventListener('keydown', (e) => {
      // Alt+= : a new inline equation (PowerPoint's shortcut)
      if (e.altKey && !e.ctrlKey && (e.key === '=' || e.code === 'Equal')) { e.preventDefault(); insertInlineEquation(); }
    });
  });
}
