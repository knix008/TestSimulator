// Publish to web: a page and everything under it as a static web site — one HTML file per page with a
// navigation tree and a search box, a search index, the pictures and files, and the site settings
// (title, favicon, whether search engines may index it). The result is a list of files that the app
// writes to a folder, zips, or hands to a local web server.
import { pageToHtml } from './markdown.js';
import { blocksText } from './blocks.js';
import { escapeHtml } from './richtext.js';

const esc = escapeHtml;

/** Pages of the site: the root, its sub-pages, inline databases and their rows (not deleted). */
export function sitePages(ws, rootId) {
  const out = [];
  const seen = new Set();
  const visit = (id) => {
    const page = ws.page(id);
    if (!page || seen.has(id) || ws.isDeleted(id)) return;
    seen.add(id);
    out.push(page);
    for (const child of ws.childPages(id)) visit(child.id);
    if (page.database) for (const row of ws.rows(id)) visit(row.id);
  };
  visit(rootId);
  return out;
}

export const slugify = (text) => String(text ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'site';

const SITE_CSS = `
.site{display:grid;grid-template-columns:260px minmax(0,1fr);min-height:100vh}
.site-nav{position:sticky;top:0;height:100vh;overflow:auto;border-right:1px solid #e9e9e7;background:#fbfbfa;padding:14px 10px;box-sizing:border-box;font-size:14px}
.site-nav h2{font-size:15px;margin:0 0 10px;padding:0 6px}
.site-nav input{width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid #e3e2df;border-radius:6px;margin-bottom:8px;font:inherit}
.site-nav a{display:block;padding:3px 6px;border-radius:5px;color:#37352f;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.site-nav a:hover{background:#efefed}.site-nav a.current{background:#e8e7e4;font-weight:600}
.site-nav ul{list-style:none;margin:0;padding:0 0 0 12px}.site-nav>ul{padding:0}
.site-results a small{display:block;color:#787774;font-size:12px}
.site-foot{color:#9b9a97;font-size:12px;margin-top:16px;padding:0 6px}
@media (max-width:800px){.site{grid-template-columns:1fr}.site-nav{position:static;height:auto;border-right:0;border-bottom:1px solid #e9e9e7}main{padding:24px 18px 80px!important}}
@media (prefers-color-scheme:dark){body{background:#191919;color:#e3e2df}.site-nav{background:#202020;border-color:#2f2f2f}.site-nav a{color:#e3e2df}.site-nav a:hover,.site-nav a.current{background:#2c2c2c}.site-nav input{background:#252525;color:#e3e2df;border-color:#373737}}
`;

const SITE_JS = `(function(){var box=document.querySelector('[data-site-search]');var list=document.querySelector('[data-site-results]');if(!box||!list)return;var index=null;
function load(){if(index)return Promise.resolve(index);return fetch(box.dataset.index).then(function(r){return r.json()}).then(function(j){index=j;return j}).catch(function(){index=[];return index})}
box.addEventListener('input',function(){var q=box.value.trim().toLowerCase();if(!q){list.innerHTML='';return}load().then(function(items){var words=q.split(/\\s+/);var hits=items.filter(function(it){var t=(it.title+' '+it.text).toLowerCase();return words.every(function(w){return t.indexOf(w)>=0})}).slice(0,20);
list.innerHTML=hits.map(function(it){var i=it.text.toLowerCase().indexOf(words[0]);var s=i<0?it.text.slice(0,80):it.text.slice(Math.max(0,i-20),i+60);return '<a href="'+box.dataset.base+it.url+'">'+it.title.replace(/</g,'&lt;')+'<small>'+s.replace(/</g,'&lt;')+'</small></a>'}).join('')||'<small>'+box.dataset.none+'</small>'})})})();`;

/**
 * The files of the site: [{ name, data }] (data: string or Uint8Array). Options: title, robots (allow
 * search engines), favicon (an emoji or empty), language, untitled.
 */
export function buildSite(ws, rootId, { title = null, robots = false, favicon = '', language = 'ko', untitled = 'Untitled', noResults = '—', searchLabel = 'Search', preview = false } = {}) {
  // Preview: self-contained pages (styles, script, search index and pictures inside each page).
  if (preview) {
    const files = buildSite(ws, rootId, { title, robots, favicon, language, untitled, noResults, searchLabel });
    const by = new Map(files.map((f) => [f.name, f.data]));
    const indexUrl = `data:application/json;charset=utf-8,${encodeURIComponent(by.get('assets/search.json'))}`;
    const fileUrls = new Map();
    for (const f of files) if (f.name.startsWith('files/')) { const src = `file:${f.name.slice(6, 22)}`; fileUrls.set(f.name, ws.fileUrl(src)); }
    return files.filter((f) => f.name.endsWith('.html')).map((f) => ({
      name: f.name,
      data: f.data
        .replace(/<link rel="stylesheet" href="(\.\.\/)?assets\/site\.css">/, `<style>${SITE_CSS}</style>`)
        .replace(/<script src="(\.\.\/)?assets\/site\.js"><\/script>/, `<script>${SITE_JS}</script>`)
        .replace(/data-index="[^"]*"/, `data-index="${indexUrl}"`)
        .replace(/(?:\.\.\/)?(files\/[^"')\s]+)/g, (m, name) => fileUrls.get(name) ?? m),
    }));
  }
  const pages = sitePages(ws, rootId);
  const root = ws.page(rootId);
  const siteTitle = title || ws.title(rootId, untitled);
  const pathOf = (id) => (id === rootId ? 'index.html' : `p/${id}.html`);
  const inSite = new Set(pages.map((p) => p.id));
  const files = new Map();
  const fileEntries = [];
  const fileLink = (depth) => (src) => {
    const info = ws.fileInfo(src);
    if (!info) return ws.fileUrl(src);
    if (!files.has(src)) {
      const name = `files/${src.slice(5)}-${String(info.name).replace(/[^\w.-]+/g, '_').slice(-60)}`;
      files.set(src, name);
      const match = /^data:[^;,]*(;base64)?,(.*)$/s.exec(info.data ?? '');
      if (match) {
        const bytes = match[1] ? Uint8Array.from(typeof atob === 'function' ? atob(match[2]) : Buffer.from(match[2], 'base64').toString('binary'), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(match[2]));
        fileEntries.push({ name, data: bytes });
      }
    }
    return `${depth ? '../' : ''}${files.get(src)}`;
  };
  // Navigation tree (root and its sub-pages; database rows are reached from their database).
  const navTree = (id, depth, current, prefix) => {
    const page = ws.page(id);
    const kids = ws.childPages(id).filter((p) => inSite.has(p.id));
    const label = `${page.icon && !/^(file:|https?:|data:)/.test(page.icon) ? `${esc(page.icon)} ` : ''}${esc(ws.title(id, untitled))}`;
    return `<li><a href="${prefix}${pathOf(id)}" class="${id === current ? 'current' : ''}">${label}</a>${kids.length ? `<ul>${kids.map((k) => navTree(k.id, depth + 1, current, prefix)).join('')}</ul>` : ''}</li>`;
  };
  const index = [];
  const entries = [];
  for (const page of pages) {
    const depth = page.id === rootId ? 0 : 1;
    const prefix = depth ? '../' : '';
    const pageLink = (id) => (inSite.has(id) ? `${prefix}${pathOf(id)}` : '#');
    let html = pageToHtml(ws, page, { language, pageLink, fileLink: fileLink(depth), untitled });
    const head = `${robots ? '<meta name="robots" content="index,follow">' : '<meta name="robots" content="noindex,nofollow">'}
<meta name="generator" content="MyConcept"><link rel="stylesheet" href="${prefix}assets/site.css">${favicon ? `<link rel="icon" href="data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>${encodeURIComponent(favicon)}</text></svg>">` : ''}`;
    html = html.replace('</head>', `${head}</head>`).replace(/<title>[^<]*<\/title>/, `<title>${esc(ws.title(page.id, untitled))} · ${esc(siteTitle)}</title>`);
    const nav = `<nav class="site-nav"><h2>${favicon ? `${esc(favicon)} ` : ''}${esc(siteTitle)}</h2><input type="search" placeholder="${esc(searchLabel)}" data-site-search data-index="${prefix}assets/search.json" data-base="${prefix}" data-none="${esc(noResults)}"><div class="site-results" data-site-results></div><ul>${navTree(rootId, 0, page.id, prefix)}</ul><div class="site-foot">MyConcept</div></nav>`;
    html = html.replace(/<body([^>]*)>/, `<body$1><div class="site">${nav}<div class="site-page">`).replace('</body>', `</div></div><script src="${prefix}assets/site.js"></script></body>`);
    entries.push({ name: pathOf(page.id), data: html });
    index.push({ url: pathOf(page.id), title: ws.title(page.id, untitled), text: blocksText(page.blocks).replace(/\s+/g, ' ').slice(0, 4000) });
  }
  entries.push({ name: 'assets/site.css', data: SITE_CSS });
  entries.push({ name: 'assets/site.js', data: SITE_JS });
  entries.push({ name: 'assets/search.json', data: JSON.stringify(index) });
  entries.push({ name: 'robots.txt', data: robots ? 'User-agent: *\nAllow: /\n' : 'User-agent: *\nDisallow: /\n' });
  void root;
  return [...entries, ...fileEntries];
}

/** Publishing settings of a page (defaults filled in). */
export function publishSettings(ws, pageId, untitled = 'Untitled') {
  const page = ws.page(pageId);
  return { on: false, slug: slugify(ws.title(pageId, untitled)), title: ws.title(pageId, untitled), robots: false, favicon: page?.icon && !/^(file:|https?:|data:)/.test(page.icon) ? page.icon : '', at: null, ...(page?.publish ?? {}) };
}
