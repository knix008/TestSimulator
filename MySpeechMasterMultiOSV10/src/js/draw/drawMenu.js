// Menus of the draw package: the Draw menu of the menu bar and the ink rows of the object
// context menu.
import { t } from '../core/i18n.js';
import { icon } from '../editor/uiIcons.js';
import { item } from '../editor/commands.js';
import { draw, selectPen } from './drawMode.js';
import { penIcon, penMenu } from './drawBar.js';

const SEP = { separator: true };

export function drawMenuItems() {
  const pens = draw.pens.map((p) => ({ label: `${t(`draw.tool.${p.tool}`)} · ${p.effect && p.effect !== 'none' ? t(`draw.fx.${p.effect}`) : p.color} · ${p.width} px`, icon: penIcon(p), checked: draw.tool === 'pen' && draw.penId === p.id, action: () => selectPen(p.id), submenu: undefined }));
  return [
    item('drawTab'), SEP,
    item('drawSelect'), item('drawLasso'),
    { label: t('draw.eraser'), icon: icon('drawEraser'), submenu: [item('drawEraser'), SEP, item('drawEraserStroke'), item('drawEraserPoint'), item('drawEraserSegment')] }, SEP,
    item('drawPen'), item('drawPencil'), item('drawHighlighter'),
    { label: t('draw.pens'), icon: icon('drawPen'), submenu: [...pens, SEP, ...(draw.pen ? [{ label: t('draw.currentPen'), icon: penIcon(draw.pen), submenu: penMenu(draw.pen) }] : []), item('drawAddPen'), item('drawAddPencil'), item('drawAddHighlighter'), item('drawPenSettings'), item('drawRemovePen')] }, SEP,
    item('drawTouch'), item('drawRuler'), SEP,
    item('drawInkToShape'), item('drawConvertShape'), item('drawInkToText'), item('drawInkToMath'), SEP,
    item('drawReplay'), item('drawAddReplay'), SEP,
    item('drawClearInk'), item('drawOptions'),
  ];
}

export function inkContextItems(el) {
  if (el?.type !== 'ink') return [];
  return [item('drawReplay'), item('drawAddReplay'), item('drawConvertShape'), item('drawInkToText'), item('drawInkToMath'), SEP];
}
