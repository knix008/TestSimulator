// Small forms of the PDF editor: the column of names is as wide as the longest name needs, in any language.
import { formDialog as form } from '../ui/dialog.js';

export { confirmDialog, openDialog } from '../ui/dialog.js';

let pen = null;
function textWidth(text) {
  pen ??= document.createElement('canvas').getContext('2d');
  const look = getComputedStyle(document.body);
  pen.font = `${look.fontWeight} ${look.fontSize} ${look.fontFamily}`;
  return pen.measureText(text).width;
}

/** formDialog, with room for the names (at most 300 pixels) added to the width of the window. */
export function formDialog(params) {
  const usual = params.labelWidth ?? 150;
  const names = params.fields.filter((f) => !['tab', 'head'].includes(f.type)).map((f) => textWidth(f.label ?? ''));
  // The icon and its gap (24) stand before the name.
  const labelWidth = Math.round(Math.max(usual, Math.min(300, Math.max(0, ...names) + 34)));
  return form({ ...params, labelWidth, width: (params.width ?? 480) + (labelWidth - usual) * (params.columns ?? 1) });
}
