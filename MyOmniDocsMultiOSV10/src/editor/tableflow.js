// Tables on pages, for flowlayout.js: rows that go on on the next page between two lines of their cells,
// tables that stand by the paper or the page and the text that goes round above and below them, tables
// side by side on one line. Like the rest of the layout it measures once and works by arithmetic; what it
// changes goes into the view's style sheet, never into the text.
import { tableX, backgrounds, cellX } from './tablelook.js';
import { zoneLayers } from './tablefx.js';

const round = (v) => Math.round(v * 100) / 100;
const px = (v) => `${round(v)}px`;
const PT = 4 / 3;
const CELL_BLOCKS = 'p, h1, h2, h3, h4, h5, h6, ul, ol, li, div, blockquote, pre, table, hr, figure, dl, dt, dd';
const OBJECTS = 'img, .shape, .math, .field';

// ───────────────────────── rows cut between two lines

/**
 * The pieces of a cell's text that are never cut, from top to bottom: { el, top, bottom, line (which of `el`'s) };
 * null: it cannot be cut. A table in the cell is cut as one on the page is: its units are pieces, `sub` is the table.
 */
function atomsOf(cell, { rectOf, textRects, linesOf, inner: tableIn }) {
  const out = [];
  let known = true;
  const block = (el) => { const r = rectOf(el); if (r) out.push({ el, top: r.top, bottom: r.bottom, line: 0 }); };
  const walk = (el) => {
    const sub = el.tagName === 'TABLE' ? tableIn?.(el) : null;
    if (sub) { sub.cut.units.forEach((u, line) => out.push({ el, top: u.top, bottom: u.bottom, line, sub, lead: u.lead ?? 0, pad: u.mid ? u.pad : 0 })); return; }
    if (el.tagName === 'TABLE' || el.tagName === 'HR' || el.matches(OBJECTS)) { block(el); return; }
    const inner = [...el.children].filter((c) => c.matches(CELL_BLOCKS) && !c.matches(OBJECTS) && c.getClientRects().length);
    if (inner.length) { if ([...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) block(el); else inner.forEach(walk); return; }
    const r = rectOf(el);
    if (!r) return;
    const lines = linesOf(r, textRects(el));
    if (lines.length < 2) block(el); else lines.forEach((l, line) => out.push({ el, top: l.top, bottom: l.bottom, line }));
  };
  const blocks = [...cell.children].filter((c) => c.matches(CELL_BLOCKS) && c.getClientRects().length);
  if (!blocks.length && cell.textContent.trim()) known = false;
  if (/vertical|sideways/.test(getComputedStyle(cell).writingMode)) { const r = rectOf(cell); if (blocks[0] && r) out.push({ el: blocks[0], top: r.top + 1, bottom: r.bottom - 1, line: 0 }); } else blocks.forEach(walk);
  return known ? out : null;
}

/** The cells of `table`'s rows `from` … `to` as they stand: { el, r, last (its last row), top, bottom, left, width, pad, atoms }. */
function cellsOf(table, from, to, tools) {
  const list = [];
  for (let r = from; r <= to; r += 1) {
    for (const el of table.rows[r].cells) {
      const box = tools.rectOf(el);
      const atoms = box && atomsOf(el, tools);
      if (!atoms) return null;
      const cs = getComputedStyle(el);
      list.push({ el, r, last: Math.min(to, r + el.rowSpan - 1), ...box, pad: [parseFloat(cs.paddingTop) || 0, parseFloat(cs.paddingBottom) || 0], atoms });
    }
  }
  return list;
}

/**
 * The rows that stand together as unit `unit` of a table (a row, or rows a cell spans) as smaller units: the
 * places between two lines where every cell can be cut. A unit after such a place has `mid` and `lead`: the
 * room above its first line on the next page. null: there is no such place.
 */
export function divided(table, unit, next, tools) {
  const last = (next?.row ?? table.rows.length) - 1;
  const cells = cellsOf(table, unit.row, last, tools);
  if (!cells) return null;
  const rows = [];
  for (let r = unit.row; r <= last; r += 1) rows.push({ r, ...tools.rectOf(table.rows[r]) });
  const places = [...new Set([...cells.flatMap((c) => c.atoms.map((a) => round(a.bottom))), ...rows.slice(0, -1).map((r) => round(r.bottom))])].sort((a, b) => a - b);
  const out = [{ ...unit, fine: true }];
  for (const y of places) {
    if (y < unit.top + 4 || y > unit.bottom - 2 || y - out[out.length - 1].top < 3) continue;
    if (!cells.some((c) => c.atoms.some((a) => a.bottom > y + 1)) || !cells.some((c) => c.atoms.some((a) => a.bottom <= y + 1))) continue;
    let pad = 0;
    let more = 0;
    for (const c of cells) {
      if (c.top > y - 1 || c.bottom < y + 1) continue;
      pad = Math.max(pad, c.pad[0] + (c.atoms.find((a) => a.top > y - 1)?.pad ?? 0));
      const through = c.atoms.find((a) => a.top < y - 1 && a.bottom > y + 1);
      if (!through) continue;
      // Its whole line goes on to the next page: the cell grows by what of it stood above.
      const room = c.bottom - c.pad[1] - Math.max(...c.atoms.map((a) => a.bottom));
      more = Math.max(more, y - through.top - Math.max(0, room));
    }
    const row = rows.findLast((r) => r.top < y - 0.5).r;
    out[out.length - 1].bottom = y;
    out.push({ top: y, bottom: unit.bottom, row, mid: true, fine: true, lead: pad + more, pad, group: [unit.row, last] });
  }
  return out.length > 1 ? out : null;
}

/** How wide a band no line may stand in has to be: a first line that hangs out to the left has more room than its paragraph. */
export function bandWidth(el) {
  const indent = parseFloat(getComputedStyle(el).textIndent) || 0;
  return indent < 0 ? `calc(100% + ${Math.ceil(-indent) + 1}px)` : '100%';
}

/** A cell's own colour and pictures as one CSS background ("" none). */
export function fillOf(cell) {
  const cs = getComputedStyle(cell);
  const color = /^rgba\(.*, 0\)$|^transparent$/.test(cs.backgroundColor) ? '' : cs.backgroundColor;
  const list = cell.dataset.cx ? backgrounds(cellX(cell)) : [];
  return { color, image: list.length ? `background-image:${list.map((i) => i.image).join(',')};background-size:${list.map((i) => i.size).join(',')};background-repeat:${list.map((i) => i.repeat).join(',')};background-position:${list.map((i) => i.position).join(',')};` : '' };
}

/**
 * Puts the lines of the cells that are cut where their parts stand, and tells how their rows grow.
 * `parts`: [{ from, y, h, page }], `units`: the table's, `top`: its top as measured, `set`: writes a rule.
 * `split(sub, parts)` does the same for a table in a cell and tells how much higher it gets.
 * → { grown: Map row → how much higher it gets, boxes: Map cell → [{ page, y, h, first, last }] }.
 */
export function growRows(table, { parts, units, top, set, tools, split }) {
  const grown = new Map();
  const boxes = new Map();
  const startOf = (k) => { const u = units[parts[k].from]; return parts[k].from ? u.top - (u.lead ?? 0) : top; };
  const at = (k, y) => parts[k].y + y - startOf(k);
  const mids = parts.map((p, k) => ({ k, unit: units[p.from], y: units[p.from]?.top })).filter((m) => m.k && m.unit.mid);
  if (!mids.length) return { grown, boxes };
  // The rows that hang together round every cut.
  const groups = new Map();
  for (const m of mids) {
    const [from, to] = m.unit.group;
    if (!groups.has(from)) groups.set(from, { from, to, mids: [] });
    groups.get(from).mids.push(m);
  }
  for (const group of groups.values()) {
    const cells = cellsOf(table, group.from, group.to, tools);
    if (!cells) continue;
    const before = group.mids[0].k - 1;
    const partAt = (y) => { const list = group.mids.filter((m) => m.y <= y + 1); return list.length ? list[list.length - 1].k : before; };
    const over = new Map();
    for (const cell of cells) {
      const cuts = group.mids.filter((m) => m.y > cell.top + 1 && (m.y < cell.bottom - 1 || (Math.abs(m.y - cell.bottom) <= 1 && cell.last === m.unit.row)));
      if (!cuts.length) continue;
      const inside = cuts.filter((m) => m.y < cell.bottom - 1);
      const startK = partAt(cell.top);
      const endK = inside.length ? inside[inside.length - 1].k : startK;
      let k = startK;
      let extra = 0;
      let delta = 0;
      let end = at(startK, cell.top);
      const { atoms } = cell;
      const cs = getComputedStyle(cell.el);
      const border = parseFloat(cs.borderTopWidth) || 0;
      let shown = null;
      const bands = new Map();
      let inner = null;
      for (const [n, a] of atoms.entries()) {
        const high = a.bottom - a.top;
        let y = at(k, a.top) + extra;
        while (k < endK && (y + high > parts[k].y + parts[k].h + 1 || a.top > units[parts[k + 1].from].top - 1)) {
          k += 1;
          extra = Math.max(0, parts[k].y + (units[parts[k].from].pad ?? 0) - at(k, a.top));
          y = at(k, a.top) + extra;
        }
        const moved = y - a.top - (at(startK, cell.top) - cell.top);
        const by = moved - delta;
        if (a.sub && a.line) {
          // (Its rows are moved in their places; the flow knows only what they grow.)
          if (Math.abs(moved - inner.moved) > 0.3) inner.parts.push({ from: a.line, y: y - a.lead, page: parts[k].page, col: parts[k].col });
          inner.moved = moved;
        } else if (Math.abs(by) > 0.3) {
          if (a.line === 0) {
            const p = getComputedStyle(a.el);
            const prev = a.el.previousElementSibling;
            const own = Math.max(parseFloat(p.marginTop) || 0, prev ? parseFloat(getComputedStyle(prev).marginBottom) || 0 : 0);
            set(a.el, { 'margin-top': own + by });
          } else {
            if (!bands.has(a.el)) bands.set(a.el, []);
            bands.get(a.el).push([shown.y + shown.high + 1, y]);
          }
          delta = moved;
        }
        if (a.line === 0) a.first = y;
        if (a.sub) {
          if (!a.line) inner = { moved, start: moved, parts: [{ from: 0, y, page: parts[k].page, col: parts[k].col }] };
          const part = inner.parts[inner.parts.length - 1];
          part.h = y + high - part.y;
          if (atoms[n + 1]?.sub !== a.sub) delta = (Math.abs(inner.start - delta) > 0.3 ? inner.start : delta) + (inner.parts.length > 1 ? split(a.sub, inner.parts) : 0);
        }
        shown = { y, high };
        end = y + high;
      }
      for (const [el, list] of bands) {
        const y0 = atoms.find((a) => a.el === el && a.line === 0).first;
        const path = ['0 0', ...list.flatMap(([a, b]) => [`0 ${px(a - y0)}`, `100% ${px(a - y0)}`, `100% ${px(b - y0)}`, `0 ${px(b - y0)}`])].join(', ');
        set(el, {}, `content: ''; float: left; width: ${bandWidth(el)}; height: ${px(list[list.length - 1][1] - y0)}; margin: 0; padding: 0; pointer-events: none; shape-outside: polygon(${path});`);
      }
      // What stood in the middle or at the foot of the cell stays where it was measured.
      const look = { 'vertical-align': 'top', 'background-color': 'transparent', 'background-image': 'none' };
      if (atoms.length && cs.verticalAlign !== 'top') {
        const lead = atoms[0].top - (parseFloat(getComputedStyle(atoms[0].el).marginTop) || 0) - cell.top - border;
        if (lead > cell.pad[0] + 0.5) look['padding-top'] = lead;
      }
      set(cell.el, look);
      const natural = at(endK, cell.bottom);
      const need = Math.max(0, end + cell.pad[1] - natural);
      if (inside.length) over.set(cell.last, Math.max(over.get(cell.last) ?? 0, need));
      const list = [];
      for (let p = startK; p <= endK; p += 1) list.push({ page: parts[p].page, k: p, y: p === startK ? at(p, cell.top) : parts[p].y, to: p === endK && inside.length ? natural : parts[p].y + parts[p].h, first: p === startK, last: p === endK, row: cell.last });
      boxes.set(cell.el, list);
    }
    for (let r = group.from; r <= group.to; r += 1) {
      const box = tools.rectOf(table.rows[r]);
      const own = group.mids.filter((m) => m.unit.row === r);
      const more = over.get(r) ?? 0;
      if (!own.length && !more) continue;
      const first = own.length ? own[0].k - 1 : partAt(box.top);
      const last = own.length ? own[own.length - 1].k : first;
      const by = at(last, box.bottom) - at(first, box.top) - (box.bottom - box.top) + more;
      grown.set(r, by);
      for (const list of boxes.values()) for (const b of list) if (b.last && b.row === r) b.to += more;
    }
  }
  for (const list of boxes.values()) for (const b of list) b.h = Math.max(0, b.to - b.y);
  return { grown, boxes };
}

/**
 * The areas of cells of a table divided over pages (tableX zones), as boxes under the text: every part shows
 * its piece of the whole area, so fills and lines across it go on from page to page and its edges stand only
 * where it begins and ends. `parts`: [{ page, x, y, h, from }] (`from`: what was measured at the part's top),
 * `top`: the table's measured top, `head`: the height of the rows repeated above the later parts.
 */
export function zoneParts(table, { parts, top, head, tools }) {
  const { zones } = tableX(table);
  if (!zones?.length) return [];
  const rows = [...table.rows].map((r) => tools.rectOf(r));
  const box = tools.rectOf(table);
  const widths = [...table.querySelectorAll(':scope > colgroup > col')].map((c) => parseFloat(c.style.width) || 1);
  const n = Math.max(1, ...[...table.rows].map((r) => [...r.cells].reduce((k, c) => k + c.colSpan, 0)));
  const cols = widths.length ? widths : Array(n).fill(1);
  const all = cols.reduce((a, b) => a + b, 0);
  const xs = [0];
  for (const w of cols) xs.push(xs[xs.length - 1] + (w / all) * box.width);
  const out = [];
  // (The first area is the one on top.)
  for (const zone of [...zones].reverse()) {
    const [r0, c0, r1, c1] = zone.at ?? [];
    const [from, to, x0, x1] = [rows[r0]?.top, rows[Math.min(r1, rows.length - 1)]?.bottom, xs[c0], xs[Math.min(c1 + 1, xs.length - 1)]];
    if (!(to > from && x1 > x0)) continue;
    const layers = zoneLayers([{ ...zone, at: [0, 0, 0, 0] }], [0, 1], [0, 1], backgrounds);
    if (!layers.length) continue;
    // What of it stands on every page: [page part, its top there, from, to].
    const seen = [];
    parts.forEach((p, k) => {
      if (k && head) seen.push([p, p.y - head - top, Math.max(from, top), Math.min(to, top + head)]);
      seen.push([p, p.y - p.from, Math.max(from, p.from), k + 1 < parts.length ? Math.min(to, p.from + p.h) : to]);
    });
    for (const [p, shift, a, b] of seen) {
      if (b - a < 0.5) continue;
      out.push({ page: p.page, x: p.x + x0, y: a + shift, w: x1 - x0, h: b - a, back: '', zone: true, image: `background-image:${layers.map((l) => l.image).join(',')};background-size:${px(x1 - x0)} ${px(to - from)};background-position:0 ${px(from - a)};background-repeat:no-repeat;` });
    }
  }
  return out;
}

/**
 * Rows higher than their text that would go on on the next page though all of their text has room on this
 * one: they end where the page ends (tables measured from letter to letter only). → Map row → its height.
 */
export function shorterRows(items, places, { shrunk, unitsOf, topOfUnit, contentBottom, ...tools }) {
  const out = new Map();
  items.forEach((item, i) => {
    const { parts } = places[i];
    if (item.kind !== 'table' || parts.length < 2 || !/"tight":true/.test(item.el.dataset.tx ?? '')) return;
    const { units } = unitsOf(item);
    for (let k = 0; k + 1 < parts.length; k += 1) {
      const unit = units[parts[k + 1].from];
      if (!unit?.mid || unit.group[0] !== unit.group[1]) continue;
      const row = item.el.rows[unit.row];
      const start = units[parts[k].from];
      if (!row || shrunk.has(row) || (start.mid && start.row === unit.row)) continue;
      const last = unit.row === item.el.rows.length - 1;
      const top = parts[k].y + tools.rectOf(row).top - topOfUnit(item, parts[k].from);
      const room = contentBottom(parts[k].page) - top - (last ? (tableX(item.el).outer?.[2] ?? 0) * PT : 0) - 0.5;
      const cells = cellsOf(item.el, unit.row, unit.row, tools);
      const need = Math.max(0, ...(cells ?? []).map((c) => (c.atoms.length ? c.pad[0] + c.pad[1] + Math.max(...c.atoms.map((a) => a.bottom)) - Math.min(...c.atoms.map((a) => a.top)) : 0)));
      if (cells && need <= room) out.set(row, room);
    }
  });
  return out;
}

// ───────────────────────── tables that stand by the paper, the page or over the text

/**
 * A table over or behind the text of a cell with nothing but empty lines in it: the cell grows with it, so
 * it stands in the cell as any other table does, over those lines. → whether there is one.
 */
export function coveringTables(view, set) {
  let some = false;
  for (const el of view.body.querySelectorAll('td > table[data-wrap="front"], td > table[data-wrap="behind"]')) {
    const { place } = tableX(el);
    const others = [...el.parentElement.children].filter((e) => e !== el);
    if (!place || place.asChar || /^(paper|page)$/.test(place.relV ?? '') || !others.every(emptyLine)) continue;
    set(el, { position: 'static' });
    for (const p of others) set(p, { height: 0, 'min-height': '0', margin: 0 });
    some = true;
  }
  return some;
}

/** An empty line (or nothing) that holds no picture. */
const emptyLine = (p) => p.tagName === 'P' && !p.textContent.trim() && !p.querySelector('img, .shape, .math, .field');

/**
 * The empty line of the paragraph a table hangs from, where the table stands so far down from it that the
 * line has room over it: it takes none under it. → whether there is one.
 */
export function linesOverTables(view, set) {
  const found = [];
  for (const table of view.body.querySelectorAll('table[data-tx*=\'"tight":true\'][data-tx*=\'"anchored":true\']')) {
    const p = table.nextElementSibling;
    if (!p || !emptyLine(p) || p.dataset.ln) continue;
    let room = Infinity;
    for (let t = table; t?.tagName === 'TABLE'; t = t.previousElementSibling) {
      const { place } = tableX(t);
      if (t.dataset.wrap) continue;
      // (One that begins a line, or stands by the page: not a line over it.)
      room = Math.min(room, place?.anchored && !place.alignV && !/^(paper|page)$/.test(place.relV ?? '') ? (place.y ?? 0) * PT : 0);
    }
    if (room < Infinity && room >= (parseFloat(getComputedStyle(p).fontSize) || 14)) found.push(p);
  }
  for (const p of found) set(p, { height: 0, 'min-height': '0', margin: 0 });
  return found.length > 0;
}

/** The tables of the text that take no part in its flow: Map element → { x, place, over (no room is kept for it), section }. */
export function standingTables(view, sunk = new Map()) {
  const out = new Map();
  let section = 0;
  for (const el of view.body.children) {
    if (el.matches('hr.section-break')) section += 1;
    if (el.tagName !== 'TABLE') continue;
    const { wrap } = el.dataset;
    const over = wrap === 'behind' || wrap === 'front';
    if (!over && !(el.dataset.tx && /"relV":"(paper|page)"/.test(el.dataset.tx))) continue;
    const x = tableX(el);
    if (!over && (x.place?.asChar || (wrap === 'square' && sunk.get(el) !== null && roomBeside(view, el, section) > 72))) continue;
    out.set(el, { x, place: x.place ?? {}, over, section });
  }
  return out;
}

/** The width left beside a table on its page (px): where there is none, the text only goes over and under it. */
function roomBeside(view, el, section) {
  const g = view.sectionGeometry?.[section];
  return g ? g.width - g.left - g.right - (el.offsetWidth || 0) : Infinity;
}

/**
 * Narrow tables placed from the paper or the page with text beside them: floats that stand lower than the
 * text they belong to, which goes its full width over them (only their own box keeps lines away).
 * `sunk`: Map table → how far down it is thought to stand (px; null: the text goes over and under it only).
 * → Map table → its section.
 */
export function sunkTables(view, sunk, { geo, set }) {
  const out = new Map();
  let section = 0;
  for (const el of view.body.children) {
    if (el.matches('hr.section-break')) section += 1;
    if (el.tagName !== 'TABLE' || el.dataset.wrap !== 'square' || !/"relV":"(paper|page)"/.test(el.dataset.tx ?? '') || sunk.get(el) === null || roomBeside(view, el, section) <= 72) continue;
    const x = tableX(el);
    if (x.place.asChar) continue;
    const g = geo[section];
    const width = el.offsetWidth;
    const at = standsAt(el, { x, place: x.place, width, height: el.offsetHeight }, { geo: g, box: { top: 0, p: g }, para: 0 });
    const [mt, mr, mb, ml] = (x.outer?.length === 4 ? x.outer : [0, 0, 0, 0]).map((v) => v * PT);
    // The text stands on its wider side.
    const [l, r] = [at.left - g.inset.left, g.inset.left + g.width - g.left - g.right - at.left - width];
    const down = Math.max(0, sunk.get(el) ?? 0);
    set(el, { float: l <= r ? 'left' : 'right', 'margin-top': down + mt, 'margin-bottom': mb, 'margin-left': l <= r ? l : ml, 'margin-right': l <= r ? mr : r, 'shape-outside': `inset(${px(down)} 0px 0px 0px)` });
    out.set(el, { section, x });
  }
  return out;
}

/** Where these tables have to be moved to stand in their places (Map `sunk` is brought up to date). → whether any has. */
export function sinkTables(view, tables, sunk, { geo, boxes, rectOf }) {
  let moved = false;
  for (const [el, { section, x }] of tables) {
    const r = rectOf(el);
    let next = el.nextElementSibling;
    while (next && !rectOf(next)) next = next.nextElementSibling;
    const lead = next && rectOf(next);
    if (!r || !lead) continue;
    const box = boxes.findLast((b) => b.top <= lead.top + 2) ?? boxes[0];
    const at = standsAt(el, { x, place: x.place, width: r.width, height: r.bottom - r.top }, { geo: geo[section], box, para: lead.top });
    const was = sunk.get(el) ?? 0;
    const now = Math.max(0, was + at.top - r.top);
    // A table in the way would not stand over it: then the text only goes over and under this one.
    let blocked = false;
    for (let e = next; e && (rectOf(e)?.top ?? 0) < at.top + (r.bottom - r.top); e = e.nextElementSibling) if (e.tagName === 'TABLE' && !e.dataset.wrap) blocked = true;
    if (blocked) { sunk.set(el, null); moved = true; } else if (Math.abs(now - was) > 0.6) { sunk.set(el, now); moved = true; } else if (!sunk.has(el)) sunk.set(el, was);
  }
  return moved;
}

/**
 * Tables of a header, a footer or a master page with a place of their own on the paper or the page. Their
 * places go into the view's style sheet (`rules`: [element, declarations]), the texts stay as they are.
 */
export function standInParts(view) {
  const list = [];
  for (const part of view.sheets.querySelectorAll('.sheet-part:not(.empty)')) {
    for (const el of part.children) {
      if (el.tagName !== 'TABLE' || !el.dataset.tx) continue;
      const x = tableX(el);
      const { wrap } = el.dataset;
      const over = wrap === 'behind' || wrap === 'front';
      if (!x.place || x.place.asChar || !(over || /^(paper|page)$/.test(x.place.relV ?? ''))) continue;
      const box = view.boxes?.[Number(part.dataset.sheet)];
      if (box) list.push({ el, part, x, place: x.place, p: box.p });
    }
  }
  if (!list.length) return;
  const write = (css) => {
    const text = list.map((t, i) => `[data-push="${view.pushKey}h${i + 1}"] { ${css(t)} }`).join('\n');
    const { pushStyle } = view;
    const node = [...pushStyle.childNodes].find((n) => n.partRules);
    if (node) node.data = text; else pushStyle.append(Object.assign(document.createTextNode(text), { partRules: true }));
  };
  list.forEach((t, i) => { t.para = t.el.offsetTop; t.el.setAttribute('data-push', `${view.pushKey}h${i + 1}`); });
  write(() => 'position: absolute !important; margin: 0 !important;');
  for (const t of list) {
    const { p, part, el } = t;
    const [px0, py0] = [part.offsetLeft, part.offsetTop];
    const { part: name } = part.dataset;
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    let at;
    if (name.startsWith('master:')) at = standsAt(el, { ...t, ...size }, { geo: { inset: { left: p.left }, left: p.left, right: p.right, width: p.width }, box: { top: 0, p }, para: py0 + t.para });
    else {
      // In a header or a footer "the paper" and "the page" are its own area.
      const [from, to] = /ooter/.test(name) ? [p.height - p.bottom, p.height - p.footer] : [p.header, p.top];
      at = standsAt(el, { ...t, ...size, place: { ...t.place, free: true } }, { geo: { inset: { left: p.left }, left: 0, right: 0, width: p.width - p.left - p.right }, box: { top: from, p: { height: to - from, top: 0, bottom: 0 } }, para: py0 + t.para });
      at.top = Math.max(0, Math.min(at.top, p.height - size.height));
    }
    Object.assign(t, { left: at.left - px0, top: at.top - py0 });
  }
  write((t) => `position: absolute !important; margin: 0 !important; left: ${px(t.left)}; top: ${px(t.top)};`);
}

/** Where a standing table is: its left edge (px in the flow) and its top on the page `box` (`para`: its paragraph's top). */
export function standsAt(el, { x, place, width, height }, { geo, box, para }) {
  const g = geo;
  const [mt, mr, mb, ml] = (x.outer?.length === 4 ? x.outer : [0, 0, 0, 0]).map((v) => v * PT);
  const paperH = place.relH === 'paper';
  const [from, span] = paperH ? [g.inset.left - g.left, g.width] : [g.inset.left, g.width - g.left - g.right];
  const side = place.alignH || el.dataset.align || '';
  const off = (place.x ?? 0) * PT;
  const left = side === 'center' ? from + (span - width) / 2 + off : /right|outside/.test(side) ? from + span - width - mr - off : from + ml + off;
  const down = (place.y ?? 0) * PT;
  if (place.relV !== 'paper' && place.relV !== 'page') return { left, top: para + mt + down, above: mt, below: mb };
  const paper = place.relV === 'paper';
  const [y0, high] = paper ? [box.top, box.p.height] : [box.top + box.p.top, box.p.height - box.p.top - box.p.bottom];
  const vside = place.alignV || '';
  let top = vside === 'center' ? y0 + (high - height) / 2 + down : /bottom|outside/.test(vside) ? y0 + high - height - mb - down : y0 + mt + down;
  // (It is kept on the paper.)
  if (!place.free) top = Math.max(box.top, Math.min(top, box.top + box.p.height - height));
  return { left, top, above: mt, below: mb };
}

// ───────────────────────── tables side by side

/** Tables of one line of a paragraph stand beside each other, their feet on one level, as letters do. */
export function sideBySide(view, { rectOf, set, widthOf }) {
  let done = false;
  let line = [];
  const flush = () => {
    if (line.length > 1) {
      const boxes = line.map((el) => { const cs = getComputedStyle(el); return { el, r: rectOf(el), ml: parseFloat(cs.marginLeft) || 0, mt: parseFloat(cs.marginTop) || 0, out: (tableX(el).outer ?? []).map((v) => v * PT) }; }).filter((b) => b.r);
      const width = (b) => b.r.width + (b.out[1] ?? 0) + (b.out[3] ?? 0);
      // (In a cell: the width of the cell.)
      const cell = line[0].parentElement.closest('td, th');
      const r = cell && rectOf(cell);
      const pad = cell && getComputedStyle(cell);
      const { left, width: room } = r ? { left: r.left + (parseFloat(pad.paddingLeft) || 0), width: r.width - (parseFloat(pad.paddingLeft) || 0) - (parseFloat(pad.paddingRight) || 0) } : widthOf(line[0]);
      const rows = [[]];
      let used = 0;
      for (const b of boxes) { if (used + width(b) > room + 2 && rows[rows.length - 1].length) { rows.push([]); used = 0; } rows[rows.length - 1].push(b); used += width(b); }
      for (const row of rows) {
        if (row.length < 2) continue;
        const all = row.reduce((n, b) => n + width(b), 0);
        const { align } = line[0].dataset;
        let x = left + (align === 'center' ? (room - all) / 2 : align === 'right' ? room - all : 0);
        const high = Math.max(...row.map((b) => b.r.bottom - b.r.top));
        row.forEach((b, i) => {
          const h = b.r.bottom - b.r.top;
          const to = x + (b.out[3] ?? 0);
          set(b.el, { 'margin-left': b.ml + to - b.r.left, 'margin-right': 0, 'margin-top': i ? -h : b.mt + high - h, ...(i < row.length - 1 ? { 'margin-bottom': 0 } : {}) });
          x += width(b);
        });
        done = true;
      }
    }
    line = [];
  };
  for (const el of view.body.querySelectorAll('table[data-tx*=\'"beside"\']')) {
    if (el.dataset.wrap || el.previousElementSibling?.tagName !== 'TABLE') continue;
    if (line[line.length - 1] !== el.previousElementSibling) { flush(); line = [el.previousElementSibling]; }
    line.push(el);
  }
  flush();
  return done;
}
