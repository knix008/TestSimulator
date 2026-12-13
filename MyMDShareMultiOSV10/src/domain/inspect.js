// The inspector: what the caret of a note is on, as a list of elements with editable fields (the
// inline element first — link, embed, image, tag, math, footnote — then the block: heading, task,
// list item, callout, quote, code or math block, table, footnote, rule, paragraph), and the Markdown
// that replaces an element when its fields change. Pure: lines in, { from, to, text } out.
import { CALLOUT_TYPES } from './markdown.js';
import { findTable } from './datatable.js';
import { splitRow } from './markdown.js';

const pos = (line, ch) => ({ line, ch });
const field = (key, type, value, extra = {}) => ({ key, type, value: value ?? '', ...extra });

export const CALLOUT_KINDS = [...new Set(Object.keys(CALLOUT_TYPES))];
export const ALIGNS = ['none', 'left', 'center', 'right'];

// ───────────────────────── inline elements

const INLINE = [
  { kind: 'embed', re: /!\[\[([^\]|#]*)(#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, fields: (m) => [field('target', 'text', m[1]), field('section', 'text', (m[2] ?? '').slice(1)), field('size', 'text', m[3] ?? '')] },
  { kind: 'wikilink', re: /(?<!!)\[\[([^\]|#]*)(#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, fields: (m) => [field('target', 'text', m[1]), field('section', 'text', (m[2] ?? '').slice(1)), field('alias', 'text', m[3] ?? '')] },
  { kind: 'image', re: /!\[([^\]]*)\]\(([^)\s]*)(?:\s+"([^"]*)")?\)/g, fields: (m) => [field('alt', 'text', m[1]), field('url', 'text', m[2]), field('title', 'text', m[3] ?? '')] },
  { kind: 'link', re: /(?<!!)\[([^\]^][^\]]*|)\]\(([^)\s]*)(?:\s+"([^"]*)")?\)/g, fields: (m) => [field('text', 'text', m[1]), field('url', 'text', m[2]), field('title', 'text', m[3] ?? '')] },
  { kind: 'footnoteRef', re: /\[\^([^\]\s]+)\](?!:)/g, fields: (m) => [field('id', 'text', m[1])] },
  { kind: 'mathInline', re: /(?<![$\\])\$(?!\$)([^$\n]+?)\$(?!\$)/g, fields: (m) => [field('tex', 'text', m[1])] },
  { kind: 'tag', re: /(?<=^|[\s(])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu, fields: (m) => [field('name', 'text', m[1])] },
];

function inlineAt(text, line, ch) {
  for (const { kind, re, fields } of INLINE) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].length;
      if (ch >= start && ch <= end) return { kind, from: pos(line, start), to: pos(line, end), fields: fields(m) };
    }
  }
  return null;
}

function buildInline(kind, v) {
  switch (kind) {
    case 'embed': return `![[${v.target}${v.section ? `#${v.section}` : ''}${v.size ? `|${v.size}` : ''}]]`;
    case 'wikilink': return `[[${v.target}${v.section ? `#${v.section}` : ''}${v.alias ? `|${v.alias}` : ''}]]`;
    case 'image': return `![${v.alt}](${v.url}${v.title ? ` "${v.title.replace(/"/g, "'")}"` : ''})`;
    case 'link': return `[${v.text}](${v.url}${v.title ? ` "${v.title.replace(/"/g, "'")}"` : ''})`;
    case 'footnoteRef': return `[^${v.id.replace(/\s+/g, '-')}]`;
    case 'mathInline': return `$${v.tex}$`;
    case 'tag': return `#${v.name.replace(/^#/, '').replace(/\s+/g, '-')}`;
    default: return null;
  }
}

// ───────────────────────── blocks

/** Fenced code blocks, $$ math blocks and the front matter as line ranges. */
export function blockRanges(lines) {
  const out = [];
  let i = 0;
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, k) => k > 0 && /^(---|\.\.\.)\s*$/.test(l));
    if (end > 0) { out.push({ kind: 'frontmatter', start: 0, end }); i = end + 1; }
  }
  for (; i < lines.length; i++) {
    const fence = /^(\s*)(`{3,}|~{3,})\s*([^`\s]*)\s*(.*)$/.exec(lines[i]);
    if (fence) {
      const mark = fence[2];
      let end = i + 1;
      while (end < lines.length && !new RegExp(`^\\s*${mark[0] === '`' ? '`' : '~'}{${mark.length},}\\s*$`).test(lines[end])) end++;
      out.push({ kind: 'code', start: i, end: Math.min(end, lines.length - 1), lang: fence[3], indent: fence[1], mark, closed: end < lines.length });
      i = end;
      continue;
    }
    if (lines[i].trim() === '$$') {
      let end = i + 1;
      while (end < lines.length && lines[end].trim() !== '$$') end++;
      out.push({ kind: 'math', start: i, end: Math.min(end, lines.length - 1), closed: end < lines.length });
      i = end;
    }
  }
  return out;
}

const lineEnd = (lines, line) => pos(line, (lines[line] ?? '').length);

/** The table at a line as cells and alignments, with the cell the caret is in. */
function tableModel(lines, line, ch) {
  const table = findTable(lines, line);
  if (!table) return null;
  const aligns = splitRow(lines[table.sep]).map((c) => {
    const s = c.trim();
    return s.startsWith(':') && s.endsWith(':') ? 'center' : s.endsWith(':') ? 'right' : s.startsWith(':') ? 'left' : 'none';
  });
  const width = Math.max(table.header.length, aligns.length, ...table.rows.map((r) => r.cells.length));
  const pad = (cells) => [...cells, ...Array(Math.max(0, width - cells.length)).fill('')].slice(0, width);
  const text = lines[line];
  let col = 0;
  for (let k = 0, lead = text.trimStart().startsWith('|') ? text.indexOf('|') : -1; k < Math.min(ch, text.length); k++) {
    if (text[k] === '|' && text[k - 1] !== '\\' && k !== lead) col++;
  }
  const row = line <= table.sep ? -1 : table.rows.findIndex((r) => r.line === line);
  return {
    table, header: pad(table.header), rows: table.rows.map((r) => pad(r.cells)), aligns: pad(aligns).map((a) => a || 'none'),
    row, col: Math.min(col, width - 1),
  };
}

/** A table model back to Markdown, every column padded to its widest cell. */
export function formatTable({ header, rows, aligns }) {
  const width = header.length;
  const all = [header, ...rows];
  const size = (s) => [...String(s)].reduce((n, c) => n + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(c) ? 2 : 1), 0);
  const widths = Array.from({ length: width }, (_, c) => Math.max(3, ...all.map((r) => size(r[c] ?? ''))));
  const cell = (s, c) => String(s ?? '') + ' '.repeat(widths[c] - size(s ?? ''));
  const sep = (c) => {
    const a = aligns[c] ?? 'none';
    const dashes = '-'.repeat(Math.max(1, widths[c] - (a === 'center' ? 2 : a === 'none' ? 0 : 1)));
    return a === 'center' ? `:${dashes}:` : a === 'left' ? `:${dashes}` : a === 'right' ? `${dashes}:` : dashes;
  };
  const row = (r) => `| ${r.map(cell).join(' | ')} |`;
  return [row(header), `| ${Array.from({ length: width }, (_, c) => sep(c)).join(' | ')} |`, ...rows.map(row)].join('\n');
}

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(\[(.)\]\s?)?(.*)$/;

function blockAt(lines, line, ch) {
  const text = lines[line] ?? '';
  const range = blockRanges(lines).find((r) => line >= r.start && line <= r.end);
  if (range?.kind === 'frontmatter') return { kind: 'frontmatter', from: pos(range.start, 0), to: lineEnd(lines, range.end), fields: [] };
  if (range?.kind === 'code') {
    const body = lines.slice(range.start + 1, range.closed ? range.end : range.end + 1).join('\n');
    return { kind: 'code', from: pos(range.start, 0), to: lineEnd(lines, range.end), meta: range, fields: [field('lang', 'text', range.lang, { list: ['js', 'ts', 'python', 'rust', 'bash', 'json', 'html', 'css', 'sql', 'mermaid', 'query', 'math'] }), field('code', 'textarea', body)] };
  }
  if (range?.kind === 'math') {
    const body = lines.slice(range.start + 1, range.closed ? range.end : range.end + 1).join('\n');
    return { kind: 'mathBlock', from: pos(range.start, 0), to: lineEnd(lines, range.end), meta: range, fields: [field('tex', 'textarea', body)] };
  }
  const table = tableModel(lines, line, ch);
  if (table) {
    const value = table.row < 0 ? table.header[table.col] : table.rows[table.row]?.[table.col];
    return {
      kind: 'table', from: pos(table.table.start, 0), to: lineEnd(lines, table.table.end), meta: table,
      fields: [field('cell', 'text', String(value ?? '').trim()), field('align', 'select', table.aligns[table.col], { options: ALIGNS })],
      info: { rows: table.rows.length, cols: table.header.length, row: table.row + 1, col: table.col + 1 }, // row 0: the header
      actions: ['rowAbove', 'rowBelow', 'colLeft', 'colRight', 'deleteRow', 'deleteCol'],
    };
  }
  if (/^\s*>/.test(text)) {
    let start = line;
    while (start > 0 && /^\s*>/.test(lines[start - 1])) start--;
    let end = line;
    while (end + 1 < lines.length && /^\s*>/.test(lines[end + 1])) end++;
    const strip = (l) => l.replace(/^\s*>\s?/, '');
    const head = /^\s*>\s*\[!([\w-]+)\]([+-]?)\s*(.*)$/.exec(lines[start]);
    if (head) {
      return {
        kind: 'callout', from: pos(start, 0), to: lineEnd(lines, end),
        fields: [field('type', 'select', head[1].toLowerCase(), { options: CALLOUT_KINDS.includes(head[1].toLowerCase()) ? CALLOUT_KINDS : [head[1].toLowerCase(), ...CALLOUT_KINDS] }), field('fold', 'select', head[2] || 'none', { options: ['none', '+', '-'] }), field('title', 'text', head[3]), field('body', 'textarea', lines.slice(start + 1, end + 1).map(strip).join('\n'))],
      };
    }
    return { kind: 'quote', from: pos(start, 0), to: lineEnd(lines, end), fields: [field('body', 'textarea', lines.slice(start, end + 1).map(strip).join('\n'))] };
  }
  const heading = /^(#{1,6})\s+(.*?)(\s+\^[\w-]+)?\s*$/.exec(text);
  if (heading) return { kind: 'heading', from: pos(line, 0), to: lineEnd(lines, line), fields: [field('level', 'select', String(heading[1].length), { options: ['1', '2', '3', '4', '5', '6'] }), field('text', 'text', heading[2]), field('blockId', 'text', (heading[3] ?? '').trim().slice(1))] };
  const item = LIST_RE.exec(text);
  if (item) {
    const indent = Math.round(item[1].replace(/\t/g, '    ').length / 4);
    if (item[3]) return { kind: 'task', from: pos(line, 0), to: lineEnd(lines, line), meta: { marker: item[2], indentText: item[1] }, fields: [field('done', 'check', item[4] !== ' '), field('text', 'text', item[5]), field('indent', 'number', indent, { min: 0, max: 8 })] };
    return { kind: 'listItem', from: pos(line, 0), to: lineEnd(lines, line), meta: { marker: item[2], indentText: item[1] }, fields: [field('style', 'select', /\d/.test(item[2]) ? 'number' : 'bullet', { options: ['bullet', 'number', 'task'] }), field('text', 'text', item[5]), field('indent', 'number', indent, { min: 0, max: 8 })] };
  }
  const note = /^\[\^([^\]]+)\]:\s*(.*)$/.exec(text);
  if (note) return { kind: 'footnote', from: pos(line, 0), to: lineEnd(lines, line), fields: [field('id', 'text', note[1]), field('text', 'text', note[2])] };
  const rule = /^\s*([-*_])(\s*\1){2,}\s*$/.exec(text);
  if (rule) return { kind: 'hr', from: pos(line, 0), to: lineEnd(lines, line), fields: [field('style', 'select', rule[1].repeat(3), { options: ['---', '***', '___'] })] };
  if (text.trim()) return { kind: 'paragraph', from: pos(line, 0), to: lineEnd(lines, line), fields: [field('text', 'textarea', text)] };
  return null;
}

/** The elements at a caret: [inline?, block?], innermost first. */
export function inspectAt(lines, { line, ch }) {
  const out = [];
  const block = blockAt(lines, line, ch);
  if (block && !['code', 'mathBlock', 'frontmatter'].includes(block.kind)) {
    const inline = inlineAt(lines[line] ?? '', line, ch);
    if (inline) out.push(inline);
  }
  if (block) out.push(block);
  return out;
}

/** The replacement of an element when its fields take `values` (or an action runs): { from, to, text }. */
export function applyInspect(lines, element, values = {}, action = null) {
  const v = Object.fromEntries(element.fields.map((f) => [f.key, values[f.key] ?? f.value]));
  const done = (text) => ({ from: element.from, to: element.to, text });
  const inline = buildInline(element.kind, v);
  if (inline != null) return done(inline);
  switch (element.kind) {
    case 'heading': return done(`${'#'.repeat(Math.min(6, Math.max(1, Number(v.level) || 1)))} ${v.text}${v.blockId ? ` ^${String(v.blockId).replace(/[^\w-]/g, '')}` : ''}`);
    case 'task':
    case 'listItem': {
      const indent = '    '.repeat(Math.max(0, Math.min(8, Number(v.indent) || 0)));
      const style = element.kind === 'task' ? 'task' : v.style;
      const marker = style === 'number' ? (/\d/.test(element.meta.marker) ? element.meta.marker : '1.') : /\d/.test(element.meta.marker) ? '-' : element.meta.marker;
      if (style === 'task') return done(`${indent}${marker} [${element.kind === 'task' ? (v.done === true || v.done === 'true' ? 'x' : ' ') : ' '}] ${v.text}`);
      return done(`${indent}${marker} ${v.text}`);
    }
    case 'callout': {
      const fold = v.fold === 'none' ? '' : v.fold;
      const body = String(v.body ?? '').split('\n').map((l) => (l ? `> ${l}` : '>'));
      return done([`> [!${v.type}]${fold}${v.title ? ` ${v.title}` : ''}`, ...(String(v.body ?? '') === '' ? [] : body)].join('\n'));
    }
    case 'quote': return done(String(v.body ?? '').split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n'));
    case 'code': {
      const { indent, mark } = element.meta;
      return done(`${indent}${mark}${v.lang}\n${v.code}\n${indent}${mark}`);
    }
    case 'mathBlock': return done(`$$\n${v.tex}\n$$`);
    case 'footnote': return done(`[^${String(v.id).replace(/\s+/g, '-')}]: ${v.text}`);
    case 'hr': return done(['---', '***', '___'].includes(v.style) ? v.style : '---');
    case 'paragraph': return done(String(v.text ?? '').replace(/\n+/g, ' '));
    case 'table': {
      const m = element.meta;
      const header = [...m.header];
      const rows = m.rows.map((r) => [...r]);
      const aligns = [...m.aligns];
      const blank = () => Array(header.length).fill('');
      if (action === 'rowAbove') rows.splice(Math.max(0, m.row), 0, blank());
      else if (action === 'rowBelow') rows.splice(m.row + 1, 0, blank());
      else if (action === 'deleteRow' && m.row >= 0) rows.splice(m.row, 1);
      else if (action === 'colLeft' || action === 'colRight') {
        const at = m.col + (action === 'colRight' ? 1 : 0);
        header.splice(at, 0, '');
        aligns.splice(at, 0, 'none');
        for (const r of rows) r.splice(at, 0, '');
      } else if (action === 'deleteCol' && header.length > 1) {
        header.splice(m.col, 1);
        aligns.splice(m.col, 1);
        for (const r of rows) r.splice(m.col, 1);
      } else if (!action) {
        const cell = String(v.cell ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
        if (m.row < 0) header[m.col] = cell; else if (rows[m.row]) rows[m.row][m.col] = cell;
        aligns[m.col] = ALIGNS.includes(v.align) ? v.align : 'none';
      }
      return done(formatTable({ header, rows, aligns }));
    }
    default: return null;
  }
}
