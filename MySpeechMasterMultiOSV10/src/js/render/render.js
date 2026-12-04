// Slide renderer: one DOM tree per slide at slide size (px); callers scale it with CSS.
// Used by the editor canvas (mode 'edit'), thumbnails ('thumb'), the slide show ('show'),
// printing and image export ('print').
import { resolveColor, resolveFont, PLACEHOLDER_PROMPTS, isTextEmpty } from '../core/model.js';
import { escapeHtml } from '../core/util.js';
import { fillCss, svgPaint, dashArray, markerDefs, backgroundCss } from './fill.js';
import { textHtml } from './text.js';
import { shapeGeometry } from './shapes.js';
import { renderChart } from './charts.js';
import { iconSvg } from './iconLib.js';
import { zoomInner } from './zoomEl.js';   // show package: Zoom objects
import { wrapEffects, textBlockFx, warpSvg } from './textfx.js';
import { latexToMathML } from './math.js';
import { pictureInner } from '../pictures/picRender.js';
import { mediaHtml, cameraHtml, model3dHtml } from '../media/mediaRender.js';
import { inkInner } from './ink.js';   // package draw
import { underlay, themeOf, promptFor, sampleFor } from '../core/masters.js';   // package master
import { onlineVideoHtml } from '../extras/onlineVideoRender.js';   // package extras
import { shapeSvg, lineSvg, freeformSvg, textFrameSvg, needsSvgFrame } from './paint.js';   // package fillline
import { tableHtml } from '../tables/tableRender.js';   // package tables
import { worksheetHtml } from '../tables/worksheet.js';   // package tables
import { formatDate } from '../textmore/fields.js';   // package textmore
import { linearText } from '../textmore/unicodeMath.js';   // package textmore: Linear equations
import { bwApply, bwRoot, galleryInner, objLabelsHtml, slideNumberOf } from '../designfile/renderHooks.js';   // package designfile
import { addinHtml } from '../online/addinRender.js';   // package online

let _inst = 0;

/**
 * @param slide   slide model
 * @param doc     document (theme, size, master)
 * @param opts    { mode, mediaUrl(id), lang, showHidden }
 * @returns HTMLElement (div.slide, width/height = slide size)
 */
export function renderSlide(slide, doc, opts = {}) {
  const mode = opts.mode || 'thumb';
  // package master: the slide's master may carry its own theme; master / layout views show sample text
  const theme = doc.masters ? (slide?.isMaster ? (doc.masters.find((m) => m.id === slide.masterId)?.theme || doc.theme) : themeOf(doc, slide)) : doc.theme;
  const ctx = { ...opts, mode, doc, theme, slide, prefix: `r${++_inst}`, mediaUrl: opts.mediaUrl || (() => ''), masterView: !!slide?.isMaster, slideNo: slide && !slide.isMaster ? slideNumberOf(doc, slide) : 0 };   // package designfile: Number slides from
  if (theme !== doc.theme) ctx.doc = { ...doc, theme };
  const root = document.createElement('div');
  root.className = `slide slide-${mode}`;
  root.style.cssText = `position:relative;width:${doc.size.w}px;height:${doc.size.h}px;overflow:hidden;background:${backgroundCss(slide, doc, ctx.mediaUrl)};`;
  root.dataset.slide = slide?.id || '';
  if (ctx.colorMode && ctx.colorMode !== 'color') bwRoot(root, ctx.colorMode);   // package designfile: Grayscale / Black and White
  if (!slide) return root;
  const under = doc.masters ? underlay(doc, slide) : (!slide.isMaster && !slide.hideMaster ? doc.master?.elements || [] : []);   // package master: master + layout shapes
  if (under.length) {
    const m = document.createElement('div');
    m.className = 'slide-master';
    m.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
    m.innerHTML = under.map((e) => elementHtml(e, { ...ctx, master: true, masterView: false })).join('');
    root.appendChild(m);
  }
  const layer = document.createElement('div');
  layer.className = 'slide-layer';
  layer.style.cssText = 'position:absolute;inset:0;';
  layer.innerHTML = slide.elements.map((e) => elementHtml(e, ctx)).join('');
  root.appendChild(layer);
  return root;
}

/** One element of `slide` drawn on its own (the editing canvas redraws an object while it is resized). */
export function renderElementNode(e, slide, doc, opts = {}, offX = 0, offY = 0) {
  const theme = doc.masters ? themeOf(doc, slide) : doc.theme;
  const ctx = { ...opts, mode: opts.mode || 'edit', doc: theme !== doc.theme ? { ...doc, theme } : doc, theme, slide, prefix: `r${++_inst}`, mediaUrl: opts.mediaUrl || (() => ''), masterView: !!slide?.isMaster, slideNo: slide && !slide.isMaster ? slideNumberOf(doc, slide) : 0 };
  const t = document.createElement('template');
  t.innerHTML = elementHtml(e, ctx, offX, offY);
  return t.content.firstElementChild;
}

function boxStyle(e, offX = 0, offY = 0) {
  const t = [];
  if (e.rot) t.push(`rotate(${e.rot}deg)`);
  if (e.flipH || e.flipV) t.push(`scale(${e.flipH ? -1 : 1},${e.flipV ? -1 : 1})`);
  let s = `position:absolute;left:${e.x - offX}px;top:${e.y - offY}px;width:${Math.max(0, e.w)}px;height:${Math.max(0, e.h)}px;`;
  if (t.length) s += `transform:${t.join(' ')};`;
  if (e.opacity != null && e.opacity < 1) s += `opacity:${e.opacity};`;
  return s;
}

/** Text overlay of a shape / text box / table cell. */
function textBlock(tb, ctx, rect, e) {
  if (!tb) return '';
  const ins = tb.inset || { l: 10, t: 6, r: 10, b: 6 };
  if (ctx.masterView && e?.placeholder && isTextEmpty(tb)) tb = masterSample(tb, e, ctx);   // package master: sample text of the master / layout
  else if (e?.field === 'datetime' && ctx.slideNo) tb = withText(tb, formatDate(e.dateFormat || ctx.doc?.headerFooter?.dateFormat || 'datetime1', new Date(), e.dateLang || ctx.doc?.headerFooter?.dateLang || (ctx.lang === 'ko' ? 'ko-KR' : 'en-US')));   // automatic date (Header & Footer; format: package textmore)
  else if (e?.placeholder === 'number' && ctx.slideNo && /^\d*$/.test((tb.paragraphs || []).map((p) => p.runs.map((r) => r.text).join('')).join(''))) tb = withText(tb, String(ctx.slideNo));   // slide number field
  const prompt = ctx.mode === 'edit' && e?.placeholder && isTextEmpty(tb) ? (e.phType || e.prompt ? promptFor(e, ctx.lang || 'en') : (PLACEHOLDER_PROMPTS[e.placeholder]?.[ctx.lang || 'en'] || '')) : '';
  const va = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[tb.vAlign || 'top'];
  const cols = tb.columns > 1 ? `column-count:${tb.columns};column-gap:${tb.colGap ?? 20}px;` : '';
  const fit = tb.fit && tb.fit < 1 ? `--fit:${tb.fit};` : '';
  const wrap = tb.wrap === false ? 'white-space:pre;' : 'white-space:pre-wrap;overflow-wrap:anywhere;word-break:keep-all;';
  // text direction, text 3-D / reflection, art text warp (text package: render/textfx.js)
  const tx = textBlockFx(tb, ctx.theme, rect);
  const tr = [e && (e.flipH || e.flipV) ? `scale(${e.flipH ? -1 : 1},${e.flipV ? -1 : 1})` : '', tx.transform].filter(Boolean).join(' ');
  const flip = tr ? `transform:${tr};` : '';
  const warped = tb.warp?.kind && tb.warp.kind !== 'textPlain' && !prompt ? warpSvg(tb, ctx.theme, rect.w - ins.l - ins.r, rect.h - ins.t - ins.b, { mediaUrl: ctx.mediaUrl, idPrefix: `${ctx.prefix}-${e?.id || 'c'}-wp` }) : '';
  return `<div class="el-text${warped ? ' el-warped' : ''}" style="position:absolute;left:${rect.x}px;top:${rect.y}px;width:${rect.w}px;height:${rect.h}px;display:flex;flex-direction:column;justify-content:${va};padding:${ins.t}px ${ins.r}px ${ins.b}px ${ins.l}px;box-sizing:border-box;${tx.outer}${flip}${fit}">${tx.defs}`
    + `<div class="el-text-inner" style="${wrap}${cols}font-family:${escapeHtml(resolveFont(null, ctx.theme) || 'sans-serif')};${warped ? 'visibility:hidden;' : ''}">${textHtml(tb, ctx.theme, { prompt, mediaUrl: ctx.mediaUrl, tabsFrom: 0, fields: ctx.slideNo ? { slideNo: ctx.slideNo, slideCount: ctx.doc?.slides?.length || 0, lang: ctx.lang } : null })}</div>`
    + (warped ? `<div class="el-warp-host" style="position:absolute;left:${ins.l}px;top:${ins.t}px;right:${ins.r}px;bottom:${ins.b}px;pointer-events:none">${warped}</div>` : '') + '</div>';
}

// package master: the icons of an empty content / chart / table / diagram / media / online-image placeholder
const PH_ICONS = {
  tbl: '<rect x="3" y="5" width="18" height="14" rx="1.5" fill="#fff" stroke="#2563eb" stroke-width="1.6"/><path d="M3 10h18M3 14.5h18M9 5v14M15 5v14" stroke="#2563eb" stroke-width="1.3"/>',
  chart: '<rect x="4" y="12" width="3.5" height="7" fill="#f59e0b"/><rect x="10" y="7" width="3.5" height="12" fill="#2563eb"/><rect x="16" y="10" width="3.5" height="9" fill="#10b981"/><path d="M3 19.5h18" stroke="#475569" stroke-width="1.4"/>',
  dgm: '<rect x="2.5" y="9" width="5" height="6" rx="1" fill="#22c55e"/><rect x="9.5" y="9" width="5" height="6" rx="1" fill="#16a34a"/><rect x="16.5" y="9" width="5" height="6" rx="1" fill="#15803d"/>',
  pic: '<rect x="3" y="5" width="18" height="14" rx="2" fill="#e0f2fe" stroke="#0284c7" stroke-width="1.4"/><circle cx="8.5" cy="9.5" r="1.8" fill="#f59e0b"/><path d="M4 18l5-5 3.5 3.5L16 12l4 6z" fill="#16a34a"/>',
  clipArt: '<circle cx="12" cy="12" r="8.5" fill="#e0f2fe" stroke="#0284c7" stroke-width="1.4"/><path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17" fill="none" stroke="#0284c7" stroke-width="1.2"/>',
  media: '<rect x="3" y="5" width="18" height="14" rx="2" fill="#ede9fe" stroke="#7c3aed" stroke-width="1.4"/><path d="M10 9l5 3-5 3z" fill="#7c3aed"/>',
  icon: '<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z" fill="#f59e0b" stroke="#b45309" stroke-width=".8"/>',
};
const PH_ACTS = { obj: ['tbl', 'chart', 'dgm', 'pic', 'clipArt', 'media', 'icon'], chart: ['chart'], tbl: ['tbl'], dgm: ['dgm'], media: ['media'], clipArt: ['clipArt'] };
function phInsertIcons(e, ctx) {
  if (ctx.mode !== 'edit' || ctx.masterView || !e.placeholder || !PH_ACTS[e.phType] || !e.text || !isTextEmpty(e.text)) return '';
  const btns = PH_ACTS[e.phType].map((a) => `<button type="button" class="ph-act" data-ph-act="${a}" data-ph-el="${e.id}"><svg viewBox="0 0 24 24" width="30" height="30">${PH_ICONS[a]}</svg></button>`).join('');
  return `<div class="ph-insert" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-10%);display:flex;flex-wrap:wrap;justify-content:center;gap:6px;max-width:70%;z-index:2">${btns}</div>`;
}

/** package master: a master / layout placeholder shows its sample text ("Click to edit Master title style", levels). */
function masterSample(tb, e, ctx) {
  return { ...tb, paragraphs: tb.paragraphs.map((p) => ({ ...p, runs: [{ ...(p.runs[0] || {}), text: sampleFor(e, p.level || 0, ctx.lang || 'en') }] })) };
}
function withText(tb, text) {
  const p = tb.paragraphs?.[0] || { runs: [{}] };
  return { ...tb, paragraphs: [{ ...p, runs: [{ ...(p.runs[0] || {}), text }] }] };
}

export function elementHtml(e, ctx, offX = 0, offY = 0) {
  if (e.type === 'ink' && ctx.doc?.settings?.hideInk) return '';   // show package: Review › Hide Ink (saved with the document)
  if (e.hidden && ctx.mode !== 'edit') return '';
  let bwF = e._bwFilter || '';   // package designfile: the element's grayscale setting in a colour view
  if (ctx.colorMode && ctx.colorMode !== 'color' && !e._bwDone) { const r = bwApply(e, ctx.colorMode, ctx.theme); if (!r) return ''; e = { ...r.el, _bwDone: true }; bwF = r.filter; }
  const attrs = `class="el el-${e.type}${e.placeholder ? ' el-ph' : ''}${e.hidden ? ' el-hidden' : ''}${e.locked ? ' el-locked' : ''}" data-id="${e.id}"${e.link?.tip ? ` title="${escapeHtml(e.link.tip)}"` : ''}`;   // ScreenTip: package extras
  const style = boxStyle(e, offX, offY);
  const id = `${ctx.prefix}-${e.id}`;
  let inner = '';
  switch (e.type) {
    case 'shape': inner = shapeInner(e, ctx, id); break;
    case 'text': inner = textBoxInner(e, ctx); break;
    case 'line': inner = lineInner(e, ctx, id); break;
    case 'image': inner = pictureInner(e, ctx, id); break;   // pictures package (js/pictures/picRender.js)
    case 'table': inner = tableHtml(e, ctx); break;   // package tables (tables/tableRender.js)
    case 'worksheet': inner = worksheetHtml(e, ctx); break;   // package tables: embedded spreadsheet (XLSX) worksheet
    case 'chart': inner = renderChart(e.chart, e.w, e.h, chartOpts(ctx, id)); break;
    case 'media': inner = mediaHtml(e, ctx); break;
    case 'camera': inner = cameraHtml(e, ctx); break;
    case 'model3d': inner = model3dHtml(e, ctx); break;
    case 'freeform': inner = freeformInner(e, ctx, id); break;
    case 'equation': inner = equationInner(e, ctx); break;
    case 'ink': inner = inkInner(e, ctx, id); break;   // package draw (render/ink.js)
    case 'icon': inner = iconSvg(e.icon, resolveColor(e.color, ctx.theme), '100%'); break;
    case 'group': inner = (e.children || []).map((c) => elementHtml(c, ctx, e.x, e.y)).join(''); break;
    case 'zoom': inner = zoomInner(e, ctx); break;   // show package
    case 'attachment': inner = attachmentInner(e, ctx); break;   // package dnd
    case 'onlineVideo': inner = onlineVideoHtml(e, ctx); break;   // package extras
    case 'gallery': inner = galleryInner(e, ctx); break;   // package designfile: image gallery
    case 'addin': inner = addinHtml(e, ctx); break;   // package online: poll / QR code / timer / progress bar
    default: inner = '';
  }
  // shadow / glow / soft edges / reflection / bevel / 3-D (text package: render/textfx.js)
  const wrapped = wrapEffects(e, ctx, inner) + phInsertIcons(e, ctx) + objLabelsHtml(e, ctx);   // object title & caption: package designfile
  return `<div ${attrs} style="${style}${bwF ? `filter:${bwF};` : ''}">${wrapped}</div>`;
}

// package dnd: an attached file — its preview card picture (or, without one, a plain icon and the name)
function attachmentInner(e, ctx) {
  const url = e.preview ? ctx.mediaUrl(e.preview) : '';
  if (url) return `<img src="${escapeHtml(url)}" alt="${escapeHtml(e.fileName || '')}" draggable="false" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none">`;
  return `<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;background:#fff;border:1px solid #cfd6df;border-radius:10px;font:600 14px sans-serif;color:#1f2937;overflow:hidden"><svg viewBox="0 0 24 24" width="45%" height="55%"><path d="M6 2.5h8l4.5 4.5v14.5H6z" fill="#e2e8f0" stroke="#64748b" stroke-width="1"/><path d="M14 2.5V7h4.5" fill="#cbd5e1" stroke="#64748b" stroke-width="1"/></svg><span style="max-width:92%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(e.fileName || '')}</span></div>`;
}

export function chartOpts(ctx, id) {
  const c = ctx.theme.colors;
  return {
    palette: [c.accent1, c.accent2, c.accent3, c.accent4, c.accent5, c.accent6],
    font: resolveFont('theme:body', ctx.theme), textColor: c.text, gridColor: mixGrid(c.text), idPrefix: id, fontSize: 14,
  };
}
function mixGrid(text) { return text && text.length >= 7 ? `${text.slice(0, 7)}33` : '#88888855'; }

function shapeInner(e, ctx, id) {
  const g = shapeGeometry(e.shape || 'rect', e.w, e.h, e.adj);
  if (e.fill || e.line) return shapeSvg(e, ctx, id, g) + textBlock(e.text, ctx, g.text || { x: 0, y: 0, w: e.w, h: e.h }, e);   // package fillline: every fill & line option
  const { defs, paint } = svgPaint(e.fill, ctx.theme, `${id}-f`, ctx.mediaUrl);
  const ln = e.line || {};
  const lw = ln.width || 0;
  const stroke = lw > 0 ? resolveColor(ln.color, ctx.theme) : 'none';
  const dash = lw > 0 ? dashArray(ln.dash, lw) : '';
  const extra = (g.extra || []).map((x) => {
    const f = x.fill === 'darken' ? 'rgba(0,0,0,.22)' : x.fill === 'lighten' ? 'rgba(255,255,255,.28)' : x.fill === 'shade' ? 'rgba(0,0,0,.6)' : 'none';
    return `<path d="${x.d}" fill="${f}" stroke="${stroke}" stroke-width="${lw}" stroke-linejoin="round"/>`;
  }).join('');
  const svg = `<svg class="el-svg" width="${e.w}" height="${e.h}" viewBox="0 0 ${e.w} ${e.h}" style="position:absolute;left:0;top:0;overflow:visible">`
    + (defs ? `<defs>${defs}</defs>` : '')
    + `<path d="${g.d}" fill="${g.noFill ? 'none' : paint}" stroke="${stroke}" stroke-width="${lw}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linejoin="round"/>${extra}</svg>`;
  const tr = g.text || { x: 0, y: 0, w: e.w, h: e.h };
  return svg + textBlock(e.text, ctx, tr, e);
}

function textBoxInner(e, ctx) {
  if (needsSvgFrame(e)) return textFrameSvg(e, ctx, `${ctx.prefix}-${e.id}`) + textBlock(e.text, ctx, { x: 0, y: 0, w: e.w, h: e.h }, e);   // package fillline
  const bg = fillCss(e.fill, ctx.theme, ctx.mediaUrl);
  const ln = e.line || {};
  const border = ln.width > 0 ? `border:${ln.width}px ${ln.dash && ln.dash !== 'solid' ? 'dashed' : 'solid'} ${resolveColor(ln.color, ctx.theme)};` : '';
  const frame = `<div class="el-bg" style="position:absolute;inset:0;background:${bg};${border}box-sizing:border-box;"></div>`;
  return frame + textBlock(e.text, ctx, { x: 0, y: 0, w: e.w, h: e.h }, e);
}

function lineInner(e, ctx, id) {
  const ln = e.line || {};
  const color = resolveColor(ln.color || 'theme:text', ctx.theme);
  const lw = Math.max(0.5, ln.width || 1);
  const pad = lw * 4 + 6;
  const { defs, start, end } = markerDefs(ln, color, `${id}-m`);
  const dash = dashArray(ln.dash, lw);
  // the box diagonal from top-left to bottom-right; flips choose the other diagonal
  const x1 = 0, y1 = 0, x2 = e.w, y2 = e.h;
  let path;
  const kind = e.connector?.kind || e.lineKind || 'straight';
  if (kind === 'elbow') path = `M${x1},${y1} L${x2 / 2},${y1} L${x2 / 2},${y2} L${x2},${y2}`;
  else if (kind === 'curved') path = `M${x1},${y1} C${x2 / 2},${y1} ${x2 / 2},${y2} ${x2},${y2}`;
  else path = `M${x1},${y1} L${x2},${y2}`;
  return lineSvg(e, ctx, id, path);   // package fillline: caps, joins, compound, gradient, sketched, sized arrow heads
  return `<svg class="el-svg" width="${e.w + pad * 2}" height="${e.h + pad * 2}" viewBox="${-pad} ${-pad} ${e.w + pad * 2} ${e.h + pad * 2}" style="position:absolute;left:${-pad}px;top:${-pad}px;overflow:visible">`
    + (defs ? `<defs>${defs}</defs>` : '')
    + `<path d="${path}" fill="none" stroke="${color}" stroke-width="${lw}" stroke-linecap="round" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''}${start ? ` marker-start="${start}"` : ''}${end ? ` marker-end="${end}"` : ''}/>`
    + `<path class="line-hit" d="${path}" fill="none" stroke="transparent" stroke-width="${Math.max(12, lw + 8)}"/></svg>`;
}

function filterCss(f) {
  if (!f) return '';
  const parts = [];
  if (f.brightness != null && f.brightness !== 100) parts.push(`brightness(${f.brightness}%)`);
  if (f.contrast != null && f.contrast !== 100) parts.push(`contrast(${f.contrast}%)`);
  if (f.saturate != null && f.saturate !== 100) parts.push(`saturate(${f.saturate}%)`);
  if (f.grayscale) parts.push(`grayscale(${f.grayscale}%)`);
  if (f.sepia) parts.push(`sepia(${f.sepia}%)`);
  if (f.blur) parts.push(`blur(${f.blur}px)`);
  if (f.hue) parts.push(`hue-rotate(${f.hue}deg)`);
  if (f.invert) parts.push(`invert(${f.invert}%)`);
  return parts.length ? `filter:${parts.join(' ')};` : '';
}

function imageInner(e, ctx, id) {
  const url = e.media ? ctx.mediaUrl(e.media) : '';
  if (!url) {
    if (ctx.mode !== 'edit') return '';
    const prompt = e.placeholder ? (PLACEHOLDER_PROMPTS[e.placeholder]?.[ctx.lang || 'en'] || '') : '';
    return `<div class="img-ph"><svg viewBox="0 0 24 24" width="48" height="48"><path fill="currentColor" d="M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2zM8.5 13.5l2.5 3 3.5-4.5 4.5 6H5l3.5-4.5z"/></svg><span>${escapeHtml(prompt)}</span></div>`;
  }
  const c = e.crop || { l: 0, t: 0, r: 0, b: 0 };
  const iw = e.w / Math.max(0.01, 1 - c.l - c.r), ih = e.h / Math.max(0.01, 1 - c.t - c.b);
  let clip = '';
  if (e.mask && e.mask !== 'rect') {
    const g = shapeGeometry(e.mask, e.w, e.h, e.maskAdj);
    clip = `clip-path:path('${g.d}');`;
  }
  const radius = e.radius ? `border-radius:${e.radius}px;` : '';
  const ln = e.line || {};
  const border = ln.width > 0 ? `<div style="position:absolute;inset:0;border:${ln.width}px solid ${resolveColor(ln.color, ctx.theme)};${radius}box-sizing:border-box;pointer-events:none"></div>` : '';
  return `<div class="el-img" style="position:absolute;inset:0;overflow:hidden;${radius}${clip}">`
    + `<img src="${escapeHtml(url)}" draggable="false" alt="" style="position:absolute;left:${-c.l * iw}px;top:${-c.t * ih}px;width:${iw}px;height:${ih}px;max-width:none;${filterCss(e.filters)}"></div>${border}`;
}

function tableInner(e, ctx) {
  const st = e.style || {};
  const accent = resolveColor(st.accent || 'theme:accent1', ctx.theme);
  const bc = resolveColor(st.borderColor || '#bfc5cc', ctx.theme);
  const bw = st.borderWidth ?? 1;
  const cols = (e.cols || []).map((w) => `<col style="width:${w}px">`).join('');
  const rows = (e.rows || []).map((r, ri) => {
    const cells = r.cells.map((cell, ci) => {
      if (cell.merged) return '';
      let bg = cell.fill ? fillCss(cell.fill, ctx.theme) : '';
      const header = st.header && ri === 0;
      const first = st.firstCol && ci === 0;
      if (!bg) {
        if (header) bg = accent;
        else if (first) bg = `${accent}33`;
        else if (st.banded && ri % 2 === (st.header ? 1 : 0)) bg = `${accent}1f`;
        else bg = 'transparent';
      }
      const span = `${cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : ''}${cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : ''}`;
      const tb = cell.text;
      const va = { top: 'top', middle: 'middle', bottom: 'bottom' }[tb?.vAlign || 'middle'];
      const ins = tb?.inset || { l: 8, t: 4, r: 8, b: 4 };
      const html = tb ? textHtml(header && !cell.styled ? withColor(tb, '#ffffff', true) : tb, ctx.theme) : '';
      return `<td data-r="${ri}" data-c="${ci}"${span} style="background:${bg};border:${bw}px solid ${bc};vertical-align:${va};padding:${ins.t}px ${ins.r}px ${ins.b}px ${ins.l}px;white-space:pre-wrap;overflow-wrap:break-word">${html}</td>`;
    }).join('');
    return `<tr style="height:${r.h}px">${cells}</tr>`;
  }).join('');
  return `<table class="el-table" style="position:absolute;left:0;top:0;width:${e.w}px;border-collapse:collapse;table-layout:fixed;font-family:${escapeHtml(resolveFont(null, ctx.theme))}">${cols ? `<colgroup>${cols}</colgroup>` : ''}<tbody>${rows}</tbody></table>`;
}
function withColor(tb, color, bold) {
  return { ...tb, paragraphs: tb.paragraphs.map((p) => ({ ...p, runs: p.runs.map((r) => ({ ...r, color: r.color || color, b: r.b ?? bold })) })) };
}

function freeformInner(e, ctx, id) {
  if (e.fill || e.line) return freeformSvg(e, ctx, id) + (e.text ? textBlock(e.text, ctx, { x: 0, y: 0, w: e.w, h: e.h }, e) : '');   // package fillline
  const ln = e.line || {};
  const lw = ln.width || 0;
  const stroke = lw > 0 ? resolveColor(ln.color, ctx.theme) : 'none';
  const { defs, paint } = svgPaint(e.closed ? e.fill : { type: 'none' }, ctx.theme, `${id}-f`, ctx.mediaUrl);
  const sx = e.w / 1000, sy = e.h / 1000;
  return `<svg class="el-svg" width="${e.w}" height="${e.h}" viewBox="0 0 ${e.w} ${e.h}" style="position:absolute;left:0;top:0;overflow:visible">${defs ? `<defs>${defs}</defs>` : ''}`
    + `<path d="${e.path}" transform="scale(${sx},${sy})" vector-effect="non-scaling-stroke" fill="${paint}"${e.fillRule === 'evenodd' ? ' fill-rule="evenodd"' : ''} stroke="${stroke}" stroke-width="${lw}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${dashArray(ln.dash, lw)}"/></svg>`
    + (e.text ? textBlock(e.text, ctx, { x: 0, y: 0, w: e.w, h: e.h }, e) : '');
}

/** An equation (text package): LaTeX drawn as MathML. */
function equationInner(e, ctx) {
  const color = resolveColor(e.color || 'theme:text', ctx.theme);
  const jc = { left: 'flex-start', right: 'flex-end' }[e.align] || 'center';
  return `<div class="el-eq" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:${jc};color:${color};font-size:${e.fontSize || 28}pt;line-height:1.2;font-family:'Cambria Math','STIX Two Math','Latin Modern Math','Noto Sans Math',math,serif;white-space:nowrap">`
    + `${e.format === 'linear' ? `<span class="eq-linear" style="font-style:italic">${escapeHtml(linearText(e.latex || ''))}</span>` : latexToMathML(e.latex || '', { display: e.display !== false }).replace('<math ', '<math style="font-family:inherit;margin:0" ')}</div>`;   // format linear: package textmore (UnicodeMath)
}

/** Shrink-to-fit: find the --fit factor that makes the text fit its box (call after mount). */
export function measureFit(textEl) {
  const inner = textEl.querySelector('.el-text-inner');
  if (!inner) return 1;
  if (!(textEl.clientHeight > 0) || !(textEl.clientWidth > 0)) return 1;   // not laid out: no shrinking
  const cs = getComputedStyle(textEl);
  const availH = textEl.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const availW = textEl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  if (availH <= 0 || availW <= 0) return 1;
  // vertical writing modes (text package: Text Direction) overflow across, in the block direction
  const vertical = isVerticalText(textEl);
  const fits = () => (vertical ? inner.scrollWidth <= availW + 1 && inner.scrollHeight <= availH + 1 : inner.scrollHeight <= availH + 1);
  textEl.style.setProperty('--fit', '1');
  if (fits()) return 1;
  let lo = 0.1, hi = 1;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2;
    textEl.style.setProperty('--fit', String(mid));
    if (fits()) lo = mid; else hi = mid;
  }
  textEl.style.setProperty('--fit', String(lo));
  return Math.round(lo * 1000) / 1000;
}
/** Is the text block laid out in a vertical writing mode? */
export function isVerticalText(textEl) { return /^(vertical|sideways)/.test(getComputedStyle(textEl).writingMode || ''); }
/** Natural width of a vertical text block's text (autofit 'resize' with a vertical direction). */
export function measureTextWidth(textEl) {
  const inner = textEl.querySelector('.el-text-inner');
  if (!inner) return 0;
  const cs = getComputedStyle(textEl);
  return Math.ceil(inner.scrollWidth + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight));
}

/** Natural height of a text box's text (autofit 'resize'). */
export function measureTextHeight(textEl) {
  const inner = textEl.querySelector('.el-text-inner');
  if (!inner) return 0;
  const cs = getComputedStyle(textEl);
  return Math.ceil(inner.scrollHeight + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom));
}

/** A scaled slide in a fixed box (thumbnails, previews). */
export function renderScaled(slide, doc, width, opts = {}) {
  const s = renderSlide(slide, doc, opts);
  const k = width / doc.size.w;
  const box = document.createElement('div');
  box.className = 'slide-scaled';
  box.style.cssText = `position:relative;width:${width}px;height:${Math.round(doc.size.h * k)}px;overflow:hidden;`;
  s.style.transformOrigin = '0 0';
  s.style.transform = `scale(${k})`;
  box.appendChild(s);
  return box;
}
