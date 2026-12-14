// HTML → Markdown for pasting from web pages and other programs (Shift+paste keeps plain text).
// Works on a parsed DOM (DOMParser in the page; the tests pass a small tree of the same shape).

const BLOCK = new Set(['address', 'article', 'aside', 'div', 'dl', 'fieldset', 'figure', 'footer', 'form', 'header', 'main', 'nav', 'p', 'section']);

/** Markdown for an HTML string (null when it has nothing worth converting). */
export function htmlToMarkdown(html, parse = (s) => new DOMParser().parseFromString(s, 'text/html')) {
  const doc = parse(String(html));
  const body = doc.body ?? doc;
  const out = block(body, { list: [] }).replace(/\n{3,}/g, '\n\n').trim();
  return out || null;
}

const esc = (s) => s.replace(/([\\`*_[\]#|])/g, '\\$1');
const squash = (s) => s.replace(/[ \t\r\n]+/g, ' ');

function inline(node) {
  let out = '';
  for (const child of node.childNodes ?? []) {
    if (child.nodeType === 3) { out += esc(squash(child.nodeValue ?? '')); continue; }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName.toLowerCase();
    const inner = () => inline(child);
    switch (tag) {
      case 'strong': case 'b': { const s = inner().trim(); out += s ? `**${s}**` : ''; break; }
      case 'em': case 'i': { const s = inner().trim(); out += s ? `*${s}*` : ''; break; }
      case 'del': case 's': case 'strike': { const s = inner().trim(); out += s ? `~~${s}~~` : ''; break; }
      case 'mark': { const s = inner().trim(); out += s ? `==${s}==` : ''; break; }
      case 'code': out += `\`${(child.textContent ?? '').replace(/`/g, '\\`')}\``; break;
      case 'br': out += '\n'; break;
      case 'img': { const src = child.getAttribute('src') ?? ''; if (src && !src.startsWith('data:')) out += `![${child.getAttribute('alt') ?? ''}](${src})`; break; }
      case 'a': {
        const href = child.getAttribute('href') ?? '';
        const text = inner().trim();
        out += href && !/^javascript:/i.test(href) ? `[${text || href}](${href.replace(/ /g, '%20')})` : text;
        break;
      }
      case 'sub': case 'sup': case 'u': out += `<${tag}>${inner()}</${tag}>`; break;
      case 'script': case 'style': break;
      default: out += inner();
    }
  }
  return out;
}

function block(node, ctx) {
  const parts = [];
  let line = '';
  const flushLine = () => { if (line.trim()) parts.push(line.trim()); line = ''; };
  for (const child of node.childNodes ?? []) {
    if (child.nodeType === 3) { line += esc(squash(child.nodeValue ?? '')); continue; }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) { flushLine(); parts.push(`${'#'.repeat(Number(tag[1]))} ${inline(child).trim()}`); continue; }
    if (tag === 'p' || BLOCK.has(tag)) { flushLine(); const s = block(child, ctx); if (s) parts.push(s); continue; }
    if (tag === 'hr') { flushLine(); parts.push('---'); continue; }
    if (tag === 'pre') {
      flushLine();
      const code = child.querySelector?.('code');
      const lang = /language-([\w-]+)/.exec(code?.getAttribute('class') ?? '')?.[1] ?? '';
      parts.push(`\`\`\`${lang}\n${(child.textContent ?? '').replace(/\n$/, '')}\n\`\`\``);
      continue;
    }
    if (tag === 'blockquote') { flushLine(); parts.push(block(child, ctx).split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')); continue; }
    if (tag === 'ul' || tag === 'ol') { flushLine(); parts.push(list(child, tag === 'ol', ctx.list.length)); continue; }
    if (tag === 'table') { flushLine(); parts.push(table(child)); continue; }
    if (tag === 'script' || tag === 'style' || tag === 'head' || tag === 'title' || tag === 'meta') continue;
    const wrapper = { childNodes: [child] };
    line += inline(wrapper);
  }
  flushLine();
  return parts.join('\n\n');
}

function list(node, ordered, depth) {
  const lines = [];
  let n = Number(node.getAttribute?.('start')) || 1;
  for (const li of node.childNodes ?? []) {
    if (li.nodeType !== 1 || li.tagName.toLowerCase() !== 'li') continue;
    const box = li.querySelector?.('input[type="checkbox"]');
    const marker = ordered ? `${n++}.` : '-';
    const task = box ? `[${box.hasAttribute('checked') ? 'x' : ' '}] ` : '';
    const nested = [];
    const own = { childNodes: [...li.childNodes].filter((c) => !(c.nodeType === 1 && ['ul', 'ol'].includes(c.tagName.toLowerCase()))) };
    for (const c of li.childNodes) if (c.nodeType === 1 && ['ul', 'ol'].includes(c.tagName.toLowerCase())) nested.push(list(c, c.tagName.toLowerCase() === 'ol', depth + 1));
    const text = block(own, { list: [] }).replace(/\n+/g, ' ').trim();
    lines.push(`${'\t'.repeat(depth)}${marker} ${task}${text}`);
    for (const sub of nested) lines.push(sub);
  }
  return lines.join('\n');
}

function table(node) {
  const rows = [...(node.querySelectorAll?.('tr') ?? [])].map((tr) => [...tr.children].map((cell) => inline(cell).replace(/\|/g, '\\|').replace(/\n/g, ' ').trim()));
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const fill = (r) => [...r, ...Array(width - r.length).fill('')];
  const [head, ...rest] = rows.map(fill);
  return [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rest.map((r) => `| ${r.join(' | ')} |`)].join('\n');
}
