// The word processor's views beyond print layout, web layout and outline: the draft view (the text in one
// column as wide as the page's text, with its breaks shown and an optional style area), the pages side by
// side (print layout turned a page at a time, one or two at once), headings that fold their text away in
// the text itself (a triangle before each), and the commands of the navigator's headings: move their part
// up and down, promote and demote it.
import { OUTLINE } from './editor/numbers.js';
import { blockStyle } from './editor/format.js';
import { styleName } from './editor/styles.js';
import { DRAFT_STYLE_AREA } from './editor/docview.js';
import { headingsOf, headingAt, isHeading, sectionOf, stepSection, shiftSection, canShift, previousSibling, nextSibling, moveSection } from './editor/sections.js';
import { escapeHtml } from './ui/dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

const CSS = `
.doc-scroll.draft-view .doc-body hr.page-break, .doc-scroll.draft-view .doc-body hr.section-break, .doc-scroll.draft-view .doc-body hr.column-break {
  visibility: visible !important; display: block !important; position: relative; height: 0 !important; margin: 12px 0 !important; border: 0 !important; border-top: 1px dotted #7c7c7c !important; overflow: visible; }
.doc-scroll.draft-view .doc-body hr.section-break { border-top: 3px double #7c93b8 !important; }
.doc-scroll.draft-view .doc-body hr.page-break::after, .doc-scroll.draft-view .doc-body hr.section-break::after, .doc-scroll.draft-view .doc-body hr.column-break::after {
  display: block !important; position: absolute; left: 50%; top: -8px; transform: translateX(-50%); padding: 0 6px; background: var(--page-color, #fff); color: #6b7280; font: 10px/16px system-ui, sans-serif; white-space: nowrap; border: 0; }
.doc-scroll.draft-view .doc-body hr.page-break::after { content: var(--draft-page, "Page break"); }
.doc-scroll.draft-view .doc-body hr.column-break::after { content: var(--draft-column, "Column break"); }
.doc-scroll.draft-view .doc-body hr.section-break::after { content: var(--draft-section, "Section break"); color: #33415c; }
.doc-scroll.draft-view .doc-body :is(img, .shape, .math)[data-wrap]:not([data-wrap="inline"]):not([data-wrap=""]) { display: none !important; }
.doc-scroll.draft-view .page-stack { background: var(--page-color, #fff); }
.style-area { position: absolute; left: 0; top: 0; width: ${DRAFT_STYLE_AREA}px; height: 100%; border-right: 1px solid #d0d4da; pointer-events: none; user-select: none; }
.style-area > span { position: absolute; left: 6px; right: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #5b6370; font: 11px/16px system-ui, sans-serif; }
.doc-body [data-fold] { display: none !important; }
.fold-layer { position: absolute; left: 0; top: 0; width: 0; height: 0; z-index: 4; }
.fold-mark { position: absolute; display: grid; place-items: center; width: 16px; height: 16px; padding: 0; border: 0; border-radius: 3px; background: transparent; color: #6b7280; cursor: pointer; }
.fold-mark:hover { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent); }
.fold-mark svg { width: 12px; height: 12px; }
.fold-mark[data-folded] { color: var(--accent); }
.doc-body [data-folded]::after { content: " …"; color: #9aa0a6; }
.doc-scroll.side-pages { overflow: hidden !important; }
.side-layer { position: sticky; left: 0; top: 0; height: 0; z-index: 6; }
.side-bar { position: absolute; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 4px; padding: 3px 6px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface); color: var(--text); box-shadow: 0 2px 10px rgba(0, 0, 0, .18); font-size: 12px; }
.side-bar .side-count { min-width: 64px; text-align: center; font-variant-numeric: tabular-nums; }
.side-twin { position: absolute; overflow: hidden; background: var(--page-color, #fff); box-shadow: 0 1px 3px rgba(0, 0, 0, .18), 0 6px 18px rgba(0, 0, 0, .12); cursor: pointer; }
.side-twin > .doc-zoom { position: absolute; left: 0; top: 0; margin: 0; pointer-events: none; }
.nav-row.nav-drop-before { box-shadow: inset 0 2px 0 var(--accent); }
.nav-row.nav-drop-after { box-shadow: inset 0 -2px 0 var(--accent); }
.nav-row.nav-dragging { opacity: .45; }
`;

let styled = false;
function addStyle() {
  if (styled) return;
  styled = true;
  const el = document.createElement('style');
  el.dataset.wordViews = '';
  el.textContent = CSS;
  document.head.appendChild(el);
}

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) ? arg : null);

export function wordViews(ctx) {
  addStyle();
  const view = () => ctx.view();
  const settings = () => ctx.state.settings;
  const has = () => ctx.onDoc();

  // ───────────────────────── folded headings

  const folded = (h) => h.hasAttribute('data-folded');
  const byDefault = (h) => (h.dataset.px ?? '').split(/\s+/).includes('collapsed');
  function setByDefault(h, on) {
    const set = new Set((h.dataset.px ?? '').split(/\s+/).filter(Boolean));
    if (on) set.add('collapsed'); else set.delete('collapsed');
    if (set.size) h.dataset.px = [...set].join(' '); else delete h.dataset.px;
  }

  /** Hides what stands under a folded heading (a mark on each: the view's, never saved). */
  function fold(v) {
    if (!v?.body) return;
    const hide = new Set();
    for (const h of headingsOf(v.body)) if (folded(h) && !hide.has(h)) sectionOf(h).slice(1).forEach((el) => hide.add(el));
    let changed = false;
    for (const el of v.body.children) {
      const want = hide.has(el);
      if (want === el.hasAttribute('data-fold')) continue;
      changed = true;
      el.toggleAttribute('data-fold', want);
    }
    if (changed) v.queueLayout();
    drawMarks(v);
  }

  /** The triangles before the headings: on the folded ones always, on the one under the pointer too. */
  function drawMarks(v) {
    if (!v?.stack) return;
    let layer = v.stack.querySelector(':scope > .fold-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'fold-layer';
      layer.setAttribute('contenteditable', 'false');
      layer.addEventListener('mousedown', (event) => event.preventDefault());
      layer.addEventListener('click', (event) => {
        const b = event.target.closest('[data-fold-at]');
        const h = b && headingsOf(v.body)[Number(b.dataset.foldAt)];
        if (h) toggle(v, h);
      });
      layer.addEventListener('mouseenter', () => clearTimeout(v.foldHoverTimer));
      v.stack.appendChild(layer);
    }
    const list = headingsOf(v.body);
    const s = v.stack.getBoundingClientRect();
    const z = v.zoom || 1;
    layer.innerHTML = list.map((h, i) => {
      if (!folded(h) && h !== v.foldHover) return '';
      const r = h.getBoundingClientRect();
      if (!r.height) return '';
      const fs = parseFloat(getComputedStyle(h).fontSize) || 16;
      const top = (r.top - s.top) / z + Math.max(0, (Math.min(r.height / z, fs * 1.4) - 16) / 2);
      const left = (r.left - s.left) / z - 20;
      const label = t(folded(h) ? 'woview.expand' : 'woview.collapse');
      return `<button type="button" class="fold-mark" data-fold-at="${i}" ${folded(h) ? 'data-folded' : ''} style="left:${left.toFixed(1)}px;top:${top.toFixed(1)}px" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" aria-expanded="${!folded(h)}">${icon(folded(h) ? 'caretRight' : 'caretDown')}</button>`;
    }).join('');
  }

  /** Folds or unfolds one heading (in the view only). */
  function toggle(v, h, on = !folded(h)) {
    h.toggleAttribute('data-folded', on);
    fold(v);
  }

  /** Folds or unfolds every heading. */
  function foldAll(on, v = view()) {
    if (!v) return 0;
    const list = headingsOf(v.body);
    for (const h of list) h.toggleAttribute('data-folded', on);
    fold(v);
    return list.length;
  }

  /** What a document opens with: headings collapsed by default, or all when the setting says so. */
  function opened(v) {
    for (const h of headingsOf(v.body)) h.toggleAttribute('data-folded', settings().collapseOnOpen || byDefault(h));
    fold(v);
  }

  // ───────────────────────── draft view: the style area

  function drawStyleArea(v) {
    let area = v.stack.querySelector(':scope > .style-area');
    if (v.view !== 'draft' || !settings().draftStyleArea) { area?.remove(); return; }
    if (!area) {
      area = document.createElement('div');
      area.className = 'style-area';
      area.setAttribute('aria-hidden', 'true');
      v.stack.appendChild(area);
    }
    const s = v.stack.getBoundingClientRect();
    const z = v.zoom || 1;
    const model = ctx.activeDoc()?.model;
    const nameOf = (el) => {
      if (el.tagName === 'TABLE') return t('woview.tableArea');
      if (el.tagName === 'HR') return '';
      const block = el.matches('ul, ol') ? el.querySelector('li') : el;
      return styleName(model, blockStyle(block));
    };
    area.innerHTML = [...v.body.children].filter((el) => !el.hasAttribute('data-fold')).map((el) => {
      const r = el.getBoundingClientRect();
      const name = nameOf(el);
      return r.height && name ? `<span style="top:${((r.top - s.top) / z).toFixed(1)}px" title="${escapeHtml(name)}">${escapeHtml(name)}</span>` : '';
    }).join('');
  }

  // ───────────────────────── pages side by side

  const sideOn = () => Boolean(settings().sidePages) && settings().view === 'print';
  const twoUp = (v) => { const p = v.pageSize(0); return v.el.clientWidth >= p.width * v.zoom * 2 + 96; };
  const shownPage = (v) => Math.max(0, Math.min(v.pages - 1, v.pageAtY(v.el.scrollTop / v.zoom + 2)));

  /** Shows page `index` (and the next one beside it on a wide screen); `dir` slides it in from that side. */
  function goPage(v, index, dir = 0) {
    const s = v.side;
    if (!s || !v.boxes?.length) return;
    const two = twoUp(v);
    const at = Math.max(0, Math.min(v.pages - 1, two ? index - (index % 2) : index));
    s.index = at;
    v.el.scrollTop = (v.boxes[at]?.top ?? 0) * v.zoom;
    if (dir) v.zoomBox.animate?.([{ transform: `translateX(${dir * 48}px)`, opacity: 0.35 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: 'ease-out' });
    drawSide(v, two);
  }

  function flip(v, dir) {
    const s = v.side;
    if (!s) return;
    const step = twoUp(v) ? 2 : 1;
    const to = shownPage(v) + dir * step;
    if (to < 0 || to > v.pages - 1) return;
    goPage(v, to, dir);
  }

  function drawSide(v, two = twoUp(v)) {
    const s = v.side;
    if (!s) return;
    const p = v.pageSize(0);
    v.el.style.paddingRight = two ? `${Math.round(p.width * v.zoom + 48)}px` : '';
    const at = shownPage(v);
    const h = v.el.clientHeight;
    s.bar.style.top = `${h - 46}px`;
    const last = two ? Math.min(v.pages, at + 2) : at + 1;
    s.bar.querySelector('.side-count').textContent = t('woview.pageOf', { n: two && last > at + 1 ? `${at + 1}–${last}` : at + 1, total: v.pages });
    s.bar.querySelector('[data-side="prev"]').disabled = at <= 0;
    s.bar.querySelector('[data-side="next"]').disabled = last >= v.pages;
    const next = v.boxes?.[at + 1];
    if (!two || !next) { s.twin.hidden = true; return; }
    s.twin.hidden = false;
    const layer = s.layer.getBoundingClientRect();
    const box = v.zoomBox.getBoundingClientRect();
    const here = v.boxes[at];
    s.twin.style.left = `${box.left - layer.left + (here.p.width + 32) * v.zoom}px`;
    s.twin.style.top = `${box.top - layer.top + here.top * v.zoom}px`;
    s.twin.style.width = `${next.p.width * v.zoom}px`;
    s.twin.style.height = `${next.p.height * v.zoom}px`;
    // A picture of the next page: the pages copied, shown from that page's top.
    const copy = v.zoomBox.cloneNode(true);
    for (const el of copy.querySelectorAll('[contenteditable]')) el.setAttribute('contenteditable', 'false');
    for (const el of copy.querySelectorAll('[id]')) el.removeAttribute('id');
    copy.querySelector('.fold-layer')?.remove();
    copy.style.transform = `translateY(${-next.top * v.zoom}px)`;
    s.twin.replaceChildren(copy);
  }

  function sidePages(v, on) {
    if (Boolean(v.side) === on) { if (on) drawSide(v); return; }
    if (!on) {
      v.side.off();
      v.side = null;
      return;
    }
    const layer = document.createElement('div');
    layer.className = 'side-layer';
    layer.innerHTML = `<div class="side-twin" hidden title="${escapeHtml(t('woview.nextPages'))}"></div>
      <div class="side-bar" contenteditable="false">
        <button type="button" class="icon-button" data-side="prev" title="${escapeHtml(t('woview.prevPages'))} (PgUp)" aria-label="${escapeHtml(t('woview.prevPages'))}">${icon('chevronLeft')}</button>
        <span class="side-count"></span>
        <button type="button" class="icon-button" data-side="next" title="${escapeHtml(t('woview.nextPages'))} (PgDn)" aria-label="${escapeHtml(t('woview.nextPages'))}">${icon('chevronRight')}</button>
      </div>`;
    v.el.prepend(layer);
    v.el.classList.add('side-pages');
    let wheelAt = 0;
    let sum = 0;
    const onWheel = (event) => {
      if (event.ctrlKey) return;
      event.preventDefault();
      sum += Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      const now = performance.now();
      if (now - wheelAt < 220 || Math.abs(sum) < 30) return;
      wheelAt = now;
      flip(v, sum > 0 ? 1 : -1);
      sum = 0;
    };
    const onKey = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'PageDown' && event.key !== 'PageUp') return;
      event.preventDefault();
      flip(v, event.key === 'PageDown' ? 1 : -1);
    };
    const onClick = (event) => {
      const b = event.target.closest('[data-side]');
      if (b) { event.preventDefault(); flip(v, b.dataset.side === 'next' ? 1 : -1); return; }
      if (event.target.closest('.side-twin')) { event.preventDefault(); flip(v, 1); }
    };
    // Typing past the page's end or a caret moved away: the page it is on comes into view whole.
    let snapTimer = 0;
    const onScroll = () => {
      clearTimeout(snapTimer);
      snapTimer = setTimeout(() => {
        if (!v.side || !v.boxes?.length) return;
        const at = shownPage(v);
        const top = (v.boxes[at]?.top ?? 0) * v.zoom;
        if (Math.abs(v.el.scrollTop - top) > 2) goPage(v, v.currentPage());
        else drawSide(v);
      }, 160);
    };
    const sizes = new ResizeObserver(() => drawSide(v));
    sizes.observe(v.el);
    v.el.addEventListener('wheel', onWheel, { passive: false });
    v.el.addEventListener('keydown', onKey, true);
    layer.addEventListener('mousedown', onClick);
    v.el.addEventListener('scroll', onScroll);
    v.side = {
      layer, bar: layer.querySelector('.side-bar'), twin: layer.querySelector('.side-twin'), index: 0,
      /** Pages turned at a time: two when two fit side by side. */
      get step() { return twoUp(v) ? 2 : 1; },
      off() {
        sizes.disconnect();
        v.el.removeEventListener('wheel', onWheel);
        v.el.removeEventListener('keydown', onKey, true);
        v.el.removeEventListener('scroll', onScroll);
        layer.remove();
        v.el.classList.remove('side-pages');
        v.el.style.paddingRight = '';
        v.layout();
      },
    };
    goPage(v, v.currentPage());
  }

  // ───────────────────────── the view and its document

  /** Brings a view in line with the settings (draft labels, style area, pages side by side). */
  function applyTo(v) {
    if (!v?.el) return;
    v.el.style.setProperty('--draft-page', JSON.stringify(t('woview.pageBreak')));
    v.el.style.setProperty('--draft-section', JSON.stringify(t('woview.sectionBreak')));
    v.el.style.setProperty('--draft-column', JSON.stringify(t('woview.columnBreak')));
    sidePages(v, sideOn());
    if (v.view === 'draft') v.layout();
    drawStyleArea(v);
    drawMarks(v);
  }

  function wireView(v) {
    // After each layout: the triangles, the style area and the page beside.
    const laid = v.hooks.onLayout;
    v.hooks.onLayout = (...args) => {
      laid?.(...args);
      drawMarks(v);
      drawStyleArea(v);
      if (v.side) drawSide(v);
    };
    // A document as it opens: its folded headings.
    const load = v.load.bind(v);
    v.load = (...args) => { const out = load(...args); opened(v); return out; };
    let queued = false;
    const watch = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; fold(v); });
    });
    watch.observe(v.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-folded', 'data-px'] });
    v.flow.addEventListener('mousemove', (event) => {
      const h = event.target.closest?.(OUTLINE);
      const at = isHeading(h, v.body) ? h : null;
      if (at === v.foldHover) return;
      clearTimeout(v.foldHoverTimer);
      if (at) { v.foldHover = at; drawMarks(v); return; }
      v.foldHoverTimer = setTimeout(() => { v.foldHover = null; drawMarks(v); }, 700);
    });
  }

  // ───────────────────────── the headings' commands (navigator, View › Headings)

  const caretHeading = () => {
    const v = view();
    const r = ctx.lastRange();
    return v && r && v.body.contains(r.startContainer) ? headingAt(v.body, r.startContainer) : null;
  };
  const sectionCommand = (label, fn) => {
    const h = caretHeading();
    if (!h) return false;
    let done = false;
    ctx.edit(label, () => { done = fn(h) === true; return done; });
    return done;
  };

  function setCollapsedDefault(on = null) {
    const h = caretHeading();
    if (!h) return false;
    const want = on ?? !byDefault(h);
    ctx.edit('headingCollapsed', () => { setByDefault(h, want); return true; });
    toggle(view(), h, want);
    return want;
  }

  const C = ctx.C;
  const onHeading = () => has() && Boolean(caretHeading());
  const commands = {
    viewDraft: C('cmd.viewDraft', 'woDraftView', () => ctx.updateSettings({ view: 'draft' }, { quiet: true }), { enabled: has, checked: () => settings().view === 'draft' }),
    draftStyleArea: C('cmd.draftStyleArea', 'woStyleArea', () => ctx.updateSettings(settings().draftStyleArea ? { draftStyleArea: false } : { draftStyleArea: true, view: 'draft' }, { quiet: true }), { enabled: has, checked: () => Boolean(settings().draftStyleArea) && settings().view === 'draft' }),
    viewSidePages: C('cmd.viewSidePages', 'woSidePages', () => {
      const on = !sideOn();
      ctx.updateSettings(on ? { sidePages: true, view: 'print' } : { sidePages: false }, { quiet: true });
      if (on) ctx.fitPage?.();
      return on;
    }, { enabled: has, checked: () => sideOn() }),
    collapseAllHeadings: C('cmd.collapseAllHeadings', 'woCollapseAll', () => foldAll(true), { enabled: () => has() && headingsOf(view().body).length > 0 }),
    expandAllHeadings: C('cmd.expandAllHeadings', 'woExpandAll', () => foldAll(false), { enabled: () => has() && headingsOf(view().body).length > 0 }),
    headingCollapsed: C('cmd.headingCollapsed', 'woCollapsedDefault', (anchor, arg) => setCollapsedDefault(given(arg)?.on ?? given(anchor)?.on ?? null), { enabled: onHeading, checked: () => { const h = has() && caretHeading(); return Boolean(h && byDefault(h)); } }),
    collapseOnOpen: C('cmd.collapseOnOpen', 'woCollapseOnOpen', () => ctx.updateSettings({ collapseOnOpen: !settings().collapseOnOpen }, { quiet: true }), { checked: () => Boolean(settings().collapseOnOpen) }),
    headingMoveUp: C('cmd.headingMoveUp', 'woSectionUp', () => sectionCommand('moveSection', (h) => stepSection(h, -1)), { enabled: () => { const h = has() && caretHeading(); return Boolean(h && previousSibling(h)); } }),
    headingMoveDown: C('cmd.headingMoveDown', 'woSectionDown', () => sectionCommand('moveSection', (h) => stepSection(h, 1)), { enabled: () => { const h = has() && caretHeading(); return Boolean(h && nextSibling(h)); } }),
    headingPromote: C('cmd.headingPromote', 'woSectionPromote', () => sectionCommand('promoteSection', (h) => Boolean(shiftSection(h, -1))), { enabled: () => { const h = has() && caretHeading(); return Boolean(h && canShift(h, -1)); } }),
    headingDemote: C('cmd.headingDemote', 'woSectionDemote', () => sectionCommand('demoteSection', (h) => Boolean(shiftSection(h, 1))), { enabled: () => { const h = has() && caretHeading(); return Boolean(h && canShift(h, 1)); } }),
  };
  const NAV = ['headingMoveUp', 'headingMoveDown', 'headingPromote', 'headingDemote', 'sep', 'headingCollapsed', 'collapseAllHeadings', 'expandAllHeadings'];
  const menus = {
    view: ['viewDraft', 'viewSidePages'],
    headings: ['collapseAllHeadings', 'expandAllHeadings', 'headingCollapsed', 'collapseOnOpen', 'sep', 'headingMoveUp', 'headingMoveDown', 'headingPromote', 'headingDemote', 'sep', 'draftStyleArea'],
    /** The navigator's heading menu: only what can be done to that heading. */
    navigator: () => NAV.filter((id) => id === 'sep' || commands[id].enabled()),
  };

  /** Drops a heading's part dragged in the navigator before or after another heading's part. */
  function dropSection(from, onto, after) {
    const v = view();
    if (!v || !from || !onto || from === onto) return false;
    const before = after ? sectionOf(onto).at(-1).nextElementSibling : onto;
    if (sectionOf(from).includes(onto)) return false;
    return ctx.edit('moveSection', () => moveSection(from, before));
  }

  return {
    commands,
    menus,
    api: { applyTo, wireView, fold, foldAll, toggle, opened, flip, goPage, sidePages, dropSection, caretHeading, setCollapsedDefault, drawStyleArea },
  };
}
