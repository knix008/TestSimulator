// A chapter's markup as a list of plain blocks (headings, paragraphs, lists,
// quotes, tables, pictures). Markdown, plain text and FB2 are written from it:
// none of them can hold arbitrary HTML.
//
// Inline content is a list of { t: 'text', s } | { t: 'br' } |
// { t: 'img', src, alt } | { t: 'b'|'i'|'s'|'code'|'sub'|'sup', c } |
// { t: 'a', section, anchor, url, c }. Each block carries the element ids that
// led to it (`ids`), so a link can still find its target.

const BLOCKS = new Set([
  'address', 'article', 'aside', 'blockquote', 'body', 'dd', 'details', 'div', 'dl', 'dt', 'figcaption', 'figure',
  'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre',
  'section', 'summary', 'table', 'ul',
]);
const BLOCK_SELECTOR = [...BLOCKS].join(',');
const MARKS = {
  b: 'b', strong: 'b', i: 'i', em: 'i', cite: 'i', dfn: 'i', var: 'i', s: 's', del: 's', strike: 's',
  code: 'code', kbd: 'code', samp: 'code', tt: 'code', sub: 'sub', sup: 'sup',
};

export function plainText(inlines) {
  return (inlines || []).map((n) => {
    if (n.t === 'text') return n.s;
    if (n.t === 'br') return '\n';
    return n.c ? plainText(n.c) : '';
  }).join('');
}

const hasContent = (inlines) => (inlines || []).some((n) => n.t === 'img'
  || (n.t === 'text' && /\S/.test(n.s)) || (n.c && hasContent(n.c)));

// Spaces at the two ends of a block, and around a line break, are not text.
function trimInlines(list) {
  const walk = (nodes, state) => nodes.map((n) => {
    if (n.t === 'text') {
      const s = state.space ? n.s.replace(/^ +/, '') : n.s;
      if (s) state.space = / $/.test(s);
      return { ...n, s };
    }
    if (n.t === 'br') { state.space = true; return n; }
    if (n.t === 'img') { state.space = false; return n; }
    return { ...n, c: walk(n.c, state) };
  }).filter((n) => n.t !== 'text' || n.s);
  const out = walk(list, { space: true });
  while (out.length && out[out.length - 1].t === 'br') out.pop();
  const last = out[out.length - 1];
  if (last?.t === 'text') last.s = last.s.replace(/ +$/, '');
  return out;
}

export function toBlocks(root) {
  let pending = [];

  const inline = (node, out) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const s = child.data.replace(/[ \t\r\n\f]+/g, ' ');
        if (s) out.push({ t: 'text', s });
        continue;
      }
      if (child.nodeType !== 1) continue;
      const tag = child.tagName.toLowerCase();
      if (child.id) pending.push(child.id);
      if (tag === 'br') { out.push({ t: 'br' }); continue; }
      if (tag === 'img' || tag === 'image') {
        out.push({ t: 'img', src: child.getAttribute('src') || '', alt: (child.getAttribute('alt') || '').trim() });
        continue;
      }
      const c = [];
      inline(child, c);
      if (!c.length) continue;
      if (tag === 'a' && (child.hasAttribute('data-section') || child.hasAttribute('data-external'))) {
        out.push({
          t: 'a',
          url: child.getAttribute('data-external') || '',
          section: Number(child.getAttribute('data-section')),
          anchor: child.getAttribute('data-anchor') || '',
          c,
        });
      } else if (MARKS[tag]) out.push({ t: MARKS[tag], c });
      else if (BLOCKS.has(tag)) out.push({ t: 'text', s: ' ' }, ...c, { t: 'text', s: ' ' });
      else out.push(...c);
    }
    return out;
  };

  const push = (blocks, block) => {
    blocks.push({ ...block, ids: pending });
    pending = [];
  };
  const inlineOf = (node) => trimInlines(inline(node, []));

  const flow = (node, blocks) => {
    let run = [];
    const flush = () => {
      const c = trimInlines(run);
      run = [];
      if (!hasContent(c)) return;
      if (c.length === 1 && c[0].t === 'img') push(blocks, { type: 'img', src: c[0].src, alt: c[0].alt });
      else push(blocks, { type: 'p', c });
    };
    for (const child of node.childNodes) {
      if (child.nodeType !== 1) {
        if (child.nodeType === 3) inline({ childNodes: [child] }, run);
        continue;
      }
      const tag = child.tagName.toLowerCase();
      if (!BLOCKS.has(tag)) {
        if (child.querySelector(BLOCK_SELECTOR)) {       // <b><p>…</p></b>
          flush();
          if (child.id) pending.push(child.id);
          flow(child, blocks);
        } else {
          inline({ childNodes: [child] }, run);
        }
        continue;
      }
      flush();
      if (child.id) pending.push(child.id);
      if (/^h[1-6]$/.test(tag)) {
        const c = inlineOf(child);
        if (hasContent(c)) push(blocks, { type: 'h', level: Number(tag[1]), c });
      } else if (tag === 'hr') push(blocks, { type: 'hr' });
      else if (tag === 'pre') push(blocks, { type: 'pre', text: child.textContent.replace(/\r\n?/g, '\n').replace(/^\n|\n+$/g, '') });
      else if (tag === 'blockquote') {
        const inner = [];
        const ids = pending;
        pending = [];
        flow(child, inner);
        if (inner.length) { pending = [...ids, ...pending]; push(blocks, { type: 'quote', blocks: inner }); } else pending = [...ids, ...pending];
      } else if (tag === 'ul' || tag === 'ol') {
        const ids = pending;
        pending = [];
        let next = Number.parseInt(child.getAttribute('start') || '1', 10);
        if (!Number.isFinite(next)) next = 1;
        const items = [];
        for (const li of child.children) {
          const own = Number.parseInt(li.getAttribute('value') || '', 10);
          if (tag === 'ol' && Number.isFinite(own)) next = own;
          if (li.id) pending.push(li.id);
          const inner = [];
          flow(li, inner);
          items.push({ value: next, blocks: inner });
          next += 1;
        }
        pending = [...ids, ...pending];
        if (items.some((it) => it.blocks.length)) push(blocks, { type: 'list', ordered: tag === 'ol', items });
      } else if (tag === 'table') {
        const ids = pending;
        pending = [];
        const rows = [...child.querySelectorAll('tr')].filter((tr) => tr.closest('table') === child).map((tr) => (
          [...tr.children].map((cell) => ({
            head: cell.tagName.toLowerCase() === 'th',
            colspan: Number.parseInt(cell.getAttribute('colspan') || '1', 10) || 1,
            c: inlineOf(cell),
          }))
        )).filter((r) => r.length);
        pending = [...ids, ...pending];
        if (rows.length) push(blocks, { type: 'table', rows });
      } else if (child.classList.contains('fb2-empty')) push(blocks, { type: 'blank' });
      else if (tag === 'dt') {
        const c = inlineOf(child);
        if (hasContent(c)) push(blocks, { type: 'p', c: [{ t: 'b', c }] });
      } else flow(child, blocks);
    }
    flush();
  };

  const blocks = [];
  flow(root, blocks);
  // Ids after the last block still have to lead somewhere.
  if (pending.length && blocks.length) blocks[blocks.length - 1].ids.push(...pending);
  return blocks;
}
