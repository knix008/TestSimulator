// The structure of a workbook: its sheets with what is on each (tables, pivot tables, charts, slicers,
// pictures, shapes, controls), and the names.
import { t } from '../i18n.js';
import { TYPE_ICONS, objectName } from '../slide/viewsui.js';
import { structureBody } from '../office/structure.js';
import { rangeName } from './refs.js';

const quoted = (name) => `'${name}'`;

export function sheetStructure(e) {
  const picked = e.selectedObject?.id ?? null;
  const sheets = e.book.sheets.map((s, i) => {
    const here = i === e.sheetIndex;
    const range = (r) => (typeof r === 'string' ? r : r ? rangeName(r) : '');
    const place = (r) => `goto:${quoted(s.name)}!${range(r)}`;
    const object = (kind, icon, words) => (o, n) => ({ id: `sheet.${s.name}.${kind}.${o.id}`, text: o.name || o.title || o.caption || o.alt || o.text || `${words} ${n + 1}`, icon, act: `sheetPart:${kind}:${i}:${o.id}`, current: here && picked === o.id });
    const shape = (el) => ({ id: `sheet.${s.name}.shape.${el.id}`, text: objectName(el), icon: TYPE_ICONS[el.type] ?? 'slShapes', act: `sheetPart:shape:${i}:${el.id}`, current: here && Boolean(e.shapes?.selection?.includes(el.id)), children: el.type === 'group' ? (el.children ?? []).map(shape) : [] });
    return {
      id: `sheet.${s.name}`, text: s.name, icon: s.hidden ? 'shHideSheet' : 'csvFile', act: `sheet:${i}`, current: here && !picked,
      meta: s.rows ? t('sheet.sheetSize', { rows: s.rows, cols: s.cols ?? 0 }) : '',
      children: [
        ...(s.tables ?? []).map((x) => ({ text: x.name, icon: 'table', meta: range(x.range), act: place(x.range) })),
        ...(s.pivots ?? []).filter((p) => p.range).map((p, n) => ({ text: p.name || `${t('sheet.structure.pivot')} ${n + 1}`, icon: 'shPivot', meta: range(p.range), act: place(p.range) })),
        ...(s.charts ?? []).map(object('chart', 'chartIcon', t('slide.kind.chart'))),
        ...(s.slicers ?? []).map(object('slicer', 'filter', t('sheet.structure.slicer'))),
        ...(s.images ?? []).map(object('image', 'picture', t('slide.kind.image'))),
        ...(s.shapes ?? []).map(shape),
        ...(s.controls ?? []).map(object('control', 'shMiscCheckbox', t('sheet.structure.control'))),
        ...(s.cameras ?? []).map(object('camera', 'picture', t('slide.kind.image'))),
      ],
    };
  });
  return structureBody([
    { id: 'sheet.sheets', name: t('sheet.panel.sheets'), rows: sheets },
    { id: 'sheet.names', name: t('sheet.panel.names'), rows: (e.book.names ?? []).map((n) => ({ text: n.name, icon: 'tag', meta: n.ref, act: `goto:${n.ref}` })) },
  ]);
}

/** Shows and selects an object of the structure ("chart:sheet:id"). */
export function showSheetPart(e, arg, showShape) {
  const [kind, sheet, ...id] = arg.split(':');
  const at = Number(sheet);
  if (kind === 'shape' || kind === 'image') { showShape(at, id.join(':')); return; }
  if (at !== e.sheetIndex) e.showSheet(at);
  const s = e.sheet;
  const o = (s[`${kind}s`] ?? []).find((x) => x.id === id.join(':') || String(x.id) === id.join(':'));
  if (!o) return;
  if (Number.isFinite(o.x) && Number.isFinite(o.y)) e.scrollIntoView(e.geo.rowAt(o.y * e.zoom + 1), e.geo.colAt(o.x * e.zoom + 1));
  e.selectObject({ kind, id: o.id });
}
