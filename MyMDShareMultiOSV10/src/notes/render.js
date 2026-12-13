// Notes drawn as HTML: the reading view, embeds (![[note]], ![[note#heading]], pictures, audio,
// video, PDF, canvases), hover previews, ```query``` and ```mermaid``` blocks, math, and the same
// HTML with every vault file inlined for export, print and the shared site.
//
// Files outside the text (pictures …) are drawn as placeholders with data-vault-src and get their
// URL afterwards (hydrate), so drawing stays synchronous.
import { escapeHtml, renderMarkdown, sectionOf } from '../domain/markdown.js';
import { texToMathml } from '../domain/tex.js';
import { highlightCode } from '../domain/highlight.js';
import { renderDiagram } from '../domain/diagrams.js';
import { searchFiles } from '../domain/search.js';
import { basename, extname, isAudio, isBase, isCanvas, isImage, isNote, isPdf, isVideo, stem } from '../domain/paths.js';
import { parseBase } from '../domain/bases.js';
import { baseViewHtml } from './baseview.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

/** How deep notes embed notes (a note embedding itself stops here). */
const MAX_DEPTH = 4;

const CALLOUT_ICONS = {
  note: 'edit', abstract: 'docText', info: 'info', todo: 'checklist', tip: 'bulb', success: 'check', question: 'question', warning: 'warning',
  failure: 'close', danger: 'error', bug: 'bug', example: 'list', quote: 'quoteBlock',
};

/**
 * Options for renderMarkdown when drawing the note `path` of `session`.
 * extra: { depth, seen (paths being embedded), forExport, strictLineBreaks }
 */
export function renderOptions(session, path, extra = {}) {
  const depth = extra.depth ?? 0;
  const seen = extra.seen ?? new Set([path]);
  return {
    depth,
    breaks: !extra.strictLineBreaks,
    copyLabel: escapeHtml(t('reading.copy')),
    foldHeadings: !extra.forExport,
    resolveLink: (linkPath, sub) => {
      if (!linkPath) return { path, exists: true };
      const target = session.index.resolve(linkPath, path);
      return { path: target, exists: Boolean(target) };
    },
    math: (tex, display) => texToMathml(tex, display),
    highlight: (code, lang) => highlightCode(code, lang),
    calloutIcon: (type) => icon(CALLOUT_ICONS[type] ?? 'edit', 'icon callout-icon'),
    codeBlock: (lang, body) => {
      const kind = String(lang).toLowerCase();
      if (kind === 'mermaid') return diagramHtml(body);
      if (kind === 'query' && depth < 2) return queryHtml(session, body, path);
      if (kind === 'base' && depth < 2) return baseBlockHtml(session, body, path);
      if (kind === 'math' || kind === 'latex') return `<div class="math-block">${texToMathml(body, true)}</div>`;
      return null;
    },
    embed: (parsed) => embedHtml(session, path, parsed, { ...extra, depth, seen }),
  };
}

/** The note as reading-view HTML: { html, headings, frontmatter }. */
export function renderNote(session, path, text, extra = {}) {
  return renderMarkdown(text, renderOptions(session, path, extra));
}

function diagramHtml(code) {
  try { return `<div class="diagram-block">${renderDiagram(code)}</div>`; } catch (error) {
    return `<div class="diagram-error">${icon('warning')}<span>${escapeHtml(t('reading.diagramError'))}: ${escapeHtml(error?.message ?? String(error))}</span></div>`;
  }
}

/** ```base``` : a base written in the note (its YAML); its first view, read only. */
function baseBlockHtml(session, body, from) {
  const base = parseBase(body);
  return `<div class="embedded-base">${baseViewHtml(session, base, base.views[0], { from })}</div>`;
}

/** ```query``` : the search results as a list of notes with the matching lines. */
function queryHtml(session, query, from) {
  const files = session.index.notes.filter((p) => p !== from).map((p) => ({ path: p, text: session.index.texts.get(p) ?? '', meta: session.index.meta.get(p), ...session.index.files.get(p) }));
  let results;
  try { results = searchFiles(query.trim(), files, { limit: 200 }); } catch (error) { return `<div class="query-error">${escapeHtml(String(error?.message ?? error))}</div>`; }
  const head = `<div class="query-head">${icon('query')}<span>${escapeHtml(query.trim())}</span><span class="query-count">${escapeHtml(t('search.count', { count: results.length }))}</span></div>`;
  if (!results.length) return `<div class="embedded-query">${head}<div class="query-empty">${escapeHtml(t('search.none'))}</div></div>`;
  return `<div class="embedded-query">${head}<ul class="query-results">${results.slice(0, 100).map((r) => {
    const lines = (session.index.texts.get(r.path) ?? '').split('\n');
    const shown = [...new Set(r.matches.map((m) => m.line))].slice(0, 3);
    return `<li><a class="internal-link" data-href="${escapeHtml(r.path)}" href="#">${escapeHtml(stem(r.path))}</a>${shown.map((l) => `<div class="query-line">${escapeHtml((lines[l] ?? '').trim().slice(0, 200))}</div>`).join('')}</li>`;
  }).join('')}</ul></div>`;
}

/** ![[…]]: another note (or one of its sections), a picture, audio, video, a PDF or a canvas. */
export function embedHtml(session, from, parsed, extra = {}) {
  const target = parsed.path ? session.index.resolve(parsed.path, from) ?? session.index.resolve(decodeSafe(parsed.path), from) : from;
  if (!target) return null;
  const alt = parsed.alias ?? '';
  const size = /^(\d+)(?:x(\d+))?$/.exec(alt.trim());
  const sizeAttr = size ? ` width="${size[1]}"${size[2] ? ` height="${size[2]}"` : ''}` : '';
  const src = ` data-vault-src="${escapeHtml(target)}"`;
  if (isImage(target)) return `<span class="internal-embed image-embed" data-href="${escapeHtml(target)}"><img${src} alt="${escapeHtml(size ? basename(target) : alt || basename(target))}"${sizeAttr} loading="lazy"></span>`;
  if (isAudio(target)) return `<span class="internal-embed media-embed" data-href="${escapeHtml(target)}"><audio controls preload="metadata"${src}></audio></span>`;
  if (isVideo(target)) return `<span class="internal-embed media-embed" data-href="${escapeHtml(target)}"><video controls preload="metadata"${src}${sizeAttr}></video></span>`;
  if (isPdf(target)) return `<span class="internal-embed pdf-embed" data-href="${escapeHtml(target)}"><iframe title="${escapeHtml(basename(target))}"${src}></iframe></span>`;
  if (isCanvas(target)) return `<span class="internal-embed file-embed" data-href="${escapeHtml(target)}">${icon('canvas')}<a class="internal-link" data-href="${escapeHtml(target)}" href="#">${escapeHtml(stem(target))}</a></span>`;
  if (isBase(target)) return `<span class="internal-embed file-embed" data-href="${escapeHtml(target)}">${icon('database')}<a class="internal-link" data-href="${escapeHtml(target)}" href="#">${escapeHtml(stem(target))}</a></span>`;
  if (!isNote(target)) return `<span class="internal-embed file-embed" data-href="${escapeHtml(target)}">${icon('attach')}<a class="internal-link" data-href="${escapeHtml(target)}" href="#">${escapeHtml(basename(target))}</a></span>`;
  const depth = (extra.depth ?? 0) + 1;
  const seen = extra.seen ?? new Set();
  const title = parsed.sub ? `${stem(target)} › ${parsed.sub.replace(/^\^/, '')}` : stem(target);
  const head = `<div class="markdown-embed-title"><a class="internal-link" data-href="${escapeHtml(target + (parsed.sub ? `#${parsed.sub}` : ''))}" href="#">${escapeHtml(title)}</a></div>`;
  if (depth > MAX_DEPTH || seen.has(`${target}#${parsed.sub ?? ''}`)) {
    return `<div class="internal-embed markdown-embed is-loop">${head}<div class="markdown-embed-content muted">${escapeHtml(t('reading.embedLoop'))}</div></div>`;
  }
  const text = session.index.texts.get(target) ?? '';
  const part = parsed.sub ? sectionOf(text, parsed.sub) : text;
  if (part == null) return `<div class="internal-embed markdown-embed is-unresolved">${head}<div class="markdown-embed-content muted">${escapeHtml(t('reading.sectionMissing', { name: parsed.sub }))}</div></div>`;
  const inner = renderMarkdown(part, renderOptions(session, target, { ...extra, depth, seen: new Set([...seen, `${target}#${parsed.sub ?? ''}`]) }));
  return `<div class="internal-embed markdown-embed" data-href="${escapeHtml(target)}">${head}<div class="markdown-embed-content">${inner.html}</div></div>`;
}

const decodeSafe = (s) => { try { return decodeURI(s); } catch { return s; } };

/** Gives the drawn placeholders their file URLs (pictures, audio, video, PDF). */
export function hydrateMedia(session, element) {
  if (!element) return;
  for (const el of element.querySelectorAll('[data-vault-src]:not([data-vault-ready])')) {
    el.dataset.vaultReady = '1';
    const path = el.dataset.vaultSrc;
    session.url(path).then((url) => { el.src = url; }).catch(() => { el.closest('.internal-embed')?.classList.add('is-unresolved'); });
  }
}

/** The task checkbox of a list line in a note's text flipped ([ ] ↔ [x]). */
export function toggleTaskLine(text, line) {
  const lines = text.split('\n');
  if (line < 0 || line >= lines.length) return text;
  lines[line] = lines[line].replace(/^(\s*(?:>\s?)*\s*(?:[-+*]|\d+[.)])\s+)\[(.)\]/, (_, pre, mark) => `${pre}[${mark === ' ' ? 'x' : ' '}]`);
  return lines.join('\n');
}

/**
 * The note's HTML with every vault file inlined (data: URLs) and links to other notes as
 * `linkHref(path)` (export to HTML / the shared site) or plain text (print).
 */
export async function renderForExport(session, path, text, { linkHref = null, assetHref = null, strictLineBreaks = false } = {}) {
  const { html, headings, frontmatter } = renderNote(session, path, text, { forExport: true, strictLineBreaks });
  const holder = document.createElement('div');
  holder.innerHTML = html;
  for (const el of holder.querySelectorAll('[data-vault-src]')) {
    try { el.setAttribute('src', assetHref ? assetHref(el.dataset.vaultSrc) : await session.vault.dataUrl(el.dataset.vaultSrc)); } catch { /* missing: left empty */ }
    el.removeAttribute('data-vault-src');
  }
  for (const a of holder.querySelectorAll('a.internal-link')) {
    const href = a.dataset.href ?? '';
    const [target, sub] = href.split('#');
    const resolved = target ? session.index.resolve(target, path) : path;
    const url = resolved && linkHref ? linkHref(resolved, sub) : null;
    if (url) { a.setAttribute('href', url); a.removeAttribute('data-href'); } else {
      const span = document.createElement('span');
      span.className = 'internal-link';
      span.innerHTML = a.innerHTML;
      a.replaceWith(span);
    }
  }
  for (const b of holder.querySelectorAll('[data-copy-code], .heading-fold')) b.remove();
  for (const box of holder.querySelectorAll('input.task-list-item-checkbox')) box.setAttribute('disabled', '');
  return { html: holder.innerHTML, headings, frontmatter };
}

export const isEmbeddable = (path) => isImage(path) || isAudio(path) || isVideo(path) || isPdf(path) || extname(path) === 'md';
