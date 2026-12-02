// package tables: what the PPTX writer needs from the page (io/formats.forExport).
//  * tables with Keynote extras PowerPoint has no style option for (several header / footer rows or
//    header columns, an alternating row colour, conditional highlighting) get `_tblBake`: per cell the
//    fill / text colour / bold those extras give, written as explicit cell formatting
//  * worksheets get `_sheet` (values + formulas, the cached results) and `_sheetPng` (the picture)
import { tableLook } from './styles.js';
import { worksheetSvg, sheetForExport, sheetSize } from './worksheet.js';

const toHex = (css) => {
  if (!css || typeof css !== 'string') return null;
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(css)) return css.toLowerCase();
  const m = /rgba?\(\s*(\d+)\D+(\d+)\D+(\d+)(?:\D+([\d.]+))?/i.exec(css);
  if (!m) return null;
  const a = m[4] === undefined ? 1 : Number(m[4]);
  return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}${a < 1 ? Math.round(a * 255).toString(16).padStart(2, '0') : ''}`;
};

export const needsBake = (e) => { const st = e.style || {}; return (st.header && (st.headerRows ?? 1) > 1) || (st.firstCol && (st.headerCols ?? 1) > 1) || (st.totalRow && (st.footerRows ?? 1) > 1) || !!st.bandColor || !!st.rules?.length; };

/** Cells whose look differs from what PowerPoint's own style options give → explicit values. */
export function bakeTable(e, theme) {
  if (!needsBake(e)) return null;
  const st = e.style;
  const plain = { ...e, style: { ...st, headerRows: 1, headerCols: 1, footerRows: 1, bandColor: null, rules: [] } };
  const want = tableLook(e, theme).looks, base = tableLook(plain, theme).looks;
  let any = false;
  const out = want.map((row, r) => row.map((lk, c) => {
    const b0 = base[r]?.[c];
    if (!lk || !b0) return null;
    const o = {};
    const f = typeof lk.fill === 'string' ? lk.fill : null, f0 = typeof b0.fill === 'string' ? b0.fill : null;
    if (f !== f0 && !lk.fill?.explicit) o.fill = toHex(f) || '#ffffff00';
    if (lk.color !== b0.color && lk.color) { o.color = toHex(lk.color); if (lk.forceColor) o.force = true; }
    if (lk.b && !b0.b) o.b = true;
    if (Object.keys(o).length) { any = true; return o; }
    return null;
  }));
  return any ? out : null;
}

function svgToPngBase64(svg, w, h) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve(c.toDataURL('image/png').split(',')[1]);
    };
    img.onerror = reject;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

/** Adds the export-only fields to every table / worksheet of a document copy. */
export async function prepareTablesForExport(doc, lang = 'en') {
  const lists = [];
  for (const s of doc.slides || []) lists.push(s.elements);
  const walk = async (list) => {
    for (const e of list || []) {
      if (e.type === 'table') { try { const b = bakeTable(e, doc.theme); if (b) e._tblBake = b; } catch (err) { console.warn('table bake', err); } }
      if (e.type === 'worksheet') {
        try {
          e._sheet = sheetForExport(e);
          const sz = sheetSize(e);
          e._sheetPng = await svgToPngBase64(worksheetSvg(e, doc.theme, lang), Math.max(8, Math.round(sz.w * 2)), Math.max(8, Math.round(sz.h * 2)));
        } catch (err) { console.warn('worksheet picture', err); }
      }
      if (e.children) await walk(e.children);
    }
  };
  for (const l of lists) await walk(l);
  return doc;
}
