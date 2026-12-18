// Windows of a workbook: the split window (bars to drag into two or four panes that scroll on their own)
// and a new window of the same workbook (a second view in its own tab, kept in step with the first).

import { SheetEditor } from './sheeteditor.js';
import { t } from '../i18n.js';

const BAR = 5;

/** Splits at the active cell (above and left of it), or in the middle when that is the first cell. */
export function splitAt(e) {
  if (e.sheet.freeze?.rows || e.sheet.freeze?.cols) return false;
  const g = e.geo;
  const { r, c } = e.sel.active;
  const sl = e.scroller.scrollLeft; const st = e.scroller.scrollTop;
  const vx = g.x(c) - sl; const vy = g.y(r) - st;
  const w = e.viewW - e.hw; const h = e.viewH - e.hh;
  let x = vx > 20 && vx < w - 40 ? vx : (r === 0 && c === 0 ? Math.round(w / 2) : 0);
  let y = vy > 20 && vy < h - 40 ? vy : (r === 0 && c === 0 ? Math.round(h / 2) : 0);
  if (!x && !y) { x = Math.round(w / 2); y = Math.round(h / 2); }
  e.split = { x, y, sx: sl, sy: st };
  // The main pane keeps showing what was there.
  e.scroller.scrollLeft = sl + x;
  e.scroller.scrollTop = st + y;
  e.updateSpacer(); e.draw(); e.placeInput(); e.placeObjects();
  return true;
}

export function unsplit(e) {
  const s = e.split;
  if (!s) return;
  e.split = null;
  e.scroller.scrollLeft = Math.max(0, e.scroller.scrollLeft - s.x);
  e.scroller.scrollTop = Math.max(0, e.scroller.scrollTop - s.y);
  e.draw(); e.placeInput(); e.placeObjects();
}

function barAt(e, p) {
  const s = e.split;
  if (!s || e.sheet.freeze?.rows || e.sheet.freeze?.cols) return null;
  if (s.x && Math.abs(p.x - (e.hw + s.x)) <= BAR && p.y >= e.hh) return s.y && Math.abs(p.y - (e.hh + s.y)) <= BAR ? 'both' : 'x';
  if (s.y && Math.abs(p.y - (e.hh + s.y)) <= BAR && p.x >= e.hw) return 'y';
  return null;
}

function paintBars(e, ctx) {
  const s = e.split;
  if (!s || e.sheet.freeze?.rows || e.sheet.freeze?.cols) return;
  ctx.save();
  ctx.fillStyle = '#9aa3af';
  if (s.x) ctx.fillRect(e.hw + s.x - 2, 0, 4, e.viewH);
  if (s.y) ctx.fillRect(0, e.hh + s.y - 2, e.viewW, 4);
  ctx.restore();
}

/** Dragging a split bar; dropped at an edge, that bar goes. */
function onDown(e, event, p) {
  const which = barAt(e, p);
  if (!which) return false;
  const s = e.split;
  const move = (ev) => {
    const q = e.viewPoint(ev);
    const dx = which !== 'y' ? Math.max(0, Math.min(e.viewW - e.hw - 30, q.x - e.hw)) - s.x : 0;
    const dy = which !== 'x' ? Math.max(0, Math.min(e.viewH - e.hh - 30, q.y - e.hh)) - s.y : 0;
    s.x += dx; s.y += dy;
    e.scroller.scrollLeft += dx; e.scroller.scrollTop += dy;
    e.draw(); e.placeInput(); e.placeObjects();
  };
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    if (s.x < 12) { e.scroller.scrollLeft = Math.max(0, e.scroller.scrollLeft - s.x); s.x = 0; }
    if (s.y < 12) { e.scroller.scrollTop = Math.max(0, e.scroller.scrollTop - s.y); s.y = 0; }
    if (!s.x && !s.y) e.split = null;
    e.draw(); e.placeInput(); e.placeObjects();
    e.ctx.refresh(e, 'split');
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  return true;
}

/** The wheel over the first panes scrolls them (the main pane is the scroll box's own). */
function onWheel(e, event) {
  const s = e.split;
  if (!s || event.ctrlKey || event.metaKey || e.sheet.freeze?.rows || e.sheet.freeze?.cols) return false;
  const p = e.viewPoint(event);
  const inTop = s.y && p.y < e.hh + s.y; const inLeft = s.x && p.x < e.hw + s.x;
  if (!inTop && !inLeft) return false;
  event.preventDefault();
  const dx = event.shiftKey ? event.deltaY : event.deltaX; const dy = event.shiftKey ? 0 : event.deltaY;
  if (inLeft) s.sx = Math.max(0, (s.sx ?? 0) + dx); else e.scroller.scrollLeft += dx;
  if (inTop) s.sy = Math.max(0, (s.sy ?? 0) + dy); else e.scroller.scrollTop += dy;
  e.geo.ensure(e.geo.rowAt((s.sy ?? 0) + e.viewH) + 40, e.geo.colAt((s.sx ?? 0) + e.viewW) + 10);
  e.draw();
  return true;
}

const hover = (e, p) => ({ x: 'col-resize', y: 'row-resize', both: 'move' })[barAt(e, p)] ?? '';

SheetEditor.hooks.over.push(paintBars);
SheetEditor.hooks.down.push(onDown);
SheetEditor.hooks.wheel.push(onWheel);
SheetEditor.hooks.hover.push(hover);

export function windowsPart(ctx) {
  const { app, ed, has, C } = ctx;
  const commands = {
    'sh.split': C('sheet.pg.split', 'shPgSplit', () => {
      const e = ed();
      if (e.split) { unsplit(e); return; }
      if (!splitAt(e)) app.notify('info', t('sheet.pg.splitFrozen'));
    }, { checked: () => has() && Boolean(ed().split) }),
    'sh.newWindow': C('sheet.pg.newWindow', 'shPgNewWindow', async () => {
      const e = ed();
      const book = await app.core('sheet.snapshot', { id: e.id });
      await app.openSheetView(book, e.views().length + 2);
    }, { enabled: () => has() && Boolean(app.openSheetView) }),
  };
  const viewMenu = (menuItems) => menuItems(['sh.newWindow', 'sh.split']);
  return { commands, viewMenu };
}
