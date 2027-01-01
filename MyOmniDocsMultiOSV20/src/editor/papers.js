// Manuscript paper (원고지, one letter a box) and vertical writing in the editor: the page's measures,
// the grid drawn on the sheets, the letters set to the boxes' pitch, and the pages of a vertical text.
// The same for print and PDF: editor/paged.js; the core's pagestyle.rs has the same measures.
import { keepSelection } from './fragments.js';

const MM = 96 / 25.4;
const PT = 96 / 72;
const LETTER = 0.66;

/** Is the document's page special (laid out here, printed by paged.js)? */
export const isSpecial = (page) => Boolean(page && (page.vertical || page.manuscript?.cols > 0 && page.manuscript?.rows > 0));

/** The boxes in px: { cols, rows, along, pitch, letter (pt), tall, areaW, areaH } (null: plain paper). */
export function boxesOf(page) {
  const m = page?.manuscript;
  if (!(m?.cols > 0 && m?.rows > 0)) return null;
  const w = (page.width - page.marginLeft - page.marginRight) * MM;
  const h = (page.height - page.marginTop - page.marginBottom) * MM;
  const [line, across] = page.vertical ? [h, w] : [w, h];
  const along = (line - 0.2) / m.cols;
  const pitch = (across - 0.2) / m.rows;
  return { cols: m.cols, rows: m.rows, along, pitch, letter: Math.floor((Math.min(along, pitch) * LETTER * 10) / PT) / 10, tall: Math.min(along, pitch * 0.96), areaW: w, areaH: h, color: m.color || '#c0504d' };
}

/** The grid of one page as an SVG (the size of the text area). */
export function gridSvg(page) {
  const b = boxesOf(page);
  if (!b) return '';
  const r = (v) => Math.round(v * 100) / 100;
  const d = [];
  const end = b.along * b.cols;
  for (let i = 0; i < b.rows; i += 1) {
    const mid = (i + 0.5) * b.pitch;
    const [a, z] = [mid - b.tall / 2, mid + b.tall / 2];
    const at = (v) => (page.vertical ? b.areaW - v : v);
    if (page.vertical) d.push(`M${r(at(a))} 0V${r(end)}M${r(at(z))} 0V${r(end)}`); else d.push(`M0 ${r(a)}H${r(end)}M0 ${r(z)}H${r(end)}`);
    for (let c = 0; c <= b.cols; c += 1) {
      const x = r(c * b.along);
      d.push(page.vertical ? `M${r(at(z))} ${x}H${r(at(a))}` : `M${x} ${r(a)}V${r(z)}`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" class="ms-grid" width="${r(b.areaW)}" height="${r(b.areaH)}" viewBox="0 0 ${r(b.areaW)} ${r(b.areaH)}" aria-hidden="true"><path d="${d.join('')}" fill="none" stroke="${b.color}" stroke-width="0.7"/></svg>`;
}

// ───────────────────────── the letters on their boxes

export const BOXED = 'data-ms';
const LEAVE = 'table, .toc, .shape, .math, .field, .enclose, .ruby, sup, pre, span[data-tab]';
/** Takes the spans of the boxes out of `root`. */
export function unbox(root) {
  const list = root.querySelectorAll(`[${BOXED}]`);
  for (const el of list) { const parent = el.parentNode; while (el.firstChild) parent.insertBefore(el.firstChild, el); el.remove(); }
  return list.length;
}

const widths = new Map();
/** How far letters go along the line in `host`'s font (px), each measured once. */
function measure(host, letters, vertical) {
  const cs = getComputedStyle(host);
  const font = `${vertical}|${cs.fontFamily}|${cs.fontWeight}|${cs.fontStyle}|${cs.fontSize}`;
  const missing = letters.filter((c) => !widths.has(`${font}|${c}`));
  if (missing.length) {
    const probe = document.createElement('div');
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;left:0;top:0;text-indent:0;writing-mode:${vertical ? 'vertical-rl' : 'horizontal-tb'};text-orientation:upright;font-family:${cs.fontFamily};font-weight:${cs.fontWeight};font-style:${cs.fontStyle};font-size:${cs.fontSize};line-height:1;letter-spacing:0;word-spacing:0;`;
    for (const c of missing) { const s = document.createElement('span'); s.textContent = c.repeat(10); s.style.letterSpacing = '0px'; probe.append(s, document.createElement('br')); }
    host.ownerDocument.body.appendChild(probe);
    missing.forEach((c, i) => { const r = probe.children[i * 2].getBoundingClientRect(); widths.set(`${font}|${c}`, (vertical ? r.height : r.width) / 10); });
    probe.remove();
  }
  return (c) => widths.get(`${font}|${c}`) || 0;
}

const halfKind = (c) => (/[0-9]/.test(c) ? 'n' : /[a-z]/.test(c) ? 'a' : '');
const done = new WeakMap();
/** What a paragraph says and how many letter spans it has: the line parts of the layout do not count. */
const signature = (el) => `${el.querySelectorAll(`[${BOXED}]`).length}|${[...el.querySelectorAll(`:not([${BOXED}]):not([data-frag])`)].map((x) => `${x.tagName}${x.getAttribute('style') ?? ''}`).join()}|${el.textContent}`;

/** Sets the letters of every paragraph of `root` to the boxes (spans that only space letters; unbox takes them out). */
export function boxLetters(view, roots, b, vertical) {
  for (const root of roots) {
    for (const el of root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote, dt, dd')) {
      if (el.closest(LEAVE) || el.querySelector('p, li')) continue;
      const key = `${b.along}|${vertical}|${getComputedStyle(el).fontFamily}`;
      const last = done.get(el);
      if (last && last.key === key && last.html === signature(el)) continue;
      keepSelection(view, el, () => {
        if (unbox(el)) el.normalize();
        const nodes = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest(LEAVE) && el.contains(n.parentElement.closest(LEAVE)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
        for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data) nodes.push(n);
        for (const node of nodes) {
          const width = measure(node.parentElement, [...new Set(node.data)], vertical);
          // Runs of letters that need the same space after them.
          const runs = [];
          const s = node.data;
          for (let i = 0; i < s.length; i += 1) {
            const size = /[\uD800-\uDBFF]/.test(s[i]) && i + 1 < s.length ? 2 : 1;
            const c = s.slice(i, i + size);
            const half = halfKind(c);
            // Two figures (or two small letters) share a box.
            const pair = half && halfKind(s[i + 1] ?? '') === half;
            // (`shift`: how far into the box the letter stands.)
            const push = (text, space, shift) => { const r = runs[runs.length - 1]; const [v, at] = [Math.floor(space * 50) / 50 - 0.01, Math.round(shift * 100) / 100]; if (r && r.space === v && r.at === at) r.text += text; else runs.push({ text, space: v, at }); };
            if (pair) { const [l, r] = [b.along / 2 - width(c), b.along / 2 - width(s[i + 1])]; push(c, l, l); push(s[i + 1], r, 0); i += 1; continue; }
            const w = size === 2 ? measure(node.parentElement, [c], vertical)(c) : width(c);
            push(c, b.along - w, c.trim() ? (b.along - w) / 2 : 0);
            if (size === 2) i += 1;
          }
          const parts = document.createDocumentFragment();
          for (const r of runs) { const span = document.createElement('span'); span.setAttribute(BOXED, ''); span.style.letterSpacing = `${r.space}px`; if (r.at) span.style.insetInlineStart = `${r.at}px`; span.textContent = r.text; parts.append(span); }
          node.replaceWith(parts);
        }
      });
      done.set(el, { key, html: signature(el) });
    }
  }
}

/** Says on the stack what the page is, and gives the style sheet its measures; → the boxes (or null). */
export function dressStack(view) {
  const page = view.doc?.page;
  const b = view.paged === false ? null : boxesOf(page);
  const vertical = Boolean(page?.vertical) && view.paged !== false;
  view.stack.classList.toggle('manuscript', Boolean(b));
  view.stack.classList.toggle('vertical', vertical);
  if (b) { view.stack.style.setProperty('--ms-box', `${b.along}px`); view.stack.style.setProperty('--ms-line', `${b.pitch}px`); view.stack.style.setProperty('--ms-size', `${b.letter}pt`); }
  if (!b && view.flow.querySelector(`[${BOXED}]`)) { for (const root of [view.body, view.notes]) { unbox(root); root.normalize(); } }
  return b;
}

/**
 * Lays a vertical text out: lines from the top down, from the right to the left, the pages one under
 * another — columns as high as the text area, the space between them the margins and the gap between
 * two sheets. p: the page's geometry (px). → how many pages.
 */
export function verticalPages(view, p, pageGap) {
  const areaW = p.width - p.left - p.right;
  const areaH = p.height - p.top - p.bottom;
  const gap = p.height - areaH + pageGap;
  Object.assign(view.flow.style, { left: `${p.left}px`, top: `${p.top}px`, width: `${areaW}px`, height: `${areaH}px`, columnWidth: `${areaH}px`, columnGap: `${gap}px` });
  const zoom = view.zoom || 1;
  const top = view.flow.getBoundingClientRect().top;
  let low = 0;
  const last = [view.body.lastElementChild, view.notesWrap.hidden ? null : view.notes.lastElementChild].filter(Boolean);
  for (const el of last) for (const r of el.getClientRects()) low = Math.max(low, (r.top - top) / zoom);
  return Math.floor(low / (areaH + gap) + 0.001) + 1;
}

/** Undoes what verticalPages set on the flow. */
export function releaseVertical(view) {
  if (!view.flow.style.columnWidth) return;
  Object.assign(view.flow.style, { height: '', columnWidth: '', columnGap: '' });
}

/**
 * A vertical text's margins and indents, the style sheet's and the paragraphs' own: written left, right,
 * top and bottom, they count along and across the lines (as the core's pagestyle.rs). They are read with
 * the text set level for a moment. → style rules for this view (its push sheet).
 */
export function verticalMargins(view) {
  const rules = new Map();
  const list = [...view.flow.querySelectorAll(':is(p, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, pre)')];
  view.stack.classList.add('measured');
  const texts = list.map((el) => {
    const cs = getComputedStyle(el);
    return `margin-block:${cs.marginTop} ${cs.marginBottom} !important;margin-inline:${cs.marginLeft} ${cs.marginRight} !important;padding-inline:${cs.paddingLeft} ${cs.paddingRight} !important;padding-block:${cs.paddingTop} ${cs.paddingBottom} !important;`;
  });
  view.stack.classList.remove('measured');
  list.forEach((el, i) => {
    if (!rules.has(texts[i])) rules.set(texts[i], `${view.pushKey}v${rules.size + 1}`);
    el.dataset.push = rules.get(texts[i]);
  });
  return [...rules].map(([text, key]) => `[data-push="${key}"]{${text}}`).join('\n');
}
