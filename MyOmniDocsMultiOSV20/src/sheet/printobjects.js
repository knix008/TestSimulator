// What lies over the cells, for the printed pages: charts, slicers, controls, linked pictures, shapes and
// pictures as HTML with their boxes (px at 100 %). The core puts each on the pages it reaches.
import { chartSvg } from '../office/chart.js';
import { slicerHtml } from './tables.js';
import { drawCamera, controlHtml } from './misc.js';
import { printedShapes, PRINT_CSS } from './shapelayer.js';
import { printedCells, printedNotes } from './printcells.js';
import { escapeHtml } from '../ui/dom.js';

/** The rules of the app's own style sheets for parts that are drawn with classes. */
function rulesFor(pattern) {
  const out = [];
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const r of rules) if (r.selectorText && pattern.test(r.selectorText)) out.push(r.cssText);
  }
  return out.join('\n');
}

/** Every object of the sheets that print: [{ sheet, x, y, w, h, html }]. */
async function objectsOf(e, sheets) {
  const out = [];
  for (const si of sheets) {
    const s = e.book.sheets[si];
    if (!s) continue;
    const add = (o, html) => out.push({ sheet: si, x: o.x, y: o.y, w: o.w, h: o.h, html });
    for (const c of s.charts ?? []) if (!c.invisible) add(c, chartSvg({ ...c, kind: c.type ?? c.kind }, c.w, c.h, { background: '#ffffff' }));
    for (const x of s.slicers ?? []) add(x, slicerHtml(x));
    for (const c of s.controls ?? []) if (!c.invisible && c.kind !== 'button' && c.type !== 'button') add(c, `<div class="sheet-control" style="width:100%;height:100%"><div class="sheet-object-body">${controlHtml(e, c)}</div></div>`);
    for (const c of s.cameras ?? []) { try { add(c, `<img alt="" style="width:100%;height:100%" src="${drawCamera(e, c, c.w, c.h, 2).toDataURL('image/png')}"/>`); } catch { /* a picture the browser does not let out */ } }
  }
  out.push(...await printedShapes(e, sheets));
  return out;
}

/** `sheet.printHtml` with the objects and their styles. */
export async function withObjects(e, args) {
  await e.shapes?.settled();
  const list = args.sheets === 'all' ? e.book.sheets.map((_, i) => i).filter((i) => !e.book.sheets[i].hidden) : Array.isArray(args.sheets) ? args.sheets : [args.sheet ?? e.sheetIndex];
  const at = args.sheet ?? e.sheetIndex;
  const objects = [...await objectsOf(e, list), ...printedNotes(e, list, escapeHtml)];
  const cells = await printedCells(e, args.selection ? list.filter((i) => i === at) : list, args.selection, at);
  const printed = await e.ctx.core('sheet.printHtml', { ...args, id: e.id, objects, cells });
  if (!objects.length) return printed;
  const css = `${PRINT_CSS} ${rulesFor(/\.(slicer-|misc-ctl|sheet-control|sheet-object-body)/)} .slicer-tool { visibility: hidden; }`;
  return { ...printed, html: printed.html.replace('</style>', () => `${css}</style>`) };
}
