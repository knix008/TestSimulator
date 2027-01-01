// Where the pages of a document of the .hwp kind began when it was last laid out (data-ln, the core's
// import/hwp_lines.rs): "number|top|first lines|count". The fonts here are never quite the same, and a line
// more or less moves every page after it. So the text breaks where it did, and goes back to its old places
// bit by bit, as long as it is as high as it was when the document was opened: after a change the pages from
// there on go by what fits, up to the next one that begins where one did before.

const LN = 'data-ln';

/** A page may be overfull by this much (px), where all of it stood on one page before. */
export const OVER_MAX = 40;
/** Text that stands further (px) from its old place is not the text of that layout. */
const FAR = 110;

/** The document was changed (not only its fonts or pictures come late). */
export function touchLines(view) { if (view.lineSpans?.size) view.linesTouched = true; }

/** A new document. */
export function freshLines(view) { view.lineSpans = new Map(); view.linesTouched = false; view.lineKey = undefined; view.staleLines = new Set(); }

const read = (el) => { const m = /^(\d+)\|([\d.]*)\|([\d,]*)\|(\d+)$/.exec(el?.getAttribute(LN) ?? ''); return m && { n: Number(m[1]), y: m[2] === '' ? null : (Number(m[2]) * 4) / 3, starts: m[3] ? m[3].split(',').map(Number) : [], count: Number(m[4]) }; };

/**
 * The old places of the pieces: Map item → { n, y (px), starts, count, ok (nothing changed since the one before) }.
 * `setups`: the pages and columns, which must be what they were.
 */
export function lineHints(view, items, setups) {
  const out = new Map();
  if (!view.body.querySelector(`[${LN}]`)) return out;
  view.lineSpans ?? freshLines(view);
  const key = JSON.stringify([setups.map(({ width, height, marginTop, marginBottom, marginLeft, marginRight, columns, columnGap }) => [width, height, marginTop, marginBottom, marginLeft, marginRight, columns, columnGap]), view.doc.look?.fontSize, view.doc.look?.font]);
  view.lineKey ??= key;
  const same = view.lineKey === key;
  view.staleLines.clear();
  const there = new Set(Array.from(view.body.querySelectorAll(`[${LN}]`), (el) => parseInt(el.getAttribute(LN), 10)));
  let last = null;
  for (const item of items) {
    const el = item.el.hasAttribute(LN) ? item.el : item.push.hasAttribute?.(LN) ? item.push : null;
    const hint = read(el);
    if (!hint || last?.el === el) continue;
    const span = last ? item.top - last.item.top : 0;
    const before = last?.n ?? -1;
    if (!view.linesTouched && same) view.lineSpans.set(hint.n, [before, span]);
    const was = view.lineSpans.get(hint.n);
    // (A copy of a changed text: what had changed there was left out.)
    let gap = false;
    for (let n = before + 1; n < hint.n && !gap; n += 1) gap = !there.has(n);
    hint.ok = same && !gap && was !== undefined && was[0] === before && Math.abs(was[1] - span) < 1.5;
    if (!hint.ok) view.staleLines.add(String(hint.n));
    out.set(item, hint);
    last = { el, item, n: hint.n };
  }
  return out;
}

/** The old places that are of no use any more are left out of `root` (a copy of the text to print or save). */
export function dropStale(root, stale) {
  if (!stale?.size) return;
  for (const el of root.querySelectorAll(`[${LN}]`)) if (stale.has(el.getAttribute(LN).split('|')[0])) el.removeAttribute(LN);
}

/**
 * The layout's side of it. `tools`: { items, unitsOf, topOfUnit, gapsOf, noteRoom, contentTop }.
 * A state `s` of the layout has `sync`: its page began where one began before; `edited`: something changed on it.
 */
export function oldPlaces(hints, { items, unitsOf, topOfUnit, gapsOf, noteRoom, contentTop }) {
  const of = (item) => hints.get(item);
  /** Which line (or row) of an item its old line `k` is now. */
  const unitAt = (item, k) => { const n = unitsOf(item).units.length; const { count } = of(item); return n === count ? k : Math.min(n - 1, Math.max(1, Math.round((k * n) / count))); };
  /** The unit after `from` an old page began with (0: none). */
  const cutAt = (item, from) => {
    const hint = of(item);
    if (!hint?.ok || item.kind !== 'text' || !unitsOf(item).units.length) return 0;
    for (const k of hint.starts) if (k > 0) { const u = unitAt(item, k); if (u > from && unitsOf(item).ok[u]) return u; }
    return 0;
  };
  /** The room a paragraph without text takes above item `i + 1` (an empty one may shrink where the text above it is higher than it was). */
  const empty = (i) => {
    const item = items[i];
    if (!item || item.kind !== 'text' || item.el.textContent.trim() || item.el.querySelector('img, .shape:not([data-wrap]), .math')) return 0;
    return of(item) ? (item.bottom - item.top) * 0.6 : item.bottom - item.top;
  };
  /** How much of the space above item `i` may go. */
  const spare = (i) => Math.min(8, Math.max(0, items[i].top - items[i - 1].bottom) / 2 + (gapsOf(items[i]).top + gapsOf(items[i - 1]).bottom) / 3) + empty(i - 1);
  return {
    of,
    cutAt,
    /** An item that does not fit on its page stood there. → its place (null: it goes on). */
    stays(s, i, y, foot) {
      const item = items[i];
      const hint = of(item);
      if (!s.sync || !hint?.ok || hint.starts.length || hint.y === null) return null;
      const want = (s.colTop > contentTop(s.cur) + 1 && Math.abs(s.colTop + hint.y - y) < Math.abs(contentTop(s.cur) + hint.y - y) ? s.colTop : contentTop(s.cur)) + hint.y - gapsOf(item).top;
      const at = Math.max(want, y - empty(i - 1) - 8);
      return Math.abs(want - y) <= FAR && at + (item.kind === 'text' ? item.bottom - item.top - gapsOf(item).bottom : 0) <= foot + OVER_MAX ? at : null;
    },
    /** How much higher than `room` the page that begins at unit `from` of item `i` is until the next old page begins (0: it fits, or it is not what it was). */
    over(i, from, room, page, isBreak) {
      const top = topOfUnit(items[i], from);
      let notes = 0;
      // (What `settle` takes from the space between.)
      let less = 0;
      // (Where what has an old place stands at least, and what comes after it.)
      let [low, lastTop] = [top, top];
      const told = (y) => { const more = Math.max(y, low + (y - lastTop)) - top + notes - room; return more > 0 && more <= OVER_MAX + less ? Math.min(more + 1, OVER_MAX) : 0; };
      const stood = (item) => { const hint = of(item); if (!hint?.ok || hint.y === null) return; const at = Math.max(item.top, top + hint.y - gapsOf(item).top); if (at - item.top < FAR) [low, lastTop] = [at, item.top]; };
      const u = cutAt(items[i], from);
      if (u) return told(topOfUnit(items[i], u));
      for (let j = i; j < items.length; j += 1) {
        const item = items[j];
        if (j > i) {
          const hint = of(item);
          if (hint && !hint.ok) return 0;
          // (What stood far higher than it would here stood on the next page, after a table that went on there.)
          if (hint?.starts[0] === 0 || isBreak(item) || (hint && hint.y !== null && hint.y < item.top - top - Math.max(FAR, room * 0.4))) return told(items[j - 1].bottom - gapsOf(items[j - 1]).bottom);
          less += spare(j);
          const inner = cutAt(item, 0);
          if (inner) return told(topOfUnit(item, inner));
          stood(item);
        }
        notes += noteRoom(item, j === i ? from : 0, Infinity, page);
        if (item.top - top > room + OVER_MAX + less) return 0;
      }
      // The last page: only where the old places say that all of it stood there.
      const end = items[items.length - 1].bottom - gapsOf(items[items.length - 1]).bottom;
      for (let j = items.length - 1; j >= i; j -= 1) { const hint = of(items[j]); if (hint && hint.y !== null) return (j > i || !from) && hint.y + end - items[j].top <= room + 2 ? told(end) : 0; }
      return 0;
    },
    /** Whether a page ends before `item` as it did: `room` px of `full` are left under the text. */
    endsBefore(s, item, room, full) {
      const hint = of(item);
      return Boolean(hint?.ok && hint.n > 0 && hint.starts[0] === 0 && !s.edited && (s.sync || room < full * 0.45));
    },
    /** An item stands at `y`, at the top of its page or column or not. → where it stood, or nearer to it. */
    settle(s, i, y, atTop, bottom) {
      const item = items[i];
      const hint = of(item);
      if (hint && !hint.ok) { s.sync = false; s.edited = true; }
      // (Columns in the middle of a page count from there.)
      const wants = () => { const at = (from) => from + hint.y - gapsOf(item).top; const [a, b] = [at(contentTop(s.cur)), at(s.colTop)]; return Math.abs(b - y) < Math.abs(a - y) - 1 ? b : a; };
      const d = hint?.ok && hint.y !== null ? wants() - y : null;
      if (atTop) {
        if (!hint || (hint.ok && (hint.starts[0] === 0 || d === null || Math.abs(d) < 30))) { s.sync = hint?.ok || !s.edited; s.edited = !s.sync; } else s.sync = false;
      } else if (!s.sync && !s.edited && d !== null && Math.abs(d) < 24) s.sync = true;
      if (!s.sync || d === null || (atTop && hint.n !== 0)) return y;
      if (Math.abs(d) > FAR) { s.sync = false; return y; }
      if (d > 0.5) return y + d + Math.min(item.bottom - item.top, 60) <= bottom ? y + d : y;
      // Higher than it was: a little of the space between the paragraphs goes.
      return d > -0.5 || !i ? y : y - Math.min(-d, spare(i));
    },
  };
}
