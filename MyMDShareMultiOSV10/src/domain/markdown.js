// Markdown → HTML for the reading view, hover previews, embeds, export, print and the shared site.
// CommonMark-style blocks and inlines with the GitHub extensions (tables, task lists, strike-through,
// autolinks, footnotes) and the knowledge-base extensions: [[wiki links]], ![[embeds]], #tags,
// ==highlights==, %%comments%%, > [!callouts], $math$, ^block-ids, front matter.
//
// Pure: everything outside the text (where a link goes, what an embed shows, how math and code look)
// comes through `options`, so the tests run it without a page.
import { splitFrontmatter } from './frontmatter.js';
import { parseTableSize, tableSizeHtml } from './tablesize.js';

export const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escapeAttr = escapeHtml;

/** A heading's text as an anchor id ("My Heading!" → "My-Heading"). */
export const slug = (text) => String(text).trim().replace(/[\s]+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '').replace(/-+/g, '-');

export const CALLOUT_TYPES = {
  note: 'note', abstract: 'abstract', summary: 'abstract', tldr: 'abstract', info: 'info', todo: 'todo', tip: 'tip', hint: 'tip', important: 'tip',
  success: 'success', check: 'success', done: 'success', question: 'question', help: 'question', faq: 'question', warning: 'warning', caution: 'warning',
  attention: 'warning', failure: 'failure', fail: 'failure', missing: 'failure', danger: 'danger', error: 'danger', bug: 'bug', example: 'example', quote: 'quote', cite: 'quote',
};

// ───────────────────────── HTML sanitising (HTML written in notes)

const ALLOWED_TAGS = new Set(['a', 'abbr', 'b', 'blockquote', 'br', 'center', 'cite', 'code', 'dd', 'del', 'details', 'div', 'dl', 'dt', 'em', 'font', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th',
  'thead', 'tr', 'u', 'ul', 'var', 'video', 'audio', 'source', 'figure', 'figcaption', 'iframe', 'svg', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'g', 'text', 'ellipse']);
const ALLOWED_ATTRS = new Set(['href', 'src', 'alt', 'title', 'width', 'height', 'align', 'colspan', 'rowspan', 'class', 'style', 'id', 'open', 'controls', 'color', 'size',
  'viewbox', 'd', 'fill', 'stroke', 'stroke-width', 'cx', 'cy', 'r', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'rx', 'ry', 'points', 'transform', 'xmlns', 'start', 'type', 'loading', 'frameborder', 'allowfullscreen']);
const safeUrl = (url) => !/^\s*(javascript|vbscript|data:(?!image\/))/i.test(String(url));

/** Keeps the harmless part of a piece of HTML: known tags and attributes, no scripts, handlers or script URLs. */
export function sanitizeHtml(html) {
  return String(html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|object|embed|form|input|button|textarea|select|link|meta|base)\b[\s\S]*?(<\/\1\s*>|$)/gi, '')
    .replace(/<\/?([a-zA-Z][\w-]*)([^>]*)>/g, (whole, name, attrs) => {
      const tag = name.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) return escapeHtml(whole);
      if (whole.startsWith('</')) return `</${tag}>`;
      const kept = [];
      attrs.replace(/([a-zA-Z_:][\w:.-]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g, (_, attr, value = '') => {
        const key = attr.toLowerCase();
        if (!ALLOWED_ATTRS.has(key)) return '';
        const v = value.replace(/^["']|["']$/g, '');
        if ((key === 'href' || key === 'src') && !safeUrl(v)) return '';
        if (key === 'style' && /expression|url\s*\(\s*['"]?\s*javascript/i.test(v)) return '';
        kept.push(value ? `${key}="${escapeAttr(v)}"` : key);
        return '';
      });
      const self = /\/\s*$/.test(attrs) ? ' /' : '';
      return `<${tag}${kept.length ? ` ${kept.join(' ')}` : ''}${self}>`;
    });
}

// ───────────────────────── inline

/** Splits "target#heading|alias" of a wiki link. */
export function parseWikiTarget(inner) {
  const bar = inner.indexOf('|');
  const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
  const alias = bar >= 0 ? inner.slice(bar + 1).trim() : '';
  const hash = target.indexOf('#');
  const path = hash >= 0 ? target.slice(0, hash).trim() : target;
  const sub = hash >= 0 ? target.slice(hash + 1).trim() : '';
  return { path, sub, alias, block: sub.startsWith('^') ? sub.slice(1) : '', heading: sub && !sub.startsWith('^') ? sub : '' };
}

const TAG_RE = /(^|[\s(（,.;:!?'"“‘])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu;
const URL_RE = /\b(https?:\/\/[^\s<>()[\]]+[^\s<>()[\].,;:!?'"])/g;

class Inline {
  constructor(options, ctx) {
    this.o = options;
    this.ctx = ctx;
    this.slots = [];
  }

  stash(html) {
    this.slots.push(html);
    return `\u0000${this.slots.length - 1}\u0000`;
  }

  restore(text) {
    let out = text;
    for (let i = 0; i < 4 && out.includes('\u0000'); i++) out = out.replace(/\u0000(\d+)\u0000/g, (_, n) => this.slots[Number(n)]);
    return out;
  }

  link(href, label, { internal = false, title = '' } = {}) {
    if (internal) {
      const { path, sub, alias } = parseWikiTarget(href);
      const resolved = this.o.resolveLink?.(path, sub) ?? { path, exists: true };
      const text = label ?? (alias || (path ? (sub ? `${path} > ${sub.replace(/^\^/, '')}` : path) : sub.replace(/^\^/, '')));
      const cls = `internal-link${resolved.exists ? '' : ' is-unresolved'}`;
      return `<a class="${cls}" data-href="${escapeAttr(path + (sub ? `#${sub}` : ''))}" href="#" title="${escapeAttr(title || path)}">${label != null ? label : escapeHtml(text)}</a>`;
    }
    if (!safeUrl(href)) return label;
    const external = /^[a-z][a-z0-9+.-]*:/i.test(href);
    if (!external) {
      // A relative Markdown link to a note: an internal link (URL-encoded spaces).
      let target = href;
      try { target = decodeURI(href); } catch { /* keep */ }
      return this.link(target.replace(/\.md(#|$)/i, '$1'), label, { internal: true, title });
    }
    return `<a class="external-link" href="${escapeAttr(href)}" target="_blank" rel="noopener"${title ? ` title="${escapeAttr(title)}"` : ''}>${label}</a>`;
  }

  embed(inner) {
    const parsed = parseWikiTarget(inner);
    const html = this.o.embed?.(parsed, this.ctx) ?? null;
    if (html != null) return html;
    return `<span class="internal-embed is-unresolved" data-href="${escapeAttr(inner)}">${escapeHtml(inner)}</span>`;
  }

  image(src, alt) {
    const sizeMatch = /^(.*?)\|(\d+)(?:x(\d+))?$/.exec(alt);
    const text = sizeMatch ? sizeMatch[1] : alt;
    const size = sizeMatch ? ` width="${sizeMatch[2]}"${sizeMatch[3] ? ` height="${sizeMatch[3]}"` : ''}` : '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(src)) {
      let path = src;
      try { path = decodeURI(src); } catch { /* keep */ }
      const embedded = this.o.embed?.({ path, sub: '', alias: alt, heading: '', block: '' }, this.ctx);
      if (embedded != null) return embedded;
    }
    if (!safeUrl(src)) return escapeHtml(alt);
    return `<img src="${escapeAttr(src)}" alt="${escapeAttr(text)}"${size} loading="lazy">`;
  }

  render(text) {
    let s = String(text);
    // Escapes first: a backslash keeps the next punctuation mark literal.
    s = s.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, (_, c) => this.stash(escapeHtml(c)));
    // Code spans (any number of back-ticks).
    s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, ticks, code) => this.stash(`<code>${escapeHtml(code.replace(/^ (.*) $/, '$1'))}</code>`));
    // Comments vanish.
    s = s.replace(/%%[\s\S]*?%%/g, '');
    // Inline math.
    s = s.replace(/(^|[^\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (_, before, tex) => before + this.stash(this.o.math ? this.o.math(tex, false) : `<span class="math">${escapeHtml(tex)}</span>`));
    // Raw HTML (sanitised) is kept whole.
    s = s.replace(/<\/?[a-zA-Z][^<>]*>/g, (tag) => this.stash(sanitizeHtml(tag)));
    // Embeds and wiki links.
    s = s.replace(/!\[\[([^\]\n]+)\]\]/g, (_, inner) => this.stash(this.embed(inner)));
    s = s.replace(/\[\[([^\]\n]+)\]\]/g, (_, inner) => this.stash(this.link(inner, null, { internal: true })));
    // Footnote references and inline footnotes.
    s = s.replace(/\^\[([^\]]+)\]/g, (_, note) => {
      const n = this.ctx.footnotes.inline.push(note);
      const id = `fn-i${n}`;
      return this.stash(`<sup class="footnote-ref"><a href="#${id}" id="fnref-i${n}">[${this.ctx.footnotes.order.length + n}]</a></sup>`);
    });
    s = s.replace(/\[\^([^\]\s]+)\]/g, (whole, label) => {
      if (!this.ctx.footnotes.defs.has(label)) return whole;
      let index = this.ctx.footnotes.order.indexOf(label);
      if (index < 0) index = this.ctx.footnotes.order.push(label) - 1;
      return this.stash(`<sup class="footnote-ref"><a href="#fn-${escapeAttr(label)}" id="fnref-${escapeAttr(label)}">[${index + 1}]</a></sup>`);
    });
    // Images and links (Markdown).
    s = s.replace(/!\[([^\]]*)\]\(\s*<?([^)\s>]+(?:\s[^)"]+)?)>?(?:\s+"([^"]*)")?\s*\)/g, (_, alt, src) => this.stash(this.image(src.trim(), alt)));
    s = s.replace(/\[([^\]]+)\]\(\s*<?([^)\s>]*(?:\s[^)"]+)?)>?(?:\s+"([^"]*)")?\s*\)/g, (_, label, href, title) => this.stash(this.link(href.trim(), this.renderNested(label), { title })));
    s = s.replace(/<((?:https?|mailto):[^>\s]+)>/g, (_, url) => this.stash(this.link(url, escapeHtml(url))));
    s = s.replace(URL_RE, (url) => this.stash(this.link(url, escapeHtml(url))));
    // Plain text from here on: escape, then the emphasis family.
    s = escapeHtml(s).replace(/&amp;(#?\w+;)/g, '&$1');
    s = s.replace(/\u0000/g, '\u0000');
    s = this.emphasis(s);
    // Tags.
    s = s.replace(TAG_RE, (_, before, tag) => `${before}<a href="#" class="tag" data-tag="${escapeAttr(tag)}">#${tag}</a>`);
    // Hard line breaks.
    s = s.replace(/( {2,}|\\)\n/g, '<br>').replace(/\n/g, this.o.breaks === false ? '\n' : '<br>');
    return s;
  }

  renderNested(text) {
    const inner = new Inline(this.o, this.ctx);
    return inner.restore(inner.render(text));
  }

  emphasis(s) {
    let out = s;
    for (let pass = 0; pass < 3; pass++) {
      out = out
        .replace(/(\*\*\*|___)(?=\S)([\s\S]*?\S)\1/g, '<strong><em>$2</em></strong>')
        .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^\p{L}\p{N}_])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}_])/gu, '$1<strong>$2</strong>')
        .replace(/(^|[^*])\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/g, '$1<em>$2</em>')
        .replace(/(^|[^\p{L}\p{N}_])_(?=[^\s_])([\s\S]*?[^\s_])_(?![\p{L}\p{N}_])/gu, '$1<em>$2</em>')
        .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>')
        .replace(/==(?=\S)([\s\S]*?\S)==/g, '<mark>$1</mark>');
    }
    return out;
  }
}

/** Inline Markdown of one piece of text (table cells, headings in lists, the graph's labels). */
export function renderInline(text, options = {}, ctx = newContext()) {
  const inline = new Inline(options, ctx);
  return inline.restore(inline.render(text));
}

const newContext = (depth = 0) => ({ footnotes: { defs: new Map(), order: [], inline: [] }, headings: [], depth });

// ───────────────────────── blocks

const FENCE_RE = /^( {0,3})(`{3,}|~{3,})\s*([^`\s]*)\s*(.*)$/;
const HR_RE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const ATX_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const LIST_RE = /^( *)([-+*]|\d{1,9}[.)])( +|\t|$)(.*)$/;
export const TABLE_SEP_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const BLOCK_ID_RE = /\s\^([A-Za-z0-9-]+)\s*$/;
const FOOTDEF_RE = /^\[\^([^\]\s]+)\]:\s?(.*)$/;

const indentOf = (line) => {
  let n = 0;
  for (const c of line) {
    if (c === ' ') n += 1;
    else if (c === '\t') n += 4 - (n % 4);
    else break;
  }
  return n;
};
const stripIndent = (line, count) => {
  let n = 0;
  let i = 0;
  while (i < line.length && n < count && (line[i] === ' ' || line[i] === '\t')) {
    n += line[i] === '\t' ? 4 - (n % 4) : 1;
    i += 1;
  }
  return line.slice(i);
};

export function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cell = '';
  let code = false;
  let wiki = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '|') { cell += '|'; i++; continue; }
    if (c === '`') code = !code;
    if (c === '[' && s[i + 1] === '[') wiki++;
    if (c === ']' && s[i + 1] === ']' && wiki) wiki--;
    if (c === '|' && !code && !wiki) { cells.push(cell.trim()); cell = ''; continue; }
    cell += c;
  }
  cells.push(cell.trim());
  return cells;
}

class Blocks {
  constructor(options, ctx) {
    this.o = options;
    this.ctx = ctx;
  }

  inline(text) {
    return renderInline(text, this.o, this.ctx);
  }

  blockId(text) {
    const m = BLOCK_ID_RE.exec(text);
    return m ? { text: text.slice(0, m.index), id: m[1] } : { text, id: '' };
  }

  /** lines → HTML. `start` is the source line of lines[0] (data-line for scroll sync). */
  render(lines, start = 0) {
    const out = [];
    let i = 0;
    const n = lines.length;
    let para = [];
    let paraStart = 0;
    const flush = () => {
      if (!para.length) return;
      const { text, id } = this.blockId(para.join('\n'));
      out.push(`<p data-line="${start + paraStart}"${id ? ` id="^${escapeAttr(id)}"` : ''}>${this.inline(text)}</p>`);
      para = [];
    };
    while (i < n) {
      const line = lines[i];
      const at = start + i;
      if (!line.trim()) { flush(); i++; continue; }
      // Comment blocks.
      if (/^\s*%%/.test(line)) {
        flush();
        if (/%%.*%%\s*$/.test(line.trim().slice(2))) { i++; continue; }
        i++;
        while (i < n && !lines[i].includes('%%')) i++;
        i++;
        continue;
      }
      // Fenced code.
      const fence = FENCE_RE.exec(line);
      if (fence && !(fence[2][0] === '`' && fence[4].includes('`'))) {
        flush();
        const marker = fence[2];
        const lang = fence[3].toLowerCase();
        const body = [];
        i++;
        while (i < n && !new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`).test(lines[i])) body.push(stripIndent(lines[i++], fence[1].length));
        i++;
        out.push(this.code(body.join('\n'), lang, at));
        continue;
      }
      // Math block.
      if (/^\s*\$\$/.test(line)) {
        flush();
        const first = line.trim().slice(2);
        const body = [];
        if (first.endsWith('$$') && first.length >= 2) { body.push(first.slice(0, -2)); i++; }
        else {
          if (first) body.push(first);
          i++;
          while (i < n && !/\$\$\s*$/.test(lines[i])) body.push(lines[i++]);
          if (i < n) body.push(lines[i].replace(/\$\$\s*$/, ''));
          i++;
        }
        const tex = body.join('\n').trim();
        out.push(`<div class="math-block" data-line="${at}">${this.o.math ? this.o.math(tex, true) : escapeHtml(tex)}</div>`);
        continue;
      }
      // ATX heading.
      const atx = ATX_RE.exec(line);
      if (atx) {
        flush();
        const level = atx[1].length;
        const { text, id } = this.blockId(atx[2] ?? '');
        out.push(this.heading(level, text, at, id));
        i++;
        continue;
      }
      // Horizontal rule (before lists: "- - -").
      if (HR_RE.test(line) && !para.length) { out.push(`<hr data-line="${at}">`); i++; continue; }
      // Setext heading.
      if (para.length && /^ {0,3}(=+|-+)\s*$/.test(line)) {
        const level = line.trim()[0] === '=' ? 1 : 2;
        const text = para.join(' ');
        para = [];
        out.push(this.heading(level, text, start + paraStart, ''));
        i++;
        continue;
      }
      if (HR_RE.test(line)) { flush(); out.push(`<hr data-line="${at}">`); i++; continue; }
      // Block quote / callout.
      if (/^ {0,3}>/.test(line)) {
        flush();
        const body = [];
        while (i < n && /^ {0,3}>/.test(lines[i])) body.push(lines[i++].replace(/^ {0,3}> ?/, ''));
        out.push(this.quote(body, at));
        continue;
      }
      // Footnote definition.
      const foot = FOOTDEF_RE.exec(line);
      if (foot) {
        flush();
        const body = [foot[2]];
        i++;
        while (i < n && (/^( {2,}|\t)/.test(lines[i]) || (!lines[i].trim() && /^( {2,}|\t)/.test(lines[i + 1] ?? '')))) body.push(stripIndent(lines[i++], 4));
        this.ctx.footnotes.defs.set(foot[1], body.join('\n'));
        continue;
      }
      // Lists.
      const list = LIST_RE.exec(line);
      if (list && !(para.length && (list[4] === '' || (/\d/.test(list[2]) && list[2] !== '1.' && list[2] !== '1)')))) {
        flush();
        const consumed = this.list(lines, i, start, out);
        i = consumed;
        continue;
      }
      // A table's size line (tablesize.js) and other one-line HTML comments: not shown.
      if (/^\s*<!--.*-->\s*$/.test(line) && !para.length) { i++; continue; }
      // Table.
      if (line.includes('|') && i + 1 < n && TABLE_SEP_RE.test(lines[i + 1]) && lines[i + 1].includes('-')) {
        flush();
        const head = splitRow(line);
        const aligns = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : ''));
        i += 2;
        const rows = [];
        while (i < n && lines[i].trim() && lines[i].includes('|')) rows.push(splitRow(lines[i++]));
        const cell = (tag, text, k) => `<${tag}${aligns[k] ? ` style="text-align:${aligns[k]}"` : ''}>${this.inline(text ?? '')}</${tag}>`;
        const sizeLine = lines[at - start - 1] ?? null;
        const sized = tableSizeHtml(parseTableSize(sizeLine), head.length);
        out.push(`<div class="table-wrap" data-line="${at}"><table${sized.style}>${sized.colgroup}<thead><tr>${head.map((c, k) => cell('th', c, k)).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, k) => cell('td', r[k], k)).join('')}</tr>`).join('')}</tbody></table></div>`);
        continue;
      }
      // HTML block.
      if (/^ {0,3}<(\/?)(div|details|summary|table|p|pre|center|figure|iframe|video|audio|section|aside|svg|h[1-6]|ul|ol|dl|blockquote)\b/i.test(line) && !para.length) {
        const body = [];
        while (i < n && lines[i].trim()) body.push(lines[i++]);
        out.push(`<div class="html-block" data-line="${at}">${sanitizeHtml(body.join('\n'))}</div>`);
        continue;
      }
      // Indented code (not inside a paragraph).
      if (!para.length && indentOf(line) >= 4) {
        const body = [];
        while (i < n && (indentOf(lines[i]) >= 4 || !lines[i].trim())) body.push(stripIndent(lines[i++], 4));
        while (body.length && !body[body.length - 1].trim()) body.pop();
        out.push(this.code(body.join('\n'), '', at));
        continue;
      }
      if (!para.length) paraStart = i;
      para.push(line.replace(/^\s+/, ''));
      i++;
    }
    flush();
    return out.join('\n');
  }

  heading(level, text, line, id) {
    const plain = text.replace(/\[\[([^\]|]*\|)?([^\]]+)\]\]/g, '$2').replace(/[*_`=~]/g, '');
    let anchor = slug(plain) || `h-${line}`;
    while (this.ctx.headings.some((h) => h.anchor === anchor)) anchor += '-1';
    this.ctx.headings.push({ level, text: plain, anchor, line });
    const collapse = this.o.foldHeadings ? '<span class="heading-fold" aria-hidden="true"></span>' : '';
    return `<h${level} data-line="${line}" data-heading="${escapeAttr(plain)}" id="${escapeAttr(anchor)}"${id ? ` data-block="${escapeAttr(id)}"` : ''}>${collapse}${this.inline(text)}</h${level}>`;
  }

  code(body, lang, line) {
    if (this.o.codeBlock) {
      const special = this.o.codeBlock(lang, body, this.ctx);
      if (special != null) return `<div class="code-special" data-line="${line}" data-lang="${escapeAttr(lang)}">${special}</div>`;
    }
    const highlighted = this.o.highlight ? this.o.highlight(body, lang) : escapeHtml(body);
    return `<pre data-line="${line}" class="code-block${lang ? ` language-${escapeAttr(lang)}` : ''}"><button class="copy-code" type="button" data-copy-code>${this.o.copyLabel ?? 'Copy'}</button><code>${highlighted}</code></pre>`;
  }

  quote(body, line) {
    const m = /^\[!([\w-]+)\]([+-]?)\s*(.*)$/.exec(body[0] ?? '');
    if (m) {
      const raw = m[1].toLowerCase();
      const type = CALLOUT_TYPES[raw] ?? raw;
      const title = m[3] || raw.charAt(0).toUpperCase() + raw.slice(1);
      const fold = m[2];
      const inner = this.render(body.slice(1), line + 1);
      const iconHtml = this.o.calloutIcon?.(type) ?? '';
      const head = `<div class="callout-title">${iconHtml}<div class="callout-title-inner">${this.inline(title)}</div>${fold ? '<span class="callout-fold"></span>' : ''}</div>`;
      if (fold) return `<details class="callout" data-callout="${escapeAttr(type)}" data-line="${line}"${fold === '+' ? ' open' : ''}><summary>${head}</summary><div class="callout-content">${inner}</div></details>`;
      return `<div class="callout" data-callout="${escapeAttr(type)}" data-line="${line}">${head}${inner.trim() ? `<div class="callout-content">${inner}</div>` : ''}</div>`;
    }
    return `<blockquote data-line="${line}">${this.render(body, line)}</blockquote>`;
  }

  /** A list starting at lines[i]; returns the index after it. */
  list(lines, i, start, out) {
    const first = LIST_RE.exec(lines[i]);
    const base = indentOf(first[1]);
    const ordered = /\d/.test(first[2]);
    const items = [];
    let k = i;
    while (k < lines.length) {
      const line = lines[k];
      const m = LIST_RE.exec(line);
      if (m && indentOf(m[1]) === base && /\d/.test(m[2]) === ordered) {
        const contentIndent = base + m[2].length + Math.max(1, Math.min(4, m[3].length || 1));
        const item = { line: k, first: m[4], body: [], contentIndent, number: parseInt(m[2], 10) };
        items.push(item);
        k++;
        // Continuation lines: indented more than the marker, or lazy paragraph lines.
        while (k < lines.length) {
          const next = lines[k];
          if (!next.trim()) {
            const after = lines.slice(k + 1).find((l) => l.trim());
            if (after != null && indentOf(after) > base) { item.body.push(''); item.loose = true; k++; continue; }
            break;
          }
          const nm = LIST_RE.exec(next);
          if (nm && indentOf(nm[1]) <= base) break;
          if (indentOf(next) <= base && !nm && (HR_RE.test(next) || ATX_RE.test(next) || /^ {0,3}>/.test(next) || FENCE_RE.test(next))) break;
          item.body.push(indentOf(next) > base ? stripIndent(next, Math.min(contentIndent, indentOf(next))) : next.trim());
          k++;
        }
        continue;
      }
      break;
    }
    const tag = ordered ? 'ol' : 'ul';
    const startAttr = ordered && items[0].number !== 1 ? ` start="${items[0].number}"` : '';
    const html = items.map((item) => {
      const task = /^\[(.)\]\s+(.*)$/.exec(item.first) ?? (/^\[(.)\]$/.exec(item.first) ? [null, /^\[(.)\]$/.exec(item.first)[1], ''] : null);
      let text = task ? task[2] : item.first;
      const { text: clean, id } = this.blockId(text);
      text = clean;
      const nested = item.body.length ? this.render(item.body, start + item.line + 1) : '';
      const inner = item.loose ? `<p>${this.inline(text)}</p>` : this.inline(text);
      const attrs = `data-line="${start + item.line}"${id ? ` id="^${escapeAttr(id)}"` : ''}`;
      if (task) {
        const mark = task[1];
        const done = mark !== ' ';
        return `<li class="task-list-item${done ? ' is-checked' : ''}" data-task="${escapeAttr(mark)}" ${attrs}><input type="checkbox" class="task-list-item-checkbox" data-task-line="${start + item.line}"${done ? ' checked' : ''}>${inner}${nested}</li>`;
      }
      return `<li ${attrs}>${inner}${nested}</li>`;
    }).join('');
    out.push(`<${tag}${startAttr} data-line="${start + i}"${items.some((it) => /^\[.\]/.test(it.first)) ? ' class="contains-task-list"' : ''}>${html}</${tag}>`);
    return k;
  }

  footnotes() {
    const { defs, order, inline } = this.ctx.footnotes;
    if (!order.length && !inline.length) return '';
    const items = order.map((label) => `<li id="fn-${escapeAttr(label)}">${this.inline(defs.get(label) ?? '')} <a href="#fnref-${escapeAttr(label)}" class="footnote-backref">↩</a></li>`);
    inline.forEach((note, k) => items.push(`<li id="fn-i${k + 1}">${this.inline(note)} <a href="#fnref-i${k + 1}" class="footnote-backref">↩</a></li>`));
    return `<section class="footnotes"><hr><ol>${items.join('')}</ol></section>`;
  }
}

/**
 * Renders a note. options: resolveLink(path, sub) → { exists }, embed(parsed, ctx) → html | null,
 * math(tex, display) → html, highlight(code, lang) → html, codeBlock(lang, body, ctx) → html | null
 * (special blocks: query, mermaid), calloutIcon(type), showFrontmatter (properties table), depth.
 * Returns { html, headings, frontmatter }.
 */
export function renderMarkdown(text, options = {}) {
  const { frontmatter, body, bodyStart } = splitFrontmatter(String(text ?? '').replace(/\r\n?/g, '\n'));
  const ctx = newContext(options.depth ?? 0);
  const blocks = new Blocks(options, ctx);
  const lines = body.split('\n');
  // References usually come before their definitions: know every label first (the bodies are
  // filled in when the definitions are reached).
  let fence = '';
  for (const line of lines) {
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) { if (!fence) fence = open[1][0]; else if (open[1][0] === fence) fence = ''; continue; }
    const foot = !fence && FOOTDEF_RE.exec(line);
    if (foot && !ctx.footnotes.defs.has(foot[1])) ctx.footnotes.defs.set(foot[1], '');
  }
  let html = blocks.render(lines, bodyStart);
  html += blocks.footnotes();
  return { html, headings: ctx.headings, frontmatter };
}

/** Only the part of a note under one heading (embeds and links to "note#heading"), or one block (^id). */
export function sectionOf(text, sub) {
  const { body } = splitFrontmatter(String(text ?? '').replace(/\r\n?/g, '\n'));
  const lines = body.split('\n');
  if (!sub) return body;
  if (sub.startsWith('^')) {
    const id = sub.slice(1);
    const re = new RegExp(`\\s\\^${id.replace(/[-]/g, '\\-')}\\s*$`);
    const index = lines.findIndex((l) => re.test(l));
    if (index < 0) return null;
    // The paragraph or list item the id ends.
    let from = index;
    if (!LIST_RE.test(lines[index])) while (from > 0 && lines[from - 1].trim() && !ATX_RE.test(lines[from - 1])) from--;
    return lines.slice(from, index + 1).join('\n').replace(re, '');
  }
  const wanted = sub.split('#').pop().trim().toLowerCase();
  let level = 0;
  let from = -1;
  let inFence = false;
  for (let k = 0; k < lines.length; k++) {
    if (FENCE_RE.test(lines[k])) inFence = !inFence;
    if (inFence) continue;
    const m = ATX_RE.exec(lines[k]);
    if (!m) continue;
    if (from < 0 && (m[2] ?? '').trim().toLowerCase() === wanted) { from = k; level = m[1].length; continue; }
    if (from >= 0 && m[1].length <= level) return lines.slice(from, k).join('\n');
  }
  return from >= 0 ? lines.slice(from).join('\n') : null;
}

/** The note as plain text (search snippets, the published site's description, word count). */
export function plainText(text) {
  const { body } = splitFrontmatter(String(text ?? ''));
  return body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/%%[\s\S]*?%%/g, ' ')
    .replace(/!\[\[[^\]]*\]\]/g, ' ')
    .replace(/\[\[([^\]|]*\|)?([^\]]+)\]\]/g, '$2')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*>\s?(\[![^\]]+\][+-]?)?/gm, '')
    .replace(/^\s*([-*+]|\d+[.)])\s+(\[.\]\s+)?/gm, '')
    .replace(/[*_~=`]/g, '')
    .replace(/\s\^[A-Za-z0-9-]+$/gm, '');
}

/** Words (Latin words and runs of other letters count as one each, CJK syllables count per space-separated word) and characters. */
export function countWords(text) {
  const plain = plainText(text);
  const words = plain.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) ?? [];
  return { words: words.length, characters: plain.replace(/\s+/g, ' ').trim().length };
}
