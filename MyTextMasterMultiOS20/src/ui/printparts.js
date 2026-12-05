// The printed document's own pages and running texts, put into the page's HTML:
//   cover   — the title and the document's information (the fields chosen for printing)
//   toc     — the headings (to the chosen depth) with dot leaders and their page numbers
//   figures — every picture / figure, numbered ("그림 3. caption"), with its page number
// and the @page CSS for the header, footer and page numbers (domain/printdecor.js).
// Each part is a <section class="mt-part"> that starts a new page when printed. The page numbers in
// the contents are measured: the page is laid out at the printable width in a hidden frame, each part
// pushed to the top of the next page as printing does, and every target's top gives its page.
import { pageDecorCss } from '../domain/printdecor.js';
import { today as todayText } from '../domain/docmeta.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export const PARTS_CSS = `
.mt-part{white-space:normal}
.mt-part+.mt-part{break-before:page;page-break-before:always}
.mt-cover{text-align:center;padding-top:14em;font-family:inherit}
.mt-cover-title{font-size:2.6em;line-height:1.25;margin:0 0 .35em;padding:0;border:0;font-weight:700}
.mt-cover-subtitle{font-size:1.35em;color:#555;margin:0 0 2.2em}
.mt-cover-desc{max-width:34em;margin:0 auto 2.4em;color:#444;line-height:1.6}
.mt-cover-meta{margin:2.5em auto 0;border-collapse:collapse;font-size:1.02em;min-width:18em}
.mt-cover-meta th,.mt-cover-meta td{border:0;border-bottom:1px solid #ddd;padding:.42em .9em;text-align:left;background:none}
.mt-cover-meta th{color:#666;font-weight:600;white-space:nowrap;width:1%}
.mt-index-title{font-size:1.6em;margin:0 0 .8em;padding-bottom:.25em;border-bottom:2px solid #ddd}
.mt-index{list-style:none;margin:0;padding:0}
.mt-index li{display:flex;align-items:baseline;gap:.4em;margin:.28em 0;break-inside:avoid}
.mt-index a{color:inherit;text-decoration:none;flex:0 1 auto;overflow-wrap:anywhere}
.mt-index .mt-lead{flex:1 1 2em;border-bottom:1.5px dotted #999;transform:translateY(-.3em);min-width:1.5em}
.mt-index .mt-pg{flex:none;min-width:1.6em;text-align:right;color:#444;font-variant-numeric:tabular-nums}
.mt-index .l1{font-weight:700;margin-top:.55em}
.mt-index .l2{padding-left:1.4em}.mt-index .l3{padding-left:2.8em}.mt-index .l4{padding-left:4.2em}.mt-index .l5{padding-left:5.6em}.mt-index .l6{padding-left:7em}
.mt-index.no-pages .mt-lead,.mt-index.no-pages .mt-pg{display:none}
.mt-empty{color:#777}
.mt-fig-caption{text-align:center;color:#555;font-size:.92em;margin:.3em 0 1em}
`;

/** The headings of the body (to `depth`), each with an id. */
function headingsOf(body, depth) {
  const list = [];
  let n = 0;
  for (const h of body.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const level = Number(h.tagName[1]);
    if (level > depth) continue;
    if (!h.id) h.id = `mt-h-${n}`;
    n += 1;
    const text = h.textContent.replace(/\s+/g, ' ').trim();
    if (text) list.push({ id: h.id, level, text });
  }
  const top = Math.min(...list.map((x) => x.level), 6);
  return list.map((x) => ({ ...x, level: x.level - top + 1 }));
}

/** The pictures of the body, numbered, each with an id and a caption line under it when it has none. */
function figuresOf(doc, body, figureWord) {
  const list = [];
  let n = 0;
  for (const el of body.querySelectorAll('figure, img, svg')) {
    if (el.tagName === 'IMG' && el.closest('figure')) continue;
    if (el.tagName.toLowerCase() === 'svg' && (el.closest('figure') || el.closest('svg') !== el || (el.getAttribute('width') && Number(el.getAttribute('width')) < 48))) continue;
    n += 1;
    if (!el.id) el.id = `mt-fig-${n}`;
    const caption = (el.tagName === 'FIGURE' ? el.querySelector('figcaption')?.textContent : el.getAttribute('alt') || el.getAttribute('title') || el.querySelector?.('title')?.textContent) ?? '';
    const text = caption.replace(/\s+/g, ' ').trim();
    const label = `${figureWord} ${n}${text ? `. ${text}` : ''}`;
    // A picture without a figure gets its numbered caption under it (only in the printed copy).
    if (el.tagName !== 'FIGURE') {
      const cap = doc.createElement('p');
      cap.className = 'mt-fig-caption';
      cap.textContent = label;
      const block = el.parentElement && el.parentElement !== body && el.parentElement.children.length === 1 && el.parentElement.tagName === 'P' ? el.parentElement : el;
      block.after(cap);
    } else {
      const fc = el.querySelector('figcaption');
      if (fc && !/^\s*\S+\s+\d+\./.test(fc.textContent)) fc.textContent = label;
      else if (!fc) { const c = doc.createElement('figcaption'); c.textContent = label; el.append(c); }
    }
    list.push({ id: el.id, text: label });
  }
  return list;
}

const indexList = (items, numbers, cls = '') => `<ul class="mt-index ${cls} ${numbers ? '' : 'no-pages'}">${items.map((x) => `<li class="l${x.level ?? 2}"><a href="#${esc(x.id)}">${esc(x.text)}</a><span class="mt-lead"></span><span class="mt-pg" data-mt-target="${esc(x.id)}"></span></li>`).join('')}</ul>`;

/**
 * The page's HTML with the chosen parts, their CSS and the @page CSS. `pageMap` ({ id: page }) fills the
 * contents' page numbers; without it they stay empty until measurePages() fills them.
 * d: decorFromSettings() plus d.labels = { toc, figures, figure, empty, emptyFigures, fields: { author: '작성자' … } }.
 */
export function composeHtml(html, d, { pageMap = null, font = '', today = todayText() } = {}) {
  const doc = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  const body = doc.body;
  const L = d.labels ?? {};
  const wrap = doc.createElement('div');
  wrap.className = 'mt-part mt-body';
  wrap.append(...body.childNodes);
  body.append(wrap);
  const parts = [];
  if (d.cover) {
    const m = d.meta ?? {};
    const title = m.title || d.file || '';
    const rows = (d.show ?? []).filter((f) => !['subtitle', 'description'].includes(f) && m[f]).map((f) => `<tr><th>${esc(L.fields?.[f] ?? f)}</th><td>${esc(m[f])}</td></tr>`).join('');
    parts.push(`<section class="mt-part mt-cover" data-mt-part="cover"><h1 class="mt-cover-title">${esc(title)}</h1>${(d.show ?? []).includes('subtitle') && m.subtitle ? `<p class="mt-cover-subtitle">${esc(m.subtitle)}</p>` : ''}${(d.show ?? []).includes('description') && m.description ? `<p class="mt-cover-desc">${esc(m.description)}</p>` : ''}${rows ? `<table class="mt-cover-meta">${rows}</table>` : ''}</section>`);
  }
  if (d.toc) {
    const heads = headingsOf(wrap, d.tocDepth ?? 3);
    parts.push(`<section class="mt-part mt-toc" data-mt-part="toc"><h2 class="mt-index-title">${esc(L.toc ?? 'Contents')}</h2>${heads.length ? indexList(heads, d.tocNumbers) : `<p class="mt-empty">${esc(L.empty ?? '')}</p>`}</section>`);
  }
  if (d.figures) {
    const figs = figuresOf(doc, wrap, L.figure ?? 'Figure');
    parts.push(`<section class="mt-part mt-figures" data-mt-part="figures"><h2 class="mt-index-title">${esc(L.figures ?? 'Figures')}</h2>${figs.length ? indexList(figs.map((x) => ({ ...x, level: 2 })), d.tocNumbers, 'mt-fig-index') : `<p class="mt-empty">${esc(L.emptyFigures ?? '')}</p>`}</section>`);
  }
  if (parts.length) wrap.insertAdjacentHTML('beforebegin', parts.join(''));
  if (pageMap) fillNumbers(doc, pageMap);
  const style = doc.createElement('style');
  style.setAttribute('data-mt-decor', '');
  style.textContent = PARTS_CSS + pageDecorCss(d, { today, font });
  doc.head.append(style);
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

function fillNumbers(doc, pageMap) {
  for (const el of doc.querySelectorAll('[data-mt-target]')) {
    const page = pageMap[el.dataset.mtTarget];
    el.textContent = page ? String(page) : '';
  }
}

/** Each part pushed to the top of the next page (what break-before:page does when printing). Screen only. */
export function alignParts(doc, pageH) {
  const win = doc.defaultView;
  for (const part of doc.querySelectorAll('.mt-part')) part.style.marginTop = '';
  for (const part of [...doc.querySelectorAll('.mt-part')].slice(1)) {
    const top = part.getBoundingClientRect().top + (win?.scrollY ?? 0);
    const next = Math.ceil((top - 0.5) / pageH) * pageH;
    if (next > top + 0.5) part.style.marginTop = `${next - top}px`;
  }
}

/** { pageMap, pages } of the laid-out page (aligned already) whose pages are `pageH` px tall. */
export function pageMapOf(doc, pageH) {
  const win = doc.defaultView;
  const map = {};
  for (const el of doc.querySelectorAll('[data-mt-target]')) {
    const target = doc.getElementById(el.dataset.mtTarget);
    if (!target) continue;
    const top = target.getBoundingClientRect().top + (win?.scrollY ?? 0);
    map[el.dataset.mtTarget] = Math.floor(Math.max(0, top) / pageH) + 1;
  }
  const height = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0);
  return { pageMap: map, pages: Math.max(1, Math.ceil((height - 1) / pageH)) };
}

/**
 * Lays the composed page out in a hidden frame `width` × `pageH` CSS px (the printable area at 100 %)
 * and measures its page map. The page is left as it is (no zoom: the caller divides by the scale).
 */
export async function measurePages(html, width, pageH) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;left:-20000px;top:0;width:${Math.max(50, width)}px;height:${Math.max(50, pageH)}px;border:0;visibility:hidden`;
  document.body.append(frame);
  try {
    await new Promise((resolve) => { frame.addEventListener('load', resolve, { once: true }); frame.srcdoc = html; });
    const doc = frame.contentDocument;
    const until = Date.now() + 4000;
    while (Date.now() < until && [...doc.images].some((img) => !img.complete)) await new Promise((r) => setTimeout(r, 40));
    await Promise.race([doc.fonts?.ready, new Promise((r) => setTimeout(r, 800))]);
    alignParts(doc, pageH);
    return pageMapOf(doc, pageH);
  } finally {
    frame.remove();
  }
}
