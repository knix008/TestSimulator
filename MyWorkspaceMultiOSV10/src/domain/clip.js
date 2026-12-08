// The web clipper: a web page's article as a page of this workspace. The data service reads the page
// (server/linkpreview.mjs, public addresses only); this finds the part worth keeping — the article, not the
// menus, ads, share buttons and comments around it — and writes it as Markdown, with links and pictures
// pointing back at the site. It runs the same in Node and in the browser (htmlmd.js parses the HTML).

import { bookmarkLine } from './markdown.js';
import { nodesToMarkdown, parseHtml } from './htmlmd.js';

/** Elements that are never part of an article. */
const DROP = new Set(['script', 'style', 'noscript', 'nav', 'aside', 'form', 'iframe', 'svg', 'button', 'select', 'textarea', 'input', 'template', 'canvas', 'video', 'audio', 'object', 'embed', 'dialog', 'head', 'title', 'meta', 'link']);
/** Containers whose class or id says they are around the article, not in it. */
const NOISE = /(^|[\s_-])(comments?|share|sharing|social|related|recommend|advert|ads?|promo|sponsor|cookie|consent|banner|sidebar|side-bar|menu|breadcrumbs?|subscribe|newsletter|popup|modal|signup|login|toolbar|pagination|pager|footer|masthead|site-header|skip|hidden|visually-hidden|sr-only)([\s_-]|$)/i;
/** Wrappers the Markdown writer does not know, read as plain blocks. */
const AS_DIV = new Set(['main', 'center', 'address', 'dl', 'dd', 'dt', 'figcaption', 'caption', 'hgroup']);

function textLength(node) {
  if (node.tag === '#text') return node.text.replace(/\s+/g, ' ').trim().length;
  return (node.children || []).reduce((sum, child) => sum + textLength(child), 0);
}

function linkTextLength(node) {
  if (node.tag === 'a') return textLength(node);
  return (node.children || []).reduce((sum, child) => sum + linkTextLength(child), 0);
}

function walk(node, visit) {
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}

function find(root, test) {
  let found = null;
  walk(root, (node) => { if (!found && test(node)) found = node; });
  return found;
}

function absolute(address, base) {
  if (!String(address || '').trim()) return '';
  try {
    const url = new URL(String(address || '').trim(), base);
    return /^(https?|mailto):$/.test(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

/** Takes out what is not article, makes addresses absolute, and turns lazy pictures into real ones. */
function tidy(node, base) {
  node.children = (node.children || []).filter((child) => {
    if (child.tag === '#text') return true;
    if (DROP.has(child.tag)) return false;
    const marks = `${child.attrs?.class || ''} ${child.attrs?.id || ''} ${child.attrs?.role || ''}`;
    if (child.tag !== 'article' && child.tag !== 'body' && NOISE.test(marks)) return false;
    if (child.attrs && ('hidden' in child.attrs || child.attrs['aria-hidden'] === 'true')) return false;
    return true;
  });
  for (const child of node.children) {
    if (child.tag === '#text') continue;
    if (AS_DIV.has(child.tag)) child.tag = 'div';
    if (child.tag === 'header' || child.tag === 'footer') child.tag = 'div';
    if (child.tag === 'a') {
      const href = absolute(child.attrs?.href, base);
      child.attrs = href ? { href } : {};
    }
    if (child.tag === 'img') {
      const source = child.attrs?.['data-src'] || child.attrs?.['data-original'] || child.attrs?.src || (child.attrs?.srcset || '').split(/[\s,]+/)[0];
      const src = absolute(source, base);
      child.attrs = src && !src.startsWith('mailto:') ? { src, alt: String(child.attrs?.alt || '').slice(0, 120) } : {};
    }
    if (child.tag === 'picture') child.tag = 'span';
    tidy(child, base);
  }
  return node;
}

/** The element that holds the article: <article>, the main area, or the block with the most paragraph text. */
function articleRoot(body) {
  const articles = [];
  walk(body, (node) => { if (node.tag === 'article') articles.push(node); });
  if (articles.length) return articles.sort((a, b) => textLength(b) - textLength(a))[0];
  const main = find(body, (node) => node.tag === 'main' || node.attrs?.role === 'main');
  if (main && textLength(main) > 200) return main;
  // Each paragraph scores its parent; the parent with the most is the article.
  const scores = new Map();
  walk(body, (node) => {
    for (const child of node.children || []) {
      if (child.tag !== 'p' && !/^h[1-6]$/.test(child.tag) && child.tag !== 'pre' && child.tag !== 'blockquote') continue;
      const length = textLength(child);
      if (length < 25) continue;
      scores.set(node, (scores.get(node) || 0) + length - linkTextLength(child));
    }
  });
  let best = null;
  for (const [node, value] of scores) if (!best || value > best.value) best = { node, value };
  return best ? best.node : body;
}

function metaOf(root, names) {
  for (const name of names) {
    const found = find(root, (node) => node.tag === 'meta' && String(node.attrs?.property || node.attrs?.name || '').toLowerCase() === name && node.attrs?.content);
    if (found) return found.attrs.content.replace(/\s+/g, ' ').trim();
  }
  return '';
}

function textOf(node) {
  if (node.tag === '#text') return node.text;
  return (node.children || []).map(textOf).join('');
}

/**
 * A web page as a page: { title, markdown, description, image, site }. url: where the HTML came from (links and
 * pictures are made absolute against it). The page starts with a card of where it came from.
 */
export function clipArticle(html, url, { clipped = new Date().toISOString().slice(0, 10), english = false } = {}) {
  const root = parseHtml(html);
  const titleTag = find(root, (node) => node.tag === 'title');
  const title = (metaOf(root, ['og:title', 'twitter:title']) || (titleTag ? textOf(titleTag) : '') || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const description = metaOf(root, ['og:description', 'twitter:description', 'description']).slice(0, 400);
  const site = metaOf(root, ['og:site_name']) || (() => { try { return new URL(url).hostname; } catch { return ''; } })();
  const image = absolute(metaOf(root, ['og:image', 'twitter:image']), url);
  const body = find(root, (node) => node.tag === 'body') || root;
  const article = tidy(articleRoot(body), url);
  // The article's own first heading repeats the page title: it goes, the page has a title already.
  const firstHeading = find(article, (node) => /^h1$/.test(node.tag));
  if (firstHeading && title && textOf(firstHeading).replace(/\s+/g, ' ').trim() === title) firstHeading.tag = '#gone';
  const remove = (node) => { node.children = (node.children || []).filter((child) => child.tag !== '#gone'); node.children.forEach(remove); };
  remove(article);
  const text = nodesToMarkdown(article.children || []);
  const source = english ? `Clipped from ${site || url} on ${clipped}.` : `${site || url} 에서 ${clipped} 에 가져왔습니다.`;
  const markdown = [bookmarkLine(url, title || url, description, image), `*${source}*`, text].filter(Boolean).join('\n\n');
  return { title: title || site || url, markdown, description, image, site };
}
