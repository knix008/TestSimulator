// The text on its pages and columns. Every block is measured once where it would stand without any
// page, then the places are worked out by arithmetic and written in one go (the view's style sheet):
// a block that does not fit starts on the next page or column, and a paragraph, a list item or a
// table that is longer than the room left is split between two lines or two rows, so it goes on
// there. Nothing of this reaches the saved HTML.
//
// A split paragraph:
//  - on pages of one column, an invisible float whose shape covers the bottom margin, the gap and the
//    top margin keeps the lines out of them, so the lines really stand on the next page;
//  - in columns (or beside a floating picture, or with a drop cap) the lines of each part
//    are moved there as they are (editor/fragments.js).
// A split table moves its later rows (its heading rows are drawn again on top of each part); a row that
// is cut between two lines grows by the room between the pages (editor/tableflow.js).
import { moveLines, releaseLines, keepSelection, FRAG } from './fragments.js';
import { tablesInLines } from './tableline.js';
import { lineHints, oldPlaces } from './linehints.js';
import { bandWidth, coveringTables, linesOverTables, divided, shorterRows, growRows, zoneParts, fillOf, standingTables, sunkTables, sinkTables, standsAt, sideBySide } from './tableflow.js';

const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, ul, ol, li, dl, dt, dd, div, blockquote, pre, table, hr, figure, figcaption, section, article, center, address';
const OBJECTS = '.shape, .math, .field';
/** Lines kept together at the end of a page and at the start of the next one, as word processors do. */
const WIDOW = 2;
const EPS = 0.5;
/** Heading rows taller than this (px) are not shown again. */
const HEAD_MAX = 400;

/** The room the line above the footnotes of a page takes (px): above it, and below it. */
const NOTE_GAP = [8, 6, 4];
/** A footnote taller than this part of the page goes on on the next pages; where it cannot be divided it stands at the end of the document. */
const NOTE_MAX = 0.6;
/** Rows (px) of a table in a cell lower than this are not cut between their lines. */
const INNER_MIN = 40;
/** The room (px) the rest of a long footnote leaves the text of a page it goes on on. */
const NOTE_TEXT = 72;
/** Less room (px) than this beside a table takes no text: what follows starts under it. */
const BESIDE_MIN = 48;

const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
const px = (v) => `${Math.round(v * 100) / 100}px`;
const isHeading = (el) => /^H[1-6]$/.test(el.tagName);
const seen = (color) => color && color !== 'transparent' && !/^rgba\(.*, 0\)$/.test(color);

/** The blocks of its own an element holds (a list item with paragraphs, a quote, a contents list …). */
function blockChildren(el) {
  const out = [];
  for (const child of el.children) if (child.matches(BLOCKS) && !child.matches(OBJECTS)) out.push(child);
  return out;
}

/** Whether a container has text or pictures of its own before its first block ("item", then a list). */
function ownText(el) {
  for (const node of el.childNodes) {
    if (node.nodeType === 3) { if (node.data.trim()) return true; } else if (node.nodeType === 1 && node.tagName !== 'INPUT') return !node.matches(BLOCKS) || node.matches(OBJECTS);
  }
  return false;
}

/**
 * The pieces of the text that are placed one after another: { el, push (the outermost element that
 * starts with it: its margin moves it), top, bottom, inner (the top of `el`), left, width, section,
 * kind: 'text' | 'table' | 'block' }, and the containers round them. `away`: the notes that stand elsewhere.
 */
function collect(view, rectOf, away) {
  const items = [];
  const containers = [];
  const add = (el, push, section, kind, bottom) => {
    const r = rectOf(el);
    if (!r) return;
    const top = push === el ? r.top : rectOf(push)?.top ?? r.top;
    items.push({ el, push, kind, section, top, bottom: Math.max(top, bottom ?? r.bottom), left: r.left, width: r.width, inner: r.top });
  };
  const walk = (el, push, section) => {
    const lead = push ?? el;
    if (el.tagName === 'TABLE') { add(el, lead, section, 'table'); return; }
    if (el.tagName === 'HR' || el.matches(OBJECTS)) { add(el, lead, section, 'block'); return; }
    const children = blockChildren(el);
    if (!children.length) { add(el, lead, section, 'text'); return; }
    if (children.length > 1 && el.matches('.note, ul.task-list > li')) { add(el, lead, section, 'block'); return; }
    const first = items.length;
    let start = lead;
    if (ownText(el)) {
      // Its own text stands before the blocks: one piece, moved whole.
      add(el, lead, section, 'block', rectOf(children.find((c) => rectOf(c)) ?? el)?.top);
      start = null;
    }
    for (const child of children) { walk(child, start, section); if (items.length > first) start = null; }
    if (items.length > first) containers.push({ el, first, last: items.length - 1 });
  };
  let section = 0;
  for (const el of view.body.children) {
    if (!away.has(el)) walk(el, null, section);
    if (el.matches('hr.section-break')) section += 1;
  }
  if (!view.notesWrap.hidden) {
    const rule = view.notesWrap.querySelector('.notes-rule');
    const last = [...view.notes.children].filter((el) => !away.has(el));
    if (last.length) add(rule, rule, section, 'block');
    for (const el of last) walk(el, null, section);
  }
  return { items, containers };
}

// ───────────────────────── where a piece may be cut

/** The lines of a paragraph: [{ top, bottom }], each from the middle between it and its neighbours. */
function linesOf(item, rects) {
  const lines = [];
  // (From top to bottom: a piece of text in a span is told twice, the second time after the lines under it.)
  for (const r of [...rects].sort((a, b) => a.top + a.bottom - b.top - b.bottom)) {
    const last = lines[lines.length - 1];
    if (last && (r.top + r.bottom) / 2 <= last.bottom) { last.bottom = Math.max(last.bottom, r.bottom); last.top = Math.min(last.top, r.top); } else lines.push({ top: r.top, bottom: r.bottom });
  }
  let top = item.top;
  return lines.map((line, i) => {
    const bottom = i + 1 < lines.length ? (line.bottom + lines[i + 1].top) / 2 : item.bottom;
    const out = { top, bottom };
    top = bottom;
    return out;
  });
}

/** The rows of a table, joined where a cell spans them: [{ top, bottom, row }]. */
function rowsOf(item, rectOf) {
  const out = [];
  let until = -1;
  [...item.el.rows].forEach((row, i) => {
    const r = rectOf(row);
    if (!r) return;
    if (i <= until && out.length) out[out.length - 1].bottom = r.bottom;
    else out.push({ top: r.top, bottom: r.bottom, row: i });
    for (const cell of row.cells) if (cell.rowSpan > 1) until = Math.max(until, i + cell.rowSpan - 1);
  });
  if (out.length) { out[0].top = item.top; out[out.length - 1].bottom = item.bottom; }
  return out;
}

/** How many rows at the top of a table are headings (shown again on each part; all of them: none). */
function headRows(table) {
  const rows = [...table.rows];
  let n = 0;
  if (/"noRepeat":true/.test(table.dataset.tx ?? '')) return 0;
  while (n < rows.length && rows[n].cells.length && [...rows[n].cells].every((c) => c.tagName === 'TH')) n += 1;
  return n < rows.length ? n : 0;
}

/** The section a block of the text is in. */
function sectionOf(view, el) {
  let n = 0;
  for (const b of view.body.querySelectorAll(':scope > hr.section-break')) if (b.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) n += 1;
  return n;
}

/** The text of a list item in a paragraph of its own, as documents are read: it can be split, its mark stays. */
function paragraphsInItems(view) {
  for (const li of view.body.querySelectorAll('li')) {
    if (li.closest('.task-list, table') || blockChildren(li).length) continue;
    keepSelection(view, li, () => {
      const p = document.createElement('p');
      p.append(...li.childNodes);
      li.appendChild(p);
    });
  }
}

// ───────────────────────── the layout

/**
 * Columns of widths of their own: a paragraph is as wide as the column it turns out to stand in, so the
 * text is placed again until every one stands where it was thought to. The lines of a paragraph that goes
 * on in a column of another width are as wide as theirs: a float in a shape leaves each its room (`segs`:
 * the width and the end of each part, `high`: how high the text is).
 */
export function flowLayout(view, options) {
  const o = { ...options, sunk: new Map(), shrunk: new Map() };
  let assume = new Map();
  if (!o.cols.some((c) => c.uneven)) {
    // (Tables down the page with text beside them: until they stand where they belong. Rows with room to
    // spare that end a page: as high as the page lets them be.)
    for (let k = 0; ; k += 1) {
      const out = place(view, o, assume);
      for (const [row, h] of out.shorter) o.shrunk.set(row, h);
      const again = out.shorter.size > 0;
      if (k >= 6 || (!again && (k >= 4 || !out.sunk?.size || !sinkTables(view, out.sunk, o.sunk, { geo: o.geo, boxes: out.boxes, rectOf: out.rectOf })))) return out;
      releaseLines(view);
      for (const el of view.flow.querySelectorAll('[data-push]')) el.removeAttribute('data-push');
      view.pushStyle.textContent = '';
    }
  }
  for (let k = 0; ; k += 1) {
    const out = place(view, o, assume);
    const near = (a, b) => Math.abs((a ?? 0) - (b ?? 0)) < 1;
    const alike = (a, b) => (a?.col ?? 0) === b.col && (a?.segs?.length ?? 0) === (b.segs?.length ?? 0) && (!b.segs || (near(a.high, b.high) && b.segs.every((s, i) => near(s.w, a.segs[i].w) && near(s.y, a.segs[i].y))));
    const wrong = [...out.used].filter(([el, now]) => !alike(assume.get(el), now));
    if (!wrong.length || k === 13) return out;
    const next = new Map(out.used);
    // Between two columns, back and forth: the narrower one, whose lines fit in both.
    if (k > 7) for (const [el, now] of wrong) { const { ws } = o.cols[now.section]; const was = assume.get(el); if (!now.segs && !was?.segs && ws[was?.col ?? 0] < ws[now.col]) next.set(el, { ...now, col: was?.col ?? 0 }); }
    assume = next;
    releaseLines(view);
    for (const el of view.flow.querySelectorAll('[data-push]')) el.removeAttribute('data-push');
    view.pushStyle.textContent = '';
  }
}

/**
 * Places the text of `view` (a DocView in the page view). `geo`: the sections' page sizes, `cols`:
 * their columns (pagelook.js columnsOf), `assume`: the column each block is thought to stand in, `continuous[i]`: section i goes on on the page of the one before.
 * Returns { boxes: the pages, regions: the columns' areas, split: the pieces in several parts,
 * decor: what is drawn under the text (borders, colours and heading rows of the parts), areas: where
 * each part is drawn (null without columns) }.
 */
function place(view, { geo, cols, continuous, setups, flowTop, flowWidth, pageGap, sunk, shrunk }, assume) {
  const z = view.zoom || 1;
  const origin = view.flow.getBoundingClientRect();
  const toStack = (r) => ({ top: (r.top - origin.top) / z + flowTop, bottom: (r.bottom - origin.top) / z + flowTop, left: (r.left - origin.left) / z, width: r.width / z });
  const rectOf = (el) => (el.getClientRects().length ? toStack(el.getBoundingClientRect()) : null);

  // ── the rules of the style sheet, by element
  const rules = new Map();
  const extra = [];
  const set = (el, props, before) => {
    let entry = rules.get(el);
    if (!entry) { entry = { key: `${view.pushKey}${rules.size + 1}`, own: {}, before: '' }; rules.set(el, entry); el.setAttribute('data-push', entry.key); }
    Object.assign(entry.own, props);
    if (before) entry.before = before;
    return entry;
  };
  const write = () => {
    const css = [];
    for (const { key, own, before } of rules.values()) {
      const body = Object.entries(own).map(([k, v]) => `${k}: ${typeof v === 'number' ? px(v) : v} !important;`).join(' ');
      if (body) css.push(`[data-push="${key}"] { ${body} }`);
      if (before) css.push(`[data-push="${key}"]::before { ${before} }`);
    }
    const text = css.concat(extra).join('\n');
    if (view.pushStyle.textContent !== text) view.pushStyle.textContent = text;
  };

  // ── sections narrower than the widest page, and columns: the blocks' own widths
  const anyColumns = cols.some((c) => c.n > 1);
  if (anyColumns || geo.some((g) => g.inset.left > 0.01 || g.inset.right > 0.01)) {
    const inset = [];
    let section = 0;
    for (const el of view.body.children) {
      const g = geo[section].inset;
      if (cols[section].n > 1 || g.left > 0.01 || g.right > 0.01) { const cs = getComputedStyle(el); inset.push([el, section, parseFloat(cs.marginLeft) || 0, parseFloat(cs.marginRight) || 0]); }
      if (el.matches('hr.section-break')) section += 1;
    }
    for (const [el, s, left, right] of inset) {
      const g = geo[s].inset;
      const { n } = cols[s];
      const thought = assume.get(el);
      const w = cols[s].ws[thought?.col ?? 0] ?? cols[s].w;
      if (thought?.segs) {
        const { area, ws } = cols[s];
        const least = Math.min(...ws);
        let y0 = 0;
        const points = thought.segs.flatMap(({ w: own, y }, i) => { const x = px(own - least); const [a, b] = [i ? y0 + 1 : 0, (y ?? thought.high + 400) - 1]; y0 = y; return [`${x} ${px(a)}`, `${x} ${px(b)}`]; });
        set(el, { 'margin-left': left + g.left, 'margin-right': right + flowWidth - g.left - area, height: thought.high, 'box-sizing': 'content-box', 'min-height': '0', display: 'flow-root' },
          `content: ''; float: right; width: ${px(area - least)}; height: ${px(thought.high + 400)}; margin: 0; padding: 0; pointer-events: none; shape-outside: polygon(${points.join(', ')}, 100% ${px(thought.high + 400)}, 100% 0);`);
        continue;
      }
      if (n < 2) { set(el, { 'margin-left': left + g.left, 'margin-right': right + g.right }); continue; }
      const table = el.tagName === 'TABLE';
      // (A table's side is that of its column; one with a place of its own is as wide as it is.)
      let [l, r] = [left, right];
      if (table) {
        const { marginLeft: a, marginRight: b } = el.style;
        const spare = w - Math.min(el.offsetWidth, el.dataset.tx ? Infinity : w);
        if (/auto|%/.test(a) && b === 'auto') [l, r] = [spare / 2, 0]; else if (/auto|%/.test(a)) [l, r] = [spare - right, 0]; else r = 0;
      }
      set(el, { 'margin-left': l + g.left, 'margin-right': r + flowWidth - g.left - w });
      if (table) set(el, { ...(el.dataset.tx ? {} : { 'max-width': w }), ...(/%$/.test(el.style.width) ? { width: (parseFloat(el.style.width) / 100) * w } : {}) });
      // The items of a list, each in a column of its own.
      if (cols[s].uneven && /^[UO]L$/.test(el.tagName)) for (const li of el.children) { const own = cols[s].ws[assume.get(li)?.col ?? 0] ?? w; if (Math.abs(own - w) > 0.1) set(li, { 'margin-right': w - own }); }
    }
    write();
  }
  if ([coveringTables(view, set), linesOverTables(view, set)].some(Boolean)) write();
  for (const [row, h] of shrunk) { set(row, { height: h }); for (const cell of row.cells) set(cell, { height: 'auto' }); }
  if (shrunk.size) write();
  // No space between paragraphs of one style.
  const tight = [...view.body.querySelectorAll('[data-px~="contextual"]')];
  for (const el of tight) {
    const style = (e) => `${e?.tagName}|${[...(e?.classList ?? [])].join()}`;
    if (style(el.previousElementSibling) === style(el)) set(el, { 'margin-top': 0 });
    if (style(el.nextElementSibling) === style(el)) set(el, { 'margin-bottom': 0 });
  }
  if (tight.length) write();
  if (anyColumns) paragraphsInItems(view);
  view.layoutTabs([view.body, view.notes]);

  const range = document.createRange();
  const textRects = (el) => {
    const list = [];
    const take = (rects) => { for (const r of rects) if (r.height > 0.5 * z) list.push(toStack(r)); };
    if (!el.querySelector('img, .shape, .math')) { range.selectNodeContents(el); take(range.getClientRects()); return list; }
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) { range.selectNodeContents(child); take(range.getClientRects()); } else if (child.nodeType === 1) {
          if (child.matches('img, .shape, .math')) {
            const cs = getComputedStyle(child);
            if (cs.position !== 'absolute' && cs.float === 'none') take([child.getBoundingClientRect()]);
          } else if (child.childNodes.length) walk(child);
          else take(child.getClientRects());
        }
      }
    };
    walk(el);
    return list;
  };
  /**
   * Where a footnote may be divided: its lines, [{ top, bottom, child, first (of its paragraph) }]. A list,
   * a table or a paragraph with something beside its text stays whole. (Measured once, before it is placed.)
   */
  const noteLines = (el) => {
    const note = notes.get(el);
    if (note.lines) return note.lines;
    note.lines = [];
    for (const child of el.children) {
      const own = rectOf(child);
      if (!own) continue;
      const whole = !child.matches('p, h1, h2, h3, h4, h5, h6') || [...child.querySelectorAll('[style*="float"]')].length || child.hasAttribute('data-drop-cap');
      const lines = whole ? [own] : linesOf(own, textRects(child));
      (lines.length ? lines : [own]).forEach((l, i) => note.lines.push({ top: l.top, bottom: l.bottom, child, first: i === 0 }));
    }
    const moved = (rectOf(el)?.top ?? note.zero) - note.zero;
    note.lines.forEach((l) => { l.top -= moved; l.bottom -= moved; });
    note.lines.forEach((l, i) => { if (i + 1 < note.lines.length) l.bottom = note.lines[i + 1].top; });
    return note.lines;
  };

  // ── footnotes at the foot of the page their mark stands on: out of the text, as wide as its area
  const notes = new Map();
  const noteLine = { css: '', width: 0, room: 0 };
  if (!view.notesWrap.hidden && setups[0] && view.doc.look?.x?.notes?.footPlace !== 'end') {
    const rule = view.notesWrap.querySelector('.notes-rule');
    let section = 0;
    const marks = new Map();
    for (const el of view.body.querySelectorAll('sup.fn-ref[data-note], :scope > hr.section-break')) { if (el.tagName === 'HR') section += 1; else if (!marks.has(el.dataset.note) && el.getClientRects().length) marks.set(el.dataset.note, { mark: el, section }); }
    const width = (g) => flowWidth - g.inset.left - g.inset.right;
    for (const el of view.notes.children) {
      const at = marks.get(el.dataset.noteBody);
      if (!at || el.dataset.endnote) continue;
      const g = geo[at.section];
      set(el, { position: 'absolute', left: g.inset.left, top: 0, width: width(g), margin: 0 });
      notes.set(el, { ...at, left: g.inset.left, width: width(g) });
    }
    if (notes.size) {
      const cs = getComputedStyle(rule);
      const look = view.doc.look.x?.notes ?? {};
      const gaps = [look.above, look.below, look.between].map((pt, i) => (pt > 0 ? (pt * 96) / 72 : NOTE_GAP[i]));
      const thick = cs.borderTopStyle === 'none' ? 0 : parseFloat(cs.borderTopWidth) || 0;
      Object.assign(noteLine, { css: thick ? `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}` : '', width: rule.offsetWidth / (view.notesWrap.clientWidth || 1), room: gaps[0] + thick + gaps[1], above: gaps[0] });
      write();
      for (const [el, note] of notes) {
        const r = rectOf(el);
        note.zero = r?.top ?? 0;
        note.h = (r ? r.bottom - r.top : 0) + gaps[2];
        const g = geo[note.section];
        note.gap = gaps[2];
        if (note.h > (g.height - g.top - g.bottom) * NOTE_MAX && noteLines(el).length < 2) { notes.delete(el); rules.delete(el); el.removeAttribute('data-push'); }
      }
      if (notes.size === view.notes.children.length) set(rule, { display: 'none' });
      write();
    }
  }

  // ── a table the text should go around that leaves it no room
  let filled = false;
  for (const el of view.body.querySelectorAll(':scope > table[data-wrap="square"]')) {
    const cs = getComputedStyle(el);
    if (cs.float === 'none' || cs.position === 'absolute') continue;
    const s = sectionOf(view, el);
    const full = cols[s].n > 1 ? cols[s].w : flowWidth - geo[s].inset.left - geo[s].inset.right;
    if (full - el.offsetWidth - (parseFloat(cs.marginLeft) || 0) - (parseFloat(cs.marginRight) || 0) >= BESIDE_MIN) continue;
    set(el, { float: 'none', ...(cs.float === 'right' ? { 'margin-left': 'auto' } : {}) });
    filled = true;
  }
  if (filled) write();

  // ── tables beside each other, and those that stand by the page
  const standing = standingTables(view, sunk);
  const sinking = sunkTables(view, sunk, { geo, set });
  for (const [el, s] of standing) {
    const r = rectOf(el);
    set(el, { position: 'absolute', left: 0, top: 0, margin: 0 });
    Object.assign(s, { page: null, width: r?.width ?? 0, height: r ? r.bottom - r.top : 0 });
  }
  const besides = sideBySide(view, { rectOf, set, widthOf: (el) => { const s = sectionOf(view, el); const g = geo[s].inset; return { left: g.left, width: cols[s].n > 1 ? cols[s].w : flowWidth - g.left - g.right }; } });
  if (standing.size || sinking.size || besides) write();
  const inLine = tablesInLines(view, { rectOf, set, extra, write, full: (el) => { const g = geo[sectionOf(view, el)]; return g.height - g.top - g.bottom; } });
  for (const [el, s] of standing) { const r = rectOf(el); Object.assign(s, { zeroX: r?.left ?? 0, zeroY: r?.top ?? 0, height: r ? r.bottom - r.top : s.height }); }

  // ── measuring
  const { items, containers } = collect(view, rectOf, new Map([...notes, ...standing, ...sinking]));
  // Each standing table goes by the piece that follows it (the last one by the piece before).
  const anchors = new Map();
  for (const [el, s] of standing) {
    const item = items.find((i) => el.compareDocumentPosition(i.el) & Node.DOCUMENT_POSITION_FOLLOWING && !view.notes.contains(i.el)) ?? items.findLast((i) => view.body.contains(i.el));
    if (!item) continue;
    if (!anchors.has(item)) anchors.set(item, []);
    anchors.get(item).push(s);
  }
  if (!items.length) { releaseLines(view); return { boxes: [{ top: 0, p: geo[0], section: 0, number: setups[0]?.startNumber || 1 }], regions: [], split: [], decor: [], areas: null, used: new Map(), shorter: new Map() }; }
  const floats = [...view.flow.querySelectorAll('[style*="float"]')].filter((el) => getComputedStyle(el).float !== 'none').map(rectOf).filter(Boolean);
  /** Where an item may be cut, measured when it is first needed: { units, ok[i]: before unit i }. */
  const unitsOf = (item) => {
    if (item.cut) return item.cut;
    let units = [];
    let head = 0;
    const beside = floats.filter((r) => r.bottom > item.top + 1 && r.top < item.bottom - 1);
    if (item.kind === 'table') { units = rowsOf(item, rectOf); head = headRows(item.el); if (/"whole":true/.test(item.el.dataset.tx ?? '') && item.bottom - item.top <= fullOf(item)) units = []; } else if (item.kind === 'text') {
      const cs = getComputedStyle(item.el);
      if (/^(block|list-item|flow-root)$/.test(cs.display) && !/^avoid/.test(cs.breakInside)) { const rects = textRects(item.el); units = linesOf(item, rects); if (rects.length) item.lines = [rects[0], rects.reduce((a, b) => (b.bottom > a.bottom ? b : a))]; }
    }
    if (units.length < 2 && !(units.length && item.kind === 'table' && !head)) units = [];
    // A cut never goes through a floating picture, nor between a table's heading rows and its first row.
    const ok = units.map((u, i) => i > 0 && !beside.some((r) => r.top < u.top - 1 && r.bottom > u.top + 1) && !(item.kind === 'table' && u.row <= head));
    let headHeight = 0;
    let headTop = 0;
    if (head && units.length) {
      headTop = rectOf(item.el.rows[0])?.top ?? item.top;
      headHeight = (units.find((u) => u.row >= head)?.top ?? headTop) - headTop;
      if (headHeight > HEAD_MAX) { head = 0; headHeight = 0; }
    }
    item.cut = { units, ok, head, headHeight, floating: beside.length > 0 };
    return item.cut;
  };
  /**
   * Lines measured by the letters (--em, editor.css): a page's first line stands at its very top and its
   * last one needs room for its letters only, so the half gaps above and below a line may lie outside.
   */
  const gapsOf = (item) => {
    if (item.gaps) return item.gaps;
    item.gaps = { top: inLine.get(item.el)?.top ?? 0, bottom: 0 };
    if (item.kind !== 'text' || inLine.has(item.el) || !/\d/.test(getComputedStyle(/^(OL|UL|LI)$/.test(item.el.tagName) ? item.el.querySelector('p') ?? item.el : item.el).getPropertyValue('--em'))) return item.gaps;
    const walker = document.createTreeWalker(item.el, NodeFilter.SHOW_TEXT, (n) => (n.data.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP));
    // (Runs the line is tall enough for and the boxes of scaled letters have no line of their own.)
    const half = (node) => { const cs = getComputedStyle(node?.parentElement.closest(':not([data-even], [data-cw])') ?? item.el); return Math.max(0, ((parseFloat(cs.lineHeight) || 0) - parseFloat(cs.fontSize)) / 2); };
    const first = walker.nextNode();
    let last = first;
    for (let node = first; node; node = walker.nextNode()) last = node;
    const cs = getComputedStyle(item.el);
    const edge = (side) => (parseFloat(cs[`border${side}Width`]) || 0) + (parseFloat(cs[`padding${side}`]) || 0);
    item.gaps = { top: edge('Top') ? 0 : half(first), bottom: edge('Bottom') ? 0 : half(last) };
    return item.gaps;
  };
  /** The room a page of an item's section has for text. */
  function fullOf(item) { const g = geo[item.section]; return g.height - g.top - g.bottom; }
  /** A table in a cell, as an item of its own with the units it may be cut in (null: it stays whole). */
  const inners = new Map();
  function inner(el) {
    if (inners.has(el)) return inners.get(el);
    const r = rectOf(el);
    const item = r && { kind: 'table', el, push: el, section: 0, ...r };
    inners.set(el, null);
    if (!item || /"whole":true/.test(el.dataset.tx ?? '')) return null;
    const cs = getComputedStyle(el);
    if (cs.display !== 'table' || cs.float !== 'none' || cs.position === 'absolute' || cs.position === 'fixed') return null;
    const keep = /"keepRows":true/.test(el.dataset.tx ?? '');
    const rows = rowsOf(item, rectOf);
    const units = rows.flatMap((unit, i) => (keep || unit.bottom - unit.top < INNER_MIN ? [unit] : divided(el, unit, rows[i + 1], { rectOf, textRects, linesOf, inner }) ?? [unit]));
    if (units.length < 2) return null;
    item.cut = { units, ok: units.map((_, i) => i > 0), head: 0, headHeight: 0, floating: false };
    inners.set(el, item);
    return item;
  }
  /** The row at unit `i` of a table in units of some lines each, where that can be. → whether it was divided. */
  const finer = (item, i) => {
    const { units, ok, head } = unitsOf(item);
    const unit = units[i];
    if (item.kind !== 'table' || !unit || unit.fine || unit.row < head || cols[item.section].n > 1) return false;
    unit.fine = true;
    if (/"keepRows":true/.test(item.el.dataset.tx ?? '') && unit.bottom - unit.top <= fullOf(item)) return false;
    const more = divided(item.el, unit, units[i + 1], { rectOf, textRects, linesOf, inner });
    if (!more) return false;
    units.splice(i, 1, ...more);
    ok.splice(i, 1, ok[i], ...more.slice(1).map(() => true));
    for (const c of calls.get(item) ?? []) if (c.unit > i) c.unit += more.length - 1; else if (c.unit === i) c.unit = i + Math.max(0, more.findLastIndex((u) => u.top <= c.y));
    return true;
  };
  /** Whether the lines of an item can go on in a column of another width. */
  const pliable = (item) => item.kind === 'text' && item.el.parentElement === view.body && !unitsOf(item).floating && !item.el.hasAttribute('data-drop-cap');
  /** How wide an item is in column `col` (a paragraph over columns of different widths spans them all). */
  const widthIn = (item, col) => (assume.get(item.el)?.segs ? item.width - cols[item.section].area + cols[item.section].ws[col] : item.width);
  // The notes each item calls, by the line (or row) their mark is in.
  const calls = new Map();
  for (const [el, note] of notes) {
    const item = items.findLast((i) => i.el.contains(note.mark));
    if (!item) continue;
    const r = rectOf(note.mark);
    const y = r ? (r.top + r.bottom) / 2 : item.top;
    const { units } = unitsOf(item);
    const unit = Math.max(0, units.findLastIndex((u) => u.top <= y));
    if (!calls.has(item)) calls.set(item, []);
    calls.get(item).push({ el, unit, y, h: note.h });
  }
  // (In columns: the room a page's notes take all in all, as it turned out the last time.)
  const kept = new Map();
  let assumed = null;
  const called = (item, from, to) => (calls.get(item) ?? []).filter((c) => c.unit >= from && c.unit < to);
  // The footnotes that go on on another page: el → its parts [{ page, from, to, h }], and what is still to be placed.
  const noteParts = new Map();
  let carry = [];
  let textDone = false;
  /** How high the lines `from` … `to` of a note are (the last part with the space after the note). */
  const notePart = (el, from, to) => { const lines = noteLines(el); const { zero, h } = notes.get(el); return (to < lines.length ? lines[to].top : zero + h) - (from ? lines[from].top : zero); };
  /** How many lines of a note from `from` fit in `room`; never one line alone at either end. */
  const noteFit = (el, from, room) => {
    const lines = noteLines(el);
    let to = from;
    while (to < lines.length && notePart(el, from, to + 1) - (to + 1 === lines.length ? notes.get(el).gap : 0) <= room + EPS) to += 1;
    if (to < lines.length && lines.length - to < WIDOW) to = lines.length - WIDOW;
    return to - from >= Math.min(WIDOW, lines.length - from) ? to - from : 0;
  };
  /** The rest of a footnote at the foot of a page that was just begun. */
  const goOn = (page) => {
    if (!carry.length) return;
    const full = footOf(page) - contentTop(page);
    let room = full - noteLine.room - (textDone ? 0 : Math.min(NOTE_TEXT, full / 3));
    let used = 0;
    while (carry.length) {
      const [{ el, from }] = carry;
      const lines = noteLines(el);
      const n = noteFit(el, from, room) || (used ? 0 : 1);
      if (!n) break;
      const h = notePart(el, from, from + n);
      noteParts.get(el).push({ page, from, to: from + n, h });
      used += h;
      room -= h;
      if (from + n < lines.length) { carry[0].from = from + n; break; }
      carry.shift();
    }
    kept.set(page, noteLine.room + used);
  };
  /** The notes called by units `from` … `to` of an item were placed with it: what is under them is `left` px. */
  const keepNotes = (item, from, to, page, left) => {
    const list = called(item, from, to);
    if (!list.length) return;
    if (assumed) return;
    if (carry.length) { for (const c of list) { noteParts.set(c.el, []); carry.push({ el: c.el, from: 0 }); } return; }
    const whole = noteRoom(item, from, to, page);
    const before = kept.get(page) ?? 0;
    const last = list[list.length - 1];
    const n = whole > left + EPS ? noteFit(last.el, 0, left - (whole - last.h)) : 0;
    if (!n || n >= noteLines(last.el).length) { kept.set(page, before + whole); return; }
    noteParts.set(last.el, [{ page, from: 0, to: n, h: notePart(last.el, 0, n) }]);
    carry.push({ el: last.el, from: n });
    // (The text goes on on the next page: nothing stands between the mark's line and the notes.)
    kept.set(page, before + Math.max(left, 0));
  };
  /**
   * The room the notes called by units `from` … `to` need where `left` px are free under their text: all of
   * it, or (the last one goes on on the next page) what there is. Infinity: the note before has not ended.
   */
  const noteNeed = (item, from, to, page, left) => {
    const whole = noteRoom(item, from, to, page);
    if (!whole || whole <= left + EPS) return whole && carry.length ? Infinity : whole;
    if (carry.length) return Infinity;
    const list = called(item, from, to);
    const last = list[list.length - 1];
    const n = noteFit(last.el, 0, left - (whole - last.h));
    return n && n < noteLines(last.el).length ? Math.max(0, left) : whole;
  };
  /** The room (px) the notes called by units `from` … `to` of an item take at the foot of page `page`. */
  const noteRoom = (item, from, to, page) => {
    if (assumed || !calls.has(item)) return 0;
    const h = called(item, from, to).reduce((sum, c) => sum + c.h, 0);
    return h && !kept.get(page) ? h + noteLine.room : h;
  };
  // (A row cut between two lines: with the room above its first line there.)
  const topOfUnit = (item, from) => (from ? unitsOf(item).units[from].top - (unitsOf(item).units[from].lead ?? 0) : item.top);
  /** How many units from `from` fit in `room` px (0: none), with no single line left alone. */
  const cut = (item, from, room, force, page) => {
    const { units, ok } = unitsOf(item);
    if (!units.length || inLine.get(item.el)?.whole || (cols[item.section].uneven && !force && !pliable(item))) return 0;
    const start = topOfUnit(item, from);
    let fit = 0;
    const fill = () => {
      while (from + fit < units.length) {
        const text = units[from + fit].bottom - start;
        const need = noteNeed(item, from, from + fit + 1, page, room - text);
        if (text + need > room + EPS) break;
        fit += 1;
        // (A note that goes on takes the rest of the page.)
        if (need && need < noteRoom(item, from, from + fit, page) - EPS) break;
      }
    };
    fill();
    if (from + fit < units.length && finer(item, from + fit)) fill();
    const keep = item.kind === 'text' && !item.el.matches('[data-px~="widows"]') ? WIDOW : 1;
    let n = fit;
    while (n > 0 && (!ok[from + n] || units.length - from - n < keep || (from === 0 && n < keep))) n -= 1;
    if (n || !force) return n;
    // Nothing fits nicely in a whole page: what fits goes there, at least one line.
    n = Math.max(1, fit);
    return from + n < units.length ? n : 0;
  };

  // Where pages of the document's last layout began (editor/linehints.js).
  const hints = lineHints(view, items, setups);
  let old = null;
  // What a page may have more of than fits: { page, px }, and how far its notes are down.
  let over = null;
  const lowered = new Map();

  // ── placing
  const boxes = [{ top: 0, p: geo[0], section: 0, number: setups[0]?.startNumber || 1 }];
  const addPage = (section) => {
    const prev = boxes[boxes.length - 1];
    const x = prev.section !== section ? setups[section]?.x : null;
    const push = (more) => { const b = boxes[boxes.length - 1]; boxes.push({ top: b.top + b.p.height + pageGap, p: geo[section], section, number: b.number + 1, ...more }); };
    // A section that starts on an odd (or even) page: an empty page before it where the next one is not.
    const odd = x?.startsOn === 'odd' ? 1 : x?.startsOn === 'even' ? 0 : null;
    if (odd !== null && (prev.number + 1) % 2 !== odd) push({ p: prev.p, section: prev.section, blank: true });
    push(x?.restart ? { number: setups[section].startNumber || 1 } : {});
    goOn(boxes.length - 1);
    return boxes.length - 1;
  };
  // "The page number starts again here": by the piece that holds the mark.
  const renumber = new Map();
  for (const field of view.body.querySelectorAll('.field[data-field^="newnum:page:"]')) { const item = items.find((i) => i.el === field || i.el.contains(field)); if (item) renumber.set(item, Number(field.dataset.field.split(':')[2]) || 1); }
  const contentTop = (page) => boxes[page].top + boxes[page].p.top;
  const footOf = (page) => boxes[page].top + boxes[page].p.height - boxes[page].p.bottom;
  const contentBottom = (page) => footOf(page) - ((assumed ?? kept).get(page) ?? 0) + (over?.page === page ? over.px : 0);
  if (hints.size) old = oldPlaces(hints, { items, unitsOf, topOfUnit, gapsOf, noteRoom, contentTop });
  // What tables that stand on a page keep free of text: [{ top, bottom }] by page.
  let bands = new Map();
  // (Of the column the text stands in: a table in the right one leaves the left one free.)
  let walker = null;
  const inWay = (b) => {
    const c = cols[items[walker?.i]?.section];
    if (!c || c.n < 2) return true;
    const left = geo[items[walker.i].section].inset.left + c.xs[walker.col];
    return b.right > left + 2 && b.left < left + c.ws[walker.col] - 2;
  };
  const bandUnder = (page, y) => (bands.get(page) ?? []).find((b) => b.bottom > y + EPS && b.top < contentBottom(page) && inWay(b));
  /** `y`, or the first place under the tables that stand there. */
  const clear = (page, y) => { for (let b = bandUnder(page, y); b && b.top <= y + EPS; b = bandUnder(page, y)) y = b.bottom; return y; };
  const endAt = (page, y) => Math.min(contentBottom(page), bandUnder(page, y)?.top ?? Infinity);
  const styled = (item, name, value) => item.push.style?.[name] === value || item.el.style?.[name] === value;
  const keeps = (item) => (isHeading(item.el) && !item.el.matches('[data-px~="loose"]')) || styled(item, 'breakAfter', 'avoid');
  const breaks = (item) => styled(item, 'breakBefore', 'page') || styled(item, 'pageBreakBefore', 'always');
  // The empty line of the paragraph a table hangs from, after that table: it never begins a page.
  const hostLine = (item) => {
    if (item.kind !== 'text' || item.el.tagName !== 'P' || item.el.textContent.trim() || item.el.querySelector('img, .shape, .math, .field')) return false;
    const table = item.el.previousElementSibling;
    return Boolean(table?.matches('table[data-tx*=\'"anchored":true\'][data-tx*=\'"tight":true\']')) && (item.el.dataset.ln ? standing.has(table) && !standing.get(table).over : table.hasAttribute('data-ln') || standing.has(table));
  };
  // Whether the text before item `i` has lines whose old places are not known: then it was laid out anew.
  let firstNew = -1;
  const newLines = (i) => {
    if (firstNew < 0) { const n = items.findIndex((it) => it.el.parentElement === view.body && it.kind === 'text' && !it.el.dataset.ln && !it.el.previousElementSibling?.matches('table[data-ln]')); firstNew = n < 0 ? Infinity : n; }
    return firstNew < i;
  };
  const isBreak = (item, name) => item.el.tagName === 'HR' && item.el.classList.contains(name);

  const places = new Array(items.length);
  const state = { i: 0, from: 0, cur: 0, section: 0, col: 0, colTop: contentTop(0), end: null, deep: contentTop(0), forcePage: false, forceColumn: false, sync: false, edited: false, area: '', first: 0 };
  // Where the section's last page begins (its columns may be made even from there).
  let check = { i: 0, from: 0, colTop: state.colTop, cur: 0 };

  /** What must stand together at the start of item `i`: headings with the start of what follows them. */
  const together = (i, room, page) => {
    let j = i;
    while (j + 1 < items.length && keeps(items[j]) && items[j + 1].section === items[i].section) j += 1;
    if (j === i) return 0;
    const last = items[j];
    let before = 0;
    for (let k = i; k < j; k += 1) before += noteRoom(items[k], 0, Infinity, page);
    const text = last.bottom - items[i].top + before;
    const height = text + noteNeed(last, 0, Infinity, page, room - text);
    if (height <= room) return height;
    const n = cut(last, 0, room - before - (last.top - items[i].top), false, page);
    return n ? unitsOf(last).units[n - 1].bottom - items[i].top + before + noteRoom(last, 0, n, page) : height;
  };

  /**
   * Places the items from state `s` up to `end` into `out`. `limit`: no column is taller than this and
   * no new page starts (making the columns even): false when they do not fit so.
   */
  const run = (s, end, out, limit = null) => {
    walker = s;
    const bottomNow = (y) => (limit === null ? endAt(s.cur, y) : Math.min(endAt(s.cur, y), s.colTop + limit));
    while (s.i < end) {
      const item = items[s.i];
      const { section } = item;
      const multi = cols[section].n > 1;
      const gaps = gapsOf(item);
      // (The space of a line comes after it, here half of it stands over the letters: that half less what the
      // first line of the page left out is no room the last line needs.)
      const under = () => (limit === null && gaps.bottom ? Math.max(0, 2 * gaps.bottom - (s.lifted ?? gaps.bottom)) : gaps.bottom);
      const height = (room) => { const text = item.bottom - item.top - under(); return text + noteNeed(item, 0, Infinity, s.cur, room - text); };
      let failed = false;
      const newPage = () => {
        if (limit !== null) { failed = true; return s.colTop; }
        s.cur = addPage(section); s.col = 0; s.colTop = contentTop(s.cur); s.deep = s.colTop;
        check = { i: s.i, from: s.from, colTop: s.colTop, cur: s.cur };
        return clear(s.cur, s.colTop);
      };
      const next = (at = null) => {
        // Under the table that stands in the way, where there is still room.
        const band = at === null ? null : bandUnder(s.cur, at);
        if (band) { const y = clear(s.cur, band.bottom); if (y < contentBottom(s.cur) - 12) return y; }
        if (multi && s.col + 1 < cols[section].n) { s.col += 1; return clear(s.cur, s.colTop); }
        return newPage();
      };
      const nextRow = () => {
        if (s.deep > contentBottom(s.cur) - 12) return newPage();
        s.col = 0; s.colTop = s.deep;
        return clear(s.cur, s.colTop);
      };
      const stays = limit === null && isBreak(item, 'page-break');
      // It stood on this page, though there is no room for it now.
      let kept0 = false;
      let y = s.resume ?? (s.end === null ? item.top : s.end + (item.top - items[s.i - 1].bottom));
      s.resume = undefined;
      const hinted = limit === null ? old : null;
      // A page or column begins here: how much it may be overfull.
      const begin = () => {
        if (!hinted || (s.area === `${s.cur}|${s.col}|${s.colTop}`)) return;
        s.area = `${s.cur}|${s.col}|${s.colTop}`;
        s.first = s.i;
        over = null;
        const px = s.edited ? 0 : hinted.over(s.i, s.from, contentBottom(s.cur) - s.colTop, s.cur, (b) => breaks(b) || isBreak(b, 'page-break') || isBreak(b, 'column-break') || isBreak(b, 'section-break'));
        if (px) { over = { page: s.cur, px }; lowered.set(s.cur, Math.max(px, lowered.get(s.cur) ?? 0)); }
      };
      if (s.from === 0) {
        // Something taller than a page ran over its end: the text goes on on the pages after it.
        while (limit === null && y >= boxes[s.cur].top + boxes[s.cur].p.height + pageGap / 2) {
          s.cur = s.cur + 1 < boxes.length ? s.cur + 1 : addPage(boxes[s.cur].section);
          s.col = 0; s.colTop = contentTop(s.cur); s.deep = s.colTop;
          check = { i: s.i, from: 0, colTop: s.colTop, cur: s.cur };
          y = Math.max(y, s.colTop);
        }
        if (section !== s.section) {
          s.section = section;
          s.col = 0;
          if (continuous[section]) {
            y = Math.max(y, s.deep);
            if (y > contentBottom(s.cur) - EPS) y = newPage();
            else { s.colTop = y; s.deep = y; check = { i: s.i, from: 0, colTop: y, cur: s.cur }; }
          } else y = newPage();
        } else if (s.forcePage || (breaks(item) && y > contentTop(s.cur) + 1)) y = newPage(); // (Two page breaks in a row leave an empty page.)
        // (Where there is one column it is a page break. Parallel columns: a break in the last one goes on
        // in the first, under the deepest of them.)
        else if (s.forceColumn) y = cols[section].kind === 'parallel' && multi && s.col + 1 >= cols[section].n ? nextRow() : next();
        // (A page break under a full page stays on it: on the next one it would leave that page empty.)
        else if (stays) y = Math.max(y, s.colTop);
        else if (hostLine(item) && limit === null && out[s.i - 1]?.parts.at(-1).page === s.cur && (item.el.dataset.ln ? newLines(s.i) && y <= standsAt(item.el.previousElementSibling, standing.get(item.el.previousElementSibling), { geo: geo[section], box: boxes[s.cur], para: y }).top : y + height(0) > bottomNow(y))) kept0 = true;
        else if ((y > contentBottom(s.cur) - EPS || y !== clear(s.cur, y)) && hinted?.stays(s, s.i, y, footOf(s.cur)) != null) { y = hinted.stays(s, s.i, y, footOf(s.cur)); kept0 = true; }
        else if (y > contentBottom(s.cur) - EPS || (limit !== null && y > bottomNow(y) - EPS)) y = next();
        else y = clear(s.cur, y);
        if (hinted && !stays && !kept0 && y > s.colTop + 1 && hinted.endsBefore(s, item, bottomNow(y) - y, footOf(s.cur) - contentTop(s.cur))) y = next();
        begin();
        for (let tries = 0; !stays && !kept0 && !failed && y > s.colTop + 1 && tries < 8; tries += 1) {
          const was = y;
          const room = bottomNow(y) - y;
          const full = footOf(s.cur) - contentTop(s.cur);
          const group = together(s.i, room, s.cur);
          const own = group ? 0 : height(room);
          const there = (group ? group > room + EPS : own > room + EPS) ? hinted?.stays(s, s.i, y, footOf(s.cur)) : null;
          if (there != null) { y = there; kept0 = true; break; }
          if (group ? group > room + EPS && group <= full : own > room + EPS && !cut(item, 0, room + under(), false, s.cur) && (own <= full || calls.has(item) || unitsOf(item).units.length)) y = next(y);
          if (y === was || y <= s.colTop + 1) break;
        }
        if (failed) return false;
        begin();
        if (hinted && !stays && !kept0) y = hinted.settle(s, s.i, y, s.first === s.i, bottomNow(y));
        out[s.i] = { parts: [] };
        if (limit === null) for (const t of anchors.get(item) ?? []) Object.assign(t, { now: s.cur, para: y });
      }
      // The item itself, cut as often as it must be.
      for (;;) {
        // (Not where something wide keeps a place of its own there.)
        const at = y + (s.from ? unitsOf(item).headHeight : 0) - (y <= s.colTop + 1 ? gaps.top : 0);
        const start = topOfUnit(item, s.from);
        const rest = item.bottom - start;
        if (y <= s.colTop + 1) s.lifted = gaps.top;
        const room = bottomNow(y) - at + under();
        const long = rest + noteNeed(item, s.from, Infinity, s.cur, room - rest) > room + EPS;
        let n = long ? cut(item, s.from, room, limit === null && y <= s.colTop + 1, s.cur) : 0;
        // The line an old page began with, where it is near the end of this one.
        const was = hinted && !s.edited ? hinted.cutAt(item, s.from) : 0;
        const lost = was ? room - (topOfUnit(item, was) - start) : 0;
        const there = was && (n ? was <= s.from + n && lost < 90 : !long && lost < (s.sync ? 0.4 : 0.15) * (footOf(s.cur) - contentTop(s.cur)));
        if (there) n = was - s.from; else if (kept0 && rest < 200) n = 0;
        if (limit !== null && !n && long) return false;
        const h = n ? unitsOf(item).units[s.from + n - 1].bottom - start : rest;
        out[s.i].parts.push({ from: s.from, y: at, h, page: s.cur, col: s.col, colTop: s.colTop });
        s.deep = Math.max(s.deep, at + h);
        s.end = at + h;
        if (calls.has(item)) keepNotes(item, s.from, n ? s.from + n : Infinity, s.cur, room - h);
        if (!n) break;
        s.from += n;
        y = next(at + h);
        if (failed) return false;
        if (hinted) { begin(); if (item.kind === 'text') s.sync = Boolean(there); }
      }
      if (limit === null && renumber.has(item)) boxes[out[s.i].parts[0].page].number = renumber.get(item);
      if (limit === null && renumber.has(item)) for (let k = out[s.i].parts[0].page + 1; k < boxes.length; k += 1) boxes[k].number = boxes[k - 1].number + 1;
      s.from = 0;
      s.forcePage = isBreak(item, 'page-break') && !isBreak(item, 'section-break');
      s.forceColumn = isBreak(item, 'column-break');
      // A section break at the very end: the new section has a page of its own (unless it goes on).
      if (isBreak(item, 'section-break') && s.i === items.length - 1 && geo.length > section + 1 && !continuous[section + 1]) addPage(section + 1);
      s.i += 1;
    }
    return true;
  };

  /** The columns of a section's last page end even (above a section that goes on on that page). */
  const balance = (section, end) => {
    if (cols[section].n < 2 || check.i >= end || items[check.i].section !== section) return;
    const start = { ...check };
    const before = start.from ? places[start.i].parts.filter((p) => p.page !== start.cur) : [];
    const attempt = (limit) => {
      const out = [];
      if (start.from) out[start.i] = { parts: [...before] };
      const s = { i: start.i, from: start.from, cur: start.cur, section, col: 0, colTop: start.colTop, end: null, resume: start.colTop, deep: start.colTop, forcePage: false, forceColumn: false };
      return run(s, end, out, limit) ? { out, deep: s.deep, end: s.end } : null;
    };
    let hi = contentBottom(start.cur) - start.colTop;
    let best = attempt(hi);
    if (!best) return;
    for (let lo = 0; hi - lo > 1;) {
      const mid = (lo + hi) / 2;
      const tried = attempt(mid);
      if (tried) { hi = mid; best = tried; } else lo = mid;
    }
    best.out.forEach((place, i) => { places[i] = place; });
    state.deep = best.deep;
    state.end = best.end;
  };

  /**
   * In columns the notes stand under all of them, as wide as the page: what is more than a part of the page
   * goes on at the foot of the next ones, before the notes called there. They leave the text up to the last
   * mark on its page.
   */
  const dividedNotes = () => {
    const called0 = new Map();
    const needs = new Map();
    /** How high the columns of the page must be for the text up to the line with the mark. */
    const upTo = (item, part, unit) => {
      const n = cols[item.section].n;
      const top = contentTop(part.page);
      const high = contentBottom(part.page) - top;
      const { units } = unitsOf(item);
      const low = units[unit] ? part.y + units[unit].bottom - topOfUnit(item, part.from) : part.y + part.h;
      return Math.max(needs.get(part.page) ?? 0, (part.col * high + low - top) / n + (n > 1 ? 12 : 1));
    };
    items.forEach((item, i) => {
      if (!calls.has(item)) return;
      const { parts } = places[i];
      for (const [k, part] of parts.entries()) for (const c of called(item, part.from, parts[k + 1]?.from ?? Infinity)) { if (!called0.has(part.page)) called0.set(part.page, []); called0.get(part.page).push(c.el); needs.set(part.page, upTo(item, part, c.unit)); }
    });
    const out = new Map();
    noteParts.clear();
    let rest = [];
    const last = Math.max(-1, ...called0.keys());
    for (let page = 0; page <= last || rest.length; page += 1) {
      const list = [...rest, ...(called0.get(page) ?? []).map((el) => ({ el, from: 0 }))];
      rest = [];
      if (!list.length) continue;
      if (page >= boxes.length) { addPage(boxes[boxes.length - 1].section); restPages += 1; }
      const full = footOf(page) - contentTop(page);
      let room = (page < textPages ? Math.min(full * NOTE_MAX, full - (needs.get(page) ?? 0)) : full) - noteLine.room;
      out.set(page, []);
      for (const { el, from } of list) {
        const lines = noteLines(el);
        const n = rest.length ? 0 : noteFit(el, from, room) || (out.get(page).length ? 0 : 1);
        if (!n) { rest.push({ el, from }); continue; }
        const h = notePart(el, from, from + n);
        out.get(page).push({ el, h, from });
        if (from || from + n < lines.length) { if (!noteParts.has(el)) noteParts.set(el, []); noteParts.get(el).push({ page, from, to: from + n, h }); }
        if (from + n < lines.length) rest.push({ el, from: from + n });
        room -= h;
      }
    }
    return out;
  };

  /** The notes of every page: page → [{ el, h, from }] (first the rest of those that began before it). */
  const notesOn = () => {
    if (assumed) return dividedNotes();
    const out = new Map();
    items.forEach((item, i) => {
      if (!calls.has(item)) return;
      const { parts } = places[i];
      for (const [k, part] of parts.entries()) for (const c of called(item, part.from, parts[k + 1]?.from ?? Infinity)) { if (noteParts.has(c.el)) continue; if (!out.has(part.page)) out.set(part.page, []); out.get(part.page).push({ el: c.el, h: c.h, from: 0 }); }
    });
    for (const [el, parts] of noteParts) parts.forEach((p) => { if (p.from === 0 && parts.length > 1) { if (!out.has(p.page)) out.set(p.page, []); out.get(p.page).push({ el, ...p }); } });
    const rest = new Map();
    for (const [el, parts] of noteParts) for (const p of parts) if (p.from || parts.length === 1) { if (!rest.has(p.page)) rest.set(p.page, []); rest.get(p.page).push({ el, ...p }); }
    for (const [page, list] of rest) out.set(page, [...list, ...(out.get(page) ?? [])]);
    return out;
  };
  if (anyColumns && notes.size) assumed = new Map();
  let pageNotes;
  let textPages = 0;
  let restPages = 0;
  /** Where the standing tables are after a pass. → whether the text must be placed again round them. */
  const stand = () => {
    if (!standing.size) return false;
    const before = JSON.stringify([...bands]);
    bands = new Map();
    for (const [el, t] of standing) {
      if (t.now === undefined) continue;
      Object.assign(t, standsAt(el, t, { geo: geo[t.section], box: boxes[t.now], para: t.para }));
      if (t.over) continue;
      if (!bands.has(t.now)) bands.set(t.now, []);
      bands.get(t.now).push({ top: t.top - t.above, bottom: t.top + t.height + t.below, left: t.left, right: t.left + t.width });
    }
    for (const list of bands.values()) list.sort((a, b) => a.top - b.top);
    return bands.size > 0 && JSON.stringify([...bands]) !== before;
  };
  for (let pass = 0; ; pass += 1) {
    for (let from = 0; from < items.length;) {
      const { section } = items[from];
      let end = from;
      while (end < items.length && items[end].section === section) end += 1;
      run(state, end, places);
      // (Balanced columns end even on the section's last page also where no section goes on there.)
      if ((end < items.length && continuous[items[end].section]) || cols[section].kind === 'balanced') balance(section, end);
      from = end;
    }
    textDone = true;
    textPages = boxes.length;
    while (carry.length) { addPage(boxes[boxes.length - 1].section); restPages += 1; }
    pageNotes = notesOn();
    let more = stand() && pass < 4;
    if (!assumed && !more) break;
    if (!assumed) kept.clear();
    if (assumed) {
      const was = new Map(assumed);
      // (The text moved: what later pages need is seen anew, at the end it only grows.)
      if (pass < 5) assumed.clear();
      for (const [page, list] of pageNotes) { const h = noteLine.room + list.reduce((sum, n) => sum + n.h, 0); if (h > (assumed.get(page) ?? 0) + EPS) assumed.set(page, h); }
      if (assumed.size !== was.size || [...assumed].some(([page, h]) => Math.abs(h - (was.get(page) ?? 0)) > EPS)) more = true;
    }
    if (!more || pass === 10) break;
    // Once more, with the room these notes need kept free.
    boxes.length = 1;
    noteParts.clear();
    carry = [];
    textDone = false;
    restPages = 0;
    if (setups[0]?.startNumber) boxes[0].number = setups[0].startNumber;
    Object.assign(state, { i: 0, from: 0, cur: 0, section: 0, col: 0, colTop: contentTop(0), end: null, deep: contentTop(0), forcePage: false, forceColumn: false, resume: undefined, sync: false, edited: false, area: '', first: 0 });
    over = null;
    lowered.clear();
    check = { i: 0, from: 0, colTop: state.colTop, cur: 0 };
  }
  while (state.deep > boxes[boxes.length - 1].top + boxes[boxes.length - 1].p.height) addPage(boxes[boxes.length - 1].section);
  if (state.forcePage && !restPages) addPage(boxes[boxes.length - 1].section);
  // Tables over or behind the text that are taller than what is left of their page go on on the next one.
  const going = [];
  for (const [el, t] of standing) {
    if (!t.over || t.top === undefined || /^(paper|page)$/.test(t.place.relV ?? '') || t.place.asChar || /"whole":true/.test(el.dataset.tx ?? '') || t.top + t.height <= footOf(t.now) + EPS) continue;
    const item = { kind: 'table', el, push: el, section: t.section, ...rectOf(el) };
    const parts = [];
    for (let [from, page, y] = [0, t.now, t.top]; ;) {
      const at = y + (from ? unitsOf(item).headHeight : 0);
      const start = topOfUnit(item, from);
      const room = footOf(page) - at;
      const part = { from, y: at, h: item.bottom - start, page, col: 0, colTop: contentTop(page) };
      const n = part.h > room + EPS ? cut(item, from, room, parts.length > 0, page) : 0;
      if (n) part.h = unitsOf(item).units[from + n - 1].bottom - start;
      if (n || parts.length) parts.push(part);
      if (!n) break;
      from += n;
      page += 1;
      if (page === boxes.length) addPage(boxes[page - 1].section);
      y = contentTop(page);
    }
    if (parts.length > 1) going.push([item, parts]);
  }
  const shorter = shorterRows(items, places, { shrunk, unitsOf, topOfUnit, contentBottom, rectOf, textRects, linesOf, inner });

  // ── a page the text does not fill: in its middle or at its foot
  if (setups.some((s) => s.x?.valign)) {
    const low = new Map();
    items.forEach((item, i) => places[i].parts.forEach((part, k) => { const at = low.get(part.page) ?? { y: 0, full: false }; at.y = Math.max(at.y, part.y + part.h); if (k + 1 < places[i].parts.length && places[i].parts[k + 1].page !== part.page) at.full = true; low.set(part.page, at); }));
    for (const place of places) {
      for (const part of place.parts) {
        const { y, full } = low.get(part.page);
        const how = setups[boxes[part.page].section]?.x?.valign;
        if (!how || full) continue;
        const room = Math.max(0, contentBottom(part.page) - y);
        part.y += how === 'center' ? room / 2 : room;
      }
    }
  }

  // ── the columns' areas (for the line between them)
  const regions = [];
  if (anyColumns) {
    items.forEach((item, i) => {
      if (cols[item.section].n < 2) return;
      for (const part of places[i].parts) {
        let region = regions[regions.length - 1];
        if (!region || region.page !== part.page || region.section !== item.section) { region = { page: part.page, section: item.section, top: part.y, bottom: part.y, used: 0 }; regions.push(region); }
        region.top = Math.min(region.top, part.y);
        region.bottom = Math.max(region.bottom, part.y + part.h);
        region.used = Math.max(region.used, part.col);
      }
    });
  }

  // ── writing the places down
  const shiftOf = (section, col) => cols[section].xs[col] ?? 0;
  const decor = [];
  // The footnotes at the foot of their pages, under a line.
  const noteAreas = [];
  const notePages = new Map();
  for (const [page, list] of pageNotes) {
    let y = footOf(page) + (lowered.get(page) ?? 0) - noteLine.room - list.reduce((sum, n) => sum + n.h, 0);
    const { left, width } = notes.get(list[0].el);
    if (noteLine.css) decor.push({ page, x: left, y: y + noteLine.above, w: width * noteLine.width, h: 1, back: '', top: noteLine.css });
    y += noteLine.room;
    for (const { el, h, from } of list) {
      const note = notes.get(el);
      const parts = noteParts.get(el);
      if (from === 0) { set(el, { top: y - note.zero }); notePages.set(el.dataset.noteBody, page); }
      noteAreas.push({ el, part: 0, x: note.left, y, w: note.width, h });
      if (parts) parts.find((p) => p.page === page).y = y;
      y += h;
    }
  }
  // A note that goes on: a paragraph that is cut keeps its lines out of the room between the pages (as the
  // text's do), one that starts a page is moved there.
  for (const [el, parts] of noteParts) {
    if (parts.length < 2) continue;
    const lines = noteLines(el);
    const { zero } = notes.get(el);
    let moved = parts[0].y - zero;
    const shapes = new Map();
    parts.slice(1).forEach((part, k) => {
      const line = lines[part.from];
      const end = parts[k].y + parts[k].h;
      const cs = getComputedStyle(line.child);
      const more = part.y - line.top - moved;
      if (line.first) set(line.child, { 'margin-top': (parseFloat(cs.marginTop) || 0) + more });
      else {
        const start = lines.findIndex((l) => l.child === line.child);
        const known = shapes.get(line.child) ?? { top: lines[start].top + moved + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.paddingTop) || 0), bands: [] };
        known.bands.push([end + 1 - known.top, part.y - known.top]);
        shapes.set(line.child, known);
      }
      moved += more;
    });
    for (const [child, { bands }] of shapes) {
      const path = ['0 0', ...bands.flatMap(([a, b]) => [`0 ${px(a)}`, `100% ${px(a)}`, `100% ${px(b)}`, `0 ${px(b)}`])].join(', ');
      set(child, { display: 'flow-root' }, `content: ''; float: left; width: ${bandWidth(child)}; height: ${px(bands[bands.length - 1][1])}; margin: 0; padding: 0; pointer-events: none; shape-outside: polygon(${path});`);
    }
  }
  const moves = new Map();
  const pushed = [];
  const shifted = new Map();

  /** An element's own colour and border, drawn part by part under the text. */
  const boxed = (el, areas) => {
    const cs = getComputedStyle(el);
    const back = seen(cs.backgroundColor) ? cs.backgroundColor : '';
    const side = SIDES.map((s) => (parseFloat(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== 'none' ? `${cs[`border${s}Width`]} ${cs[`border${s}Style`]} ${cs[`border${s}Color`]}` : ''));
    if (!back && !side.some(Boolean)) return;
    set(el, { 'background-color': 'transparent', 'border-color': 'transparent' });
    areas.forEach((a, k) => decor.push({ ...a, back, top: k === 0 ? side[0] : '', right: side[1], bottom: k === areas.length - 1 ? side[2] : '', left: side[3] }));
  };

  /** The rows of a table's later parts are moved; every cell keeps the border it showed. → how much higher it gets. */
  const splitTable = (item, parts) => {
    const table = item.el;
    const { units, head, headHeight } = unitsOf(item);
    const rows = [...table.rows];
    const areas = zoneParts(table, { parts: parts.map((p) => ({ page: p.page, x: item.left + shiftOf(item.section, p.col), y: p.y, h: p.h, from: topOfUnit(item, p.from) })), top: item.top, head: headHeight, tools: { rectOf } });
    decor.push(...areas);
    const drawn = decor.length;
    const bordersOf = (el) => { const cs = getComputedStyle(el); return SIDES.map((s) => ({ w: cs[`border${s}Style`] === 'none' ? 0 : parseFloat(cs[`border${s}Width`]) || 0, css: `${cs[`border${s}Style`]} ${cs[`border${s}Color`]}` })); };
    const known = new Map();
    const read = (cell) => { if (!cell) return null; if (!known.has(cell)) known.set(cell, bordersOf(cell)); return known.get(cell); };
    // Cells share their lines half and half, the moved ones have each line whole on one side: what that
    // takes from the width of their text is given back by the margin within, or lines would break anew.
    const padded = (cell, left, right, first) => { const cs = getComputedStyle(cell); return [(parseFloat(cs.paddingLeft) || 0) + (first ? -left / 2 : left / 2), (parseFloat(cs.paddingRight) || 0) - right / 2].map((v) => Math.max(0, v)); };
    const outer = bordersOf(table);
    const collapsed = getComputedStyle(table).borderCollapse === 'collapse';
    const widest = (...list) => list.reduce((a, b) => (b && b.w > a.w ? b : a), { w: 0, css: 'none' });
    const line = (b) => (b.w ? `${b.w}px ${b.css}` : '0 none');
    const heights = rows.map((row) => row.getBoundingClientRect().height / z);
    const widths = [...(rows[0]?.cells ?? [])].map((cell) => cell.getBoundingClientRect().width / z);
    // Rows cut between two lines: their cells' lines stand on their pages, their boxes are drawn part by part.
    const { grown, boxes: cellBoxes } = growRows(table, { parts, units, top: item.top, set, tools: { rectOf, textRects, linesOf, inner }, split: (sub, list) => splitTable({ ...sub, section: item.section }, list) });
    // (What stands in the cells is drawn over them.)
    const within = decor.splice(drawn);
    const cellBox = (cell, [t, r, b, l]) => {
      const { color, image } = fillOf(cell);
      const own = rectOf(cell);
      const part = cellBoxes.get(cell);
      const css = (w) => (w.w ? `${w.w}px ${w.css}` : '');
      part.forEach((box, n) => decor.push({ page: box.page, x: own.left, y: box.y, w: own.width, h: box.h, back: color, image, top: css(n ? read(cell)[0] : t), right: css(r), bottom: css(n + 1 < part.length ? read(cell)[2] : b), left: css(l) }));
    };
    // (Half of the outermost lines stands in the table's own edge: its columns stay as wide as they were.)
    const edge = { l: 0, r: 0 };
    if (collapsed && rows[0]?.cells.length) {
      const [whole, a, b] = [table, rows[0].cells[0], rows[0].cells[rows[0].cells.length - 1]].map((el) => el.getBoundingClientRect());
      const most = Math.max(...SIDES.map((s, i) => outer[i].w), ...[...rows[0].cells].flatMap((cell) => [read(cell)[1].w, read(cell)[3].w]));
      const half = (v) => Math.min(most / 2, Math.max(0, v / z));
      edge.l = half(a.left - whole.left);
      edge.r = half(whole.right - b.right);
    }
    const entry = set(table, areas.length ? { 'background-image': 'none' } : {});
    if (collapsed) set(table, { 'border-collapse': 'separate', 'border-spacing': '0', border: '0 none', 'padding-left': edge.l, 'padding-right': edge.r });
    if (collapsed) {
      // The grid of cells, for the neighbours above and to the left.
      const grid = rows.map(() => []);
      rows.forEach((row, r) => {
        let c = 0;
        for (const cell of row.cells) {
          while (grid[r][c]) c += 1;
          for (let a = 0; a < cell.rowSpan && grid[r + a]; a += 1) for (let b = 0; b < cell.colSpan; b += 1) grid[r + a][c + b] = cell;
          c += cell.colSpan;
        }
      });
      const columns = Math.max(...grid.map((g) => g.length));
      const starts = new Set(parts.filter((p) => !units[p.from].mid).map((p) => (p.from ? units[p.from].row : 0)));
      const looks = new Map();
      rows.forEach((row, r) => {
        for (const cell of row.cells) {
          const c = grid[r].indexOf(cell);
          const me = read(cell);
          const under = r + cell.rowSpan;
          const right = c + cell.colSpan;
          if (cellBoxes.has(cell)) {
            const none = { w: 0, css: 'none' };
            const sides = [starts.has(r) ? widest(me[0], r ? read(grid[r - 1][c])?.[2] : outer[0]) : none, widest(me[1], right < columns ? read(grid[r][right])?.[3] : outer[1]), widest(me[2], under < rows.length ? read(grid[under][c])?.[0] : outer[2]), c === 0 ? widest(me[3], outer[3]) : none];
            cellBox(cell, sides);
            SIDES.forEach((s, i) => set(cell, { [`border-${s.toLowerCase()}`]: sides[i].w ? `${sides[i].w}px solid transparent` : '0 none' }));
            const [pl, pr] = padded(cell, widest(me[3], c ? read(grid[r][c - 1])?.[1] : outer[3]).w, sides[1].w, c === 0);
            set(cell, { 'padding-left': pl, 'padding-right': pr });
            continue;
          }
          const [pl, pr] = padded(cell, widest(me[3], c ? read(grid[r][c - 1])?.[1] : outer[3]).w, widest(me[1], right < columns ? read(grid[r][right])?.[3] : outer[1]).w, c === 0);
          // (The line a later page begins with is taken from the room over the text: the row stays as high as it was.)
          const top = starts.has(r) ? widest(me[0], r ? read(grid[r - 1][c])?.[2] : outer[0]) : null;
          const text = [
            ...(r && top?.w ? [`padding-top: ${px(Math.max(0, (parseFloat(getComputedStyle(cell).paddingTop) || 0) - top.w))} !important;`] : []),
            `padding-left: ${px(pl)} !important;`,
            `padding-right: ${px(pr)} !important;`,
            `border-top: ${top ? line(top) : '0 none'} !important;`,
            `border-right: ${line(widest(me[1], right < columns ? read(grid[r][right])?.[3] : outer[1]))} !important;`,
            `border-bottom: ${line(widest(me[2], under < rows.length ? read(grid[under][c])?.[0] : outer[2]))} !important;`,
            `border-left: ${c === 0 ? line(widest(me[3], outer[3])) : '0 none'} !important;`,
          ].join(' ');
          if (!looks.has(text)) looks.set(text, []);
          looks.get(text).push(cell);
        }
      });
      // One rule for the most of them, one for each other look.
      const sorted = [...looks.entries()].sort((a, b) => b[1].length - a[1].length);
      sorted.forEach(([text, cells], k) => {
        if (!k) { extra.push(`:where([data-push="${entry.key}"] > * > tr > *) { ${text} }`); return; }
        const name = `${entry.key}-${k}`;
        for (const cell of cells) cell.setAttribute('data-push', name);
        extra.push(`[data-push="${name}"] { ${text} }`);
      });
    }
    if (!collapsed) for (const cell of cellBoxes.keys()) { cellBox(cell, read(cell)); set(cell, { 'border-color': 'transparent' }); }
    const base = parts[0];
    let k = 0;
    let more = 0;
    rows.forEach((row, r) => {
      while (k + 1 < parts.length && (units[parts[k + 1].from].mid ? units[parts[k + 1].from].row < r : units[parts[k + 1].from].row <= r)) k += 1;
      const part = parts[k];
      set(row, { height: heights[r] + (grown.get(r) ?? 0) });
      const down = k ? part.y - (base.y + topOfUnit(item, part.from) - item.top) - more : 0;
      more += grown.get(r) ?? 0;
      if (k && (Math.abs(down) > 0.3 || !grown.size)) set(row, { position: 'relative', left: shiftOf(item.section, part.col) - shiftOf(item.section, base.col), top: down });
    });
    decor.push(...within);
    if (head) for (const part of parts.slice(1)) decor.push({ page: part.page, table, head, widths, x: item.left + shiftOf(item.section, part.col), y: part.y - headHeight, w: item.width, h: headHeight });
    return more;
  };

  /** The block of the body that holds `el`. */
  function topOf(el) { let e = el; while (e.parentElement && e.parentElement !== view.body && e.parentElement !== view.notes) e = e.parentElement; return e; }

  let domEnd = null;
  items.forEach((item, i) => {
    const { parts } = places[i];
    const first = parts[0];
    const before = i ? item.top - items[i - 1].bottom : 0;
    const natural = domEnd === null ? item.top : domEnd + before;
    const x = shiftOf(item.section, first.col);
    if (x || shifted.size) {
      let own = x;
      for (let p = item.push.parentElement; p && p !== view.body && p !== view.notes; p = p.parentElement) own -= shifted.get(p) ?? 0;
      if (Math.abs(own) > 0.01) {
        const known = rules.get(item.push)?.own ?? {};
        const cs = getComputedStyle(item.push);
        set(item.push, { 'margin-left': (known['margin-left'] ?? (parseFloat(cs.marginLeft) || 0)) + own, 'margin-right': (known['margin-right'] ?? (parseFloat(cs.marginRight) || 0)) - own });
        shifted.set(item.push, own);
      }
    }
    if (Math.abs(first.y - natural) > 0.02) {
      const gap = before + first.y - natural;
      const prev = item.push.previousElementSibling;
      const margin = gap >= 0 ? gap : gap - (prev ? Math.max(0, parseFloat(getComputedStyle(prev).marginBottom) || 0) : 0);
      pushed.push({ el: item.push, y: first.y, margin });
      set(item.push, { 'margin-top': margin });
    }
    domEnd = first.y + first.h;
    if (parts.length === 1) return;
    if (item.kind === 'table') {
      domEnd = first.y + (item.bottom - item.top) + splitTable(item, parts);
      return;
    }
    const { el } = item;
    const { units, floating } = unitsOf(item);
    const cs = getComputedStyle(el);
    const lead = item.inner - item.top;
    boxed(el, parts.map((part, k) => ({ page: part.page, x: item.left + shiftOf(item.section, part.col), y: k ? part.y : part.y + lead, w: widthIn(item, part.col), h: k ? part.h : part.h - lead })));
    if (cols[item.section].n < 2 && !floating && !el.hasAttribute('data-drop-cap')) {
      // The bands no line may stand in, from the top of the paragraph's own text.
      const top0 = first.y + lead + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.paddingTop) || 0);
      const bands = parts.slice(1).map((part, k) => [parts[k].y + parts[k].h + 1 - top0, part.y - top0]);
      const path = ['0 0', ...bands.flatMap(([a, b]) => [`0 ${px(a)}`, `100% ${px(a)}`, `100% ${px(b)}`, `0 ${px(b)}`])].join(', ');
      set(el, {}, `content: ''; float: left; width: ${bandWidth(el)}; height: ${px(bands[bands.length - 1][1])}; margin: 0; padding: 0; pointer-events: none; shape-outside: polygon(${path});`);
      domEnd = parts[parts.length - 1].y + parts[parts.length - 1].h;
    } else {
      set(el, { height: first.h - lead, 'box-sizing': 'border-box', 'min-height': '0' });
      const { n, ws, area } = cols[item.section];
      if (n > 1) {
        // The paragraph's own box reaches over all the columns (a float keeps its lines as wide as one):
        // the browser draws the caret nowhere outside it. What lies under it still takes the mouse.
        const segs = assume.get(el)?.segs;
        const over = segs ? 0 : area - (cols[item.section].uneven ? ws[assume.get(topOf(el))?.col ?? 0] : ws[0]);
        const known = rules.get(el)?.own ?? {};
        set(el, { 'margin-left': (known['margin-left'] ?? (parseFloat(cs.marginLeft) || 0)) - x, 'margin-right': (known['margin-right'] ?? (parseFloat(cs.marginRight) || 0)) + x - over, 'pointer-events': 'none', display: 'flow-root' });
        const { key } = set(el, {}, segs ? '' : `content: ''; float: right; width: ${px(over)}; height: ${px(item.bottom - item.top + 200)}; margin: 0; padding: 0; pointer-events: none;`);
        const inner = widthIn(item, first.col) - SIDES.reduce((sum, s) => sum + (/Left|Right/.test(s) ? (parseFloat(cs[`padding${s}`]) || 0) + (parseFloat(cs[`border${s}Width`]) || 0) : 0), 0);
        extra.push(`[data-push="${key}"] * { pointer-events: auto; }`, `[data-push="${key}"] img { max-width: ${px(inner)}; }`);
      }
      moves.set(el, {
        cuts: parts.slice(1).map((part) => units[part.from].top),
        shifts: parts.map((part) => ({ dx: n > 1 ? shiftOf(item.section, part.col) : 0, dy: part.from ? part.y - (first.y + units[part.from].top - item.top) : 0 })),
        all: n > 1,
      });
    }
  });

  // A quote's bar, the lines round a contents list …: drawn in every part.
  for (const { el, first, last } of containers) {
    const groups = [];
    for (let i = first; i <= last; i += 1) {
      for (const part of places[i].parts) {
        const group = groups[groups.length - 1];
        if (group && group.page === part.page && group.col === part.col && group.colTop === part.colTop) group.bottom = part.y + part.h;
        else groups.push({ page: part.page, col: part.col, colTop: part.colTop, top: part.y, bottom: part.y + part.h, section: items[i].section });
      }
    }
    if (groups.length < 2) continue;
    const r = rectOf(el);
    const tail = Math.max(0, r.bottom - items[last].bottom);
    boxed(el, groups.map((g, k) => ({ page: g.page, x: r.left + shiftOf(g.section, g.col), y: g.top, w: r.width, h: g.bottom - g.top + (k === groups.length - 1 ? tail : 0) })));
  }

  for (const [item, parts] of going) { const n = decor.length; const t = standing.get(item.el); splitTable(item, parts); for (const d of decor.slice(n)) d.x += t.left - t.zeroX; }
  for (const [el, t] of standing) if (t.top !== undefined) set(el, { left: t.left - t.zeroX, top: t.top - t.zeroY });

  // The lines of the later parts are found while the text still stands where it was measured.
  const held = moveLines(view, moves, toStack);
  for (const [name, css] of held.rules) extra.push(`[${FRAG}="${name}"] { ${css} }`);
  releaseLines(view, held.kept);
  write();

  // Margins can meet in ways the sums above miss: measured and corrected.
  for (let k = 0; k < 3 && pushed.length; k += 1) {
    const top0 = view.flow.getBoundingClientRect().top;
    let carried = 0;
    let wrong = false;
    const now = pushed.map(({ el }) => (el.getBoundingClientRect().top - top0) / z + flowTop);
    pushed.forEach((p, n) => {
      const own = p.y - now[n] - carried;
      if (Math.abs(own) <= 0.3) return;
      p.margin += own;
      set(p.el, { 'margin-top': p.margin });
      carried += own;
      wrong = true;
    });
    if (!wrong) break;
    write();
  }
  // Which column every block (and item of a list) stands in.
  const used = new Map();
  const bent = (item, parts) => {
    const { ws } = cols[item.section];
    if (parts.length < 2 || !pliable(item) || parts.every((p) => Math.abs(ws[p.col] - ws[parts[0].col]) < 0.5)) return {};
    const { units } = unitsOf(item);
    const cs = getComputedStyle(item.el);
    const top0 = item.inner + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.paddingTop) || 0);
    const was = assume.get(item.el);
    const { lead = 0, foot = 0 } = was?.segs ? was : { lead: item.lines[0].top - top0, foot: item.bottom - (parseFloat(cs.borderBottomWidth) || 0) - (parseFloat(cs.paddingBottom) || 0) - item.lines[1].bottom };
    return { lead, foot, high: item.lines[1].bottom + foot - top0, segs: parts.map((p, k) => ({ w: ws[p.col], y: k + 1 < parts.length ? units[parts[k + 1].from].top - top0 : undefined })) };
  };
  items.forEach((item, i) => { const top = topOf(item.el); const { parts } = places[i]; const at = { col: parts[0].col, section: item.section, ...(item.el === top && cols[item.section].uneven ? bent(item, parts) : {}) }; if (!used.has(top)) used.set(top, at); const li = item.el.closest('li'); if (li?.parentElement === top) used.set(li, at); });
  const split = [];
  items.forEach((item, i) => { if (places[i].parts.length > 1) split.push({ el: item.el, kind: item.kind, left: item.left, width: widthIn(item, places[i].parts[0].col), moved: moves.has(item.el), parts: places[i].parts.map((p) => ({ ...p, x: shiftOf(item.section, p.col) })) }); });
  // Where every part is drawn, for the mouse (editor/pointer.js).
  const areas = !anyColumns && !moves.size ? null : items.flatMap((item, i) => places[i].parts.map((p, k) => ({ el: item.el, part: moves.has(item.el) ? k : 0, x: item.left + shiftOf(item.section, p.col), y: p.y, w: widthIn(item, p.col), h: p.h }))).concat(noteAreas);
  return { boxes, regions, split, decor, areas, used, notePages, sunk: sinking, shorter, rectOf };
}
