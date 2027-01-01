// Lines measured by the letters (--em, editor.css) are as tall as their letters, whatever the fonts. A
// browser sets every run's line round its own font's middle, so two fonts of one size (or a raised run)
// in a line make it a little taller than either. Where the paragraph's own line is as tall as a run's,
// the run therefore adds none of its own: it is marked data-even (a mark of the screen, never saved).

export const EVEN = 'data-even';
const RUNS = '[style*="--run-line"], span[style*="font-size"], span[style*="vertical-align"], font[size]';
const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, pre, td, th, blockquote, dt, dd, figcaption';
const known = new WeakMap();

/** Marks the runs in `root` whose paragraph's line is tall enough for them. */
export function evenRuns(root) {
  const runs = root.querySelectorAll(RUNS);
  if (!runs.length) return;
  const blocks = new Map();
  const todo = [];
  for (const el of runs) {
    const block = el.closest(BLOCKS);
    if (!block) continue;
    const key = `${el.getAttribute('style')}|${el.parentElement.getAttribute('style')}|${block.className}|${block.getAttribute('style')}`;
    const was = known.get(el);
    if (was?.key === key && was.even === el.hasAttribute(EVEN)) continue;
    todo.push([el, block, key]);
  }
  if (!todo.length) return;
  // (Measured before anything is written.)
  const found = todo.map(([el, block]) => {
    if (!blocks.has(block)) { const cs = getComputedStyle(block); blocks.set(block, { em: /\d/.test(cs.getPropertyValue('--em')), size: parseFloat(cs.fontSize) }); }
    const b = blocks.get(block);
    return b.em && parseFloat(getComputedStyle(el).fontSize) <= b.size + 0.05;
  });
  todo.forEach(([el, , key], i) => { known.set(el, { key, even: found[i] }); el.toggleAttribute(EVEN, found[i]); });
}
