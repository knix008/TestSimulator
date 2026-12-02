// Print HTML for a code listing. Settings › print (and the preview toolbar)
// choose the page chrome and how pretty the listing looks: syntax colour,
// zebra rows, a gutter, wrap, type size. The listing is always split into
// A4 pages (one sheet per page) so the preview and the printout stay readable.
import { highlightTree, tags as t, tagHighlighter } from '@lezer/highlight';
import { syntaxTree, ensureSyntaxTree } from '@codemirror/language';

function yieldToUi() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(resolve, 0));
    else setTimeout(resolve, 0);
  });
}

function pageOf(n, total) { return `${n} / ${total}`; }

export const PRINT_PAPERS = {
  a4: { id: 'a4', w: 210, h: 297, electron: 'A4' },
  letter: { id: 'letter', w: 215.9, h: 279.4, electron: 'Letter' },
  legal: { id: 'legal', w: 215.9, h: 355.6, electron: 'Legal' },
  a5: { id: 'a5', w: 148, h: 210, electron: 'A5' },
};

export const PRINT_DEFAULTS = {
  printHeader: true,
  printLineNumbers: true,
  printBorder: false,
  printPageNumbers: false,
  printDate: false,
  printSyntax: true,
  printColor: true,
  printZebra: true,
  printGutter: true,
  printWrap: true,
  printFontSize: 9.5,
  printLineHeight: 1.45,
  printPaper: 'a4',
  printLandscape: false,
  printMargin: 12,
};

export function paperOf(id) {
  return PRINT_PAPERS[id] || PRINT_PAPERS.a4;
}

export function pageSizeMm(o) {
  const p = paperOf(o && o.printPaper);
  return (o && o.printLandscape) ? { w: p.h, h: p.w } : { w: p.w, h: p.h };
}

export function pageSizePx(o) {
  const { w, h } = pageSizeMm(o);
  const mm = 96 / 25.4;
  return { w: Math.round(w * mm), h: Math.round(h * mm) };
}

export function electronPageSize(id) {
  return paperOf(id).electron;
}

function marginMm(o) {
  const v = Number(o && o.printMargin);
  return Number.isFinite(v) ? Math.max(6, Math.min(30, v)) : 12;
}

export function printOptsOf(settings) {
  const s = settings || {};
  const n = (k, d) => { const v = Number(s[k]); return Number.isFinite(v) && v > 0 ? v : d; };
  const paper = paperOf(s.printPaper).id;
  return {
    printHeader: s.printHeader !== false,
    printLineNumbers: s.printLineNumbers !== false,
    printBorder: !!s.printBorder,
    printPageNumbers: !!s.printPageNumbers,
    printDate: !!s.printDate,
    printSyntax: s.printSyntax !== false,
    printColor: s.printColor !== false,
    printZebra: s.printZebra !== false,
    printGutter: s.printGutter !== false,
    printWrap: s.printWrap !== false,
    printFontSize: n('printFontSize', 9.5),
    printLineHeight: n('printLineHeight', 1.45),
    tabSize: Math.max(1, Math.min(16, n('tabSize', 4))),
    printFont: String(s.fontFamily || '').trim(),
    printPaper: paper,
    printLandscape: !!s.printLandscape,
    printMargin: marginMm(s),
  };
}

const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const expand = (s, tabSize) => esc(s).replace(/\t/g, ' '.repeat(tabSize || 4));

// Paper-friendly colours (GitHub-like light). Dark theme colours waste ink.
const PRINT_HI = tagHighlighter([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], class: 'k' },
  { tag: [t.string, t.special(t.string), t.character, t.docString, t.attributeValue], class: 's' },
  { tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom, t.literal], class: 'n' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.quote], class: 'c' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], class: 'f' },
  { tag: [t.typeName, t.className, t.namespace, t.definition(t.typeName), t.standard(t.typeName)], class: 'ty' },
  { tag: [t.propertyName, t.definition(t.propertyName), t.attributeName, t.labelName], class: 'p' },
  { tag: [t.tagName, t.standard(t.tagName)], class: 'tg' },
  { tag: [t.regexp, t.escape, t.special(t.variableName)], class: 're' },
  { tag: [t.heading, t.heading1, t.heading2, t.heading3, t.heading4, t.heading5, t.heading6], class: 'h' },
  { tag: [t.link, t.url], class: 'lk' },
  { tag: [t.self, t.constant(t.variableName), t.constant(t.name)], class: 'cn' },
  { tag: t.emphasis, class: 'em' },
  { tag: t.strong, class: 'st' },
]);

// One HTML fragment per source line (escaped, with <span class="k">… when
// the editor has a syntax tree). Used by the listing so toggling colour /
// zebra does not need to re-parse.
export function highlightCodeLines(state, tabSize = 4) {
  if (!state || !state.doc) return null;
  const text = state.doc.toString();
  const tree = ensureSyntaxTree(state, state.doc.length, 800) || syntaxTree(state);
  const marks = [];
  if (tree && tree.length) {
    try { highlightTree(tree, PRINT_HI, (from, to, cls) => { if (cls) marks.push({ from, to, cls }); }); }
    catch { /* a partial tree is fine — the listing stays plain */ }
  }
  const out = [];
  let mi = 0;
  for (let i = 1; i <= state.doc.lines; i++) {
    const line = state.doc.line(i);
    let html = '', pos = line.from;
    while (mi < marks.length && marks[mi].to <= line.from) mi++;
    for (let j = mi; j < marks.length && marks[j].from < line.to; j++) {
      const m = marks[j];
      const a = Math.max(m.from, line.from), b = Math.min(m.to, line.to);
      if (a > pos) html += expand(text.slice(pos, a), tabSize);
      html += `<span class="${m.cls}">${expand(text.slice(a, b), tabSize)}</span>`;
      pos = b;
    }
    if (pos < line.to) html += expand(text.slice(pos, line.to), tabSize);
    out.push(html || ' ');
  }
  return out;
}

// Same listing as highlightCodeLines, yielding so a progress popup can paint.
export async function highlightCodeLinesAsync(state, tabSize = 4, onProgress) {
  if (!state || !state.doc) return null;
  if (onProgress) onProgress(0.02);
  await yieldToUi();
  const text = state.doc.toString();
  const tree = ensureSyntaxTree(state, state.doc.length, 800) || syntaxTree(state);
  const marks = [];
  if (tree && tree.length) {
    try { highlightTree(tree, PRINT_HI, (from, to, cls) => { if (cls) marks.push({ from, to, cls }); }); }
    catch { /* a partial tree is fine — the listing stays plain */ }
  }
  if (onProgress) onProgress(0.15);
  await yieldToUi();
  const out = [];
  let mi = 0;
  const total = state.doc.lines;
  for (let i = 1; i <= total; i++) {
    const line = state.doc.line(i);
    let html = '', pos = line.from;
    while (mi < marks.length && marks[mi].to <= line.from) mi++;
    for (let j = mi; j < marks.length && marks[j].from < line.to; j++) {
      const m = marks[j];
      const a = Math.max(m.from, line.from), b = Math.min(m.to, line.to);
      if (a > pos) html += expand(text.slice(pos, a), tabSize);
      html += `<span class="${m.cls}">${expand(text.slice(a, b), tabSize)}</span>`;
      pos = b;
    }
    if (pos < line.to) html += expand(text.slice(pos, line.to), tabSize);
    out.push(html || ' ');
    if (i % 400 === 0) {
      if (onProgress) onProgress(0.15 + 0.55 * (i / total));
      await yieldToUi();
    }
  }
  if (onProgress) onProgress(0.7);
  return out;
}

function linesPerPage(o) {
  const pt = Number(o.printFontSize) || 9.5;
  const lh = Number(o.printLineHeight) || 1.45;
  const lineMm = Math.max(3.2, pt * lh * 0.352778);
  const { h } = pageSizeMm(o);
  const m = marginMm(o);
  let usable = h - m * 2;
  if (o.printHeader || o.printDate) usable -= 10;
  if (o.printPageNumbers) usable -= 8;
  return Math.max(8, Math.floor(usable / lineMm) - 1);
}

function formatDate() {
  const d = new Date();
  try { return d.toLocaleDateString(); }
  catch { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
}

function lineCell(plain, html, tabSize) {
  if (html != null && html !== '') return html;
  return expand(plain, tabSize) || ' ';
}

function codeTable(rows, startLine, o, digits, lineHtml, htmlFrom) {
  const showLn = o.printLineNumbers;
  const zebra = o.printZebra;
  const body = rows.map((l, i) => {
    const n = startLine + i;
    const z = zebra && n % 2 === 0 ? ' class="z"' : '';
    const src = `<td class="src">${lineCell(l, lineHtml && lineHtml[htmlFrom + i], o.tabSize)}</td>`;
    return showLn ? `<tr${z}><td class="ln">${String(n).padStart(digits)}</td>${src}</tr>` : `<tr${z}>${src}</tr>`;
  }).join('');
  return `<table class="code"><tbody>${body}</tbody></table>`;
}

function pageHead(path, lang, o, date) {
  if (!o.printHeader && !o.printDate) return '';
  const left = o.printHeader ? `${esc(path)}${lang ? `<span class="lang">${esc(lang)}</span>` : ''}` : '';
  const right = o.printDate ? esc(date) : '';
  return `<div class="page-head"><span class="file">${left}</span><span>${right}</span></div>`;
}

function pageHtml(rows, index, total, o, { label, lang, date, digits, htmlLines, per }) {
  const head = pageHead(label, lang, o, date);
  const numbered = !!o.printPageNumbers;
  const foot = numbered ? `<div class="page-foot">${pageOf(index + 1, total)}</div>` : '';
  const frame = o.printBorder ? ' framed' : '';
  const from = index * per;
  return `<div class="page${numbered ? ' has-foot' : ''}" data-n="${pageOf(index + 1, total)}">${head}<div class="page-body${frame}">${codeTable(rows, from + 1, o, digits, htmlLines, from)}</div>${foot}</div>`;
}

function chunkLines(lines, per) {
  const chunks = [];
  for (let i = 0; i < lines.length; i += per) chunks.push(lines.slice(i, i + per));
  return chunks.length ? chunks : [['']];
}

function codeCss(o) {
  const pt = Number(o.printFontSize) || 9.5;
  const lh = Number(o.printLineHeight) || 1.45;
  const wrap = o.printWrap !== false;
  const font = o.printFont ? `"${String(o.printFont).replace(/["\\]/g, '')}",` : '';
  const gutter = o.printGutter && o.printLineNumbers;
  const size = pageSizeMm(o);
  const box = { w: size.w, h: size.h, m: marginMm(o) };
  return `html,body{margin:0}
body{font-family:Segoe UI,Malgun Gothic,Apple SD Gothic Neo,Noto Sans KR,Helvetica,Arial,sans-serif;color:#1f2328;font-size:12pt}
table.code{width:100%;border-collapse:collapse;font-family:${font}Cascadia Mono,Consolas,D2Coding,Menlo,monospace;font-size:${pt}pt}
table.code td{vertical-align:top;padding:1px 8px;white-space:${wrap ? 'pre-wrap' : 'pre'};word-break:${wrap ? 'break-all' : 'normal'};line-height:${lh}}
table.code td.ln{color:#8b949e;text-align:right;user-select:none;width:1%;white-space:pre;word-break:normal;border-right:1px solid #d0d7de${gutter ? ';background:#f6f8fa' : ''}}
table.code tr.z td{background:#f6f8fa}
table.code tr.z td.ln{background:${gutter ? '#eef1f4' : '#f6f8fa'}}
.k{color:#6f42c1;font-weight:600}.s{color:#0a3069}.n{color:#0550ae}.c{color:#6e7781;font-style:italic}
.f{color:#8250df}.ty{color:#953800}.p{color:#0550ae}.tg{color:#116329}.re{color:#0a3069}
.h{color:#0550ae;font-weight:700}.lk{color:#0969da;text-decoration:underline}.cn{color:#0550ae}
.em{font-style:italic}.st{font-weight:700}
body.bw .k,body.bw .s,body.bw .n,body.bw .f,body.bw .ty,body.bw .p,body.bw .tg,body.bw .re,body.bw .h,body.bw .lk,body.bw .cn{color:#1f2328}
body.bw .c{color:#6e7781}body.bw .k,body.bw .h,body.bw .st{font-weight:700}
.page-head,.title{font-size:9pt;color:#656d76;border-bottom:1.5px solid #0969da;padding-bottom:4px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:baseline;gap:12px}
body.bw .page-head,body.bw .title{border-bottom-color:#d0d7de}
.page-head .lang,.title .lang{margin-left:8px;font-size:8pt;color:#8b949e}
.page-foot{font-size:9pt;color:#656d76;text-align:center;padding-top:6px}
.page{width:${box.w}mm;height:${box.h}mm;box-sizing:border-box;padding:${box.m}mm;background:#fff;display:flex;flex-direction:column;break-after:page;page-break-after:always;break-inside:avoid;page-break-inside:avoid}
.page:last-child{break-after:auto;page-break-after:auto}
.page-body{flex:1;min-height:0;overflow:hidden}
.page-body.framed{border:1px solid #8b949e;border-radius:2px;padding:5px 6px}
@page{size:${box.w}mm ${box.h}mm;margin:0}
@media screen{body.paged{background:#b7b7b7;padding:14px 0 22px}body.paged .page{box-shadow:0 3px 14px rgba(0,0,0,.32);margin:0 auto 22px;outline:1px solid rgba(15,23,42,.12)}body.paged .page:last-child{margin-bottom:8px}body.paged .page:not(.has-foot)::after{content:attr(data-n);display:block;text-align:center;font:8.5pt Segoe UI,Malgun Gothic,sans-serif;color:#656d76;padding-top:2px}}
@media print{-webkit-print-color-adjust:exact;print-color-adjust:exact;body.paged{background:#fff;padding:0}body.paged .page{box-shadow:none;margin:0;outline:none}body.paged .page::after{content:none}}`;
}

function listingPages(lines, htmlLines, o, { label, lang, date }) {
  const per = linesPerPage(o);
  const digits = String(Math.max(1, lines.length)).length;
  const chunks = chunkLines(lines, per);
  const ctx = { label, lang, date, digits, htmlLines, per };
  return chunks.map((rows, i) => pageHtml(rows, i, chunks.length, o, ctx));
}

function bodyClass(o) {
  return ['paged', o.printColor ? '' : 'bw'].filter(Boolean).join(' ');
}

// A numbered listing of `text`. `lineHtml` is highlightCodeLines() output.
export function buildCodePrintHtml({ title, path, lang, text, lineHtml, opts }) {
  const o = { ...PRINT_DEFAULTS, tabSize: 4, printFont: '', ...opts };
  const useHi = o.printSyntax && Array.isArray(lineHtml);
  const lines = String(text || '').split('\n');
  const body = listingPages(lines, useHi ? lineHtml : null, o, { label: path || title || '', lang, date: formatDate() }).join('');
  return wrapPrintHtml(title, o, bodyClass(o), body);
}

function wrapPrintHtml(title, o, cls, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title || '')}</title><style>${codeCss(o)}</style></head><body class="${cls}">${body}</body></html>`;
}

export async function buildCodePrintHtmlAsync({ title, path, lang, text, lineHtml, opts }, onProgress) {
  const o = { ...PRINT_DEFAULTS, tabSize: 4, printFont: '', ...opts };
  const useHi = o.printSyntax && Array.isArray(lineHtml);
  const lines = String(text || '').split('\n');
  const htmlLines = useHi ? lineHtml : null;
  const label = path || title || '';
  const date = formatDate();
  if (onProgress) onProgress(0.7);
  await yieldToUi();
  const per = linesPerPage(o);
  const digits = String(Math.max(1, lines.length)).length;
  const chunks = chunkLines(lines, per);
  const ctx = { label, lang, date, digits, htmlLines, per };
  const pages = [];
  const total = Math.max(1, lines.length);
  let done = 0;
  for (let i = 0; i < chunks.length; i++) {
    pages.push(pageHtml(chunks[i], i, chunks.length, o, ctx));
    done += chunks[i].length;
    if (onProgress) onProgress(0.7 + 0.28 * Math.min(1, done / total));
    if (i % 2 === 1) await yieldToUi();
  }
  if (onProgress) onProgress(1);
  return wrapPrintHtml(title, o, bodyClass(o), pages.join(''));
}

// A rendered document (Markdown, a picture, the help) on paper: the title
// line (`header`, empty = none) over `body`. The text flows from sheet to
// sheet; printed, @page gives every sheet the margin, on screen one sheet
// grows with the text. `css` adds rules for the body (the help's chapters).
export function buildPagedDocHtml({ title, header, body, opts, css = '' }) {
  const o = { ...PRINT_DEFAULTS, ...opts };
  const paper = pageSizeMm(o);
  const m = marginMm(o);
  const style = `html,body{margin:0}body{font-family:Segoe UI,Malgun Gothic,Apple SD Gothic Neo,Noto Sans KR,Helvetica,Arial,sans-serif;color:#111;font-size:12pt;line-height:1.55}
h1{font-size:1.8em;border-bottom:1px solid #999;padding-bottom:4px}h2{font-size:1.45em;border-bottom:1px solid #bbb;padding-bottom:3px}h3{font-size:1.2em}
pre,code{font-family:Cascadia Mono,Consolas,D2Coding,Menlo,monospace;font-size:10.5pt}pre{background:#f4f4f4;border:1px solid #ddd;border-radius:4px;padding:8px;white-space:pre-wrap;word-break:break-all;break-inside:avoid}
img{max-width:100%;height:auto;page-break-inside:avoid;break-inside:avoid}table{border-collapse:collapse}.md table td,.md table th{border:1px solid #bbb;padding:3px 8px}blockquote{border-left:3px solid #999;margin:0;padding:2px 12px;color:#444}
.pic{display:flex;justify-content:center}.title{font-size:10pt;color:#666;border-bottom:1px solid #ccc;margin-bottom:12px;padding-bottom:4px}
.page{width:${paper.w}mm;min-height:${paper.h}mm;box-sizing:border-box;padding:${m}mm;background:#fff}
@page{size:${paper.w}mm ${paper.h}mm;margin:${m}mm}
@media screen{body{background:#b7b7b7;padding:14px 0 22px}.page{box-shadow:0 3px 14px rgba(0,0,0,.32);margin:0 auto 22px}}
@media print{-webkit-print-color-adjust:exact;print-color-adjust:exact;body{background:#fff;padding:0}.page{box-shadow:none;margin:0;width:auto;min-height:0;padding:0}}
${css}`;
  const head = header ? `<div class="title">${esc(header)}</div>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(header || title || '')}</title><style>${style}</style></head><body class="paged"><div class="page">${head}${body}</div></body></html>`;
}

// The help's own look on paper: a contents page, every chapter on a new sheet.
export const HELP_PRINT_CSS = `body{color:#1f2328;line-height:1.65;font-size:11pt}
h1{font-size:20pt;border-bottom:1px solid #d0d7de}h2{font-size:15pt;margin-top:1.6em;border-bottom:1px solid #d0d7de}h3{font-size:12.5pt}
section.chapter{break-before:page}ol.toc{font-size:12pt;line-height:2}
img{border:1px solid #d0d7de;border-radius:6px}th,td{border:1px solid #d0d7de;padding:4px 8px}
code{background:#f6f8fa;padding:1px 4px;border-radius:4px}pre{background:#f6f8fa;border-color:#d0d7de;border-radius:6px}
kbd{border:1px solid #d0d7de;border-bottom-width:2px;border-radius:4px;padding:0 4px;font-size:.9em}blockquote{border-left-color:#0969da;margin:8px 0;padding:4px 12px;background:#f6f8fa;color:inherit}`;

// The preview's own frame around the sheets: the stage colour shows on every
// side (`pad` px), the sheets centred. Only on screen; the printout is unchanged.
export function previewFrameHtml(html, pad = 28) {
  const rule = `<style data-preview>@media screen{html,body{background:transparent!important}body{padding:${pad}px!important;margin:0!important}body.paged .page{margin:0 auto ${pad}px!important}body.paged .page:last-child{margin-bottom:0!important}}</style>`;
  const s = String(html || '');
  return /<\/head>/i.test(s) ? s.replace(/<\/head>/i, () => `${rule}</head>`) : rule + s;
}

export function isPagedPrint(html) {
  return /\bpaged\b/.test(String(html || '').match(/<body[^>]*class="([^"]*)"/)?.[1] || '');
}
