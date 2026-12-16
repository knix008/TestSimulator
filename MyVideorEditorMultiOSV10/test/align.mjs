// Button alignment, measured in the page: `alignmentProblems(selector)` runs inside the page (pass its
// source to Page.eval) and lists what is out of line inside each element matching `selector`:
//  - buttons on one row must have the same top and height (horizontal alignment);
//  - buttons stacked in one group (same parent) must have the same left edge and width (vertical);
//  - the icon and the text of a button sit on its middle line;
//  - no button text is cut off, and no button is clipped by a box around it (a list that scrolls
//    up and down may hide rows, not columns);
//  - in a form, the controls of the rows start at one left edge.
export function alignmentProblems(selector) {
  const out = [];
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    }
    return true;
  };
  const name = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.dataset.action || el.className || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 28);
  const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;
  // A box that scrolls (a list of pictures in a panel) moves its buttons past the things outside it: where
  // they meet depends on how far it is scrolled, so they are on no row together (inside one box they still are).
  const scrollers = new Map();
  const scrollerOf = (el) => {
    if (!scrollers.has(el)) {
      let found = null;
      for (let e = el.parentElement; e && e !== document.body && !found; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (/auto|scroll/.test(cs.overflowY) && e.scrollHeight > e.clientHeight) found = e;
      }
      scrollers.set(el, found);
    }
    return scrollers.get(el);
  };
  const apart = (a, b) => scrollerOf(a) !== scrollerOf(b);
  for (const root of document.querySelectorAll(selector)) {
    if (!shown(root)) continue;
    const where = root.dataset.popup ? `popup ${root.dataset.popup}` : root.id || root.className;
    const buttons = [...root.querySelectorAll('button, .button, [role="button"], [role="tab"], select')]
      .filter(shown)
      // The title row's close button stands alone; hidden file pickers and the like are not drawn.
      .filter((b) => !b.classList.contains('window-button'));
    // Text boxes standing on a row with buttons must be as tall as they are (a search field's or a stepper's frame counts).
    // A button inside a framed control (a stepper's −/+, a segment, a session tab, the tab row's < > + group) stands on the
    // row as that control's frame.
    const frameOf = (b) => b.closest('.stepper, .segmented, .tab-nav, .session-tab, .tab, .viewer-find, .viewer-zoom') ?? b;
    const fields = [...root.querySelectorAll('input[type="text"], input[type="search"], input[type="password"], input:not([type]), .search-box, .viewer-find, .stepper')]
      .filter(shown).filter((f) => !(f.tagName === 'INPUT' && f.closest('.search-box, .viewer-find, .stepper')));
    for (const f of fields) {
      const r = f.getBoundingClientRect();
      for (const b of buttons) {
        const frame = frameOf(b);
        const q = frame.getBoundingClientRect();
        if (apart(f, b)) continue;
        if (Math.abs((r.top + r.bottom) / 2 - (q.top + q.bottom) / 2) < Math.min(r.height, q.height) / 2 && !frame.contains(f) && !f.contains(frame) && (!near(r.top, q.top) || !near(r.height, q.height))) {
          out.push(`${where}: the field "${(f.getAttribute('aria-label') || f.placeholder || f.className).slice(0, 24)}" ${Math.round(r.top)}+${Math.round(r.height)} and "${name(b)}" ${Math.round(q.top)}+${Math.round(q.height)} are on one row but not level`);
        }
      }
    }
    const box = new Map(buttons.map((b) => [b, b.getBoundingClientRect()]));
    // A corner button (placed absolutely, as on the audio cards) is not one of a row or a column of peers.
    const absolute = new Set(buttons.filter((b) => getComputedStyle(b).position === 'absolute'));
    const placed = (b) => absolute.has(b);
    const rowBox = new Map(buttons.map((b) => [b, frameOf(b).getBoundingClientRect()]));
    // Rows: buttons whose middles are within each other's height.
    for (let i = 0; i < buttons.length; i += 1) {
      for (let j = i + 1; j < buttons.length; j += 1) {
        // The parts of one framed control are not peers of each other.
        if (frameOf(buttons[i]) === frameOf(buttons[j]) && frameOf(buttons[i]) !== buttons[i]) continue;
        if (placed(buttons[i]) || placed(buttons[j])) continue;
        const a = rowBox.get(buttons[i]);
        const b = rowBox.get(buttons[j]);
        const sameRow = Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) < Math.min(a.height, b.height) / 2;
        if (!sameRow || apart(buttons[i], buttons[j])) continue;
        // Buttons inside one another's container of a different kind (a chip inside a row) are not peers.
        if (buttons[i].contains(buttons[j]) || buttons[j].contains(buttons[i])) continue;
        if (!near(a.top, b.top) || !near(a.height, b.height)) out.push(`${where}: "${name(buttons[i])}" ${Math.round(a.top)}+${Math.round(a.height)} and "${name(buttons[j])}" ${Math.round(b.top)}+${Math.round(b.height)} are on one row but not level`);
      }
    }
    // Columns: siblings that stack.
    const byParent = new Map();
    for (const b of buttons) { const list = byParent.get(b.parentElement) ?? []; list.push(b); byParent.set(b.parentElement, list); }
    for (const list of byParent.values()) {
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          if (placed(list[i]) || placed(list[j])) continue;
          const a = box.get(list[i]);
          const b = box.get(list[j]);
          // Stacked: one above the other and sharing some width (tiles of a grid in other columns are not).
          const stacked = (a.bottom <= b.top + 1 || b.bottom <= a.top + 1) && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4;
          if (stacked && (!near(a.left, b.left) || !near(a.width, b.width))) out.push(`${where}: "${name(list[i])}" and "${name(list[j])}" are stacked but not lined up (${Math.round(a.left)}/${Math.round(a.width)} vs ${Math.round(b.left)}/${Math.round(b.width)})`);
        }
      }
    }
    for (const b of buttons) {
      const r = box.get(b);
      const mid = (r.top + r.bottom) / 2;
      // A mark drawn beside the button on purpose (the bar of the open icon on the right rail) is not its text.
      const beside = Math.max(0, -parseFloat(getComputedStyle(b, '::before').right) || 0);
      if (b.scrollWidth > b.clientWidth + beside + 1) out.push(`${where}: "${name(b)}" is cut off`);
      // Not hidden, wholly or in part, by a scrolling or clipping box around it.
      // A tab strip scrolls sideways on purpose (its ‹ › show the rest).
      if (!b.closest('.tab-strip')) for (let e = b.parentElement; e && e !== document.body; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const c = e.getBoundingClientRect();
        const scrolls = /auto|scroll/.test(cs.overflowY) && e.scrollHeight > e.clientHeight;
        if (r.left < c.left - 0.5 || r.right > c.right + 0.5 || (!scrolls && (r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5))) { out.push(`${where}: "${name(b)}" is clipped by ${e.id || e.className || e.tagName}`); break; }
        // A list that scrolls shows the rest when scrolled: the boxes around it do not hide it.
        if (scrolls) break;
      }
      // A button laid out top to bottom (an icon over its label) has its parts on its middle column instead.
      const column = getComputedStyle(b).flexDirection.startsWith('column') || getComputedStyle(b).gridAutoFlow === 'row' && getComputedStyle(b).display.includes('grid') && b.querySelectorAll(':scope > *').length > 1 && b.querySelector(':scope > svg, :scope > .icon') && (() => { const k = [...b.children].map((c) => c.getBoundingClientRect()); return k.length > 1 && k[1].top >= k[0].bottom - 1; })();
      const centre = (r.left + r.right) / 2;
      for (const part of b.querySelectorAll(':scope > svg, :scope > span, :scope > img, :scope > .icon, :scope > span > svg')) {
        // A corner badge (placed absolutely: in use, missing, the file type) is not part of the label.
        if (!shown(part) || getComputedStyle(part).position === 'absolute' || (part.parentElement !== b && getComputedStyle(part.parentElement).position === 'absolute')) continue;
        const p = part.getBoundingClientRect();
        if (column) {
          if (!near((p.left + p.right) / 2, centre, 2)) out.push(`${where}: in "${name(b)}" the ${part.tagName.toLowerCase()} is ${Math.round((p.left + p.right) / 2 - centre)} px off the centre`);
        } else if (!near((p.top + p.bottom) / 2, mid, 2)) out.push(`${where}: in "${name(b)}" the ${part.tagName.toLowerCase()} is ${Math.round((p.top + p.bottom) / 2 - mid)} px off the middle`);
        if (part.tagName === 'SPAN' && !part.matches('.tab-name') && part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).overflow !== 'visible') out.push(`${where}: "${name(b)}" text is cut off`);
      }
    }
    // Any text cut off by its box ("…" or hidden overflow), not only on buttons. Clip names on the timeline
    // are as long as their clip, and a long document or clip name in a tab or a title row may shorten.
    const mayShorten = '.tl-lane, .tl-lane *, .tab-name, .ins-head b, .app-brand-project-name, select, option, input, textarea';
    for (const e of root.querySelectorAll('*')) {
      if (!e.childNodes.length || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      if (e.matches(mayShorten) || !shown(e)) continue;
      const cs = getComputedStyle(e);
      if (cs.overflowX === 'visible' || /auto|scroll/.test(cs.overflowX)) continue;
      if (e.scrollWidth > e.clientWidth + 1 || (cs.webkitLineClamp !== 'none' && e.scrollHeight > e.clientHeight + 1)) out.push(`${where}: the text "${e.textContent.trim().slice(0, 28)}" is cut off`);
    }
    // Forms: the controls of the field rows start at one left edge.
    const lefts = [...root.querySelectorAll('.row > .row-control')].filter(shown).map((c) => ({ c, left: c.getBoundingClientRect().left }));
    const groups = new Map();
    for (const { c, left } of lefts) {
      const key = c.closest('.popup-body, .card, .section') ?? root;
      const list = groups.get(key) ?? [];
      list.push(left);
      groups.set(key, list);
    }
    for (const list of groups.values()) if (list.length > 1 && Math.max(...list) - Math.min(...list) > 1.5) out.push(`${where}: form controls start at ${[...new Set(list.map(Math.round))].join(', ')} px`);
  }
  return out;
}
