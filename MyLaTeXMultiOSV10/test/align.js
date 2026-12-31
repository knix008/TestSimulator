// Alignment, measured in the page. `alignmentProblems(selector)` lists what is out of line inside each
// shown element that matches `selector`:
//  - buttons on one row have the same top and height (a text field or a stepper on the row counts too);
//  - buttons stacked in one group (same parent) have the same left edge and width;
//  - the icon and the text of a button sit on its middle line;
//  - no button text is cut off, and no button is clipped by a box around it (a list that scrolls up and
//    down may hide rows, not columns);
//  - in a form (a dialog's rows, a panel's rows), the labels start at one left edge and the controls at
//    another, and each row's label sits on its control's middle line;
//  - in a bar (title bar, status bar), every item sits on the bar's middle line.
const BUTTONS = 'button, .button, [role="button"], [role="tab"], select';
const FIELDS = 'input[type="text"], input[type="search"], input[type="number"], input[type="password"], input:not([type]), .stepper, .search-box, .range-stepper, .pdf-page-box';
// Rows of a form: [row, label, control].
const ROWS = [['.row', '.row-label', '.row-control'], ['.insp-row', '.insp-label', '.insp-control'], ['.print-row', '.print-label', '.print-control']];

export function alignmentProblems(selector, { bars = [], doc = document } = {}) {
  const out = [];
  // Another page (the guide's window in a frame) is measured with its own styles.
  const getComputedStyle = (el) => doc.defaultView.getComputedStyle(el);
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    }
    return true;
  };
  // (What the page calls it says more to a reader of the results than its words in one of the languages.)
  const tag = (el) => { const d = Object.entries(el.dataset).find(([k, v]) => v && k !== 'tone'); return d ? `${d[0]}=${d[1]}` : ''; };
  const name = (el) => String(tag(el) || el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.getAttribute('class') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 30);
  const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;
  const mid = (r) => (r.top + r.bottom) / 2;
  // A button inside a framed control (a stepper's −/+, a segment) stands on the row as that control's frame.
  const frameOf = (b) => b.closest('.stepper, .menu-size, .segmented, .split-button, .range-stepper, .speed-presets, .pdf-page-box') ?? b;
  const inner = (b) => Boolean(b.parentElement?.closest('.tab, [role="tab"], .ptab, .menu-item, .start-tile, .template-tile'));
  // A row of a list scrolled out of sight is not drawn, so it is level with nothing.
  const scrolledAway = (b) => {
    const r = b.getBoundingClientRect();
    for (let e = b.parentElement; e && e !== doc.body && e !== doc.documentElement; e = e.parentElement) {
      if (!/auto|scroll/.test(getComputedStyle(e).overflowY) || e.scrollHeight <= e.clientHeight + 1) continue;
      const c = e.getBoundingClientRect();
      if (r.top >= c.bottom - 1 || r.bottom <= c.top + 1) return true;
    }
    return false;
  };
  for (const root of doc.querySelectorAll(selector)) {
    if (!shown(root)) continue;
    const where = root.id ? `#${root.id}` : root.dataset.dialog ?? String(root.className).split(' ')[0];
    const buttons = [...root.querySelectorAll(BUTTONS)].filter(shown)
      // The window's own buttons stand alone; tiles of a picture grid are drawn as pictures.
      .filter((b) => !b.classList.contains('window-button') && !b.closest('.window-controls'));
    const fields = [...root.querySelectorAll(FIELDS)].filter(shown).filter((f) => !(f.tagName === 'INPUT' && f.closest('.search-box, .stepper, .menu-size, .pdf-page-box')));
    for (const f of fields.filter((x) => !scrolledAway(x))) {
      const r = f.getBoundingClientRect();
      for (const b of buttons.filter((x) => !scrolledAway(x) && x.closest('[data-align-column]') === f.closest('[data-align-column]'))) {
        const frame = frameOf(b);
        const q = frame.getBoundingClientRect();
        if (Math.abs(mid(r) - mid(q)) < Math.min(r.height, q.height) / 2 && !frame.contains(f) && !f.contains(frame) && (!near(r.top, q.top) || !near(r.height, q.height))) {
          out.push(`${where}: field "${(f.getAttribute('aria-label') || f.placeholder || f.dataset.f || f.className).slice(0, 24)}" ${Math.round(r.top)}+${Math.round(r.height)} and "${name(b)}" ${Math.round(q.top)}+${Math.round(q.height)} share a row but are not level`);
        }
      }
    }
    const box = new Map(buttons.map((b) => [b, b.getBoundingClientRect()]));
    const away = new Set(buttons.filter(scrolledAway));
    const rowBox = new Map(buttons.map((b) => [b, frameOf(b).getBoundingClientRect()]));
    for (let i = 0; i < buttons.length; i += 1) {
      for (let j = i + 1; j < buttons.length; j += 1) {
        if (frameOf(buttons[i]) === frameOf(buttons[j]) && frameOf(buttons[i]) !== buttons[i]) continue;
        if (buttons[i].contains(buttons[j]) || buttons[j].contains(buttons[i])) continue;
        // A button inside another control (a tab's close button) is a part of it, not a peer on the row.
        if (inner(buttons[i]) || inner(buttons[j])) continue;
        if (away.has(buttons[i]) || away.has(buttons[j])) continue;
        // A list of kinds beside its contents (data-align-column) is a column of its own: its rows are not theirs.
        if (buttons[i].closest('[data-align-column]') !== buttons[j].closest('[data-align-column]')) continue;
        const a = rowBox.get(buttons[i]);
        const b = rowBox.get(buttons[j]);
        if (Math.abs(mid(a) - mid(b)) >= Math.min(a.height, b.height) / 2) continue;
        if (!near(a.top, b.top) || !near(a.height, b.height)) out.push(`${where}: "${name(buttons[i])}" ${Math.round(a.top)}+${Math.round(a.height)} and "${name(buttons[j])}" ${Math.round(b.top)}+${Math.round(b.height)} share a row but are not level`);
      }
    }
    const byParent = new Map();
    for (const b of buttons) { const list = byParent.get(b.parentElement) ?? []; list.push(b); byParent.set(b.parentElement, list); }
    for (const list of byParent.values()) {
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          const a = box.get(list[i]);
          const b = box.get(list[j]);
          const stacked = (a.bottom <= b.top + 1 || b.bottom <= a.top + 1) && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4;
          // (The text strip's style list has a row to itself, as wide as the font and size above it together.)
          if (stacked && list[i].parentElement.matches('.menu-look') && near(a.left, b.left)) continue;
          if (stacked && (!near(a.left, b.left) || !near(a.width, b.width))) out.push(`${where}: "${name(list[i])}" and "${name(list[j])}" are stacked but not lined up (${Math.round(a.left)}/${Math.round(a.width)} vs ${Math.round(b.left)}/${Math.round(b.width)})`);
        }
      }
    }
    for (const b of buttons) {
      const r = box.get(b);
      // Cut off: wider than the button, unless the text that does not fit ends in … on purpose (its tooltip has it all).
      const ellipsis = [...b.querySelectorAll('*')].some((c) => { const cs = getComputedStyle(c); return cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none' && cs.webkitLineClamp; });
      if (b.tagName !== 'SELECT' && b.scrollWidth > b.clientWidth + 1 && !(ellipsis && b.title)) out.push(`${where}: "${name(b)}" is cut off`);
      for (let e = b.parentElement; e && e !== doc.body && e !== doc.documentElement; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const c = e.getBoundingClientRect();
        const scrollsY = /auto|scroll/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 1;
        const scrollsX = /auto|scroll/.test(cs.overflowX) && e.scrollWidth > e.clientWidth + 1;
        if ((!scrollsX && (r.left < c.left - 1.5 || r.right > c.right + 1.5)) || (!scrollsY && (r.top < c.top - 1.5 || r.bottom > c.bottom + 1.5))) { out.push(`${where}: "${name(b)}" is clipped by ${e.id || String(e.className).split(' ')[0] || e.tagName}`); break; }
        if (scrollsY || scrollsX) break;
      }
      // The icon and the label on the button's middle line (a button that wraps on purpose, as a tile, has its parts stacked).
      const parts = [...b.children].filter((p) => ['svg', 'SPAN', 'IMG', 'B'].includes(p.tagName) && shown(p));
      const stackedParts = getComputedStyle(b).flexDirection === 'column';
      if (!stackedParts && getComputedStyle(b).display.includes('flex')) {
        for (const p of parts) {
          const q = p.getBoundingClientRect();
          if (!near(mid(q), mid(r), 2)) out.push(`${where}: in "${name(b)}" the ${p.tagName.toLowerCase()} is ${Math.round(mid(q) - mid(r))} px off the middle`);
        }
      }
      for (const p of parts) if (p.tagName === 'SPAN' && p.scrollWidth > p.clientWidth + 1 && getComputedStyle(p).textOverflow !== 'ellipsis') out.push(`${where}: "${name(b)}" text is cut off`);
    }
    // Forms: labels at one left edge, controls at another, the label on its control's middle line.
    for (const [rowSel, labelSel, controlSel] of ROWS) {
      const groups = new Map();
      for (const row of root.querySelectorAll(rowSel)) {
        if (!shown(row)) continue;
        const label = [...row.children].find((c) => c.matches(labelSel));
        const control = [...row.children].find((c) => c.matches(controlSel));
        if (!label || !control || !shown(label) || !shown(control)) continue;
        const l = label.getBoundingClientRect();
        // Where the control starts: its first drawn part (a swatch or a switch pushed to the right counts).
        const c = ([...control.children].find((x) => shown(x)) ?? control).getBoundingClientRect();
        for (const s of label.querySelectorAll('span')) if (shown(s) && s.scrollWidth > s.clientWidth + 1) out.push(`${where}: the label "${name(label)}" is cut off`);
        // The label's text, not its box (which spans the row's height): the line of its first text.
        const text = [...label.querySelectorAll('span, svg')].filter(shown).map((x) => x.getBoundingClientRect());
        const textMid = text.length ? (Math.min(...text.map((x) => x.top)) + Math.max(...text.map((x) => x.bottom))) / 2 : mid(l);
        const oneLine = text.length && Math.max(...text.map((x) => x.height)) < 24;
        const controlMain = [...control.children].find((x) => shown(x))?.getBoundingClientRect() ?? c;
        if (oneLine && c.height < 44 && !near(textMid, mid(controlMain), 3)) out.push(`${where}: the label "${name(label)}" is ${Math.round(textMid - mid(controlMain))} px off its control's middle`);
        // (A form in columns: each of its columns by itself.)
        const rows = row.parentElement;
        const box = rows.getBoundingClientRect();
        const columns = rows.classList.contains('form-columns') ? Number(getComputedStyle(rows).getPropertyValue('--form-columns')) || 1 : 1;
        const key = `${[...root.querySelectorAll(rowSel)].findIndex((x) => x.parentElement === rows)}:${Math.round(((row.getBoundingClientRect().left - box.left) / box.width) * columns)}`;
        const list = groups.get(key) ?? [];
        list.push({ l: l.left, c: c.left, wide: c.left - l.left < 8 });
        groups.set(key, list);
      }
      for (const list of groups.values()) {
        const rows = list.filter((x) => !x.wide);
        if (rows.length < 2) continue;
        const ls = rows.map((x) => x.l);
        const cs = rows.map((x) => x.c);
        if (Math.max(...ls) - Math.min(...ls) > 1.5) out.push(`${where}: labels start at ${[...new Set(ls.map(Math.round))].join(', ')} px`);
        if (Math.max(...cs) - Math.min(...cs) > 1.5) out.push(`${where}: controls start at ${[...new Set(cs.map(Math.round))].join(', ')} px`);
      }
    }
  }
  // Bars: every item of a title bar or status bar on the bar's middle line.
  for (const sel of bars) {
    for (const bar of doc.querySelectorAll(sel)) {
      if (!shown(bar)) continue;
      const b = bar.getBoundingClientRect();
      const items = [...bar.querySelectorAll('button, img, svg, span, select, input, .status-item, kbd')]
        .filter(shown).filter((el) => !el.closest('svg') || el.tagName === 'svg')
        // The text inside a button is the button's (measured above); a bar item is what stands on the bar.
        .filter((el) => el.tagName === 'BUTTON' || !el.parentElement.closest('button'))
        .filter((el) => el.getBoundingClientRect().height < b.height + 0.5);
      for (const el of items) {
        const r = el.getBoundingClientRect();
        if (!near(mid(r), mid(b), 2)) out.push(`${sel}: "${name(el)}" (${el.tagName.toLowerCase()}) is ${Math.round(mid(r) - mid(b))} px off the bar's middle`);
      }
    }
  }
  return [...new Set(out)];
}
