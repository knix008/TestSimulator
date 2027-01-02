// The documents of doc/, read by the guide window and by the print window.
import { L } from './i18n.js';
import { esc } from './ui.js';

const anchor = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
/** Words within a line: code, pictures, links, bold, italics. */
const inline = (t) => {
  const code = [];
  return esc(t).replace(/`([^`]+)`/g, (_, c) => { code.push(c); return `\u0000${code.length - 1}\u0000`; })
    .replace(/!\[([^\]]*)\]\(([\w./-]+)\)/g, (_, alt, src) => `<img src="./doc/${src}" alt="${alt}" loading="lazy">`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, w, to) => (/^#/.test(to) ? `<a href="${to}">${w}</a>` : /Tutorial/.test(to) ? `<a href="#tutorial">${w}</a>` : /UsersGuide/.test(to) ? `<a href="#guide">${w}</a>` : w))
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${code[i]}</code>`);
};
/** Enough of Markdown for doc/: headings, lists, tables, code, paragraphs. */
export function markdown(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const heads = [];
  let html = '';
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    const h = /^(#{1,4}) (.+)$/.exec(l);
    if (h) { const id = anchor(h[2]); heads.push([h[1].length, h[2].replace(/[`*]/g, ''), id]); html += `<h${h[1].length} id="${id}">${inline(h[2])}</h${h[1].length}>`; i++; continue; }
    if (l.startsWith('```')) { const from = ++i; while (i < lines.length && !lines[i].startsWith('```')) i++; html += `<pre><code>${esc(lines.slice(from, i).join('\n'))}</code></pre>`; i++; continue; }
    if (l.startsWith('|')) { const rows = []; while (lines[i]?.startsWith('|')) rows.push(lines[i++].split('|').slice(1, -1).map((c) => inline(c.trim()))); html += `<table><thead><tr>${rows[0].map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.slice(2).map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`; continue; }
    const li = /^(-|\d+\.) /.exec(l);
    if (li) {
      const tag = li[1] === '-' ? 'ul' : 'ol'; const items = [];
      while (i < lines.length && (/^(-|\d+\.) /.test(lines[i]) || (/^ {2,}\S/.test(lines[i]) && items.length))) { if (/^\s/.test(lines[i])) items[items.length - 1] += ` ${lines[i].trim()}`; else items.push(lines[i].replace(/^(-|\d+\.) /, '')); i++; }
      html += `<${tag}>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</${tag}>`; continue;
    }
    if (!l.trim()) { i++; continue; }
    const part = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4} |```|\||- |\d+\. )/.test(lines[i])) part.push(lines[i++]);
    const p = inline(part.join(' '));
    html += /^<img[^>]*>$/.test(p) ? p : `<p>${p}</p>`;
  }
  return { html, heads };
}

/** The documents: file and name. */
const NAMES = { guide: ['UsersGuide', '사용 설명서', 'User’s guide'], tutorial: ['Tutorial', '튜토리얼', 'Tutorial'] };
export const isDocument = (id) => Object.hasOwn(NAMES, id);
export const nameOfDocument = (id) => L(...NAMES[id].slice(1));
/** One of them in the language of the page. */
export async function readDocument(id) {
  const r = await fetch(`./doc/${NAMES[id][0]}${L('', '.en')}.md`);
  return markdown(r.ok ? await r.text() : `# ${nameOfDocument(id)}\n\n${L('문서를 찾을 수 없습니다.', 'The document cannot be found.')}`);
}
