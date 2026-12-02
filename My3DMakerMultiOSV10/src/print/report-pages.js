// The analysis report laid out on the chosen paper (pure: no DOM, tested in Node).
//
// The main window sends what the report holds (sim/report.js reportContent): the title lines, a picture of
// the 3D view with its colour scale, tables of rows and charts as SVG. Here they flow into the printable
// area of as many pages as they need: a table goes on over the page break (its title repeated, marked as
// continued), a picture or a chart that does not fit in what is left of a page starts the next one.
// Everything is in millimetres; each page is a group of SVG for print/sheet.js's page frame.

/** Font sizes (mm) and the heights of a table row and of the gaps. */
const FS = { title: 6.4, system: 3.9, head: 3.6, row: 2.8, small: 2.5 };
const ROW = 5.2;
const GAP = 4.5;
/** The running header and the footer, mm. */
const RUN_H = 7;
const FOOT_H = 6;

const n = (v) => +Number(v).toFixed(3);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** About how wide a text is (mm) at font size fs: wide (CJK) characters a full em, others about half. */
export function textWidth(text, fs) {
  let w = 0;
  for (const ch of String(text ?? '')) w += /[ᄀ-ᇿ⺀-꓏가-힣豈-﫿︰-﹏＀-￯]/.test(ch) ? fs : fs * 0.56;
  return w;
}

/** The text cut to fit width mm at fs, with an ellipsis when cut. */
export function fitText(text, fs, width) {
  const s = String(text ?? '');
  if (textWidth(s, fs) <= width) return s;
  let out = '';
  for (const ch of s) {
    if (textWidth(`${out}${ch}…`, fs) > width) break;
    out += ch;
  }
  return `${out}…`;
}

/** The report's parts that can be left out, and their defaults (all in). */
export const REPORT_PARTS = ['image', 'legend', 'results', 'model', 'conditions', 'charts'];

/**
 * content: { title, system, date, footer, image: { url, aspect } | null,
 *            legend: { title, unit, stops: [{ color, label }] (top = maximum) } | null,
 *            tables: [{ id, title, rows: [[name, value], …] }], charts: [{ svg }] }
 * area: { x, y, w, h } — the printable area of the page
 * options: { header, pageNumbers, include: { image, legend, results, model, conditions, charts } }
 * t: (key, vars) → text (report.continued, report.page)
 * Returns the pages, each { body } (SVG elements in page millimetres).
 */
export function layoutReport(content, area, options = {}, t = (k) => k) {
  const include = { ...Object.fromEntries(REPORT_PARTS.map((p) => [p, true])), ...(options.include ?? {}) };
  const header = options.header !== false;
  const numbers = options.pageNumbers !== false;
  const pages = [];
  let out = [];
  let y = area.y;
  // The bottom of the space for content on every page (the footer under it).
  const bottom = area.y + area.h - (numbers || content.footer ? FOOT_H : 0);
  const newPage = () => {
    pages.push(out);
    out = [];
    y = area.y;
    if (header) {
      // A running header on the pages after the first: the title and the system, a rule under them.
      const base = y + RUN_H - 2.6;
      out.push(`<text x="${n(area.x)}" y="${n(base)}" font-size="${FS.small}" fill="#333">${esc(fitText(content.title, FS.small, area.w * 0.6))}</text>`);
      out.push(`<text x="${n(area.x + area.w)}" y="${n(base)}" font-size="${FS.small}" fill="#555" text-anchor="end">${esc(fitText(content.system, FS.small, area.w * 0.38))}</text>`);
      out.push(`<line x1="${n(area.x)}" y1="${n(y + RUN_H)}" x2="${n(area.x + area.w)}" y2="${n(y + RUN_H)}" stroke="#2b4a8b" stroke-width="0.25"/>`);
      y += RUN_H + 3;
    }
  };
  const left = () => bottom - y;

  // The title block (first page).
  if (header) {
    y += FS.title;
    out.push(`<text x="${n(area.x)}" y="${n(y)}" font-size="${FS.title}" font-weight="700" fill="#111">${esc(fitText(content.title, FS.title, area.w * 0.7))}</text>`);
    out.push(`<text x="${n(area.x + area.w)}" y="${n(y)}" font-size="${FS.small + 0.4}" fill="#555" text-anchor="end">${esc(content.date)}</text>`);
    y += 5.6;
    out.push(`<text x="${n(area.x)}" y="${n(y)}" font-size="${FS.system}" fill="#2b4a8b">${esc(fitText(content.system, FS.system, area.w))}</text>`);
    y += 3;
    out.push(`<line x1="${n(area.x)}" y1="${n(y)}" x2="${n(area.x + area.w)}" y2="${n(y)}" stroke="#2b4a8b" stroke-width="0.4"/>`);
    y += GAP;
  }

  // The picture of the 3D view, with the colour scale beside it.
  if (include.image && content.image?.url) {
    const legend = include.legend && content.legend?.stops?.length ? content.legend : null;
    const legendW = legend ? Math.min(34, area.w * 0.22) : 0;
    const w = area.w - legendW;
    // As tall as the picture's shape asks, at most half the page (a page left too low: the next one).
    let h = Math.min(w / Math.max(0.2, content.image.aspect || 1.6), (bottom - area.y) * 0.55);
    if (h > left() && y > area.y + RUN_H + 4) newPage();
    h = Math.min(h, left());
    out.push(`<image href="${esc(content.image.url)}" x="${n(area.x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" preserveAspectRatio="xMidYMid meet"/>`);
    out.push(`<rect x="${n(area.x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="none" stroke="#bbb" stroke-width="0.25"/>`);
    if (legend) {
      const lx = area.x + w + 4;
      const lw = legendW - 4;
      out.push(`<text x="${n(lx)}" y="${n(y + 3.4)}" font-size="${FS.row}" font-weight="700">${esc(fitText(legend.title, FS.row, lw))}</text>`);
      out.push(`<text x="${n(lx)}" y="${n(y + 7)}" font-size="${FS.small}" fill="#555">${esc(fitText(legend.unit, FS.small, lw))}</text>`);
      const top = y + 9.5;
      const step = Math.max(3, (h - 10) / legend.stops.length);
      legend.stops.forEach((s, i) => {
        out.push(`<rect x="${n(lx)}" y="${n(top + i * step)}" width="5" height="${n(step * 0.96)}" fill="${esc(s.color)}"/>`);
        out.push(`<text x="${n(lx + 6.5)}" y="${n(top + i * step + step * 0.62)}" font-size="${FS.small}">${esc(fitText(s.label, FS.small, lw - 6.5))}</text>`);
      });
    }
    y += h + GAP;
  }

  // The tables: two columns, the names in about a third of the width.
  const nameW = Math.min(64, area.w * 0.34);
  for (const table of content.tables ?? []) {
    if (!include[table.id] || !table.rows?.length) continue;
    const title = (more) => {
      out.push(`<text x="${n(area.x)}" y="${n(y + FS.head)}" font-size="${FS.head}" font-weight="700" fill="#2b4a8b">${esc(more ? `${table.title} ${t('report.continued')}` : table.title)}</text>`);
      y += FS.head + 1.8;
    };
    // A title with not even two rows under it goes to the next page.
    if (left() < FS.head + 1.8 + 2 * ROW) newPage();
    title(false);
    table.rows.forEach((r, i) => {
      if (left() < ROW) { newPage(); title(true); }
      out.push(`<rect x="${n(area.x)}" y="${n(y)}" width="${n(area.w)}" height="${ROW}" fill="${i % 2 ? '#f3f5f9' : '#fff'}"/>`);
      out.push(`<text x="${n(area.x + 1.6)}" y="${n(y + 3.6)}" font-size="${FS.row}">${esc(fitText(r[0], FS.row, nameW - 3))}</text>`);
      out.push(`<text x="${n(area.x + nameW)}" y="${n(y + 3.6)}" font-size="${FS.row}">${esc(fitText(r[1], FS.row, area.w - nameW - 2))}</text>`);
      y += ROW;
    });
    y += GAP;
  }

  // The charts, each the page's width wide (at most a third of the page high).
  if (include.charts) {
    for (const c of content.charts ?? []) {
      const h = Math.min(area.w * 0.42, (bottom - area.y) / 3);
      if (h > left()) newPage();
      const svg = String(c.svg ?? '').replace(/<svg\b/, `<svg x="${n(area.x)}" y="${n(y)}" width="${n(area.w)}" height="${n(h)}"`);
      out.push(svg);
      y += h + GAP;
    }
  }
  pages.push(out);

  // Footers: the report's line in the middle, the page number at the right.
  const total = pages.length;
  return pages.map((items, i) => {
    const foot = [];
    const base = area.y + area.h - 1.2;
    if (content.footer) foot.push(`<text x="${n(area.x)}" y="${n(base)}" font-size="${FS.small}" fill="#888">${esc(fitText(content.footer, FS.small, area.w * 0.7))}</text>`);
    if (numbers) foot.push(`<text x="${n(area.x + area.w)}" y="${n(base)}" font-size="${FS.small}" fill="#888" text-anchor="end">${esc(t('report.page', { n: i + 1, total }))}</text>`);
    return { body: `<g font-family="Roboto, 'Noto Sans KR', sans-serif">${items.join('')}${foot.join('')}</g>` };
  });
}
