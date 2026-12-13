// The editor's view of a note: which block every line belongs to (front matter, code, math, table,
// callout …) and each line as HTML spans. The syntax characters get class "mk": live preview hides them
// on lines the cursor is not on (CSS), so the text in the page always equals the note — the caret and
// the selection map to the note one to one. Pictures, embeds, math and check boxes are "widgets"
// (class "w", not editable, not counted as text) that show only where the syntax is hidden.
import { escapeHtml } from '../domain/markdown.js';
import { highlightCode } from '../domain/highlight.js';
import { TABLE_SIZE_RE } from '../domain/tablesize.js';

const FENCE = /^(\s{0,3})(`{3,}|~{3,})(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/**
 * Per line: { kind, region } and the regions that live preview draws as one widget:
 * [{ kind: 'frontmatter' | 'table' | 'math' | 'code' | 'callout', from, to, lang }].
 * kind of a line: 'frontmatter' | 'fence' | 'code' | 'math' | 'comment' | 'table' | null.
 */
export function blockStates(lines) {
  const states = lines.map(() => ({ kind: null, region: -1 }));
  const regions = [];
  let i = 0;
  const n = lines.length;
  if (n && /^---\s*$/.test(lines[0])) {
    let end = 1;
    while (end < n && !/^(---|\.\.\.)\s*$/.test(lines[end])) end++;
    if (end < n) {
      const r = regions.push({ kind: 'frontmatter', from: 0, to: end }) - 1;
      for (let k = 0; k <= end; k++) states[k] = { kind: 'frontmatter', region: r };
      i = end + 1;
    }
  }
  while (i < n) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence && !(fence[2][0] === '`' && fence[3].includes('`'))) {
      const lang = fence[3].trim().split(/\s+/)[0].toLowerCase();
      let end = i + 1;
      const close = new RegExp(`^\\s{0,3}${fence[2][0] === '`' ? '`' : '~'}{${fence[2].length},}\\s*$`);
      while (end < n && !close.test(lines[end])) end++;
      const last = Math.min(end, n - 1);
      const special = lang === 'mermaid' || lang === 'query' || lang === 'math';
      const r = special && end < n ? regions.push({ kind: 'code', from: i, to: last, lang }) - 1 : -1;
      states[i] = { kind: 'fence', region: r, lang, open: true };
      for (let k = i + 1; k < last || (k === last && end >= n); k++) states[k] = { kind: 'code', region: r, lang };
      if (end < n) states[end] = { kind: 'fence', region: r, lang, close: true };
      i = end + 1;
      continue;
    }
    if (/^\s*\$\$/.test(line)) {
      const single = line.trim().length > 2 && line.trim().slice(2).includes('$$');
      let end = i;
      if (!single) { end = i + 1; while (end < n && !/\$\$\s*$/.test(lines[end])) end++; }
      if (end < n) {
        const r = regions.push({ kind: 'math', from: i, to: end }) - 1;
        for (let k = i; k <= end; k++) states[k] = { kind: 'math', region: r };
        i = end + 1;
        continue;
      }
    }
    if (/^\s*%%\s*$/.test(line) || (/^\s*%%/.test(line) && !line.trim().slice(2).includes('%%'))) {
      let end = i + 1;
      while (end < n && !lines[end].includes('%%')) end++;
      for (let k = i; k <= Math.min(end, n - 1); k++) states[k] = { kind: 'comment', region: -1 };
      i = end + 1;
      continue;
    }
    if (line.includes('|') && i + 1 < n && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      let end = i + 2;
      while (end < n && lines[end].trim() && lines[end].includes('|')) end++;
      // A size line right above (tablesize.js) belongs to the table.
      const sized = i > 0 && states[i - 1]?.kind == null && states[i - 1]?.region === -1 && TABLE_SIZE_RE.test(lines[i - 1]);
      const r = regions.push({ kind: 'table', from: sized ? i - 1 : i, to: end - 1, sized }) - 1;
      for (let k = sized ? i - 1 : i; k < end; k++) states[k] = { kind: 'table', region: r };
      i = end;
      continue;
    }
    if (/^\s{0,3}>\s?\[![\w-]+\]/.test(line)) {
      let end = i + 1;
      while (end < n && /^\s{0,3}>/.test(lines[end])) end++;
      const r = regions.push({ kind: 'callout', from: i, to: end - 1 }) - 1;
      for (let k = i; k < end; k++) states[k] = { kind: null, region: r, callout: true };
      i = end;
      continue;
    }
    i++;
  }
  return { states, regions };
}

// ───────────────────────── one line

/** Character classes, merged into spans at the end. */
class Marks {
  constructor(text) {
    this.text = text;
    this.cls = new Array(text.length).fill('');
    this.taken = new Array(text.length).fill(false);
    this.widgets = [];
    this.attrs = new Map();
  }

  add(from, to, cls) { for (let k = Math.max(0, from); k < Math.min(to, this.text.length); k++) this.cls[k] += ` ${cls}`; }
  take(from, to) { for (let k = from; k < to; k++) this.taken[k] = true; }
  free(from, to) { for (let k = from; k < to; k++) if (this.taken[k]) return false; return true; }
  widget(at, html, before = false) { this.widgets.push({ at, html, before }); }
  attr(from, to, value) { const id = `a${this.attrs.size}`; this.attrs.set(id, value); this.add(from, to, `@${id}`); }

  html() {
    const { text, cls } = this;
    const widgets = [...this.widgets].sort((a, b) => a.at - b.at || (a.before ? -1 : 1));
    let out = '';
    let w = 0;
    let k = 0;
    const flushWidgets = (at) => { while (w < widgets.length && widgets[w].at <= at) out += widgets[w++].html; };
    while (k < text.length) {
      flushWidgets(k);
      let j = k + 1;
      const nextWidget = w < widgets.length ? widgets[w].at : Infinity;
      while (j < text.length && cls[j] === cls[k] && j < nextWidget) j++;
      const piece = escapeHtml(text.slice(k, j));
      const names = cls[k].trim().split(/\s+/).filter(Boolean);
      const attrNames = names.filter((c) => c.startsWith('@'));
      const classes = names.filter((c) => !c.startsWith('@'));
      if (!names.length) out += piece;
      else {
        const attrs = attrNames.map((a) => this.attrs.get(a.slice(1))).filter(Boolean).map((a) => Object.entries(a).map(([key, v]) => ` ${key}="${escapeHtml(v)}"`).join('')).join('');
        out += `<span class="${[...new Set(classes)].join(' ')}"${attrs}>${piece}</span>`;
      }
      k = j;
    }
    flushWidgets(Infinity);
    return out;
  }
}

const URL_RE = /\bhttps?:\/\/[^\s<>()[\]]+[^\s<>()[\].,;:!?'"]/g;
const TAG_RE = /(^|[\s(,.;:!?'"])(#[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu;

/** Inline syntax of `m.text` from `start` on. `w` makes widget HTML (host-supplied). */
function inline(m, start, w) {
  const t = m.text;
  const re = (pattern, fn) => { pattern.lastIndex = 0; let x; while ((x = pattern.exec(t))) { if (x.index < start) { if (!x[0].length) pattern.lastIndex++; continue; } if (m.free(x.index, x.index + x[0].length)) fn(x); if (!x[0].length) pattern.lastIndex++; } };
  // Code spans.
  re(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (x) => {
    const a = x.index;
    const b = a + x[0].length;
    const tick = x[1].length;
    m.add(a, a + tick, 'mk');
    m.add(b - tick, b, 'mk');
    m.add(a + tick, b - tick, 'cm-code-inline');
    m.take(a, b);
  });
  // Comments.
  re(/%%[\s\S]*?%%/g, (x) => { m.add(x.index, x.index + x[0].length, 'cm-comment'); m.take(x.index, x.index + x[0].length); });
  // Inline math.
  re(/(?<![\\$])\$(?=[^\s$])([^$]*?[^\s$\\])\$(?!\d)/g, (x) => {
    const a = x.index;
    const b = a + x[0].length;
    m.add(a, b, 'cm-math mk-src');
    m.widget(b, `<span class="w w-math" contenteditable="false" data-from="${a}">${w.math(x[1], false)}</span>`);
    m.take(a, b);
  });
  // Embeds.
  re(/!\[\[([^\]\n]+)\]\]/g, (x) => {
    const a = x.index;
    const b = a + x[0].length;
    m.add(a, b, 'cm-embed mk-src');
    m.widget(b, `<span class="w w-embed" contenteditable="false" data-from="${a}">${w.embed(x[1])}</span>`);
    m.take(a, b);
  });
  // Wiki links.
  re(/\[\[([^\]\n]+)\]\]/g, (x) => {
    const a = x.index;
    const b = a + x[0].length;
    const inner = x[1];
    const bar = inner.indexOf('|');
    m.add(a, a + 2, 'mk cm-link-mark');
    m.add(b - 2, b, 'mk cm-link-mark');
    const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
    const exists = w.exists(target);
    if (bar >= 0) {
      m.add(a + 2, a + 3 + bar, 'mk cm-link-target');
      m.add(a + 3 + bar, b - 2, `cm-link cm-wikilink${exists ? '' : ' is-unresolved'}`);
      m.attr(a + 3 + bar, b - 2, { 'data-href': target });
    } else {
      m.add(a + 2, b - 2, `cm-link cm-wikilink${exists ? '' : ' is-unresolved'}`);
      m.attr(a + 2, b - 2, { 'data-href': target });
    }
    m.take(a, b);
  });
  // Images and links.
  re(/!\[([^\]\n]*)\]\(([^)\n]*)\)/g, (x) => {
    const a = x.index;
    const b = a + x[0].length;
    m.add(a, b, 'cm-embed mk-src');
    m.widget(b, `<span class="w w-embed" contenteditable="false" data-from="${a}">${w.image(x[2].trim().replace(/^<|>$/g, ''), x[1])}</span>`);
    m.take(a, b);
  });
  re(/\[([^\]\n]+)\]\(([^)\n]*)\)/g, (x) => {
    const a = x.index;
    const b = a + x[0].length;
    const label = x[1].length;
    m.add(a, a + 1, 'mk');
    m.add(a + 1, a + 1 + label, 'cm-link cm-mdlink');
    m.attr(a + 1, a + 1 + label, { 'data-href': x[2].trim() });
    m.add(a + 1 + label, b, 'mk cm-url');
    m.take(a + 1 + label, b);
    m.take(a, a + 1);
  });
  re(URL_RE, (x) => { m.add(x.index, x.index + x[0].length, 'cm-link cm-bare-url'); m.attr(x.index, x.index + x[0].length, { 'data-href': x[0] }); m.take(x.index, x.index + x[0].length); });
  // Footnote references, block ids, HTML tags.
  re(/\[\^[^\]\s]+\]|\^\[[^\]]+\]/g, (x) => m.add(x.index, x.index + x[0].length, 'cm-footref'));
  re(/\s\^[A-Za-z0-9-]+$/g, (x) => { m.add(x.index + 1, x.index + x[0].length, 'cm-blockid'); m.take(x.index, x.index + x[0].length); });
  re(/<\/?[a-zA-Z][^<>]*>/g, (x) => m.add(x.index, x.index + x[0].length, 'cm-html'));
  // Emphasis family (on text nothing else took).
  const pair = (pattern, size, cls) => re(pattern, (x) => {
    const a = x.index + (x[1]?.length && pattern.source.startsWith('(^|') ? x[1].length : 0);
    const b = x.index + x[0].length;
    m.add(a, a + size, 'mk');
    m.add(b - size, b, 'mk');
    m.add(a + size, b - size, cls);
  });
  pair(/\*\*\*(?=\S)(.*?\S)\*\*\*/g, 3, 'cm-strong cm-em');
  pair(/\*\*(?=[^\s*])(.*?[^\s*])\*\*/g, 2, 'cm-strong');
  pair(/(^|[^\p{L}\p{N}_])__(?=\S)(.*?\S)__(?![\p{L}\p{N}_])/gu, 2, 'cm-strong');
  pair(/(?<!\*)\*(?=[^\s*])([^*]*?[^\s*])\*(?!\*)/g, 1, 'cm-em');
  pair(/(^|[^\p{L}\p{N}_])_(?=[^\s_])([^_]*?[^\s_])_(?![\p{L}\p{N}_])/gu, 1, 'cm-em');
  pair(/~~(?=\S)(.*?\S)~~/g, 2, 'cm-strike');
  pair(/==(?=\S)(.*?\S)==/g, 2, 'cm-mark');
  // Tags.
  re(TAG_RE, (x) => {
    const a = x.index + x[1].length;
    const b = a + x[2].length;
    m.add(a, b, 'cm-tag');
    m.attr(a, b, { 'data-tag': x[2].slice(1) });
  });
}

/**
 * One line as HTML. Returns { html, cls } (cls = the line's own classes).
 * `w` = { math(tex, display), embed(inner), image(src, alt), exists(target) } from the editor's host.
 */
export function renderLine(text, state, w) {
  const m = new Marks(text);
  const cls = [];
  if (state.kind === 'frontmatter') { m.add(0, text.length, 'cm-fm'); return { html: m.html(), cls: ['cm-fm-line'] }; }
  if (state.kind === 'fence') {
    m.add(0, text.length, 'cm-fence-mark');
    return { html: m.html(), cls: ['cm-codeblock', 'cm-fence', state.open ? 'cm-fence-open' : 'cm-fence-close'] };
  }
  if (state.kind === 'code') return { html: highlightCode(text, state.lang) || '', cls: ['cm-codeblock'], raw: true };
  if (state.kind === 'math') { m.add(0, text.length, 'cm-math-src'); return { html: m.html(), cls: ['cm-mathblock'] }; }
  if (state.kind === 'comment' || (state.kind === 'table' && TABLE_SIZE_RE.test(text))) { m.add(0, text.length, 'cm-comment'); return { html: m.html(), cls: ['cm-comment-line', ...(state.kind === 'table' ? ['cm-table-size'] : [])] }; }

  let start = 0;
  let x;
  if (state.kind === 'table') {
    cls.push('cm-table');
    const pipes = /\|/g;
    while ((x = pipes.exec(text))) m.add(x.index, x.index + 1, 'cm-table-pipe');
  }
  // Quote / callout prefix.
  if ((x = /^(\s{0,3}(?:>\s?)+)/.exec(text))) {
    m.add(0, x[0].length, 'mk cm-quote-mark');
    start = x[0].length;
    cls.push('cm-quote');
    const callout = /^\[!([\w-]+)\]([+-]?)\s?/.exec(text.slice(start));
    if (callout) {
      m.add(start, start + callout[0].length, 'mk cm-callout-type');
      cls.push('cm-callout-title', `cm-callout-${callout[1].toLowerCase()}`);
      start += callout[0].length;
    }
  }
  if ((x = /^(#{1,6})(\s+|$)/.exec(text.slice(start)))) {
    m.add(start, start + x[0].length, 'mk cm-heading-mark');
    cls.push('cm-heading', `cm-h${x[1].length}`);
    start += x[0].length;
  } else if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(text) && start === 0) {
    m.add(0, text.length, 'mk cm-hr');
    cls.push('cm-hr-line');
    return { html: m.html(), cls };
  } else if ((x = /^(\s*)([-+*]|\d{1,9}[.)])(\s+)(\[(.)\]\s)?/.exec(text.slice(start)))) {
    const indent = x[1].length;
    const markerStart = start + indent;
    const markerEnd = markerStart + x[2].length + x[3].length;
    if (indent) m.add(start, markerStart, 'cm-indent');
    const ordered = /\d/.test(x[2]);
    m.add(markerStart, markerEnd, ordered ? 'cm-list-number' : 'cm-bullet');
    cls.push('cm-list', `cm-list-${Math.min(6, Math.floor(indent / 2))}`);
    start = markerEnd;
    if (x[4]) {
      const done = x[5] !== ' ';
      m.add(markerStart, markerEnd, 'mk-task-bullet');
      m.add(start, start + x[4].length, 'mk cm-task-mark');
      m.widget(start, `<span class="w w-task" contenteditable="false"><input type="checkbox" tabindex="-1" data-task="${escapeHtml(x[5])}"${done ? ' checked' : ''}></span>`, true);
      cls.push('cm-task', done ? 'is-done' : 'is-todo');
      start += x[4].length;
      // Only the task's words are struck, not its indentation or box.
      if (done && start < text.length) m.add(start, text.length, 'cm-task-text');
    }
  } else if ((x = /^\[\^[^\]\s]+\]:\s?/.exec(text.slice(start)))) {
    m.add(start, start + x[0].length, 'cm-footdef');
    start += x[0].length;
  }
  inline(m, start, w);
  return { html: m.html(), cls };
}
