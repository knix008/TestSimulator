// Markdown and plain text. Neither holds pictures, so both are text only.
import { toBlocks, plainText } from './blocks.js';

const bytes = (s) => new TextEncoder().encode(s);
const indent = (text, pad, first = pad) => text.split('\n').map((l, i) => ((i === 0 ? first : pad) + l).trimEnd()).join('\n');
const opening = (model) => (model.chapters[0]?.root.textContent || '').replace(/\s+/g, ' ').slice(0, 400);

// ── Plain text ──

function textBlock(b) {
  switch (b.type) {
    case 'h': case 'p': return plainText(b.c).trim();
    case 'pre': return b.text;
    case 'hr': return '* * *';
    case 'quote': return indent(b.blocks.map(textBlock).filter(Boolean).join('\n\n'), '    ');
    case 'list':
      return b.items.map((it) => {
        const mark = b.ordered ? `${it.value}. ` : '• ';
        return indent(it.blocks.map(textBlock).filter(Boolean).join('\n'), ' '.repeat(mark.length), mark);
      }).join('\n');
    case 'table': return b.rows.map((r) => r.map((c) => plainText(c.c).replace(/\s+/g, ' ').trim()).join('\t')).join('\n');
    default: return '';
  }
}

export function writeText(model) {
  const { meta } = model;
  const chapters = model.chapters.map((c) => toBlocks(c.root).map(textBlock).filter(Boolean).join('\n\n')).filter(Boolean);
  // The title heads the file unless the book already opens with it.
  const head = opening(model).includes(meta.title) ? '' : `${[meta.title, meta.author].filter(Boolean).join('\n')}\n\n\n`;
  return bytes(`${head}${chapters.join('\n\n\n')}\n`);
}

// ── Markdown ──

// Only what would read as markup is escaped, so the text stays readable.
const escapeInline = (s) => s.replace(/[\\`*_[\]]/g, '\\$&').replace(/<(?=[A-Za-z/!?])/g, '\\<').replace(/~~/g, '\\~\\~')
  .replace(/&(?=#?\w+;)/g, '\\&');
const escapeStart = (s) => s.split('\n').map((l) => l
  .replace(/^(\s*)([#>+-])(?=[\s#>+-]|$)/, '$1\\$2')
  .replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
  .replace(/^(\s*)=/, '$1\\=')).join('\n');

// Emphasis marks must touch the words they mark.
function wrap(inner, mark) {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : inner;
}

function mdInline(list) {
  return (list || []).map((n) => {
    switch (n.t) {
      case 'text': return escapeInline(n.s);
      case 'br': return '  \n';
      case 'b': return wrap(mdInline(n.c), '**');
      case 'i': return wrap(mdInline(n.c), '*');
      case 's': return wrap(mdInline(n.c), '~~');
      case 'code': {
        const s = plainText(n.c).replace(/\s+/g, ' ').trim();
        const tick = s.includes('`') ? '``' : '`';
        return s ? `${tick}${s}${tick}` : '';
      }
      case 'a':
        return n.url
          ? `[${mdInline(n.c).trim()}](${n.url.replace(/\s/g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')})`
          : mdInline(n.c);
      case 'img': return n.alt ? `*${escapeInline(n.alt)}*` : '';
      default: return mdInline(n.c);
    }
  }).join('');
}

function mdBlock(b) {
  switch (b.type) {
    case 'h': return `${'#'.repeat(b.level)} ${mdInline(b.c).replace(/\s*\n\s*/g, ' ').trim()}`;
    case 'p': return escapeStart(mdInline(b.c).trim());
    case 'img': return b.alt ? `*${escapeInline(b.alt)}*` : '';
    case 'hr': return '---';
    case 'pre': {
      const fence = b.text.includes('```') ? '~~~' : '```';
      return `${fence}\n${b.text}\n${fence}`;
    }
    case 'quote':
      return b.blocks.map(mdBlock).filter(Boolean).join('\n\n').split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');
    case 'list':
      return b.items.map((it) => {
        const mark = b.ordered ? `${it.value}. ` : '- ';
        return indent(it.blocks.map(mdBlock).filter(Boolean).join('\n'), ' '.repeat(mark.length), mark);
      }).join('\n');
    case 'table': {
      const width = Math.max(...b.rows.map((r) => r.reduce((n, c) => n + c.colspan, 0)));
      const row = (cells) => {
        const out = cells.flatMap((c) => [
          mdInline(c.c).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim(), ...Array(c.colspan - 1).fill(''),
        ]);
        while (out.length < width) out.push('');
        return `| ${out.join(' | ')} |`;
      };
      return [row(b.rows[0]), `| ${Array(width).fill('---').join(' | ')} |`, ...b.rows.slice(1).map(row)].join('\n');
    }
    default: return '';
  }
}

export function writeMarkdown(model) {
  const { meta } = model;
  const chapters = model.chapters.map((c) => toBlocks(c.root).map(mdBlock).filter(Boolean).join('\n\n')).filter(Boolean);
  const head = opening(model).includes(meta.title) ? ''
    : `# ${escapeInline(meta.title)}\n\n${meta.author ? `*${escapeInline(meta.author)}*\n\n` : ''}`;
  return bytes(`${head}${chapters.join('\n\n')}\n`);
}
