// The text on its pages and columns. Every block is measured once where it would stand without any
// page, then the places are worked out by arithmetic and written in one go (the view's style sheet):
// a block that does not fit starts on the next page or column, and a paragraph, a list item or a
// table that is longer than the room left is split between two lines or two rows, so it goes on
// there. Nothing of this reaches the saved HTML.
//
// A split paragraph:
//  - on pages of one column, an invisible float whose shape covers the bottom margin, the gap and the
//    top margin keeps the lines out of them, so the lines really stand on the next page;
//  - in columns (or beside a floating picture, with a drop cap or line numbers) the lines of each part
//    are moved there as they are (editor/fragments.js).
// A split table moves its later rows (its heading rows are drawn again on top of each part).
import { moveLines, releaseLines, keepSelection, FRAG } from './fragments.js';

const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, ul, ol, li, dl, dt, dd, div, blockquote, pre, table, hr, figure, figcaption, section, article, center, address';
const OBJECTS = '.shape, .math, .field';
/** Lines kept together at the end of a page and at the start of the next one, as word processors do. */
const WIDOW = 2;
const EPS = 0.5;
/** Heading rows taller than this (px) are not shown again. */
const HEAD_MAX = 400;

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
 * kind: 'text' | 'table' | 'block' }, and the containers round them.
 */
function collect(view, rectOf) {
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
    walk(el, null, section);
    if (el.matches('hr.section-break')) section += 1;
  }
  if (!view.notesWrap.hidden) {
    const rule = view.notesWrap.querySelector('.notes-rule');
    add(rule, rule, section, 'block');
    for (const el of view.notes.children) walk(el, null, section);
  }
  return { items, containers };
}

// ───────────────────────── where a piece may be cut

/** The lines of a paragraph: [{ top, bottom }], each from the middle between it and its neighbours. */
function linesOf(item, rects) {
  const lines = [];
  for (const r of rects) {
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
  while (n < rows.length && rows[n].cells.length && [...rows[n].cells].every((c) => c.tagName === 'TH')) n += 1;
  return n < rows.length ? n : 0;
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
 * Places the text of `view` (a DocView in the page view). `geo`: the sections' page sizes, `cols`:
 * their columns { n, gap, w }, `continuous[i]`: section i goes on on the page of the one before.
 * Returns { boxes: the pages, regions: the columns' areas, split: the pieces in several parts,
 * decor: what is drawn under the text (borders, colours and heading rows of the parts), areas: where
 * each part is drawn (null without columns) }.
 */
export function flowLayout(view, { geo, cols, continuous, flowTop, flowWidth, pageGap }) {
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
      const { n, w } = cols[s];
      if (n < 2) { set(el, { 'margin-left': left + g.left, 'margin-right': right + g.right }); continue; }
      const table = el.tagName === 'TABLE';
      set(el, { 'margin-left': (table ? 0 : left) + g.left, 'margin-right': (table ? 0 : right) + flowWidth - g.left - w });
      if (table) set(el, { 'max-width': w, ...(/%$/.test(el.style.width) ? { width: (parseFloat(el.style.width) / 100) * w } : {}) });
    }
    write();
  }
  if (anyColumns) paragraphsInItems(view);
  view.layoutTabs([view.body, view.notes]);

  // ── measuring
  const { items, containers } = collect(view, rectOf);
  if (!items.length) { releaseLines(view); return { boxes: [{ top: 0, p: geo[0], section: 0 }], regions: [], split: [], decor: [], areas: null }; }
  const floats = [...view.flow.querySelectorAll('[style*="float"]')].filter((el) => getComputedStyle(el).float !== 'none').map(rectOf).filter(Boolean);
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
  /** Where an item may be cut, measured when it is first needed: { units, ok[i]: before unit i }. */
  const unitsOf = (item) => {
    if (item.cut) return item.cut;
    let units = [];
    let head = 0;
    const beside = floats.filter((r) => r.bottom > item.top + 1 && r.top < item.bottom - 1);
    if (item.kind === 'table') { units = rowsOf(item, rectOf); head = headRows(item.el); } else if (item.kind === 'text') {
      const cs = getComputedStyle(item.el);
      if (/^(block|list-item|flow-root)$/.test(cs.display) && !/^avoid/.test(cs.breakInside)) units = linesOf(item, textRects(item.el));
    }
    if (units.length < 2) units = [];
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
  const topOfUnit = (item, from) => (from ? unitsOf(item).units[from].top : item.top);
  /** How many units from `from` fit in `room` px (0: none), with no single line left alone. */
  const cut = (item, from, room, force) => {
    const { units, ok } = unitsOf(item);
    if (!units.length) return 0;
    const start = topOfUnit(item, from);
    let fit = 0;
    while (from + fit < units.length && units[from + fit].bottom - start <= room + EPS) fit += 1;
    const keep = item.kind === 'text' ? WIDOW : 1;
    let n = fit;
    while (n > 0 && (!ok[from + n] || units.length - from - n < keep || (from === 0 && n < keep))) n -= 1;
    if (n || !force) return n;
    // Nothing fits nicely in a whole page: what fits goes there, at least one line.
    n = Math.max(1, fit);
    return from + n < units.length ? n : 0;
  };

  // ── placing
  const boxes = [{ top: 0, p: geo[0], section: 0 }];
  const addPage = (section) => { const prev = boxes[boxes.length - 1]; boxes.push({ top: prev.top + prev.p.height + pageGap, p: geo[section], section }); return boxes.length - 1; };
  const contentTop = (page) => boxes[page].top + boxes[page].p.top;
  const contentBottom = (page) => boxes[page].top + boxes[page].p.height - boxes[page].p.bottom;
  const styled = (item, name, value) => item.push.style?.[name] === value || item.el.style?.[name] === value;
  const keeps = (item) => isHeading(item.el) || styled(item, 'breakAfter', 'avoid');
  const breaks = (item) => styled(item, 'breakBefore', 'page') || styled(item, 'pageBreakBefore', 'always');
  const isBreak = (item, name) => item.el.tagName === 'HR' && item.el.classList.contains(name);

  const places = new Array(items.length);
  const state = { i: 0, from: 0, cur: 0, section: 0, col: 0, colTop: contentTop(0), end: null, deep: contentTop(0), forcePage: false, forceColumn: false };
  // Where the section's last page begins (its columns may be made even from there).
  let check = { i: 0, from: 0, colTop: state.colTop, cur: 0 };

  /** What must stand together at the start of item `i`: headings with the start of what follows them. */
  const together = (i, room) => {
    let j = i;
    while (j + 1 < items.length && keeps(items[j]) && items[j + 1].section === items[i].section) j += 1;
    if (j === i) return 0;
    const last = items[j];
    const height = last.bottom - items[i].top;
    if (height <= room) return height;
    const n = cut(last, 0, room - (last.top - items[i].top), false);
    return n ? unitsOf(last).units[n - 1].bottom - items[i].top : height;
  };

  /**
   * Places the items from state `s` up to `end` into `out`. `limit`: no column is taller than this and
   * no new page starts (making the columns even): false when they do not fit so.
   */
  const run = (s, end, out, limit = null) => {
    const bottomNow = () => (limit === null ? contentBottom(s.cur) : Math.min(contentBottom(s.cur), s.colTop + limit));
    while (s.i < end) {
      const item = items[s.i];
      const { section } = item;
      const multi = cols[section].n > 1;
      const height = item.bottom - item.top;
      let failed = false;
      const newPage = () => {
        if (limit !== null) { failed = true; return s.colTop; }
        s.cur = addPage(section); s.col = 0; s.colTop = contentTop(s.cur); s.deep = s.colTop;
        check = { i: s.i, from: s.from, colTop: s.colTop, cur: s.cur };
        return s.colTop;
      };
      const next = () => { if (multi && s.col + 1 < cols[section].n) { s.col += 1; return s.colTop; } return newPage(); };
      let y = s.resume ?? (s.end === null ? item.top : s.end + (item.top - items[s.i - 1].bottom));
      s.resume = undefined;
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
        } else if ((s.forcePage || breaks(item)) && y > contentTop(s.cur) + 1) y = newPage();
        else if (multi && s.forceColumn) y = next();
        else if (y > bottomNow() - EPS) y = next();
        if (!failed && y > s.colTop + 1) {
          const room = bottomNow() - y;
          const full = contentBottom(s.cur) - contentTop(s.cur);
          const group = together(s.i, room);
          if (group ? group > room + EPS && group <= full : height > room + EPS && !cut(item, 0, room, false) && (height <= full || unitsOf(item).units.length)) y = next();
        }
        if (failed) return false;
        out[s.i] = { parts: [] };
      }
      // The item itself, cut as often as it must be.
      for (;;) {
        const at = y + (s.from ? unitsOf(item).headHeight : 0);
        const start = topOfUnit(item, s.from);
        const rest = item.bottom - start;
        const room = bottomNow() - at;
        const n = rest > room + EPS ? cut(item, s.from, room, limit === null && y <= s.colTop + 1) : 0;
        if (limit !== null && !n && rest > room + EPS) return false;
        const h = n ? unitsOf(item).units[s.from + n - 1].bottom - start : rest;
        out[s.i].parts.push({ from: s.from, y: at, h, page: s.cur, col: s.col, colTop: s.colTop });
        s.deep = Math.max(s.deep, at + h);
        s.end = at + h;
        if (!n) break;
        s.from += n;
        y = next();
        if (failed) return false;
      }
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

  for (let from = 0; from < items.length;) {
    const { section } = items[from];
    let end = from;
    while (end < items.length && items[end].section === section) end += 1;
    run(state, end, places);
    if (end < items.length && continuous[items[end].section]) balance(section, end);
    from = end;
  }
  while (state.deep > boxes[boxes.length - 1].top + boxes[boxes.length - 1].p.height) addPage(boxes[boxes.length - 1].section);
  if (state.forcePage) addPage(boxes[boxes.length - 1].section);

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
  const shiftOf = (section, col) => col * (cols[section].w + cols[section].gap);
  const decor = [];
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

  /** The rows of a table's later parts are moved; every cell keeps the border it showed. */
  const splitTable = (item, parts) => {
    const table = item.el;
    const { units, head, headHeight } = unitsOf(item);
    const rows = [...table.rows];
    const bordersOf = (el) => { const cs = getComputedStyle(el); return SIDES.map((s) => ({ w: cs[`border${s}Style`] === 'none' ? 0 : parseFloat(cs[`border${s}Width`]) || 0, css: `${cs[`border${s}Style`]} ${cs[`border${s}Color`]}` })); };
    const known = new Map();
    const read = (cell) => { if (!cell) return null; if (!known.has(cell)) known.set(cell, bordersOf(cell)); return known.get(cell); };
    const outer = bordersOf(table);
    const collapsed = getComputedStyle(table).borderCollapse === 'collapse';
    const widest = (...list) => list.reduce((a, b) => (b && b.w > a.w ? b : a), { w: 0, css: 'none' });
    const line = (b) => (b.w ? `${b.w}px ${b.css}` : '0 none');
    const heights = rows.map((row) => row.getBoundingClientRect().height / z);
    const widths = [...(rows[0]?.cells ?? [])].map((cell) => cell.getBoundingClientRect().width / z);
    const entry = set(table, collapsed ? { 'border-collapse': 'separate', 'border-spacing': '0', border: '0 none' } : {});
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
      const starts = new Set(parts.map((p) => (p.from ? units[p.from].row : 0)));
      const looks = new Map();
      rows.forEach((row, r) => {
        for (const cell of row.cells) {
          const c = grid[r].indexOf(cell);
          const me = read(cell);
          const under = r + cell.rowSpan;
          const right = c + cell.colSpan;
          const text = [
            `border-top: ${starts.has(r) ? line(widest(me[0], r ? read(grid[r - 1][c])?.[2] : outer[0])) : '0 none'} !important;`,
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
    const base = parts[0];
    let k = 0;
    rows.forEach((row, r) => {
      while (k + 1 < parts.length && units[parts[k + 1].from].row <= r) k += 1;
      const part = parts[k];
      set(row, { height: heights[r] });
      if (k) set(row, { position: 'relative', left: shiftOf(item.section, part.col) - shiftOf(item.section, base.col), top: part.y - (base.y + units[part.from].top - item.top) });
    });
    if (head) for (const part of parts.slice(1)) decor.push({ page: part.page, table, head, widths, x: item.left + shiftOf(item.section, part.col), y: part.y - headHeight, w: item.width, h: headHeight });
  };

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
      splitTable(item, parts);
      domEnd = first.y + (item.bottom - item.top);
      return;
    }
    const { el } = item;
    const { units, floating } = unitsOf(item);
    const cs = getComputedStyle(el);
    const lead = item.inner - item.top;
    boxed(el, parts.map((part, k) => ({ page: part.page, x: item.left + shiftOf(item.section, part.col), y: k ? part.y : part.y + lead, w: item.width, h: k ? part.h : part.h - lead })));
    if (cols[item.section].n < 2 && !floating && !el.hasAttribute('data-drop-cap') && !view.stack.classList.contains('line-numbers')) {
      // The bands no line may stand in, from the top of the paragraph's own text.
      const top0 = first.y + lead + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.paddingTop) || 0);
      const bands = parts.slice(1).map((part, k) => [parts[k].y + parts[k].h + 1 - top0, part.y - top0]);
      const path = ['0 0', ...bands.flatMap(([a, b]) => [`0 ${px(a)}`, `100% ${px(a)}`, `100% ${px(b)}`, `0 ${px(b)}`])].join(', ');
      set(el, {}, `content: ''; float: left; width: 100%; height: ${px(bands[bands.length - 1][1])}; margin: 0; padding: 0; pointer-events: none; shape-outside: polygon(${path});`);
      domEnd = parts[parts.length - 1].y + parts[parts.length - 1].h;
    } else {
      set(el, { height: first.h - lead, 'box-sizing': 'border-box', 'min-height': '0' });
      const { n, w, gap } = cols[item.section];
      if (n > 1) {
        // The paragraph's own box reaches over all the columns (a float keeps its lines as wide as one):
        // the browser draws the caret nowhere outside it. What lies under it still takes the mouse.
        const over = (n - 1) * (w + gap);
        const known = rules.get(el)?.own ?? {};
        set(el, { 'margin-left': (known['margin-left'] ?? (parseFloat(cs.marginLeft) || 0)) - x, 'margin-right': (known['margin-right'] ?? (parseFloat(cs.marginRight) || 0)) + x - over, 'pointer-events': 'none', display: 'flow-root' });
        const { key } = set(el, {}, `content: ''; float: right; width: ${px(over)}; height: ${px(item.bottom - item.top + 200)}; margin: 0; padding: 0; pointer-events: none;`);
        const inner = item.width - SIDES.reduce((sum, s) => sum + (/Left|Right/.test(s) ? (parseFloat(cs[`padding${s}`]) || 0) + (parseFloat(cs[`border${s}Width`]) || 0) : 0), 0);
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
  const split = [];
  items.forEach((item, i) => { if (places[i].parts.length > 1) split.push({ el: item.el, kind: item.kind, left: item.left, width: item.width, moved: moves.has(item.el), parts: places[i].parts.map((p) => ({ ...p, x: shiftOf(item.section, p.col) })) }); });
  // Where every part is drawn, for the mouse (editor/pointer.js).
  const areas = !anyColumns && !moves.size ? null : items.flatMap((item, i) => places[i].parts.map((p, k) => ({ el: item.el, part: moves.has(item.el) ? k : 0, x: item.left + shiftOf(item.section, p.col), y: p.y, w: item.width, h: p.h })));
  return { boxes, regions, split, decor, areas };
}
