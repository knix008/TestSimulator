// Ink to Text and Ink to Math (package draw): the selected ink (or all ink on the slide) is drawn
// to a picture and read by the AI vision model of Settings › AI (local AI server vision model, Claude or an
// OpenAI-compatible server — the Ink Equation path of editor/equationEditor.js). The result can be
// corrected, then replaces the ink with a text box / an equation at the same place.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { makeElement, resolveColor, textBody, paragraph } from '../core/model.js';
import { openDialog } from '../editor/dialogs.js';
import { h } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { inkSvgBody } from '../render/ink.js';
import { inkTargets } from './drawMode.js';
import { strokesBounds, toSlideStrokes, inkFromSlideStrokes } from './inkGeom.js';

export const TEXT_PROMPT = 'This image is handwriting. Transcribe the handwritten text exactly as written (keep the line breaks and the language). Reply with the text only — no quotes, no explanation.';
export function cleanTextAnswer(s) {
  let x = String(s || '').trim();
  x = x.replace(/^```[a-z]*\s*/i, '').replace(/```$/, '').trim();
  if (/^["“'].*["”']$/s.test(x)) x = x.slice(1, -1);
  return x.replace(/^(the )?(handwritten )?text (says|reads|is):?\s*/i, '').trim();
}

/** The ink elements as one combined ink (slide coordinates) — for the picture and the box. */
export function combinedInk(els) {
  const strokes = els.flatMap((e) => toSlideStrokes(e));
  if (!strokes.length) return null;
  return { id: 'combined', type: 'ink', ...inkFromSlideStrokes(strokes) };
}
/** PNG (base64) of ink on white, the longer side scaled to about `size` px. */
export function inkPng(ink, theme, size = 900) {
  const pad = 16;
  const k = Math.min(4, size / Math.max(ink.w, ink.h));
  const W = Math.round(ink.w * k + pad * 2), H = Math.round(ink.h * k + pad * 2);
  const body = inkSvgBody(ink, { resolve: (c) => resolveColor(c, theme), idPrefix: 'ai', hit: false });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${-pad / k} ${-pad / k} ${W / k} ${H / k}"><rect x="${-pad / k}" y="${-pad / k}" width="${W / k}" height="${H / k}" fill="#ffffff"/>${body}</svg>`;
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(img, 0, 0); resolve(c.toDataURL('image/png').split(',')[1]); };
    img.onerror = () => reject(new Error('ink picture'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

/** Ink to Text ('text') / Ink to Math ('math'). */
export async function inkToAi(kind = 'text') {
  const els = inkTargets();
  if (!els.length) { const { toast } = await import('../editor/dialogs.js'); toast(t('draw.noInk')); return null; }
  const ink = combinedInk(els);
  const theme = store.doc.theme;
  const b64 = await inkPng(ink, theme);
  const math = kind === 'math';
  const pic = h('img', { class: 'ink-ai-pic', src: `data:image/png;base64,${b64}`, alt: '' });
  const status = h('div', { class: 'dlg-hint ink-ai-status', 'data-testid': 'ink-ai-status' });
  const out = h('textarea', { class: 'dlg-text ink-ai-out', spellcheck: 'false', rows: math ? 3 : 4, placeholder: t(math ? 'draw.mathResult' : 'draw.textResult'), 'data-testid': 'ink-ai-out' });
  out.addEventListener('keydown', (e) => e.stopPropagation());
  const prev = h('div', { class: 'eq-preview small ink-ai-prev' });
  let previewFn = null;
  if (math) {
    const m = await import('../editor/equationEditor.js');
    previewFn = () => { prev.innerHTML = out.value.trim() ? m.mathPreviewHtml(out.value, { size: 22 }) : ''; };
    out.addEventListener('input', previewFn);
  }
  let busy = null;
  const recognize = async () => {
    busy?.abort();
    busy = new AbortController();
    status.classList.remove('err');
    status.innerHTML = `${icon('drawAi')} ${escapeHtml(t('draw.recognizing'))}`;
    try {
      const { recognizeInk, cleanLatexAnswer } = await import('../editor/equationEditor.js');
      const r = await recognizeInk(b64, math ? { signal: busy.signal } : { signal: busy.signal, prompt: TEXT_PROMPT, clean: cleanTextAnswer });
      out.value = math ? r.latex : cleanTextAnswer(r.text ?? r.latex);
      void cleanLatexAnswer;
      previewFn?.();
      status.innerHTML = `${icon('check')} ${escapeHtml(r.substituted ? t('eq.inkDoneOther', { model: r.model, other: r.substituted }) : t('eq.inkDone', { model: r.model }))}`;
    } catch (e) {
      if (busy?.signal.aborted) return;
      status.classList.add('err');
      status.innerHTML = `${icon('warning')} ${escapeHtml(String(e.message || e))}<br>${escapeHtml(t('draw.aiOffline'))}`;
    }
  };
  const body = h('div', { class: 'ink-ai-body' }, h('div', { class: 'ink-ai-picbox' }, pic), status, h('div', { class: 'eq-label', text: t(math ? 'eq.latex' : 'draw.recognizedText') }), out, math ? prev : null);
  const ctx = openDialog({ id: 'inkai', title: t(math ? 'draw.inkToMath' : 'draw.inkToText'), icon: math ? 'drawInkMath' : 'drawInkText', size: 'l', body, onClose: () => busy?.abort(), buttons: [
    { label: t('cmd.aiSettings'), icon: 'settings', left: true, action: () => { import('../editor/settingsDialog.js').then((m) => m.openSettings('ai')); return false; } },
    { label: t('draw.recognizeAgain'), icon: 'drawAi', left: true, action: () => { recognize(); return false; } },
    { label: t('btn.cancel'), value: null, icon: 'close' },
    { label: t('draw.replaceInk'), primary: true, icon: math ? 'equation' : 'text', action: () => {
      const v = out.value.trim();
      if (!v) { status.classList.add('err'); status.textContent = t('draw.nothingRecognized'); return false; }
      replaceInk(els, ink, v, math);
      return true;
    } },
  ] });
  recognize();
  return ctx;
}

/** Replaces the ink with a text box / equation of the same place and colour. */
export function replaceInk(els, ink, value, math) {
  const pen = els.flatMap((e) => e.strokes).find((s) => s.tool !== 'highlighter') || els[0].strokes[0];
  const color = pen?.effect && pen.effect !== 'none' ? 'theme:text' : (pen?.color || 'theme:text');
  const lines = Math.max(1, value.split('\n').length);
  const b = strokesBounds(toSlideStrokes(ink));
  const size = Math.max(10, Math.min(96, Math.round((b.h / lines) * 0.75 * 0.85)));
  let el;
  if (math) {
    el = makeElement('equation', { name: t('draw.inkToMath'), latex: value, x: b.x, y: b.y, w: Math.max(80, b.w), h: Math.max(40, b.h), fontSize: Math.max(14, Math.min(72, size)), color, align: 'left' });
  } else {
    el = makeElement('text', { name: t('draw.inkToText'), x: b.x, y: b.y, w: Math.max(60, b.w + 24), h: Math.max(30, b.h),
      text: textBody(value.split('\n').map((l) => paragraph(l, {}, { size, color })), { autofit: 'resize' }) });
  }
  const ids = new Set(els.map((e) => e.id));
  store.change(t(math ? 'draw.inkToMath' : 'draw.inkToText'), () => {
    const s = store.slide;
    const at = s.elements.findIndex((e) => ids.has(e.id));
    s.elements = s.elements.filter((e) => !ids.has(e.id));
    s.elements.splice(Math.max(0, Math.min(at, s.elements.length)), 0, el);
    s.animations = (s.animations || []).map((a) => (ids.has(a.target) ? { ...a, target: el.id } : a)).filter((a, i, list) => list.findIndex((x) => x.target === a.target && x.effect === a.effect && x.kind === a.kind) === i);
  });
  store.select([el.id]);
  return el;
}
