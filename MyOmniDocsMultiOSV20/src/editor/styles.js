// Changed paragraph styles (Format → Styles → Modify style…). The document keeps, per style, only
// what differs from the built-in look (doc.styles: [{ id, font, size, color, bold, italic,
// underline, align, spaceBefore, spaceAfter, lineHeight }], the core's StyleSpec); the view turns
// them into a style sheet of its own. The same rules are in the core (StyleSpec::selector / css),
// for the HTML it writes. The rules are not !important: a paragraph's own formatting still wins.
import { blockStyle, setBlockStyle, ownStyle, wordLine, standIns, lineSpacingOf, lineRuleOf, isOwnStyle, PARAGRAPH_STYLES } from './format.js';
import { t } from '../i18n.js';

/** The paragraphs of a style in the editor's markup. */
export function selectorOf(id) {
  if (id === 'p') return 'p:not([class]), li';
  if (/^h[1-6]$/.test(id)) return id;
  if (isOwnStyle(id)) return `:is(p.${CSS.escape(id)}, li.${CSS.escape(id)}, [data-cs='${id.replace(/['\\]/g, '')}'])`;
  return `p.${id}`;
}

/** The styles to choose from: [id, name, icon], the built-in ones and the document's own (`letters`: those for letters too). */
export function styleList(model, letters = true) {
  const own = (model?.styles ?? []).filter((s) => isOwnStyle(s.id) && s.name && (letters || s.kind !== 'char'));
  return [...PARAGRAPH_STYLES.map((s) => [s, t(`style.${s}`), s.startsWith('h') ? 'heading' : s === 'p' ? 'paragraphMark' : 'styles']), ...own.map((s) => [s.id, s.name, s.kind === 'char' ? 'letterStyle' : 'ownStyle'])];
}
export const styleName = (model, id) => (model?.styles ?? []).find((s) => s.id === id && s.name)?.name ?? t(`style.${id}`);

/** The id an own style of this name gets (the core's StyleSpec::own_id). */
export const ownStyleId = (name) => `u-${[...name.trim()].map((c) => (/[\p{L}\p{N}]/u.test(c) ? c.toLowerCase() : '-')).join('')}`;

/** An own style with what the styles it builds on say (StyleSpec::with_base). */
export function withBase(spec, styles) {
  const out = { ...spec };
  for (let at = spec.base, n = 0; isOwnStyle(spec.id) && at && at !== spec.id && n < 8; n += 1) {
    const base = (styles ?? []).find((s) => s.id === at);
    if (!base) break;
    if (out.lineHeight == null) out.lineRule = base.lineRule;
    for (const key of ['font', 'size', 'color', 'bold', 'italic', 'underline', 'align', 'spaceBefore', 'spaceAfter', 'lineHeight', 'indentLeft', 'indentFirst', 'shading', 'border']) if (out[key] == null || out[key] === '' || (key === 'size' && !out[key])) out[key] = base[key];
    at = base.base;
  }
  return out;
}

const hex = (v) => /^#[0-9a-f]{3,8}$/i.test(v ?? '');
const safeFont = (v) => String(v).replace(/['";{}\\]/g, '');

/** The CSS declarations of a changed style. */
export function cssOf(spec) {
  const out = [];
  // (Its lines as the DOCX layout sets them in its font.)
  if (spec.font) out.push(`font-family: '${safeFont(spec.font)}', ${standIns(spec.font) || 'var(--doc-fallback, sans-serif)'}`, `--font-line: ${wordLine(spec.font)}`);
  if (spec.size > 0) out.push(`font-size: ${spec.size}pt`);
  if (hex(spec.color)) out.push(`color: ${spec.color}`);
  if (spec.bold != null) out.push(`font-weight: ${spec.bold ? 'bold' : 'normal'}`);
  if (spec.italic != null) out.push(`font-style: ${spec.italic ? 'italic' : 'normal'}`);
  if (spec.underline != null) out.push(`text-decoration: ${spec.underline ? 'underline' : 'none'}`);
  if (['left', 'center', 'right', 'justify'].includes(spec.align)) out.push(`text-align: ${spec.align}`);
  if (spec.spaceBefore != null) out.push(`margin-top: ${spec.spaceBefore}pt`);
  if (spec.spaceAfter != null) out.push(`margin-bottom: ${spec.spaceAfter}pt`);
  // m of the DOCX layout's lines in the font: each block's line height is --lines × --line (editor.css).
  // (Or so many times the letter size: --em.)
  if (spec.lineHeight != null) out.push(...(spec.lineRule === 'em' ? [`--em: ${spec.lineHeight}`] : [`--lines: ${spec.lineHeight}`, '--em: initial']));
  if (spec.indentLeft != null) out.push(`margin-left: ${spec.indentLeft}pt`);
  if (spec.indentFirst != null) out.push(`text-indent: ${spec.indentFirst}pt`);
  if (hex(spec.shading)) out.push(`background-color: ${spec.shading}`);
  if (/^[\d.]+pt (solid|dashed|dotted|double) #[0-9a-f]{6}$/i.test(spec.border ?? '')) out.push(`border: ${spec.border}`, ...(spec.kind === 'char' ? [] : ['padding: 2pt 4pt']));
  return out.join('; ');
}

/** True when nothing is changed. */
export function isEmptySpec(spec) {
  return !spec || (!spec.name && !cssOf(spec));
}

/** The style sheet of a document's changed styles, for the page stack marked `key`. */
export function styleSheetOf(styles, key) {
  return (styles ?? []).filter((spec) => spec?.id && !isEmptySpec(spec))
    .map((spec) => {
      const full = withBase(spec, styles);
      const at = `.page-stack[data-styles="${key}"] :is(.doc-body, .doc-notes, .sheet-part)`;
      // (Lines lower than their letters, in cells: editor.css.)
      const low = full.lineRule === 'em' && full.lineHeight < 1 ? `\n${at} td :is(${selectorOf(spec.id)}) { position: relative; top: ${Math.round((1 - full.lineHeight) * 500) / 1000}em;${full.lineHeight < 0.02 ? ' height: 0;' : ''} }` : '';
      return `${at} :is(${selectorOf(spec.id)}) { ${cssOf(full)}; }${low}`;
    })
    .join('\n');
}

/** Enter at the end of a paragraph: the new one takes the style its own says comes next. */
export function nextStyle(model) {
  const at = getSelection()?.anchorNode;
  const block = (at?.nodeType === 1 ? at : at?.parentElement)?.closest?.('p, h1, h2, h3, h4, h5, h6');
  const before = block?.previousElementSibling;
  if (!before || block.textContent.trim() || !before.textContent.trim() || blockStyle(before) !== blockStyle(block)) return;
  const next = (model?.styles ?? []).find((s) => s.id === blockStyle(before))?.next;
  if (!next || next === blockStyle(block)) return;
  const el = setBlockStyle(block, next);
  const r = document.createRange();
  r.setStart(el, 0);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
}

/** Gives the document's style `id` these changes (none: back to the built-in look). */
export function setSpec(model, id, spec) {
  const rest = (model.styles ?? []).filter((s) => s.id !== id);
  model.styles = isEmptySpec(spec) ? rest : [...rest, { ...spec, id }];
}

/** The document's changes to style `id` (an empty one when none). */
export function specOf(model, id) {
  return { id, font: '', size: 0, color: '', bold: null, italic: null, underline: null, align: '', spaceBefore: null, spaceAfter: null, lineHeight: null, lineRule: '', ...(model?.styles ?? []).find((s) => s.id === id) };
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
  // As a multiple of the DOCX layout's line in the font (what the DOCX layout and the core call line spacing).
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
    lineRule: ['', 'atLeast'].includes(lineRuleOf(block).rule) ? '' : 'em',
  };
}
