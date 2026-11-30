// Rich text of a block: a small, fixed subset of inline HTML (what contenteditable produces, cleaned).
//
//   <b> <i> <u> <s> <code>           bold, italic, underline, strikethrough, inline code
//   <a href="…">                      link (http, https, mailto, or page:<id> for a page)
//   <span data-color="red">           text colour   (COLORS)
//   <span data-bg="red">              background colour
//   <span class="mention" data-page="id" | data-date="2026-11-30" [data-remind="1h"] | data-user="id" contenteditable="false">…</span>
//     (data-date may also be "today" or "now": a date that is always the current one)
//   <span class="eq" data-tex="…" contenteditable="false">…</span>   inline equation
//   <br>
//
// Everything here is pure string work (no DOM), so the same code runs in the app, the popups and Node tests.

export const COLORS = ['default', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];

const ENTITY = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ENTITY[c]);
export const escapeAttr = escapeHtml;

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export function decodeEntities(text) {
  return String(text ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (match, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
    }
    return NAMED[name.toLowerCase()] ?? match;
  });
}

const TAG_ALIAS = { strong: 'b', em: 'i', strike: 's', del: 's', ins: 'u', kbd: 'code', tt: 'code', samp: 'code', mark: 'span' };
const SIMPLE = new Set(['b', 'i', 'u', 's', 'code']);

/** The value of one attribute in a tag's attribute text. */
function attr(text, name) {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(text ?? '');
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3] ?? '') : null;
}

export function safeHref(href) {
  const value = String(href ?? '').trim();
  if (/^(https?:|mailto:|tel:|page:|#)/i.test(value)) return value;
  if (/^www\./i.test(value)) return `https://${value}`;
  if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(value)) return `https://${value}`;
  return '';
}

/** The colour a style attribute names (pasted HTML from other editors), as one of COLORS. */
function colorFromStyle(style, property) {
  const value = new RegExp(`${property}\\s*:\\s*([^;]+)`, 'i').exec(style ?? '')?.[1]?.trim().toLowerCase();
  if (!value) return null;
  if (COLORS.includes(value)) return value;
  const named = { grey: 'gray', crimson: 'red', tomato: 'red', gold: 'yellow', navy: 'blue', teal: 'green', violet: 'purple', magenta: 'pink', hotpink: 'pink', chocolate: 'brown', sienna: 'brown' };
  return named[value] ?? null;
}

/**
 * Cleans inline HTML down to the subset above: unknown tags go (their text stays), attributes are
 * limited, links are made safe, tags are balanced. Block tags (p, div, li …) become line breaks.
 */
export function sanitizeInline(html) {
  const source = String(html ?? '');
  const out = [];
  const stack = [];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*?)(\/?)>|<!--[\s\S]*?-->|([^<]+)|(<)/g;
  let match;
  let skipDepth = 0;
  const open = (tag, html) => { stack.push(tag); out.push(html); };
  const close = (tag) => {
    const index = stack.lastIndexOf(tag);
    if (index < 0) return;
    // Close what was opened inside it first.
    for (let i = stack.length - 1; i >= index; i--) out.push(`</${stack[i] === 'mention' || stack[i] === 'eq' || stack[i] === 'color' ? 'span' : stack[i]}>`);
    const reopen = stack.slice(index + 1);
    stack.length = index;
    for (const tagName of reopen) if (SIMPLE.has(tagName)) open(tagName, `<${tagName}>`);
  };
  while ((match = re.exec(source))) {
    const [, slash, rawName, rest, selfClose, text, lone] = match;
    if (text != null) { if (!skipDepth) out.push(escapeHtml(decodeEntities(text))); continue; }
    if (lone) { if (!skipDepth) out.push('&lt;'); continue; }
    if (!rawName) continue; // comment
    let name = rawName.toLowerCase();
    if (name === 'script' || name === 'style' || name === 'head' || name === 'title') {
      skipDepth += slash ? -1 : selfClose ? 0 : 1;
      skipDepth = Math.max(0, skipDepth);
      continue;
    }
    if (skipDepth) continue;
    name = TAG_ALIAS[name] ?? name;
    if (name === 'br') { out.push('<br>'); continue; }
    if (/^(p|div|li|h[1-6]|tr|blockquote|pre)$/.test(name)) {
      if (slash && out.length && out[out.length - 1] !== '<br>') out.push('<br>');
      continue;
    }
    if (SIMPLE.has(name)) {
      if (slash) close(name);
      else if (!selfClose) open(name, `<${name}>`);
      continue;
    }
    if (name === 'a') {
      if (slash) { close('a'); continue; }
      const href = safeHref(attr(rest, 'href'));
      if (href) open('a', `<a href="${escapeAttr(href)}">`);
      else stack.push('drop-a');
      continue;
    }
    if (name === 'span') {
      if (slash) {
        // Closes the innermost span-like element.
        const index = Math.max(stack.lastIndexOf('mention'), stack.lastIndexOf('eq'), stack.lastIndexOf('color'), stack.lastIndexOf('drop-span'));
        if (index >= 0) {
          const tag = stack[index];
          if (tag === 'drop-span') stack.splice(index, 1);
          else close(tag);
        }
        continue;
      }
      const cls = attr(rest, 'class') ?? '';
      const page = attr(rest, 'data-page');
      const date = attr(rest, 'data-date');
      const user = attr(rest, 'data-user');
      const tex = attr(rest, 'data-tex');
      if (/\bmention\b/.test(cls) && (page || date || user)) {
        const remind = date ? attr(rest, 'data-remind') : null;
        const data = page ? `data-page="${escapeAttr(page)}"` : date ? `data-date="${escapeAttr(date)}"${remind && /^[\w]+$/.test(remind) ? ` data-remind="${escapeAttr(remind)}"` : ''}` : `data-user="${escapeAttr(user)}"`;
        open('mention', `<span class="mention" ${data} contenteditable="false">`);
        continue;
      }
      if (/\beq\b/.test(cls) && tex != null) {
        open('eq', `<span class="eq" data-tex="${escapeAttr(tex)}" contenteditable="false">`);
        continue;
      }
      const style = attr(rest, 'style');
      const color = attr(rest, 'data-color') ?? colorFromStyle(style, '(?<!-)color');
      const bg = attr(rest, 'data-bg') ?? colorFromStyle(style, 'background(?:-color)?');
      const parts = [];
      if (color && COLORS.includes(color) && color !== 'default') parts.push(`data-color="${color}"`);
      if (bg && COLORS.includes(bg) && bg !== 'default') parts.push(`data-bg="${bg}"`);
      const weight = /font-weight\s*:\s*(bold|[6-9]00)/i.test(style ?? '');
      const italic = /font-style\s*:\s*italic/i.test(style ?? '');
      if (parts.length) open('color', `<span ${parts.join(' ')}>`);
      else stack.push('drop-span');
      if (weight) open('b', '<b>');
      if (italic) open('i', '<i>');
      continue;
    }
    if (name === 'img' && !slash) {
      const alt = attr(rest, 'alt');
      if (alt) out.push(escapeHtml(alt));
      continue;
    }
    // Any other tag: dropped, its text stays.
  }
  for (let i = stack.length - 1; i >= 0; i--) {
    const tag = stack[i];
    if (tag.startsWith('drop-')) continue;
    out.push(`</${tag === 'mention' || tag === 'eq' || tag === 'color' ? 'span' : tag}>`);
  }
  let html2 = out.join('');
  // Empty wrappers and a trailing break (contenteditable leaves one) go.
  for (let i = 0; i < 3; i++) html2 = html2.replace(/<(b|i|u|s|code)><\/\1>/g, '').replace(/<span data-(?:color|bg)="[a-z]+"(?: data-bg="[a-z]+")?><\/span>/g, '').replace(/<a href="[^"]*"><\/a>/g, '');
  return html2.replace(/(<br>)+$/, '');
}

/** Plain text of rich text (mentions keep their visible text, equations their TeX). */
export function plainText(html) {
  return decodeEntities(String(html ?? '')
    .replace(/<span class="eq" data-tex="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, (m, tex) => escapeHtml(decodeEntities(tex)))
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ''));
}

/** Rich text from plain text (line breaks kept). */
export const fromPlain = (text) => escapeHtml(String(text ?? '')).replace(/\r?\n/g, '<br>');

export const isEmptyRich = (html) => !plainText(html).replace(/[\s​]/g, '').length && !/data-(page|date|user|tex)=/.test(html ?? '');

// ───────────────────────── Markdown (inline)

/** Inline Markdown of rich text. `pageTitle(id)` names linked pages. */
export function inlineToMarkdown(html, { pageTitle = (id) => id, userName = (id) => id, pageLink = (id) => `#${id}` } = {}) {
  let text = String(html ?? '');
  text = text.replace(/<span class="eq" data-tex="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, (m, tex) => `$${decodeEntities(tex)}$`);
  text = text.replace(/<span class="mention" data-page="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, (m, id) => `[${escapeMd(pageTitle(decodeEntities(id)))}](${pageLink(decodeEntities(id))})`);
  text = text.replace(/<span class="mention" data-date="([^"]*)"[^>]*>([\s\S]*?)<\/span>/g, (m, date) => `@${decodeEntities(date)}`);
  text = text.replace(/<span class="mention" data-user="([^"]*)"[^>]*>[\s\S]*?<\/span>/g, (m, id) => `@${userName(decodeEntities(id))}`);
  text = text.replace(/<code>([\s\S]*?)<\/code>/g, (m, inner) => `\`${decodeEntities(inner.replace(/<[^>]+>/g, ''))}\``);
  text = text.replace(/<a href="page:([^"]*)">([\s\S]*?)<\/a>/g, (m, id, inner) => `[${inner}](${pageLink(decodeEntities(id))})`);
  text = text.replace(/<a href="([^"]*)">([\s\S]*?)<\/a>/g, (m, href, inner) => `[${inner}](${decodeEntities(href)})`);
  text = text.replace(/<b>([\s\S]*?)<\/b>/g, '**$1**').replace(/<i>([\s\S]*?)<\/i>/g, '*$1*').replace(/<s>([\s\S]*?)<\/s>/g, '~~$1~~').replace(/<u>([\s\S]*?)<\/u>/g, '<u>$1</u>');
  text = text.replace(/<br>/g, '  \n').replace(/<span[^>]*>/g, '').replace(/<\/span>/g, '');
  // Text outside markup: decode entities; markup characters a reader would take as Markdown stay as typed.
  return decodeEntities(text.replace(/<(?!\/?u>)[^>]+>/g, ''));
}

const escapeMd = (text) => String(text ?? '').replace(/([\[\]])/g, '\\$1');

/** Rich text from inline Markdown (the subset inlineToMarkdown writes, plus __bold__ and _italic_). */
export function markdownInline(md) {
  const source = String(md ?? '');
  const codes = [];
  let text = source.replace(/`([^`]+)`/g, (m, code) => { codes.push(code); return `\u0000${codes.length - 1}\u0000`; });
  const maths = [];
  text = text.replace(/(^|[^\\$])\$([^$\n]+?)\$(?!\d)/g, (m, before, tex) => { maths.push(tex); return `${before}\u0001${maths.length - 1}\u0001`; });
  text = escapeHtml(text.replace(/\\([\\`*_{}\[\]()#+\-.!~|>$])/g, (m, c) => `\u0002${c.charCodeAt(0)}\u0002`));
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (m, alt) => alt);
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (m, label, href) => {
    const safe = safeHref(decodeEntities(href));
    return safe ? `<a href="${escapeAttr(safe)}">${label}</a>` : label;
  });
  text = text.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (m, before, url) => `${before}<a href="${escapeAttr(decodeEntities(url))}">${url}</a>`);
  text = text.replace(/\*\*([^*]+?)\*\*|__([^_]+?)__/g, (m, a, b) => `<b>${a ?? b}</b>`);
  text = text.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\*)|(^|[^_\w])_([^_\s][^_]*?)_(?![_\w])/g, (m, b1, a, b2, b) => `${b1 ?? b2}<i>${a ?? b}</i>`);
  text = text.replace(/~~([^~]+?)~~/g, '<s>$1</s>');
  text = text.replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g, '<u>$1</u>');
  text = text.replace(/ {2,}\n|\\\n/g, '<br>').replace(/\n/g, '<br>');
  text = text.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code>${escapeHtml(codes[Number(i)])}</code>`);
  text = text.replace(/\u0001(\d+)\u0001/g, (m, i) => `<span class="eq" data-tex="${escapeAttr(maths[Number(i)])}" contenteditable="false">${escapeHtml(maths[Number(i)])}</span>`);
  text = text.replace(/\u0002(\d+)\u0002/g, (m, c) => escapeHtml(String.fromCharCode(Number(c))));
  return sanitizeInline(text);
}

// ───────────────────────── editing helpers (string level)

/** Rich text with every occurrence of `query` (plain text, case-insensitive) wrapped in <mark> — for search results only. */
export function highlight(text, query) {
  const plain = escapeHtml(text);
  const q = String(query ?? '').trim();
  if (!q) return plain;
  const re = new RegExp(escapeHtml(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  return plain.replace(re, (m) => `<mark>${m}</mark>`);
}

/** The pages a rich text mentions or links to. */
export function linkedPages(html) {
  const ids = new Set();
  for (const match of String(html ?? '').matchAll(/data-page="([^"]+)"|href="page:([^"]+)"/g)) ids.add(decodeEntities(match[1] ?? match[2]));
  return [...ids];
}

/** Counts words the way editors do: CJK characters one by one, other scripts by spaces. */
export function countWords(text) {
  const value = String(text ?? '');
  const cjk = (value.match(/[぀-ヿ㐀-鿿가-힯]/g) ?? []).length;
  const hangulWords = (value.match(/[가-힯]+/g) ?? []).length;
  const others = value.replace(/[぀-ヿ㐀-鿿가-힯]+/g, ' ').split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  // Korean is written with spaces between words: count words, not syllables.
  return others + hangulWords + (cjk - (value.match(/[가-힯]/g) ?? []).length);
}
