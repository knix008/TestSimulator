// The left side: a rail of tabs (templates, elements, text, uploads, draw, background, brand,
// layers, pages) and the open tab's content. Everything in it can be clicked (it goes on the page,
// in the middle) or dragged onto a page (it goes where it is dropped). The panel keeps no state of
// its own: it is drawn again from the app (renderSidePanel) and its clicks go back to the app.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { LEFT_TABS } from '../domain/settings.js';
import { SHAPE_GROUPS, FRAME_SHAPES, shapeIcon } from '../design/shapes.js';
import { GRAPHIC_ICONS, ICON_GROUPS, EMOJI_GROUPS, TEXT_PRESETS, TEXT_COMBOS, SWATCHES, GRADIENTS, PATTERNS, patternTile, LINE_PRESETS } from '../design/library.js';
import { CHART_KINDS } from '../design/charts.js';
import { pageSvg } from '../design/render.js';
import { openColorPopover } from './colorpop.js';
import { bounds } from '../design/model.js';
import { PHOTO_GRIDS, gridPreview, STYLE_PRESETS, stylePreview } from '../design/extras.js';

export const TAB_ICONS = { tools: 'pointer', templates: 'template', elements: 'shapes', text: 'textTool', uploads: 'importFile', draw: 'pencil', background: 'pageBg', brand: 'palette', layers: 'layers', pages: 'pagesPanel' };

const item = (data) => escapeHtml(JSON.stringify(data));
/** A tile that adds `data` when clicked and can be dragged onto a page. */
const tile = (data, inner, label, cls = '') => `<button type="button" class="lib-tile ${cls}" draggable="true" data-item="${item(data)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${inner}</button>`;

export const graphicSvg = (name, size = 28) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GRAPHIC_ICONS[name] ?? ''}</svg>`;

const lineSvg = ([start, end, dash, curve]) => {
  const d = curve === 'elbow' ? 'M4 22H22V8H40' : curve === 'curve' ? 'M4 22C16 22 24 6 40 8' : 'M4 15H40';
  const dashArray = dash === 'dash' ? '6 4' : dash === 'dot' ? '1 4' : '';
  const cap = (kind, x, y, dir) => {
    if (kind === 'arrow') return `<path d="M${x - 6 * dir} ${y - 5}L${x} ${y}L${x - 6 * dir} ${y + 5}" fill="none" stroke="currentColor" stroke-width="2"/>`;
    if (kind === 'triangle') return `<path d="M${x - 7 * dir} ${y - 5}L${x} ${y}L${x - 7 * dir} ${y + 5}z" fill="currentColor"/>`;
    if (kind === 'circle') return `<circle cx="${x}" cy="${y}" r="3.5" fill="currentColor"/>`;
    if (kind === 'square') return `<rect x="${x - 3.5}" y="${y - 3.5}" width="7" height="7" fill="currentColor"/>`;
    if (kind === 'bar') return `<path d="M${x} ${y - 6}V${y + 6}" stroke="currentColor" stroke-width="2"/>`;
    return '';
  };
  const [sx, sy, ex, ey] = curve === 'straight' ? [4, 15, 40, 15] : curve === 'elbow' ? [4, 22, 40, 8] : [4, 22, 40, 8];
  return `<svg viewBox="0 0 44 30" width="38" height="26" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.4" ${dashArray ? `stroke-dasharray="${dashArray}"` : ''} stroke-linecap="round"/>${cap(start, sx, sy, -1)}${cap(end, ex, ey, 1)}</svg>`;
};

const chartSvgIcon = (kind) => {
  const bars = (horizontal) => [8, 14, 11, 18].map((v, i) => (horizontal ? `<rect x="4" y="${4 + i * 6}" width="${v + 6}" height="4" rx="1"/>` : `<rect x="${4 + i * 6}" y="${24 - v}" width="4" height="${v}" rx="1"/>`)).join('');
  const body = {
    column: bars(false), bar: bars(true),
    stacked: [0, 1, 2, 3].map((i) => `<rect x="${4 + i * 6}" y="${12 - i}" width="4" height="${6 + i}" opacity=".55"/><rect x="${4 + i * 6}" y="${18}" width="4" height="6"/>`).join(''),
    line: '<path d="M3 20L9 13L15 16L21 7L27 10" fill="none" stroke="currentColor" stroke-width="2"/>',
    area: '<path d="M3 24V20L9 13L15 16L21 7L27 10V24Z" opacity=".75"/>',
    pie: '<circle cx="15" cy="14" r="10" opacity=".45"/><path d="M15 14V4A10 10 0 0 1 24.5 17Z"/>',
    donut: '<circle cx="15" cy="14" r="9" fill="none" stroke="currentColor" stroke-width="5" opacity=".45"/><path d="M15 5A9 9 0 0 1 24 14" fill="none" stroke="currentColor" stroke-width="5"/>',
    progress: '<rect x="3" y="11" width="24" height="6" rx="3" opacity=".35"/><rect x="3" y="11" width="16" height="6" rx="3"/>',
  }[kind];
  return `<svg viewBox="0 0 30 28" width="40" height="36" fill="currentColor" aria-hidden="true">${body}</svg>`;
};

/** A page drawn small (templates, pages): an <svg> fitted to `max` × `max`. */
export function miniPage(design, page, max = 140) {
  const k = max / Math.max(design.width, design.height);
  return pageSvg(design, page, { width: design.width * k, height: design.height * k, prefix: `m${Math.random().toString(36).slice(2, 6)}_` });
}

const search = (app, placeholder) => `<label class="lib-search">${icon('search')}<input type="search" data-panel-search value="${escapeHtml(app.state.panelSearch ?? '')}" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(placeholder)}"/></label>`;
const section = (title, body, glyph = '') => `<section class="lib-section"><h3>${glyph ? icon(glyph) : ''}<span>${escapeHtml(title)}</span></h3>${body}</section>`;
/** A category that folds and unfolds by its title; while searching every category is open. */
const foldSection = (app, key, title, body, glyph = '', count = 0) => {
  const searching = Boolean(String(app.state.panelSearch ?? '').trim());
  const folded = !searching && (app.settings().libFolded ?? []).includes(key);
  return `<section class="lib-section foldable ${folded ? 'folded' : ''}" data-section="${escapeHtml(key)}"><h3><button type="button" class="lib-fold" data-section-fold="${escapeHtml(key)}" aria-expanded="${!folded}" title="${escapeHtml(t(folded ? 'panel.unfold' : 'panel.fold'))}">${icon('chevronDown', 'icon fold-chevron')}${glyph ? icon(glyph) : ''}<span>${escapeHtml(title)}</span>${count ? `<small class="lib-count">${count}</small>` : ''}</button></h3>${folded ? '' : `<div class="lib-section-body">${body}</div>`}</section>`;
};
const tileCount = (html) => (html.match(/class="lib-tile/g) ?? []).length;
const matches = (app, ...texts) => {
  const q = String(app.state.panelSearch ?? '').trim().toLowerCase();
  return !q || texts.some((s) => String(s).toLowerCase().includes(q));
};

// ───────────────────────── tabs

function templatesTab(app) {
  const list = app.state.templates ?? [];
  const cat = app.state.templateCategory ?? 'all';
  const cats = ['all', ...new Set(list.map((tpl) => tpl.category))];
  const shown = list.filter((tpl) => (cat === 'all' || tpl.category === cat) && matches(app, tpl.name, t(`tplcat.${tpl.category}`)));
  return `${search(app, t('panel.searchTemplates'))}
    <div class="chip-row" role="radiogroup">${cats.map((c) => `<button type="button" class="chip ${c === cat ? 'on' : ''}" data-template-cat="${c}" role="radio" aria-checked="${c === cat}">${escapeHtml(t(`tplcat.${c}`))}</button>`).join('')}</div>
    <p class="lib-note">${icon('info')}<span>${escapeHtml(t('panel.templatesNote'))}</span></p>
    <div class="template-list">${shown.length ? shown.map((tpl) => `<button type="button" class="template-card" data-template="${escapeHtml(tpl.id)}" title="${escapeHtml(tpl.name)}">
        <span class="template-pic">${tpl.design ? miniPage(tpl.design, tpl.design.pages[0], 132) : ''}</span>
        <span class="template-name">${escapeHtml(tpl.name)}</span><small>${escapeHtml(`${tpl.width} × ${tpl.height} · ${t('panel.pagesShort', { n: tpl.design?.pages.length ?? 1 })}`)}</small></button>`).join('') : `<p class="lib-empty">${escapeHtml(list.length ? t('panel.nothingFound') : t('start.loadingTemplates'))}</p>`}</div>`;
}

/** My items: the user's own pictures and saved elements, first in Tools and Elements. */
function mineSection(app) {
  const list = (app.state.mine ?? []).filter((m) => matches(app, m.name ?? '', t('mine.title')));
  const tiles = list.map((m) => `<button type="button" class="lib-tile mine-tile" draggable="true" data-item="${item({ kind: 'mine', id: m.id })}" data-mine="${escapeHtml(m.id)}" title="${escapeHtml(`${m.name ?? ''} · ${t('mine.tileTip')}`)}" aria-label="${escapeHtml(m.name ?? '')}">${m.src ? `<img src="${escapeHtml(m.src)}" alt="" loading="lazy" draggable="false"/>` : icon('shapes')}${m.type === 'elements' ? `<i class="mine-kind">${icon('layers')}</i>` : ''}</button>`).join('');
  const actions = `<div class="mine-actions">
      <button type="button" class="chip" data-mine-action="add" title="${escapeHtml(t('mine.addFilesTip'))}">${icon('importFile')}<span>${escapeHtml(t('mine.add'))}</span></button>
      <button type="button" class="chip" data-mine-action="selection" title="${escapeHtml(t('mine.addSelection'))}">${icon('plus')}<span>${escapeHtml(t('mine.fromSelection'))}</span></button>
      <button type="button" class="chip" data-mine-action="paste" title="${escapeHtml(t('mine.pasteTip'))}">${icon('paste')}<span>${escapeHtml(t('cmd.paste'))}</span></button></div>`;
  const body = `${actions}${tiles ? `<div class="lib-grid mine-grid">${tiles}</div>` : `<p class="lib-empty">${escapeHtml(t('mine.empty'))}</p>`}`;
  return foldSection(app, 'mine', t('mine.title'), body, 'star', list.length);
}

/** The Elements tab; with `toolsOnly`, the Tools tab's part: shapes, lines, frames, icons and emoji by category. */
function elementsTab(app, toolsOnly = false) {
  const shapeTiles = (ids) => ids.filter((id) => matches(app, id, t(`shape.${id}`))).map((id) => tile({ kind: 'shape', shape: id }, shapeIcon(id, { size: 20 }), t(`shape.${id}`), 'shape-tile')).join('');
  const groups = Object.entries(SHAPE_GROUPS).map(([group, ids]) => { const tiles = shapeTiles(ids); return tiles ? foldSection(app, `shape:${group}`, t(`shapegroup.${group}`), `<div class="lib-grid compact">${tiles}</div>`, 'shapes', tileCount(tiles)) : ''; }).join('');
  const lines = matches(app, t('elements.lines'), 'line', 'arrow') ? foldSection(app, 'lines', t('elements.lines'), `<div class="lib-grid lines">${LINE_PRESETS.map((p, i) => tile({ kind: 'line', preset: i }, lineSvg(p), t('elements.lineN', { n: i + 1 }), 'line-tile')).join('')}</div>`, 'lineTool', LINE_PRESETS.length) : '';
  const frames = FRAME_SHAPES.filter((id) => matches(app, t('elements.frames'), 'frame', t(`shape.${id}`))).map((id) => tile({ kind: 'frame', shape: id }, `<span class="frame-icon">${shapeIcon(id, { size: 20, fill: 'url(#frame-hatch)' })}</span>`, `${t('elements.frame')} · ${t(`shape.${id}`)}`, 'frame-tile')).join('');
  const graphics = Object.entries(ICON_GROUPS).map(([group, ids]) => {
    const tiles = ids.filter((id) => GRAPHIC_ICONS[id] && matches(app, id, t(`graphic.${id}`, null, id), t(`icongroup.${group}`))).map((id) => tile({ kind: 'icon', icon: id }, graphicSvg(id), t(`graphic.${id}`, null, id), 'icon-tile')).join('');
    return tiles ? foldSection(app, `icon:${group}`, `${t('elements.graphics')} · ${t(`icongroup.${group}`)}`, `<div class="lib-grid">${tiles}</div>`, 'star', tileCount(tiles)) : '';
  }).join('');
  const stickers = Object.entries(EMOJI_GROUPS).map(([group, chars]) => (matches(app, t('elements.stickers'), t(`emojigroup.${group}`), 'emoji') ? foldSection(app, `emoji:${group}`, `${t('elements.stickers')} · ${t(`emojigroup.${group}`)}`, `<div class="lib-grid emoji-grid">${chars.map((c) => tile({ kind: 'emoji', char: c }, `<span class="emoji-glyph">${c}</span>`, c, 'emoji-tile')).join('')}</div>`, 'emoji', chars.length) : '')).join('');
  const tables = matches(app, t('elements.tables'), 'table') ? foldSection(app, 'tables', t('elements.tables'), `<div class="lib-grid wide">${[[2, 2], [3, 3], [4, 3], [3, 5], [5, 4], [2, 6]].map(([c, r]) => tile({ kind: 'table', cols: c, rows: r }, `<span class="table-icon" style="--c:${c};--r:${r}">${'<i></i>'.repeat(c * r)}</span><small>${c} × ${r}</small>`, t('elements.tableN', { c, r }), 'table-tile')).join('')}</div>`, 'table', 6) : '';
  const charts = CHART_KINDS.filter((k) => matches(app, t('elements.charts'), t(`chart.${k}`))).map((k) => tile({ kind: 'chart', chart: k }, `${chartSvgIcon(k)}<small>${escapeHtml(t(`chart.${k}`))}</small>`, t(`chart.${k}`), 'chart-tile')).join('');
  const extra = [
    matches(app, t('elements.qr'), 'qr') ? tile({ kind: 'qr' }, `${icon('qr')}<small>${escapeHtml(t('elements.qr'))}</small>`, t('elements.qr'), 'chart-tile') : '',
    matches(app, t('elements.sticky'), 'sticky', 'note') ? tile({ kind: 'sticky' }, `${icon('notes')}<small>${escapeHtml(t('elements.sticky'))}</small>`, t('elements.sticky'), 'chart-tile') : '',
    matches(app, t('elements.gradientBox'), 'gradient') ? tile({ kind: 'gradientShape' }, `<span class="grad-chip" style="background:linear-gradient(135deg,#6d28d9,#db2777)"></span><small>${escapeHtml(t('elements.gradientBox'))}</small>`, t('elements.gradientBox'), 'chart-tile') : '',
  ].join('');
  const mine = mineSection(app);
  const toolKeys = ['mine', ...Object.keys(SHAPE_GROUPS).map((g) => `shape:${g}`), 'lines', 'frames', 'grids', ...Object.keys(ICON_GROUPS).map((g) => `icon:${g}`), ...Object.keys(EMOJI_GROUPS).map((g) => `emoji:${g}`)];
  const allKeys = toolsOnly ? toolKeys : [...toolKeys, 'tables', 'charts', 'more'];
  const foldAll = `<div class="lib-fold-all" data-fold-keys="${escapeHtml(allKeys.join(' '))}"><button type="button" class="chip" data-fold-all="fold">${icon('chevronUp')}<span>${escapeHtml(t('panel.foldAll'))}</span></button><button type="button" class="chip" data-fold-all="unfold">${icon('chevronDown')}<span>${escapeHtml(t('panel.unfoldAll'))}</span></button></div>`;
  const hatch = '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><pattern id="frame-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#c7cdd8"/><rect width="3" height="6" fill="#aeb6c4"/></pattern></defs></svg>';
  const framesHtml = frames ? foldSection(app, 'frames', t('elements.frames'), `<div class="lib-grid compact">${frames}</div>`, 'picture', tileCount(frames)) : '';
  // Photo grids: frames that fill the page in rows and columns (a collage; pictures dropped on them fill them).
  const gridIds = Object.keys(PHOTO_GRIDS).filter((id) => matches(app, t('elements.grids'), 'grid', t(`grid.${id}`)));
  const grids = gridIds.length ? foldSection(app, 'grids', t('elements.grids'), `<div class="lib-grid grids">${gridIds.map((id) => tile({ kind: 'grid', grid: id }, gridPreview(id), `${t('elements.grid')} · ${t(`grid.${id}`)}`, 'grid-tile')).join('')}</div>`, 'columns', gridIds.length) : '';
  if (toolsOnly) return `${foldAll}${hatch}${mine}${groups}${lines}${framesHtml}${grids}${graphics}${stickers}`;
  return `${search(app, t('panel.searchElements'))}
    <div class="lib-fold-all" data-fold-keys="${escapeHtml(allKeys.join(' '))}"><button type="button" class="chip" data-fold-all="fold">${icon('chevronUp')}<span>${escapeHtml(t('panel.foldAll'))}</span></button><button type="button" class="chip" data-fold-all="unfold">${icon('chevronDown')}<span>${escapeHtml(t('panel.unfoldAll'))}</span></button></div>
    <svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><pattern id="frame-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#c7cdd8"/><rect width="3" height="6" fill="#aeb6c4"/></pattern></defs></svg>
    ${mine}${groups}${lines}${frames ? foldSection(app, 'frames', t('elements.frames'), `<div class="lib-grid compact">${frames}</div>`, 'picture', tileCount(frames)) : ''}${grids}${graphics}${stickers}${tables}${charts ? foldSection(app, 'charts', t('elements.charts'), `<div class="lib-grid wide">${charts}</div>`, 'chartIcon', tileCount(charts)) : ''}${extra ? foldSection(app, 'more', t('elements.more'), `<div class="lib-grid wide">${extra}</div>`, 'plus', tileCount(extra)) : ''}
    ${groups || lines || frames || grids || graphics || stickers || tables || charts || extra ? '' : `<p class="lib-empty">${escapeHtml(t('panel.nothingFound'))}</p>`}`;
}

function textTab(app) {
  const presets = TEXT_PRESETS.map((p) => `<button type="button" class="text-preset preset-${p.id}" draggable="true" data-item="${item({ kind: 'text', preset: p.id })}" style="font-size:${Math.max(12, Math.min(26, p.size / 3.4))}px;font-weight:${p.bold ? 700 : 400};${p.italic ? 'font-style:italic;' : ''}${p.font ? `font-family:${escapeHtml(p.font)};` : ''}${p.case === 'upper' ? 'text-transform:uppercase;letter-spacing:.12em;' : ''}">${escapeHtml(t(`textpreset.${p.id}`))}</button>`).join('');
  const combos = TEXT_COMBOS.map((c) => `<button type="button" class="text-combo combo-${c.id}" draggable="true" data-item="${item({ kind: 'combo', id: c.id })}" title="${escapeHtml(t(`combo.${c.id}`))}">${c.items.map((it) => `<span style="font-size:${Math.max(9, Math.min(22, it.size / 4.6))}px;font-weight:${it.bold ? 800 : 400};${it.italic ? 'font-style:italic;' : ''}${it.font ? `font-family:${escapeHtml(it.font)};` : ''}color:${it.effect?.kind === 'neon' ? '#ec4899' : it.effect?.kind === 'hollow' ? 'transparent;-webkit-text-stroke:1.2px #1f2430' : escapeHtml(it.color ?? 'inherit')};${it.case === 'upper' ? 'text-transform:uppercase;letter-spacing:.14em;' : ''}">${escapeHtml(t(it.key))}</span>`).join('')}</button>`).join('');
  const fonts = (app.fonts?.() ?? []).slice(0, 60).filter((f) => f && matches(app, f));
  return `<button type="button" class="button primary wide-button" data-item="${item({ kind: 'text', preset: 'body' })}">${icon('textTool')}<span>${escapeHtml(t('text.addBox'))}</span></button>
    ${section(t('text.styles'), `<div class="text-presets">${presets}</div>`, 'font')}
    ${section(t('text.combos'), `<div class="text-combos">${combos}</div>`, 'sparkles')}
    ${section(t('text.fonts'), `${search(app, t('panel.searchFonts'))}<div class="font-list">${fonts.map((f) => `<button type="button" class="font-row" data-font-apply="${escapeHtml(f)}" style="font-family:'${escapeHtml(f)}'" title="${escapeHtml(t('text.applyFont'))}">${escapeHtml(f)}</button>`).join('')}</div>`, 'font')}`;
}

function uploadsTab(app) {
  const list = app.state.uploads ?? [];
  const shown = list.filter((u) => matches(app, u.name));
  return `<div class="upload-actions">
      <button type="button" class="button primary" data-panel-action="upload">${icon('importFile')}<span>${escapeHtml(t('uploads.add'))}</span></button>
      <button type="button" class="button" data-panel-action="camera">${icon('picture')}<span>${escapeHtml(t('uploads.camera'))}</span></button>
      <button type="button" class="button" data-panel-action="pastePicture">${icon('paste')}<span>${escapeHtml(t('uploads.paste'))}</span></button>
      <button type="button" class="button" data-panel-action="pictureUrl">${icon('link')}<span>${escapeHtml(t('uploads.url'))}</span></button>
    </div>
    <p class="lib-note">${icon('drop')}<span>${escapeHtml(t('uploads.note'))}</span></p>
    ${list.length > 6 ? search(app, t('panel.searchUploads')) : ''}
    <div class="upload-grid">${shown.length ? shown.map((u) => `<div class="upload-tile"><button type="button" class="upload-pic" draggable="true" data-item="${item({ kind: 'upload', id: u.id })}" title="${escapeHtml(u.name)}"><img src="${escapeHtml(u.src)}" alt="${escapeHtml(u.name)}" loading="lazy"/></button>
        <button type="button" class="upload-menu icon-button" data-upload-menu="${escapeHtml(u.id)}" title="${escapeHtml(t('uploads.more'))}" aria-label="${escapeHtml(t('uploads.more'))}">${icon('menu')}</button></div>`).join('') : `<p class="lib-empty">${escapeHtml(t('uploads.empty'))}</p>`}</div>`;
}

function drawTab(app) {
  const s = app.settings();
  const tool = app.tool();
  const brushes = [['pen', 'pencil'], ['marker', 'brush'], ['highlighter', 'highlight']];
  return `<div class="draw-tools" role="radiogroup">${brushes.map(([id, glyph]) => `<button type="button" class="draw-tool ${tool === 'draw' && s.brush === id ? 'on' : ''}" data-brush="${id}" role="radio" aria-checked="${tool === 'draw' && s.brush === id}">${icon(glyph)}<span>${escapeHtml(t(`brush.${id}`))}</span></button>`).join('')}
      <button type="button" class="draw-tool ${tool === 'eraser' ? 'on' : ''}" data-brush="eraser" role="radio" aria-checked="${tool === 'eraser'}">${icon('clear')}<span>${escapeHtml(t('brush.eraser'))}</span></button></div>
    ${section(t('draw.color'), `<div class="swatches">${SWATCHES.map((c) => `<button type="button" class="swatch ${c === s.penColor ? 'on' : ''}" data-pen-color="${c}" style="--c:${c}" title="${c}" aria-label="${c}"></button>`).join('')}<label class="swatch custom" title="${escapeHtml(t('color.custom'))}"><input type="color" data-pen-color-input value="${s.penColor}"/></label></div>`, 'textColor')}
    ${section(t('draw.size'), `<div class="range-row"><input type="range" min="1" max="80" step="1" value="${s.penSize}" data-pen-size aria-label="${escapeHtml(t('draw.size'))}"/><output>${s.penSize}</output></div><div class="pen-preview"><span style="width:${Math.min(80, s.penSize)}px;height:${Math.min(80, s.penSize)}px;background:${s.penColor};opacity:${s.brush === 'highlighter' ? 0.45 : 1}"></span></div>`, 'lineWeight')}
    <p class="lib-note">${icon('info')}<span>${escapeHtml(t('draw.note'))}</span></p>
    ${tool === 'draw' || tool === 'eraser' ? `<button type="button" class="button wide-button" data-panel-action="stopDrawing">${icon('pointer')}<span>${escapeHtml(t('draw.stop'))}</span></button>` : ''}`;
}

// Where a radial gradient is centred: [cx, cy] as fractions of the page.
export const RADIAL_CENTERS = { center: [0.5, 0.5], top: [0.5, 0], bottom: [0.5, 1], left: [0, 0.5], right: [1, 0.5], topLeft: [0, 0], topRight: [1, 0], bottomLeft: [0, 1], bottomRight: [1, 1] };
const centerOf = (g) => Object.entries(RADIAL_CENTERS).find(([, [x, y]]) => x === (g.cx ?? 0.5) && y === (g.cy ?? 0.5))?.[0] ?? 'center';

/** The gradient as CSS for the editor's preview bar (the same angle and stops the page uses). */
export const gradientPreview = (g) => {
  const stops = [...g.stops].sort((a, b) => a[0] - b[0]).map(([o, c]) => `${c} ${Math.round(o * 100)}%`).join(', ');
  return g.type === 'radial' ? `radial-gradient(ellipse ${(g.r ?? 0.6) * 100}% ${(g.r ?? 0.6) * 100}% at ${(g.cx ?? 0.5) * 100}% ${(g.cy ?? 0.5) * 100}%, ${stops})` : `linear-gradient(${(g.angle ?? 0) + 90}deg, ${stops})`;
};

/** The page's gradient in detail: kind, angle or centre and size, and every colour stop (colour, place). */
function gradientEditor(bg) {
  const g = bg.gradient;
  if (!g) return `<button type="button" class="button wide-button" data-bg-grad-make>${icon('palette')}<span>${escapeHtml(t('bg.makeGradient'))}</span></button>`;
  const row = (glyph, label, control) => `<div class="grad-row"><span class="grad-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="grad-control">${control}</span></div>`;
  const kinds = [['linear', t('bg.gradLinear'), 'lineTool'], ['radial', t('bg.gradRadial'), 'ellipseTool']];
  return `<div class="grad-edit">
      <div class="grad-preview" style="--g:${escapeHtml(gradientPreview(g))}"></div>
      ${row('palette', t('bg.gradType'), `<span class="segmented">${kinds.map(([id, label, glyph]) => `<button type="button" class="segment ${(g.type ?? 'linear') === id ? 'active' : ''}" data-bg-grad-type="${id}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`).join('')}</span>`)}
      ${g.type === 'radial'
        ? `${row('alignCenter', t('bg.gradCenter'), `<select data-bg-grad-center>${Object.keys(RADIAL_CENTERS).map((id) => `<option value="${id}" ${centerOf(g) === id ? 'selected' : ''}>${escapeHtml(t(`bg.center.${id}`))}</option>`).join('')}</select>`)}
          ${row('zoomIn', t('bg.gradSize'), `<input type="number" data-bg-grad-size min="20" max="200" step="5" value="${Math.round((g.r ?? 0.6) * 100)}" data-unit="%"/>`)}`
        : row('rotateRight', t('bg.gradAngle'), `<input type="number" data-bg-grad-angle min="0" max="359" step="15" value="${Math.round(g.angle ?? 0)}" data-unit="°"/>`)}
      <div class="grad-stops-head"><span>${escapeHtml(t('bg.gradStops'))}</span><span class="grow"></span>
        <button type="button" class="icon-button" data-bg-grad-reverse title="${escapeHtml(t('bg.gradReverse'))}" aria-label="${escapeHtml(t('bg.gradReverse'))}">${icon('flipH')}</button>
        <button type="button" class="icon-button" data-bg-stop-add ${g.stops.length >= 6 ? 'disabled' : ''} title="${escapeHtml(t('bg.gradAddStop'))}" aria-label="${escapeHtml(t('bg.gradAddStop'))}">${icon('plus')}</button></div>
      ${g.stops.map(([o, c], i) => `<div class="grad-stop">
        <button type="button" class="color-button" data-bg-stop-color="${i}" style="--c:${escapeHtml(c)}" title="${escapeHtml(t('bg.gradStopColor', { n: i + 1 }))}"><span class="color-chip"><i></i></span><b>${escapeHtml(c)}</b></button>
        <input type="number" data-bg-stop-pos="${i}" min="0" max="100" step="5" value="${Math.round(o * 100)}" data-unit="%" aria-label="${escapeHtml(t('bg.gradStopPos', { n: i + 1 }))}"/>
        <button type="button" class="icon-button" data-bg-stop-remove="${i}" ${g.stops.length <= 2 ? 'disabled' : ''} title="${escapeHtml(t('bg.gradRemoveStop'))}" aria-label="${escapeHtml(t('bg.gradRemoveStop'))}">${icon('close')}</button></div>`).join('')}
    </div>`;
}

function backgroundTab(app) {
  const page = app.page();
  const bg = page?.background ?? {};
  const pc = bg.patternColor ?? '#d4d4d8';
  const custom = bg.color && !SWATCHES.includes(bg.color) ? bg.color : null;
  return `${section(t('bg.colors'), `<div class="swatches">${SWATCHES.map((c) => `<button type="button" class="swatch ${!bg.gradient && !bg.pattern && c === bg.color ? 'on' : ''}" data-bg-color="${c}" style="--c:${c}" title="${c}" aria-label="${c}"></button>`).join('')}</div>
      <div class="bg-custom-row"><span class="bg-custom-label">${icon('palette')}<span>${escapeHtml(t('bg.customColor'))}</span></span><button type="button" class="color-button ${custom && !bg.gradient ? 'on' : ''}" data-bg-custom style="--c:${escapeHtml(bg.color || '#ffffff')}" title="${escapeHtml(t('color.custom'))}"><span class="color-chip"><i></i></span><b>${escapeHtml(bg.color || '#ffffff')}</b></button></div>`, 'pageColor')}
    ${section(t('bg.gradients'), `<div class="swatches">${GRADIENTS.map((g, i) => `<button type="button" class="swatch grad" data-bg-gradient="${i}" style="--c:linear-gradient(${g[2] + 90}deg, ${g[0]}, ${g[1]})" aria-label="${escapeHtml(t('bg.gradientN', { n: i + 1 }))}"></button>`).join('')}</div>
      ${gradientEditor(bg)}`, 'palette')}
    ${section(t('bg.patterns'), `<div class="swatches">${PATTERNS.map((p) => `<button type="button" class="swatch pattern ${bg.pattern === p ? 'on' : ''}" data-bg-pattern="${p}" style="--c:url('${patternTile(p, pc, '#ffffff')}')" title="${escapeHtml(t(`pattern.${p}`))}" aria-label="${escapeHtml(t(`pattern.${p}`))}"></button>`).join('')}</div>
      ${bg.pattern ? `<div class="row-mini"><span>${escapeHtml(t('bg.patternColor'))}</span><input type="color" data-bg-pattern-color value="${pc}"/><span>${escapeHtml(t('bg.patternSize'))}</span><input type="range" min="10" max="200" step="2" value="${bg.patternSize ?? 40}" data-bg-pattern-size/></div>` : ''}`, 'grid')}
    ${section(t('bg.picture'), `<div class="upload-actions"><button type="button" class="button" data-panel-action="bgPicture">${icon('picture')}<span>${escapeHtml(t('bg.choosePicture'))}</span></button>${bg.image ? `<button type="button" class="button" data-panel-action="bgPictureClear">${icon('imageClear')}<span>${escapeHtml(t('bg.removePicture'))}</span></button>` : ''}</div>
      ${bg.image ? `<div class="row-mini"><span>${escapeHtml(t('bg.fit'))}</span><select data-bg-fit>${['cover', 'contain', 'stretch', 'tile'].map((f) => `<option value="${f}" ${(bg.imageFit ?? 'cover') === f ? 'selected' : ''}>${escapeHtml(t(`fit.${f}`))}</option>`).join('')}</select></div>
      <div class="row-mini"><span>${escapeHtml(t('props.opacity'))}</span><input type="range" min="0" max="100" value="${Math.round((bg.imageOpacity ?? 1) * 100)}" data-bg-opacity/></div>` : ''}`, 'picture')}
    <div class="upload-actions"><button type="button" class="button" data-panel-action="bgAll">${icon('pageDuplicate')}<span>${escapeHtml(t('bg.applyAll'))}</span></button><button type="button" class="button" data-panel-action="bgReset">${icon('refresh')}<span>${escapeHtml(t('bg.reset'))}</span></button></div>`;
}

function brandTab(app) {
  const brand = app.state.brand;
  const design = app.design();
  const used = app.designColors?.() ?? [];
  const parts = app.state.styleParts ?? { colors: true, fonts: true };
  // Styles: a palette and a font pair over the whole design at once (Undo takes it back).
  const styles = section(t('style.title'), `
      <div class="style-parts"><label><input type="checkbox" data-style-part="colors" ${parts.colors ? 'checked' : ''}/><span>${escapeHtml(t('style.colors'))}</span></label><label><input type="checkbox" data-style-part="fonts" ${parts.fonts ? 'checked' : ''}/><span>${escapeHtml(t('style.fonts'))}</span></label></div>
      <div class="style-grid">${STYLE_PRESETS.map((p) => `<button type="button" class="style-tile" data-style-apply="${p.id}" ${design && (parts.colors || parts.fonts) ? '' : 'disabled'} title="${escapeHtml(`${t('style.apply')} · ${t(`style.${p.id}`)}`)}">${stylePreview(p)}<span>${escapeHtml(t(`style.${p.id}`))}</span></button>`).join('')}</div>`, 'palette');
  return `${styles}
    <label class="field-row"><span>${escapeHtml(t('brand.name'))}</span><input type="text" data-brand-name value="${escapeHtml(brand.name)}" placeholder="${escapeHtml(t('brand.namePlaceholder'))}"/></label>
    ${section(t('brand.colors'), `<div class="swatches">${brand.colors.map((c, i) => `<span class="swatch-wrap"><button type="button" class="swatch" data-apply-color="${c}" style="--c:${c}" title="${escapeHtml(t('brand.applyColor'))} ${c}" aria-label="${c}"></button><button type="button" class="swatch-x" data-brand-color-remove="${i}" title="${escapeHtml(t('brand.removeColor'))}" aria-label="${escapeHtml(t('brand.removeColor'))}">×</button></span>`).join('')}<label class="swatch custom" title="${escapeHtml(t('brand.addColor'))}"><input type="color" data-brand-color-add value="#4f46e5"/></label></div>
      ${used.length ? `<p class="lib-sub">${escapeHtml(t('brand.inDesign'))}</p><div class="swatches">${used.slice(0, 18).map((c) => `<button type="button" class="swatch" data-brand-color-take="${c}" style="--c:${c}" title="${escapeHtml(t('brand.keepColor'))} ${c}" aria-label="${c}"></button>`).join('')}</div>` : ''}`, 'palette')}
    ${section(t('brand.fonts'), `<label class="field-row"><span>${escapeHtml(t('brand.headingFont'))}</span><input type="text" list="font-names" data-brand-font="headingFont" value="${escapeHtml(brand.headingFont)}"/></label><label class="field-row"><span>${escapeHtml(t('brand.bodyFont'))}</span><input type="text" list="font-names" data-brand-font="bodyFont" value="${escapeHtml(brand.bodyFont)}"/></label>
      <datalist id="font-names">${(app.fonts?.() ?? []).filter(Boolean).slice(0, 300).map((f) => `<option value="${escapeHtml(f)}"></option>`).join('')}</datalist>
      <div class="upload-actions"><button type="button" class="button" data-panel-action="brandFonts" ${design ? '' : 'disabled'}>${icon('font')}<span>${escapeHtml(t('brand.applyFonts'))}</span></button></div>`, 'font')}
    ${section(t('brand.logos'), `<div class="upload-grid">${brand.logos.map((l, i) => `<div class="upload-tile"><button type="button" class="upload-pic" draggable="true" data-item="${item({ kind: 'logo', index: i })}" title="${escapeHtml(t('brand.logo'))}"><img src="${escapeHtml(l.src)}" alt=""/></button><button type="button" class="upload-menu icon-button" data-brand-logo-remove="${i}" title="${escapeHtml(t('brand.removeLogo'))}" aria-label="${escapeHtml(t('brand.removeLogo'))}">${icon('close')}</button></div>`).join('')}</div>
      <div class="upload-actions"><button type="button" class="button" data-panel-action="brandLogo">${icon('importFile')}<span>${escapeHtml(t('brand.addLogo'))}</span></button></div>`, 'star')}`;
}

const TYPE_ICONS = { text: 'textTool', shape: 'shapes', line: 'lineTool', image: 'picture', frame: 'picture', draw: 'pencil', icon: 'star', emoji: 'emoji', table: 'table', chart: 'chartIcon', qr: 'qr', video: 'video', group: 'groupShapes' };

/** A short name for an element (its own name, its text, or its kind). */
export function elementLabel(el) {
  if (el.name) return el.name;
  if (typeof el.text === 'string' && el.text.trim() && el.type !== 'qr') return el.text.trim().split('\n')[0].slice(0, 40);
  if (el.type === 'shape') return t(`shape.${el.shape}`);
  if (el.type === 'emoji') return `${el.char} ${t('type.emoji')}`;
  if (el.type === 'icon') return `${t(`graphic.${el.icon}`, null, el.icon)}`;
  if (el.type === 'chart') return `${t('type.chart')} · ${t(`chart.${el.chart}`)}`;
  return t(`type.${el.type}`);
}

function layersTab(app) {
  const page = app.page();
  const selected = new Set(app.selection());
  const els = page ? [...page.elements].reverse() : [];
  return `<p class="lib-note">${icon('info')}<span>${escapeHtml(t('layers.note'))}</span></p>
    <ol class="layer-list" aria-label="${escapeHtml(t('panel.tab.layers'))}">${els.length ? els.map((el) => {
      const b = bounds(el);
      return `<li class="layer-row ${selected.has(el.id) ? 'on' : ''} ${el.hidden ? 'is-hidden' : ''}" data-layer="${escapeHtml(el.id)}" draggable="true">
        <span class="layer-thumb">${icon(TYPE_ICONS[el.type] ?? 'shapes')}</span>
        <span class="layer-name" title="${escapeHtml(`${Math.round(b.w)} × ${Math.round(b.h)}`)}">${escapeHtml(elementLabel(el))}</span>
        <button type="button" class="icon-button" data-layer-toggle="hidden" title="${escapeHtml(t(el.hidden ? 'layers.show' : 'layers.hide'))}" aria-label="${escapeHtml(t(el.hidden ? 'layers.show' : 'layers.hide'))}">${icon(el.hidden ? 'eye' : 'eye', el.hidden ? 'icon off' : 'icon')}</button>
        <button type="button" class="icon-button ${el.locked ? 'on' : ''}" data-layer-toggle="locked" title="${escapeHtml(t(el.locked ? 'layers.unlock' : 'layers.lock'))}" aria-label="${escapeHtml(t(el.locked ? 'layers.unlock' : 'layers.lock'))}">${icon('lock', el.locked ? 'icon' : 'icon off')}</button>
      </li>`;
    }).join('') : `<li class="lib-empty">${escapeHtml(t('layers.empty'))}</li>`}</ol>`;
}

function pagesTab(app) {
  const design = app.design();
  if (!design) return '';
  const current = app.pageIndex();
  const picks = app.pagePicks().length > 1 ? app.pagePicks() : [];
  return `<div class="upload-actions"><button type="button" class="button primary" data-page-cmd="add">${icon('pageAdd')}<span>${escapeHtml(t('page.add'))}</span></button><button type="button" class="button" data-page-cmd="duplicate">${icon('pageDuplicate')}<span>${escapeHtml(t('page.duplicate'))}</span></button></div>
    ${picks.length ? `<div class="page-picks"><span>${escapeHtml(t('page.picked', { n: picks.length }))}</span><button type="button" class="button danger" data-pages-delete ${picks.length >= design.pages.length ? 'disabled' : ''}>${icon('pageDelete')}<span>${escapeHtml(t('page.deleteSelected', { n: picks.length }))}</span></button></div>` : `<p class="muted page-pick-tip">${escapeHtml(t('page.pickTip'))}</p>`}
    <ol class="page-list">${design.pages.map((p, i) => `<li class="page-row ${i === current ? 'on' : ''} ${picks.includes(i) ? 'picked' : ''} ${p.hidden ? 'is-hidden' : ''}" data-page-go="${i}" tabindex="0" draggable="true" data-page-drag="${i}">
      <span class="page-num">${i + 1}</span><span class="page-pic">${miniPage(design, p, 110)}</span>
      <span class="page-info"><b>${escapeHtml(p.name || t('page.label', { n: i + 1 }))}</b><small>${escapeHtml(t('page.elements', { n: p.elements.length }))}${p.notes ? ` · ${escapeHtml(t('page.hasNotes'))}` : ''}</small></span>
      <button type="button" class="icon-button page-delete" data-page-delete="${i}" ${design.pages.length < 2 ? 'disabled' : ''} title="${escapeHtml(t('page.delete'))}" aria-label="${escapeHtml(t('page.delete'))}">${icon('trash')}</button></li>`).join('')}</ol>`;
}

const TABS = { tools: (app) => elementsTab(app, true), templates: templatesTab, elements: elementsTab, text: textTab, uploads: uploadsTab, draw: drawTab, background: backgroundTab, brand: brandTab, layers: layersTab, pages: pagesTab };

export function renderSidePanel(app, host) {
  const tab = app.settings().leftTab;
  const open = app.settings().leftOpen;
  const scroll = host.querySelector('.lib-body')?.scrollTop ?? 0;
  const sameTab = host.dataset.libTab === tab;
  host.dataset.libTab = tab;
  const fold = open ? { action: 'closeLeft', glyph: 'panelFoldLeft', tip: t('panel.foldLeft') } : { action: 'openLeft', glyph: 'panelFoldRight', tip: t('panel.unfoldLeft') };
  host.innerHTML = `<header class="left-titlebar"><h2>${icon('panelLeft')}<span>${escapeHtml(t('panel.leftTitle'))}</span></h2><button type="button" class="icon-button panel-fold" data-panel-action="${fold.action}" title="${escapeHtml(fold.tip)}" aria-label="${escapeHtml(fold.tip)}" aria-expanded="${open}">${icon(fold.glyph)}</button></header>
    <div class="left-body"><nav class="side-rail" role="tablist" aria-label="${escapeHtml(t('panel.left'))}">${LEFT_TABS.map((id) => `<button type="button" class="rail-tab ${id === tab && open ? 'on' : ''}" data-left-tab="${id}" role="tab" aria-selected="${id === tab && open}" title="${escapeHtml(t(`panel.tab.${id}`))}">${icon(TAB_ICONS[id])}<span>${escapeHtml(t(`panel.tab.${id}`))}</span></button>`).join('')}</nav>
    <div class="lib-pane" ${open ? '' : 'hidden'}>${tab === 'tools' ? app.toolDock?.() ?? '' : ''}<header class="lib-head" ${tab === 'tools' ? 'hidden' : ''}><h2>${icon(TAB_ICONS[tab])}<span>${escapeHtml(t(`panel.tab.${tab}`))}</span></h2></header>
    <div class="lib-body">${open ? TABS[tab](app) : ''}</div></div></div>`;
  if (sameTab) host.querySelector('.lib-body').scrollTop = scroll;
}

/** Clicks in the panel: true when handled. */
export function sidePanelClick(app, event) {
  const el = event.target;
  const fold = el.closest('[data-section-fold]');
  if (fold) {
    const key = fold.dataset.sectionFold;
    const list = new Set(app.settings().libFolded ?? []);
    if (list.has(key)) list.delete(key); else list.add(key);
    app.updateSettings({ libFolded: [...list] }, { quiet: true });
    return true;
  }
  const foldAll = el.closest('[data-fold-all]');
  if (foldAll) {
    const keys = (el.closest('[data-fold-keys]')?.dataset.foldKeys ?? '').split(' ').filter(Boolean);
    const list = new Set(app.settings().libFolded ?? []);
    for (const k of keys) { if (foldAll.dataset.foldAll === 'fold') list.add(k); else list.delete(k); }
    app.updateSettings({ libFolded: [...list] }, { quiet: true });
    return true;
  }
  const tabButton = el.closest('[data-left-tab]');
  if (tabButton) {
    const id = tabButton.dataset.leftTab;
    const s = app.settings();
    app.state.panelSearch = '';
    app.updateSettings(s.leftTab === id && s.leftOpen ? { leftOpen: false } : { leftTab: id, leftOpen: true }, { quiet: true });
    if (id === 'draw' && !['draw', 'eraser'].includes(app.tool())) app.setTool('draw');
    return true;
  }
  const mineAct = el.closest('[data-mine-action]');
  if (mineAct) { if (!mineAct.disabled) app.mineAction(mineAct.dataset.mineAction); return true; }
  const add = el.closest('[data-item]');
  if (add) { app.addItem(JSON.parse(add.dataset.item)); return true; }
  const tpl = el.closest('[data-template]');
  if (tpl) { app.useTemplate(tpl.dataset.template); return true; }
  const cat = el.closest('[data-template-cat]');
  if (cat) { app.state.templateCategory = cat.dataset.templateCat; app.renderLeft(); return true; }
  const action = el.closest('[data-panel-action]');
  if (action) { app.panelAction(action.dataset.panelAction, action); return true; }
  const fontApply = el.closest('[data-font-apply]');
  if (fontApply) { app.setProp('font', fontApply.dataset.fontApply); return true; }
  const brush = el.closest('[data-brush]');
  if (brush) {
    if (brush.dataset.brush === 'eraser') app.setTool('eraser');
    else { app.updateSettings({ brush: brush.dataset.brush }, { quiet: true }); app.setTool('draw'); }
    return true;
  }
  const pen = el.closest('[data-pen-color]');
  if (pen) { app.updateSettings({ penColor: pen.dataset.penColor }, { quiet: true }); app.setTool('draw'); return true; }
  const bgColor = el.closest('[data-bg-color]');
  if (bgColor) { app.setBackground({ color: bgColor.dataset.bgColor, gradient: null, pattern: null }); return true; }
  const bgGrad = el.closest('[data-bg-gradient]');
  if (bgGrad) { const g = GRADIENTS[Number(bgGrad.dataset.bgGradient)]; app.setBackground({ gradient: { type: 'linear', angle: g[2], stops: [[0, g[0]], [1, g[1]]] }, color: g[0], pattern: null }); return true; }
  // The custom colour, the gradient editor and its stops.
  const gradOf = () => { const g = app.page()?.background?.gradient; return g ? { ...g, stops: g.stops.map((s) => [...s]) } : null; };
  const setGrad = (g, live = false) => app.setBackground({ gradient: g, color: [...g.stops].sort((a, b) => a[0] - b[0])[0][1], pattern: null }, { live });
  const custom = el.closest('[data-bg-custom]');
  if (custom) {
    openColorPopover(custom, { value: app.page()?.background?.color ?? '#ffffff', design: app.designColors?.() ?? [], brand: app.state.brand.colors, onPick: (c, live) => { if (c) app.setBackground({ color: c, gradient: null, pattern: null }, { live }); } });
    return true;
  }
  if (el.closest('[data-bg-grad-make]')) { const c = app.page()?.background?.color ?? '#ffffff'; setGrad({ type: 'linear', angle: 90, stops: [[0, c], [1, c.toLowerCase() === '#ffffff' ? '#6366f1' : '#ffffff']] }); return true; }
  const gType = el.closest('[data-bg-grad-type]');
  if (gType) { const g = gradOf(); if (g) setGrad({ ...g, type: gType.dataset.bgGradType }); return true; }
  if (el.closest('[data-bg-grad-reverse]')) { const g = gradOf(); if (g) setGrad({ ...g, stops: g.stops.map(([o, c]) => [Math.round((1 - o) * 100) / 100, c]).reverse() }); return true; }
  if (el.closest('[data-bg-stop-add]')) {
    const g = gradOf();
    if (g && g.stops.length < 6) {
      // A new stop in the widest gap, in the colour between its neighbours.
      const s = [...g.stops].sort((a, b) => a[0] - b[0]);
      let k = 0; for (let i = 1; i < s.length - 1; i += 1) if (s[i + 1][0] - s[i][0] > s[k + 1][0] - s[k][0]) k = i;
      g.stops = [...s.slice(0, k + 1), [Math.round(((s[k][0] + s[k + 1][0]) / 2) * 100) / 100, s[k][1]], ...s.slice(k + 1)];
      setGrad(g);
    }
    return true;
  }
  const stopRemove = el.closest('[data-bg-stop-remove]');
  if (stopRemove) { const g = gradOf(); if (g && g.stops.length > 2) { g.stops.splice(Number(stopRemove.dataset.bgStopRemove), 1); setGrad(g); } return true; }
  const stopColor = el.closest('[data-bg-stop-color]');
  if (stopColor) {
    const i = Number(stopColor.dataset.bgStopColor);
    openColorPopover(stopColor, { value: gradOf()?.stops[i]?.[1], design: app.designColors?.() ?? [], brand: app.state.brand.colors, onPick: (c, live) => { const g = gradOf(); if (c && g?.stops[i]) { g.stops[i][1] = c; setGrad(g, live); } } });
    return true;
  }
  const bgPattern = el.closest('[data-bg-pattern]');
  if (bgPattern) { app.setBackground({ pattern: bgPattern.dataset.bgPattern, gradient: null }); return true; }
  const styleApply = el.closest('[data-style-apply]');
  if (styleApply) { app.applyStylePreset(styleApply.dataset.styleApply); return true; }
  const applyColor = el.closest('[data-apply-color]');
  if (applyColor) { app.applyColor(applyColor.dataset.applyColor); return true; }
  const take = el.closest('[data-brand-color-take]');
  if (take) { app.brandChange((b) => { if (!b.colors.includes(take.dataset.brandColorTake)) b.colors.push(take.dataset.brandColorTake); }); return true; }
  const removeColor = el.closest('[data-brand-color-remove]');
  if (removeColor) { app.brandChange((b) => b.colors.splice(Number(removeColor.dataset.brandColorRemove), 1)); return true; }
  const removeLogo = el.closest('[data-brand-logo-remove]');
  if (removeLogo) { app.brandChange((b) => b.logos.splice(Number(removeLogo.dataset.brandLogoRemove), 1)); return true; }
  const uploadMenu = el.closest('[data-upload-menu]');
  if (uploadMenu) { app.uploadMenu(uploadMenu.dataset.uploadMenu, uploadMenu); return true; }
  const layerToggle = el.closest('[data-layer-toggle]');
  if (layerToggle) { app.toggleLayer(layerToggle.closest('[data-layer]').dataset.layer, layerToggle.dataset.layerToggle); return true; }
  const layer = el.closest('[data-layer]');
  if (layer) { app.selectLayer(layer.dataset.layer, event.shiftKey || event.ctrlKey || event.metaKey); return true; }
  const pageCmd = el.closest('[data-page-cmd]');
  if (pageCmd) { app.pageCommand(pageCmd.dataset.pageCmd, app.pageIndex()); return true; }
  const pageDelete = el.closest('[data-page-delete]');
  if (pageDelete) { if (!pageDelete.disabled) app.deletePageAt(Number(pageDelete.dataset.pageDelete)); return true; }
  if (el.closest('[data-pages-delete]')) { app.deletePages(app.pagePicks()); return true; }
  const pageGo = el.closest('[data-page-go]');
  if (pageGo) { app.pickPage(Number(pageGo.dataset.pageGo), event); return true; }
  return false;
}

/** Fields of the panel (search, colours, sliders): `live` while dragging, otherwise on change. */
export function sidePanelInput(app, event, live) {
  const el = event.target;
  if (el.matches('[data-panel-search]')) {
    app.state.panelSearch = el.value;
    const pos = el.selectionStart;
    app.renderLeft();
    const again = app.root.querySelector('#left-panel [data-panel-search]');
    if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    return true;
  }
  if (el.matches('[data-style-part]')) { if (!live) { app.state.styleParts = { ...(app.state.styleParts ?? { colors: true, fonts: true }), [el.dataset.stylePart]: el.checked }; app.renderLeft(); } return true; }
  if (el.matches('[data-pen-size]')) { el.nextElementSibling.textContent = el.value; if (!live) app.updateSettings({ penSize: Number(el.value) }, { quiet: true }); return true; }
  if (el.matches('[data-pen-color-input]')) { if (!live) { app.updateSettings({ penColor: el.value }, { quiet: true }); app.setTool('draw'); } return true; }
  if (el.matches('[data-bg-color-input]')) { app.setBackground({ color: el.value, gradient: null }, { live }); return true; }
  // The gradient's numbers: angle, size, centre and the place of each stop.
  const g = app.page()?.background?.gradient;
  if (g && el.matches('[data-bg-grad-angle], [data-bg-grad-size], [data-bg-grad-center], [data-bg-stop-pos]')) {
    const next = { ...g, stops: g.stops.map((s) => [...s]) };
    const n = Number(el.value);
    if (el.matches('[data-bg-grad-angle]')) next.angle = ((Math.round(n) % 360) + 360) % 360;
    else if (el.matches('[data-bg-grad-size]')) next.r = Math.max(0.2, Math.min(2, n / 100));
    else if (el.matches('[data-bg-grad-center]')) [next.cx, next.cy] = RADIAL_CENTERS[el.value] ?? [0.5, 0.5];
    else { const i = Number(el.dataset.bgStopPos); if (next.stops[i]) next.stops[i][0] = Math.max(0, Math.min(1, n / 100)); }
    if (!Number.isFinite(n) && !el.matches('[data-bg-grad-center]')) return true;
    app.setBackground({ gradient: next }, { live });
    if (live) { const p = el.closest('.grad-edit')?.querySelector('.grad-preview'); p?.style.setProperty('--g', gradientPreview(next)); }
    return true;
  }
  if (el.matches('[data-bg-pattern-color]')) { app.setBackground({ patternColor: el.value }, { live }); return true; }
  if (el.matches('[data-bg-pattern-size]')) { app.setBackground({ patternSize: Number(el.value) }, { live }); return true; }
  if (el.matches('[data-bg-fit]')) { app.setBackground({ imageFit: el.value }); return true; }
  if (el.matches('[data-bg-opacity]')) { app.setBackground({ imageOpacity: Number(el.value) / 100 }, { live }); return true; }
  if (el.matches('[data-brand-name]')) { if (!live) app.brandChange((b) => { b.name = el.value; }, { quiet: true }); return true; }
  if (el.matches('[data-brand-font]')) { if (!live) app.brandChange((b) => { b[el.dataset.brandFont] = el.value; }, { quiet: true }); return true; }
  if (el.matches('[data-brand-color-add]')) { if (!live) app.brandChange((b) => { if (!b.colors.includes(el.value)) b.colors.push(el.value); }); return true; }
  return false;
}

/** Drag from the panel: tiles carry their item; layers and pages are moved within their list. */
export function sidePanelDragStart(app, event) {
  const tileEl = event.target.closest?.('[data-item]');
  if (tileEl) {
    event.dataTransfer.setData('application/x-mydesigner-item', tileEl.dataset.item);
    event.dataTransfer.effectAllowed = 'copy';
    return true;
  }
  const layer = event.target.closest?.('[data-layer]');
  if (layer) { event.dataTransfer.setData('application/x-mydesigner-layer', layer.dataset.layer); event.dataTransfer.effectAllowed = 'move'; return true; }
  const page = event.target.closest?.('[data-page-drag]');
  if (page) { event.dataTransfer.setData('application/x-mydesigner-page', page.dataset.pageDrag); event.dataTransfer.effectAllowed = 'move'; return true; }
  return false;
}

export function sidePanelDrop(app, event) {
  const types = [...event.dataTransfer.types];
  const layerTarget = event.target.closest?.('[data-layer]');
  if (types.includes('application/x-mydesigner-layer') && layerTarget) {
    event.preventDefault();
    app.moveLayer(event.dataTransfer.getData('application/x-mydesigner-layer'), layerTarget.dataset.layer);
    return true;
  }
  const pageTarget = event.target.closest?.('[data-page-drag]');
  if (types.includes('application/x-mydesigner-page') && pageTarget) {
    event.preventDefault();
    app.movePage(Number(event.dataTransfer.getData('application/x-mydesigner-page')), Number(pageTarget.dataset.pageDrag));
    return true;
  }
  return false;
}
