// Runs inside a popup document; returns a list of alignment problems (empty = aligned).
//  - label | control rows: in each column of rows (rows of the same left edge and width —
//    a page may set its rows in two columns), every control starts on one vertical line,
//    and fields that fill their row (text, select, dates) end on one line;
//  - each row: label and control share a vertical centre (unless the row stacks them);
//  - buttons in one bar (footer, toolbars inside the popup): same height and top;
//  - inside every button: icon and text share a vertical centre;
//  - tabs: one row, same height.
export const ALIGN_CHECK = `(() => {
  const out = [];
  const visible = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  const box = (e) => e.getBoundingClientRect();
  const mid = (r) => r.top + r.height / 2;
  const name = (e) => (e.title || e.textContent || e.className || e.tagName).trim().replace(/\\s+/g, ' ').slice(0, 28);
  for (const body of document.querySelectorAll('.popup-body')) {
    const rows = [...body.querySelectorAll('.row:not(.col-row):not(.recent-row)')].filter((r) => visible(r) && r.querySelector(':scope > .row-label') && r.querySelector(':scope > .row-control > *'));
    const columns = new Map();
    for (const row of rows) {
      const rb = box(row);
      const key = Math.round(rb.left) + '|' + Math.round(rb.width);
      if (!columns.has(key)) columns.set(key, { starts: new Map(), ends: new Map() });
      const { starts, ends } = columns.get(key);
      const control = row.querySelector(':scope > .row-control');
      const first = [...control.children].find(visible);
      if (!first) continue;
      // A stacked row (label above its control, as in the print settings column) has no shared centre
      // and its control starts under the label, not on the column's control line.
      const stacked = getComputedStyle(row).flexDirection === 'column';
      const left = Math.round(box(first).left);
      if (!stacked) starts.set(left, [...(starts.get(left) ?? []), name(row)]);
      const fill = [...control.children].filter((c) => visible(c) && getComputedStyle(c).flexGrow !== '0');
      const last = [...control.children].filter(visible).at(-1);
      if (fill.includes(last)) { const right = Math.round(box(last).right); ends.set(right, [...(ends.get(right) ?? []), name(row)]); }
      const label = row.querySelector(':scope > .row-label > span') ?? row.querySelector(':scope > .row-label');
      const items = stacked ? [] : [...control.children].filter(visible).filter((c) => box(c).height < 60);
      for (const item of items) {
        const d = Math.abs(mid(box(label)) - mid(box(item)));
        if (d > 2.5) { out.push('row "' + name(row) + '": label and "' + name(item) + '" off centre by ' + d.toFixed(1) + 'px'); break; }
      }
    }
    for (const { starts, ends } of columns.values()) {
      if (starts.size > 1) out.push('controls start at ' + [...starts].map(([x, r]) => x + ' (' + r.slice(0, 2).join(', ') + ')').join(' | '));
      if (ends.size > 1) out.push('filled fields end at ' + [...ends].map(([x, r]) => x + ' (' + r.slice(0, 2).join(', ') + ')').join(' | '));
    }
  }
  const bars = new Set([...document.querySelectorAll('button.button, .button-row button, .popup-foot button')].filter(visible).map((b) => b.parentElement));
  for (const bar of bars) {
    const buttons = [...bar.children].filter((b) => b.matches('button, a.button') && visible(b));
    if (buttons.length < 2) continue;
    const lines = new Map();
    for (const b of buttons) { const k = Math.round(box(b).top / 4); lines.set(k, [...(lines.get(k) ?? []), b]); }
    for (const group of lines.values()) {
      const h = new Set(group.map((b) => Math.round(box(b).height)));
      const m = new Set(group.map((b) => Math.round(mid(box(b)))));
      if (h.size > 1 || [...m].some((v) => Math.abs(v - [...m][0]) > 1)) out.push('buttons "' + group.map(name).join('", "') + '" differ: heights ' + [...h].join('/') + ', centres ' + [...m].join('/'));
    }
  }
  for (const b of [...document.querySelectorAll('button')].filter(visible)) {
    const svg = b.querySelector(':scope > svg, :scope > .icon');
    const text = [...b.childNodes].find((n) => (n.nodeType === 3 && n.textContent.trim()) || (n.nodeType === 1 && n.tagName === 'SPAN' && n.textContent.trim() && !n.querySelector('svg')));
    if (!svg || !text) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    const t = range.getBoundingClientRect();
    if (!t.height) continue;
    const d = Math.abs(mid(box(svg)) - mid(t));
    if (d > 2.5) out.push('button "' + name(b) + '": icon off the text centre by ' + d.toFixed(1) + 'px');
  }
  const tabs = [...document.querySelectorAll('.tabs .tab')].filter(visible);
  if (new Set(tabs.map((t) => Math.round(box(t).top))).size > 1) out.push('tabs wrap onto more than one row');
  return out;
})()`;

// Runs in any document (the main window or a popup); returns alignment problems (empty = aligned).
// Controls side by side on one line (buttons, chips, selects, text fields, switches, split buttons)
// share a vertical centre; neighbouring buttons on a line have the same height (unless one is a
// small inline icon button inside a field); inside every button the icon and the text share a
// vertical centre. Neighbours: the same flex row, next to each other, at most 48px apart.
export const LINE_CHECK = `(() => {
  const out = [];
  const seen = new Set();
  const visible = (e) => { if (!e.getClientRects().length) return false; const s = getComputedStyle(e); if (s.visibility === 'hidden' || Number(s.opacity) === 0) return false; const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
  const box = (e) => e.getBoundingClientRect();
  const mid = (r) => r.top + r.height / 2;
  const where = (e) => { const parts = []; for (let n = e; n && n !== document.body && parts.length < 3; n = n.parentElement) { const c = n.id ? '#' + n.id : n.classList[0] ? '.' + n.classList[0] : ''; if (c) parts.unshift(c); } return parts.join(' '); };
  const name = (e) => ((e.title || e.getAttribute('aria-label') || e.textContent || e.value || e.className || e.tagName) + '').trim().replace(/\s+/g, ' ').slice(0, 24);
  const CONTROL = 'button, select, input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]), textarea:not([rows]), a.button, .chip, [role=button], .split-button, .dd-select, .stepper, label.switch, .toggle';
  // The unit that sits on the line: a control inside a split button or stepper is measured as the whole.
  const unit = (e) => e.closest('.split-button, .stepper, .dd, .segmented') ?? e;
  const units = [...new Set([...document.querySelectorAll(CONTROL)].filter(visible).map(unit))].filter((e) => visible(e) && box(e).height < 56 && !e.closest('.canvas-svg, svg, .popup-menu, .tooltip, .toast, .cm-editor'));
  // The flex row that holds a unit: its nearest ancestor laid out in a row.
  const rowOf = (e) => { for (let n = e.parentElement; n && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n); if ((s.display.includes('flex') && !s.flexDirection.startsWith('column')) || s.display.includes('grid')) return n; if (s.display.includes('flex')) return null; } return null; };
  const rows = new Map();
  for (const u of units) { const r = rowOf(u); if (!r) continue; if (!rows.has(r)) rows.set(r, []); rows.get(r).push(u); }
  // Units of one row, but also of the nested groups in one bar (toolbar groups, card headers): their row's row.
  const bars = new Map();
  for (const [row, list] of rows) {
    let bar = row;
    for (let n = row.parentElement, i = 0; n && n !== document.body && i < 3; n = n.parentElement, i++) { const s = getComputedStyle(n); if (s.display.includes('flex') && !s.flexDirection.startsWith('column') && Math.abs(box(n).height - box(row).height) < 24) bar = n; else break; }
    if (!bars.has(bar)) bars.set(bar, []);
    bars.get(bar).push(...list);
  }
  for (const [bar, list] of bars) {
    const sorted = [...new Set(list)].sort((a, b) => box(a).left - box(b).left);
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i], b = sorted[j], ra = box(a), rb = box(b);
        if (rb.left - ra.right > 48) break;
        if (a.contains(b) || b.contains(a)) continue;
        const overlap = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (overlap < Math.min(ra.height, rb.height) * 0.5) continue;
        const d = Math.abs(mid(ra) - mid(rb));
        const key = where(bar) + ' ' + name(a) + '|' + name(b);
        if (d > 1.5 && !seen.has(key)) { seen.add(key); out.push(where(bar) + ': "' + name(a) + '" and "' + name(b) + '" off centre by ' + d.toFixed(1) + 'px'); }
        const buttons = a.matches('button, a.button, .split-button, .segmented') && b.matches('button, a.button, .split-button, .segmented');
        const dh = Math.abs(ra.height - rb.height);
        // A panel's fold button is toolbar-sized everywhere (the rule of the window chrome): only its centre counts.
        const fold = a.matches('.panel-fold') || b.matches('.panel-fold');
        if (buttons && !fold && dh > 1.5 && !seen.has(key + 'h')) { seen.add(key + 'h'); out.push(where(bar) + ': buttons "' + name(a) + '" ' + Math.round(ra.height) + 'px and "' + name(b) + '" ' + Math.round(rb.height) + 'px high'); }
        break;
      }
    }
  }
  for (const b of [...document.querySelectorAll('button, a.button, .chip')].filter(visible)) {
    const svg = b.querySelector(':scope > svg, :scope > .icon, :scope > span > svg:only-child');
    const text = [...b.childNodes].find((n) => (n.nodeType === 3 && n.textContent.trim()) || (n.nodeType === 1 && n.tagName === 'SPAN' && n.textContent.trim() && !n.querySelector('svg')));
    if (!svg || !text) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    const t = range.getBoundingClientRect();
    if (!t.height) continue;
    const d = Math.abs(mid(box(svg)) - mid(t));
    if (d > 2) out.push(where(b) + ': icon and text of "' + name(b) + '" off by ' + d.toFixed(1) + 'px');
  }
  return out;
})()`;
