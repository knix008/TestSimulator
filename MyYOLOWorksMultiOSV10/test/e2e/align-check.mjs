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

// Runs inside the main window; returns a list of alignment problems in the side and bottom panels:
//  - tabs: one row, same height and top; they stay put when the tab's content scrolls;
//  - parameter rows (label | slider | value, label | field, label | switch): every control starts on one
//    vertical line, values and fields end on one line, label and control share a vertical centre, and no
//    label is cut off;
//  - the switches of the "Show" grid: one line per column;
//  - class and result rows: numbers, badges, scores and sizes end on one line;
//  - key | value lists: values end on one line; Statistics charts: bars start on one line;
//  - buttons in one bar (the log panel's head, the class tools): same height and top.
export const PANEL_CHECK = `(() => {
  const out = [];
  const visible = (e) => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  const box = (e) => e.getBoundingClientRect();
  const mid = (r) => r.top + r.height / 2;
  const name = (e) => (e.title || e.textContent || e.className || e.tagName).trim().replace(/\\s+/g, ' ').slice(0, 28);
  const spread = (values) => values.length ? Math.max(...values) - Math.min(...values) : 0;
  const same = (where, what, els, edge) => {
    const list = els.filter(visible);
    const values = list.map((e) => box(e)[edge]);
    const d = spread(values);
    if (d > 1.5) out.push(where + ': ' + what + ' ' + edge + ' edges differ by ' + d.toFixed(1) + 'px (' + list.map(name).slice(0, 3).join(', ') + ')');
  };
  for (const panel of document.querySelectorAll('#left-panel, #right-panel')) {
    if (!visible(panel)) continue;
    const where = panel.id;
    const tabs = [...panel.querySelectorAll('.panel-tab')].filter(visible);
    same(where, 'tabs', tabs, 'top');
    if (spread(tabs.map((t) => box(t).height)) > 1) out.push(where + ': tabs of different heights');
    const body = panel.querySelector('.panel-body');
    if (body && tabs.length) {
      if (body.contains(tabs[0])) out.push(where + ': the tabs scroll with the content');
      const top = box(tabs[0]).top;
      const before = body.scrollTop;
      body.scrollTop = 120;
      if (Math.abs(box(tabs[0]).top - top) > 0.5) out.push(where + ': the tabs move when the content scrolls');
      body.scrollTop = before;
    }
    const rows = [...panel.querySelectorAll('.param-row')].filter(visible);
    const controls = rows.map((r) => [...r.children].find((c) => c.matches('input, select, .num-input'))).filter(Boolean);
    same(where, 'parameter controls', controls, 'left');
    same(where, 'parameter values and fields', rows.map((r) => r.querySelector(':scope > output, :scope > .num-input')).filter(Boolean), 'right');
    for (const r of rows) {
      const label = r.querySelector(':scope > .param-label');
      const control = [...r.children].find((c) => c.matches('input, select'));
      if (label && control && Math.abs(mid(box(label)) - mid(box(control))) > 2) out.push(where + ': "' + name(label) + '" is not centred on its control');
      const text = label?.querySelector(':scope > span');
      if (text && text.scrollHeight > text.clientHeight + 1) out.push(where + ': the label "' + name(text) + '" is cut off');
    }
    for (const grid of panel.querySelectorAll('.toggle-grid')) {
      const switches = [...grid.querySelectorAll('input.switch')].filter(visible);
      const columns = new Map();
      for (const s of switches) {
        const cell = s.closest('.param-check');
        const key = Math.round(box(cell).left);
        columns.set(key, [...(columns.get(key) ?? []), s]);
      }
      for (const list of columns.values()) same(where, 'switches of a column', list, 'left');
    }
    same(where, 'class numbers', [...panel.querySelectorAll('.class-row small')], 'right');
    same(where, 'class count cells', [...panel.querySelectorAll('.class-row .count-cell')], 'right');
    same(where, 'result scores', [...panel.querySelectorAll('.result-row .result-score')], 'right');
    same(where, 'result sizes', [...panel.querySelectorAll('.result-row .result-box')], 'right');
    for (const dl of panel.querySelectorAll('dl.kv')) same(where, 'values', [...dl.querySelectorAll('dd')], 'right');
    const bars = [...panel.querySelectorAll('figure.chart.bars svg')].map((svg) => svg.querySelector('rect')).filter(Boolean);
    same(where, 'chart bars', bars, 'left');
    // Select all · Deselect all (· Found only): one row of equal buttons under the list's search box.
    for (const tools of panel.querySelectorAll('.class-tools, .select-tools')) {
      const buttons = [...tools.querySelectorAll(':scope > button')].filter(visible);
      if (!buttons.length) continue;
      same(where, 'select buttons', buttons, 'top');
      same(where, 'select buttons', buttons, 'bottom');
      if (spread(buttons.map((b) => box(b).width)) > 1.5) out.push(where + ': select buttons of different widths');
      for (const b of buttons) { const label = b.querySelector('span'); if (label && label.scrollWidth > label.clientWidth + 1) out.push(where + ': "' + name(b) + '" is cut off'); }
      const search = tools.querySelector('input[type=search]');
      if (search && Math.abs(box(search).left - box(buttons[0]).left) > 1.5) out.push(where + ': the search box and the buttons start apart');
      if (search && Math.abs(box(search).right - box(buttons[buttons.length - 1]).right) > 1.5) out.push(where + ': the search box and the buttons end apart');
    }
  }
  // The view tabs in the middle and the side panels' tabs: one height, their bars one height and one bottom line.
  const viewBar = document.querySelector('#tabs');
  const viewTab = document.querySelector('#tabs .tab');
  for (const panel of document.querySelectorAll('#left-panel, #right-panel')) {
    const bar = panel.querySelector('.panel-tabs');
    const tab = panel.querySelector('.panel-tab');
    if (!visible(viewTab) || !visible(tab)) continue;
    if (Math.abs(box(viewTab).height - box(tab).height) > 0.5) out.push(panel.id + ': its tabs are ' + box(tab).height + 'px high, the view tabs ' + box(viewTab).height + 'px');
    if (Math.abs(box(viewBar).height - box(bar).height) > 0.5) out.push(panel.id + ': its tab bar is ' + box(bar).height + 'px high, the view tab bar ' + box(viewBar).height + 'px');
    // A panel with a title bar: the title bar lines up with the view tab bar, the tabs right below it.
    const title = panel.querySelector(':scope > .panel-title-bar');
    const level = title && visible(title) ? title : bar;
    if (Math.abs(box(viewBar).height - box(level).height) > 0.5) out.push(panel.id + ': its title bar is ' + box(level).height + 'px high, the view tab bar ' + box(viewBar).height + 'px');
    if (Math.abs(box(viewBar).bottom - box(level).bottom) > 0.5) out.push(panel.id + ': its ' + (title ? 'title bar' : 'tab bar') + ' ends ' + (box(level).bottom - box(viewBar).bottom).toFixed(1) + 'px off the view tab bar');
    if (title && Math.abs(box(title).bottom - box(bar).top) > 0.5) out.push(panel.id + ': its tabs are not right below its title bar');
  }
  const head = document.querySelector('#bottom-panel .bottom-head');
  if (visible(head)) {
    const buttons = [...head.querySelectorAll('button')].filter(visible);
    same('bottom panel', 'buttons', buttons, 'top');
    same('bottom panel', 'buttons', buttons, 'bottom');
    const title = head.querySelector('h3');
    if (title && buttons[0] && Math.abs(mid(box(title)) - mid(box(buttons[0]))) > 2) out.push('bottom panel: the title is not centred on the buttons');
  }
  return out;
})()`;

// Runs inside a document window: the top bar's items (chapters, find, text size, languages, print, open in
// browser) share one vertical centre and the framed ones one height; nothing in the bar is cut off.
export const ALIGN_BAR = `(() => {
  const out = [];
  const bar = document.querySelector('.viewer-bar');
  if (!bar) return ['no top bar'];
  const visible = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  const box = (e) => e.getBoundingClientRect();
  const mid = (r) => r.top + r.height / 2;
  const items = [...bar.children].filter((e) => visible(e) && !e.classList.contains('grow'));
  const rows = new Map();
  for (const e of items) { const key = Math.round(mid(box(e)) / 12); rows.set(key, [...(rows.get(key) ?? []), e]); }
  for (const list of rows.values()) {
    const mids = list.map((e) => mid(box(e)));
    const d = Math.max(...mids) - Math.min(...mids);
    if (d > 1.5) out.push('top bar: items off centre by ' + d.toFixed(1) + 'px');
    const framed = list.filter((e) => e.matches('.button, select, .viewer-find, .viewer-font, .segmented'));
    const heights = framed.map((e) => Math.round(box(e).height));
    if (new Set(heights).size > 1) out.push('top bar: framed items of heights ' + [...new Set(heights)].join('/'));
  }
  for (const e of bar.querySelectorAll('button span, .viewer-title span')) if (e.scrollWidth > e.clientWidth + 1) out.push('top bar: "' + e.textContent.trim() + '" is cut off');
  return out;
})()`;

// Runs in the main window: the work view in the middle. The bar's items share one centre and the framed
// ones one height; in a form every label sits on its control's centre, the controls of a column start on one
// line and the wide ones (lists, text and number fields, sliders, paths) end on one line; a row of number
// cards is one row of equal cards; nothing in a form label or a card is cut off.
export const VIEW_CHECK = `(() => {
  const out = [];
  const host = document.querySelector('#view-host');
  if (!host) return ['no view'];
  const visible = (e) => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  const box = (e) => e.getBoundingClientRect();
  const mid = (r) => r.top + r.height / 2;
  const name = (e) => (e.title || e.textContent || e.className || e.tagName).trim().replace(/\\s+/g, ' ').slice(0, 28);
  const spread = (values) => values.length ? Math.max(...values) - Math.min(...values) : 0;
  const same = (what, els, edge) => {
    const list = els.filter(visible);
    const d = spread(list.map((e) => box(e)[edge]));
    if (d > 1.5) out.push(what + ': ' + edge + ' edges differ by ' + d.toFixed(1) + 'px (' + list.map(name).slice(0, 3).join(', ') + ')');
  };
  for (const bar of host.querySelectorAll('.view-bar')) {
    if (!visible(bar)) continue;
    const framed = [...bar.querySelectorAll('.view-button, select, .segmented, input[type=text], input[type=number]')].filter(visible);
    const units = [...new Set(framed.map((e) => e.closest('.segmented') ?? e))].filter(visible);
    const mids = units.map((e) => mid(box(e)));
    if (spread(mids) > 1.5) out.push('view bar: items off centre by ' + spread(mids).toFixed(1) + 'px');
    const heights = [...new Set(units.map((e) => Math.round(box(e).height)))];
    if (heights.length > 1) out.push('view bar: framed items of heights ' + heights.join('/'));
    for (const e of bar.querySelectorAll('.view-button span')) if (e.getClientRects().length && e.scrollWidth > e.clientWidth + 1) out.push('view bar: "' + e.textContent.trim() + '" is cut off');
    if (bar.scrollWidth > bar.clientWidth + 1) out.push('view bar: cut off by ' + (bar.scrollWidth - bar.clientWidth) + 'px');
    const right = box(bar).right;
    for (const b of bar.querySelectorAll('.view-button, select, .segmented')) if (visible(b) && box(b).right > right + 1) out.push('view bar: "' + name(b) + '" is outside the bar');
  }
  const strip = document.querySelector('#tabs .tab-strip');
  if (visible(strip)) {
    if (strip.scrollWidth > strip.clientWidth + 1) out.push('view tabs: cut off by ' + (strip.scrollWidth - strip.clientWidth) + 'px');
    for (const tab of strip.querySelectorAll('.tab')) if (box(tab).right > box(strip).right + 1) out.push('view tabs: "' + name(tab) + '" is outside');
  }
  const WIDE = ':scope > select, :scope > input[type=text], :scope > .num-input, :scope > .range-pair, :scope > .path-field';
  const columns = new Map();
  for (const row of host.querySelectorAll('.form-row')) {
    if (!visible(row) || row.closest('.form-strip, .inline-form, .view-bar')) continue;
    const label = row.querySelector(':scope > .form-label');
    const control = row.querySelector(':scope > .form-control');
    if (!label || !control) continue;
    const first = [...control.children].find(visible);
    if (first && Math.abs(mid(box(label)) - mid(box(first))) > 2) out.push('form: "' + name(label) + '" is not centred on its control');
    const text = label.querySelector(':scope > span');
    if (text && text.scrollWidth > text.clientWidth + 1) out.push('form: the label "' + name(text) + '" is cut off');
    const key = row.parentElement;
    const list = columns.get(key) ?? new Map();
    const left = Math.round(box(row).left / 8);
    list.set(left, [...(list.get(left) ?? []), row]);
    columns.set(key, list);
  }
  for (const byLeft of columns.values()) for (const rows of byLeft.values()) {
    same('form controls', rows.map((r) => [...r.querySelector(':scope > .form-control').children].find(visible)).filter(Boolean), 'left');
    same('form fields', rows.map((r) => r.querySelector(':scope > .form-control')?.querySelector(WIDE)).filter(Boolean), 'right');
  }
  for (const cards of host.querySelectorAll('.metric-cards')) {
    const list = [...cards.querySelectorAll(':scope > .metric-card')].filter(visible);
    if (!list.length) continue;
    const rows = new Map();
    for (const c of list) { const k = Math.round(box(c).top / 10); rows.set(k, [...(rows.get(k) ?? []), c]); }
    for (const row of rows.values()) { same('number cards', row, 'top'); same('number cards', row, 'bottom'); same('card labels', row.map((c) => c.firstElementChild), 'top'); }
    const counts = [...rows.values()].map((r) => r.length);
    if (Math.max(...counts) - Math.min(...counts) > 1) out.push('number cards: rows of ' + counts.join(' + ') + ' cards');
    if (spread(list.map((c) => box(c).width)) > 1.5) out.push('number cards: of different widths');
    const lefts = new Map();
    for (const row of rows.values()) row.forEach((c, i) => lefts.set(i, [...(lefts.get(i) ?? []), c]));
    for (const col of lefts.values()) same('number cards of a column', col, 'left');
    for (const c of list) for (const s of c.querySelectorAll('span, b')) if (s.scrollWidth > s.clientWidth + 1) out.push('number cards: "' + s.textContent.trim() + '" is cut off');
  }
  for (const grid of host.querySelectorAll('.chart-grid')) {
    const items = [...grid.children].filter(visible);
    const rows = new Map();
    for (const e of items) { const k = Math.round(box(e).top / 20); rows.set(k, [...(rows.get(k) ?? []), e]); }
    for (const list of rows.values()) { same('charts', list, 'top'); same('charts', list, 'bottom'); }
  }
  for (const line of host.querySelectorAll('.progress-line')) {
    const bar = line.querySelector('.progress-bar');
    const scroll = line.closest('.view-scroll');
    if (visible(bar) && scroll && box(bar).width < box(line).width - 2) out.push('progress: the bar is not the full width');
  }
  return out;
})()`;

// Runs in the main window: every icon-only button of the toolbar (the theme's arrow included) has its icon
// or flag in its middle, both ways.
export const ICON_CENTER = `(() => {
  const out = [];
  for (const b of document.querySelectorAll('#toolbar .tool-button:not(.wide)')) {
    if (!b.getClientRects().length || b.textContent.trim()) continue;
    const i = b.querySelector(':scope > svg, :scope > .icon, :scope > .flag, :scope > img');
    if (!i) continue;
    const r = b.getBoundingClientRect();
    const k = i.getBoundingClientRect();
    const dx = (k.left + k.width / 2) - (r.left + r.width / 2);
    const dy = (k.top + k.height / 2) - (r.top + r.height / 2);
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) out.push((b.dataset.command || b.title || 'button') + ': icon off centre by ' + dx.toFixed(1) + ', ' + dy.toFixed(1) + ' px');
  }
  return out;
})()`;
