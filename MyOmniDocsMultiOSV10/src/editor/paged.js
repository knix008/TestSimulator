// Printing and PDF of a page the print view cannot cut by itself — vertical writing and manuscript paper:
// the document's HTML made into one block a page (as large as the paper, with its margins, header,
// footer and grid inside), so the printer, the print preview and the PDF pages of the browser all show
// the same. Each page holds only the blocks that stand on it.
import { gridSvg, isSpecial } from './papers.js';

const MM = 96 / 25.4;
const GAP = 40;
/** Two frames drawn (a page out of sight draws none: not longer than a moment). */
const frames = () => Promise.race([new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); }), new Promise((resolve) => { setTimeout(resolve, 250); })]);

/** The blocks of the cover page at the start of a page's body, its page break included ([]: none). */
function coverOf(body) {
  const list = [...body.children].filter((el) => !el.matches('.doc-header, .doc-footer'));
  const end = list.findIndex((el) => el.matches('hr.page-break'));
  const blocks = end > 0 ? list.slice(0, end + 1) : [];
  return blocks.some((el) => el.querySelector(`.ctl[data-ctl*='"tag":"cover-']`)) ? blocks : [];
}

/** The document's HTML with its cover page on a sheet without margins (the page rule "cover" of the print window), so the picture reaches the edges of the paper. */
export function coverOnPaper(html, page) {
  if (!html.includes('cover-')) return html;
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const blocks = coverOf(parsed.body);
  if (!blocks.length) return html;
  const sheet = parsed.createElement('section');
  // (A hair lower than the paper: one exactly as tall would start a blank page.)
  sheet.style.cssText = `page: cover; position: relative; box-sizing: border-box; overflow: hidden; break-after: page; width: ${page.width}mm; height: ${page.height - 0.2}mm; padding: ${page.marginTop}mm ${page.marginRight}mm ${page.marginBottom}mm ${page.marginLeft}mm;`;
  blocks[0].before(sheet);
  blocks.pop().remove();
  sheet.append(...blocks);
  return `<!DOCTYPE html>${parsed.documentElement.outerHTML}`;
}

/** The document's style sheet with its html and body rules on classes (the pages' text flows). */
const scoped = (css) => css.replace(/(^|[\s,}>(])html(?=[\s,{.:#[>)])/g, '$1.pd-root').replace(/(^|[\s,}>(])body(?=[\s,{.:#[>)])/g, '$1.pd-flow');

/**
 * html: the core's whole HTML of a document; page: its page setup (mm). part(index, kind): the HTML of
 * the header or footer of page `index` ('' : none); pages is told before they are asked for.
 * → { html, page: { width, height, margins: [0, 0, 0, 0] }, pages } for the print window and htmlPages.
 */
export async function pagedHtml(html, page, { part = () => '', counted = () => {} } = {}) {
  if (!isSpecial(page)) return null;
  const areaW = (page.width - page.marginLeft - page.marginRight) * MM;
  const areaH = (page.height - page.marginTop - page.marginBottom) * MM;
  const vertical = Boolean(page.vertical);
  const line = vertical ? areaH : areaW;
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  for (const el of parsed.body.querySelectorAll(':scope > .doc-header, :scope > .doc-footer')) el.remove();
  const css = scoped([...parsed.querySelectorAll('style')].map((s) => s.textContent).join('\n').replace(/@page[^{]*\{[^}]*\}/g, ''));
  const own = `
@page { size: ${page.width}mm ${page.height}mm; margin: 0; }
.pd-root { margin: 0; padding: 0; }
.pd-page { position: relative; box-sizing: border-box; width: ${page.width}mm; height: ${page.height}mm; overflow: hidden; break-after: page; break-inside: avoid; }
.pd-page:last-child { break-after: auto; }
.pd-area { position: absolute; left: ${page.marginLeft}mm; top: ${page.marginTop}mm; width: ${areaW}px; height: ${areaH}px; overflow: hidden; }
.pd-grid { position: absolute; left: 0; top: 0; width: ${areaW}px; height: ${areaH}px; display: block; }
.pd-flow.pd-flow { position: absolute; left: 0; top: 0; box-sizing: border-box; margin: 0 !important; padding: 0 !important; max-width: none !important; min-height: 0 !important; width: ${areaW}px; height: ${areaH}px; column-width: ${line}px; column-gap: ${GAP}px; column-count: auto; column-fill: auto; column-rule: none; background: none !important; }
.pd-flow > :first-child { margin-block-start: 0 !important; }
.pd-flow hr.page-break, .pd-flow hr.section-break, .pd-flow .page-break { break-after: column !important; border: 0; margin: 0; height: 0; width: 0; visibility: hidden; }
.pd-space { margin: 0 !important; padding: 0 !important; border: 0 !important; }
.pd-head, .pd-foot { position: absolute; left: ${page.marginLeft}mm; right: ${page.marginRight}mm; font-size: 9pt; }
.pd-head { top: ${page.headerDistance ?? 12.7}mm; } .pd-foot { bottom: ${page.footerDistance ?? 12.7}mm; }
.pd-head p, .pd-foot p { margin: 0; }`;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:-30000px;top:0;width:${Math.ceil(areaW)}px;height:${Math.ceil(areaH)}px;border:0;visibility:hidden;`;
  document.body.appendChild(frame);
  try {
    const d = frame.contentDocument;
    d.open();
    d.write(`<!DOCTYPE html><html lang="${parsed.documentElement.lang || ''}"><head><meta charset="utf-8"><style>${css}${own} body { margin: 0; }</style></head><body class="pd-root"><div class="pd-flow ${parsed.body.className}">${parsed.body.innerHTML}</div></body></html>`);
    d.close();
    await Promise.all([...d.images].map((img) => (img.complete ? null : new Promise((resolve) => { img.onload = resolve; img.onerror = resolve; }))));
    await d.fonts?.ready?.catch?.(() => {});
    await frames();
    const flow = d.querySelector('.pd-flow');
    const cover = new Set(coverOf(flow));
    const origin = flow.getBoundingClientRect();
    const step = line + GAP;
    const blocks = [...flow.children].map((el) => {
      const rects = [...el.getClientRects()].filter((r) => r.width || r.height);
      if (!rects.length) return { el, first: null };
      const along = rects.map((r) => (vertical ? r.top - origin.top : r.left - origin.left));
      const pageOf = (v) => Math.max(0, Math.floor((v + 1) / step));
      const first = Math.min(...along.map(pageOf));
      const head = rects[along.findIndex((v) => pageOf(v) === first)];
      return { el, first, last: Math.max(...along.map(pageOf)), offset: Math.max(0, vertical ? origin.right - head.right : head.top - origin.top) };
    });
    // A block with no box of its own (an empty break) goes with the one before it.
    let at = 0;
    for (const b of blocks) { if (b.first === null) { b.first = at; b.last = at; b.bare = true; } at = b.last; }
    const pages = Math.max(1, ...blocks.filter((b) => !b.bare).map((b) => b.last + 1));
    counted(pages);
    const grid = gridSvg(page);
    const gridImage = grid ? `<img class="pd-grid" alt="" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(grid)}">` : '';
    const out = [];
    for (let i = 0; i < pages; i += 1) {
      const here = blocks.filter((b) => b.first <= i && b.last >= i);
      const lead = here.find((b) => !b.bare);
      const from = lead ? lead.first : i;
      const shown = lead ? here.slice(here.indexOf(lead)) : [];
      const space = lead && lead.offset > 0.5 ? `<div class="pd-space" style="block-size:${lead.offset.toFixed(3)}px"></div>` : '';
      const shift = (i - from) * step;
      const markup = shown.map((b) => {
        if (b !== lead || !space) return b.el.outerHTML;
        const copy = b.el.cloneNode(true);
        copy.style.setProperty('margin-block-start', '0', 'important');
        return copy.outerHTML;
      }).join('');
      const [head, foot] = [part(i, 'header'), part(i, 'footer')];
      out.push(`<section class="pd-page">${gridImage ? `<div class="pd-area">${gridImage}</div>` : ''}<div class="pd-area"${shown.length && shown.every((b) => cover.has(b.el)) ? ' style="overflow:visible"' : ''}><div class="pd-flow ${parsed.body.className}" style="${vertical ? 'top' : 'left'}:${(-shift).toFixed(3)}px">${space}${markup}</div></div>${head ? `<div class="pd-head">${head}</div>` : ''}${foot ? `<div class="pd-foot">${foot}</div>` : ''}</section>`);
    }
    return {
      html: `<!DOCTYPE html><html lang="${parsed.documentElement.lang || ''}"><head><meta charset="utf-8"><title>${parsed.title.replace(/[<&]/g, '')}</title><style>${css}${own}</style></head><body class="pd-root">${out.join('')}</body></html>`,
      page: { width: page.width, height: page.height, margins: [0, 0, 0, 0] },
      pages,
    };
  } finally {
    frame.remove();
  }
}
