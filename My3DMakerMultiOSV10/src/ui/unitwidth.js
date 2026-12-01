// Unit columns of the number inputs: as wide as the longest unit shown in each panel (not a fixed 64 px),
// so values, units and the + buttons still line up from row to row while the units take little room.
// The width goes to the panel as --unit-w (styles-sim.css); it follows every change of the panel's content.

const PANELS = '#right-panel, #left-panel, .data-tab, .study-tab';

/** Sets --unit-w on each visible panel: the widest unit text (with its padding), 0 when none has a unit. */
export function fitUnitWidths(doc = document) {
  const range = doc.createRange();
  for (const box of doc.querySelectorAll(PANELS)) {
    // A hidden panel cannot be measured: it keeps its last width until it shows again.
    if (!box.getClientRects().length) continue;
    let w = 0;
    let any = false;
    for (const u of box.querySelectorAll('.stepper .num-unit')) {
      if (!u.textContent) continue;
      any = true;
      // The text itself (scrollWidth never drops below the current width) plus the padding.
      range.selectNodeContents(u);
      const cs = getComputedStyle(u);
      w = Math.max(w, range.getBoundingClientRect().width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight));
    }
    const value = `${any ? Math.ceil(w) + 1 : 0}px`;
    if (box.style.getPropertyValue('--unit-w') !== value) box.style.setProperty('--unit-w', value);
  }
}

/** Keeps the unit widths fitted as panels are drawn, opened and switched (once per frame). */
export function watchUnitWidths(doc = document) {
  let queued = false;
  const run = () => { queued = false; fitUnitWidths(doc); };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(run); } };
  new MutationObserver(queue).observe(doc.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  doc.defaultView?.addEventListener('resize', queue);
  queue();
}
