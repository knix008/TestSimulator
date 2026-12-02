// Package exportdoc — the readable content of slides for document exports (DOM-free, testable in Node).
//
// deckContent(doc, slides, opts) walks every chosen slide in reading order (top to bottom, then left to
// right) and returns a neutral structure the Markdown / HTML / Word writers share:
//
//   Deck  = { title, author, date, theme, size, slides: SlideC[] }
//   SlideC = { id, number, title, hidden, section, blocks: Block[], notes: Para[], slidePic: Pic, text }
//   Block = Para
//         | { t: 'table', cols: [px], rows: [[Cell]] }              Cell = { t: 'cell', paras, colSpan, rowSpan, header }
//                                                                      | { t: 'vcont', colSpan }  (covered by a row span)
//         | { t: 'math', latex, text }                               (an equation object)
//         | Pic
//   Para  = { t: 'p', level, list: null|'ul'|'ol', numStyle, start, number, align, runs: Run[] }
//   Run   = { text, b, i, u, s, sup, sub, href, slideRef, math }       (math = LaTeX of an inline equation)
//   Pic   = { t: 'pic', id, req: 'media'|'element'|'slide', media?, el?, slide, alt, w, h }
//           — the page (exportdoc/pictures.js) fills `file = { mime, ext, data, pxW, pxH }`.
//
// Also: chooseSlides (All / Current / Selected / Custom pages with a page-range text) and rangeText.
import { plainText, titleElement, sectionOf } from '../core/model.js';
import { notesBodyOf } from '../textmore/notesModel.js';
import { linkObject } from '../extras/extrasModel.js';
import { parseRange } from '../io/printSetup.js';
import { latexToText } from '../render/math.js';

export const RANGE_KINDS = ['all', 'current', 'selected', 'custom'];

/**
 * Which slides an export takes.
 * { range, text (custom page range "1-3, 5, 8-"), picked (slide numbers ticked in the picker; wins over text),
 *   hidden (include hidden slides — All only; slides named explicitly are always taken), currentId, selection }
 * → { slides, numbers, errors }   errors: the bad pieces of the range text, or ['empty'] when nothing is chosen.
 */
export function chooseSlides(doc, { range = 'all', text = '', picked = null, hidden = false, currentId = null, selection = [] } = {}) {
  const all = doc?.slides || [];
  let list = [];
  const errors = [];
  if (range === 'current') list = all.filter((s) => s.id === currentId).slice(0, 1);
  else if (range === 'selected') { const ids = new Set(selection?.length ? selection : [currentId]); list = all.filter((s) => ids.has(s.id)); }
  else if (range === 'custom') {
    let nums;
    if (Array.isArray(picked)) nums = picked.filter((n) => n >= 1 && n <= all.length);
    else { const r = parseRange(text, all.length); nums = r.pages; errors.push(...r.errors); }
    list = [...new Set(nums)].sort((a, b) => a - b).map((n) => all[n - 1]);
  } else list = all.filter((s) => hidden || !s.hidden);
  if (!list.length && !errors.length) errors.push('empty');
  return { slides: list, numbers: list.map((s) => all.indexOf(s) + 1), errors };
}

/** Slide numbers → a compact range text: [1,2,3,5,8,9] → "1-3, 5, 8-9". */
export function rangeText(numbers) {
  const n = [...new Set(numbers)].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < n.length;) {
    let j = i;
    while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++;
    out.push(j > i ? `${n[i]}-${n[j]}` : `${n[i]}`);
    i = j + 1;
  }
  return out.join(', ');
}

// ───────────── text ─────────────

const SKIP_PH = new Set(['number', 'date', 'footer', 'sldNum', 'dt', 'ftr']);

function hrefOf(link) {
  const o = linkObject(link);
  if (!o) return { href: null, slideRef: null };
  if (o.kind === 'url' && o.url) return { href: o.url, slideRef: null };
  if (o.kind === 'email' && (o.url || o.address)) return { href: o.url || `mailto:${o.address}`, slideRef: null };
  if (o.kind === 'file' && o.path) return { href: /^[a-z]:[\\/]/i.test(o.path) ? `file:///${o.path.replace(/\\/g, '/')}` : o.path, slideRef: null };
  if (o.kind === 'slide' && o.slide) return { href: null, slideRef: o.slide };
  return { href: null, slideRef: null };
}

const sameFmt = (a, b) => a.b === b.b && a.i === b.i && a.u === b.u && a.s === b.s && a.sup === b.sup && a.sub === b.sub && a.href === b.href && a.slideRef === b.slideRef && !a.math && !b.math;

/** Model runs → export runs (formatting the writers understand; neighbours with the same look merged). */
export function runsOf(runs = []) {
  const out = [];
  for (const r of runs) {
    if (r.math?.latex != null) { out.push({ text: r.text || latexToText(r.math.latex), math: r.math.latex }); continue; }
    let text = String(r.text ?? '');
    if (!text) continue;
    if (r.caps) text = text.toUpperCase();
    const { href, slideRef } = hrefOf(r.link);
    const x = { text, b: !!r.b, i: !!r.i, u: !!r.u, s: !!r.s, sup: r.baseline === 'super' || (typeof r.baseline === 'number' && r.baseline > 0), sub: r.baseline === 'sub' || (typeof r.baseline === 'number' && r.baseline < 0), href, slideRef, math: null };
    const prev = out[out.length - 1];
    if (prev && sameFmt(prev, x)) prev.text += x.text;
    else out.push(x);
  }
  return out;
}

const runsText = (runs) => runs.map((r) => r.text).join('');

/** A text body → paragraphs (empty ones dropped; ordered lists numbered per level like the slide). */
export function parasOf(tb) {
  const out = [];
  const counters = [];
  for (const p of tb?.paragraphs || []) {
    const runs = runsOf(p.runs);
    if (!runsText(runs).trim() && !runs.some((r) => r.math)) { continue; }
    const level = Math.max(0, Math.min(8, p.level || 0));
    const b = p.bullet;
    let list = null, number = null;
    if (b && (b.type === 'num')) {
      list = 'ol';
      counters.length = level + 1;
      number = (counters[level] ?? ((b.start || 1) - 1)) + 1;
      counters[level] = number;
    } else if (b) { list = 'ul'; counters.length = level; } else counters.length = 0;
    out.push({ t: 'p', level, list, numStyle: list === 'ol' ? (b.style || '1.') : null, start: list === 'ol' ? (b.start || 1) : null, number, align: p.align || 'left', runs });
  }
  return out;
}

// ───────────── tables ─────────────

/** A table element → rows of cells; covered cells of a row span become { t: 'vcont' } at their anchor column. */
export function tableOf(e) {
  const rows = e.rows || [];
  const nCols = (e.cols || []).length || Math.max(0, ...rows.map((r) => (r.cells || []).length));
  const owner = rows.map(() => new Array(nCols).fill(null));   // [r][c] → { r, c } of the anchor
  rows.forEach((row, r) => (row.cells || []).forEach((cell, c) => {
    if (!cell || cell.merged || owner[r][c]) return;
    const rs = Math.max(1, cell.rowSpan || 1), cs = Math.max(1, cell.colSpan || 1);
    for (let i = r; i < Math.min(rows.length, r + rs); i++) for (let j = c; j < Math.min(nCols, c + cs); j++) owner[i][j] = { r, c };
  }));
  const st = e.style || {};
  const headerRows = st.header === false ? 0 : Math.max(1, st.headerRows || 1);
  const out = rows.map((row, r) => {
    const cells = [];
    for (let c = 0; c < nCols; c++) {
      const o = owner[r][c];
      if (!o) { cells.push({ t: 'cell', paras: [], colSpan: 1, rowSpan: 1, header: r < headerRows }); continue; }
      const anchor = rows[o.r].cells[o.c];
      const cs = Math.max(1, Math.min(nCols - o.c, anchor.colSpan || 1));
      if (o.r === r && o.c === c) cells.push({ t: 'cell', paras: parasOf(anchor.text), colSpan: cs, rowSpan: Math.max(1, Math.min(rows.length - r, anchor.rowSpan || 1)), header: r < headerRows });
      else if (o.c === c) cells.push({ t: 'vcont', colSpan: cs });
    }
    return cells;
  });
  return { t: 'table', cols: (e.cols || []).slice(), rows: out, header: headerRows > 0 };
}

// ───────────── elements ─────────────

const altOf = (e) => {
  if (e.alt?.decorative) return '';
  const a = e.alt?.text || e.altText || (typeof e.alt === 'string' ? e.alt : '') || '';
  return String(a || e.chart?.title || e.name || '').replace(/\s+/g, ' ').trim();
};
const textsIn = (e, out = []) => { if (e.text) out.push(plainText(e.text)); for (const c of e.children || []) textsIn(c, out); return out; };
const isDiagram = (g) => {
  if (g.smartArt) return true;
  let shapes = 0;
  const walk = (list) => { for (const c of list || []) { if (c.type === 'group') walk(c.children); else if (c.type !== 'text' || !c.text) shapes++; } };
  walk(g.children);
  return shapes > 0;
};
const readingOrder = (els) => [...els].sort((a, b) => (Math.round((a.y || 0) / 8) - Math.round((b.y || 0) / 8)) || ((a.x || 0) - (b.x || 0)));

/**
 * One slide → blocks. opts: { pictures: true (pictures, charts, diagrams as pictures), shapes: true (shapes
 * without text as pictures) }; ctx.next() numbers the pictures.
 */
function blocksOf(slide, doc, opts, ctx) {
  const out = [];
  const title = titleElement(slide);
  const pic = (req, e, extra = {}) => ({ t: 'pic', id: ctx.next(), req, el: e, slide, alt: altOf(e), w: Math.round(e.w || 0), h: Math.round(e.h || 0), ...extra });
  const walk = (els) => {
    for (const e of readingOrder(els)) {
      if (!e || e.hidden || e === title) continue;
      if (e.placeholder && SKIP_PH.has(e.placeholder)) continue;
      switch (e.type) {
        case 'table': out.push(tableOf(e)); break;
        case 'equation': out.push({ t: 'math', latex: e.latex || '', text: latexToText(e.latex || '') }); break;
        case 'image':
          if (opts.pictures !== false && e.media) {
            const plain = !e.crop || ['l', 't', 'r', 'b'].every((k) => !e.crop[k]);
            // a picture shown as stored: the file itself; cropped / recoloured / masked / turned: as drawn
            const filters = Object.values(e.filters || {}).some((v) => v != null && v !== false && v !== 0 && v !== 1 && v !== 100);
            out.push(pic(plain && !filters && !e.mask && !e.pic && !e.rot && !e.flipH && !e.flipV ? 'media' : 'element', e, { media: e.media }));
          }
          break;
        case 'chart': case 'icon': case 'freeform': case 'model3d': case 'camera': case 'addin': case 'ink': case 'zoom':
          if (opts.pictures !== false && (e.type !== 'freeform' || opts.shapes !== false)) out.push(pic('element', e));
          if (e.type === 'freeform' && e.text) out.push(...parasOf(e.text));
          break;
        case 'group':
          if (isDiagram(e)) { if (opts.pictures !== false) out.push(pic('element', e, { alt: altOf(e) || textsIn(e).join(' · ').replace(/\s+/g, ' ').trim() })); } else walk(e.children || []);
          break;
        case 'onlineVideo':
          if (e.url) out.push({ t: 'p', level: 0, list: null, numStyle: null, start: null, number: null, align: 'left', runs: [{ text: e.title || e.url, href: e.url }] });
          break;
        case 'media': case 'line': case 'attachment': break;
        default: {
          const has = e.text && plainText(e.text).trim();
          if (has) out.push(...parasOf(e.text));
          else if (e.type === 'shape' && opts.pictures !== false && opts.shapes !== false && e.shape !== 'line' && !e.placeholder) out.push(pic('element', e));
        }
      }
    }
  };
  walk(slide.elements || []);
  return out;
}

/** All the readable text of a slide (alt text of slide pictures). */
export function slideText(slide) {
  const out = [];
  const walk = (els) => { for (const e of els || []) { if (e.hidden) continue; if (e.text) out.push(plainText(e.text)); if (e.type === 'table') for (const r of e.rows || []) for (const c of r.cells || []) if (c.text) out.push(plainText(c.text)); if (e.type === 'equation') out.push(latexToText(e.latex || '')); if (e.children) walk(e.children); } };
  walk(slide.elements);
  return out.join('\n').replace(/[ \t]+/g, ' ').trim();
}

/**
 * opts: { notes: true, pictures: true, shapes: true, labels: { slide: 'Slide' } }
 */
export function deckContent(doc, slides, opts = {}) {
  let n = 0;
  const ctx = { next: () => `p${++n}` };
  const label = opts.labels?.slide || 'Slide';
  return {
    title: doc.title || '', author: doc.author || '', date: opts.date || new Date().toISOString().slice(0, 10),
    theme: doc.theme, size: { ...doc.size },
    slides: slides.map((s) => {
      const number = doc.slides.indexOf(s) + 1;
      const te = titleElement(s);
      const title = (te ? plainText(te.text).replace(/\s*\n\s*/g, ' ').trim() : '') || `${label} ${number}`;
      const notes = opts.notes === false ? [] : parasOf(notesBodyOf(s));
      return {
        id: s.id, number, title, titleRuns: te ? runsOf(te.text.paragraphs.flatMap((p, i) => (i ? [{ text: ' ' }, ...p.runs] : p.runs))) : [{ text: title }],
        hidden: !!s.hidden, section: sectionOf(doc, s.id)?.name || '',
        blocks: blocksOf(s, doc, opts, ctx), notes, text: slideText(s),
        slidePic: { t: 'pic', id: ctx.next(), req: 'slide', slide: s, alt: `${label} ${number}: ${title}`, w: doc.size.w, h: doc.size.h },
      };
    }),
  };
}

/** Every picture of a deck the writers will need (content pictures, or the slide pictures). */
export function picturesOf(deck, { slidesOnly = false } = {}) {
  const out = [];
  for (const s of deck.slides) {
    if (slidesOnly) { out.push(s.slidePic); continue; }
    for (const b of s.blocks) if (b.t === 'pic') out.push(b);
  }
  return out;
}

/** Slide id → its slide number in the export (internal links). */
export const slideAnchors = (deck) => new Map(deck.slides.map((s) => [s.id, `slide-${s.number}`]));

/** File-name safe stem. */
export const safeName = (s, fallback = 'presentation') => String(s || '').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+$/, '').trim() || fallback;

/** A picture's file name inside the images folder: slide-03-2.png */
export function pictureNames(deck, pics) {
  const per = new Map();
  for (const p of pics) {
    const num = deck.slides.find((s) => s.slidePic === p || s.blocks.includes(p))?.number || 0;
    const k = (per.get(num) || 0) + 1;
    per.set(num, k);
    p.fileName = p.req === 'slide' ? `slide-${String(num).padStart(2, '0')}.${p.file?.ext || 'png'}` : `slide-${String(num).padStart(2, '0')}-${k}.${p.file?.ext || 'png'}`;
  }
  return pics;
}
