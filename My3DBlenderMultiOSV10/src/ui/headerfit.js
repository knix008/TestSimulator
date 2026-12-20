// Headers are never cut off: first their menus go into one, then what a menu can stand for goes, and what still has no room takes another line.
const STEPS = ['tight', 'tighter', 'tightest'];

/** Fits one header to its width. Whatever was done before is measured anew, so that it may run any number of times. */
export function fitHeader(hdr) {
  if (!hdr.isConnected || !hdr.clientWidth) return;
  const boxes = [hdr, ...hdr.querySelectorAll('.scroll, .clip-head')];
  const over = () => boxes.some((x) => x.scrollWidth > x.clientWidth);
  hdr.classList.remove('wrapped', ...STEPS);
  if (hdr.querySelector('.hdr-short')) for (const step of STEPS) if (over()) hdr.classList.add(step);
  if (over()) hdr.classList.add('wrapped');
}
/** Keeps a header fitted, whatever is put into it and however wide its area becomes. Returns what ends it. */
export function watchHeader(hdr) {
  const sized = new ResizeObserver(() => fitHeader(hdr));
  // Fields that redraw what is inside them (the frame, while playing) change nothing here.
  const filled = new MutationObserver((list) => { if (list.some((m) => m.target === hdr || m.target.matches('.scroll, .clip-head'))) fitHeader(hdr); });
  sized.observe(hdr);
  filled.observe(hdr, { childList: true, subtree: true });
  return () => { sized.disconnect(); filled.disconnect(); };
}
