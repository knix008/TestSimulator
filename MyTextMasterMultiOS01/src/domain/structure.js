// The structure of a Markdown document for the right panel's Structure tab: the headings as a tree,
// and under each heading the blocks it holds (paragraphs, lists, tables, code blocks, quotes, pictures,
// rules, HTML), each with the line it starts on, so a click goes there.
import { Lexer } from 'marked';

const plain = (s) => String(s ?? '').replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~#>]+/g, '').replace(/\s+/g, ' ').trim();
const short = (s, n = 48) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** One block as a structure node (null: nothing to show, such as blank lines). */
function blockNode(token, line) {
  switch (token.type) {
    case 'paragraph': {
      const images = [...token.raw.matchAll(/!\[([^\]]*)\]\(([^)\s]+)/g)];
      if (images.length && !plain(token.raw.replace(/!\[[^\]]*\]\([^)]*\)/g, ''))) return { type: 'image', label: short(images[0][1] || images[0][2]), line, count: images.length };
      return { type: 'paragraph', label: short(plain(token.text)), line };
    }
    case 'list': {
      const done = token.items.filter((item) => item.task && item.checked).length;
      const tasks = token.items.filter((item) => item.task).length;
      return { type: tasks ? 'tasks' : token.ordered ? 'ordered' : 'bullets', label: short(plain(token.items[0]?.text.split('\n')[0] ?? '')), line, count: token.items.length, done: tasks ? done : undefined };
    }
    case 'table': return { type: 'table', label: short(token.header.map((cell) => plain(cell.text)).join(' | ')), line, columns: token.header.length, rows: token.rows.length };
    case 'code': return { type: 'code', label: token.lang || '', line, lines: token.text.split('\n').length };
    case 'blockquote': return { type: 'quote', label: short(plain(token.text)), line };
    case 'hr': return { type: 'rule', label: '', line };
    case 'html': return token.text.trim() ? { type: 'html', label: short(token.text.trim().replace(/\s+/g, ' ')), line } : null;
    default: return null;
  }
}

/**
 * The structure: [{ type: 'heading', level, label, line, children: [...] } | block node]. Blocks before the
 * first heading come first. Lines are 1-based. Front matter (--- … --- at the top) is one node.
 */
export function markdownStructure(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  const root = { level: 0, children: [] };
  const stack = [root];
  let line = 1;
  let body = source;
  const front = /^---\n[\s\S]*?\n---(?:\n|$)/.exec(source);
  if (front) {
    root.children.push({ type: 'frontMatter', label: '', line: 1 });
    line += front[0].split('\n').length - 1;
    body = source.slice(front[0].length);
  }
  let tokens = [];
  try { tokens = new Lexer({ gfm: true }).lex(body); } catch { tokens = []; }
  for (const token of tokens) {
    const start = line + (token.raw.length - token.raw.trimStart().length ? token.raw.slice(0, token.raw.length - token.raw.trimStart().length).split('\n').length - 1 : 0);
    if (token.type === 'heading') {
      while (stack.length > 1 && stack[stack.length - 1].level >= token.depth) stack.pop();
      const node = { type: 'heading', level: token.depth, label: plain(token.text) || '—', line: start, children: [] };
      stack[stack.length - 1].children.push(node);
      stack.push(node);
    } else {
      const node = blockNode(token, start);
      if (node) stack[stack.length - 1].children.push(node);
    }
    line += token.raw.split('\n').length - 1;
  }
  return root.children;
}

/** How many of each kind of block the document has (the summary at the top of the tab). */
export function structureCounts(nodes) {
  const counts = {};
  const walk = (list) => { for (const n of list) { counts[n.type] = (counts[n.type] ?? 0) + 1; if (n.children) walk(n.children); } };
  walk(nodes);
  return counts;
}
