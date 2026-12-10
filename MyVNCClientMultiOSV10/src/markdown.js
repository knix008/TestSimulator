// A small Markdown reader for the guide and tutorial in doc/: headings, paragraphs, lists (also numbered
// and nested one level), block quotes, code blocks, tables, images, links, bold, italic and inline code.
import { escapeHtml } from './ui/dom.js';

const slug = (text) => text.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

function inline(text, base) {
  const codes = [];
  let out = escapeHtml(text).replace(/`([^`]+)`/g, (_, code) => { codes.push(code); return `\u0000${codes.length - 1}\u0000`; });
  out = out
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img src="${/^[a-z]+:/i.test(src) ? src : base + src}" alt="${alt}" loading="eager" />`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => (href.startsWith('#') ? `<a href="${href}" data-anchor="${href.slice(1)}">${label}</a>` : `<a href="${href}" target="_blank" rel="noopener">${label}</a>`))
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
}

export function renderMarkdown(source, base = '') {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const html = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const body = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i += 1;
      html.push(`<pre><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const text = inline(heading[2], base);
      html.push(`<h${level} id="${slug(heading[2])}">${text}</h${level}>`);
      i += 1;
      continue;
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      html.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c, base)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c, base)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const body = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) body.push(lines[i++].replace(/^>\s?/, ''));
      html.push(`<blockquote>${renderMarkdown(body.join('\n'), base)}</blockquote>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && (/^\s*([-*]|\d+\.)\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        const current = lines[i];
        if (/^\s{2,}([-*]|\d+\.)\s+/.test(current) && items.length) {
          items[items.length - 1].sub.push(current.replace(/^\s+([-*]|\d+\.)\s+/, ''));
        } else if (/^\s{2,}\S/.test(current) && !/^\s*([-*]|\d+\.)\s+/.test(current)) {
          items[items.length - 1].text += ` ${current.trim()}`;
        } else {
          items.push({ text: current.replace(/^\s*([-*]|\d+\.)\s+/, ''), sub: [] });
        }
        i += 1;
      }
      const tag = ordered ? 'ol' : 'ul';
      html.push(`<${tag}>${items.map((item) => `<li>${inline(item.text, base)}${item.sub.length ? `<ul>${item.sub.map((s) => `<li>${inline(s, base)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</${tag}>`);
      continue;
    }
    if (/^\s*(---|\*\*\*)\s*$/.test(line)) { html.push('<hr />'); i += 1; continue; }
    if (!line.trim()) { i += 1; continue; }
    // The first line always belongs to the paragraph (a lone "|" line that is no table, for one).
    const para = [lines[i++]];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\s*([-*]|\d+\.)\s+|\s*\|)/.test(lines[i])) para.push(lines[i++]);
    html.push(`<p>${inline(para.join(' '), base)}</p>`);
  }
  return html.join('\n');
}
