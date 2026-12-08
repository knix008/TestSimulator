// Changed paragraph styles (Format → Styles → Modify style…). The document keeps, per style, only
// what differs from the built-in look (doc.styles: [{ id, font, size, color, bold, italic,
// underline, align, spaceBefore, spaceAfter, lineHeight }], the core's StyleSpec); the view turns
// them into a style sheet of its own. The same rules are in the core (StyleSpec::selector / css),
// for the HTML it writes. The rules are not !important: a paragraph's own formatting still wins.
import { ownStyle, wordLine, lineSpacingOf } from './format.js';

/** The paragraphs of a style in the editor's markup. */
export function selectorOf(id) {
  if (id === 'p') return 'p:not([class]), li';
  if (/^h[1-6]$/.test(id)) return id;
  return `p.${id}`;
}

const hex = (v) => /^#[0-9a-f]{3,8}$/i.test(v ?? '');
const safeFont = (v) => String(v).replace(/['";{}\\]/g, '');

/** The CSS declarations of a changed style. */
export function cssOf(spec) {
  const out = [];
  // (Its lines as Word sets them in its font.)
  if (spec.font) out.push(`font-family: '${safeFont(spec.font)}', var(--doc-fallback, sans-serif)`, `--font-line: ${wordLine(spec.font)}`);
  if (spec.size > 0) out.push(`font-size: ${spec.size}pt`);
  if (hex(spec.color)) out.push(`color: ${spec.color}`);
  if (spec.bold != null) out.push(`font-weight: ${spec.bold ? 'bold' : 'normal'}`);
  if (spec.italic != null) out.push(`font-style: ${spec.italic ? 'italic' : 'normal'}`);
  if (spec.underline != null) out.push(`text-decoration: ${spec.underline ? 'underline' : 'none'}`);
  if (['left', 'center', 'right', 'justify'].includes(spec.align)) out.push(`text-align: ${spec.align}`);
  if (spec.spaceBefore != null) out.push(`margin-top: ${spec.spaceBefore}pt`);
  if (spec.spaceAfter != null) out.push(`margin-bottom: ${spec.spaceAfter}pt`);
  // m of Word's lines in the font: each block's line height is --lines × --line (editor.css).
  if (spec.lineHeight != null) out.push(`--lines: ${spec.lineHeight}`);
  return out.join('; ');
}

/** True when nothing is changed. */
export function isEmptySpec(spec) {
  return !spec || !cssOf(spec);
}

/** The style sheet of a document's changed styles, for the page stack marked `key`. */
export function styleSheetOf(styles, key) {
  return (styles ?? []).filter((spec) => spec?.id && !isEmptySpec(spec))
    .map((spec) => `.page-stack[data-styles="${key}"] :is(.doc-body, .doc-notes, .sheet-part) :is(${selectorOf(spec.id)}) { ${cssOf(spec)}; }`)
    .join('\n');
}

/** Gives the document's style `id` these changes (none: back to the built-in look). */
export function setSpec(model, id, spec) {
  const rest = (model.styles ?? []).filter((s) => s.id !== id);
  model.styles = isEmptySpec(spec) ? rest : [...rest, { ...spec, id }];
}

/** The document's changes to style `id` (an empty one when none). */
export function specOf(model, id) {
  return { id, font: '', size: 0, color: '', bold: null, italic: null, underline: null, align: '', spaceBefore: null, spaceAfter: null, lineHeight: null, ...(model?.styles ?? []).find((s) => s.id === id) };
}

const rgbToHex = (rgb) => {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(rgb ?? '');
  return m ? `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : '';
};

/**
 * "Update style to match selection": the look of a paragraph as it is on screen (its text's font,
 * size, colour, weight… and its alignment and spacing).
 */
export function specFromBlock(block, id) {
  const text = [...block.querySelectorAll('*')].find((el) => el.firstChild?.nodeType === 3 && el.textContent.trim()) ?? block;
  const cs = getComputedStyle(text);
  const bs = getComputedStyle(block);
  const own = ownStyle(block);
  const pt = (px) => Math.round((parseFloat(px) * 72 / 96) * 10) / 10;
  const family = cs.fontFamily.split(',')[0].trim().replace(/^['"]|['"]$/g, '');
  // As a multiple of Word's line in the font (what Word and the core call line spacing).
  const lineHeight = lineSpacingOf(block);
  return {
    id,
    font: family && !family.startsWith('var(') ? family : '',
    size: pt(cs.fontSize),
    color: rgbToHex(cs.color),
    bold: Number(cs.fontWeight) >= 600,
    italic: cs.fontStyle === 'italic',
    underline: /underline/.test(cs.textDecorationLine ?? cs.textDecoration ?? ''),
    align: { start: 'left', end: 'right' }[bs.textAlign] ?? bs.textAlign,
    spaceBefore: pt(own.marginTop),
    spaceAfter: pt(own.marginBottom),
    lineHeight: Number.isFinite(lineHeight) ? lineHeight : null,
  };
}
