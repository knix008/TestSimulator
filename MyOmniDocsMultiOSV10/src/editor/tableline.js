// Tables that are letters of a line with text before or after them (tableX place: asChar, beside, followed).
// In the document they are blocks: the text before, the table, the text after. Here they come to stand on one
// line: the text before ends with room as wide and as high as the table, the table is laid over it, and the
// text after begins where the table ends. All of it goes into the view's rules, never into the text.
import { tableX } from './tablelook.js';

const PT = 4 / 3;
const TEXT = 'p, h1, h2, h3, h4, h5, h6';
/** How much of the height of a line lies over the foot of its letters. */
const BASE = 0.85;
const TABLES = 'table[data-tx*=\'"asChar":true\']';
const placeOf = (t) => (t?.tagName === 'TABLE' && t.dataset.tx && !t.dataset.wrap ? tableX(t).place ?? {} : {});
const inText = (el) => el?.matches?.(TEXT) && el.textContent !== '' && el.getClientRects().length > 0;

/** The pieces of every such line: [[element …]], with at least one table and one text. */
function chainsOf(root) {
  const out = [];
  const seen = new Set();
  for (const table of root.querySelectorAll(TABLES)) {
    if (seen.has(table)) continue;
    const list = [table];
    seen.add(table);
    const { beside } = placeOf(table);
    const before = table.previousElementSibling;
    if (beside && inText(before)) list.unshift(before);
    for (let last = table; ;) {
      const next = last.nextElementSibling;
      if (next?.tagName === 'TABLE' && placeOf(next).asChar && placeOf(next).beside) { seen.add(next); list.push(next); last = next; continue; }
      // (Text between two tables whose first is not followed by it begins a line of its own.)
      if (last.tagName !== 'TABLE' || !placeOf(last).followed || !inText(next)) break;
      list.push(next);
      last = next;
    }
    if (list.some((el) => el.tagName !== 'TABLE')) out.push(list);
  }
  return out;
}

const canvas = document.createElement('canvas').getContext('2d');
/** How far the letters of `el` reach over and under the foot of its line, with the line's own space. */
function reach(el) {
  const cs = getComputedStyle(el);
  canvas.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const m = canvas.measureText('가g');
  const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
  const under = (line - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxDescent;
  return { over: line - under, under };
}

/** Where a letter's foot stands: `r` its place, `node` its text. */
function footOf(node, r) {
  const cs = getComputedStyle(node.parentElement);
  canvas.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const m = canvas.measureText('가g');
  const all = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
  return r.top + (r.bottom - r.top) * (all ? m.fontBoundingBoxAscent / all : 0.8);
}

/**
 * Lays such lines. `full(el)`: the height of a page's text there; `set`, `write`, `rectOf`: the layout's.
 * → Map element of such a line → { top: what of its space a page's first line leaves out, whole } (it stays on one page: its first line has the table's room in front).
 */
export function tablesInLines(view, { rectOf, set, extra, write, full }) {
  const chains = [];
  for (const list of chainsOf(view.body)) {
    const tables = list.filter((el) => el.tagName === 'TABLE').map((el) => ({ el, r: rectOf(el), out: (tableX(el).outer ?? [0, 0, 0, 0]).map((v) => v * PT) })).filter((t) => t.r);
    const host = list.find((el) => el.tagName !== 'TABLE');
    const r = rectOf(host);
    if (!r || !tables.length) continue;
    const cs = getComputedStyle(host);
    const left = r.left + (parseFloat(cs.paddingLeft) || 0);
    const right = r.left + r.width - (parseFloat(cs.paddingRight) || 0);
    for (const t of tables) { t.w = t.r.width + t.out[1] + t.out[3]; t.h = t.r.bottom - t.r.top + t.out[0] + t.out[2]; }
    const high = Math.max(...tables.map((t) => t.h));
    // (Tables as wide as the text, or high ones, stand on lines of their own: they may go on on the next page.)
    if (high > full(host) * 0.45 || tables.some((t) => t.w > right - left + 2)) continue;
    if (list[0].tagName === 'TABLE' && tables[0].w > right - left - 12) continue;
    const last = list[list.length - 1];
    const { below = 0 } = tableX(tables[0].el).place ?? {};
    // The space between lines goes by the letters, however high the table is.
    // (Half of it over the line and half under it, as the lines of text have it.)
    const gap = Math.max(0, (parseFloat(cs.lineHeight) || 0) - parseFloat(cs.fontSize)) / 2;
    // A long text after a table may go on on the next page: it only begins further in, where the table lets it.
    const long = new Set(list.filter((el, i) => i && el.tagName !== 'TABLE' && rectOf(el).bottom - rectOf(el).top > 8 * (parseFloat(cs.lineHeight) || 20)));
    if (long.size && (1 - BASE) * high > reach(host).under + 4) continue;
    chains.push({ list, tables, left, right, high, align: cs.textAlign, gap, long, space: last.tagName === 'TABLE' ? below * PT : parseFloat(getComputedStyle(last).marginBottom) || 0, indent: parseFloat(cs.textIndent) || 0, k: 0, x: null, foot: null });
  }
  const found = new Map();
  if (!chains.length) return found;
  for (const c of chains) c.list.forEach((el, i) => found.set(el, { top: i || el.tagName === 'TABLE' ? 0 : c.gap, whole: i > 0 && el.tagName !== 'TABLE' && !c.long.has(el) }));
  const strut = (w, { high, gap }) => `content: ''; display: inline-block; width: ${Math.max(0, Math.round(w * 100) / 100)}px; height: ${Math.round((high + 2 * gap) * 100) / 100}px; vertical-align: ${Math.round(-((1 - BASE) * high + gap) * 100) / 100}px; margin: 0; padding: 0; text-indent: 0;`;
  // A line in the middle (or at the right) with more than one text is measured as a whole and set from its start.
  const range = document.createRange();
  for (const c of chains) {
    if (!/^(center|right|end)$/.test(c.align) || c.list.length < 3 && c.list[0].tagName !== 'TABLE') continue;
    let all = c.tables.reduce((sum, t) => sum + t.w, 0);
    for (const el of c.list) {
      if (el.tagName === 'TABLE') continue;
      range.selectNodeContents(el);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0.5);
      const [a, b] = [Math.min(...rects.map((r) => r.left)), Math.max(...rects.map((r) => r.right))];
      all += rects.length ? rectOf({ getClientRects: () => rects, getBoundingClientRect: () => ({ top: 0, bottom: 0, left: a, width: b - a }) }).width : 0;
    }
    const free = c.right - c.left - all;
    if (free < 0) continue;
    c.start = c.left + (c.align === 'center' ? free / 2 : free);
    c.align = 'left';
  }
  // The room for a text's own tables at its end, all in one go.
  for (const c of chains) {
    c.list.forEach((el, i) => {
      if (el.tagName === 'TABLE') return;
      let w = 0;
      for (let k = i + 1; c.list[k]?.tagName === 'TABLE'; k += 1) w += c.tables.find((t) => t.el === c.list[k])?.w ?? 0;
      const rule = set(el, { 'margin-bottom': 0, ...(i ? { 'text-indent': 0 } : c.start !== undefined ? { 'text-align': 'left', 'text-indent': c.start - c.left } : {}) });
      if (w) extra.push(`[data-push="${rule.key}"]::after { ${strut(w, c)} }`);
    });
  }
  write();
  /** The last (or first) letter of a text: its place and where its foot stands. */
  const endOf = (el, first = false) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let last = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data) { last = n; if (first) break; }
    if (!last) return null;
    const tab = !first && last.parentElement.closest('.tab');
    const at = first ? 0 : last.length - 1;
    range.setStart(last, at);
    range.setEnd(last, at + 1);
    const list = [...(tab || range).getClientRects()];
    const r = list[first ? 0 : list.length - 1];
    const box = r && rectOf({ getClientRects: () => [r], getBoundingClientRect: () => r });
    return box ? { ...box, foot: tab ? box.bottom : footOf(last, box) } : null; // (A tab stands on the foot of the letters.)
  };
  // (What was written moved the lines under it, and those of a cell: their places go with their first piece.)
  const follow = (lines) => {
    const tops = lines.map((c) => rectOf(c.list[0])?.top);
    lines.forEach((c, i) => {
      const by = tops[i] - c.base;
      if (!(Math.abs(by) > 0.02)) return;
      for (const key of ['base', 'foot', 'bottom', 'y']) if (typeof c[key] === 'number') c[key] += by;
      if (c.wait) c.wait.foot += by;
    });
  };
  // Piece by piece, all the lines at once: where one ends the next begins.
  for (let step = 0; step < 8; step += 1) {
    const now = chains.filter((c) => c.k < c.list.length);
    if (!now.length) break;
    if (step) follow(now);
    const looks = now.map((c) => {
      const el = c.list[c.k];
      const r = rectOf(el);
      if (el.tagName === 'TABLE') return { r };
      const t = endOf(el);
      return { r, t, ...reach(el) };
    });
    now.forEach((c, n) => {
      const el = c.list[c.k];
      const look = looks[n];
      const { r } = look;
      const prev = c.list[c.k - 1];
      if (el.tagName === 'TABLE') {
        const run = [];
        for (let k = c.k; c.list[k]?.tagName === 'TABLE'; k += 1) { const t = c.tables.find((q) => q.el === c.list[k]); if (t) run.push(t); c.k = k + 1; }
        const wide = run.reduce((sum, t) => sum + t.w, 0);
        if (!prev) {
          // The line begins with it: it stands where it stands, the others beside it.
          const t = run[0];
          c.foot = t.r.top - t.out[0] + BASE * c.high;
          c.x = c.start ?? t.r.left - t.out[3];
        } else if (c.x + wide > c.right + 1) {
          // No room behind the text: on the next line.
          const free = c.right - c.left - wide;
          c.x = c.left + (c.align === 'center' ? free / 2 : /^(right|end)$/.test(c.align) ? free : 0);
          c.foot = c.bottom - c.under;
        }
        let y = prev ? c.bottom : null;
        run.forEach((t, i) => {
          const top = c.foot - BASE * t.h + t.out[0];
          const to = c.x + t.out[3];
          const own = getComputedStyle(t.el);
          const base = y === null ? (parseFloat(own.marginTop) || 0) + top - t.r.top : top - y;
          set(t.el, { 'margin-left': (parseFloat(own.marginLeft) || 0) + to - t.r.left, 'margin-right': 0, 'margin-top': base, 'margin-bottom': 0 });
          y = top + t.r.bottom - t.r.top;
          if (i === run.length - 1) c.y = y;
          if (!prev && !i) c.base = top;
          c.x += t.w;
        });
        const end = c.bottom ?? c.foot + (1 - BASE) * c.high + 2 * c.gap;
        c.bottom = Math.max(end, c.y);
        if (c.k >= c.list.length) set(run[run.length - 1].el, { 'margin-bottom': c.bottom - c.y + c.space });
        return;
      }
      const over = Math.max(BASE * c.high + c.gap, look.over);
      const under = Math.max((1 - BASE) * c.high + c.gap, look.under);
      if (prev) {
        // It goes on where the table ends: the first line has the table's room before it.
        const pl = parseFloat(getComputedStyle(el).paddingLeft) || 0;
        c.wait = { by: c.foot - over - c.y, foot: c.foot, x: c.x };
        set(el, { 'margin-top': c.wait.by, 'text-align': c.align === 'justify' ? 'justify' : 'left', ...(c.long.has(el) ? { 'text-indent': c.x - r.left - pl } : {}) }, c.long.has(el) ? '' : strut(c.x - r.left - pl, c));
      } else {
        c.base = r.top;
        c.bottom = r.bottom;
        c.foot = look.t?.foot ?? r.bottom - under;
        c.x = look.t ? look.t.left + look.t.width : c.left + c.indent;
      }
      c.under = under;
      if (c.k === c.list.length - 1) set(el, { 'margin-bottom': c.space });
      c.k += 1;
    });
    write();
    // Tabs after a table go to the stops of the line, not of their text.
    const tabbed = now.filter((c) => c.wait && c.list[c.k - 1].querySelector('.tab')).map((c) => c.list[c.k - 1]);
    if (tabbed.length) view.layoutTabs(tabbed);
    // (Where the text after a table really stands is known only now.)
    if (now.some((c) => c.wait)) follow(now);
    const later = now.filter((c) => c.wait).map((c) => ({ c, el: c.list[c.k - 1], t: endOf(c.list[c.k - 1], true) }));
    if (!later.length) continue;
    for (const { c, el, t } of later) if (t && t.left >= c.wait.x - 1 && Math.abs(c.wait.foot - t.foot) > 0.1) set(el, { 'margin-top': c.wait.by + c.wait.foot - t.foot });
    write();
    for (const { c, el } of later) {
      c.wait = null;
      const r = rectOf(el);
      const t = endOf(el);
      c.bottom = r.bottom;
      c.foot = t?.foot ?? r.bottom - c.under;
      c.x = t ? t.left + t.width : c.x;
    }
  }
  return found;
}
