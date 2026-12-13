// Runs in the main window; returns alignment problems of the left, right and bottom panels (empty = aligned):
//  - panel headers and pane titles: one height (left and right: one top too);
//  - pane contents: one inset in every panel, row icons on one column;
//  - control bars: one height and centre; icon and text centred in each button and row;
//  - stacked rows: one left edge and width; trailing buttons in one column; nothing clipped.
export const PANEL_CHECK = `(() => {
  const out = [];
  const vis = (e) => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none';
  const box = (e) => e.getBoundingClientRect();
  const mid = (r) => r.top + r.height / 2;
  const nm = (e) => ((e.getAttribute('title') || e.textContent || e.className || e.tagName) + '').trim().replace(/\\s+/g, ' ').slice(0, 24);
  const panels = [...document.querySelectorAll('.side-panel, .bottom-panel')].filter(vis);
  // 1. headers of the panels on one line
  const sideOnly = (h) => !h.closest('.bottom-panel');
  const heads = panels.map((p) => p.querySelector('.pane-header')).filter(vis);
  const same = (els, what) => { if (els.length < 2) return; const hs = els.map((h) => Math.round(box(h).height)); const ts = els.filter(sideOnly).map((h) => Math.round(box(h).top)); if (new Set(hs).size > 1 || new Set(ts).size > 1) out.push(what + ' differ: heights ' + hs + ' tops ' + ts); };
  same(heads, 'panel headers');
  const titles = panels.map((p) => p.querySelector('.pane-title')).filter(vis);
  same(titles, 'pane titles');
  // 0. the same content inset and icon column in every panel
  const firstRow = (p) => [...p.querySelectorAll('.pane-body .nav-row, .pane-body .search-file-head, .pane-body .pane-section-head, .pane-body .bookmark-row')].find(vis);
  const insets = panels.map((p) => { const body = p.querySelector('.pane-body'); const kid = body && [...body.children].find(vis); return kid ? Math.round(box(kid).left - box(body).left - body.clientLeft) + '/' + Math.round(box(body).left + body.clientLeft + body.clientWidth - box(kid).right) : null; }).filter(Boolean);
  if (new Set(insets).size > 1) out.push('content insets differ (left/right): ' + insets.join(' vs '));
  const iconCols = panels.map((p) => { const r = firstRow(p); const ic = r && [...r.querySelectorAll(':scope > svg.icon:not(.tiny), :scope > .icon:not(.tiny)')].find(vis); return ic ? Math.round(box(ic).left - box(p).left - p.clientLeft) : null; }).filter((v) => v != null);
  if (new Set(iconCols).size > 1) out.push('icon columns differ: ' + iconCols.join(' vs '));
  for (const panel of panels) {
    const side = panel.id || panel.className;
    // 2. bars: direct children of flex rows that are controls -> same height and centre
    for (const bar of panel.querySelectorAll('*')) {
      if (!vis(bar)) continue;
      const cs = getComputedStyle(bar);
      if (!cs.display.includes('flex') || cs.flexDirection.startsWith('column') || cs.flexWrap === 'wrap') continue;
      const ctrls = [...bar.children].filter((c) => vis(c) && c.matches('button, input, select, .search-box, .icon-button, .pane-tab, .small-button, label'));
      if (ctrls.length < 2) continue;
      const hs = ctrls.map((c) => Math.round(box(c).height));
      const ms = ctrls.map((c) => mid(box(c)));
      if (Math.max(...hs) - Math.min(...hs) > 1) out.push(side + ' bar ' + (bar.className || bar.tagName) + ': heights ' + ctrls.map((c, i) => nm(c) + '=' + hs[i]).join(', '));
      else if (Math.max(...ms) - Math.min(...ms) > 1.5) out.push(side + ' bar ' + (bar.className || bar.tagName) + ': centres ' + ms.map((m) => m.toFixed(1)).join(', '));
    }
    // 3. icon + text centred in every button / row
    for (const el of panel.querySelectorAll('button, .nav-row, .search-file-head, .pane-section-head, .pane-title, .bookmark-row, .prop-row, .pane-foot, .panel-hint')) {
      if (!vis(el)) continue;
      const ic = [...el.children].find((c) => c.matches('svg.icon, .icon') && vis(c));
      const tx = [...el.children].find((c) => c.matches('span, .nav-name') && vis(c) && c.textContent.trim() && box(c).height < 40);
      if (ic && tx) { const d = Math.abs(mid(box(ic)) - mid(box(tx))); if (d > 2) out.push(side + ' ' + (el.className || el.tagName).split(' ')[0] + ' "' + nm(el) + '": icon/text off by ' + d.toFixed(1)); }
    }
    // 4. stacked sibling rows: same left and width
    const groups = new Map();
    for (const row of panel.querySelectorAll('.pane-body > :not(.pane-foot), .pane-section > *, .search-head > *, .prop-editor > *')) {
      if (!vis(row)) continue;
      const k = row.parentElement;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(row);
    }
    for (const [parent, rows] of groups) {
      const block = rows.filter((r) => getComputedStyle(r).display !== 'inline' && box(r).width > 40);
      const ls = new Set(block.map((r) => Math.round(box(r).left)));
      const ws = new Set(block.map((r) => Math.round(box(r).width)));
      if (ls.size > 1 || ws.size > 1) out.push(side + ' rows in ' + (parent.className || parent.tagName) + ': lefts ' + [...ls] + ' widths ' + [...ws] + ' (' + block.map((r) => (r.className || r.tagName).split(' ')[0]).join(',') + ')');
    }
    // 5. trailing buttons of rows in one column
    const trail = new Map();
    for (const btn of panel.querySelectorAll('.bookmark-row > button:last-child, .prop-row > button:last-child, .search-hit.with-action > button, .pane-foot > button:last-child')) {
      if (!vis(btn)) continue;
      const k = btn.parentElement.parentElement; if (!trail.has(k)) trail.set(k, new Set());
      trail.get(k).add(Math.round(box(btn).right));
    }
    for (const [k, set] of trail) if (set.size > 1) out.push(side + ' trailing buttons in ' + (k.className || k.tagName) + ' not in one column: ' + [...set]);
    // 6. clipped
    for (const el of panel.querySelectorAll('button, .pane-title span, .pane-section-head span')) {
      if (!vis(el)) continue;
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis' && el.matches('button')) out.push(side + ' clipped: ' + nm(el));
      const pb = box(panel), b = box(el);
      if (b.right > pb.right + 0.5 || b.left < pb.left - 0.5) out.push(side + ' outside the panel: ' + nm(el));
    }
  }
  return [...new Set(out)];
})()`;
