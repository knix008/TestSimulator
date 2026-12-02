// package tables: table → HTML (editor, thumbnails, slide show, print, export pictures).
// Per-side borders (dash / double / diagonals), table styles, cell margins, text direction,
// vertical alignment, cell bevels, conditional highlighting. Cells keep td[data-r][data-c]
// (the canvas edits them in place).
import { resolveFont } from '../core/model.js';
import { escapeHtml } from '../core/util.js';
import { fillCss } from '../render/fill.js';
import { textHtml } from '../render/text.js';
import { tableLook } from './styles.js';

const DASH_CSS = { solid: 'solid', dash: 'dashed', longDash: 'dashed', dashDot: 'dashed', lgDash: 'dashed', lgDashDot: 'dashed', sysDash: 'dashed', sysDashDot: 'dashed', dot: 'dotted', sysDot: 'dotted', roundDot: 'dotted' };
const DASH_SVG = { dash: '6 3', longDash: '10 4', dashDot: '6 3 1 3', dot: '1.5 2', sysDot: '1.5 2', roundDot: '1.5 2', sysDash: '4 2' };
const bcss = (b) => (b && b.w > 0 ? `${Math.max(b.dbl ? 3 : 0.5, +b.w.toFixed(2))}px ${b.dbl ? 'double' : DASH_CSS[b.dash] || 'solid'} ${b.color}` : '0 none transparent');

/** Bevel recipes (PowerPoint Cell Bevel presets) as inset shadows. */
export const BEVELS = ['circle', 'relaxedInset', 'cross', 'coolSlant', 'angle', 'softRound', 'convex', 'slope', 'divot', 'riblet', 'hardEdge', 'artDeco'];
export function bevelCss(bv) {
  if (!bv?.kind || bv.kind === 'none') return '';
  const w = Math.max(1, bv.w ?? 4);
  const hi = 'rgba(255,255,255,.55)', lo = 'rgba(0,0,0,.28)';
  switch (bv.kind) {
    case 'circle': case 'softRound': case 'convex': return `box-shadow:inset ${w * 0.6}px ${w * 0.6}px ${w}px ${hi},inset -${w * 0.6}px -${w * 0.6}px ${w}px ${lo};`;
    case 'relaxedInset': return `box-shadow:inset 0 0 ${w * 1.5}px ${lo},inset ${w * 0.4}px ${w * 0.4}px 0 ${hi};`;
    case 'cross': return `box-shadow:inset ${w}px 0 0 -${w / 2}px ${hi},inset -${w}px 0 0 -${w / 2}px ${lo},inset 0 ${w}px 0 -${w / 2}px ${hi},inset 0 -${w}px 0 -${w / 2}px ${lo};`;
    case 'coolSlant': case 'slope': return `box-shadow:inset ${w}px ${w}px 0 ${hi},inset -${w}px -${w}px 0 ${lo};`;
    case 'angle': case 'hardEdge': return `box-shadow:inset ${w}px ${w}px 0 ${hi},inset -${w}px -${w}px 0 ${lo},inset 0 0 0 1px rgba(0,0,0,.12);`;
    case 'divot': return `box-shadow:inset -${w}px -${w}px 0 ${hi},inset ${w}px ${w}px 0 ${lo};`;
    case 'riblet': return `box-shadow:inset ${w / 2}px ${w / 2}px 0 ${hi},inset -${w / 2}px -${w / 2}px 0 ${lo},inset ${w}px ${w}px 0 ${lo},inset -${w}px -${w}px 0 ${hi};`;
    case 'artDeco': return `box-shadow:inset ${w}px ${w}px 0 ${hi},inset -${w}px -${w}px 0 ${lo},inset ${w * 2}px ${w * 2}px 0 -${w}px ${lo};`;
    default: return '';
  }
}
const DIR_CSS = {
  vert: 'writing-mode:vertical-rl;',
  vert270: 'writing-mode:vertical-rl;transform:rotate(180deg);',
  wordArtVert: 'writing-mode:vertical-rl;text-orientation:upright;',
  eaVert: 'writing-mode:vertical-rl;text-orientation:mixed;',
};
function styled(tb, lk) {
  if (!lk.color && !lk.b && !lk.i) return tb;
  return { ...tb, paragraphs: (tb.paragraphs || []).map((p) => ({ ...p, runs: (p.runs || []).map((r) => ({ ...r,
    color: lk.forceColor ? lk.color : r.color || lk.color || undefined,
    b: lk.forceBold ? true : r.b ?? (lk.b || undefined),
    i: r.i ?? (lk.i || undefined) })) })) };
}

export function tableHtml(e, ctx) {
  const { looks, bg } = tableLook(e, ctx.theme);
  const cols = (e.cols || []).map((w) => `<col style="width:${w}px">`).join('');
  const totalW = (e.cols || []).reduce((s, w) => s + w, 0) || e.w;
  const rows = (e.rows || []).map((r, ri) => {
    const cells = r.cells.map((cell, ci) => {
      const lk = looks[ri]?.[ci];
      if (!lk) return '';
      const fill = lk.fill?.explicit ? fillCss(lk.fill.explicit, ctx.theme, ctx.mediaUrl) : lk.fill || 'transparent';
      const span = `${cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : ''}${cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : ''}`;
      const tb = cell.text;
      const va = { top: 'top', middle: 'middle', bottom: 'bottom' }[tb?.vAlign || 'middle'] || 'middle';
      const ins = tb?.inset || { l: 8, t: 4, r: 8, b: 4 };
      const B = lk.borders;
      let diag = '';
      if (B.d1 || B.d2) {
        const ln = (b, x1, y1, x2, y2) => (b ? `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${b.color}" stroke-width="${b.w}" vector-effect="non-scaling-stroke"${DASH_SVG[b.dash] ? ` stroke-dasharray="${DASH_SVG[b.dash]}"` : ''}/>` : '');
        diag = `<svg class="tc-diag" preserveAspectRatio="none" viewBox="0 0 100 100" style="position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;overflow:visible">${ln(B.d1, 0, 0, 100, 100)}${ln(B.d2, 0, 100, 100, 0)}</svg>`;
      }
      const html = tb ? textHtml(styled(tb, lk), ctx.theme, { mediaUrl: ctx.mediaUrl }) : '';
      const dir = DIR_CSS[tb?.dir] || '';
      const inner = dir ? `<div class="tc-dir" style="${dir}display:inline-block;max-height:100%;text-align:start">${html}</div>` : html;
      const style = `background:${fill};border-top:${bcss(B.t)};border-bottom:${bcss(B.b)};border-left:${bcss(B.l)};border-right:${bcss(B.r)};vertical-align:${va};padding:${ins.t}px ${ins.r}px ${ins.b}px ${ins.l}px;white-space:pre-wrap;overflow-wrap:break-word;position:relative;${dir ? 'text-align:center;' : ''}${bevelCss(cell.bevel)}`;
      return `<td data-r="${ri}" data-c="${ci}"${span}${lk.ruled ? ' data-rule="1"' : ''} style="${style}">${diag}${inner}</td>`;
    }).join('');
    return `<tr style="height:${r.h}px">${cells}</tr>`;
  }).join('');
  return `<table class="el-table" data-tstyle="${escapeHtml(e.style?.styleId || 'legacy')}" style="position:absolute;left:0;top:0;width:${totalW}px;border-collapse:collapse;table-layout:fixed;${bg ? `background:${bg};` : ''}font-family:${escapeHtml(resolveFont(null, ctx.theme))}">${cols ? `<colgroup>${cols}</colgroup>` : ''}<tbody>${rows}</tbody></table>`;
}
