// package tables: menu rows (Format › Table, the table's context menu).
import { t } from '../core/i18n.js';
import { icon } from '../editor/uiIcons.js';

const SEP = { separator: true };
const sub = (label, ic, items) => ({ label, icon: icon(ic), submenu: items });

export const borderItems = (item) => ['all', 'outside', 'inside', 'none', 'top', 'bottom', 'left', 'right', 'insideH', 'insideV', 'diagDown', 'diagUp'].map((k) => item(`tblBorder_${k}`));

/** Table Design + Table Layout rows. */
export function tableMenuItems(item) {
  return [
    item('tblStyles'), item('tblClear'), sub(t('tbl.borders'), 'tblBorder_all', () => [...borderItems(item), SEP, item('tblDrawTable'), item('tblEraser')]), SEP,
    sub(t('tbl.insert'), 'tblInsBelow', [item('tblInsertAbove'), item('tblInsertBelow'), item('tblInsertLeft'), item('tblInsertRight')]),
    sub(t('tbl.delete'), 'tblDelRows', [item('tblDeleteRows'), item('tblDeleteCols'), item('tblDeleteTable')]),
    sub(t('tbl.select'), 'tblSelTable', [item('tblSelectRow'), item('tblSelectCol'), item('tblSelectTable')]),
    item('tblMerge'), item('tblSplit'), item('tblDistributeRows'), item('tblDistributeCols'), item('tblCellMargins'), SEP,
    item('tblNumFmt'), item('tblFormula'), item('tblSortAsc'), item('tblSortDesc'), item('tblConditional'),
  ];
}
/** Context menu of a table: the Table menu as one submenu plus the most used rows. */
export function tableContextItems(el, item) {
  if (el?.type === 'worksheet') return [item('tblEditSheet'), SEP];
  if (el?.type !== 'table') return [];
  return [sub(t('tbl.insert'), 'tblInsBelow', [item('tblInsertAbove'), item('tblInsertBelow'), item('tblInsertLeft'), item('tblInsertRight')]),
    sub(t('tbl.delete'), 'tblDelRows', [item('tblDeleteRows'), item('tblDeleteCols'), item('tblDeleteTable')]),
    item('tblMerge'), item('tblSplit'), sub(t('tbl.borders'), 'tblBorder_all', () => borderItems(item)), sub(t('menu.table'), 'table', () => tableMenuItems(item)), SEP];
}
