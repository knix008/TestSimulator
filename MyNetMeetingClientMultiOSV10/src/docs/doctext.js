// A document as HTML for the page (editor.js), read back from the page or from what is pasted, and as
// Markdown or an HTML file to take away.
import { escapeHtml as h } from '../ui/dom.js';
import { attrsOf, insert, linesOf, push } from './delta.js';

const LINK = /^(https?:\/\/|mailto:)/i;
const COLOR = /^#[0-9a-f]{6}$/i;

/** One run of text with its looks. `data-a` carries its attributes exactly (read back by readHtml). */
function runHtml(r) {
  const a = r.a ?? {};
  const style = [a.fg && COLOR.test(a.fg) ? `color:${a.fg}` : '', a.bg && COLOR.test(a.bg) ? `background-color:${a.bg}` : ''].filter(Boolean).join(';');
  const cls = [['b', 'db'], ['i', 'di'], ['u', 'du'], ['s', 'ds'], ['c', 'dc'], ['link', 'dk']].filter(([k]) => a[k]).map(([, c]) => c).join(' ');
  return r.a ? `<span class="${cls}" data-a="${h(JSON.stringify(a))}"${a.link ? ` title="${h(a.link)}"` : ''}${style ? ` style="${style}"` : ''}>${h(r.i)}</span>` : `<span>${h(r.i)}</span>`;
}

/** The numbers of the numbered lines, each level its own; a line of another kind starts them again. */
export function numbersOf(lines) {
  const count = [];
  return lines.map((l) => {
    const level = l.a.indent ?? 0;
    if (l.a.list !== 'number') { count.length = Math.min(count.length, l.a.list ? level : 0); return 0; }
    count.length = Math.min(count.length, level + 1);
    count[level] = (count[level] ?? 0) + 1;
    return count[level];
  });
}

/** A line of the page: { key, html } (an equal key: the line on the page stays as it is). */
export function lineHtml(line, number) {
  const a = line.a;
  const cls = ['dl', a.h ? `h${a.h}` : '', a.list ? `li ${a.list}` : '', a.quote ? 'quote' : '', a.pre ? 'pre' : '', a.align ? `al-${a.align}` : '', a.indent ? `in${a.indent}` : ''].filter(Boolean).join(' ');
  const role = a.h ? ` role="heading" aria-level="${a.h}"` : a.list ? ' role="listitem"' : '';
  const mark = number ? ` data-n="${number}."` : '';
  const html = `<div class="${cls}"${role}${mark} data-l="${h(JSON.stringify(a))}">${line.runs.map(runHtml).join('') || '<br>'}</div>`;
  return html;
}

export const docHtml = (doc) => { const lines = linesOf(doc); const n = numbersOf(lines); return lines.map((l, i) => lineHtml(l, n[i])); };

// ───────────────────────── reading HTML

const BLOCK = /^(P|DIV|LI|H[1-6]|BLOCKQUOTE|PRE|TR|UL|OL|SECTION|ARTICLE|HEADER|FOOTER|TABLE|TBODY|THEAD|HR|DT|DD|FIGURE|FIGCAPTION|MAIN|ASIDE|NAV|ADDRESS)$/;
const DROP = /^(SCRIPT|STYLE|HEAD|META|LINK|TITLE|TEMPLATE|NOSCRIPT|SVG|IFRAME|OBJECT|VIDEO|AUDIO|CANVAS|SELECT|BUTTON|INPUT|TEXTAREA)$/;

function hex(color) {
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(color ?? '');
  if (COLOR.test(color ?? '')) return color.toLowerCase();
  if (!m || m[4] === '0') return '';
  return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`;
}

/** The attributes an element gives its text, over those it stands in. */
function inlineAttrs(el, over) {
  const own = el.dataset?.a;
  if (own !== undefined) { try { return { ...JSON.parse(own) }; } catch { return over; } }
  const a = { ...over };
  const s = el.style ?? {};
  const weight = s.fontWeight;
  if (/^(B|STRONG)$/.test(el.tagName) ? !/^(normal|400)$/.test(weight ?? '') : /^(bold|[6-9]00)$/.test(weight ?? '')) a.b = true;
  if (/^(I|EM|CITE)$/.test(el.tagName) || s.fontStyle === 'italic') a.i = true;
  if (el.tagName === 'U' || /underline/.test(s.textDecorationLine ?? s.textDecoration ?? '')) a.u = true;
  if (/^(S|STRIKE|DEL)$/.test(el.tagName) || /line-through/.test(s.textDecorationLine ?? s.textDecoration ?? '')) a.s = true;
  if (/^(CODE|KBD|SAMP|TT)$/.test(el.tagName) && !over.inPre) a.c = true;
  if (el.tagName === 'A' && LINK.test(el.getAttribute('href') ?? '')) { const href = el.href || el.getAttribute('href'); if (href.length <= 2000) a.link = href; }
  const bg = hex(s.backgroundColor);
  if (el.tagName === 'MARK') a.bg = bg || '#fff3a3';
  return a;
}

function lineAttrs(el, over) {
  const own = el.dataset?.l;
  if (own !== undefined) { try { return { ...JSON.parse(own) }; } catch { return over; } }
  const a = { ...over };
  const m = /^H([1-6])$/.exec(el.tagName);
  if (m) a.h = Math.min(3, Number(m[1]));
  if (el.tagName === 'BLOCKQUOTE') a.quote = true;
  if (el.tagName === 'PRE') a.pre = true;
  if (/^(center|right)$/.test(el.style?.textAlign ?? '')) a.align = el.style.textAlign;
  if (/^(UL|OL)$/.test(el.tagName)) {
    const deep = over.list ? (over.indent ?? 0) + 1 : over.indent ?? 0;
    a.list = el.tagName === 'OL' ? 'number' : 'bullet';
    if (deep) a.indent = Math.min(6, deep); else delete a.indent;
  }
  if (el.tagName === 'LI') {
    const box = el.querySelector(':scope > input[type="checkbox"], :scope > label > input[type="checkbox"], :scope > p > input[type="checkbox"]');
    if (box) a.list = box.checked || box.hasAttribute('checked') ? 'checked' : 'check';
  }
  return a;
}

/**
 * Elements as a document. `exact`: the editor's own lines (spaces and line ends as they are, one line
 * per child); otherwise what another program put on the clipboard (blank space folded, tables by tabs).
 */
export function readHtml(root, { exact = false } = {}) {
  const out = [];
  let open = false;
  let line = {};
  const end = () => { push(out, insert('\n', line)); open = false; };
  const walk = (node, inline, block) => {
    if (node.nodeType === 3) {
      let text = node.data.replace(/​|﻿/g, '');
      if (!exact && !block.pre) {
        text = text.replace(/[ \t\r\n\f]+/g, ' ');
        const last = out[out.length - 1]?.i;
        if (!open || /[ \n]$/.test(last ?? '\n')) text = text.replace(/^ /, '');
      }
      text = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, ''); // eslint-disable-line no-control-regex
      if (!text) return;
      const { inPre, ...a } = inline;
      void inPre;
      text.split('\n').forEach((part, i) => {
        if (i) { line = block; end(); }
        if (part) { line = block; open = true; push(out, insert(part, attrsOf(a))); }
      });
      return;
    }
    if (node.nodeType !== 1 || DROP.test(node.tagName)) return;
    if (node.tagName === 'BR') {
      // The last one in a line only holds the line open.
      const last = !node.nextSibling && BLOCK.test(node.parentElement?.tagName ?? '');
      if (!last) { line = block; end(); } else if (!open) { line = block; open = true; }
      return;
    }
    if (BLOCK.test(node.tagName)) {
      if (open) end();
      const b = lineAttrs(node, block);
      if (node.tagName === 'TR') {
        [...node.children].forEach((cell, i) => { if (i) { line = b; open = true; push(out, insert('\t')); } for (const c of cell.childNodes) walk(c, inline, b); });
        if (open) end();
        return;
      }
      const inner = node.tagName === 'PRE' ? { ...inline, inPre: true } : inline;
      const before = out.length;
      for (const c of node.childNodes) walk(c, inner, b);
      // An empty paragraph is an empty line; an empty list or table is nothing.
      if (open) { line = node.dataset?.l !== undefined ? b : line; end(); } else if (exact && out.length === before) { line = b; end(); }
      return;
    }
    const a = inlineAttrs(node, inline);
    for (const c of node.childNodes) walk(c, a, block);
  };
  for (const c of root.childNodes) walk(c, {}, {});
  if (open) end();
  return out;
}

/** Plain text as a document's piece. */
export const readText = (text) => push([], insert(text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, ''))); // eslint-disable-line no-control-regex

// ───────────────────────── to take away

const mdText = (s) => s.replace(/([\\`*_[\]<>~])/g, '\\$1');

/** The document as Markdown (underline, colours and alignment have no words there). */
export function toMarkdown(doc) {
  const lines = linesOf(doc);
  const numbers = numbersOf(lines);
  const out = [];
  lines.forEach((l, i) => {
    const before = lines[i - 1]?.a;
    const a = l.a;
    if (a.pre) {
      if (!before?.pre) out.push('```');
      out.push(l.runs.map((r) => r.i).join(''));
      if (!lines[i + 1]?.a.pre) out.push('```', '');
      return;
    }
    let text = l.runs.map((r) => {
      const x = r.a ?? {};
      // The marks stand close to the words: blank space stays outside.
      const [, lead, body, tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(r.i);
      if (!body) return r.i;
      let s = x.c ? `\`${body}\`` : mdText(body);
      if (x.s) s = `~~${s}~~`;
      if (x.i) s = `*${s}*`;
      if (x.b) s = `**${s}**`;
      if (x.link) s = `[${s}](${x.link.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)})`;
      return lead + s + tail;
    }).join('');
    if (!a.h && !a.list) text = text.replace(/^(\s*)([#+-]|\d+[.)])(?=\s)/, '$1\\$2');
    const deep = '  '.repeat(a.indent ?? 0);
    const mark = a.list === 'number' ? `${'   '.repeat(a.indent ?? 0)}${numbers[i]}. ` : a.list === 'bullet' ? `${deep}- ` : a.list ? `${deep}- [${a.list === 'checked' ? 'x' : ' '}] ` : a.h ? `${'#'.repeat(a.h)} ` : '';
    out.push(`${a.quote ? '> ' : ''}${mark}${text}`.trimEnd());
    const next = lines[i + 1]?.a;
    // A blank line between paragraphs; the items of a list stand together.
    if (text && !(a.list && next?.list)) out.push(a.quote && next?.quote ? '>' : '');
  });
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

/** The document as clean HTML (real headings, lists, quotes), for a file or for paper. */
export function toHtml(doc, title) {
  const lines = linesOf(doc);
  const numbers = numbersOf(lines);
  const run = (r) => {
    const a = r.a ?? {};
    const style = [a.fg && COLOR.test(a.fg) ? `color:${a.fg}` : '', a.bg && COLOR.test(a.bg) ? `background-color:${a.bg}` : ''].filter(Boolean).join(';');
    let s = h(r.i);
    if (a.c) s = `<code>${s}</code>`;
    if (a.s) s = `<s>${s}</s>`;
    if (a.u) s = `<u>${s}</u>`;
    if (a.i) s = `<em>${s}</em>`;
    if (a.b) s = `<strong>${s}</strong>`;
    if (style) s = `<span style="${style}">${s}</span>`;
    return a.link && LINK.test(a.link) ? `<a href="${h(a.link)}">${s}</a>` : s;
  };
  const body = [];
  let pre = [];
  lines.forEach((l, i) => {
    const a = l.a;
    if (a.pre) {
      pre.push(h(l.runs.map((r) => r.i).join('')));
      if (!lines[i + 1]?.a.pre) { body.push(`<pre>${pre.join('\n')}</pre>`); pre = []; }
      return;
    }
    const text = l.runs.map(run).join('') || '<br>';
    const style = [a.align ? `text-align:${a.align}` : '', !a.list && a.indent ? `margin-left:${a.indent * 2}em` : ''].filter(Boolean).join(';');
    const st = style ? ` style="${style}"` : '';
    if (a.list) {
      const mark = a.list === 'number' ? `${numbers[i]}.` : a.list === 'bullet' ? '•' : a.list === 'checked' ? '☑' : '☐';
      body.push(`<p class="item" style="margin-left:${(a.indent ?? 0) * 1.6}em"><span class="mark">${mark}</span><span>${text}</span></p>`);
    } else if (a.h) body.push(`<h${a.h}${st}>${text}</h${a.h}>`);
    else if (a.quote) body.push(`<blockquote${st}>${text}</blockquote>`);
    else body.push(`<p${st}>${text}</p>`);
  });
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${h(title)}</title>
<style>
body { max-width: 780px; margin: 32px auto; padding: 0 20px; color: #1c1e24; background: #fff; font: 15px/1.65 "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", system-ui, sans-serif; overflow-wrap: anywhere; }
h1, h2, h3, p, blockquote { white-space: pre-wrap; }
h1 { font-size: 1.9em; } h2 { font-size: 1.5em; } h3 { font-size: 1.2em; } h1, h2, h3 { line-height: 1.3; margin: 1em 0 0.4em; break-after: avoid; }
p { margin: 0.35em 0; } .item { display: flex; gap: 0.6em; margin-block: 0.15em; } .mark { min-width: 1.2em; text-align: right; flex: none; }
blockquote { margin: 0.35em 0; padding: 0.1em 0 0.1em 14px; border-left: 3px solid #b9c0cc; color: #4a505c; }
pre, code { font-family: Consolas, "D2Coding", Menlo, monospace; font-size: 0.93em; background: #f2f4f7; } pre { padding: 10px 14px; border-radius: 8px; white-space: pre-wrap; break-inside: avoid; } code { padding: 0.1em 0.35em; border-radius: 4px; }
@media print { body { max-width: none; margin: 0; padding: 0; } } @page { margin: 18mm 16mm; }
</style></head><body><h1>${h(title)}</h1>
${body.join('\n')}
</body></html>
`;
}
