// A chapter's DOM written out as strict XHTML (EPUB, HTML) or as the HTML of a
// MOBI book, whose links are byte positions that are only known at the end.
import { escapeHtml } from '../ebook/html.js';
import { resourceIndex } from './model.js';

const KEPT = new Set([
  'a', 'abbr', 'address', 'article', 'aside', 'b', 'bdi', 'bdo', 'blockquote', 'br', 'caption', 'cite', 'code', 'col',
  'colgroup', 'dd', 'del', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4',
  'h5', 'h6', 'header', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q', 'rp', 'rt', 'ruby', 's',
  'samp', 'section', 'small', 'span', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time',
  'tr', 'u', 'ul', 'var',
]);
const VOID = new Set(['br', 'hr', 'img', 'col']);
// The HTML of a MOBI 6 book is older than these.
const MOBI_TAGS = {
  article: 'div', aside: 'div', section: 'div', figure: 'div', figcaption: 'p', header: 'div', footer: 'div', address: 'div',
  del: 's', ins: 'u', time: '', mark: '', bdi: '', bdo: '', abbr: '', q: '', ruby: '', rt: '', rp: '', var: 'i', dfn: 'i', cite: 'i',
  kbd: 'code', samp: 'code', caption: 'p', col: '', colgroup: '', tbody: '', thead: '', tfoot: '',
};

const OPENING = /^<(?!a\b)[a-z][a-z0-9]*>$/;

/** XML 1.0 has no room for most control characters, escaped or not. */
export function escapeXml(s) {
  // eslint-disable-next-line no-control-regex
  return escapeHtml(String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, ''));
}

/** Ids of one chapter → unique, valid XML names. */
export function idMapper(prefix = '') {
  const names = new Map();
  const used = new Set();
  return (id) => {
    if (names.has(id)) return names.get(id);
    let base = prefix + String(id).replace(/[^\p{L}\p{N}_.-]/gu, '_');
    if (!/^[\p{L}_]/u.test(base)) base = `i${base}`;
    let name = base;
    for (let n = 2; used.has(name); n += 1) name = `${base}-${n}`;
    used.add(name);
    names.set(id, name);
    return name;
  };
}

const attr = (name, value) => ` ${name}="${escapeXml(value)}"`;

function keptAttributes(el, tag) {
  let out = '';
  const get = (n) => el.getAttribute(n);
  if (get('title')) out += attr('title', get('title'));
  if (/^(ltr|rtl|auto)$/.test(get('dir') || '')) out += attr('dir', get('dir'));
  if (/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(get('lang') || '')) out += attr('lang', get('lang')) + attr('xml:lang', get('lang'));
  if (tag === 'td' || tag === 'th') {
    for (const n of ['colspan', 'rowspan']) if (/^[1-9]\d*$/.test(get(n) || '')) out += attr(n, get(n));
  }
  if (tag === 'ol') {
    if (/^-?\d+$/.test(get('start') || '')) out += attr('start', get('start'));
    if (/^[1aAiI]$/.test(get('type') || '')) out += attr('type', get('type'));
  }
  if (tag === 'li' && el.parentElement?.tagName === 'OL' && /^-?\d+$/.test(get('value') || '')) out += attr('value', get('value'));
  return out;
}

/**
 * @param {Element} root
 * @param {object} how
 *   - `id(id)`              the name an element's id is written as ('' = leave it out)
 *   - `href(section, anchor)` where an internal link goes ('' = plain text)
 *   - `src(n)`              attributes for picture n ('' = leave the picture out)
 *   - `mobi`                MOBI markup; ids and links become tokens
 * @returns {Array<string|{anchor:string}|{section:number,anchor:string}>}
 */
export function writeMarkup(root, { id, href, src, mobi = false }) {
  const out = [];
  const seen = new Set();
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) { out.push(escapeXml(child.data)); continue; }
      if (child.nodeType !== 1) continue;
      let tag = child.tagName.toLowerCase();
      if (tag === 'image') tag = 'img';
      if (!KEPT.has(tag)) tag = '';
      if (mobi && tag in MOBI_TAGS) tag = MOBI_TAGS[tag];

      let attrs = '';
      if (child.id && !seen.has(child.id)) {
        seen.add(child.id);
        if (mobi) {
          // A link lands on a byte: before the tags just opened, not inside a
          // heading, which would then be read without its own tag.
          let at = out.length;
          while (at > 0 && typeof out[at - 1] === 'string' && OPENING.test(out[at - 1])) at -= 1;
          out.splice(at, 0, { anchor: child.id });
        }
        else if (tag) attrs += attr('id', id(child.id));
        else out.push(`<span id="${escapeXml(id(child.id))}"></span>`);
      }
      if (tag === 'img') {
        const where = src(resourceIndex(child.getAttribute('src')));
        if (where) out.push(`<img${attrs}${where} alt="${escapeXml(child.getAttribute('alt') || '')}"/>`);
        continue;
      }
      if (!tag) { walk(child); continue; }
      if (tag === 'a') {
        const url = child.getAttribute('data-external');
        const section = child.hasAttribute('data-section') ? Number(child.getAttribute('data-section')) : NaN;
        if (url) attrs += attr('href', encodeURI(url).replace(/%25/g, '%'));
        else if (Number.isFinite(section)) {
          const anchor = child.getAttribute('data-anchor') || '';
          if (mobi) {
            out.push('<a filepos=', { section, anchor }, '>');
            walk(child);
            out.push('</a>');
            continue;
          }
          const to = href(section, anchor);
          if (to) attrs += attr('href', to);
        }
        // A bare <a id>, or a link that leads nowhere.
        if (!attrs) { walk(child); continue; }
      }
      if (!mobi) attrs += keptAttributes(child, tag);
      if (VOID.has(tag)) { out.push(`<${tag}${attrs}/>`); continue; }
      out.push(`<${tag}${attrs}>`);
      walk(child);
      out.push(`</${tag}>`);
    }
  };
  walk(root);
  return out;
}

/** The pictures a model really shows, each converted for the target: Map(n → { bytes, mime }). */
export function usedPictures(model) {
  const used = new Set();
  for (const c of model.chapters) {
    for (const img of c.root.querySelectorAll('img, image')) {
      const n = resourceIndex(img.getAttribute('src'));
      if (n >= 0) used.add(n);
    }
  }
  return used;
}

export const BOOK_CSS = `body { line-height: 1.6; }
p { margin: 0 0 0.6em; }
h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1em 0 0.6em; }
img { max-width: 100%; height: auto; }
figure { margin: 1em 0; text-align: center; }
figcaption { font-size: 0.86em; }
blockquote { margin: 0.8em 0 0.8em 0.5em; padding-left: 0.9em; border-left: 3px solid #bbb; }
pre { white-space: pre-wrap; font-size: 0.85em; padding: 0.6em; background: #f3f1ec; color: #1d1b18; }
table { border-collapse: collapse; margin: 0.8em 0; }
td, th { border: 1px solid #aaa; padding: 0.2em 0.5em; vertical-align: top; }
`;
