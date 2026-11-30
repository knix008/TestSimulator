// Import and export: Markdown (pages), CSV (databases), HTML (pages as standalone documents),
// plain text. Markdown follows CommonMark + GFM (tables, task lists, strikethrough) with Notion's
// extras: <details> toggles, "> 💡" callouts, $$ equations.
import { BLOCK_TYPES, createBlock, isToggleType, listNumber } from './blocks.js';
import { getValue, orderedProps, parseValue, valueText } from './database.js';
import { formatDate } from './dates.js';
import { escapeHtml, fromPlain, inlineToMarkdown, markdownInline, plainText, sanitizeInline } from './richtext.js';
import { texToMathml } from './math.js';
import { highlightCode } from './codehl.js';

// ───────────────────────── CSV

/** Rows of a CSV text (RFC 4180: quotes, doubled quotes, line breaks in quotes). Detects ; and tab separators. */
export function parseCsv(text) {
  const source = String(text ?? '').replace(/^﻿/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map((sep) => [sep, firstLine.split(sep).length]);
  const separator = counts.sort((a, b) => b[1] - a[1])[0][1] > 1 ? counts[0][0] : ',';
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === separator) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

export function toCsv(rows) {
  const cell = (value) => {
    const text = String(value ?? '');
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `﻿${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** A database as CSV: one column per property (in order), one line per row of the view (or all rows). */
export function databaseCsv(ws, page, rows = ws.rows(page.id), { language = 'ko', props = orderedProps(page) } = {}) {
  const lines = [props.map((p) => p.name)];
  for (const row of rows) lines.push(props.map((prop) => (prop.type === 'checkbox' ? (getValue(ws, row, prop) ? 'Yes' : 'No') : prop.type === 'date' ? csvDate(getValue(ws, row, prop)) : valueText(ws, row, prop, { language }))));
  return toCsv(lines);
}

const csvDate = (value) => (value?.start ? `${value.start.replace('T', ' ')}${value.end ? ` → ${value.end.replace('T', ' ')}` : ''}` : '');

/**
 * Guesses property types from CSV columns: the first column is the title; numbers, dates, checkboxes,
 * URLs, emails and short repeated values (select) are recognised.
 */
export function guessColumnTypes(header, body) {
  return header.map((name, col) => {
    if (col === 0) return 'title';
    const values = body.map((r) => (r[col] ?? '').trim()).filter(Boolean);
    if (!values.length) return 'text';
    if (values.every((v) => /^-?[\d,]*\.?\d+%?$/.test(v.replace(/[₩$€¥£\s]/g, '')))) return 'number';
    if (values.every((v) => /^(true|false|yes|no|y|n|✓|x|예|아니오)$/i.test(v))) return 'checkbox';
    if (values.every((v) => /^\d{4}[-./]\d{1,2}[-./]\d{1,2}/.test(v) || /^\d{1,2}\/\d{1,2}\/\d{4}/.test(v))) return 'date';
    if (values.every((v) => /^https?:\/\//i.test(v))) return 'url';
    if (values.every((v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v))) return 'email';
    if (values.some((v) => v.includes(',')) && values.every((v) => v.length < 80)) {
      const parts = values.flatMap((v) => v.split(/\s*,\s*/));
      if (new Set(parts).size <= Math.max(3, parts.length / 2)) return 'multi_select';
    }
    const unique = new Set(values);
    if (unique.size <= Math.max(2, Math.min(12, values.length / 2)) && values.every((v) => v.length < 40)) return 'select';
    return 'text';
  });
}

// ───────────────────────── Markdown → blocks

const indentOf = (line) => {
  const lead = /^[ \t]*/.exec(line)[0];
  return lead.replace(/\t/g, '    ').length;
};

/** Blocks from Markdown text; `title` is the first "# heading" when `takeTitle`. */
export function markdownToBlocks(markdown, { takeTitle = false } = {}) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  let title = null;
  let start = 0;
  // Front matter is dropped.
  if (lines[0]?.trim() === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) start = end + 1;
  }
  if (takeTitle) {
    while (start < lines.length && !lines[start].trim()) start++;
    const match = /^#\s+(.+)$/.exec(lines[start] ?? '');
    if (match) { title = plainText(markdownInline(match[1].trim())); start++; }
  }
  const root = [];
  // Stack of open list items: { indent, block }.
  let stack = [];
  const push = (block, indent = 0) => {
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack[stack.length - 1]?.block;
    (parent ? (parent.children ??= []) : root).push(block);
    return block;
  };
  let i = start;
  let paragraph = [];
  const flushParagraph = () => {
    if (paragraph.length) push(createBlock('text', markdownInline(paragraph.join('\n'))), paragraph.indent ?? 0);
    paragraph = [];
  };
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    const indent = indentOf(line);
    if (!trimmed) { flushParagraph(); stack = stack.filter((s) => s.indent < indent || indent > 0); i++; continue; }
    // Fenced code.
    let match = /^(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(trimmed);
    if (match) {
      flushParagraph();
      const fence = match[1];
      const code = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) { code.push(lines[i].slice(Math.min(indent, indentOf(lines[i])))); i++; }
      i++;
      const language = normalizeLanguage(match[2]);
      push(language === 'math' || language === 'latex-math' ? createBlock('equation', '', { tex: code.join('\n') }) : createBlock('code', code.join('\n'), { language }), indent);
      continue;
    }
    // Block equation $$ … $$.
    if (trimmed.startsWith('$$')) {
      flushParagraph();
      const rest = trimmed.slice(2);
      if (rest.endsWith('$$') && rest.length > 2) { push(createBlock('equation', '', { tex: rest.slice(0, -2).trim() }), indent); i++; continue; }
      const tex = rest ? [rest] : [];
      i++;
      while (i < lines.length && !lines[i].trim().endsWith('$$')) tex.push(lines[i++]);
      if (i < lines.length) { const last = lines[i].trim().slice(0, -2); if (last) tex.push(last); i++; }
      push(createBlock('equation', '', { tex: tex.join('\n').trim() }), indent);
      continue;
    }
    // <details><summary>toggle</summary> … </details>
    match = /^<details[^>]*>\s*(?:<summary>([\s\S]*?)<\/summary>)?\s*$/i.exec(trimmed);
    if (match) {
      flushParagraph();
      let summary = match[1] ?? '';
      i++;
      if (!summary && /^<summary>([\s\S]*?)<\/summary>$/i.test(lines[i]?.trim() ?? '')) { summary = /^<summary>([\s\S]*?)<\/summary>$/i.exec(lines[i].trim())[1]; i++; }
      const inner = [];
      let depth = 1;
      while (i < lines.length) {
        if (/^<details/i.test(lines[i].trim())) depth++;
        if (/^<\/details>/i.test(lines[i].trim()) && --depth === 0) { i++; break; }
        inner.push(lines[i++]);
      }
      const block = createBlock('toggle', markdownInline(summary.trim()));
      block.props.open = false;
      block.children = markdownToBlocks(inner.join('\n')).blocks;
      push(block, indent);
      continue;
    }
    // Headings.
    match = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(trimmed);
    if (match) {
      flushParagraph();
      const level = Math.min(3, match[1].length);
      push(createBlock(`h${level}`, markdownInline(match[2])), indent);
      i++;
      continue;
    }
    // Divider.
    if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) { flushParagraph(); push(createBlock('divider'), indent); i++; continue; }
    // Image on its own line.
    match = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/.exec(trimmed);
    if (match) { flushParagraph(); push(createBlock('image', '', { src: match[2], caption: match[3] ? fromPlain(match[3]) : match[1] ? fromPlain(match[1]) : '' }), indent); i++; continue; }
    // GFM table.
    if (trimmed.startsWith('|') && /^\|?\s*:?-{2,}/.test(lines[i + 1]?.trim() ?? '')) {
      flushParagraph();
      const split = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => markdownInline(cell.trim().replace(/\\\|/g, '|')));
      const rows = [split(trimmed)];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(split(lines[i++]));
      const width = Math.max(...rows.map((r) => r.length));
      push(createBlock('table', '', { rows: rows.map((r) => [...r, ...Array(width - r.length).fill('')]), headerRow: true, headerCol: false }), indent);
      continue;
    }
    // Quote / callout.
    if (trimmed.startsWith('>')) {
      flushParagraph();
      const quoted = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) quoted.push(lines[i++].trim().replace(/^>\s?/, ''));
      const callout = /^(\p{Extended_Pictographic}(?:️)?)\s+(.*)$/u.exec(quoted[0] ?? '');
      const alert = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(quoted[0] ?? '');
      if (alert) {
        const icons = { NOTE: 'ℹ️', TIP: '💡', IMPORTANT: '❗', WARNING: '⚠️', CAUTION: '🛑' };
        const inner = markdownToBlocks(quoted.slice(1).join('\n')).blocks;
        const block = createBlock('callout', inner[0]?.text ?? '', { icon: icons[alert[1].toUpperCase()] });
        block.children = inner.slice(1);
        push(block, indent);
      } else if (callout) {
        const inner = markdownToBlocks([callout[2], ...quoted.slice(1)].join('\n')).blocks;
        const block = createBlock('callout', inner[0]?.text ?? '', { icon: callout[1] });
        block.children = inner.slice(1);
        push(block, indent);
      } else {
        const inner = markdownToBlocks(quoted.join('\n')).blocks;
        const first = inner.shift();
        const block = createBlock('quote', first?.type === 'text' || first?.type?.startsWith('h') ? first.text : '');
        if (first && !(first.type === 'text' || first.type.startsWith('h'))) inner.unshift(first);
        block.children = inner;
        push(block, indent);
      }
      continue;
    }
    // List items (task, bullet, number).
    match = /^([-*+]|\d+[.)])\s+(\[([ xX])\]\s+)?(.*)$/.exec(trimmed);
    if (match) {
      flushParagraph();
      const type = match[2] ? 'todo' : /\d/.test(match[1]) ? 'numbered' : 'bulleted';
      const block = createBlock(type, markdownInline(match[4]), match[2] ? { checked: match[3] !== ' ' } : {});
      push(block, indent);
      stack.push({ indent, block });
      i++;
      // Lazy continuation lines (indented text under the item).
      while (i < lines.length && lines[i].trim() && indentOf(lines[i]) > indent && !/^([-*+]|\d+[.)])\s+/.test(lines[i].trim()) && !/^(`{3}|~{3}|>|#|\|)/.test(lines[i].trim())) {
        block.text += `<br>${markdownInline(lines[i].trim())}`;
        i++;
      }
      continue;
    }
    // Paragraph text (lines join until a blank line).
    if (!paragraph.length) paragraph.indent = indent;
    paragraph.push(trimmed);
    if (/ {2}$|\\$/.test(line)) paragraph[paragraph.length - 1] += '  ';
    i++;
  }
  flushParagraph();
  return { title, blocks: root };
}

function normalizeLanguage(name) {
  const lower = String(name ?? '').toLowerCase();
  const alias = { js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', rb: 'ruby', sh: 'bash', zsh: 'bash', ps1: 'powershell', yml: 'yaml', 'c++': 'cpp', 'c#': 'csharp', cs: 'csharp', rs: 'rust', kt: 'kotlin', md: 'markdown', tex: 'latex', text: 'plain', txt: 'plain', '': 'plain' };
  return alias[lower] ?? lower;
}

// ───────────────────────── blocks → Markdown

/**
 * A page as Markdown. Sub-pages become links (`pageLink(id)` → path), inline databases a table of
 * their rows; pictures point at `fileLink(src)` (files are exported beside the Markdown).
 */
export function pageToMarkdown(ws, page, { language = 'ko', pageLink = (id) => `#${id}`, fileLink = (src) => ws.fileUrl(src), withTitle = true, withProps = true } = {}) {
  const ctx = { pageTitle: (id) => ws.title(id, language === 'ko' ? '제목 없음' : 'Untitled'), userName: (id) => ws.memberName(id), pageLink };
  const out = [];
  if (withTitle) out.push(`# ${page.icon && !String(page.icon).startsWith('file:') ? `${page.icon} ` : ''}${page.title || ctx.pageTitle(page.id)}`, '');
  if (withProps && page.parent?.type === 'database') {
    const db = ws.page(page.parent.id);
    for (const prop of orderedProps(db)) {
      if (prop.type === 'title') continue;
      const text = valueText(ws, page, prop, { language });
      if (text) out.push(`${prop.name}: ${text}  `);
    }
    out.push('');
  }
  const lines = blocksToMarkdown(ws, page.blocks, { ...ctx, language, fileLink }, 0);
  out.push(...lines);
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

function blocksToMarkdown(ws, blocks, ctx, depth) {
  const pad = '    '.repeat(depth);
  const lines = [];
  const md = (html) => inlineToMarkdown(html, ctx);
  (blocks ?? []).forEach((block, index, list) => {
    const children = () => blocksToMarkdown(ws, block.children, ctx, depth + 1);
    const p = block.props ?? {};
    switch (block.type) {
      case 'text': lines.push(`${pad}${md(block.text)}`, ''); lines.push(...blocksToMarkdown(ws, block.children, ctx, depth + 1)); break;
      case 'h1': case 'h2': case 'h3': lines.push(`${'#'.repeat(Number(block.type[1]))} ${md(block.text)}`, ''); break;
      case 'toggleH1': case 'toggleH2': case 'toggleH3': case 'toggle': {
        const summary = block.type === 'toggle' ? md(block.text) : `${'#'.repeat(Number(block.type.slice(-1)))} ${md(block.text)}`;
        lines.push(`${pad}<details>`, `${pad}<summary>${summary}</summary>`, '', ...blocksToMarkdown(ws, block.children, ctx, depth), `${pad}</details>`, '');
        break;
      }
      case 'bulleted': lines.push(`${pad}- ${md(block.text)}`, ...children()); break;
      case 'numbered': lines.push(`${pad}${listNumber(list, index)}. ${md(block.text)}`, ...children()); break;
      case 'todo': lines.push(`${pad}- [${p.checked ? 'x' : ' '}] ${md(block.text)}`, ...children()); break;
      case 'quote': lines.push(`${pad}> ${md(block.text).replace(/\n/g, `\n${pad}> `)}`, ...blocksToMarkdown(ws, block.children, ctx, depth).map((l) => `${pad}> ${l.trim()}`), ''); break;
      case 'callout': lines.push(`${pad}> ${p.icon && !String(p.icon).startsWith('file:') ? `${p.icon} ` : ''}${md(block.text)}`, ...blocksToMarkdown(ws, block.children, ctx, depth).map((l) => `${pad}> ${l.trim()}`), ''); break;
      case 'divider': lines.push(`${pad}---`, ''); break;
      case 'code': lines.push(`${pad}\`\`\`${p.language && p.language !== 'plain' ? p.language : ''}`, ...String(block.text ?? '').split('\n').map((l) => `${pad}${l}`), `${pad}\`\`\``, ''); break;
      case 'equation': lines.push(`${pad}$$`, `${pad}${p.tex ?? ''}`, `${pad}$$`, ''); break;
      case 'image': lines.push(`${pad}![${plainText(p.caption ?? '')}](${encodeURI(ctx.fileLink(p.src ?? ''))})`, ''); break;
      case 'video': case 'audio': case 'file': lines.push(`${pad}[${p.name || plainText(p.caption ?? '') || BLOCK_TYPES[block.type].en}](${encodeURI(ctx.fileLink(p.src ?? ''))})`, ''); break;
      case 'bookmark': case 'embed': lines.push(`${pad}[${p.title || p.url || ''}](${p.url ?? ''})`, ''); break;
      case 'page': case 'link': lines.push(`${pad}[${ctx.pageTitle(p.pageId)}](${ctx.pageLink(p.pageId)})`, ''); break;
      case 'database': {
        const db = ws.page(p.pageId);
        if (!db?.database) break;
        lines.push(`${pad}**${db.title || ctx.pageTitle(db.id)}**`, '', ...databaseMarkdownTable(ws, db, ctx.language).map((l) => `${pad}${l}`), '');
        break;
      }
      case 'table': {
        const rows = p.rows ?? [];
        if (!rows.length) break;
        const cell = (html) => md(html).replace(/\|/g, '\\|').replace(/\n/g, ' ');
        const head = p.headerRow ? rows[0] : rows[0].map(() => '');
        lines.push(`${pad}| ${head.map(cell).join(' | ')} |`, `${pad}| ${head.map(() => '---').join(' | ')} |`);
        for (const row of p.headerRow ? rows.slice(1) : rows) lines.push(`${pad}| ${row.map(cell).join(' | ')} |`);
        lines.push('');
        break;
      }
      case 'columns': for (const column of block.children ?? []) lines.push(...blocksToMarkdown(ws, column.children, ctx, depth)); break;
      case 'toc': case 'breadcrumb': break;
      case 'button': lines.push(`${pad}[${plainText(p.label ?? '') || 'Button'}]`, ''); break;
      case 'synced': lines.push(...blocksToMarkdown(ws, block.children, ctx, depth)); break;
      default: if (block.text) lines.push(`${pad}${md(block.text)}`, '');
    }
  });
  return lines;
}

/** A database's rows as a Markdown table (first 200 rows). */
export function databaseMarkdownTable(ws, db, language = 'ko') {
  const props = orderedProps(db);
  const rows = ws.rows(db.id).slice(0, 200);
  const esc = (text) => String(text ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  return [`| ${props.map((p) => esc(p.name)).join(' | ')} |`, `| ${props.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${props.map((prop) => esc(valueText(ws, row, prop, { language }))).join(' | ')} |`)];
}

// ───────────────────────── HTML

/** Blocks from HTML (pasted from a browser or another editor, or an imported .html file). */
export function htmlToBlocks(html) {
  // Without a DOM (Node tests) fall back to text.
  if (typeof DOMParser === 'undefined') return markdownToBlocks(plainText(sanitizeInline(html))).blocks;
  const doc = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  for (const junk of doc.querySelectorAll('script, style, meta, link, noscript, template')) junk.remove();
  const blocks = [];
  const inline = (el) => sanitizeInline(el.innerHTML ?? '');
  const visit = (node, out) => {
    for (const el of node.childNodes) {
      if (el.nodeType === 3) {
        const text = el.textContent.replace(/\s+/g, ' ');
        if (text.trim()) out.push(createBlock('text', escapeHtml(text.trim())));
        continue;
      }
      if (el.nodeType !== 1) continue;
      const tag = el.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) { out.push(createBlock(`h${Math.min(3, Number(tag[1]))}`, inline(el))); continue; }
      if (tag === 'p') { if (el.textContent.trim() || el.querySelector('img')) out.push(createBlock('text', inline(el))); for (const img of el.querySelectorAll('img')) out.push(createBlock('image', '', { src: img.getAttribute('src') ?? '', caption: fromPlain(img.getAttribute('alt') ?? '') })); continue; }
      if (tag === 'hr') { out.push(createBlock('divider')); continue; }
      if (tag === 'img') { out.push(createBlock('image', '', { src: el.getAttribute('src') ?? '', caption: fromPlain(el.getAttribute('alt') ?? '') })); continue; }
      if (tag === 'pre') { out.push(createBlock('code', el.textContent.replace(/\n$/, ''), { language: normalizeLanguage(/language-([\w+#-]+)/.exec(el.querySelector('code')?.className ?? el.className)?.[1] ?? '') })); continue; }
      if (tag === 'blockquote') { const inner = []; visit(el, inner); const first = inner.shift(); const block = createBlock('quote', first?.text ?? inline(el)); block.children = inner; out.push(block); continue; }
      if (tag === 'ul' || tag === 'ol') {
        for (const li of el.children) {
          if (li.tagName.toLowerCase() !== 'li') continue;
          const box = li.querySelector(':scope > input[type="checkbox"]');
          const clone = li.cloneNode(true);
          for (const nested of clone.querySelectorAll(':scope > ul, :scope > ol, :scope > input')) nested.remove();
          const block = createBlock(box ? 'todo' : tag === 'ol' ? 'numbered' : 'bulleted', sanitizeInline(clone.innerHTML), box ? { checked: box.checked || box.hasAttribute('checked') } : {});
          for (const nested of li.querySelectorAll(':scope > ul, :scope > ol')) visit({ childNodes: [nested] }, block.children);
          out.push(block);
        }
        continue;
      }
      if (tag === 'details') {
        const summary = el.querySelector(':scope > summary');
        const block = createBlock('toggle', summary ? inline(summary) : '');
        summary?.remove();
        visit(el, block.children);
        block.props.open = false;
        out.push(block);
        continue;
      }
      if (tag === 'table') {
        const rows = [...el.querySelectorAll('tr')].map((tr) => [...tr.children].map((td) => inline(td)));
        if (rows.length) {
          const width = Math.max(...rows.map((r) => r.length));
          out.push(createBlock('table', '', { rows: rows.map((r) => [...r, ...Array(width - r.length).fill('')]), headerRow: Boolean(el.querySelector('th')), headerCol: false }));
        }
        continue;
      }
      if (['div', 'section', 'article', 'main', 'body', 'header', 'footer', 'aside', 'figure', 'nav', 'li', 'span', 'form', 'center'].includes(tag)) {
        // Containers: their blocks, or one line when they hold only inline content.
        const hasBlocks = el.querySelector('p, div, h1, h2, h3, h4, h5, h6, ul, ol, pre, blockquote, table, hr, img, details, figure, section');
        if (hasBlocks) visit(el, out);
        else if (el.textContent.trim()) out.push(createBlock('text', inline(el)));
        continue;
      }
      if (el.textContent.trim()) out.push(createBlock('text', sanitizeInline(el.outerHTML)));
    }
  };
  visit(doc.body, blocks);
  return blocks;
}

const NOTION_CSS = `
:root{color-scheme:light;--text:#37352f;--muted:#787774;--border:#e9e9e7;--code:#f7f6f3}
body{margin:0;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","Malgun Gothic","Apple SD Gothic Neo",Helvetica,Arial,sans-serif;color:var(--text);background:#fff}
main{max-width:900px;margin:0 auto;padding:48px 64px 120px}
main.full{max-width:none}
body.serif{font-family:Lyon-Text,Georgia,"Nanum Myeongjo",serif}body.mono{font-family:"Cascadia Code",Consolas,"D2Coding",monospace}
body.small{font-size:14px}
.cover{height:30vh;max-height:280px;background-size:cover;background-position:center}
.icon{font-size:72px;line-height:1;margin-top:-36px}.icon img{width:78px;height:78px;object-fit:cover;border-radius:6px}
h1.title{font-size:40px;font-weight:700;margin:8px 0 16px}
h1,h2,h3{line-height:1.3;margin:1.6em 0 .3em}h1{font-size:1.875em}h2{font-size:1.5em}h3{font-size:1.25em}
p{margin:2px 0;min-height:1.6em;white-space:pre-wrap}
ul,ol{margin:2px 0;padding-left:1.6em}li{margin:1px 0}
.todo{list-style:none;padding-left:.2em}.todo li{display:flex;gap:.5em}.todo .done{text-decoration:line-through;color:var(--muted)}
blockquote{margin:4px 0;padding:0 0 0 14px;border-left:3px solid currentColor}
.callout{display:flex;gap:10px;padding:16px 16px 16px 12px;border-radius:4px;background:#f1f1ef;margin:4px 0}.callout .ci{font-size:1.3em;line-height:1.2}
pre{background:var(--code);padding:28px 24px;border-radius:4px;overflow:auto;font:14px/1.5 "Cascadia Code",Consolas,"D2Coding",monospace;tab-size:2}
code{background:rgba(135,131,120,.15);color:#eb5757;border-radius:4px;padding:.15em .35em;font:.85em "Cascadia Code",Consolas,monospace}pre code{background:none;color:inherit;padding:0}
hr{border:0;border-top:1px solid var(--border);margin:12px 0}
table{border-collapse:collapse;margin:8px 0;width:100%}td,th{border:1px solid var(--border);padding:6px 8px;text-align:left;vertical-align:top}th{background:#f7f6f3;font-weight:600}
figure{margin:8px 0}figure img,figure video{max-width:100%;border-radius:4px}figcaption{color:var(--muted);font-size:14px}
details summary{cursor:pointer}.cols{display:flex;gap:32px}.cols>div{flex:1;min-width:0}
.bookmark{display:block;border:1px solid var(--border);border-radius:4px;padding:12px 14px;color:inherit;text-decoration:none}
.bookmark small{color:var(--muted);display:block}
.mention{color:var(--muted)}a{color:inherit;text-decoration:underline;text-decoration-color:rgba(55,53,47,.4)}
.eq-block{text-align:center;margin:8px 0;font-size:1.15em}
.props{margin:0 0 16px;font-size:14px}.props div{display:flex;gap:12px;padding:3px 0}.props span{color:var(--muted);min-width:160px}
.toc a{display:block;color:var(--muted);text-decoration:none;padding:2px 0}
${['gray:#787774:#f1f1ef', 'brown:#9f6b53:#f4eeee', 'orange:#d9730d:#fbecdd', 'yellow:#cb912f:#fbf3db', 'green:#448361:#edf3ec', 'blue:#337ea9:#e7f3f8', 'purple:#9065b0:#f6f3f9', 'pink:#c14c8a:#faf1f5', 'red:#d44c47:#fdebec']
    .map((entry) => { const [name, fg, bg] = entry.split(':'); return `[data-color="${name}"]{color:${fg}}[data-bg="${name}"]{background:${bg}}.c-${name}{color:${fg}}.bg-${name}{background:${bg}}`; }).join('')}
.hl-k{color:#d73a49}.hl-s{color:#032f62}.hl-c{color:#6a737d;font-style:italic}.hl-n{color:#005cc5}.hl-f{color:#6f42c1}.hl-t{color:#22863a}
`;

/** A page as a standalone HTML document (export, print). */
export function pageToHtml(ws, page, { language = 'ko', pageLink = (id) => `#${id}`, fileLink = (src) => ws.fileUrl(src), title = true, embedCss = true } = {}) {
  const untitled = language === 'ko' ? '제목 없음' : 'Untitled';
  const ctx = { ws, language, pageLink, fileLink, untitled };
  const cover = page.cover ? `<div class="cover" style="${escapeHtml(coverCss(ws, page.cover))}"></div>` : '';
  const icon = page.icon ? `<div class="icon">${String(page.icon).startsWith('file:') || /^(https?:|data:)/.test(page.icon) ? `<img src="${escapeHtml(fileLink(page.icon))}" alt="">` : escapeHtml(page.icon)}</div>` : '';
  let props = '';
  if (page.parent?.type === 'database') {
    const db = ws.page(page.parent.id);
    props = `<div class="props">${orderedProps(db).filter((p) => p.type !== 'title').map((prop) => `<div><span>${escapeHtml(prop.name)}</span><b>${escapeHtml(valueText(ws, page, prop, { language }))}</b></div>`).join('')}</div>`;
  }
  const body = blocksToHtml(page.blocks, ctx, page);
  const heading = title ? `${icon}<h1 class="title">${escapeHtml(page.title || untitled)}</h1>` : '';
  const classes = [page.font === 'serif' ? 'serif' : page.font === 'mono' ? 'mono' : '', page.smallText ? 'small' : ''].filter(Boolean).join(' ');
  return `<!doctype html>
<html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(page.title || untitled)}</title>${embedCss ? `<style>${NOTION_CSS}</style>` : ''}</head>
<body class="${classes}">${cover}<main class="${page.fullWidth ? 'full' : ''}">${heading}${props}${body}</main></body></html>`;
}

export const exportCss = () => NOTION_CSS;

export function coverCss(ws, cover) {
  if (!cover) return '';
  if (cover.type === 'color') return `background:${cover.value}`;
  if (cover.type === 'gradient') return `background:${cover.value}`;
  const url = ws.fileUrl(cover.value);
  return `background-image:url("${url.replace(/"/g, '%22')}");background-position:center ${cover.position ?? 50}%`;
}

function richHtml(html, ctx) {
  return String(html ?? '')
    .replace(/<span class="mention" data-page="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, (m, id) => `<a class="mention" href="${escapeHtml(ctx.pageLink(id))}">↗ ${escapeHtml(ctx.ws.title(id, ctx.untitled))}</a>`)
    .replace(/<span class="mention" data-date="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, (m, date) => `<span class="mention">@${escapeHtml(formatDate(date, { language: ctx.language }))}</span>`)
    .replace(/<span class="mention" data-user="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, (m, id) => `<span class="mention">@${escapeHtml(ctx.ws.memberName(id))}</span>`)
    .replace(/<span class="eq" data-tex="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, (m, tex) => texToMathml(tex.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'), false))
    .replace(/href="page:([^"]*)"/g, (m, id) => `href="${escapeHtml(ctx.pageLink(id))}"`);
}

function colorClass(props) {
  const color = props?.color;
  if (!color || color === 'default') return '';
  return color.endsWith('_bg') ? ` class="bg-${color.slice(0, -3)}"` : ` class="c-${color}"`;
}

function blocksToHtml(blocks, ctx, page) {
  let html = '';
  const list = blocks ?? [];
  for (let i = 0; i < list.length; i++) {
    const block = list[i];
    const p = block.props ?? {};
    const kids = () => blocksToHtml(block.children, ctx, page);
    const cls = colorClass(p);
    // Consecutive list items share one list.
    if (block.type === 'bulleted' || block.type === 'numbered' || block.type === 'todo') {
      const type = block.type;
      const items = [];
      while (i < list.length && list[i].type === type) items.push(list[i++]);
      i--;
      const tag = type === 'numbered' ? 'ol' : 'ul';
      html += `<${tag}${type === 'todo' ? ' class="todo"' : ''}>${items.map((item) => (type === 'todo'
        ? `<li${colorClass(item.props)}><input type="checkbox" disabled${item.props.checked ? ' checked' : ''}><span class="${item.props.checked ? 'done' : ''}">${richHtml(item.text, ctx)}</span>${item.children?.length ? `<div>${blocksToHtml(item.children, ctx, page)}</div>` : ''}</li>`
        : `<li${colorClass(item.props)}>${richHtml(item.text, ctx)}${blocksToHtml(item.children, ctx, page)}</li>`)).join('')}</${tag}>`;
      continue;
    }
    switch (block.type) {
      case 'text': html += `<p${cls}>${richHtml(block.text, ctx)}</p>${block.children?.length ? `<div style="margin-left:1.6em">${kids()}</div>` : ''}`; break;
      case 'h1': case 'h2': case 'h3': html += `<${block.type} id="${block.id}"${cls}>${richHtml(block.text, ctx)}</${block.type}>`; break;
      case 'toggle': case 'toggleH1': case 'toggleH2': case 'toggleH3': {
        const summary = block.type === 'toggle' ? richHtml(block.text, ctx) : `<${block.type.replace('toggleH', 'h')} id="${block.id}" style="display:inline;margin:0">${richHtml(block.text, ctx)}</${block.type.replace('toggleH', 'h')}>`;
        html += `<details${cls}${p.open ? ' open' : ''}><summary>${summary}</summary><div style="margin-left:1.6em">${kids()}</div></details>`;
        break;
      }
      case 'quote': html += `<blockquote${cls}>${richHtml(block.text, ctx)}${kids()}</blockquote>`; break;
      case 'callout': html += `<div class="callout ${p.color && p.color !== 'default' ? (p.color.endsWith('_bg') ? `bg-${p.color.slice(0, -3)}` : `bg-${p.color}`) : ''}"><span class="ci">${String(p.icon ?? '').startsWith('file:') ? `<img src="${escapeHtml(ctx.fileLink(p.icon))}" width="22" alt="">` : escapeHtml(p.icon ?? '')}</span><div>${richHtml(block.text, ctx)}${kids()}</div></div>`; break;
      case 'divider': html += '<hr>'; break;
      case 'code': html += `<pre><code class="language-${escapeHtml(p.language ?? 'plain')}">${highlightCode(block.text ?? '', p.language)}</code></pre>${p.caption ? `<figcaption>${richHtml(p.caption, ctx)}</figcaption>` : ''}`; break;
      case 'equation': html += `<div class="eq-block">${texToMathml(p.tex ?? '', true)}</div>`; break;
      case 'image': html += `<figure style="text-align:${p.align ?? 'center'}"><img src="${escapeHtml(ctx.fileLink(p.src ?? ''))}" alt="${escapeHtml(plainText(p.caption ?? ''))}"${p.width ? ` style="width:${Number(p.width)}px"` : ''}>${p.caption ? `<figcaption>${richHtml(p.caption, ctx)}</figcaption>` : ''}</figure>`; break;
      case 'video': html += `<figure><video controls src="${escapeHtml(ctx.fileLink(p.src ?? ''))}"></video>${p.caption ? `<figcaption>${richHtml(p.caption, ctx)}</figcaption>` : ''}</figure>`; break;
      case 'audio': html += `<figure><audio controls src="${escapeHtml(ctx.fileLink(p.src ?? ''))}"></audio>${p.caption ? `<figcaption>${richHtml(p.caption, ctx)}</figcaption>` : ''}</figure>`; break;
      case 'file': html += `<p>📎 <a href="${escapeHtml(ctx.fileLink(p.src ?? ''))}" download="${escapeHtml(p.name ?? '')}">${escapeHtml(p.name || 'file')}</a></p>`; break;
      case 'bookmark': case 'embed': html += `<a class="bookmark" href="${escapeHtml(p.url ?? '')}">${escapeHtml(p.title || p.url || '')}<small>${escapeHtml(p.description ?? '')}</small><small>${escapeHtml(p.url ?? '')}</small></a>`; break;
      case 'page': case 'link': html += `<p><a href="${escapeHtml(ctx.pageLink(p.pageId))}">📄 ${escapeHtml(ctx.ws.title(p.pageId, ctx.untitled))}</a></p>`; break;
      case 'database': {
        const db = ctx.ws.page(p.pageId);
        if (!db?.database) break;
        const props = orderedProps(db);
        const rows = ctx.ws.rows(db.id);
        html += `<h3>${escapeHtml(db.title || ctx.untitled)}</h3><table><tr>${props.map((pr) => `<th>${escapeHtml(pr.name)}</th>`).join('')}</tr>${rows.map((row) => `<tr>${props.map((pr) => `<td>${pr.type === 'title' ? `<a href="${escapeHtml(ctx.pageLink(row.id))}">${escapeHtml(valueText(ctx.ws, row, pr, { language: ctx.language }))}</a>` : escapeHtml(valueText(ctx.ws, row, pr, { language: ctx.language }))}</td>`).join('')}</tr>`).join('')}</table>`;
        break;
      }
      case 'table': {
        const rows = p.rows ?? [];
        html += `<table>${rows.map((row, r) => `<tr>${row.map((cell, c) => { const tag = (p.headerRow && r === 0) || (p.headerCol && c === 0) ? 'th' : 'td'; return `<${tag}>${richHtml(cell, ctx)}</${tag}>`; }).join('')}</tr>`).join('')}</table>`;
        break;
      }
      case 'columns': html += `<div class="cols">${(block.children ?? []).map((col) => `<div>${blocksToHtml(col.children, ctx, page)}</div>`).join('')}</div>`; break;
      case 'toc': html += `<nav class="toc">${headingsOf(page.blocks).map((h) => `<a href="#${h.id}" style="padding-left:${(h.level - 1) * 18}px">${escapeHtml(h.text)}</a>`).join('')}</nav>`; break;
      case 'breadcrumb': html += `<p class="mention">${ctx.ws.path(page.id).map((x) => escapeHtml(x.title || ctx.untitled)).join(' / ')}</p>`; break;
      case 'button': break;
      case 'synced': html += kids(); break;
      default: if (block.text) html += `<p>${richHtml(block.text, ctx)}</p>`;
    }
  }
  return html;
}

function headingsOf(blocks) {
  const out = [];
  const visit = (list) => { for (const b of list ?? []) { if (/^(h[1-3]|toggleH[1-3])$/.test(b.type)) out.push({ id: b.id, level: Number(b.type.slice(-1)), text: plainText(b.text) }); visit(b.children); } };
  visit(blocks);
  return out;
}

/** Plain text of a page (copy as text, .txt export). */
export function pageToText(ws, page, language = 'ko') {
  const lines = [page.title || (language === 'ko' ? '제목 없음' : 'Untitled'), ''];
  const visit = (blocks, depth) => {
    (blocks ?? []).forEach((block, index, list) => {
      const pad = '  '.repeat(depth);
      const p = block.props ?? {};
      const text = block.type === 'code' ? block.text : block.type === 'equation' ? p.tex : plainText(block.text);
      const mark = { bulleted: '• ', numbered: `${listNumber(list, index)}. `, todo: p.checked ? '☑ ' : '☐ ', quote: '│ ', callout: `${p.icon ?? ''} ` }[block.type] ?? '';
      if (block.type === 'divider') lines.push(`${pad}────────`);
      else if (block.type === 'table') for (const row of p.rows ?? []) lines.push(pad + row.map(plainText).join('\t'));
      else if (block.type === 'page' || block.type === 'link' || block.type === 'database') lines.push(`${pad}📄 ${ws.title(p.pageId)}`);
      else if (text) lines.push(pad + mark + text);
      if (block.type !== 'columns') visit(block.children, depth + (isToggleType(block.type) || ['bulleted', 'numbered', 'todo', 'text'].includes(block.type) ? 1 : 0));
      else for (const col of block.children ?? []) visit(col.children, depth);
    });
  };
  visit(page.blocks, 0);
  return lines.join('\n');
}

/** Values for a database row created from CSV text cells (options added to the properties). */
export function rowFromCsv(ws, props, cells, language = 'ko') {
  const out = { title: '', props: {} };
  props.forEach((prop, i) => {
    const text = cells[i] ?? '';
    if (prop.type === 'title') { out.title = text.trim(); return; }
    const { value } = parseValue(ws, prop, text, { language });
    if (value != null && !(Array.isArray(value) && !value.length) && value !== false) out.props[prop.id] = value;
  });
  return out;
}
