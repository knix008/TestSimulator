// Markdown → HTML for the guides this program ships with: headings, paragraphs, lists (nested), tables,
// quotes, code, pictures, links, emphasis and rules.
import { escapeHtml } from './dom.js';

const slug = (text) => text.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-');

function inline(text) {
  const codes = [];
  let out = escapeHtml(text).replace(/`([^`]+)`/g, (m, code) => { codes.push(code); return `\u0001${codes.length - 1}\u0001`; });
  out = out
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img alt="$1" src="$2">')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/&lt;(kbd|br|sub|sup)&gt;/g, '<$1>').replace(/&lt;\/(kbd|sub|sup)&gt;/g, '</$1>');
  return out.replace(/\u0001(\d+)\u0001/g, (m, i) => `<code>${codes[Number(i)]}</code>`);
}
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

export function markdownToHtml(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const isBlock = (l) => /^(#{1,6} |```|>|\s*([-*+]|\d+\.)\s|\||(-{3,}|\*{3,})\s*$)/.test(l);
  const list = (indent) => {
    const ordered = /^\s*\d+\./.test(lines[i]);
    let html = '';
    while (i < lines.length) {
      const m = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(lines[i]);
      if (!m || m[1].length < indent) break;
      if (m[1].length > indent) { html = html.replace(/<\/li>$/, '') + list(m[1].length) + '</li>'; continue; }
      i += 1;
      let text = m[3];
      const extra = [];
      // Lines indented under the item belong to it.
      while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d+\.)\s/.test(lines[i])) { const l = lines[i].trim(); if (/^!\[/.test(l)) extra.push(`<p>${inline(l)}</p>`); else text += ` ${l}`; i += 1; }
      html += `<li>${inline(text)}${extra.join('')}</li>`;
      if (lines[i] === '' && /^\s*([-*+]|\d+\.)\s/.test(lines[i + 1] ?? '')) i += 1;
    }
    return `<${ordered ? 'ol' : 'ul'}>${html}</${ordered ? 'ol' : 'ul'}>`;
  };
  while (i < lines.length) {
    const line = lines[i];
    const h = /^(#{1,6}) (.*)$/.exec(line);
    if (!line.trim()) i += 1;
    else if (h) { out.push(`<h${h[1].length} id="${slug(h[2])}">${inline(h[2])}</h${h[1].length}>`); i += 1; } else if (line.startsWith('```')) {
      const code = [];
      for (i += 1; i < lines.length && !lines[i].startsWith('```'); i += 1) code.push(lines[i]);
      i += 1;
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
    } else if (/^(-{3,}|\*{3,})\s*$/.test(line)) { out.push('<hr>'); i += 1; } else if (line.startsWith('>')) {
      const quote = [];
      while (i < lines.length && lines[i].startsWith('>')) { quote.push(lines[i].replace(/^>\s?/, '')); i += 1; }
      out.push(`<blockquote>${markdownToHtml(quote.join('\n'))}</blockquote>`);
    } else if (line.startsWith('|') && /^\|?[\s:|-]+\|?$/.test(lines[i + 1] ?? '')) {
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) { rows.push(cells(lines[i])); i += 1; }
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
    } else if (/^\s*([-*+]|\d+\.)\s/.test(line)) out.push(list(/^\s*/.exec(line)[0].length));
    else {
      const text = [line.trim()];
      i += 1;
      while (i < lines.length && lines[i].trim() && !isBlock(lines[i])) { text.push(lines[i].trim()); i += 1; }
      out.push(`<p>${inline(text.join(' '))}</p>`);
    }
  }
  return `<div class="markdown-body">${out.join('\n')}</div>`;
}
