// Task Pane layout audit (package start), evaluated inside the page: returns
// { problems: string[] } for what is shown in #inspector right now.
//  * overflow  — nothing sticks out of the pane or out of a box that clips it, no sideways scroll
//  * columns   — rows with a label: labels share one left edge; the control column shares one
//                left and one right edge (also check-box rows without a label)
//  * centres   — items side by side in a flex / grid row share the same vertical centre
//  * height    — inputs, selects, buttons, segmented buttons, number and colour fields are 26 px
// The pane tidies itself on the next frame (hints → tooltips, fewer columns when narrow): the audit runs
// after two frames, so a busy machine does not catch it half-done.
export const AUDIT_JS = `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => done((() => {
  const root = document.getElementById('inspector');
  const out = [];
  if (!root) return { problems: ['no #inspector'] };
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const name = (el) => { const parts = []; let n = el; for (let i = 0; i < 4 && n && n !== root; i++, n = n.parentElement) parts.unshift(n.tagName.toLowerCase() + (n.className && typeof n.className === 'string' ? '.' + n.className.trim().split(/\\s+/).slice(0, 2).join('.') : '')); const sec = el.closest('.insp-sec, section, [class*=sec]')?.querySelector('h4, h3')?.textContent?.trim(); return (sec ? '[' + sec.slice(0, 24) + '] ' : '') + parts.join(' > '); };
  const rr = root.getBoundingClientRect();
  if (root.scrollWidth > root.clientWidth + 1) out.push('overflow: the pane scrolls sideways (' + root.scrollWidth + ' > ' + root.clientWidth + ')');
  const all = [...root.querySelectorAll('*')].filter((el) => !(el instanceof SVGElement && el.ownerSVGElement) && vis(el));
  const clipOf = (el) => { for (let n = el.parentElement; n && n !== root.parentElement; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.overflowX !== 'visible') return n; } return root; };
  let overflowN = 0;
  for (const el of all) {
    if (el.closest('.ip-allow-scroll')) continue;
    const r = el.getBoundingClientRect();
    if (r.right > rr.right - (root.offsetWidth - root.clientWidth) + 1 || r.left < rr.left - 1) { if (overflowN++ < 4) out.push('overflow: ' + name(el) + ' x ' + Math.round(r.left) + '..' + Math.round(r.right) + ' pane ' + Math.round(rr.left) + '..' + Math.round(rr.right)); continue; }
    const c = clipOf(el);
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || ['BUTTON', 'INPUT', 'SELECT', 'LABEL'].includes(el.tagName);
    if (hasText && c !== root && getComputedStyle(c).overflowX === 'hidden' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(c.tagName)) {
      const cr = c.getBoundingClientRect();
      if ((r.right > cr.right + 1 || r.left < cr.left - 1) && !(getComputedStyle(el).textOverflow === 'ellipsis')) { if (overflowN++ < 4) out.push('clipped: ' + name(el) + ' in ' + name(c)); }
    }
  }
  // text that runs out of its box (no ellipsis)
  let textN = 0;
  for (const el of all) {
    const cs = getComputedStyle(el);
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (cs.overflowX !== 'visible' || ['INPUT', 'SELECT', 'TEXTAREA', 'OPTION'].includes(el.tagName) || el.clientWidth < 1) continue;
    if (el.scrollWidth > el.clientWidth + 1 && textN++ < 4) out.push('text overflow: ' + name(el) + ' (' + el.scrollWidth + ' > ' + el.clientWidth + ') ' + JSON.stringify(el.textContent.trim().slice(0, 30)));
  }
  // columns (rows built with row(): .insp-row > label + .insp-ctl)
  const rows = [...root.querySelectorAll('.insp-row')].filter(vis).filter((r) => r.querySelector(':scope > .insp-ctl'));
  const lefts = new Map(), cls = new Map(), crs = new Map();
  const tally = (m, v, el) => { const k = Math.round(v); m.set(k, [...(m.get(k) || []), el]); };
  for (const r of rows) {
    const lab = r.querySelector(':scope > label');
    if (lab && lab.textContent.trim()) tally(lefts, lab.getBoundingClientRect().left, r);
    const ctl = r.querySelector(':scope > .insp-ctl');
    tally(cls, ctl.getBoundingClientRect().left, r); tally(crs, ctl.getBoundingClientRect().right, r);
  }
  const spread = (m, what) => { const ks = [...m.keys()].sort((a, b) => a - b); if (ks.length && ks.at(-1) - ks[0] > 1) { const main = [...m.entries()].sort((a, b) => b[1].length - a[1].length)[0][0]; for (const [k, els] of m) if (Math.abs(k - main) > 1) out.push(what + ' at ' + k + ' (others ' + main + '): ' + name(els[0])); } };
  spread(lefts, 'label column'); spread(cls, 'control column left'); spread(crs, 'control column right');
  // label rows stay one line high unless they hold a multi-line control
  let tallN = 0;
  for (const r of rows) {
    const h = r.getBoundingClientRect().height;
    if (h > 32 && !r.querySelector('textarea, .seg-wrap, .wrap-text, .ibtn-row, [class*=grid], [style*=grid], .effect-item, canvas, img, details') && tallN++ < 4) out.push('tall row ' + Math.round(h) + 'px (wrapped?): ' + name(r) + ' ' + JSON.stringify(r.textContent.trim().slice(0, 30)));
  }
  // centres of items side by side
  let centreN = 0;
  for (const box of all) {
    const cs = getComputedStyle(box);
    if (!/flex|grid/.test(cs.display)) continue;
    if (cs.display.includes('flex') && cs.flexDirection.startsWith('column')) continue;
    const kids = [...box.children].filter((k) => vis(k) && getComputedStyle(k).position !== 'absolute');
    if (kids.length < 2) continue;
    const rs = kids.map((k) => ({ k, r: k.getBoundingClientRect() }));
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
      const a = rs[i].r, b = rs[j].r;
      const overlapV = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      const sideBySide = a.right <= b.left + 1 || b.right <= a.left + 1;
      if (overlapV > 2 && sideBySide) {
        const d = Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2);
        if (d > 1.01 && centreN++ < 6) out.push('centre: ' + name(rs[i].k) + ' vs ' + name(rs[j].k) + ' differ ' + d.toFixed(1) + 'px');
      }
    }
  }
  // control height
  let hN = 0;
  for (const el of root.querySelectorAll('input[type=text], input[type=number]:not(.num-field input), select, .ibtn, .seg, .num-field, .color-btn')) {
    if (!vis(el) || el.closest('.ip-free-height, .wrap-text, .seg-wrap') || el.parentElement?.querySelector(':scope > .wrap-text')) continue;
    const h = el.getBoundingClientRect().height;
    if (Math.abs(h - 26) > 1 && hN++ < 4) out.push('height ' + h.toFixed(1) + ': ' + name(el));
  }
  // number fields show their digits (the input never collapses)
  for (const nf of root.querySelectorAll('.num-field')) { const i = nf.querySelector('input'); if (vis(nf) && i && (i.clientWidth < 24 || (i.value && i.scrollWidth > i.clientWidth + 1))) out.push('number field too narrow (' + i.clientWidth + 'px): ' + name(nf)); }
  // labels on buttons and segments are never cut (no …)
  const cut = (el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 0.5;
  let cutN = 0;
  for (const b of root.querySelectorAll('button, .ibtn, .effect-item, .layout-item')) {
    if (!vis(b) || !b.textContent.trim() || b.matches('.color-btn')) continue;   // a colour value may end in …
    const lab = b.querySelector(':scope > span:not(:empty)') || b;
    if ((cut(lab) || cut(b)) && !(b.title && b.title.includes(b.textContent.trim().slice(0, 12))) && cutN++ < 4) out.push('cut label (no tooltip): ' + name(b) + ' ' + JSON.stringify(b.textContent.trim().slice(0, 30)));
  }
  // tab strip: every tab label whole, and no tab shown half (it is either in view or scrolled away)
  const strip = document.getElementById('right-tabs');
  if (strip) {
    const sr = strip.getBoundingClientRect();
    for (const tb of strip.querySelectorAll('.panel-tab')) {
      if (!vis(tb)) continue;
      const r = tb.getBoundingClientRect();
      const inside = r.left >= sr.left - 1 && r.right <= sr.right + 1, outside = r.right <= sr.left + 1 || r.left >= sr.right - 1;
      if (!inside && !outside) out.push('tab shown cut: ' + JSON.stringify(tb.textContent.trim()) + ' ' + Math.round(r.left) + '..' + Math.round(r.right) + ' strip ' + Math.round(sr.left) + '..' + Math.round(sr.right));
      for (const sp of tb.querySelectorAll('span')) if (vis(sp) && cut(sp)) out.push('tab label cut: ' + JSON.stringify(tb.textContent.trim()));
    }
  }
  // no instruction / empty-state sentences on show (they are tooltips); data (digits), warnings,
  // errors, user content (notes, AI chat, review findings) and field labels stay
  const own = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
  const keep = (el) => el.closest('.ai-log, .ai-msg, .warn, .error, .danger, .ip-notes, .proof-item, .ro-row, .anim-item, label, button, option, select, textarea, .panel-tab, .insp-row > label');
  let hintN = 0;
  for (const el of root.querySelectorAll('.dlg-hint, .insp-hint, .pane-hint, .empty-hint, .hint, .pn-text, .insp-empty')) {
    if (!vis(el) || keep(el)) continue;
    const tx = el.textContent.trim();
    if (tx && !(/\\d/.test(tx) && tx.length <= 40) && hintN++ < 4) out.push('hint text shown (make it a tooltip): ' + name(el) + ' ' + JSON.stringify(tx.slice(0, 40)));
  }
  for (const el of root.querySelectorAll('*')) {
    if (!vis(el) || keep(el)) continue;
    const tx = own(el);
    if (tx.length >= 30 && /[.。!?]$|니다\\.?$/.test(tx) && !(/\\d/.test(tx) && tx.length <= 40) && hintN++ < 4) out.push('sentence shown (make it a tooltip): ' + name(el) + ' ' + JSON.stringify(tx.slice(0, 40)));
  }
  // buttons: every label on ONE line, icon + label left-aligned (user rule)
  const textRects = (el) => { const rs = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.textContent.trim() || n.parentElement.closest('svg, [class*="prev"], .tab-ico, .an-k')) continue; const rg = document.createRange(); rg.selectNodeContents(n); for (const r of rg.getClientRects()) if (r.width > 0.5) rs.push(r); } return rs; };
  let btnN = 0;
  for (const b of root.querySelectorAll('button, .ibtn, .effect-item, .layout-item')) {
    if (!vis(b) || b.closest('.num-field') || b.matches('.color-btn')) continue;
    const txt = textRects(b).length ? [...b.querySelectorAll('*'), b].flatMap((e) => [...e.childNodes]).filter((n) => n.nodeType === 3 && !n.parentElement.closest('svg, [class*="prev"], .tab-ico, .an-k')).map((n) => n.textContent).join('').trim() : '';
    if (txt.length < 2) continue;
    const rs = textRects(b);
    const tops = [...new Set(rs.map((r) => Math.round(r.top / 3)))];
    if (tops.length > 1 && btnN++ < 6) out.push('label on ' + tops.length + ' lines: ' + name(b) + ' ' + JSON.stringify(txt.slice(0, 30)));
    if (b.matches('button, .ibtn')) {
      const cs = getComputedStyle(b);
      const start = b.getBoundingClientRect().left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
      const kids = [...b.children].filter((k) => vis(k)).map((k) => k.getBoundingClientRect().left);
      const first = Math.min(...kids, ...rs.map((r) => r.left));
      if (first - start > 2.5 && btnN++ < 6) out.push('not left-aligned (' + (first - start).toFixed(1) + 'px in): ' + name(b) + ' ' + JSON.stringify(txt.slice(0, 30)));
    } else {
      // gallery cell: its name starts at the left of its line
      const sp = [...b.querySelectorAll('span')].find((s) => vis(s) && s.textContent.trim() && !s.querySelector('span, svg'));
      if (sp) { const r0 = textRects(sp)[0]; if (r0 && r0.left - sp.getBoundingClientRect().left > 2.5 && btnN++ < 6) out.push('cell name not left-aligned: ' + name(b) + ' ' + JSON.stringify(txt.slice(0, 30))); }
    }
  }
  return { problems: out };
})()), 60))))`;
