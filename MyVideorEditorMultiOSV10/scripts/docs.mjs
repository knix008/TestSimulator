// npm run docs: doc/*.md → docs/*.html (standalone pages with a table of contents) and doc/images/ →
// docs/images/. A small Markdown converter of its own: headings, paragraphs, nested lists, tables, code,
// quotes, rules, pictures, links, bold and italic.
import fs from 'node:fs';
import path from 'node:path';
import { at, copyDir, main, size, version } from './lib.mjs';

const PAGES = [
  { input: 'doc/UsersGuide.md', output: 'UsersGuide.html', lang: 'ko', other: 'UsersGuide.en.html', label: 'English' },
  { input: 'doc/UsersGuide.en.md', output: 'UsersGuide.en.html', lang: 'en', other: 'UsersGuide.html', label: '한국어' },
  { input: 'doc/Tutorial.md', output: 'Tutorial.html', lang: 'ko', other: 'Tutorial.en.html', label: 'English' },
  { input: 'doc/Tutorial.en.md', output: 'Tutorial.en.html', lang: 'en', other: 'Tutorial.html', label: '한국어' },
];

export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
/** GitHub-style heading anchors. */
export const slugify = (s) => s.trim().toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

/** A relative link of a document in doc/, as seen from docs/: other documents become their page. */
function rewrite(url) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url)) return url;
  const [target, hash] = url.split('#');
  const name = path.posix.normalize(decodeURI(target));
  const page = PAGES.find((p) => path.posix.relative('doc', p.input) === name);
  const out = page ? page.output : name;
  return encodeURI(out) + (hash ? `#${hash}` : '');
}

export function inline(text) {
  const slots = [];
  const keep = (html) => `\u0000${slots.push(html) - 1}\u0000`;
  let s = text.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (m, a, code) => keep(`<code>${escapeHtml(code.trim())}</code>`));
  s = s.replace(/<((?:https?:\/\/|mailto:)[^\s>]+)>/g, (m, url) => keep(`<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`));
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => keep(`<img src="${escapeHtml(rewrite(url))}" alt="${escapeHtml(alt)}" loading="lazy" />`));
  s = s.replace(/\[((?:[^[\]]|\[[^\]]*\])*)\]\(([^)\s]+)\)/g, (m, label, url) => keep(`<a href="${escapeHtml(rewrite(url))}">${inline(label)}</a>`));
  s = escapeHtml(s)
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(?: {2,}|\\)\n/g, '<br />\n');
  while (/\u0000\d+\u0000/.test(s)) s = s.replace(/\u0000(\d+)\u0000/g, (m, n) => slots[n]);
  return s;
}

const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const splitRow = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((x) => x.trim().replace(/\\\|/g, '|'));
const isSeparator = (line) => Boolean(line?.includes('|') || /^\s*:?-{3,}:?\s*$/.test(line ?? '')) && splitRow(line).every((x) => /^:?-+:?$/.test(x));
const isBlock = (line) => /^ {0,3}(#{1,6}\s|```|~~~|>|([-*_])(\s*\2){2,}\s*$)/.test(line);

/** Blocks of Markdown → HTML; headings go into ctx.toc. */
export function render(lines, ctx = { ids: new Set(), toc: [], title: '' }) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }
    const fence = /^\s{0,3}(```+|~~~+)\s*(\S*)/.exec(line);
    if (fence) {
      const code = [];
      for (i += 1; i < lines.length && !lines[i].trim().startsWith(fence[1]); i += 1) code.push(lines[i]);
      i += 1;
      out.push(`<pre><code${fence[2] ? ` class="language-${escapeHtml(fence[2])}"` : ''}>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const html = inline(heading[2]);
      const base = slugify(html.replace(/&[a-z#0-9]+;/gi, '')) || 'section';
      let id = base;
      for (let n = 1; ctx.ids.has(id); n += 1) id = `${base}-${n}`;
      ctx.ids.add(id);
      if (level === 1 && !ctx.title) ctx.title = heading[2];
      if (level === 2 || level === 3) ctx.toc.push({ level, id, html });
      out.push(`<h${level} id="${id}">${html}${level > 1 ? ` <a class="anchor" href="#${id}" aria-hidden="true">#</a>` : ''}</h${level}>`);
      i += 1;
      continue;
    }
    if (/^ {0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push('<hr />'); i += 1; continue; }
    if (/^ {0,3}>/.test(line)) {
      const quoted = [];
      for (; i < lines.length && /^ {0,3}>/.test(lines[i]); i += 1) quoted.push(lines[i].replace(/^ {0,3}> ?/, ''));
      out.push(`<blockquote>${render(quoted, ctx)}</blockquote>`);
      continue;
    }
    if (line.includes('|') && isSeparator(lines[i + 1])) {
      const align = splitRow(lines[i + 1]).map((x) => (/^:.*:$/.test(x) ? 'center' : x.endsWith(':') ? 'right' : ''));
      const cell = (tag, text, n) => `<${tag}${align[n] ? ` style="text-align:${align[n]}"` : ''}>${inline(text ?? '')}</${tag}>`;
      const head = splitRow(line);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|'); i += 1) rows.push(splitRow(lines[i]));
      out.push(`<div class="table-wrap"><table><thead><tr>${head.map((x, n) => cell('th', x, n)).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((x, n) => cell('td', r[n], n)).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const first = ITEM.exec(line);
    if (first) {
      const base = first[1].length;
      const ordered = /\d/.test(first[2]);
      const items = [];
      let loose = false;
      for (; i < lines.length; i += 1) {
        const m = ITEM.exec(lines[i]);
        if (m && m[1].length <= base + 1) {
          if (/\d/.test(m[2]) !== ordered) break;
          items.push({ lines: [m[3]], indent: m[1].length + m[2].length + 1 });
        } else if (!lines[i].trim()) {
          const next = lines.slice(i + 1).find((x) => x.trim());
          const same = next && ITEM.exec(next);
          if (!next || !(/^\s{2,}/.test(next) || (same && same[1].length <= base + 1 && /\d/.test(same[2]) === ordered))) break;
          if (/^\s{2,}/.test(next)) loose = true;
          items.at(-1).lines.push('');
        } else if (/^\s{2,}/.test(lines[i])) items.at(-1).lines.push(lines[i].replace(new RegExp(`^\\s{0,${items.at(-1).indent}}`), ''));
        else if (isBlock(lines[i])) break;
        else items.at(-1).lines.push(lines[i].trim());
      }
      const start = ordered ? parseInt(first[2], 10) : 1;
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}${start !== 1 ? ` start="${start}"` : ''}>${items.map((x) => { const html = render(x.lines, ctx); return `<li>${loose ? html : html.replace(/^<p>([\s\S]*?)<\/p>/, '$1')}</li>`; }).join('')}</${tag}>`);
      continue;
    }
    const para = [];
    for (; i < lines.length && lines[i].trim() && !(para.length && (isBlock(lines[i]) || ITEM.test(lines[i]))) && !(para.length && lines[i].includes('|') && isSeparator(lines[i + 1])); i += 1) para.push(lines[i].trimStart());
    out.push(`<p>${inline(para.join('\n'))}</p>`);
  }
  return out.join('\n');
}

/** The flag of the other language on the switch button (src/flags.js). */
function flag(lang) {
  const text = fs.readFileSync(at('src', 'flags.js'), 'utf8');
  return new RegExp(`const ${lang === 'ko' ? 'korea' : 'unitedKingdom'} = \`([\\s\\S]*?)\``).exec(text)?.[1] ?? '';
}

function page(info, ctx, html, css) {
  const contents = info.lang === 'ko' ? '목차' : 'Contents';
  const other = info.lang === 'ko' ? 'en' : 'ko';
  const toc = ctx.toc.map((x) => `<li class="h${x.level}"><a href="#${x.id}">${x.html.replace(/<a [^>]*>|<\/a>/g, '')}</a></li>`).join('');
  return `<!doctype html>
<html lang="${info.lang}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(ctx.title)}</title>
<style>${css}</style>
</head>
<body>
<header class="topbar"><span class="brand">MyVideoEditor v${escapeHtml(version())}</span><span class="grow"></span><a class="lang" href="${info.other}" hreflang="${other}">${flag(other)}<span>${info.label}</span></a></header>
<div class="layout">
<nav class="toc" aria-label="${contents}"><p class="toc-title">${contents}</p><ul>${toc}</ul></nav>
<main>
${html}
</main>
</div>
</body>
</html>
`;
}

export function buildDocs({ quiet = false } = {}) {
  fs.mkdirSync(at('docs'), { recursive: true });
  fs.rmSync(at('docs', 'images'), { recursive: true, force: true });
  copyDir(at('doc', 'images'), at('docs', 'images'));
  const css = fs.readFileSync(at('scripts', 'docs.css'), 'utf8');
  for (const info of PAGES) {
    const ctx = { ids: new Set(), toc: [], title: '' };
    const html = render(fs.readFileSync(at(info.input), 'utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n'), ctx);
    const text = page(info, ctx, html, css);
    fs.writeFileSync(at('docs', info.output), text);
    if (!quiet) console.log(`  docs/${info.output}  (${size(text.length)}) ← ${info.input}`);
  }
}

main(import.meta.url, () => buildDocs());
