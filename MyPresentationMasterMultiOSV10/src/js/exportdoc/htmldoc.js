// Package exportdoc — HTML document writer (DOM-free): one readable, responsive, print-friendly web page.
// Each slide is a <section> with its title (h2), text (paragraphs, nested ul / ol by level, links), tables
// as HTML tables (header cells, row / column spans), equations as MathML, pictures as <figure><img> and
// optional speaker notes. Colours and fonts come from the deck's theme; a dark scheme follows the
// reader's system; print starts every slide on a new page.
//   images: 'embed' (data: URIs, one self-contained file) | 'files' (`<folder>/…` next to the page)
//   slidesOnly: one slide picture per slide instead of its content
//   fragment: true → only the body markup (the document PDF prints it through printDoc.js)
// buildHtmlDocument(deck, opts) → { html, files: [{ name, data, mime }] }
import { pictureNames, slideAnchors, picturesOf } from './content.js';
import { bytesToBase64 } from '../core/util.js';
import { latexToMathML } from '../render/math.js';
import { resolveColor } from '../core/model.js';

const x = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const OL_TYPE = { '1.': '1', '1)': '1', 'a.': 'a', 'A.': 'A', 'i.': 'i', 'I.': 'I', 'a)': 'a', 'A)': 'A' };

export function runsHtml(runs, anchors) {
  return runs.map((r) => {
    if (r.math != null) { try { return latexToMathML(r.math, { display: false }); } catch { return `<code>${x(r.math)}</code>`; } }
    let s = x(r.text).replace(/\r?\n|\v/g, '<br>');
    if (r.sup) s = `<sup>${s}</sup>`;
    if (r.sub) s = `<sub>${s}</sub>`;
    if (r.u) s = `<u>${s}</u>`;
    if (r.s) s = `<s>${s}</s>`;
    if (r.i) s = `<em>${s}</em>`;
    if (r.b) s = `<strong>${s}</strong>`;
    const href = r.href || (r.slideRef && anchors?.get(r.slideRef) ? `#${anchors.get(r.slideRef)}` : null);
    if (href) s = `<a href="${x(href)}"${/^https?:/i.test(href) ? ' target="_blank" rel="noopener"' : ''}>${s}</a>`;
    return s;
  }).join('');
}

const alignAttr = (p) => (p.align && p.align !== 'left' ? ` style="text-align:${p.align === 'justify' ? 'justify' : p.align}"` : '');

/** Paragraphs → HTML; list paragraphs nest by level into ul / ol. */
export function parasHtml(paras, anchors) {
  let html = '';
  const stack = [];   // open lists: { tag, level }
  const closeTo = (n) => { while (stack.length > n) { html += `</li></${stack.pop().tag}>`; } };
  for (const p of paras) {
    const inner = runsHtml(p.runs, anchors);
    if (!p.list) { closeTo(0); html += `<p${alignAttr(p)}>${inner}</p>`; continue; }
    const tag = p.list;
    const lv = stack.length ? Math.min(p.level, stack[stack.length - 1].level + 1) : 0;
    while (stack.length && stack[stack.length - 1].level > lv) { html += `</li></${stack.pop().tag}>`; }
    const top = stack[stack.length - 1];
    if (top && top.level === lv && top.tag === tag) html += '</li><li>';
    else {
      if (top && top.level === lv) html += `</li></${stack.pop().tag}>`;
      const attrs = tag === 'ol' ? `${OL_TYPE[p.numStyle] && OL_TYPE[p.numStyle] !== '1' ? ` type="${OL_TYPE[p.numStyle]}"` : ''}${p.number && p.number !== 1 ? ` start="${p.number}"` : ''}` : '';
      html += `<${tag}${attrs}><li>`;
      stack.push({ tag, level: lv });
    }
    html += `<span${alignAttr(p)}>${inner}</span>`;
  }
  closeTo(0);
  return html;
}

export function tableHtml(tb, anchors) {
  const rows = tb.rows.map((r) => `<tr>${r.filter((c) => c.t === 'cell').map((c) => {
    const tag = c.header ? 'th' : 'td';
    const span = `${c.colSpan > 1 ? ` colspan="${c.colSpan}"` : ''}${c.rowSpan > 1 ? ` rowspan="${c.rowSpan}"` : ''}`;
    const inner = c.paras.length === 1 && !c.paras[0].list ? runsHtml(c.paras[0].runs, anchors) : parasHtml(c.paras, anchors);
    return `<${tag}${span}>${inner}</${tag}>`;
  }).join('')}</tr>`);
  const head = tb.header && rows.length ? `<thead>${rows[0]}</thead>` : '';
  return `<div class="tbl"><table>${head}<tbody>${rows.slice(head ? 1 : 0).join('')}</tbody></table></div>`;
}

function themeVars(theme) {
  const c = (k, d) => { try { return resolveColor(`theme:${k}`, theme) || d; } catch { return d; } };
  const fonts = theme?.fonts || {};
  const q = (f) => (f ? `'${String(f).replace(/'/g, '')}', ` : '');
  return { title: c('title', '#1f3864'), accent: c('accent1', '#2f6fdf'), accent2: c('accent2', '#e07b39'), link: c('link', '#1d4ed8'), head: `${q(fonts.heading)}'Segoe UI', 'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif`, body: `${q(fonts.body)}'Segoe UI', 'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif` };
}

/** Dark scheme text colours: a theme colour that is too dark on a dark page is lightened there. */
const lum = (hex) => { const m = /^#?([0-9a-f]{6})/i.exec(hex || ''); if (!m) return 0.5; const n = parseInt(m[1], 16); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255); };

export function documentCss(theme) {
  const v = themeVars(theme);
  const darkTitle = lum(v.title) < 0.25 ? '#e6edf7' : v.title;
  const darkLink = lum(v.link) < 0.2 ? '#7fb2ff' : v.link;
  return `:root{--bg:#ffffff;--text:#1d232b;--muted:#5d6672;--title:${v.title};--accent:${v.accent};--accent2:${v.accent2};--link:${v.link};--line:#d6dbe1;--soft:#f3f5f8;--notes:#fff8e6;--notes-line:#e8c66a;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#15181d;--text:#e3e7ec;--muted:#9aa4b1;--title:${darkTitle};--link:${darkLink};--line:#323943;--soft:#1e232a;--notes:#2a2618;--notes-line:#8a7432}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.65 ${v.body}}
main{max-width:920px;margin:0 auto;padding:24px 16px 64px}
header.doc{border-bottom:3px solid var(--accent);padding-bottom:12px;margin-bottom:20px}
header.doc h1{font:700 2rem/1.25 ${v.head};color:var(--title);margin:0 0 4px}
header.doc .meta{color:var(--muted);font-size:.9rem;margin:0}
nav.toc{background:var(--soft);border:1px solid var(--line);border-radius:8px;padding:10px 16px;margin:0 0 28px}
nav.toc h2{font:600 1rem ${v.head};margin:4px 0 6px;color:var(--muted)}nav.toc ol{margin:0;padding-left:1.4em;columns:2 260px}nav.toc a{color:var(--link);text-decoration:none}nav.toc a:hover{text-decoration:underline}
section.slide{padding:8px 0 20px;border-bottom:1px solid var(--line);margin-bottom:20px}
section.slide>h2{font:700 1.45rem/1.3 ${v.head};color:var(--title);margin:12px 0 10px}
section.slide>h2 .num{display:inline-block;min-width:2em;color:var(--accent);font-weight:600}
section.slide .section-name{color:var(--accent2);font-size:.8rem;text-transform:uppercase;letter-spacing:.06em;margin:0}
p{margin:.45em 0}ul,ol{margin:.35em 0;padding-left:1.6em}li{margin:.15em 0}
a{color:var(--link)}
figure{margin:12px 0;text-align:center}figure img{max-width:100%;height:auto;border-radius:4px}
figure.slidepic img{border:1px solid var(--line);box-shadow:0 1px 4px rgba(0,0,0,.12)}
figcaption{color:var(--muted);font-size:.85rem;margin-top:4px}
.tbl{overflow-x:auto;margin:10px 0}table{border-collapse:collapse;min-width:50%}
th,td{border:1px solid var(--line);padding:5px 10px;vertical-align:top;text-align:left}
th{background:var(--accent);color:#fff;font-weight:600}tbody tr:nth-child(even) td{background:var(--soft)}
.math{margin:10px 0;overflow-x:auto;text-align:center;font-size:1.15em}math{font-size:1.05em}
aside.notes{background:var(--notes);border-left:4px solid var(--notes-line);border-radius:4px;padding:6px 14px;margin:12px 0 0;font-size:.95rem}
aside.notes h3{font:600 .85rem ${v.head};color:var(--muted);margin:4px 0;text-transform:uppercase;letter-spacing:.05em}
@media (max-width:600px){body{font-size:15px}header.doc h1{font-size:1.6rem}section.slide>h2{font-size:1.25rem}nav.toc ol{columns:1}}
@media print{:root{--bg:#fff;--text:#000;--soft:#f4f4f4;--line:#bbb}body{font-size:11pt}main{max-width:none;padding:0}nav.toc{display:none}
section.slide{break-before:page;border:0}section.slide:first-of-type{break-before:auto}figure,table,aside.notes{break-inside:avoid}a{color:inherit}h2{break-after:avoid}}`;
}

/**
 * opts: { images: 'embed'|'files', slidesOnly, folder, notes: true, slideNumbers: true, toc: true, lang,
 *         fragment: false, labels: { notes, contents, slide } }
 */
export function buildHtmlDocument(deck, opts = {}) {
  const embed = opts.images !== 'files';
  const slidesOnly = !!opts.slidesOnly;
  const folder = opts.folder || 'files';
  const labels = { notes: 'Notes', contents: 'Contents', ...(opts.labels || {}) };
  const anchors = slideAnchors(deck);
  const pics = pictureNames(deck, picturesOf(deck, { slidesOnly }).filter((p) => p.file));
  const files = [];
  const src = (p) => {
    if (embed) return `data:${p.file.mime};base64,${bytesToBase64(p.file.data)}`;
    const name = `${folder}/${p.fileName}`;
    files.push({ name, data: p.file.data, mime: p.file.mime });
    return name.split('/').map(encodeURIComponent).join('/');
  };
  const figure = (p, cls = '') => {
    if (!p.file) return p.alt ? `<p class="missing">[${x(p.alt)}]</p>` : '';
    const w = Math.round(p.w || p.file.pxW || 0);
    return `<figure${cls ? ` class="${cls}"` : ''}><img src="${src(p)}" alt="${x(p.alt)}"${w ? ` width="${w}"` : ''} loading="eager"></figure>`;
  };
  let body = '';
  for (const s of deck.slides) {
    let inner = '';
    if (s.section) inner += `<p class="section-name">${x(s.section)}</p>`;
    inner += `<h2>${opts.slideNumbers !== false ? `<span class="num">${s.number}</span>` : ''}${runsHtml(s.titleRuns.map((r) => ({ ...r, b: false })), anchors) || x(s.title)}</h2>`;
    if (slidesOnly) inner += figure(s.slidePic, 'slidepic');
    else {
      let run = [];
      const flush = () => { if (run.length) { inner += parasHtml(run, anchors); run = []; } };
      for (const b of s.blocks) {
        if (b.t === 'p') { run.push(b); continue; }
        flush();
        if (b.t === 'table') inner += tableHtml(b, anchors);
        else if (b.t === 'math') { let m; try { m = latexToMathML(b.latex, { display: true }); } catch { m = `<code>${x(b.latex)}</code>`; } inner += `<div class="math">${m}</div>`; }
        else if (b.t === 'pic') inner += figure(b);
      }
      flush();
    }
    if (opts.notes !== false && s.notes.length) inner += `<aside class="notes"><h3>${x(labels.notes)}</h3>${parasHtml(s.notes, anchors)}</aside>`;
    body += `<section class="slide" id="${anchors.get(s.id)}">${inner}</section>\n`;
  }
  const meta = [deck.author, deck.date].filter(Boolean).map(x).join(' · ');
  const head = `<header class="doc"><h1>${x(deck.title || '')}</h1>${meta ? `<p class="meta">${meta}</p>` : ''}</header>`;
  if (opts.fragment) return { html: `${deck.title ? `<h1>${x(deck.title)}</h1>` : ''}${meta ? `<p>${meta}</p>` : ''}${body}`, files };
  const toc = opts.toc !== false && deck.slides.length > 1 ? `<nav class="toc"><h2>${x(labels.contents)}</h2><ol>${deck.slides.map((s) => `<li value="${s.number}"><a href="#${anchors.get(s.id)}">${x(s.title)}</a></li>`).join('')}</ol></nav>` : '';
  const html = `<!doctype html>
<html lang="${x(opts.lang || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="MySpeechMaster">
${deck.author ? `<meta name="author" content="${x(deck.author)}">\n` : ''}<title>${x(deck.title || 'Presentation')}</title>
<style>${documentCss(deck.theme)}</style>
</head>
<body>
<main>
${head}
${toc}
${body}</main>
</body>
</html>
`;
  return { html, files };
}
