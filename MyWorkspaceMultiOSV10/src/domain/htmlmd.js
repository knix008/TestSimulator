// HTML from the page editor → the Markdown subset renderMarkdown() reads (markdown.js):
// headings 1-6, paragraphs (line breaks kept), bullet and numbered lists, quotes, code blocks,
// horizontal rules, tables, **bold**, *italic*, ~~struck~~, `code`, links and images.
// It runs the same in the browser and in Node: a small tag parser builds the tree, so the editor's HTML
// never goes through the live DOM, and anything outside the subset is kept as its text.

const VOID = new Set(['br', 'img', 'hr', 'input', 'meta', 'link', 'col', 'wbr']);
const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'hr', 'section', 'article', 'header', 'footer', 'figure', 'details', 'summary']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decode(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code === 160 ? 32 : code) : match;
    }
    return ENTITIES[name.toLowerCase()] ?? match;
  });
}

function attrs(source) {
  const out = {};
  for (const match of source.matchAll(/([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    out[match[1].toLowerCase()] = decode(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return out;
}

/** A forgiving parser: unknown or unclosed tags never throw; text outside tags becomes text nodes. */
export function parseHtml(html) {
  const root = { tag: '#root', children: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const pattern = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>|[^<]+|</g;
  for (const match of String(html || '').matchAll(pattern)) {
    const token = match[0];
    if (token.startsWith('<!--')) continue;
    if (!match[1]) {
      top().children.push({ tag: '#text', text: decode(token) });
      continue;
    }
    const tag = match[1].toLowerCase();
    if (token.startsWith('</')) {
      const at = stack.map((node) => node.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      continue;
    }
    const node = { tag, attrs: attrs(match[2] || ''), children: [] };
    // A new block inside a paragraph closes the paragraph, as browsers do.
    if (BLOCK.has(tag) && top().tag === 'p') stack.pop();
    top().children.push(node);
    if (!VOID.has(tag) && !/\/\s*$/.test(match[2] || '')) stack.push(node);
  }
  return root;
}

function textOf(node) {
  if (node.tag === '#text') return node.text;
  if (node.tag === 'br') return '\n';
  return (node.children || []).map(textOf).join('');
}

function href(node) {
  if (node.attrs?.['data-file']) return `attachment:${node.attrs['data-file']}`;
  return node.attrs?.href || '';
}

function wrap(mark, inner) {
  const text = inner.replace(/\n+/g, ' ');
  if (!text.trim()) return text;
  const lead = text.match(/^\s*/)[0];
  const tail = text.match(/\s*$/)[0];
  return `${lead}${mark}${text.trim()}${mark}${tail}`;
}

function inline(nodes) {
  let out = '';
  for (const node of nodes || []) {
    if (node.tag === '#text') { out += node.text.replace(/[ \t\r\n]+/g, ' '); continue; }
    const inner = () => inline(node.children);
    switch (node.tag) {
      case 'br': out += '\n'; break;
      case 'strong': case 'b': out += wrap('**', inner()); break;
      case 'em': case 'i': out += wrap('*', inner()); break;
      case 'del': case 's': case 'strike': out += wrap('~~', inner()); break;
      case 'code': out += `\`${textOf(node).replace(/`/g, "'")}\``; break;
      case 'a': {
        const label = inner().trim() || node.attrs?.['data-name'] || href(node);
        const target = href(node);
        out += target ? `[${label}](${target})` : label;
        break;
      }
      case 'img': {
        const alt = String(node.attrs?.alt || node.attrs?.['data-name'] || 'image').replace(/[[\]]/g, ' ');
        const src = node.attrs?.['data-file'] ? `attachment:${node.attrs['data-file']}` : (node.attrs?.src || '');
        // The size and place the editor gave the picture ({width=320 align=center}, see markdown.js).
        const styleWidth = /(?:^|;)\s*width\s*:\s*(\d+(?:\.\d+)?)px/i.exec(node.attrs?.style || '')?.[1];
        const width = Math.round(Number(styleWidth || node.attrs?.['data-width'] || node.attrs?.width || 0));
        const align = String(node.attrs?.['data-align'] || '');
        const parts = [];
        if (width > 0) parts.push(`width=${width}`);
        if (['center', 'right', 'float-left', 'float-right'].includes(align)) parts.push(`align=${align}`);
        if (src) out += `![${alt}](${src})${parts.length ? `{${parts.join(' ')}}` : ''}`;
        break;
      }
      case 'span': {
        // An equation keeps its TeX on the element ($$…$$ in the text).
        // A link to another page (a chip in the editor).
        if (/^[A-Za-z0-9_-]+$/.test(String(node.attrs?.['data-page-link'] || ''))) { out += `[[page:${node.attrs['data-page-link']}]]`; break; }
        if (node.attrs?.['data-math'] !== undefined) { const tex = String(node.attrs['data-math']).replace(/\$/g, '').replace(/\n/g, ' ').trim(); if (tex) out += `$$${tex}$$`; break; }
        const color = String(node.attrs?.['data-status'] || '');
        if (color) { const label = textOf(node).replace(/[{}|\n]/g, ' ').trim(); if (label) out += `{status:${color}|${label}}`; break; }
        out += inner();
        break;
      }
      case 'input': break;
      case 'script': case 'style': break;
      default:
        if (BLOCK.has(node.tag)) out += `\n${inline(node.children)}\n`;
        else out += inner();
    }
  }
  return out;
}

function lines(text) {
  return text.split('\n').map((line) => line.replace(/\s+$/, '').replace(/^ +/, '')).filter((line, at, all) => line || (at > 0 && all[at - 1]));
}

function hasBlocks(node) {
  return (node.children || []).some((child) => BLOCK.has(child.tag) && child.tag !== 'br');
}

function listItems(node, ordered) {
  const out = [];
  let n = Math.max(1, Number(node.attrs?.start) || 1);
  for (const item of node.children || []) {
    if (item.tag === 'ul' || item.tag === 'ol') { out.push(...listItems(item, item.tag === 'ol')); continue; }
    if (item.tag !== 'li') {
      const text = inline([item]).trim();
      if (text) out.push(`${ordered ? `${n++}.` : '-'} ${text.replace(/\n+/g, ' ')}`);
      continue;
    }
    const own = (item.children || []).filter((child) => child.tag !== 'ul' && child.tag !== 'ol');
    const text = inline(own).trim().replace(/\n+/g, ' ');
    // A task keeps its box: ticked when the box (or the item) says so.
    const box = own.find((child) => child.tag === 'input' && /checkbox/i.test(child.attrs?.type || ''));
    if (box || item.attrs?.['data-task']) {
      const done = box ? 'checked' in (box.attrs || {}) : item.attrs['data-task'] === 'done';
      out.push(`- [${done ? 'x' : ' '}] ${text}`);
      continue;
    }
    if (text) out.push(`${ordered ? `${n++}.` : '-'} ${text}`);
    // The renderer has one list level: nested items follow their parent on the same level.
    for (const child of item.children || []) if (child.tag === 'ul' || child.tag === 'ol') out.push(...listItems(child, child.tag === 'ol'));
  }
  return out;
}

function cell(node) {
  return inline(node.children).replace(/\n+/g, ' ').replace(/\|/g, '/').trim() || ' ';
}

function tableRows(node) {
  const rows = [];
  const walk = (current) => {
    for (const child of current.children || []) {
      if (child.tag === 'tr') rows.push(child);
      else if (['thead', 'tbody', 'tfoot'].includes(child.tag)) walk(child);
    }
  };
  walk(node);
  if (!rows.length) return [];
  const cells = rows.map((row) => (row.children || []).filter((child) => child.tag === 'td' || child.tag === 'th'));
  const width = Math.max(1, ...cells.map((row) => row.length));
  const line = (row) => `| ${Array.from({ length: width }, (_, at) => (row[at] ? cell(row[at]) : ' ')).join(' | ')} |`;
  return [line(cells[0]), `| ${Array.from({ length: width }, () => '---').join(' | ')} |`, ...cells.slice(1).map(line)];
}

function blocks(nodes, out) {
  let loose = [];
  const flushLoose = () => {
    const text = inline(loose);
    loose = [];
    const body = lines(text);
    if (body.some((line) => line.trim())) out.push(body.join('\n'));
  };
  for (const node of nodes || []) {
    if (node.tag === '#text' || !BLOCK.has(node.tag)) { loose.push(node); continue; }
    flushLoose();
    const tag = node.tag;
    // What the editor draws from the text (a diagram or an equation under its source) is not text itself.
    if (node.attrs?.['data-preview'] !== undefined) continue;
    if (tag === 'div' && node.attrs?.['data-bookmark']) {
      const field = (name) => String(node.attrs[name] || '').replace(/[|\]\n\r]+/g, ' ').replace(/\s+/g, ' ').trim();
      const parts = [field('data-bookmark'), field('data-title'), field('data-desc'), field('data-image')];
      while (parts.length > 1 && !parts[parts.length - 1]) parts.pop();
      out.push(`[[bookmark:${parts.join(' | ')}]]`);
      continue;
    }
    if (tag === 'div' && node.attrs?.['data-button-block'] !== undefined) {
      // A button block: the label line, the content it puts in, the closing marker.
      const labelNode = (node.children || []).find((child) => child.attrs?.['data-button-label'] !== undefined);
      const label = labelNode ? textOf(labelNode).replace(/[\]\n]+/g, ' ').trim() : '';
      const inner = [];
      blocks((node.children || []).filter((child) => child !== labelNode), inner);
      out.push([`[[button:${label || 'Button'}]]`, ...inner, '[[/button]]'].join('\n\n'));
      continue;
    }
    if (/^h[1-6]$/.test(tag)) {
      const text = inline(node.children).replace(/\n+/g, ' ').trim();
      if (text) out.push(`${'#'.repeat(Math.min(6, Number(tag[1])))} ${text}`);
    } else if (tag === 'ul' || tag === 'ol') {
      const items = listItems(node, tag === 'ol');
      if (items.length) out.push(items.join('\n'));
    } else if (tag === 'blockquote') {
      const inner = [];
      blocks(node.children, inner);
      const text = inner.join('\n').split('\n').filter((line) => line.trim());
      if (text.length) out.push(text.map((line) => `> ${line.replace(/^>\s?/, '')}`).join('\n'));
    } else if (tag === 'details') {
      // A toggle: its title line, what is inside, and the closing marker (markdown.js reads them back).
      const summary = (node.children || []).find((child) => child.tag === 'summary');
      const title = summary ? inline(summary.children).replace(/\n+/g, ' ').trim() : '';
      const inner = [];
      blocks((node.children || []).filter((child) => child !== summary), inner);
      const heading = /^[1-3]$/.test(String(node.attrs?.['data-heading'] || '')) ? `:h${node.attrs['data-heading']}` : '';
      out.push([`[[toggle${heading}]] ${title}`.trimEnd(), ...inner, '[[/toggle]]'].join('\n\n'));
    } else if (tag === 'div' && node.attrs?.['data-columns'] !== undefined) {
      const columns = (node.children || []).filter((child) => child.tag === 'div').map((child) => { const inner = []; blocks(child.children, inner); return inner.join('\n\n'); });
      if (columns.length) out.push(['[[columns]]', columns.join('\n\n[[column]]\n\n'), '[[/columns]]'].filter((part) => part !== '').join('\n\n'));
    } else if (tag === 'div' && /^[A-Za-z0-9_-]+$/.test(String(node.attrs?.['data-synced'] || ''))) {
      const inner = [];
      blocks(node.children, inner);
      out.push([`[[synced:${node.attrs['data-synced']}]]`, ...inner, '[[/synced]]'].join('\n\n'));
    } else if (tag === 'div' && node.attrs?.['data-panel']) {
      const kind = String(node.attrs['data-panel']).toUpperCase();
      const inner = [];
      blocks(node.children, inner);
      const text = inner.join('\n').split('\n').filter((line) => line.trim());
      out.push([`> [!${kind}] ${text[0] || ''}`.trimEnd(), ...text.slice(1).map((line) => `> ${line}`)].join('\n'));
    } else if (tag === 'pre') {
      const lang = /^[\w#+-]{1,20}$/.test(String(node.attrs?.['data-lang'] || '')) ? node.attrs['data-lang'] : '';
      out.push(`\`\`\`${lang}\n${textOf(node).replace(/\n$/, '')}\n\`\`\``);
    } else if (tag === 'hr') {
      out.push('---');
    } else if (tag === 'table') {
      const rows = tableRows(node);
      if (rows.length) out.push(rows.join('\n'));
    } else if (hasBlocks(node)) {
      blocks(node.children, out);
    } else {
      const body = lines(inline(node.children));
      if (body.some((line) => line.trim())) out.push(body.join('\n'));
    }
  }
  flushLoose();
}

/** The editor's HTML as Markdown. Blocks are separated by one blank line. */
export function htmlToMarkdown(html) {
  return nodesToMarkdown(parseHtml(html).children);
}

/** Nodes parseHtml() made (perhaps trimmed first, as the web clipper does) as Markdown. */
export function nodesToMarkdown(nodes) {
  const out = [];
  blocks(nodes, out);
  return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}
