// Package textmore — runs that are one unit inside a paragraph: fields (date / time, slide
// number, slide count) and inline equations. Drawn as non-editable spans (contenteditable=false)
// carrying their run in data-r and their text in data-t, so parseTextDom reads them back whole.
// DOM-free (returns HTML strings).
import { escapeHtml } from '../core/util.js';
import { latexToMathML } from '../render/math.js';
import { fieldText } from './fields.js';

const MATH_FONT = "'Cambria Math','STIX Two Math','Latin Modern Math',math,serif";

/** HTML of a field / inline-equation run. fields = { slideNo, slideCount, lang } or null (show the stored text). */
export function atomRunHtml(r, style, dataR, fields) {
  if (r.math) {
    let mml = '';
    try { mml = latexToMathML(r.math.latex || '', { display: false }); } catch { mml = ''; }
    mml = mml.replace('<math ', `<math style="font-family:${MATH_FONT};margin:0;display:inline" `);
    return `<span class="tp-math" contenteditable="false" data-r="${dataR}" data-t="${escapeHtml(r.text || '')}" style="${style};font-style:normal">${mml || escapeHtml(r.text || '')}</span>`;
  }
  const text = fields ? (fieldText(r.field, fields) || r.text || '') : (r.text || '');
  return `<span class="tp-field" contenteditable="false" data-r="${dataR}" data-t="${escapeHtml(text)}" data-field="${escapeHtml(r.field?.kind || '')}" style="${style}">${escapeHtml(text)}</span>`;
}
