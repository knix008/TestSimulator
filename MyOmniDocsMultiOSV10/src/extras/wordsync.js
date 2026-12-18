// The word processor's body as the co-editing text (crates/collab, wdoc.rs): each top-level block is a
// block of the shared text, marked with data-bid; a paragraph or heading is a run of atoms — one per
// character, picture, line break or field — each atom carrying the inline formatting around it, so two
// people typing in one paragraph keep both; a table or list is one opaque block (the later change wins).
import { escapeHtml } from '../ui/dom.js';

const TEXT_BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE']);
const BLOCK_INSIDE = 'p, h1, h2, h3, h4, h5, h6, table, ul, ol, div, blockquote, pre, figure, section, hr';
const ATOMIC = new Set(['IMG', 'BR', 'HR', 'SVG', 'INPUT', 'MATH', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME', 'OBJECT', 'WBR']);
const SEP = '\u0001';

/** The opening tag of an element, without data-bid (the order of attributes as written). */
function openTag(el) {
  const attrs = [...el.attributes].filter((a) => a.name !== 'data-bid').map((a) => ` ${a.name}="${escapeHtml(a.value)}"`).join('');
  return `<${el.tagName.toLowerCase()}${attrs}>`;
}

const isAtomic = (node) => ATOMIC.has(node.tagName) || node.isContentEditable === false || node.getAttribute('contenteditable') === 'false' || /\b(math|shape|tab|field|fn-ref|toc)\b/.test(node.className?.baseVal ?? node.className ?? '');

/** The atoms of a text block: "chain␁t<char>" or "chain␁h<html>". */
export function atomsOf(block) {
  const atoms = [];
  const walk = (node, chain) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) { for (const ch of child.data) atoms.push(`${chain}${SEP}t${ch}`); continue; }
      if (child.nodeType !== 1) continue;
      if (isAtomic(child)) {
        if (child.tagName === 'BR' && !child.nextSibling && child.parentNode === block) continue; // the placeholder of an empty line
        atoms.push(`${chain}${SEP}h${child.outerHTML.replace(/\sdata-bid="[^"]*"/g, '')}`);
      } else walk(child, chain + openTag(child));
    }
  };
  walk(block, '');
  return atoms;
}

const kindOf = (el) => (TEXT_BLOCKS.has(el.tagName) && !el.querySelector(BLOCK_INSIDE) ? 'text' : 'opaque');

/** The body as blocks for collab.wordLocal: [{ bid, attrs, atoms }]. */
export function localBlocks(body) {
  return [...body.children].map((el) => {
    const kind = kindOf(el);
    if (kind === 'text') return { bid: el.dataset.bid || null, attrs: { kind, open: openTag(el), close: `</${el.tagName.toLowerCase()}>`, html: '' }, atoms: atomsOf(el) };
    const copy = el.cloneNode(true);
    copy.removeAttribute('data-bid');
    for (const inner of copy.querySelectorAll('[data-bid]')) inner.removeAttribute('data-bid');
    return { bid: el.dataset.bid || null, attrs: { kind, open: '', close: '', html: copy.outerHTML }, atoms: [] };
  });
}

/** The HTML of atoms: the formatting chains opened and closed as they change. */
export function atomsHtml(atoms) {
  let html = '';
  let stack = [];
  for (const atom of atoms) {
    const at = atom.indexOf(SEP);
    const chain = atom.slice(0, at).match(/<[^>]+>/g) ?? [];
    let same = 0;
    while (same < stack.length && same < chain.length && stack[same] === chain[same]) same += 1;
    for (let i = stack.length - 1; i >= same; i -= 1) html += `</${/^<([\w-]+)/.exec(stack[i])[1]}>`;
    for (let i = same; i < chain.length; i += 1) html += chain[i];
    stack = chain;
    const kind = atom[at + 1];
    const content = atom.slice(at + 2);
    html += kind === 't' ? escapeHtml(content) : content;
  }
  for (let i = stack.length - 1; i >= 0; i -= 1) html += `</${/^<([\w-]+)/.exec(stack[i])[1]}>`;
  return html;
}

/** One block from the shared text as an element. */
export function blockElement(block) {
  const tpl = document.createElement('template');
  if (block.attrs.kind === 'text') {
    const inner = atomsHtml(block.atoms);
    tpl.innerHTML = `${block.attrs.open}${inner || '<br>'}${block.attrs.close}`;
  } else tpl.innerHTML = block.attrs.html;
  const el = tpl.content.firstElementChild ?? document.createElement('p');
  el.dataset.bid = block.bid;
  return el;
}

/** How many atoms come before (node, offset) inside `block` (the count atomsOf would make). */
export function atomOffset(block, node, offset) {
  let count = 0;
  let found = false;
  const walk = (parent) => {
    for (let i = 0; i < parent.childNodes.length && !found; i += 1) {
      if (parent === node && i === offset) { found = true; return; }
      const child = parent.childNodes[i];
      if (child === node && child.nodeType === 3) {
        count += Array.from(child.data.slice(0, offset)).length;
        found = true;
        return;
      }
      if (child.nodeType === 3) count += Array.from(child.data).length;
      else if (child.nodeType === 1) {
        if (isAtomic(child)) { if (child.contains(node)) { found = true; return; } if (!(child.tagName === 'BR' && !child.nextSibling && child.parentNode === block)) count += 1; } else walk(child);
      }
    }
    if (parent === node && offset >= parent.childNodes.length) found = true;
  };
  walk(block);
  return count;
}

/** The DOM place after `k` atoms of `block`: { node, offset }. */
export function placeAt(block, k) {
  let left = k;
  let place = null;
  const walk = (parent) => {
    for (let i = 0; i < parent.childNodes.length && !place; i += 1) {
      const child = parent.childNodes[i];
      if (child.nodeType === 3) {
        const chars = Array.from(child.data);
        if (left <= chars.length) { place = { node: child, offset: chars.slice(0, left).join('').length }; return; }
        left -= chars.length;
      } else if (child.nodeType === 1) {
        if (isAtomic(child)) {
          if (left === 0) { place = { node: parent, offset: i }; return; }
          left -= 1;
        } else walk(child);
      }
    }
  };
  walk(block);
  return place ?? { node: block, offset: block.childNodes.length };
}

/** The block (a direct child of body) that holds `node`. */
export function blockOf(body, node) {
  let el = node?.nodeType === 1 ? node : node?.parentElement;
  while (el && el.parentElement !== body) el = el.parentElement;
  return el && el.parentElement === body ? el : null;
}
