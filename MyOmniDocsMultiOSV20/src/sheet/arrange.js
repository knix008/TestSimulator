// The spreadsheet's part of the document windows (src/suite/arrange.js): where a sheet is scrolled to, in rows
// and columns, so that two workbooks side by side scroll together line by line, and the Window submenu after
// New Window and Split in the View menu.
import { t } from '../i18n.js';
import { windowMenuItems } from '../suite/arrange.js';

/** The first row and column in view. */
export function sheetScroll(e) {
  const g = e.geo;
  return { row: g.rowAt(e.scroller.scrollTop), col: g.colAt(e.scrollX) };
}

/** Scrolls so that `row` and `col` are the first in view. */
export function setSheetScroll(e, { row, col }) {
  const g = e.geo;
  g.ensure(row + 80, col + 20);
  e.updateSpacer();
  e.scroller.scrollTop = g.y(row);
  e.scrollX = g.x(col);
}

export function arrangePart() {
  const extendMenus = (m, menuItems) => {
    if (!m.view) return m;
    const at = m.view.findIndex((i) => i?.id === 'sh.split');
    const sub = { label: t('submenu.window'), icon: 'winSwitch', items: windowMenuItems(menuItems, 'sheet') };
    if (at < 0) m.view.push('sep', sub); else m.view.splice(at + 1, 0, sub);
    return m;
  };
  return { commands: {}, extendMenus, cellMenuItems: () => [] };
}
