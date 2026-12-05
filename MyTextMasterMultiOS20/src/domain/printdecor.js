// What a printed document carries besides its text: a header and a footer (each with its place),
// page numbers (on or off, where, and in which form: "- 1 -", "1 / 9", "Ⅳ", "④" …), a cover page with
// the document's information, a table of contents and a list of figures. Pure (no DOM): the options
// from the settings, the @page CSS that prints the running header / footer / number (CSS margin boxes,
// counter(page) and counter(pages)), and the same texts for the print preview.
import { META_FIELDS } from './docmeta.js';

export const HEADER_ALIGNS = ['left', 'center', 'right'];
export const NUMBER_POSITIONS = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'];
export const NUMBER_FORMATS = ['plain', 'dash', 'ofTotal', 'word', 'wordOfTotal', 'paren', 'bracket', 'dot', 'angle', 'roman', 'romanLower', 'circled', 'custom'];
/** The fields the cover can show (each can be turned off for printing). */
export const COVER_FIELDS = META_FIELDS.filter((f) => f !== 'title');
export const DEFAULT_SHOW = ['subtitle', 'author', 'department', 'organization', 'version', 'date', 'docNumber', 'status'];
/** The fields that can be printed on every page (each in one of the six places, or nowhere). */
export const PAGE_FIELDS = META_FIELDS;
export const COVER_ALIGNS = ['left', 'center', 'right'];

/** "version:top-left,date:bottom-right" ⇄ { version: 'top-left', date: 'bottom-right' } (unknown fields and places dropped). */
export function parseFieldPos(text) {
  const out = {};
  for (const pair of String(text ?? '').split(',')) {
    const [field, pos] = pair.split(':').map((x) => x?.trim());
    if (PAGE_FIELDS.includes(field) && NUMBER_POSITIONS.includes(pos)) out[field] = pos;
  }
  return out;
}
/** "version:right,date:left" ⇄ { version: 'right', date: 'left' }: a cover field lined up on its own. */
export function parseCoverFieldAlign(text) {
  const out = {};
  for (const pair of String(text ?? '').split(',')) {
    const [field, align] = pair.split(':').map((x) => x?.trim());
    if (COVER_FIELDS.includes(field) && COVER_ALIGNS.includes(align)) out[field] = align;
  }
  return out;
}
export const formatCoverFieldAlign = (map) => COVER_FIELDS.filter((f) => COVER_ALIGNS.includes(map?.[f])).map((f) => `${f}:${map[f]}`).join(',');
export const formatFieldPos = (map) => PAGE_FIELDS.filter((f) => NUMBER_POSITIONS.includes(map?.[f])).map((f) => `${f}:${map[f]}`).join(',');

const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
export function roman(n) {
  let out = '';
  let v = Math.max(1, Math.floor(n));
  for (const [k, s] of ROMAN) while (v >= k) { out += s; v -= k; }
  return out;
}
const CIRCLED = [...'①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔㉕㉖㉗㉘㉙㉚㉛㉜㉝㉞㉟㊱㊲㊳㊴㊵㊶㊷㊸㊹㊺㊻㊼㊽㊾㊿'];
export const circled = (n) => CIRCLED[n - 1] ?? String(n);

/** The words around the number, by language ("1 쪽" / "Page 1"). */
const WORDS = {
  ko: { word: ['', ' 쪽'], wordOfTotal: ['', ' / ', ' 쪽'] },
  en: { word: ['Page ', ''], wordOfTotal: ['Page ', ' of ', ''] },
};

/**
 * A page number format as parts: strings, and { page } / { pages } with a counter style.
 * The same parts give the CSS (print) and the text (preview, tests).
 */
export function numberParts(format, { lang = 'ko', template = '- {page} -' } = {}) {
  const w = WORDS[lang === 'en' ? 'en' : 'ko'];
  const P = (style = 'decimal') => ({ page: style });
  const N = (style = 'decimal') => ({ pages: style });
  switch (format) {
    case 'plain': return [P()];
    case 'dash': return ['- ', P(), ' -'];
    case 'ofTotal': return [P(), ' / ', N()];
    case 'word': return [w.word[0], P(), w.word[1]];
    case 'wordOfTotal': return [w.wordOfTotal[0], P(), w.wordOfTotal[1], N(), w.wordOfTotal[2]];
    case 'paren': return ['(', P(), ')'];
    case 'bracket': return ['[', P(), ']'];
    case 'dot': return ['· ', P(), ' ·'];
    case 'angle': return ['〈 ', P(), ' 〉'];
    case 'roman': return [P('upper-roman')];
    case 'romanLower': return [P('lower-roman')];
    case 'circled': return [P('mt-circled')];
    case 'custom': return templateParts(template || '{page}');
    default: return [P()];
  }
}

/** "{page} / {pages}" (and {page:roman} …) as parts. */
function templateParts(template) {
  const out = [];
  const re = /\{(page|pages)(?::(roman|romanLower|circled))?\}/g;
  let last = 0;
  let m;
  const style = (s) => ({ roman: 'upper-roman', romanLower: 'lower-roman', circled: 'mt-circled' })[s] ?? 'decimal';
  while ((m = re.exec(template))) {
    if (m.index > last) out.push(template.slice(last, m.index));
    out.push(m[1] === 'page' ? { page: style(m[2]) } : { pages: style(m[2]) });
    last = re.lastIndex;
  }
  if (last < template.length) out.push(template.slice(last));
  return out;
}

const styled = (n, style) => (style === 'upper-roman' ? roman(n) : style === 'lower-roman' ? roman(n).toLowerCase() : style === 'mt-circled' ? circled(n) : String(n));

/** The parts as text for page `page` of `pages`. */
export const partsText = (parts, page, pages) => parts.map((p) => (typeof p === 'string' ? p : 'page' in p ? styled(page, p.page) : styled(pages, p.pages))).join('');

/** A CSS string literal. */
export const cssString = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`;
const counterCss = (name, style) => (style === 'decimal' ? `counter(${name})` : `counter(${name}, ${style})`);
/** The parts as a CSS `content` value. */
export const partsCss = (parts) => parts.filter((p) => p !== '').map((p) => (typeof p === 'string' ? cssString(p) : 'page' in p ? counterCss('page', p.page) : counterCss('pages', p.pages))).join(' ') || '""';

/** {title}, {author} … in a header or footer text (and {page} / {pages} as numbers). */
export function fillTemplate(text, values) {
  return templateParts(String(text ?? '').replace(/\{(\w+)\}/g, (all, key) => (key === 'page' || key === 'pages' ? all : String(values?.[key] ?? ''))));
}

/** The print options from the settings (and the document's information). */
export function decorFromSettings(s, meta = {}, { lang = 'ko', file = '' } = {}) {
  const show = new Set(String(s.printShowFields ?? DEFAULT_SHOW.join(',')).split(',').filter((f) => COVER_FIELDS.includes(f)));
  return {
    cover: Boolean(s.printCover),
    toc: Boolean(s.printToc),
    tocDepth: Math.min(6, Math.max(1, Number(s.printTocDepth) || 3)),
    tocNumbers: s.printTocNumbers !== false,
    figures: Boolean(s.printFigures),
    header: { on: Boolean(s.printHeader), text: String(s.printHeaderText ?? ''), align: HEADER_ALIGNS.includes(s.printHeaderAlign) ? s.printHeaderAlign : 'center' },
    footer: { on: Boolean(s.printFooter), text: String(s.printFooterText ?? ''), align: HEADER_ALIGNS.includes(s.printFooterAlign) ? s.printFooterAlign : 'center' },
    number: {
      on: s.printPageNumber !== false,
      pos: NUMBER_POSITIONS.includes(s.printPageNumberPos) ? s.printPageNumberPos : 'bottom-center',
      format: NUMBER_FORMATS.includes(s.printPageNumberFormat) ? s.printPageNumberFormat : 'dash',
      template: String(s.printPageNumberTemplate ?? '- {page} -'),
    },
    onCover: Boolean(s.printDecorOnCover),
    // Fields on every page: { version: 'top-left', … }, each with its name in front ("버전 1.2") or not.
    fieldPos: parseFieldPos(s.printFieldPos),
    fieldLabels: s.printFieldLabels !== false,
    coverAlign: COVER_ALIGNS.includes(s.printCoverAlign) ? s.printCoverAlign : 'center',
    coverFieldAlign: parseCoverFieldAlign(s.printCoverFieldAlign),
    show: [...show],
    meta: { ...meta },
    lang: lang === 'en' ? 'en' : 'ko',
    file,
  };
}

/** The values {title}, {author}, {file}, {today} … stand for. */
export function templateValues(d, today = '') {
  return { ...Object.fromEntries(META_FIELDS.map((f) => [f, d.meta?.[f] ?? ''])), file: d.file ?? '', today };
}

/**
 * Which text goes where on a page: { 'top-center': [parts…], … }. Header, footer and the page number
 * may share a place (joined with spaces, as one line).
 */
export function slotParts(d, today = '') {
  const slots = {};
  const add = (slot, parts) => { if (!parts.length || parts.every((p) => p === '')) return; (slots[slot] ||= []).push(parts); };
  const values = templateValues(d, today);
  if (d.header?.on && d.header.text.trim()) add(`top-${d.header.align}`, fillTemplate(d.header.text, values));
  if (d.footer?.on && d.footer.text.trim()) add(`bottom-${d.footer.align}`, fillTemplate(d.footer.text, values));
  // The document's fields where they were put (only those with a value), with their names when asked.
  for (const f of PAGE_FIELDS) {
    const pos = d.fieldPos?.[f];
    const value = d.meta?.[f];
    if (!pos || !value) continue;
    const name = d.fieldLabels ? d.labels?.fields?.[f] : '';
    add(pos, [name ? `${name} ${value}` : String(value)]);
  }
  if (d.number?.on) add(d.number.pos, numberParts(d.number.format, { lang: d.lang, template: d.number.template }));
  const out = {};
  for (const [slot, list] of Object.entries(slots)) out[slot] = list.flatMap((parts, i) => (i ? ['   ', ...parts] : parts));
  return out;
}

/** The @page rules that print the header, the footer and the page numbers. */
export function pageDecorCss(d, { today = '', font = '' } = {}) {
  const slots = slotParts(d, today);
  const family = font ? `${cssString(font)}, ` : '';
  const boxes = Object.entries(slots).map(([slot, parts]) => `@${slot}{content:${partsCss(parts)};font-family:${family}"Segoe UI","Malgun Gothic",sans-serif;font-size:9pt;color:#555;vertical-align:middle}`);
  let css = '@counter-style mt-circled{system:fixed;symbols:' + CIRCLED.map((c) => cssString(c)).join(' ') + ';fallback:decimal}';
  if (boxes.length) css += `@page{${boxes.join('')}}`;
  // The cover page: no header, footer or number unless asked for.
  if (d.cover && !d.onCover && boxes.length) css += `@page:first{${Object.keys(slots).map((slot) => `@${slot}{content:none}`).join('')}}`;
  return css;
}

/** The texts the preview draws on page `page` of `pages`: { 'top-center': '…' }. */
export function slotTexts(d, page, pages, today = '') {
  if (d.cover && !d.onCover && page === 1) return {};
  return Object.fromEntries(Object.entries(slotParts(d, today)).map(([slot, parts]) => [slot, partsText(parts, page, pages)]));
}
