// The context menu: only what can be done with the thing under the pointer. Text (as in office programs)
// begins with its font, size and style; everything else is strips of icons.
import { showMenu, strips } from './ui/menu.js';
import { lookRow, listed } from './ui/look.js';
import { mdTools, pictureTools } from './markdownview.js';
import { usable } from './commands.js';

const SIZES = [6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 40, 54, 72];
const LOOK = ['bold', 'italic', 'underline', 'strike', 'sep', 'textColor', 'highlight', 'copyLook', 'pasteLook', 'clearFormat', 'sep', 'align_justify', 'align_left', 'align_center', 'align_right', 'sep', 'bullets', 'numbering', 'outlineOn', 'indentLess', 'indentMore'];
const TEXT = ['cut', 'copy', 'paste', 'pasteText', 'sep', 'charShape', 'paraShape', 'sep', 'hanja', 'link', 'memo', 'bookmark', 'symbol', 'sep', 'accept', 'reject'];
const TABLE = ['rowAbove', 'rowBelow', 'colLeft', 'colRight', 'rowDelete', 'colDelete', 'sep', 'merge', 'split', 'sameHeight', 'sameWidth', 'sep', 'cell_top', 'cell_center', 'cell_bottom', 'sep', 'formula', 'sumAuto', 'avgAuto', 'sortTable', 'fillSeries', 'clearCells', 'sep', 'tableStyle', 'cellBorder', 'tableProps', 'tableToText', 'tableDelete'];
const OBJECT = ['cut', 'copy', 'paste', 'delete', 'sep', 'editObject', 'objectProps', 'caption', 'sep', 'inline', 'wrap_square', 'wrap_topbottom', 'wrap_behind', 'wrap_front', 'sep', 'order_front', 'order_forward', 'order_backward', 'order_back', 'sep', 'flipH', 'flipV', 'turnRight', 'turnLeft', 'group', 'ungroup'];
const PICTURE = ['replacePicture', 'savePicture', 'realSize'];
const SEVERAL = ['left', 'center', 'right', 'top', 'middle', 'bottom', 'across', 'down'].map((k) => `arrange_${k}`);

export function contextMenu(app, event) {
  const at = { left: event.clientX, top: event.clientY };
  const d = app.doc;
  const items = (ids) => app.menus.list(...ids.filter((id) => id === 'sep' || app.commands[id]));
  if (d.kind === 'pdf') { showMenu(strips(items(['copy', 'areaSave', 'areaSelect', 'selectAll', 'find', 'sep', 'zoomIn', 'zoomOut', 'zoomWidth', 'zoomPage', 'sep', 'toHwp', 'toMarkdown', 'print', 'saveAs'])), at); return; }
  if (d.kind === 'md') { markdown(app, items, at); return; }
  const s = app.view.state;
  if (s.objs.length) {
    const more = s.objs.length > 1 ? SEVERAL : s.object?.type === 'picture' ? PICTURE : [];
    showMenu(strips(items([...OBJECT, 'sep', ...more])), at);
    return;
  }
  if (s.cells) { showMenu(strips(items(['cut', 'copy', 'paste', 'sep', ...TABLE])), at); return; }
  const f = s.format; const mixed = (k) => (f.char_mixed ?? []).includes(k);
  const styles = app.styles();
  const look = lookRow({
    font: mixed('font') ? '' : f.char.font, fonts: app.fonts(), setFont: (font) => app.run('set_char', { font }),
    size: mixed('size') ? 0 : f.char.size, sizes: SIZES, setSize: (size) => app.run('set_char', { size }),
    style: f.style?.id ?? f.style, styles: styles.map((x) => [x.id, x.label, x.kind === 'char' ? 'letterShape' : 'paraShape']), setStyle: (id) => app.run('apply_style', { id }),
  });
  const tools = items(LOOK);
  const words = TEXT.filter((id) => (id !== 'accept' && id !== 'reject') || usable(app, app.commands[id]) && app.changeHere?.());
  const names = listed(items(s.table ? [...words.slice(0, 12)] : words), tools.filter((x) => x !== 'sep'));
  const table = s.table ? strips(items(TABLE)) : [];
  showMenu([look, ...strips(listed(tools)), ...(table.length ? ['sep', ...table] : []), 'sep', ...names], at);
}
function markdown(app, items, at) {
  const v = app.doc.view;
  const tool = ([id, label, glyph]) => ({ id: `md.${id}`, label, icon: glyph, disabled: !v.allowed(id), checked: v.isOn(id) || undefined, run: () => v.deed(id) });
  const g = mdTools();
  if (v.ed.picked) { showMenu(strips([...items(['cut', 'copy']), 'sep', ...pictureTools().map(tool)]), at); return; }
  const table = v.ed.inTable() ? ['sep', ...g[3][3].map(tool)] : [];
  showMenu(strips([...items(['cut', 'copy', 'paste', 'selectAll']), 'sep', ...g[0][3].map(tool), ...(table.length ? table : ['sep', ...g[1][3].map(tool), 'sep', ...g[2][3].map(tool)])]), at);
}
