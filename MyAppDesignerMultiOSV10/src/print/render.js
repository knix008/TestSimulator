// Printing: drawings laid out on sheets of paper. The main window draws the items to print (each top
// frame of a page, or a page without frames as a whole: { name, pageId, svg, box }); here each item is
// either fitted to one sheet, or printed at its actual size / a percentage and tiled over as many
// sheets as it needs. Every sheet has an optional header (file, item name, date) and footer (sheet
// number). Always on white paper. Pure SVG strings (the print popup previews and prints them).
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const FONT = "'Segoe UI', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', Arial, sans-serif";

/** Paper sizes in millimetres (portrait). */
export const PAPERS = { A3: { width: 297, height: 420 }, A4: { width: 210, height: 297 }, A5: { width: 148, height: 210 }, B4: { width: 250, height: 353 }, B5: { width: 176, height: 250 }, Letter: { width: 215.9, height: 279.4 }, Legal: { width: 215.9, height: 355.6 }, Tabloid: { width: 279.4, height: 431.8 } };
export const MARGINS = { none: 0, narrow: 6, normal: 12, wide: 20 };
export const RANGES = ['all', 'current', 'custom'];
export const FITS = ['fit', 'actual', 'percent'];
const MM = 96 / 25.4;

export function defaultPrintOptions() {
  return { printer: '', copies: 1, paper: 'A4', orientation: 'landscape', margin: 'normal', fit: 'fit', scale: 100, header: true, footer: true, headerText: '', footerText: '', background: true, center: true, range: 'all', from: 1, to: 999 };
}

/** The items chosen by the range: all, those of the current page, or from…to (1-based). */
export function selectItems(items, options, currentPageId = null) {
  if (options.range === 'current') return items.filter((item) => item.pageId === currentPageId);
  if (options.range === 'custom') {
    const from = Math.max(1, Math.round(Number(options.from) || 1));
    const to = Math.max(from, Math.round(Number(options.to) || from));
    return items.slice(from - 1, to);
  }
  return items;
}

/** Sheets to print: { pages: [{ svg, width, height, pageName }], count, paper }. */
/** A sheet's size and printable area (CSS pixels) for these options; `paper` in millimetres as laid out. */
export function sheetGeometry(options) {
  const o = { ...defaultPrintOptions(), ...options };
  const paper = PAPERS[o.paper] ?? PAPERS.A4;
  const landscape = o.orientation === 'landscape';
  const W = (landscape ? paper.height : paper.width) * MM;
  const H = (landscape ? paper.width : paper.height) * MM;
  const margin = (MARGINS[o.margin] ?? 12) * MM;
  const headH = o.header ? 26 : 0;
  const footH = o.footer ? 22 : 0;
  const area = { x: margin, y: margin + headH, w: W - margin * 2, h: H - margin * 2 - headH - footH };
  return { o, W, H, margin, headH, footH, area, paper: { width: landscape ? paper.height : paper.width, height: landscape ? paper.width : paper.height } };
}

/** The header (title left, `right` text right) and the footer (footer text, sheet n of total) of a sheet. */
function sheetFrame(g, { title, right, n, total, t, tile = '' }) {
  const { o, W, H, margin, headH, footH } = g;
  const header = o.header ? `<text x="${margin}" y="${margin + 14}" font-size="12" font-weight="700" fill="#111">${esc(o.headerText || title)}</text><text x="${W - margin}" y="${margin + 14}" font-size="11" fill="#555" text-anchor="end">${esc(right)}</text><line x1="${margin}" y1="${margin + headH - 6}" x2="${W - margin}" y2="${margin + headH - 6}" stroke="#bbb"/>` : '';
  const footer = o.footer ? `<line x1="${margin}" y1="${H - margin - footH + 4}" x2="${W - margin}" y2="${H - margin - footH + 4}" stroke="#ddd"/><text x="${margin}" y="${H - margin - 4}" font-size="10" fill="#777">${esc(o.footerText || 'MyAppDesigner')}</text><text x="${W - margin}" y="${H - margin - 4}" font-size="10" fill="#777" text-anchor="end">${esc(t('print.sheetOf', { n, total }))}${tile ? ` (${esc(tile)})` : ''}</text>` : '';
  return { header, footer };
}

const sheetOpen = (W, H) => `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W)}" height="${Math.round(H)}" viewBox="0 0 ${W.toFixed(2)} ${H.toFixed(2)}" font-family="${esc(FONT)}"><rect width="100%" height="100%" fill="#ffffff"/>`;

/**
 * Sheets of a help document: `sheets` are the HTML of each sheet's part of the document, laid out
 * `width` px wide and drawn at `zoom` (the scale); `css` is the document's CSS (scoped, docprint.js).
 */
export function renderDocSheets(sheets, options, { css = '', scope = 'mapd-doc', width, zoom = 1, title = '', language = 'ko', t = (key) => key, now = new Date() } = {}) {
  const g = sheetGeometry(options);
  const { o, W, H, area } = g;
  const date = now.toLocaleDateString(language === 'en' ? 'en-US' : 'ko-KR');
  const from = o.range === 'custom' ? Math.max(1, Math.round(Number(o.from) || 1)) : 1;
  const to = o.range === 'custom' ? Math.max(from, Math.round(Number(o.to) || from)) : sheets.length;
  const chosen = sheets.slice(from - 1, to);
  const pages = chosen.map((html, index) => {
    const { header, footer } = sheetFrame(g, { title, right: date, n: index + 1, total: chosen.length, t });
    const style = index === 0 ? `<style>${css}</style>` : '';
    const body = `<foreignObject x="${area.x.toFixed(2)}" y="${area.y.toFixed(2)}" width="${area.w.toFixed(2)}" height="${area.h.toFixed(2)}"><div xmlns="http://www.w3.org/1999/xhtml" class="${scope}" style="width:${(width ?? area.w / zoom).toFixed(2)}px;zoom:${zoom}">${style}<main>${html}</main></div></foreignObject>`;
    return { svg: `${sheetOpen(W, H)}${header}${body}${footer}</svg>`, width: W, height: H, pageName: title };
  });
  return { pages, count: pages.length, total: sheets.length, paper: g.paper };
}

export function renderPrintSheets(items, options, { title = '', currentPageId = null, language = 'ko', t = (key) => key, now = new Date() } = {}) {
  const g = sheetGeometry(options);
  const { o, W, H, area } = g;
  const date = now.toLocaleDateString(language === 'en' ? 'en-US' : 'ko-KR');
  const sheets = [];
  for (const item of selectItems(items, o, currentPageId)) {
    const box = item.box;
    if (!box || box.w <= 0 || box.h <= 0) continue;
    const tiles = [];
    if (o.fit === 'fit') {
      const scale = Math.min(area.w / box.w, area.h / box.h);
      tiles.push({ vx: box.x, vy: box.y, vw: box.w, vh: box.h, w: box.w * scale, h: box.h * scale });
    } else {
      const scale = o.fit === 'actual' ? 1 : Math.max(0.1, (Number(o.scale) || 100) / 100);
      const tw = area.w / scale;
      const th = area.h / scale;
      const cols = Math.max(1, Math.ceil(box.w / tw - 0.001));
      const rows = Math.max(1, Math.ceil(box.h / th - 0.001));
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const vw = Math.min(tw, box.w - c * tw);
        const vh = Math.min(th, box.h - r * th);
        tiles.push({ vx: box.x + c * tw, vy: box.y + r * th, vw, vh, w: vw * scale, h: vh * scale, tile: `${r + 1}-${c + 1}` });
      }
    }
    const inner = String(item.svg).replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    for (const tile of tiles) {
      const x = o.center ? area.x + (area.w - tile.w) / 2 : area.x;
      const y = o.center && o.fit === 'fit' ? area.y + (area.h - tile.h) / 2 : area.y;
      sheets.push({ item, tile, x, y, inner });
    }
  }
  const count = sheets.length;
  const pages = sheets.map(({ item, tile, x, y, inner }, index) => {
    const { header, footer } = sheetFrame(g, { title, right: `${item.name} · ${date}`, n: index + 1, total: count, t, tile: tile.tile });
    const backdrop = o.background && item.background ? `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${tile.w.toFixed(2)}" height="${tile.h.toFixed(2)}" fill="${esc(item.background)}"/>` : '';
    const svg = `${sheetOpen(W, H)}${header}${backdrop}<svg x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${tile.w.toFixed(2)}" height="${tile.h.toFixed(2)}" viewBox="${tile.vx.toFixed(2)} ${tile.vy.toFixed(2)} ${tile.vw.toFixed(2)} ${tile.vh.toFixed(2)}" preserveAspectRatio="xMidYMid meet" overflow="hidden">${inner}</svg>${footer}</svg>`;
    return { svg, width: W, height: H, pageName: item.name };
  });
  return { pages, count, paper: g.paper };
}
