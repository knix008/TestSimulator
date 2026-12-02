// Package textmore — AutoCorrect / AutoFormat as you type on any rich-text editor (slide text,
// speaker notes, outline rows), the AutoFit Options button (⚡ when text overflows its placeholder:
// AutoFit, Stop Fitting, Split Text Between Two Slides, Continue on a New Slide, Change to Two
// Columns), and the AutoCorrect rows of Settings › Proofing (options + the replacement list).
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { escapeHtml, deepClone, uid } from '../core/util.js';
import { icon } from '../editor/uiIcons.js';
import { h, check, ibtn } from '../editor/controls.js';
import { findElement, makeSlide } from '../core/model.js';
import { correctTyped, AC_DEFAULTS, AC_BUILTIN, splitParagraphs } from './autocorrect.js';

export function acSettings() { return { ...AC_DEFAULTS, ...(settings.get('autoCorrect') || {}) }; }
export function setAc(patch) { settings.set('autoCorrect', { ...(settings.get('autoCorrect') || {}), ...patch }); }

const attached = new WeakSet();
const isAtom = (n) => n?.nodeType === 1 && (n.classList.contains('tp-field') || n.classList.contains('tp-math') || n.classList.contains('tp-bullet'));

/** Text of the paragraph from its start to the caret (bullets / fields count as their text). */
function textBefore(para, node, off) {
  const r = para.ownerDocument.createRange();
  r.selectNodeContents(para);
  const b = para.querySelector(':scope > .tp-bullet');
  if (b) r.setStartAfter(b);
  r.setEnd(node, off);
  return r.toString();
}
/** A range covering the `n` characters before (node, off) inside para. */
function rangeBack(para, node, off, n) {
  const d = para.ownerDocument;
  const w = d.createTreeWalker(para, NodeFilter.SHOW_TEXT, { acceptNode: (x) => (x.parentElement?.closest('.tp-bullet, .tp-field, .tp-math') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  const texts = [];
  while (w.nextNode()) texts.push(w.currentNode);
  let i = texts.indexOf(node);
  let o = off;
  if (i < 0) { i = texts.length - 1; o = texts[i]?.nodeValue.length || 0; }
  let left = n;
  while (i >= 0 && left > o) { left -= o; i--; o = texts[i]?.nodeValue.length || 0; }
  if (i < 0) return null;
  const r = d.createRange();
  r.setStart(texts[i], o - left);
  r.setEnd(node.nodeType === 3 ? node : texts.at(-1), node.nodeType === 3 ? off : texts.at(-1).nodeValue.length);
  return r;
}

/**
 * AutoCorrect as you type on a contenteditable root (paragraphs are its .tp children).
 * opts: { lists = true, onList(bullet, para), onChange() }
 */
export function attachAutoCorrect(root, { lists = true, onList = null, onChange = null } = {}) {
  if (!root || attached.has(root)) return;
  attached.add(root);
  let busy = false;
  root.addEventListener('input', (e) => {
    if (busy || e.inputType !== 'insertText' || !e.data || e.isComposing) return;
    const o = acSettings();
    if (!o.enabled) return;
    const d = root.ownerDocument;
    const s = d.getSelection();
    if (!s.rangeCount || !s.isCollapsed) return;
    const node = s.anchorNode, off = s.anchorOffset;
    if (!root.contains(node)) return;
    const para = (node.nodeType === 1 ? node : node.parentElement).closest('.tp') || root;
    if (!root.contains(para) && para !== root) return;
    const before = textBefore(para, node, off);
    const typed = e.data.slice(-1);
    const act = correctTyped(before, typed, { ...o, bullets: o.bullets && lists });
    if (!act) return;
    busy = true;
    try {
      if (act.kind === 'replace') {
        const r = rangeBack(para, node, off, act.del);
        if (!r) return;
        s.removeAllRanges(); s.addRange(r);
        d.execCommand('insertText', false, act.ins);
        root.dataset.acLast = JSON.stringify({ from: r.toString?.() || '', to: act.ins });
      } else if (act.kind === 'list') {
        const r = rangeBack(para, node, off, act.del);
        if (!r) return;
        s.removeAllRanges(); s.addRange(r);
        d.execCommand('delete');
        let props = {};
        try { props = JSON.parse(para.dataset.p || '{}'); } catch { /* */ }
        props.bullet = act.bullet;
        para.dataset.p = JSON.stringify(props);
        onList?.(act.bullet, para);
      } else if (act.kind === 'link') {
        const len = act.end - act.start;
        const back = before.length - act.start;
        const r = rangeBack(para, node, off, back);
        if (!r) return;
        const caret = d.createRange(); caret.setStart(node, off); caret.collapse(true);
        const wr = d.createRange(); wr.setStart(r.startContainer, r.startOffset);
        const endR = rangeBack(para, node, off, back - len);
        wr.setEnd(endR.startContainer, endR.startOffset);
        s.removeAllRanges(); s.addRange(wr);
        d.execCommand('createLink', false, act.url);
        const a = (wr.startContainer.nodeType === 1 ? wr.startContainer : wr.startContainer.parentElement)?.closest?.('a') || para.querySelector(`a[href="${CSS.escape(act.url)}"]`);
        if (a) a.dataset.href = act.url;
        const end = d.createRange();
        end.selectNodeContents(para); end.collapse(false);
        s.removeAllRanges(); s.addRange(end);
      } else if (act.kind === 'super') {
        const r1 = rangeBack(para, node, off, before.length - act.from);
        const r2 = rangeBack(para, node, off, before.length - act.to);
        if (!r1 || !r2) return;
        const wr = d.createRange(); wr.setStart(r1.startContainer, r1.startOffset); wr.setEnd(r2.startContainer, r2.startOffset);
        s.removeAllRanges(); s.addRange(wr);
        d.execCommand('superscript');
        const end = d.createRange(); end.selectNodeContents(para); end.collapse(false);
        s.removeAllRanges(); s.addRange(end);
        // the boundary typed after it is not superscript
        d.execCommand('superscript');
      }
      root.dispatchEvent(new CustomEvent('msm-autocorrect', { detail: act }));
      onChange?.(act);
    } finally { busy = false; }
  });
}

// ───────────── slide text editing (canvas) ─────────────

let fitBtn = null;
export function initAutoCorrectCanvas(canvas) {
  canvas.on('editStart', (ed) => {
    if (!ed?.el) return;
    attachAutoCorrect(ed.el, { lists: !ed.cell || true, onList: () => canvas.commitEdit(false), onChange: () => { canvas.renumber?.(); } });
    requestAnimationFrame(() => updateFitButton(canvas));
  });
  canvas.on('textInput', () => updateFitButton(canvas));
  canvas.on('editEnd', () => hideFitButton());
  store.on('slide', () => hideFitButton());
}

function overflowing(canvas) {
  const ed = canvas.editing;
  if (!ed || ed.cell) return null;
  const f = findElement(store.slide, ed.id);
  const el = f?.el;
  if (!el?.text || el.text.autofit === 'resize') return null;
  const box = ed.node.querySelector('.el-text');
  const inner = ed.node.querySelector('.el-text-inner');
  if (!box || !inner) return null;
  const cs = getComputedStyle(box);
  const avail = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const over = inner.scrollHeight > avail + 2;
  const shrunk = (el.text.fit || 1) < 0.999;
  return over || shrunk ? { el, over, shrunk } : null;
}
function hideFitButton() { fitBtn?.remove(); fitBtn = null; }
export function updateFitButton(canvas) {
  if (!acSettings().autofit) { hideFitButton(); return; }
  const st = overflowing(canvas);
  if (!st) { hideFitButton(); return; }
  const r = canvas.editing.node.getBoundingClientRect();
  if (!fitBtn) {
    fitBtn = document.createElement('button');
    fitBtn.type = 'button';
    fitBtn.className = 'tm-autofit-btn';
    fitBtn.id = 'tm-autofit-btn';
    fitBtn.title = t('af.button');
    fitBtn.innerHTML = icon('autofitBolt');
    fitBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (e.button !== 0) return;
      fitBtn.addEventListener('click', (ev) => ev.stopPropagation(), { once: true });
      const b = fitBtn.getBoundingClientRect();
      window.ContextMenu?.show(b.left, b.bottom + 2, autofitMenu(canvas));
    });
    document.body.appendChild(fitBtn);
  }
  fitBtn.style.left = `${Math.round(r.left - 30)}px`;
  fitBtn.style.top = `${Math.round(r.bottom - 26)}px`;
}

function autofitMenu(canvas) {
  const st = overflowing(canvas) || { el: findElement(store.slide, canvas.editing?.id)?.el };
  const el = st.el;
  if (!el) return [];
  const id = el.id;
  const cur = el.text?.autofit || 'none';
  const isBody = !!el.placeholder && /^body/.test(el.placeholder);
  const run = (label, fn) => () => { canvas.endEdit(); fn(); hideFitButton(); };
  return [
    { label: t('af.fit'), icon: icon('afShrink'), checked: cur === 'shrink', action: run(t('af.fit'), () => setAutofit(id, 'shrink')) },
    { label: t('af.stop'), icon: icon('afStop'), checked: cur === 'none', action: run(t('af.stop'), () => setAutofit(id, 'none')) },
    { separator: true },
    { label: t('af.split'), icon: icon('afSplit'), disabled: !isBody || el.text.paragraphs.length < 2, action: run(t('af.split'), () => splitBetweenSlides(id)) },
    { label: t('af.continue'), icon: icon('afContinue'), action: run(t('af.continue'), () => continueOnNewSlide(id)) },
    { label: t('af.twoCols'), icon: icon('afColumns'), checked: (el.text.columns || 1) === 2, action: run(t('af.twoCols'), () => twoColumns(id)) },
    { separator: true },
    { label: t('af.options'), icon: icon('settings'), action: () => import('../editor/settingsDialog.js').then((m) => m.openSettings('proofing')) },
  ];
}
function setAutofit(id, v) {
  store.change(t('i.autofit'), () => { const f = findElement(store.slide, id); if (f?.el.text) { f.el.text.autofit = v; if (v !== 'shrink') delete f.el.text.fit; } });
}
export function splitBetweenSlides(id) {
  let newId = null;
  store.change(t('af.split'), (doc) => {
    const s = store.slide;
    const f = findElement(s, id);
    if (!f?.el.text || f.el.text.paragraphs.length < 2) return;
    const [a, b] = splitParagraphs(f.el.text.paragraphs);
    f.el.text.paragraphs = a;
    const copy = deepClone(s);
    const ns = makeSlide(doc, s.layout, s.master ? { master: s.master } : {});
    ns.elements = copy.elements.map((e) => ({ ...e, id: uid('e') }));
    // the copy keeps the title (with "(cont.)" like PowerPoint) and the second half of the text
    const nf = ns.elements.find((e) => e.placeholder === f.el.placeholder && e.text);
    if (nf) nf.text.paragraphs = deepClone(b);
    ns.elements = ns.elements.filter((e) => e.placeholder || e === nf);
    const title = ns.elements.find((e) => e.placeholder === 'title');
    if (title?.text?.paragraphs?.[0]) { const p0 = title.text.paragraphs[0]; const r0 = p0.runs.at(-1); if (r0 && r0.text && !/\(cont\.\)|\(계속\)$/.test(r0.text)) r0.text += ` ${t('af.cont')}`; }
    ns.animations = []; ns.comments = [];
    doc.slides.splice(doc.slides.indexOf(s) + 1, 0, ns);
    newId = ns.id;
  });
  if (newId) store.goto(newId);
}
export function continueOnNewSlide(id) {
  let newId = null;
  store.change(t('af.continue'), (doc) => {
    const s = store.slide;
    const ns = makeSlide(doc, s.layout, s.master ? { master: s.master } : {});
    const title = ns.elements.find((e) => e.placeholder === 'title');
    const ot = s.elements.find((e) => e.placeholder === 'title');
    if (title && ot) { title.text = deepClone(ot.text); const r0 = title.text.paragraphs[0]?.runs.at(-1); if (r0 && r0.text) r0.text += ` ${t('af.cont')}`; }
    doc.slides.splice(doc.slides.indexOf(s) + 1, 0, ns);
    newId = ns.id;
  });
  if (newId) store.goto(newId);
}
export function twoColumns(id) {
  store.change(t('af.twoCols'), () => { const f = findElement(store.slide, id); if (f?.el.text) { f.el.text.columns = (f.el.text.columns || 1) === 2 ? 1 : 2; f.el.text.colGap ??= 24; } });
}

// ───────────── Settings › Proofing › AutoCorrect ─────────────

export function autoCorrectSettingsRows({ srow }) {
  const o = acSettings();
  const opt = (k, label) => srow(t(label), '', check('', o[k], (v) => setAc({ [k]: v })));
  const listBox = h('div', { class: 'tm-ac-list', 'data-testid': 'ac-list' });
  const find = h('input', { type: 'text', placeholder: t('ac.find'), class: 'tm-ac-find' });
  find.addEventListener('keydown', (e) => e.stopPropagation());
  const list = () => (Array.isArray(acSettings().list) ? acSettings().list : AC_BUILTIN).map((x) => [...x]);
  const fill = () => {
    const q = find.value.trim().toLowerCase();
    listBox.innerHTML = '';
    const all = list();
    all.forEach(([from, to], i) => {
      if (q && !from.toLowerCase().includes(q) && !to.toLowerCase().includes(q)) return;
      const a = h('input', { type: 'text', value: from, 'aria-label': t('ac.replace') }), b = h('input', { type: 'text', value: to, 'aria-label': t('ac.with') });
      for (const x of [a, b]) { x.addEventListener('keydown', (e) => e.stopPropagation()); x.addEventListener('change', () => { const l = list(); l[i] = [a.value, b.value]; setAc({ list: l }); }); }
      listBox.appendChild(h('div', { class: 'tm-ac-row' }, a, h('span', { class: 'tm-ac-arrow', text: '→' }), b, ibtn('trash', '', () => { const l = list(); l.splice(i, 1); setAc({ list: l }); fill(); }, { title: t('btn.delete') })));
    });
  };
  find.addEventListener('input', fill);
  const nf = h('input', { type: 'text', placeholder: t('ac.replace'), class: 'tm-ac-new-from' }), nt = h('input', { type: 'text', placeholder: t('ac.with'), class: 'tm-ac-new-to' });
  for (const x of [nf, nt]) x.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') add(); });
  const add = () => { if (!nf.value.trim()) return; const l = list().filter(([f]) => f !== nf.value.trim()); l.unshift([nf.value.trim(), nt.value]); setAc({ list: l }); nf.value = ''; nt.value = ''; find.value = ''; fill(); };
  fill();
  return [
    h('div', { class: 'gallery-head', html: `${icon('autocorrect')} ${escapeHtml(t('ac.title'))}` }),
    opt('enabled', 'ac.enabled'), opt('quotes', 'ac.quotes'), opt('dashes', 'ac.dashes'), opt('fractions', 'ac.fractions'), opt('ordinals', 'ac.ordinals'),
    opt('bullets', 'ac.bullets'), opt('urls', 'ac.urls'), opt('capitalize', 'ac.capitalize'), opt('twoCaps', 'ac.twoCaps'), opt('days', 'ac.days'), opt('replace', 'ac.replaceOn'), opt('autofit', 'ac.autofit'),
    h('div', { class: 'tm-ac-head' }, h('b', { text: t('ac.listTitle') }), find),
    h('div', { class: 'tm-ac-add' }, nf, h('span', { class: 'tm-ac-arrow', text: '→' }), nt, ibtn('plus', t('btn.add'), add)),
    listBox,
    h('div', { class: 'ibtn-row' }, ibtn('refresh', t('ac.reset'), () => { setAc({ list: null }); fill(); })),
  ];
}
