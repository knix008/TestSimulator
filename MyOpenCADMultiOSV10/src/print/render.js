// Printing: a picture of the 3D view laid out on sheets of paper. The picture is
// either fitted to one sheet, or printed at its actual size (96 dpi) / a
// percentage and tiled over as many sheets as it needs. Every sheet has an
// optional header (title, date) and footer (sheet number). Always on white,
// whatever the theme. Pure SVG strings (the print popup previews and prints them).

/** Paper sizes in millimetres (portrait). */
export const PAPERS = { A3: { width: 297, height: 420 }, A4: { width: 210, height: 297 }, A5: { width: 148, height: 210 }, B4: { width: 250, height: 353 }, B5: { width: 176, height: 250 }, Letter: { width: 215.9, height: 279.4 }, Legal: { width: 215.9, height: 355.6 }, Tabloid: { width: 279.4, height: 431.8 } };
export const MARGINS = { none: 0, narrow: 6, normal: 12, wide: 20 };
export const FITS = ['fit', 'actual', 'percent'];
const MM = 96 / 25.4;
const FONT = "'Segoe UI', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif";

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function defaultPrintOptions(language = 'ko') {
  return { printer: '', copies: 1, paper: language === 'en' ? 'Letter' : 'A4', orientation: 'landscape', margin: 'normal', fit: 'fit', scale: 100, header: true, footer: true, headerText: '', footerText: '', center: true };
}

/**
 * Sheets to print: { pages: [{ svg, width, height }], count, paper: { width, height } (mm, as oriented) }.
 * `image` = { src (a data URL), width, height } in pixels; without one there is nothing to print.
 */
export function renderPrintSheets(image, options, { title = '', language = 'ko', t = (key) => key, now = new Date() } = {}) {
  const o = { ...defaultPrintOptions(language), ...options };
  const paper = PAPERS[o.paper] ?? PAPERS.A4;
  const landscape = o.orientation === 'landscape';
  const W = (landscape ? paper.height : paper.width) * MM;
  const H = (landscape ? paper.width : paper.height) * MM;
  const margin = (MARGINS[o.margin] ?? 12) * MM;
  const headH = o.header ? 26 : 0;
  const footH = o.footer ? 22 : 0;
  const area = { x: margin, y: margin + headH, w: W - margin * 2, h: H - margin * 2 - headH - footH };
  const size = { width: landscape ? paper.height : paper.width, height: landscape ? paper.width : paper.height };
  const iw = Number(image?.width) || 0;
  const ih = Number(image?.height) || 0;
  if (!image?.src || !iw || !ih || area.w <= 0 || area.h <= 0) return { pages: [], count: 0, paper: size };

  const tiles = [];
  if (o.fit === 'fit') {
    const scale = Math.min(area.w / iw, area.h / ih);
    tiles.push({ vx: 0, vy: 0, vw: iw, vh: ih, w: iw * scale, h: ih * scale });
  } else {
    const scale = o.fit === 'actual' ? 1 : Math.max(0.1, (Number(o.scale) || 100) / 100);
    const tw = area.w / scale;
    const th = area.h / scale;
    const cols = Math.max(1, Math.ceil(iw / tw - 0.001));
    const rows = Math.max(1, Math.ceil(ih / th - 0.001));
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const vw = Math.min(tw, iw - c * tw);
      const vh = Math.min(th, ih - r * th);
      tiles.push({ vx: c * tw, vy: r * th, vw, vh, w: vw * scale, h: vh * scale, tile: cols * rows > 1 ? `${r + 1}-${c + 1}` : '' });
    }
  }

  const date = now.toLocaleDateString(language === 'en' ? 'en-US' : 'ko-KR');
  const count = tiles.length;
  const pages = tiles.map((tile, index) => {
    const x = o.center ? area.x + (area.w - tile.w) / 2 : area.x;
    const y = o.center && o.fit === 'fit' ? area.y + (area.h - tile.h) / 2 : area.y;
    const header = o.header ? `<text x="${margin}" y="${margin + 14}" font-size="12" font-weight="700" fill="#111">${esc(o.headerText || title)}</text><text x="${W - margin}" y="${margin + 14}" font-size="11" fill="#555" text-anchor="end">${esc(date)}</text><line x1="${margin}" y1="${margin + headH - 6}" x2="${W - margin}" y2="${margin + headH - 6}" stroke="#bbb"/>` : '';
    const footer = o.footer ? `<line x1="${margin}" y1="${H - margin - footH + 4}" x2="${W - margin}" y2="${H - margin - footH + 4}" stroke="#ddd"/><text x="${margin}" y="${H - margin - 4}" font-size="10" fill="#777">${esc(o.footerText || 'MyOpenCAD')}</text><text x="${W - margin}" y="${H - margin - 4}" font-size="10" fill="#777" text-anchor="end">${esc(t('print.sheetOf', { n: index + 1, total: count }))}${tile.tile ? ` (${esc(tile.tile)})` : ''}</text>` : '';
    const picture = `<svg x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${tile.w.toFixed(2)}" height="${tile.h.toFixed(2)}" viewBox="${tile.vx.toFixed(2)} ${tile.vy.toFixed(2)} ${tile.vw.toFixed(2)} ${tile.vh.toFixed(2)}" preserveAspectRatio="xMidYMid meet" overflow="hidden"><image href="${esc(image.src)}" x="0" y="0" width="${iw}" height="${ih}" preserveAspectRatio="none"/></svg>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W)}" height="${Math.round(H)}" viewBox="0 0 ${W.toFixed(2)} ${H.toFixed(2)}" font-family="${esc(FONT)}"><rect width="100%" height="100%" fill="#ffffff"/>${header}${picture}${footer}</svg>`;
    return { svg, width: W, height: H };
  });
  return { pages, count, paper: size };
}
