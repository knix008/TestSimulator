// What stands on the paper besides the text: which header and footer each page shows (every section may
// have its own, a first page's and the even pages'), its page number as its section writes it, what a page
// hides, the colour, picture, border, watermark and master page, and the numbers of the lines.
// The core's side: pagex.rs.
import { escapeHtml } from '../ui/dom.js';
import { numberText } from './numbers.js';

const MM = 96 / 25.4;
const PT = 96 / 72;
const r2 = (v) => Math.round(v * 100) / 100;

export const PART_NAMES = ['header', 'footer', 'firstHeader', 'firstFooter', 'evenHeader', 'evenFooter'];

// ───────────────────────── sections' own headers and footers

/** The section breaks of the text: each has the setup of the section that ends there. */
const breaksOf = (view) => [...view.body.querySelectorAll(':scope > hr.section-break')];
export const setupIn = (hr) => { try { return JSON.parse(hr?.dataset.section || 'null') ?? {}; } catch { return {}; } };

/** The headers and footers of section `s`'s own: { name: html } (the first section's are the document's). */
export function ownParts(view, s, setups = view.sectionSetups()) {
  if (!s) return view.parts;
  return (s === setups.length - 1 ? view.parts.own : setups[s]?.x?.ownHtml) ?? {};
}

/** Where section `s` gets its part `name` from: { owner: the section, html }. */
export function partOf(view, s, name, setups = view.sectionSetups()) {
  for (let k = s; k > 0; k -= 1) {
    const own = ownParts(view, k, setups);
    if (own[name] !== undefined) return { owner: k, html: own[name] };
  }
  return { owner: 0, html: view.parts[name] || '' };
}

/** Changes a part of section `s` (undefined: as in the section before it). */
export function setPart(view, s, name, html) {
  if (!s) { view.parts[name] = html ?? ''; return; }
  const breaks = breaksOf(view);
  if (s >= breaks.length) {
    const own = { ...(view.parts.own ?? {}) };
    if (html === undefined) delete own[name]; else own[name] = html;
    view.parts.own = own;
    return;
  }
  const setup = setupIn(breaks[s]);
  const own = { ...(setup.x?.ownHtml ?? {}) };
  if (html === undefined) delete own[name]; else own[name] = html;
  setup.x = { ...(setup.x ?? {}), ownHtml: own };
  if (!Object.keys(own).length) delete setup.x.ownHtml;
  breaks[s].dataset.section = JSON.stringify(setup);
}

// Headers and footers that begin within a section (the core's hwpbands.rs): a mark in the text,
// `part:<header|footer>:<both|even|odd>:<html>`. It stands on the pages from its paragraph's on, until another takes its place.

export const PART_MARKS = '.field[data-field^="part:"]';
/** What such a mark says: { kind, pages, html }, or null. */
export function markParts(field) {
  const m = /^part:(header|footer):(both|even|odd):([\s\S]*)$/.exec(field?.dataset.field ?? '');
  return m && { kind: m[1], pages: m[2], html: m[3] };
}
/** The mark an owner "m3" names (a mark is named by its place among the text's marks). */
const markField = (view, owner) => view.body.querySelectorAll(PART_MARKS)[Number(owner.slice(1))];
export const isMarkOwner = (owner) => /^m\d+$/.test(owner);
export const markHtml = (view, owner) => markParts(markField(view, owner))?.html ?? '';
export function setMark(view, owner, html) {
  const field = markField(view, owner);
  const now = markParts(field);
  if (now) field.dataset.field = `part:${now.kind}:${now.pages}:${html ?? ''}`;
}

/** Which marks hold on each page, with the section they stand in: info[i].marks = { header: { both, even, odd }, footer }. */
function marksOfPages(view, out, pageAt) {
  const fields = [...view.body.querySelectorAll(PART_MARKS)];
  if (!fields.length) return;
  const found = fields.map((field, n) => ({ ...markParts(field), owner: `m${n}`, block: field.closest('p, h1, h2, h3, h4, h5, h6, li') ?? field.parentElement, page: 0 })).filter((m) => m.kind);
  for (const m of found) { m.page = pageAt(m.block); m.section = view.sectionOf(m.block); }
  let now = { header: {}, footer: {} };
  out.forEach((info, i) => {
    for (const m of found.filter((x) => x.page === i)) {
      const of = { ...now[m.kind] };
      // One for all pages takes the place of those for odd and even pages before it (not of its own paragraph's).
      if (m.pages === 'both') for (const k of ['even', 'odd']) if (of[k]?.block !== m.block) delete of[k];
      of[m.pages] = m;
      now = { ...now, [m.kind]: of };
    }
    info.marks = now;
  });
}

/** Where page `info` gets its header or footer `name` (partName) from: { owner: the section or the mark, html }. */
export function partOn(view, info, name, setups = view.sectionSetups()) {
  const base = partOf(view, info.section, name, setups);
  const kind = /footer/i.test(name) ? 'footer' : 'header';
  const of = name.startsWith('first') ? null : info.marks?.[kind];
  const mark = of && (of[info.number % 2 ? 'odd' : 'even'] ?? of.both);
  return mark && mark.section >= base.owner ? { owner: mark.owner, html: mark.html } : base;
}

// ───────────────────────── master pages

/** The master pages section `s` shows: { owner: the section they belong to, master: { all, odd, even, last } }. */
export function masterOf(view, s, setups = view.sectionSetups()) {
  for (let k = s; k > 0; k -= 1) if (setups[k]?.x?.master) return { owner: k, master: setups[k].x.master };
  return { owner: 0, master: view.doc?.look?.x?.master ?? {} };
}

/** Changes a master page of section `s` ('' takes it away). */
export function setMaster(view, s, which, html) {
  const { owner, master } = masterOf(view, s);
  const next = { ...master };
  if (html) next[which] = html; else delete next[which];
  const breaks = breaksOf(view);
  const keep = (x) => { const out = { ...(x ?? {}), master: next }; if (!owner && !Object.keys(next).length) delete out.master; return out; };
  if (!owner) { const look = (view.doc.look ??= {}); look.x = keep(look.x); } else if (owner >= breaks.length) view.doc.page.x = keep(view.doc.page.x);
  else { const setup = setupIn(breaks[owner]); setup.x = keep(setup.x); breaks[owner].dataset.section = JSON.stringify(setup); }
}

/** Which master page stands on page `info`: its section's last one's, else the odd or even pages', else that of all. */
export const masterName = (info, master) => ['last', info.number % 2 ? 'odd' : 'even', 'all'].find((w) => master[w] && (w !== 'last' || info.last)) ?? null;

// ───────────────────────── the pages

/** What each page is: [{ section, first (of its section), number, label, hide: Set, blank }]. */
export function pageInfo(view) {
  const boxes = view.boxes ?? [];
  const setups = view.sectionSetups();
  const start = setups[0]?.startNumber || 1;
  const out = boxes.map((b, i) => {
    const section = Math.min(b.section ?? 0, setups.length - 1);
    const number = b.number ?? start + i;
    return { section, first: i === 0 || boxes[i - 1].section !== b.section, number, label: numberText(setups[section]?.x?.numberFormat || 'decimal', number), last: i === boxes.length - 1 || boxes[i + 1].section !== b.section, hide: new Set(), blank: Boolean(b.blank) };
  });
  if (!out.length) return out;
  const top = view.stack.getBoundingClientRect().top;
  const pageAt = (el) => view.pageAtY((el.getBoundingClientRect().top - top) / (view.zoom || 1) + 1);
  marksOfPages(view, out, pageAt);
  for (const field of view.body.querySelectorAll('.field[data-field^="hide:"]')) {
    const page = out[pageAt(field.getClientRects().length ? field : field.closest('p, h1, h2, h3, h4, h5, h6, li, td') ?? field)];
    for (const what of field.dataset.field.slice(5).split(',')) page?.hide.add(what.trim());
  }
  return out;
}

/** Which header or footer page `i` shows: header, firstHeader, evenHeader … */
export function partName(view, info, kind) {
  const doc = view.doc ?? {};
  const cap = kind === 'header' ? 'Header' : 'Footer';
  if (info.first && (info.section ? view.sectionSetups()[info.section]?.x?.titlePage : doc.differentFirst)) return `first${cap}`;
  if (doc.differentOddEven && info.number % 2 === 0) return `even${cap}`;
  return kind;
}

// ───────────────────────── the paper's look

let ruler = null;
function widthOf(text, font) {
  ruler ??= document.createElement('canvas').getContext('2d');
  ruler.font = font;
  return ruler.measureText(text).width;
}

const FITS = { '': 'center / 100% 100% no-repeat', fill: 'center / cover no-repeat', fit: 'center / contain no-repeat', center: 'center no-repeat', tile: '0 0 repeat' };

/** The borders of a page: [top, right, bottom, left] as CSS ('' none), or null. */
export function bordersOf(setup, look, info) {
  const x = setup?.x ?? {};
  const all = x.borders?.length ? x.borders : look.pageBorder ? [look.pageBorder, look.pageBorder, look.pageBorder, look.pageBorder] : null;
  if (!all || !all.some(Boolean)) return null;
  if (x.borderPages === 'first' && !info.first) return null;
  if (x.borderPages === 'notFirst' && info.first) return null;
  return all;
}

/** What is drawn on the paper under the text of page `info`: colour, picture, master page, border, watermark. */
export function paperHtml(view, info, p) {
  const look = view.doc?.look ?? {};
  const x = look.x ?? {};
  const setup = view.sectionSetups()[info.section] ?? {};
  const out = [];
  const hides = (what) => info.blank || info.hide.has(what);
  if (!info.hide.has('background') && (x.backgroundPages !== 'first' || info.first)) {
    if (!x.pageColor2 && look.pageColor && x.backgroundPages === 'first') out.push(`<div class="sheet-shade" style="background:linear-gradient(${escapeHtml(look.pageColor)},${escapeHtml(look.pageColor)})"></div>`);
    if (x.pageColor2) out.push(`<div class="sheet-shade" style="background:linear-gradient(180deg,${escapeHtml(look.pageColor || '#ffffff')},${escapeHtml(x.pageColor2)})"></div>`);
    if (x.picture) out.push(`<div class="sheet-picture" style="background:url(&quot;${escapeHtml(x.picture)}&quot;) ${FITS[x.pictureFit ?? ''] ?? FITS['']};opacity:${(x.pictureStrength || 100) / 100}"></div>`);
  }
  const { owner, master } = masterOf(view, info.section);
  if (!hides('master')) {
    const edited = view.masterEdit ?? (view.editingPart?.part.startsWith('master:') ? { sheet: view.editingPart.sheet, which: view.editingPart.part.slice(7) } : null);
    const which = edited?.sheet === info.index ? edited.which : masterName(info, master);
    if (which) {
      out.push(`<div class="sheet-part sheet-master" data-part="master:${which}" data-owner="${owner}" data-sheet="${info.index}" style="left:${p.left}px;top:${p.top}px;width:${r2(p.width - p.left - p.right)}px;height:${r2(p.height - p.top - p.bottom)}px">${master[which] ?? ''}</div>`);
    }
  }
  const borders = hides('border') ? null : bordersOf(setup, look, info);
  if (borders) {
    const space = (setup.x?.borderSpace || 24) * PT;
    const inset = setup.x?.borderText ? [p.top, p.right, p.bottom, p.left].map((m) => Math.max(0, m - space)) : [space, space, space, space];
    out.push(`<div class="sheet-border" style="inset:${inset.map((v) => `${r2(v)}px`).join(' ')};${['top', 'right', 'bottom', 'left'].map((s, i) => (borders[i] ? `border-${s}:${escapeHtml(borders[i])};` : '')).join('')}"></div>`);
  }
  if (look.watermark && !info.blank && !info.hide.has('watermark')) {
    const w = { color: '#808080', size: 0, angle: -40, strength: 30, ...(x.watermark ?? {}) };
    let size = w.size * PT;
    if (!size) {
      const turn = (Math.abs(w.angle) * Math.PI) / 180;
      const room = Math.min(p.width / Math.max(0.05, Math.cos(turn)), p.height / Math.max(0.05, Math.sin(turn))) * 0.92;
      size = Math.min(96, (96 * room) / Math.max(1, widthOf(look.watermark, `600 96px ${look.font ? `'${look.font.replace(/'/g, '')}', ` : ''}'Malgun Gothic', sans-serif`)));
    }
    out.push(`<div class="sheet-watermark"><span data-angle="${w.angle}" style="font-size:${r2(size)}px;color:${escapeHtml(w.color || '#808080')};opacity:${w.strength / 100};transform:rotate(${w.angle}deg)">${escapeHtml(look.watermark)}</span></div>`);
  }
  return out.join('');
}

// ───────────────────────── line numbers

const COUNTED = 'p, h1, h2, h3, h4, h5, h6, li, pre, dt, dd';
const NOT_COUNTED = 'table, .toc, .shape, .math, figure, [data-px~="nolines"], [data-sub-hidden]';

/** The lines of the body's text: [{ top, bottom, left, el }] in the page stack, in the order they are read. */
export function textLines(view) {
  const z = view.zoom || 1;
  const origin = view.stack.getBoundingClientRect();
  const out = [];
  const range = document.createRange();
  const at = (r, el) => ({ top: (r.top - origin.top) / z, bottom: (r.bottom - origin.top) / z, left: (r.left - origin.left) / z, el });
  for (const el of view.body.querySelectorAll(COUNTED)) {
    if (el.closest(NOT_COUNTED) || el.querySelector(COUNTED) || !el.getClientRects().length) continue;
    const rects = [];
    const take = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) { if (child.data) { range.selectNodeContents(child); rects.push(...range.getClientRects()); } } else if (child.nodeType === 1) {
          if (child.matches('img, .shape, .math')) { const cs = getComputedStyle(child); if (cs.position !== 'absolute' && cs.float === 'none') rects.push(child.getBoundingClientRect()); } else if (child.childNodes.length) take(child); else if (child.tagName !== 'INPUT') rects.push(...child.getClientRects());
        }
      }
    };
    take(el);
    let last = null;
    for (const r of rects) {
      if (r.height < 0.5 * z) continue;
      const line = at(r, el);
      // (A line's letters stand at the same height and go to the right; a new column starts again at the top.)
      if (last && (line.top + line.bottom) / 2 <= last.bottom && (line.top + line.bottom) / 2 >= last.top) { last.top = Math.min(last.top, line.top); last.bottom = Math.max(last.bottom, line.bottom); last.left = Math.min(last.left, line.left); continue; }
      last = line;
      out.push(line);
    }
    if (!rects.length) { const line = at(el.getBoundingClientRect(), el); out.push(line); }
  }
  return out;
}

/** The setup of a section's line numbers (null: none). */
export function lineSetup(setup, look) {
  return setup?.x?.lines ?? (look?.lineNumbers ? { step: 1, start: 1, restart: 'page', distance: 0 } : null);
}

/** Writes the numbers of the lines beside the text (view.under). */
export function drawLineNumbers(view, info, cols) {
  const look = view.doc?.look ?? {};
  const setups = view.sectionSetups();
  const rules = setups.map((s) => lineSetup(s, look));
  view.stack.classList.toggle('line-numbers', rules.some(Boolean));
  for (const el of view.under.querySelectorAll(':scope > .line-number')) el.remove();
  if (!rules.some(Boolean)) return;
  const left = parseFloat(view.under.style.left) || 0;
  let count = null;
  let page = -1;
  let section = -1;
  const out = [];
  for (const line of textLines(view)) {
    const k = view.pageAtY(line.top + 1);
    const s = view.sectionOf(line.el);
    const rule = rules[s];
    if (!rule) { page = k; section = s; count = null; continue; }
    const start = Math.max(1, rule.start || 1);
    if (count === null || (rule.restart === 'page' && k !== page) || (rule.restart === 'section' && s !== section)) count = start; else count += 1;
    page = k;
    section = s;
    if (count % Math.max(1, rule.step || 1)) continue;
    const g = view.sectionGeometry[s];
    const c = cols[s];
    let x = g.x + g.left;
    for (let n = 1; n < c.n; n += 1) if (line.left >= g.x + g.left + c.xs[n] - 1) x = g.x + g.left + c.xs[n];
    const distance = Math.min((rule.distance || 18) * PT, x > g.x + g.left + 1 ? c.gap / 5 : Infinity);
    out.push(`<span class="line-number" style="left:${r2(x - left - distance - 60)}px;top:${r2((line.top + line.bottom) / 2 - 8)}px">${count}</span>`);
  }
  view.under.insertAdjacentHTML('beforeend', out.join(''));
}

/** A section's columns in px: { n, w, gap, line, xs: each one's left, ws: each one's width, uneven, area }. */
/** The line between a section's columns as CSS (crates/docscore/src/pagex.rs column_rule_css). */
export function columnRule(x = {}) {
  const style = { '': 'solid', solid: 'solid', dotted: 'dotted', double: 'double' }[x.columnRuleStyle ?? ''] ?? 'dashed';
  let width = x.columnRuleWidth > 0 ? x.columnRuleWidth : 0.5;
  if (style === 'double') width = Math.max(width, 2);
  return `${Math.round(width * 100) / 100}pt ${style} ${x.columnRuleColor || '#000000'}`;
}

export function columnsOf(setup, area) {
  const more = { kind: setup?.x?.columnKind ?? '', rule: columnRule(setup?.x ?? {}) };
  const own = setup?.x?.columns ?? [];
  if (own.length > 1) {
    const sum = own.reduce((a, [w], i) => a + w + (i + 1 < own.length ? own[i][1] : 0), 0) * MM;
    const k = sum > area + 0.5 ? area / sum : 1;
    const ws = own.map(([w]) => w * MM * k);
    const xs = [];
    let x = 0;
    own.forEach(([w, gap]) => { xs.push(x); x += (w + gap) * MM * k; });
    return { n: own.length, w: ws[0], gap: own[0][1] * MM * k, line: Boolean(setup.columnLine), xs, ws, uneven: ws.some((w) => Math.abs(w - ws[0]) > 0.5), area, ...more };
  }
  const n = Math.max(1, Math.min(6, Math.round(Number(setup?.columns) || 1)));
  const gap = Math.max(0, Number(setup?.columnGap ?? 12.7)) * MM;
  const w = n > 1 ? Math.max(24, (area - gap * (n - 1)) / n) : area;
  return { n, gap, w, line: Boolean(setup?.columnLine), xs: Array.from({ length: n }, (_, i) => i * (w + gap)), ws: new Array(n).fill(w), uneven: false, area, ...more };
}
