// View → Focus cell: the active cell's row and column tinted across the sheet, so the eye finds them on a
// wide table. A setting of the page (not of the file), remembered between sessions.
import { SheetEditor } from './sheeteditor.js';

const KEY = 'myomnidocs.sheet.focusCell';
let on = (() => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } })();

export const focusCellOn = () => on;

function paint(e, ctx) {
  if (!on || !e.geo || !e.sel?.active) return;
  const { r, c } = e.sel.active;
  const g = e.geo;
  const p = e.toView(g.x(c), g.y(r), r, c);
  const q = e.toView(g.x(c + 1), g.y(r + 1), r, c);
  ctx.save();
  ctx.beginPath();
  ctx.rect(e.hw, e.hh, e.viewW - e.hw, e.viewH - e.hh);
  ctx.clip();
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2563eb';
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = accent;
  ctx.fillRect(e.hw, p.y, e.viewW - e.hw, q.y - p.y);
  ctx.fillRect(p.x, e.hh, q.x - p.x, p.y - e.hh);
  ctx.fillRect(p.x, q.y, q.x - p.x, e.viewH - q.y);
  ctx.restore();
}
SheetEditor.hooks.over.push(paint);

export function focusCellPart({ ed, has, C }) {
  const commands = {
    'sh.focusCell': C('sheet.focusCell', 'shFocusCell', () => {
      on = !on;
      try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private mode: for this session */ }
      ed()?.draw();
      return on;
    }, { checked: () => has() && on }),
  };
  return { commands };
}
