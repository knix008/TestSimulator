// Selecting text on the pages of a PDF with the mouse. The letters lie over the picture of the page one
// run at a time, with empty space between them, where the browser's own selection starts nothing or jumps;
// here a press anywhere takes the nearest letter, a drag follows the pointer from page to page and scrolls
// at the edges, a double click takes the word and a third click the line.

/** How much more a step away from a line counts than a step along it. */
const ACROSS = 30;
const WORD = /[\p{L}\p{N}\p{M}_'’-]/u;

/** The spans of the page's text layer with their boxes on the screen. */
function runsOn(pageNode) {
  return [...pageNode.querySelectorAll('.pdf-text > span')].filter((s) => s.firstChild?.length).map((span) => ({ span, r: span.getBoundingClientRect() }));
}

/** The place in a run's text nearest to a point: 0 … length. */
function offsetIn(span, x, y) {
  const node = span.firstChild;
  const down = getComputedStyle(span).writingMode.startsWith('vertical');
  const range = document.createRange();
  const middle = (k) => { range.setStart(node, k); range.setEnd(node, k + 1); const r = range.getBoundingClientRect(); return down ? (r.top + r.bottom) / 2 : (r.left + r.right) / 2; };
  const at = down ? y : x;
  let lo = 0; let hi = node.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (middle(mid) < at) lo = mid + 1; else hi = mid; }
  return lo;
}

/** The page under (or nearest to) a height on the screen that has its text layer. */
function pageNear(e, x, y) {
  let best = null; let far = Infinity;
  for (const node of e.pagesEl.children) {
    if (node.hidden) continue;
    const r = node.getBoundingClientRect();
    const d = Math.hypot(Math.max(0, r.left - x, x - r.right), Math.max(0, r.top - y, y - r.bottom));
    if (d < far) { far = d; best = node; }
    if (!d) break;
  }
  return best;
}

/** { node, offset, gap } of the letter nearest to a point; `gap` is how far off it is in pixels. */
export function letterAt(e, x, y) {
  const page = pageNear(e, x, y);
  if (!page) return null;
  let best = null; let score = Infinity;
  for (const one of runsOn(page)) {
    const { r } = one;
    const dx = Math.max(0, r.left - x, x - r.right); const dy = Math.max(0, r.top - y, y - r.bottom);
    const s = dx * dx + (ACROSS * dy) ** 2;
    if (s < score) { score = s; best = { ...one, gap: Math.hypot(dx, dy) }; }
  }
  return best && { node: best.span.firstChild, offset: offsetIn(best.span, x, y), gap: best.gap };
}

/** Wires the mouse to the editor's pages. `wants()` says whether the tool in hand selects text. */
export function textSelection(e, { wants, done }) {
  const scroll = e.scroll;
  scroll.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || !wants() || !event.target.closest?.('.pdf-page') || event.target.closest('.pdf-field, .pdf-text-box, .pdf-text-edit, button, input, textarea, select')) return;
    event.preventDefault();
    scroll.focus({ preventScroll: true });
    const sel = getSelection();
    const start = letterAt(e, event.clientX, event.clientY);
    if (!start) { sel.removeAllRanges(); return; }
    if (event.detail === 2 && start.gap < 4) {
      const s = start.node.data;
      let a = Math.min(start.offset, s.length - 1); let b = a;
      if (!WORD.test(s[a]) && a > 0 && WORD.test(s[a - 1])) { a -= 1; b = a; }
      while (a > 0 && WORD.test(s[a - 1])) a -= 1;
      while (b < s.length && WORD.test(s[b])) b += 1;
      sel.setBaseAndExtent(start.node, a, start.node, Math.max(b, a + 1));
      done();
      return;
    }
    if (event.detail > 2 && start.gap < 4) { sel.setBaseAndExtent(start.node, 0, start.node, start.node.length); done(); return; }
    const kept = event.shiftKey && sel.rangeCount && e.pagesEl.contains(sel.anchorNode) ? { node: sel.anchorNode, offset: sel.anchorOffset } : null;
    const from = kept ?? start;
    const pull = (x, y) => { const to = letterAt(e, x, y); if (to && from.node.isConnected) sel.setBaseAndExtent(from.node, from.offset, to.node, to.offset); };
    if (kept) pull(event.clientX, event.clientY); else sel.removeAllRanges();
    let last = [event.clientX, event.clientY]; let moved = Boolean(kept); let timer = 0;
    // Past the edge of the view the pages roll on, the faster the farther.
    const roll = () => {
      const r = scroll.getBoundingClientRect();
      const over = last[1] < r.top ? last[1] - r.top : last[1] > r.bottom ? last[1] - r.bottom : 0;
      if (over) { scroll.scrollTop += Math.sign(over) * Math.min(40, 4 + Math.abs(over) / 4); pull(last[0], last[1]); }
    };
    const move = (ev) => {
      last = [ev.clientX, ev.clientY];
      if (!moved && Math.hypot(ev.clientX - event.clientX, ev.clientY - event.clientY) < 3) return;
      moved = true;
      timer ||= setInterval(roll, 40);
      pull(ev.clientX, ev.clientY);
    };
    const up = () => {
      clearInterval(timer);
      removeEventListener('mousemove', move, true);
      removeEventListener('mouseup', up, true);
      if (moved) done();
    };
    addEventListener('mousemove', move, true);
    addEventListener('mouseup', up, true);
  });
}
