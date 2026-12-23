// What an AI wrote, as HTML. Its text is not trusted: everything is escaped first, and only headings,
// lists, bold, code and tables come out of it. No links, no pictures, no HTML of its own.
import { escapeHtml } from '../ui/dom.js';

const inline = (text) => text.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
export function richHtml(source) {
  const out = [];
  let list = ''; let code = null;
  const end = () => { if (list) { out.push(`</${list}>`); list = ''; } };
  const open = (kind) => { if (list !== kind) { end(); out.push(`<${kind}>`); list = kind; } };
  const rows = [];
  const table = () => { if (!rows.length) return; const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim())); out.push(`<table>${rows.filter((r) => !/^[|\s:-]+$/.test(r)).map((r, i) => `<tr>${cells(r).map((c) => (i ? `<td>${c}</td>` : `<th>${c}</th>`)).join('')}</tr>`).join('')}</table>`); rows.length = 0; };
  for (const raw of escapeHtml(source).split(/\r?\n/)) {
    if (/^\s*```/.test(raw)) { if (code) { out.push(`<pre>${code.join('\n')}</pre>`); code = null; } else { table(); end(); code = []; } continue; }
    if (code) { code.push(raw); continue; }
    const line = raw.trim();
    if (/^\|.*\|$/.test(line)) { end(); rows.push(line); continue; }
    table();
    const head = /^(#{1,6})\s+(.*)$/.exec(line);
    const dot = /^[-*•]\s+(.*)$/.exec(line);
    const number = /^\d+[.)]\s+(.*)$/.exec(line);
    if (!line) end();
    else if (head) { end(); out.push(`<h4>${inline(head[2])}</h4>`); } else if (dot) { open('ul'); out.push(`<li>${inline(dot[1])}</li>`); } else if (number) { open('ol'); out.push(`<li value="${parseInt(line, 10)}">${inline(number[1])}</li>`); } else if (/^(-{3,}|\*{3,})$/.test(line)) end();
    else { end(); out.push(`<p>${inline(line)}</p>`); }
  }
  if (code) out.push(`<pre>${code.join('\n')}</pre>`);
  table(); end();
  return `<div class="rich">${out.join('')}</div>`;
}
