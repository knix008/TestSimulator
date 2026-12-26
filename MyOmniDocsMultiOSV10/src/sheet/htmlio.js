// Cells on their way to the other editors and programs as a table with its look, and tables and pictures from
// anywhere on their way into the cells.
import { htmlBlocks } from '../diagram/exchange.js';
import { escapeHtml } from '../ui/dom.js';

const MOST = 20000; // cells with their look; larger copies go as plain cells

/** The cells of a range (what is seen of them) as an HTML table. */
export function cellsHtml(e, range) {
  const sheet = e.sheet;
  const r2 = Math.min(range.r2, Math.max(range.r1, (sheet.rows || 1) - 1)); const c2 = Math.min(range.c2, Math.max(range.c1, (sheet.cols || 1) - 1));
  if ((r2 - range.r1 + 1) * (c2 - range.c1 + 1) > MOST) return null;
  const px = (c) => Math.round(sheet.colWidths?.[c] ?? sheet.defaultColWidth ?? 72);
  let out = '';
  for (let r = range.r1; r <= r2; r += 1) {
    let row = '';
    for (let c = range.c1; c <= c2; c += 1) {
      const m = e.mergeAt(r, c);
      if (m && (m.r1 !== r || m.c1 !== c)) continue;
      const cell = e.cell(r, c);
      const st = e.style(cell);
      const color = cell?.dColor ?? st.color;
      const align = ['left', 'center', 'right', 'justify'].includes(st.hAlign) ? st.hAlign : cell?.k === 'n' ? 'right' : '';
      const line = Object.entries(st.borders ?? st.border ?? {}).filter(([side, b]) => ['top', 'right', 'bottom', 'left'].includes(side) && b?.style && b.style !== 'none');
      const css = [st.fill ? `background-color:${st.fill}` : '', color ? `color:${color}` : '', st.bold ? 'font-weight:bold' : '', st.italic ? 'font-style:italic' : '', st.underline || st.strike ? `text-decoration:${[st.underline ? 'underline' : '', st.strike ? 'line-through' : ''].filter(Boolean).join(' ')}` : '',
        st.size ? `font-size:${st.size}pt` : '', st.font ? `font-family:'${st.font}'` : '', align ? `text-align:${align}` : '', r === range.r1 ? `width:${px(c)}px` : '',
        ...line.map(([side, b]) => `border-${side}:${/thick|double/.test(b.style) ? '1.5pt' : /medium/.test(b.style) ? '1pt' : '0.5pt'} ${/dash|dot|double/i.exec(b.style)?.[0].toLowerCase().replace(/^dash$/, 'dashed').replace(/^dot$/, 'dotted') ?? 'solid'} ${b.color ?? '#000000'}`)].filter(Boolean).join(';');
      const span = m ? `${m.c2 > m.c1 ? ` colspan="${Math.min(m.c2, c2) - c + 1}"` : ''}${m.r2 > m.r1 ? ` rowspan="${Math.min(m.r2, r2) - r + 1}"` : ''}` : '';
      const words = escapeHtml(cell?.d ?? '').replace(/\n/g, '<br>');
      row += `<td${span}${css ? ` style="${escapeHtml(css)}"` : ''}>${words}</td>`;
    }
    out += `<tr>${row}</tr>`;
  }
  return `<table style="border-collapse:collapse">${out}</table>`;
}

/** The looks of a pasted table as `style` operations: bold, colours and alignment, cells of one look in a row together. */
export function looksOf(html, sheet, at) {
  const blocks = htmlBlocks(html);
  if (blocks.length !== 1 || blocks[0].type !== 'table') return [];
  const groups = new Map();
  const merges = [];
  blocks[0].rows.forEach((row, r) => row.forEach((x, c) => {
    if (x.skip) return;
    const patch = { ...(x.bold ? { bold: true } : {}), ...(x.fill && x.fill !== '#ffffff' ? { fill: x.fill } : {}), ...(x.color && x.color !== '#000000' ? { color: x.color } : {}), ...(x.align && x.align !== 'left' ? { hAlign: x.align } : {}) };
    if (x.cols > 1 || x.rows > 1) merges.push({ op: 'merge', sheet, range: { r1: at.r + r, c1: at.c + c, r2: at.r + r + (x.rows ?? 1) - 1, c2: at.c + c + (x.cols ?? 1) - 1 } });
    if (!Object.keys(patch).length) return;
    const key = JSON.stringify(patch);
    if (!groups.has(key)) groups.set(key, { patch, ranges: [] });
    const list = groups.get(key).ranges;
    const last = list.at(-1);
    if (last && last.r1 === at.r + r && last.c2 === at.c + c - 1) last.c2 += 1;
    else list.push({ r1: at.r + r, c1: at.c + c, r2: at.r + r, c2: at.c + c });
  }));
  return [...[...groups.values()].map(({ patch, ranges }) => ({ op: 'style', sheet, ranges, patch })), ...merges];
}

/** The pictures of some HTML that are all there is to it (their addresses), or []. */
export function picturesOnly(html) {
  if (!html || !/<img\b/i.test(html)) return [];
  const blocks = htmlBlocks(html);
  return blocks.length && blocks.every((b) => b.type === 'image' && b.src.startsWith('data:')) ? blocks : [];
}
