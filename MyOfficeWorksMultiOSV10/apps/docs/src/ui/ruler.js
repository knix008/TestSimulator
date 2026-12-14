// The horizontal ruler above the pages: ticks in the chosen unit, the page's left and right margins
// (shaded; drag their edges to change them) and the paragraph's indents (the first-line triangle
// on top, the left-indent triangle and the right-indent triangle below; drag to change them).
// The paragraph's tab stops are marked below the ticks: click the ruler to add one (of the kind the
// button at the left end shows; click it to change), drag one to move it, drag it off to remove it.
// Alt while dragging: no snapping to the unit's steps.
import { t } from '../i18n.js';
import { MM, PT } from '../editor/docview.js';
import * as fmt from '../editor/format.js';
import { KINDS, tabsOf, setTabsOf } from '../editor/tabs.js';

/** The kind of tab stop a click on the ruler adds. */
let tabKind = 'left';

// Per unit: layout px per unit, the minor tick step, the labelled step (both in units), snap step.
const UNIT = {
  mm: { px: MM, minor: 2, major: 10, snap: 0.5, label: (v) => String(v) },
  cm: { px: MM * 10, minor: 0.25, major: 1, snap: 0.05, label: (v) => String(v) },
  in: { px: 96, minor: 0.125, major: 1, snap: 1 / 16, label: (v) => String(v) },
  pt: { px: PT, minor: 6, major: 72, snap: 1, label: (v) => String(v) },
};

const round = (value, step) => Math.round(value / step) * step;
const fmtValue = (px, unit) => {
  const u = UNIT[unit] ?? UNIT.mm;
  const v = px / u.px;
  return `${Math.round(v * (unit === 'in' ? 100 : 10)) / (unit === 'in' ? 100 : 10)} ${unit}`;
};

/** The paragraph of the remembered caret, when it is a body paragraph (not in a table cell). */
function caretBlock(view, range) {
  if (!view || !range || !view.body.contains(range.startContainer)) return null;
  const node = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
  const block = node?.closest?.('p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, figcaption, div.caption');
  if (!block || !view.body.contains(block) || block.closest('td, th, .toc')) return null;
  return block;
}

/** The indents (layout px from the text area's left edge, and from its right edge for `right`). */
function indentsOf(view, block) {
  const cs = getComputedStyle(block);
  const flowRect = view.body.getBoundingClientRect();
  const rect = block.getBoundingClientRect();
  const z = view.zoom || 1;
  // Inside a section narrower than the flow, its own margins start where its text area does.
  const inset = view.pageSize().inset ?? { left: 0, right: 0 };
  const left = (rect.left - flowRect.left) / z - inset.left;
  const right = (flowRect.right - rect.right) / z - inset.right;
  return { left, right, first: left + (parseFloat(cs.textIndent) || 0), ownLeft: (parseFloat(cs.marginLeft) || 0) - (block.hasAttribute('data-sect') ? inset.left : 0), ownRight: (parseFloat(cs.marginRight) || 0) - (block.hasAttribute('data-sect') ? inset.right : 0) };
}

let drag = null;

/**
 * Draws the ruler for `view` (null: an empty ruler). The page's x origin follows the page stack on
 * screen, so the ruler stays true when the pages are scrolled sideways or zoomed.
 */
export function drawRuler(host, view, { unit = 'mm', lastRange = null } = {}) {
  if (!host) return;
  if (!host.querySelector('canvas')) {
    host.innerHTML = '<canvas class="ruler-canvas"></canvas><div class="ruler-marks"></div><div class="ruler-tip" hidden></div>';
  }
  const canvas = host.querySelector('canvas');
  const marks = host.querySelector('.ruler-marks');
  const width = host.clientWidth;
  const height = host.clientHeight;
  const dpr = globalThis.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!view || !view.doc || view.view === 'web' || !width) { marks.innerHTML = ''; host.dataset.empty = 'true'; return; }
  delete host.dataset.empty;
  const z = view.zoom || 1;
  const p = view.pageSize();
  const hostRect = host.getBoundingClientRect();
  const stackRect = view.stack.getBoundingClientRect();
  const x0 = stackRect.left - hostRect.left + (p.x ?? 0) * z; // the page's left edge in ruler px
  const px = (layout) => x0 + layout * z;
  const cs = getComputedStyle(host);
  const ink = cs.color || '#555';
  const paper = cs.getPropertyValue('--ruler-paper').trim() || '#ffffff';
  const margin = cs.getPropertyValue('--ruler-margin').trim() || 'rgba(0,0,0,.12)';
  const band = { top: 4, bottom: height - 4 };
  // The paper and its margins.
  ctx.fillStyle = margin;
  ctx.fillRect(px(0), band.top, p.width * z, band.bottom - band.top);
  ctx.fillStyle = paper;
  ctx.fillRect(px(p.left), band.top, (p.width - p.left - p.right) * z, band.bottom - band.top);
  // The ticks, measured from the left margin (as in a word processor): negative to the left.
  const u = UNIT[unit] ?? UNIT.mm;
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = 1;
  ctx.font = `${Math.max(8, Math.min(10, height * 0.42))}px ${cs.fontFamily || 'sans-serif'}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const step = u.minor * u.px;
  // Thin out the labels when zoomed far out.
  let labelEvery = u.major;
  while (labelEvery * u.px * z < 28) labelEvery *= 2;
  const startUnits = Math.ceil(-p.left / step) * u.minor;
  const endUnits = (p.width - p.left) / u.px;
  ctx.beginPath();
  for (let value = startUnits; value <= endUnits + 1e-6; value = Math.round((value + u.minor) * 1e6) / 1e6) {
    const x = Math.round(px(p.left + value * u.px)) + 0.5;
    const isMajor = Math.abs(value / u.major - Math.round(value / u.major)) < 1e-6;
    const isLabel = Math.abs(value / labelEvery - Math.round(value / labelEvery)) < 1e-6;
    if (isLabel && value !== 0) {
      ctx.fillText(u.label(Math.abs(Math.round(value * 100) / 100)), x, height / 2);
      continue;
    }
    if (step * z < 3 && !isMajor) continue;
    const len = isMajor ? height * 0.36 : Math.abs(value / (u.major / 2) - Math.round(value / (u.major / 2))) < 1e-6 ? height * 0.24 : height * 0.14;
    ctx.moveTo(x, height / 2 - len / 2);
    ctx.lineTo(x, height / 2 + len / 2);
  }
  ctx.stroke();
  // The handles: margins (edges of the shaded area) and the paragraph's indents.
  const block = caretBlock(view, lastRange);
  const parts = [
    `<span class="ruler-margin-edge" data-ruler="marginLeft" style="left:${px(p.left)}px" title="${t('ruler.marginLeft')}"></span>`,
    `<span class="ruler-margin-edge" data-ruler="marginRight" style="left:${px(p.width - p.right)}px" title="${t('ruler.marginRight')}"></span>`,
  ];
  if (block) {
    const ind = indentsOf(view, block);
    parts.push(
      `<span class="ruler-indent first" data-ruler="first" style="left:${px(p.left + ind.first)}px" title="${t('ruler.firstIndent')}"></span>`,
      `<span class="ruler-indent left" data-ruler="left" style="left:${px(p.left + ind.left)}px" title="${t('ruler.leftIndent')}"></span>`,
      `<span class="ruler-indent right" data-ruler="right" style="left:${px(p.width - p.right - ind.right)}px" title="${t('ruler.rightIndent')}"></span>`,
      ...tabsOf(block).map((tab, i) => `<span class="ruler-tab ${tab.kind}" data-ruler="tab" data-tab-index="${i}" style="left:${px(p.left + tab.pos * PT)}px" title="${t('ruler.tab', { kind: t(`tabs.kind.${tab.kind}`), value: fmtValue(tab.pos * PT, unit) })}"></span>`),
    );
  }
  parts.push(`<button type="button" class="ruler-tabkind ${tabKind}" data-ruler-tabkind title="${t('ruler.tabKind', { kind: t(`tabs.kind.${tabKind}`) })}" aria-label="${t('ruler.tabKind', { kind: t(`tabs.kind.${tabKind}`) })}"><span></span></button>`);
  host.title = block ? t('ruler.addTab') : '';
  if (!drag) marks.innerHTML = parts.join('');
}

/** A press on the ruler: drags a margin edge or an indent marker. */
export function rulerPointerDown(app, event) {
  const handle = event.target.closest('[data-ruler]');
  const view = app.view();
  if (!view || event.button !== 0) return;
  if (event.target.closest('[data-ruler-tabkind]')) {
    event.preventDefault();
    tabKind = KINDS[(KINDS.indexOf(tabKind) + 1) % KINDS.length];
    app.renderRuler();
    return;
  }
  if (!handle) { addTabAt(app, view, event); return; }
  if (handle.dataset.ruler === 'tab') { dragTab(app, view, handle, event); return; }
  event.preventDefault();
  const kind = handle.dataset.ruler;
  const host = handle.closest('#ruler');
  const tip = host.querySelector('.ruler-tip');
  const z = view.zoom || 1;
  const p = view.pageSize();
  const unit = app.settings().unit;
  const u = UNIT[unit] ?? UNIT.mm;
  const range = app.lastRange();
  const block = caretBlock(view, range);
  const ind = block ? indentsOf(view, block) : null;
  const startX = event.clientX;
  const startLeft = parseFloat(handle.style.left);
  // The value being dragged, in layout px, measured as the user sees it.
  const origin = {
    marginLeft: p.left,
    marginRight: p.width - p.right,
    first: p.left + (ind?.first ?? 0),
    left: p.left + (ind?.left ?? 0),
    right: p.width - p.right - (ind?.right ?? 0),
  }[kind];
  drag = { kind };
  handle.classList.add('dragging');
  handle.setPointerCapture?.(event.pointerId);
  let value = origin;
  const limit = (v) => {
    switch (kind) {
      case 'marginLeft': return Math.max(0, Math.min(p.width - p.right - 24 * MM, v));
      case 'marginRight': return Math.max(p.left + 24 * MM, Math.min(p.width, v));
      case 'first': return Math.max(0, Math.min(p.width - p.right - 12 * MM, v));
      // The paragraph's own left margin cannot go below zero (a list keeps its own indent).
      case 'left': return Math.max(origin - (ind?.ownLeft ?? 0), Math.min(p.width - p.right - 12 * MM, v));
      default: return Math.max(p.left + 12 * MM, Math.min(origin + (ind?.ownRight ?? 0), v));
    }
  };
  const describe = () => {
    if (kind === 'marginLeft') return `${t('ruler.marginLeft')}: ${fmtValue(value, unit)}`;
    if (kind === 'marginRight') return `${t('ruler.marginRight')}: ${fmtValue(p.width - value, unit)}`;
    if (kind === 'right') return `${t('ruler.rightIndent')}: ${fmtValue(p.width - p.right - value, unit)}`;
    return `${t(kind === 'first' ? 'ruler.firstIndent' : 'ruler.leftIndent')}: ${fmtValue(value - p.left, unit)}`;
  };
  const move = (e) => {
    let v = origin + (e.clientX - startX) / z;
    if (!e.altKey) {
      // Snap the distance shown to the user (from the margin for indents, from the edge for margins).
      const base = kind === 'marginLeft' ? 0 : kind === 'marginRight' ? p.width : kind === 'right' ? p.width - p.right : p.left;
      v = base + round(v - base, u.snap * u.px);
    }
    value = limit(v);
    handle.style.left = `${startLeft + (value - origin) * z}px`;
    tip.hidden = false;
    tip.textContent = describe();
    tip.style.left = handle.style.left;
  };
  const up = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', up);
    handle.removeEventListener('pointercancel', up);
    handle.classList.remove('dragging');
    tip.hidden = true;
    drag = null;
    if (Math.abs(value - origin) < 0.01) { app.renderRuler(); return; }
    const mm = (pxValue) => Math.round(pxValue / MM * 10) / 10;
    const toPt = (pxValue) => Math.round(pxValue / PT * 10) / 10;
    if (kind === 'marginLeft') app.changeModel('margins', (m) => { m.page.marginLeft = mm(value); });
    else if (kind === 'marginRight') app.changeModel('margins', (m) => { m.page.marginRight = mm(p.width - value); });
    else if (block && ind) {
      if (range) { getSelection().removeAllRanges(); getSelection().addRange(range); }
      const delta = value - origin;
      app.edit('indent', (r) => {
        if (kind === 'first') fmt.setIndent(r, 'first', toPt(ind.first + delta - ind.left));
        else if (kind === 'left') {
          // The hanging marker: the left indent moves, the first line stays where it is.
          fmt.setIndent(r, 'left', Math.max(0, toPt(ind.ownLeft + delta)));
          fmt.setIndent(r, 'first', toPt(ind.first - ind.left - delta));
        } else fmt.setIndent(r, 'right', Math.max(0, toPt(ind.ownRight - delta)));
      });
      app.rememberRange();
    }
    app.renderRuler();
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', up);
  handle.addEventListener('pointercancel', up);
}

/** Puts the remembered caret back and gives its paragraph these tab stops. */
function applyTabs(app, range, tabs) {
  if (range) { getSelection().removeAllRanges(); getSelection().addRange(range); }
  app.edit('tabs', (r) => { for (const block of fmt.selectedBlocks(r)) setTabsOf(block, tabs); });
  app.view()?.layout();
  app.rememberRange();
  app.renderRuler();
}

/** The ruler position (layout px from the page's left edge) under the pointer. */
function rulerX(view, host, clientX) {
  const p = view.pageSize();
  const z = view.zoom || 1;
  const stackLeft = view.stack.getBoundingClientRect().left + (p.x ?? 0) * z;
  return (clientX - stackLeft) / z;
}

/** A click on the ruler inside the text area: a tab stop of the chosen kind there. */
function addTabAt(app, view, event) {
  const range = app.lastRange();
  const block = caretBlock(view, range);
  if (!block) return;
  const host = event.target.closest('#ruler');
  const p = view.pageSize();
  const u = UNIT[app.settings().unit] ?? UNIT.mm;
  let x = rulerX(view, host, event.clientX) - p.left;
  if (!event.altKey) x = round(x, u.snap * u.px);
  if (x <= 0 || x > p.width - p.left - p.right) return;
  event.preventDefault();
  const pos = Math.round((x / PT) * 10) / 10;
  const tabs = tabsOf(block).filter((tab) => Math.abs(tab.pos - pos) > 0.5);
  tabs.push({ pos, kind: tabKind, leader: '' });
  applyTabs(app, range, tabs);
}

/** Drags a tab stop along the ruler; dragged down or up off the ruler, it goes. */
function dragTab(app, view, handle, event) {
  event.preventDefault();
  const range = app.lastRange();
  const block = caretBlock(view, range);
  if (!block) return;
  const host = handle.closest('#ruler');
  const tip = host.querySelector('.ruler-tip');
  const p = view.pageSize();
  const z = view.zoom || 1;
  const unit = app.settings().unit;
  const u = UNIT[unit] ?? UNIT.mm;
  const tabs = tabsOf(block);
  const index = Number(handle.dataset.tabIndex);
  const tab = tabs[index];
  if (!tab) return;
  const startX = event.clientX;
  const startLeft = parseFloat(handle.style.left);
  const origin = tab.pos * PT;
  const hostRect = host.getBoundingClientRect();
  let value = origin;
  let away = false;
  drag = { kind: 'tab' };
  handle.classList.add('dragging');
  try { handle.setPointerCapture?.(event.pointerId); } catch { /* a pointer that is not down (a test's) */ }
  const move = (e) => {
    let v = origin + (e.clientX - startX) / z;
    if (!e.altKey) v = round(v, u.snap * u.px);
    value = Math.max(0, Math.min(p.width - p.left - p.right, v));
    away = e.clientY < hostRect.top - 14 || e.clientY > hostRect.bottom + 14;
    handle.classList.toggle('removing', away);
    handle.style.left = `${startLeft + (value - origin) * z}px`;
    tip.hidden = false;
    tip.textContent = away ? t('tabs.remove') : `${t(`tabs.kind.${tab.kind}`)}: ${fmtValue(value, unit)}`;
    tip.style.left = handle.style.left;
  };
  const up = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', up);
    handle.removeEventListener('pointercancel', up);
    handle.classList.remove('dragging');
    tip.hidden = true;
    drag = null;
    if (away) { tabs.splice(index, 1); applyTabs(app, range, tabs); return; }
    if (Math.abs(value - origin) < 0.01) { app.renderRuler(); return; }
    tab.pos = Math.round((value / PT) * 10) / 10;
    applyTabs(app, range, tabs.filter((other, i) => i === index || Math.abs(other.pos - tab.pos) > 0.5));
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', up);
  handle.addEventListener('pointercancel', up);
}


/**
 * Draws the vertical ruler beside the pages: every page on screen gets its own scale, measured from its
 * top margin (as in a word processor), with its top and bottom margins shaded.
 */
export function drawVRuler(host, view, { unit = 'mm' } = {}) {
  if (!host) return;
  if (!host.querySelector('canvas')) host.insertAdjacentHTML('afterbegin', '<canvas class="ruler-canvas"></canvas>');
  const canvas = host.querySelector('canvas');
  const width = host.clientWidth;
  const height = host.clientHeight;
  const dpr = globalThis.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!view || !view.doc || view.view === 'web' || !height) { host.dataset.empty = 'true'; return; }
  delete host.dataset.empty;
  const z = view.zoom || 1;
  const hostRect = host.getBoundingClientRect();
  const stackRect = view.stack.getBoundingClientRect();
  const cs = getComputedStyle(host);
  const ink = cs.color || '#555';
  const paper = cs.getPropertyValue('--ruler-paper').trim() || '#ffffff';
  const margin = cs.getPropertyValue('--ruler-margin').trim() || 'rgba(0,0,0,.12)';
  const u = UNIT[unit] ?? UNIT.mm;
  const step = u.minor * u.px;
  let labelEvery = u.major;
  while (labelEvery * u.px * z < 28) labelEvery *= 2;
  const band = { left: 4, right: width - 4 };
  ctx.font = `${Math.max(8, Math.min(10, width * 0.42))}px ${cs.fontFamily || 'sans-serif'}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  const boxes = view.boxes?.length ? view.boxes : [{ top: 0, p: view.pageSize() }];
  for (const box of boxes) {
    const p = box.p;
    const y0 = stackRect.top - hostRect.top + box.top * z;   // the page's top edge in ruler px
    if (y0 > height || y0 + p.height * z < 0) continue;   // not on screen
    const py = (layout) => y0 + layout * z;
    ctx.fillStyle = margin;
    ctx.fillRect(band.left, py(0), band.right - band.left, p.height * z);
    ctx.fillStyle = paper;
    ctx.fillRect(band.left, py(p.top), band.right - band.left, (p.height - p.top - p.bottom) * z);
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    const startUnits = Math.ceil(-p.top / step) * u.minor;
    const endUnits = (p.height - p.top) / u.px;
    ctx.beginPath();
    for (let value = startUnits; value <= endUnits + 1e-6; value = Math.round((value + u.minor) * 1e6) / 1e6) {
      const y = Math.round(py(p.top + value * u.px)) + 0.5;
      if (y < -10 || y > height + 10) continue;
      const isMajor = Math.abs(value / u.major - Math.round(value / u.major)) < 1e-6;
      const isLabel = Math.abs(value / labelEvery - Math.round(value / labelEvery)) < 1e-6;
      if (isLabel && value !== 0) {
        ctx.fillText(u.label(Math.abs(Math.round(value * 100) / 100)), width / 2, y);
        continue;
      }
      if (step * z < 3 && !isMajor) continue;
      const len = isMajor ? width * 0.36 : Math.abs(value / (u.major / 2) - Math.round(value / (u.major / 2))) < 1e-6 ? width * 0.24 : width * 0.14;
      ctx.moveTo(width / 2 - len / 2, y);
      ctx.lineTo(width / 2 + len / 2, y);
    }
    ctx.stroke();
  }
}

/**
 * The mouse position on both rulers: a red line on the horizontal and on the vertical ruler follows the
 * pointer over the pages (and over the rulers themselves); it leaves with the pointer.
 */
export function installRulerMouse(root) {
  if (root.__rulerMouse) return;
  root.__rulerMouse = true;
  const lineOf = (ruler) => {
    let line = ruler.querySelector(':scope > .ruler-mouse');
    if (!line) { line = document.createElement('div'); line.className = 'ruler-mouse'; ruler.append(line); }
    return line;
  };
  const hide = () => { for (const r of root.querySelectorAll('#ruler, #ruler-v')) r.classList.remove('has-mouse'); };
  const inside = (rect, e) => e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
  root.addEventListener('pointermove', (e) => {
    const h = root.querySelector('#ruler');
    const v = root.querySelector('#ruler-v');
    const host = root.querySelector('#doc-host');
    if (!h || !v || !host || h.dataset.empty || root.classList.contains('no-ruler')) { hide(); return; }
    const over = [host, h, v].some((el) => inside(el.getBoundingClientRect(), e));
    if (!over && !e.buttons) { hide(); return; }
    const hr = h.getBoundingClientRect();
    const vr = v.getBoundingClientRect();
    const x = e.clientX - hr.left;
    const y = e.clientY - vr.top;
    lineOf(h).style.left = `${Math.round(x)}px`;
    lineOf(v).style.top = `${Math.round(y)}px`;
    h.classList.toggle('has-mouse', x >= 0 && x <= hr.width);
    v.classList.toggle('has-mouse', y >= 0 && y <= vr.height);
  });
  root.addEventListener('pointerleave', hide);
  document.addEventListener('pointerleave', hide);
}
