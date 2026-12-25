// Finds words in what is already on the screen and marks them, without touching the page: the marks are
// ranges the style sheet colours (::highlight). One finder for each box.

export function createFinder(box) {
  const names = ['found', 'found-now'];
  let ranges = [];
  let at = -1;
  const show = () => {
    if (!globalThis.CSS?.highlights) return;
    for (const n of names) CSS.highlights.delete(n);
    if (!ranges.length) return;
    CSS.highlights.set(names[0], new Highlight(...ranges));
    if (ranges[at]) CSS.highlights.set(names[1], new Highlight(ranges[at]));
  };
  const reveal = () => (ranges[at]?.startContainer.parentElement)?.scrollIntoView({ block: 'nearest' });
  return {
    get count() { return ranges.length; },
    get at() { return at + 1; },
    /** Marks every place with these letters; keep: stay at the one that was chosen. */
    find(text, { keep = false } = {}) {
      const w = text.trim().toLowerCase();
      ranges = [];
      if (w) {
        const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n && ranges.length < 2000; n = walk.nextNode()) {
          const t = n.data.toLowerCase();
          if (!n.parentElement.getClientRects().length) continue;
          for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + w.length)) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + w.length); ranges.push(r); }
        }
      }
      at = ranges.length ? (keep ? Math.min(Math.max(at, 0), ranges.length - 1) : 0) : -1;
      show();
      if (!keep) reveal();
      return ranges.length;
    },
    step(way) { if (!ranges.length) return; at = (at + way + ranges.length) % ranges.length; show(); reveal(); },
  };
}
