// Publishing a page to the web: the data service answers /p/<name> (and /p/<name>/<page id> for the
// pages under it when they go along) with a plain HTML page anyone can open, without signing in.
// Only what was published shows: other pages named in it appear as links only when they are published
// too, and nothing of a draft or a restricted page ever goes out. A published page has no scripts.

import { escapeHtml, IMAGE_CSS, renderMarkdown } from './markdown.js';
import { canEditPage, findPageRef, PAGE_COVERS, pageExcerpt, syncedBlock } from './wiki.js';
import { databaseCsv, parseCsv } from './dbtools.js';

const nowIso = () => new Date().toISOString();

/** A page may go out only when it is in use and open to its whole workspace. */
function openToAll(page) {
  return Boolean(page) && !page.trashed && !page.archived && !page.restricted && page.status !== 'draft' && page.kind !== 'board';
}

/** "Release Notes 2026!" → "release-notes-2026" (letters of any language and digits, joined by dashes). */
export function cleanSlug(text) {
  return String(text || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
}

/**
 * Publishes a page (on) under a name, with its sub-pages or not, or stops publishing it.
 * options: { on, slug, children, index } — index lets search engines list it.
 */
export function publishPage(ws, pageId, options, actorId) {
  const page = (ws.articles || []).find((item) => item.id === pageId);
  if (!page || page.trashed) throw new Error('not-found');
  if (!canEditPage(page, actorId)) throw new Error('permission');
  if (!options?.on) {
    delete page.publish;
    page.updated = nowIso();
    return null;
  }
  if (!openToAll(page)) throw new Error('publish-private');
  const taken = new Set((ws.articles || []).filter((item) => item.id !== page.id && item.publish?.slug).map((item) => item.publish.slug));
  const asked = options.slug != null && String(options.slug).trim() !== '';
  let slug = cleanSlug(asked ? options.slug : (page.publish?.slug || page.title)) || page.id.toLowerCase();
  if (asked && taken.has(slug)) throw new Error('slug-taken');
  for (let n = 2, base = slug; taken.has(slug); n += 1) slug = `${base}-${n}`;
  const before = page.publish || {};
  page.publish = {
    slug,
    children: options.children != null ? Boolean(options.children) : Boolean(before.children),
    index: options.index != null ? Boolean(options.index) : Boolean(before.index),
    at: before.at || nowIso(),
    by: before.by || actorId || '',
  };
  page.updated = nowIso();
  return page.publish;
}

/** Every page that is out on the web: id → { page, root } (a root's sub-pages when it takes them along). */
export function publicPages(ws) {
  const out = new Map();
  const pages = (ws.articles || []).filter(openToAll);
  const add = (root, page) => {
    if (out.has(page.id)) return;
    out.set(page.id, { page, root });
    if (root.publish.children) for (const child of pages.filter((item) => item.parentId === page.id)) add(root, child);
  };
  for (const root of pages.filter((item) => item.publish?.slug)) add(root, root);
  return out;
}

/** The address path of a published page ('' when it is not published). */
export function publicPath(ws, pageId, site = publicPages(ws)) {
  const entry = site.get(pageId);
  if (!entry) return '';
  const slug = encodeURIComponent(entry.root.publish.slug);
  return entry.page.id === entry.root.id ? `/p/${slug}` : `/p/${slug}/${entry.page.id}`;
}

const cell = (text) => String(text ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** A database as a Markdown table (the columns of its first view, or of the linked view). */
function databaseTable(ws, db, english) {
  const rows = parseCsv(databaseCsv(ws, db, db.db?.views?.[0] || null, english));
  if (!rows.length) return '';
  const [head, ...body] = rows;
  return [`| ${head.map(cell).join(' | ')} |`, `|${head.map(() => ' --- ').join('|')}|`, ...body.map((row) => `| ${head.map((_, at) => cell(row[at] ?? '')).join(' | ')} |`)].join('\n');
}

/** A page's text as it goes out: macros resolved with only what is public, buttons and issue lists left out. */
export function publicBody(ws, page, site = publicPages(ws), english = true) {
  let body = String(page.body || '').replace(/\r\n/g, '\n');
  const link = (target) => {
    const path = publicPath(ws, target.id, site);
    return path ? `[${target.title.replace(/[[\]]/g, '')}](${path})` : `**${target.title}**`;
  };
  const heads = body.split('\n').filter((line) => /^#{1,6}\s+/.test(line)).map((line) => `- ${line.replace(/^#+\s+/, '')}`);
  body = body.replace(/\[\[toc\]\]/gi, heads.join('\n'));
  // A button only works inside the program.
  body = body.replace(/^\s*\[\[button:[^\]]*\]\][\s\S]*?^\s*\[\[\/button\]\]\s*$/gim, '');
  body = body.replace(/^\s*\[\[synced-ref:([A-Za-z0-9_-]+)\]\]\s*$/gim, (_match, id) => {
    const found = syncedBlock(ws, id, '');
    return found && openToAll(found.page) ? found.text : '';
  });
  body = body.replace(/\[\[children\]\]/gi, () => (ws.articles || []).filter((item) => item.parentId === page.id && site.has(item.id)).map((item) => `- ${link(item)}`).join('\n'));
  const plain = (text) => String(text || '').replace(/\r\n/g, '\n').replace(/\[\[(?:excerpt-include|include|properties-report):[^\]]*\]\]/gi, '').replace(/\[\[\/?(?:excerpt|properties)\]\]/gi, '');
  body = body.replace(/\[\[(excerpt-include|include):([^\]]+)\]\]/gi, (_match, kind, ref) => {
    const other = findPageRef(ws, ref, page, '');
    if (!other || !site.has(other.id)) return '';
    return plain(kind.toLowerCase() === 'include' ? other.body : pageExcerpt(other));
  });
  body = body.replace(/\[\[properties-report:[^\]]*\]\]/gi, '');
  body = body.replace(/\[\[\/?(?:excerpt|properties)\]\]/gi, '');
  body = body.replace(/\[\[page:([^\]]+)\]\]/g, (_match, id) => {
    const target = (ws.articles || []).find((item) => item.id === id.trim());
    return target && openToAll(target) ? link(target) : '';
  });
  body = body.replace(/\[\[issue:([A-Za-z][A-Za-z0-9]*-\d+)\]\]/g, '`$1`');
  body = body.replace(/^\s*\[\[issues:[^\]]*\]\]\s*$/gim, '');
  // A database shown in the page goes out as a table of its records (when the database is open to all).
  body = body.replace(/^\s*\[\[database:([A-Za-z0-9_-]+)(?:#[A-Za-z0-9_-]+)?\]\]\s*$/gim, (_match, id) => {
    const db = (ws.articles || []).find((item) => item.id === id && item.kind === 'table');
    return db && openToAll(db) ? `**${db.title}**\n\n${databaseTable(ws, db, english)}` : '';
  });
  body = body.replace(/:::(note|info|warning)\n([\s\S]*?):::/gi, (_match, kind, text) => text.split('\n').map((line) => `> **${kind}** ${line}`).join('\n'));
  return body.replace(/\n{3,}/g, '\n\n').trim();
}

/** The published page at /p/<slug>[/<id>], or null. */
export function findPublished(ws, slug, pageId = '') {
  const site = publicPages(ws);
  const name = cleanSlug(slug) || String(slug || '').toLowerCase();
  const root = [...site.values()].map((entry) => entry.root).find((item) => item.publish.slug === name);
  if (!root) return null;
  const entry = site.get(pageId || root.id);
  if (!entry || entry.root.id !== root.id) return null;
  return { root, page: entry.page, site };
}

const PUBLISH_CSS = `*{box-sizing:border-box}body{margin:0;font-family:"Segoe UI","Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif;color:#172b4d;background:#fff;line-height:1.6}
a{color:#0b6bcb}.site{display:flex;min-height:100vh}.site-nav{flex:0 0 250px;padding:22px 16px;border-right:1px solid #e4e7ec;background:#f7f8fa;font-size:14px}
.site-nav b{display:block;margin:0 0 10px;font-size:13px;color:#5e6c84;text-transform:uppercase;letter-spacing:.04em}.site-nav ul{list-style:none;margin:0;padding:0 0 0 12px}.site-nav>ul{padding:0}
.site-nav li a{display:block;padding:4px 8px;border-radius:6px;text-decoration:none;color:#172b4d}.site-nav li a.here{background:#e3ecfb;font-weight:600}.site-main{flex:1;min-width:0}
.cover{height:200px}.page{max-width:820px;margin:0 auto;padding:28px 32px 60px}.icon{font-size:56px;line-height:1;margin-top:-30px}h1.title{font-size:2.3em;margin:.2em 0 .5em}
.md table{border-collapse:collapse}.md td,.md th{border:1px solid #d0d5dd;padding:5px 9px}.md th{background:#f4f5f7}.md img{max-width:100%}
.md pre{background:#f4f5f7;padding:10px 12px;border-radius:6px;overflow:auto;font-size:13px}.md code{background:#f4f5f7;padding:0 4px;border-radius:4px}.md pre code{padding:0}
.md blockquote{margin:8px 0;padding:2px 12px;border-left:3px solid #d0d5dd;color:#44546f}.md details{margin:6px 0}.md summary{cursor:pointer;font-weight:600}
.toggle-h1>summary{font-size:1.6em}.toggle-h2>summary{font-size:1.32em}.toggle-h3>summary{font-size:1.12em}.columns{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:18px}
.math-block{text-align:center;margin:10px 0;overflow-x:auto}figure.diagram{margin:10px 0;text-align:center;overflow-x:auto}figure.diagram svg{max-width:100%;height:auto}
.bookmark{margin:10px 0}.bookmark-link{display:flex;min-height:76px;border:1px solid #d0d5dd;border-radius:8px;overflow:hidden;color:inherit;text-decoration:none}.bookmark-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;padding:10px 14px}
.bookmark-desc,.bookmark-url{color:#5e6c84;font-size:.9em}.bookmark-image{flex:0 0 30%;max-width:220px}.bookmark-image img{width:100%;height:100%;object-fit:cover}
.hl-c{color:#6a737d;font-style:italic}.hl-s{color:#0a7d32}.hl-n,.hl-l{color:#b35900}.hl-k{color:#a626a4;font-weight:600}.hl-t{color:#0b6bcb}.hl-f{color:#4058c8}.hl-a{color:#986801}.hl-p{color:#c2185b}.hl-v{color:#c23f2f}.hl-add{color:#0a7d32}.hl-del{color:#c23f2f}
.synced{border-left:3px solid #e2a400;padding-left:10px}footer{margin-top:48px;padding-top:12px;border-top:1px solid #e4e7ec;color:#8590a2;font-size:13px}
@media (max-width:760px){.site{display:block}.site-nav{border-right:none;border-bottom:1px solid #e4e7ec}.page{padding:20px 16px 40px}.columns{grid-auto-flow:row}}
${IMAGE_CSS}`;

/** The pages of a published site as a nested list, the one being read marked. */
function siteNav(ws, root, current, site) {
  const level = (parent) => {
    const kids = (ws.articles || []).filter((item) => item.parentId === parent.id && site.has(item.id));
    if (!kids.length) return '';
    return `<ul>${kids.map((item) => `<li><a href="${escapeHtml(publicPath(ws, item.id, site))}"${item.id === current.id ? ' class="here" aria-current="page"' : ''}>${item.icon ? `${escapeHtml(item.icon)} ` : ''}${escapeHtml(item.title)}</a>${level(item)}</li>`).join('')}</ul>`;
  };
  const children = level(root);
  if (!children) return '';
  return `<nav class="site-nav" aria-label="Pages"><b>${escapeHtml(root.title)}</b><ul><li><a href="${escapeHtml(publicPath(ws, root.id, site))}"${root.id === current.id ? ' class="here" aria-current="page"' : ''}>${root.icon ? `${escapeHtml(root.icon)} ` : ''}${escapeHtml(root.title)}</a>${children}</li></ul></nav>`;
}

function coverCss(page) {
  const cover = String(page.cover || '');
  if (PAGE_COVERS[cover]) return PAGE_COVERS[cover];
  const file = /^file:(.+)$/.exec(cover);
  const item = file && (page.attachments || []).find((entry) => entry.id === file[1]);
  return item && /^data:image\//.test(item.data || '') ? `center / cover no-repeat url("${item.data}")` : '';
}

function notFound(english) {
  const text = english ? 'This page is not published, or it was taken down.' : '이 페이지는 공개되어 있지 않거나 공개가 끝났습니다.';
  return `<!DOCTYPE html><html lang="${english ? 'en' : 'ko'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>404</title><style>${PUBLISH_CSS}</style></head><body><div class="page"><h1 class="title">404</h1><p>${text}</p></div></body></html>`;
}

/** The HTML the data service sends for /p/<slug>[/<id>]: { status, html }. */
export function publishedHtml(ws, slug, pageId = '', { english = true } = {}) {
  const found = findPublished(ws, slug, pageId);
  if (!found) return { status: 404, html: notFound(english) };
  const { root, page, site } = found;
  const body = page.kind === 'table' ? databaseTable(ws, page, english) : publicBody(ws, page, site, english);
  const content = renderMarkdown(body, page.attachments || []);
  const description = pageExcerpt(page).replace(/\[\[[^\]]*\]\]|[#*_`>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  const cover = coverCss(page);
  const when = new Date(page.updated || root.publish.at || Date.now());
  const date = Number.isNaN(when.getTime()) ? '' : when.toISOString().slice(0, 10);
  const nav = siteNav(ws, root, page, site);
  const html = `<!DOCTYPE html><html lang="${english ? 'en' : 'ko'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(page.title)}</title>${root.publish.index ? '' : '<meta name="robots" content="noindex, nofollow">'}
<meta name="description" content="${escapeHtml(description)}"><meta property="og:title" content="${escapeHtml(page.title)}"><meta property="og:description" content="${escapeHtml(description)}"><meta property="og:type" content="article">
<style>${PUBLISH_CSS}</style></head><body><div class="site">${nav}<main class="site-main">${cover ? `<div class="cover" style="background:${escapeHtml(cover)}"></div>` : ''}<article class="page">
${page.icon ? `<div class="icon" aria-hidden="true">${escapeHtml(page.icon)}</div>` : ''}<h1 class="title">${escapeHtml(page.title)}</h1>
<div class="md">${content}</div>
<footer>${english ? 'Last updated' : '마지막 수정'} ${date} · ${english ? 'Published with MyWorkspace' : 'MyWorkspace로 게시함'}</footer></article></main></div></body></html>`;
  return { status: 200, html };
}
