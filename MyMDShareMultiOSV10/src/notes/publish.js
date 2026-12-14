// Notes out of the app: one note as a web page, one note (or several) as a PDF, and a whole set
// of notes as a web site that works offline (Share › Web site: a ZIP with a page per note, a
// file tree, backlinks, tags and a search box). Everything is drawn here, nothing is uploaded.
import { escapeHtml } from '../domain/markdown.js';
import { basename, dirname, isNote, relativePath, stem } from '../domain/paths.js';
import { base64ToBytes } from '../platform/vault.js';
import { renderForExport } from './render.js';
import { pdfFromJpegs } from '../export/files.js';

/** The look of exported pages, printing and the shared site (light; prints well). */
export const EXPORT_CSS = `
:root{--text:#1f2328;--muted:#656d76;--line:#d0d7de;--accent:#5b4fd6;--code-bg:#f6f8fa;--mark:#fff3a3}
*{box-sizing:border-box}
body{margin:0;font:16px/1.6 "Segoe UI","Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif;color:var(--text);background:#fff}
.page{max-width:760px;margin:0 auto;padding:32px 28px 64px}
h1,h2,h3,h4,h5,h6{line-height:1.3;margin:1.4em 0 .5em}
h1{font-size:2em}h2{font-size:1.6em}h3{font-size:1.3em}
.note-title{font-size:2.2em;margin-top:.2em}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.internal-link.is-unresolved{opacity:.6}
a.tag{background:rgba(91,79,214,.1);border-radius:10px;padding:0 6px;font-size:.9em}
code{font-family:Consolas,"D2Coding",Menlo,monospace;background:var(--code-bg);border-radius:4px;padding:.1em .3em;font-size:.9em}
pre{background:var(--code-bg);border:1px solid var(--line);border-radius:6px;padding:12px 14px;overflow:auto}
pre code{background:none;padding:0}
blockquote{margin:1em 0;padding:.2em 1em;border-left:4px solid var(--line);color:var(--muted)}
table{border-collapse:collapse;margin:1em 0}th,td{border:1px solid var(--line);padding:6px 10px}th{background:var(--code-bg)}
img,video{max-width:100%}iframe{width:100%;min-height:480px;border:1px solid var(--line)}
hr{border:0;border-top:1px solid var(--line);margin:2em 0}
mark{background:var(--mark)}
ul.contains-task-list{list-style:none;padding-left:1.2em}.task-list-item input{margin-right:.4em}
.callout{border-left:4px solid var(--callout,#0090ff);background:color-mix(in srgb,var(--callout,#0090ff) 8%,#fff);border-radius:6px;padding:8px 14px;margin:1em 0}
.callout-title{display:flex;gap:6px;align-items:center;font-weight:600;color:var(--callout,#0090ff)}
.callout-title .icon{width:18px;height:18px}.callout summary{list-style:none;cursor:pointer}
.callout[data-callout=warning]{--callout:#f76b15}.callout[data-callout=danger],.callout[data-callout=failure],.callout[data-callout=bug]{--callout:#e5484d}
.callout[data-callout=success]{--callout:#30a46c}.callout[data-callout=tip]{--callout:#12a594}.callout[data-callout=question]{--callout:#d6a000}
.callout[data-callout=example]{--callout:#8e4ec6}.callout[data-callout=quote]{--callout:#8a8f98}.callout[data-callout=abstract]{--callout:#0bd8b6}
.markdown-embed{border-left:3px solid var(--accent);padding:4px 14px;margin:1em 0}.markdown-embed-title{font-weight:600;color:var(--muted);font-size:.9em}
.metadata-container{border:1px solid var(--line);border-radius:6px;padding:8px 12px;margin-bottom:1.5em;font-size:.9em}
.metadata-title{display:none}.metadata-properties th{text-align:left;background:none;border:0;color:var(--muted);font-weight:500;padding:2px 12px 2px 0}.metadata-properties td{border:0;padding:2px 0}
.metadata-properties .icon{display:none}.prop-pill{display:inline-block;background:var(--code-bg);border-radius:10px;padding:0 8px;margin:0 4px 2px 0}
.footnotes{font-size:.9em;color:var(--muted)}
.math-block{text-align:center;margin:1em 0;overflow-x:auto}
.diagram-block svg{max-width:100%;height:auto}
.embedded-query{border:1px solid var(--line);border-radius:6px;padding:8px 12px}.query-head{font-weight:600;color:var(--muted)}.query-line{font-size:.85em;color:var(--muted)}
.icon{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;vertical-align:-3px}
.tok-keyword{color:#cf222e}.tok-string{color:#0a3069}.tok-comment{color:#6e7781;font-style:italic}.tok-number{color:#0550ae}.tok-function{color:#8250df}.tok-type{color:#953800}.tok-tag{color:#116329}.tok-attr{color:#0550ae}.tok-operator{color:#cf222e}.tok-meta{color:#8250df}.tok-inserted{color:#116329;background:#dafbe1}.tok-deleted{color:#82071e;background:#ffebe9}
.dg-node rect,.dg-node polygon,.dg-node ellipse,.dg-node path{fill:#eef0ff;stroke:#5b4fd6}.dg-edge{stroke:#57606a;fill:none}.dg-label{fill:#1f2328;font-size:13px}
@media print{.page{max-width:none;padding:0}a{color:inherit}pre,blockquote,table,.callout,img{break-inside:avoid}h1,h2,h3{break-after:avoid}}
`;

const SITE_CSS = `${EXPORT_CSS}
.site{display:flex;min-height:100vh}
.site-nav{width:280px;flex:none;border-right:1px solid var(--line);padding:16px;position:sticky;top:0;height:100vh;overflow:auto;background:#fafbfc;font-size:14px}
.site-nav h2{font-size:15px;margin:0 0 10px}.site-nav input{width:100%;padding:6px 8px;border:1px solid var(--line);border-radius:6px;margin-bottom:10px}
.site-nav ul{list-style:none;padding-left:12px;margin:0}.site-nav>ul{padding-left:0}.site-nav li{margin:2px 0}.site-nav .folder{font-weight:600;color:var(--muted)}
.site-nav a.current{font-weight:700}
.site-main{flex:1;min-width:0}
.site-backlinks{border-top:1px solid var(--line);margin-top:3em;padding-top:1em;font-size:.95em}
.site-backlinks h3{font-size:1em;color:var(--muted)}
@media (max-width:800px){.site{display:block}.site-nav{width:auto;height:auto;position:static}}
`;

const page = (title, body, css = EXPORT_CSS, lang = 'ko') => `<!DOCTYPE html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${css}</style></head>
<body>${body}</body></html>`;

/** One note as a stand-alone web page (pictures inlined). */
export async function noteHtmlDocument(session, path, { lang = 'ko', strictLineBreaks = false } = {}) {
  const text = await session.read(path);
  const { html } = await renderForExport(session, path, text, { strictLineBreaks });
  return page(stem(path), `<main class="page"><h1 class="note-title">${escapeHtml(stem(path))}</h1>${html}</main>`, EXPORT_CSS, lang);
}

/** The HTML of notes for printing / PDF: each note starts a new page. */
export async function notesPrintHtml(session, paths, { strictLineBreaks = false, titles = true } = {}) {
  const parts = [];
  for (const path of paths) {
    const text = await session.read(path);
    const { html } = await renderForExport(session, path, text, { strictLineBreaks });
    parts.push(`<article class="print-note">${titles ? `<h1 class="note-title">${escapeHtml(stem(path))}</h1>` : ''}${html}</article>`);
  }
  return parts.join('<div class="page-break"></div>');
}

/**
 * The shared web site: [{ name, data }] for a ZIP. `paths`: the notes to include (links to notes
 * left out become plain text). Pictures and other files the notes use go along under assets/.
 */
export async function buildSite(session, paths, { title = session.name, lang = 'ko', labels = {}, strictLineBreaks = false } = {}) {
  const included = new Set(paths.filter(isNote));
  const pageOf = (path) => `${path.replace(/\.md$/i, '')}.html`.split('/').map((p) => encodeURIComponent(p)).join('/');
  const assets = new Map();
  const entries = [];
  const tree = navTree([...included]);
  for (const path of included) {
    const text = await session.read(path);
    const here = pageOf(path);
    const rel = (target) => relativePath(here, target).replace(/^\.\//, '');
    const { html } = await renderForExport(session, path, text, {
      strictLineBreaks,
      linkHref: (target, sub) => (included.has(target) ? `${rel(pageOf(target))}${sub ? `#${encodeURIComponent(sub)}` : ''}` : null),
      assetHref: (asset) => { const name = `assets/${asset}`; assets.set(asset, name); return rel(name.split('/').map((p) => encodeURIComponent(p)).join('/')); },
    });
    const backlinks = session.index.backlinks(path).filter((b) => included.has(b.source));
    const back = backlinks.length ? `<section class="site-backlinks"><h3>${escapeHtml(labels.backlinks ?? 'Backlinks')}</h3><ul>${backlinks.map((b) => `<li><a href="${rel(pageOf(b.source))}">${escapeHtml(stem(b.source))}</a></li>`).join('')}</ul></section>` : '';
    const nav = `<nav class="site-nav"><h2><a href="${rel('index.html')}">${escapeHtml(title)}</a></h2><input type="search" placeholder="${escapeHtml(labels.search ?? 'Search')}" oninput="filterNav(this.value)">${navHtml(tree, rel, pageOf, path)}</nav>`;
    entries.push({ name: decodeURIComponent(here), data: page(`${stem(path)} — ${title}`, `<div class="site">${nav}<main class="site-main"><div class="page"><h1 class="note-title">${escapeHtml(stem(path))}</h1>${html}${back}</div></main></div>${NAV_SCRIPT}`, SITE_CSS, lang) });
  }
  const home = [...included].find((p) => /^(index|home|readme|welcome|홈|시작)\.md$/i.test(basename(p))) ?? null;
  const indexBody = `<div class="site"><nav class="site-nav"><h2>${escapeHtml(title)}</h2><input type="search" placeholder="${escapeHtml(labels.search ?? 'Search')}" oninput="filterNav(this.value)">${navHtml(tree, (p) => p, pageOf, null)}</nav>
    <main class="site-main"><div class="page"><h1 class="note-title">${escapeHtml(title)}</h1>${home ? `<p><a href="${pageOf(home)}">${escapeHtml(stem(home))}</a></p>` : ''}<p>${escapeHtml(labels.count ?? '')}</p></div></main></div>${NAV_SCRIPT}`;
  entries.unshift({ name: 'index.html', data: page(title, indexBody, SITE_CSS, lang) });
  for (const [asset, name] of assets) {
    try { entries.push({ name, data: base64ToBytes(await session.vault.readBase64(asset)) }); } catch { /* missing file: skipped */ }
  }
  return entries;
}

const NAV_SCRIPT = `<script>function filterNav(q){q=q.toLowerCase();document.querySelectorAll('.site-nav li[data-name]').forEach(function(li){li.style.display=!q||li.dataset.name.indexOf(q)>=0?'':'none';});}</script>`;

function navTree(paths) {
  const root = { folders: new Map(), files: [] };
  for (const path of paths.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
    let node = root;
    const parts = path.split('/');
    for (const part of parts.slice(0, -1)) {
      if (!node.folders.has(part)) node.folders.set(part, { folders: new Map(), files: [] });
      node = node.folders.get(part);
    }
    node.files.push(path);
  }
  return root;
}

function navHtml(node, rel, pageOf, current) {
  const folders = [...node.folders].map(([name, child]) => `<li><span class="folder">${escapeHtml(name)}</span>${navHtml(child, rel, pageOf, current)}</li>`).join('');
  const files = node.files.map((p) => `<li data-name="${escapeHtml(stem(p).toLowerCase())}"><a href="${rel(pageOf(p))}"${p === current ? ' class="current"' : ''}>${escapeHtml(stem(p))}</a></li>`).join('');
  return `<ul>${folders}${files}</ul>`;
}

// ───────────────────────── PDF (pages drawn as pictures: every script and font prints as shown)

const A4 = { width: 595.28, height: 841.89 };
const LETTER = { width: 612, height: 792 };
export const PAPER_SIZES = { A4, Letter: LETTER, A5: { width: 419.53, height: 595.28 }, Legal: { width: 612, height: 1008 } };

/**
 * PDF bytes of `html` laid out on pages of `paper` with `margin` (points). Blocks are not cut
 * where it can be helped: a page ends before a block that would not fit.
 */
export async function htmlToPdf(html, { paper = 'A4', margin = 48, title = '', scale = 2, css = EXPORT_CSS } = {}) {
  const size = PAPER_SIZES[paper] ?? A4;
  const pxPerPt = 96 / 72;
  const width = Math.round((size.width - margin * 2) * pxPerPt);
  const height = Math.round((size.height - margin * 2) * pxPerPt);
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;visibility:hidden;`;
  host.innerHTML = `<style>${css}</style><div class="page" style="max-width:none;padding:0;margin:0">${html}</div>`;
  document.body.append(host);
  await Promise.all([...host.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; }))));
  await document.fonts?.ready;
  const content = host.querySelector('.page');
  const total = content.scrollHeight;
  // Page breaks before blocks that would cross the bottom, and at forced breaks.
  const tops = [];
  const blocks = [...content.querySelectorAll(':scope > *, :scope > article > *')].filter((el) => el.tagName !== 'ARTICLE');
  for (const el of blocks) tops.push({ top: el.offsetTop, bottom: el.offsetTop + el.offsetHeight, force: el.classList.contains('page-break') || el.previousElementSibling?.classList?.contains('page-break') });
  const starts = [0];
  let start = 0;
  for (const b of tops) {
    if (b.force && b.top > start) { start = b.top; starts.push(start); continue; }
    if (b.bottom - start > height) {
      start = b.top > start && b.bottom - b.top <= height ? b.top : start + height;
      while (b.bottom - start > height) { starts.push(start); start += height; }
      starts.push(start);
    }
  }
  const unique = [...new Set(starts)].filter((s) => s < total).sort((a, b) => a - b);
  const serialized = new XMLSerializer().serializeToString(host);
  host.remove();
  const pages = [];
  for (let i = 0; i < unique.length; i++) {
    const top = unique[i];
    const end = unique[i + 1] ?? total;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px;height:${height}px;overflow:hidden;background:#fff"><div style="transform:translateY(${-top}px);clip-path:inset(${top}px 0 ${Math.max(0, total - end)}px 0)">${serialized.replace(/position:fixed;left:-10000px;top:0;/, '').replace('visibility:hidden;', '')}</div></div></foreignObject></svg>`;
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode().catch(() => new Promise((r) => { img.onload = r; img.onerror = r; }));
    const pw = Math.round(size.width * scale * pxPerPt);
    const ph = Math.round(size.height * scale * pxPerPt);
    const canvas = document.createElement('canvas');
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, pw, ph);
    const m = margin * pxPerPt * scale;
    ctx.drawImage(img, m, m, width * scale, height * scale);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
    pages.push({ width: pw, height: ph, jpeg: new Uint8Array(await blob.arrayBuffer()) });
  }
  return pdfFromJpegs(pages, { title, pageWidth: size.width, pageHeight: size.height });
}

export { dirname };
