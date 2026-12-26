// Things of a slide (or drawn on a sheet) as HTML that every editor and program reads, and HTML from anywhere
// as things of a slide: tables stay tables, formatted text stays text, pictures stay pictures; drawings go out
// as one picture of what was picked.
import { plainText, prepareShapes } from './render.js';
import { fillCssBackground } from './look.js';
import { imageCanvas, nodeImage, offPage } from './picture.js';
import { htmlBlocks, tabRows } from '../diagram/exchange.js';
import { escapeHtml } from '../ui/dom.js';

const r1 = (v) => Math.round(v * 10) / 10;
const PX = 4 / 3; // px a point

function runHtml(run) {
  if (run.text === undefined) return '';
  const css = [run.bold ? 'font-weight:bold' : '', run.italic ? 'font-style:italic' : '', run.underline || run.strike ? `text-decoration:${[run.underline ? 'underline' : '', run.strike ? 'line-through' : ''].filter(Boolean).join(' ')}` : '',
    /^#[0-9a-f]{6}$/i.test(run.color ?? '') ? `color:${run.color}` : '', run.size ? `font-size:${run.size}pt` : '', run.font ? `font-family:'${run.font}'` : ''].filter(Boolean).join(';');
  const text = escapeHtml(run.text).replace(/\n|\v/g, '<br>');
  const body = css ? `<span style="${escapeHtml(css)}">${text}</span>` : text;
  return /^(https?:|mailto:)/i.test(run.link ?? '') ? `<a href="${escapeHtml(run.link)}">${body}</a>` : body;
}

/** The paragraphs of a text, its lists as lists. */
export function bodyHtml(body) {
  let out = '';
  let list = '';
  const close = () => { if (list) out += `</${list}>`; list = ''; };
  for (const p of body?.paragraphs ?? []) {
    const words = (p.runs ?? []).map(runHtml).join('');
    const kind = p.bullet?.type === 'number' ? 'ol' : ['char', 'picture'].includes(p.bullet?.type) ? 'ul' : '';
    const css = [p.align && p.align !== 'left' ? `text-align:${p.align}` : '', p.level && !kind ? `margin-left:${p.level * 18}pt` : ''].filter(Boolean).join(';');
    if (kind !== list) { close(); if (kind) out += `<${kind}>`; list = kind; }
    out += kind ? `<li${css ? ` style="${css}"` : ''}>${words}</li>` : `<p${css ? ` style="${css}"` : ''}>${words || '<br>'}</p>`;
  }
  close();
  return out;
}

export function tableHtml(table) {
  const rows = table.rows.map((row) => `<tr>${row.map((cell) => {
    if (cell.hMerge || cell.vMerge) return '';
    const bg = cell.fill ? fillCssBackground(cell.fill, 1) : '';
    const span = `${cell.gridSpan > 1 ? ` colspan="${cell.gridSpan}"` : ''}${cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : ''}`;
    return `<td${span} style="border:0.5pt solid #a0a0a0;padding:2pt 5pt${/^#/.test(bg) ? `;background-color:${bg}` : ''}">${bodyHtml(cell.text) || '&nbsp;'}</td>`;
  }).join('')}</tr>`).join('');
  return `<table style="border-collapse:collapse">${rows}</table>`;
}

const tableText = (table) => table.rows.map((row) => row.map((cell) => plainText(cell.text).replace(/\s*\n\s*/g, ' ')).join('\t')).join('\n');

/** The box around everything drawn by the elements (points). */
function around(items) {
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const el of items) {
    const a = ((el.rot ?? 0) * Math.PI) / 180;
    const w = Math.abs(el.w * Math.cos(a)) + Math.abs(el.h * Math.sin(a)); const h = Math.abs(el.w * Math.sin(a)) + Math.abs(el.h * Math.cos(a));
    const pad = 3 + (el.line?.width ?? el.stroke?.width ?? 1) + (el.shadow || el.effects ? 10 : 0);
    const cx = el.x + el.w / 2; const cy = el.y + el.h / 2;
    x1 = Math.min(x1, cx - w / 2 - pad); x2 = Math.max(x2, cx + w / 2 + pad); y1 = Math.min(y1, cy - h / 2 - pad); y2 = Math.max(y2, cy + h / 2 + pad);
  }
  return { x: x1, y: y1, w: Math.max(4, x2 - x1), h: Math.max(4, y2 - y1) };
}

/** Elements drawn as one picture, nothing behind them: { src, width, height } (px at 96 dpi; twice as fine). */
export async function itemsPicture(pres, items) {
  const box = around(items);
  const list = JSON.parse(JSON.stringify(items)).map((el) => { const move = (x) => { x.x -= box.x; x.y -= box.y; (x.children ?? []).forEach(move); }; move(el); return el; });
  const small = { ...pres, width: box.w, height: box.h, slides: [], master: null, masters: null };
  const slide = { id: 'clip', layout: 'blank', hideMaster: true, elements: list };
  await prepareShapes({ slides: [slide] }).catch(() => {});
  const width = Math.max(4, Math.round(box.w * PX));
  const { host, node, height } = offPage(small, slide, width, { theme: pres.theme });
  try {
    node.style.background = 'transparent';
    const k = Math.min(2, 5000 / width, 5000 / height);
    return { src: imageCanvas(await nodeImage(node, Math.round(width * k), Math.round(height * k)), Math.round(width * k), Math.round(height * k), null).toDataURL('image/png'), width, height };
  } finally { host.remove(); }
}

const imageHtml = (src, w, h, alt = '') => `<img src="${src}" width="${Math.round(w)}" height="${Math.round(h)}" alt="${escapeHtml(alt)}">`;
const asImage = (src) => new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = src; });
const plainBox = (el) => el.text && !el.children && (el.type === 'text' || el.placeholder) && (!el.fill || el.fill.type === 'none') && !(el.line?.width > 0 && el.line.color);

/** What the picked elements put on the clipboard for the other editors and programs: { html, text, img }. */
export async function itemsOut(pres, items) {
  const list = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const text = list.map((el) => (el.type === 'table' ? tableText(el.table) : plainText(el.text))).filter(Boolean).join('\n');
  if (list.every((el) => el.type === 'table' || (el.type === 'image' && !el.crop && !el.rot) || plainBox(el))) {
    const images = list.filter((el) => el.type === 'image');
    const html = list.map((el) => (el.type === 'table' ? tableHtml(el.table) : el.type === 'image' ? `<p>${imageHtml(el.src, el.w * PX, el.h * PX, el.alt ?? el.name ?? '')}</p>` : bodyHtml(el.text))).join('');
    return { html, text, img: images.length === 1 && list.length === 1 ? await asImage(images[0].src) : null };
  }
  const p = await itemsPicture(pres, items);
  return { html: `<p>${imageHtml(p.src, p.width, p.height, text.split('\n')[0] ?? '')}</p>`, text, img: await asImage(p.src) };
}

// ───────────────────────── and back

const paragraphOf = (b, size) => ({
  ...(b.align ? { align: b.align } : {}), ...(b.level ? { level: b.level } : {}), ...(b.list ? { bullet: b.list === 'number' ? { type: 'number' } : { type: 'char', char: '•' } } : {}),
  runs: b.runs.map((r) => ({ size: r.size ?? (b.head ? [28, 24, 20, 18, 18, 18][b.head - 1] : size), ...r, ...(b.head ? { bold: true } : {}) })),
});

/** Rows of a table ({ text, bold, fill … } or text) as an element of a slide, no wider than `width`. */
export function tableElement(rows, width, { size = 14, head = true } = {}) {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const cellOf = (c) => (typeof c === 'object' && c ? c : { text: String(c ?? '') });
  const wide = (text) => Math.max(0, ...String(text ?? '').split('\n').map((l) => [...l].reduce((n, ch) => n + (ch > '\u2e80' ? 1 : 0.58), 0)));
  const want = Array.from({ length: cols }, (_, c) => Math.max(36, ...rows.map((r) => { const x = cellOf(r[c]); return (x.cols ?? 1) > 1 ? 0 : Math.min(26, wide(x.text)) * size + 18; })));
  const sum = want.reduce((a, b) => a + b, 0);
  const k = Math.min(1, width / sum);
  const fit = k < 0.75 ? Math.max(7, Math.round(size * Math.max(0.55, k / 0.75))) : size;
  const colWidths = want.map((w) => r1(w * k));
  const grid = rows.map((row, r) => Array.from({ length: cols }, (_, c) => {
    const x = cellOf(row[c]);
    const own = rows.slice(0, r + 1).some((up, i) => up.some((o, j) => { const y = cellOf(o); return !y.skip && i + (y.rows ?? 1) > r && i <= r && j <= c && j + (y.cols ?? 1) > c && (i !== r || j !== c); }));
    const cell = { text: { vAlign: 'middle', paragraphs: String(x.text ?? '').split('\n').map((line) => ({ ...(x.align ? { align: x.align } : {}), runs: [{ text: line, size: fit, ...(x.bold ? { bold: true } : {}), ...(x.color ? { color: x.color } : {}) }] })) } };
    if (x.fill) cell.fill = { type: 'solid', color: x.fill };
    if (x.cols > 1) cell.gridSpan = x.cols;
    if (x.rows > 1) cell.rowSpan = x.rows;
    if (x.skip && own) { if (cellOf(rows[r][c - 1])?.skip || (cellOf(rows[r][c - 1])?.cols ?? 1) > 1) cell.hMerge = true; else cell.vMerge = true; }
    return cell;
  }));
  const rowHeights = grid.map((row) => Math.max(fit * 1.9, ...row.map((c) => c.text.paragraphs.length * fit * 1.25 + 8)));
  const first = head && rows.length > 1 && !(rows[0].some((c) => cellOf(c).fill));
  return { type: 'table', w: r1(colWidths.reduce((a, b) => a + b, 0)), h: r1(rowHeights.reduce((a, b) => a + b, 0)), table: { rows: grid, colWidths, rowHeights, firstRow: first, bandRows: first } };
}

const sizeOf = async (src) => { const img = await asImage(src); return img ? [img.naturalWidth, img.naturalHeight] : [320, 240]; };

/** HTML as elements of a slide `pres` wide and high, one below another; [] when it holds nothing. */
export async function htmlElements(html, pres) {
  const blocks = htmlBlocks(html).filter((b) => b.type !== 'image' || /^(data:|blob:)/.test(b.src));
  const width = pres.width * 0.8;
  const out = [];
  let words = null;
  for (const b of blocks) {
    if (b.type === 'text') {
      if (!words) { words = { type: 'text', w: width, h: 0, text: { paragraphs: [] } }; out.push(words); }
      words.text.paragraphs.push(paragraphOf(b, 18));
      continue;
    }
    words = null;
    if (b.type === 'table') { if (b.rows.length) out.push(tableElement(b.rows, width)); continue; }
    const [nw, nh] = b.w && b.h ? [b.w / PX, b.h / PX] : (await sizeOf(b.src)).map((v) => v / PX);
    const k = Math.min(1, width / nw, (pres.height * 0.7) / nh);
    out.push({ type: 'image', src: b.src, alt: b.alt || undefined, w: r1(nw * k), h: r1(nh * k) });
  }
  for (const el of out) {
    if (el.type !== 'text') continue;
    const wide = (p) => p.runs.reduce((n, r) => n + [...r.text].reduce((a, ch) => a + (ch > '\u2e80' ? 1 : 0.56), 0) * r.size, 0) + (p.level ?? 0) * 20 + (p.bullet ? 20 : 0);
    el.w = r1(Math.min(width, Math.max(120, ...el.text.paragraphs.map(wide)) + 20));
    el.h = r1(el.text.paragraphs.reduce((h, p) => h + Math.max(1, Math.ceil(wide(p) / (el.w - 14))) * Math.max(...p.runs.map((r) => r.size)) * 1.25, 10));
  }
  const total = out.reduce((h, el) => h + el.h + 12, -12);
  const k = total > pres.height * 0.92 && out.length > 1 ? (pres.height * 0.92) / total : 1;
  let y = Math.max(pres.height * 0.04, (pres.height - total) / 2);
  for (const el of out) { el.x = r1((pres.width - el.w) / 2); el.y = r1(y); y += (el.h + 12) * k; }
  return out;
}

export { tabRows };
