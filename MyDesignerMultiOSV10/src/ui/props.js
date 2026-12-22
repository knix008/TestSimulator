// The right side: what is selected and how it looks. Tabs: Properties (the selection; the page when
// nothing is selected), Animate (the selection's entrance, the page's transition), Page, Design.
// Fields carry data-prop="key" (a dotted path for nested values: effect.kind, shadow.blur,
// adjust.brightness); the app applies a change to every selected element that has that key.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { RIGHT_TABS } from '../domain/settings.js';
import { FRAME_SHAPES } from '../design/shapes.js';
import { TEXT_EFFECTS, FILTERS, ADJUSTMENTS, CAPS, ANIMATIONS } from '../design/library.js';
import { TRANSITION_GROUPS } from '../design/transitions.js';
import { BRUSHES, BRUSH_ICONS } from '../design/brushes.js';
import { isGradient, fillColor, toUnit, formatLength, UNITS } from '../design/model.js';
import { gradientCss } from './colorpop.js';
import { elementLabel } from './sidepanel.js';
import { shapePicture, graphicPicture, chartPicture } from './pictures.js';

const TAB_ICONS = { props: 'formatShape', animate: 'play', design: 'docProps' };
const r1 = (n) => Math.round(n * 10) / 10;

const row = (label, control, glyph = '') => `<div class="prop-row" title="${escapeHtml(label)}"><span class="prop-label">${glyph ? icon(glyph) : ''}<span>${escapeHtml(label)}</span></span><span class="prop-control">${control}</span></div>`;
const num = (prop, value, { min = '', max = '', step = 1, unit = '' } = {}) => `<input type="number" data-prop="${prop}" value="${r1(Number(value) || 0)}" ${min !== '' ? `min="${min}"` : ''} ${max !== '' ? `max="${max}"` : ''} step="${step}" ${unit ? `data-unit="${escapeHtml(unit)}"` : ''}/>`;
const slider = (prop, value, min, max, step = 1, suffix = '') => `<span class="slider"><input type="range" data-prop="${prop}" value="${value}" min="${min}" max="${max}" step="${step}"/><output>${r1(value)}${suffix}</output></span>`;
const select = (prop, value, options) => `<select data-prop="${prop}">${options.map(([v, label, glyph]) => `<option value="${escapeHtml(v)}" ${String(v) === String(value) ? 'selected' : ''} ${glyph ? `data-icon="${glyph}"` : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
const check = (prop, value, label, glyph) => `<button type="button" class="prop-toggle ${value ? 'on' : ''}" data-toggle="${prop}" aria-pressed="${Boolean(value)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
const text = (prop, value, placeholder = '') => `<input type="text" data-prop="${prop}" value="${escapeHtml(value ?? '')}" placeholder="${escapeHtml(placeholder)}"/>`;
/** A colour button (opens the colour chooser). */
const color = (prop, value, { gradients = false, none = false } = {}) => {
  const css = isGradient(value) ? gradientCss(value) : value || 'transparent';
  return `<button type="button" class="color-button ${value ? '' : 'empty'}" data-color-prop="${prop}" ${gradients ? 'data-gradients="1"' : ''} ${none ? 'data-none="1"' : ''} style="--c:${escapeHtml(css)}" title="${escapeHtml(t('color.title'))}" aria-label="${escapeHtml(t('color.title'))}"><span class="color-chip"><i></i></span><b>${escapeHtml(isGradient(value) ? t('color.gradient') : value || t('color.none'))}</b></button>`;
};
const buttons = (items) => `<div class="prop-buttons">${items.map(([action, glyph, label, on]) => `<button type="button" class="prop-button ${on ? 'on' : ''}" data-action="${action}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`).join('')}</div>`;
const wideButton = (action, glyph, label, cls = '') => `<button type="button" class="button wide-button ${cls}" data-action="${action}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`;
const group = (title, body, glyph, open = true) => `<details class="prop-group" ${open ? 'open' : ''}><summary>${icon(glyph)}<span>${escapeHtml(title)}</span></summary><div class="prop-body">${body}</div></details>`;

function fonts(app, value) {
  const list = app.fonts();
  return `<input type="text" list="prop-fonts" data-prop="font" value="${escapeHtml(value ?? '')}" placeholder="${escapeHtml(t('props.fontDefault'))}"/><datalist id="prop-fonts">${list.filter(Boolean).slice(0, 400).map((f) => `<option value="${escapeHtml(f)}"></option>`).join('')}</datalist>`;
}

// ───────────────────────── parts

function arrangeGroup(app, els) {
  const el = els[0];
  const u = app.design().unit || 'px';
  const show = (px) => formatLength(px, u);
  const single = els.length === 1;
  const geometry = single && el.type !== 'line' ? `<div class="prop-grid4">
      <label>X ${num('x', show(el.x), { step: u === 'px' ? 1 : 0.1 })}</label><label>Y ${num('y', show(el.y), { step: u === 'px' ? 1 : 0.1 })}</label>
      <label>${escapeHtml(t('props.w'))} ${num('w', show(el.w), { min: 1, step: u === 'px' ? 1 : 0.1 })}</label><label>${escapeHtml(t('props.h'))} ${num('h', show(el.h), { min: 1, step: u === 'px' ? 1 : 0.1 })}</label></div>
    ${row(t('props.rotation'), num('rot', el.rot || 0, { min: -360, max: 360, unit: '°' }), 'rotateRight')}` : single && el.type === 'line' ? `<div class="prop-grid4">
      <label>X1 ${num('x1', show(el.x1))}</label><label>Y1 ${num('y1', show(el.y1))}</label><label>X2 ${num('x2', show(el.x2))}</label><label>Y2 ${num('y2', show(el.y2))}</label></div>` : '';
  return group(t('props.arrange'), `${geometry}
    ${row(t('props.opacity'), slider('opacity', Math.round((el.opacity ?? 1) * 100), 0, 100, 1, '%'), 'opacity')}
    <p class="prop-sub">${escapeHtml(t('props.alignPage'))}</p>
    ${buttons([['align:left', 'alignLeft', t('cmd.alignLeft')], ['align:center', 'alignCenter', t('cmd.alignCenter')], ['align:right', 'alignRight', t('cmd.alignRight')], ['align:top', 'alignTop', t('cmd.alignTop')], ['align:middle', 'alignMiddle', t('cmd.alignMiddle')], ['align:bottom', 'alignBottom', t('cmd.alignBottom')]])}
    ${els.length > 2 ? buttons([['distribute:h', 'distributeH', t('cmd.distributeH')], ['distribute:v', 'distributeV', t('cmd.distributeV')]]) : ''}
    <p class="prop-sub">${escapeHtml(t('props.order'))}</p>
    ${buttons([['order:front', 'bringFront', t('cmd.bringFront')], ['order:forward', 'bringForward', t('cmd.bringForward')], ['order:backward', 'sendBackward', t('cmd.sendBackward')], ['order:back', 'sendBack', t('cmd.sendBack')]])}
    ${buttons([['flip:x', 'flipH', t('cmd.flipH')], ['flip:y', 'flipV', t('cmd.flipV')], ['lock', 'lock', t(el.locked ? 'cmd.unlock' : 'cmd.lock'), el.locked], ['duplicate', 'duplicate', t('cmd.duplicate')], ['delete', 'trash', t('cmd.delete')]])}
    ${els.length > 1 ? wideButton('group', 'groupShapes', t('cmd.group')) : el.type === 'group' ? wideButton('ungroup', 'ungroup', t('cmd.ungroup')) : ''}`, 'position');
}

function textGroup(app, el, title = t('props.text')) {
  const fx = el.effect ?? { kind: 'none' };
  const fxOptions = fx.kind === 'none' ? '' : `${['shadow', 'outline', 'neon', 'echo', 'splice', 'background', 'hollow'].includes(fx.kind) ? row(t('props.effectColor'), color('effect.color', fx.color ?? (fx.kind === 'neon' ? '#ec4899' : fx.kind === 'background' ? '#fde047' : '#000000'))) : ''}
    ${fx.kind === 'shadow' ? row(t('props.offset'), slider('effect.offset', fx.offset ?? 50, 0, 100)) + row(t('props.blur'), slider('effect.blur', fx.blur ?? 30, 0, 100)) + row(t('props.transparency'), slider('effect.alpha', fx.alpha ?? 60, 0, 100)) : ''}
    ${fx.kind === 'lift' ? row(t('props.intensity'), slider('effect.alpha', fx.alpha ?? 45, 0, 100)) : ''}
    ${fx.kind === 'background' ? row(t('props.roundness'), slider('effect.round', fx.round ?? 30, 0, 100)) : ''}
    ${['outline', 'hollow'].includes(fx.kind) ? row(t('props.thickness'), num('effect.width', fx.width ?? Math.max(1, el.size * 0.05), { min: 0.5, max: 60, step: 0.5 })) : ''}`;
  return group(title, `
    ${row(t('props.font'), fonts(app, el.font), 'font')}
    ${row(t('props.size'), num('size', el.size, { min: 4, max: 800, unit: 'px' }), 'fontUp')}
    ${row(t('props.color'), color('color', el.color), 'textColor')}
    ${buttons([['toggle:bold', 'bold', t('cmd.bold'), el.bold], ['toggle:italic', 'italic', t('cmd.italic'), el.italic], ...(el.type === 'text' ? [['toggle:underline', 'underline', t('cmd.underline'), el.underline], ['toggle:strike', 'strike', t('cmd.strike'), el.strike]] : [])])}
    ${buttons([['set:align:left', 'textAlignLeft', t('cmd.textLeft'), el.align === 'left'], ['set:align:center', 'textAlignCenter', t('cmd.textCenter'), el.align === 'center'], ['set:align:right', 'textAlignRight', t('cmd.textRight'), el.align === 'right'], ...(el.type === 'text' ? [['set:align:justify', 'alignJustify', t('cmd.textJustify'), el.align === 'justify']] : [['set:valign:top', 'valignTop', t('cmd.valignTop'), el.valign === 'top'], ['set:valign:middle', 'valignMiddle', t('cmd.valignMiddle'), el.valign === 'middle'], ['set:valign:bottom', 'valignBottom', t('cmd.valignBottom'), el.valign === 'bottom']])])}
    ${el.type === 'text' ? `${buttons([['set:list:bullet', 'listBullet', t('cmd.bullets'), el.list === 'bullet'], ['set:list:number', 'listNumber', t('cmd.numbering'), el.list === 'number'], ['set:case:upper', 'caseChange', t('cmd.uppercase'), el.case === 'upper']])}
      ${row(t('props.lineHeight'), slider('lineHeight', el.lineHeight ?? 1.3, 0.6, 3, 0.05), 'lineSpacing')}
      ${row(t('props.letterSpacing'), slider('letterSpacing', el.letterSpacing ?? 0, -20, 100, 1), 'letterSpacing')}
      ${row(t('props.curve'), slider('curve', el.curve ?? 0, -100, 100, 1), 'routeCurved')}
      ${row(t('props.effect'), select('effect.kind', fx.kind, TEXT_EFFECTS.map((k) => [k, t(`effect.${k}`)])), 'sparkles')}${fxOptions}` : ''}
    ${el.tool ? '' : row(t('props.textContent'), `<textarea data-prop="text" rows="3">${escapeHtml(el.text ?? '')}</textarea>`, 'edit')}`, 'textTool');
}

function shapeGroup(app, el) {
  return group(t('props.shape'), `
    ${row(t('props.shapeKind'), `<button type="button" class="shape-pick" data-action="shapeMenu">${shapePicture(el.shape, 22)}<span>${escapeHtml(t(`shape.${el.shape}`))}</span>${icon('chevronDown')}</button>`, 'shapes')}
    ${row(t('props.fill'), color('fill', el.fill, { gradients: true, none: true }), 'fillColor')}
    ${isGradient(el.fill) ? row(t('props.gradientAngle'), slider('fill.angle', el.fill.angle ?? 90, 0, 360, 5, '°')) + row(t('props.gradientKind'), select('fill.type', el.fill.type ?? 'linear', [['linear', t('gradient.linear')], ['radial', t('gradient.radial')]])) : ''}
    ${row(t('props.border'), color('stroke', el.stroke, { none: true }), 'lineColor')}
    ${row(t('props.borderWidth'), num('strokeWidth', el.strokeWidth ?? 0, { min: 0, max: 200, step: 0.5, unit: 'px' }), 'lineWeight')}
    ${row(t('props.dash'), select('dash', el.dash ?? 'solid', ['solid', 'dash', 'dot', 'longDash'].map((d) => [d, t(`dash.${d}`)])), 'linePattern')}
    ${['rect', 'roundrect'].includes(el.shape) ? row(t('props.corner'), num('radius', el.radius ?? 0, { min: 0, max: 2000, unit: 'px' }), 'rounding') : ''}`, 'shapes') + textGroup(app, el, t('props.textInShape'));
}

function lineGroup(el) {
  const caps = CAPS.map((c) => [c, t(`cap.${c}`)]);
  return group(t('props.line'), `
    ${row(t('draw.color'), color('stroke', el.stroke), 'lineColor')}
    ${row(t('props.thickness'), num('strokeWidth', el.strokeWidth, { min: 0.5, max: 200, step: 0.5, unit: 'px' }), 'lineWeight')}
    ${row(t('props.dash'), select('dash', el.dash ?? 'solid', ['solid', 'dash', 'dot', 'longDash'].map((d) => [d, t(`dash.${d}`)])), 'linePattern')}
    ${row(t('props.startCap'), select('startCap', el.startCap, caps), 'arrowStart')}
    ${row(t('props.endCap'), select('endCap', el.endCap, caps), 'arrowEnd')}
    ${row(t('props.route'), select('curve', el.curve ?? 'straight', [['straight', t('route.straight'), 'routeStraight'], ['elbow', t('route.elbow'), 'routeOrtho'], ['curve', t('route.curve'), 'routeCurved']]), 'routeCurved')}
    ${el.tool ? '' : buttons([['reverseLine', 'reverse', t('cmd.reverseLine')]])}`, 'lineTool');
}

function pictureGroup(app, el) {
  const adjust = el.adjust ?? {};
  const filters = Object.keys(FILTERS).map((f) => `<button type="button" class="filter-tile ${(el.filter ?? 'none') === f ? 'on' : ''}" data-filter="${f}" title="${escapeHtml(t(`filter.${f}`))}"><span class="filter-pic" style="background-image:url('${escapeHtml(el.src)}');filter:${cssFilter(FILTERS[f])}"></span><small>${escapeHtml(t(`filter.${f}`))}</small></button>`).join('');
  const hasPicture = Boolean(el.src);
  return group(el.type === 'frame' ? t('props.frame') : t('props.picture'), `
    ${hasPicture ? '' : `<p class="lib-note">${icon('info')}<span>${escapeHtml(t('props.frameEmpty'))}</span></p>`}
    <div class="prop-buttons wrap">
      ${hasPicture ? `<button type="button" class="button" data-action="crop">${icon('imageFormat')}<span>${escapeHtml(t(app.cropping() ? 'cmd.cropDone' : 'cmd.crop'))}</span></button>` : ''}
      <button type="button" class="button" data-action="replacePicture">${icon('imageReplace')}<span>${escapeHtml(t(hasPicture ? 'cmd.replacePicture' : 'cmd.choosePicture'))}</span></button>
      ${hasPicture ? `<button type="button" class="button" data-action="removeBackground">${icon('transparentBg')}<span>${escapeHtml(t('cmd.removeBackground'))}</span></button>` : ''}
      ${hasPicture ? `<button type="button" class="button" data-action="pictureColors">${icon('palette')}<span>${escapeHtml(t('cmd.pictureColors'))}</span></button>` : ''}
      ${hasPicture && el.type === 'image' ? `<button type="button" class="button" data-action="setAsBackground">${icon('pageBg')}<span>${escapeHtml(t('cmd.setAsBackground'))}</span></button>` : ''}
      ${hasPicture && el.type === 'frame' ? `<button type="button" class="button" data-action="detachPicture">${icon('imageClear')}<span>${escapeHtml(t('cmd.detachPicture'))}</span></button>` : ''}
    </div>
    ${app.cropping() ? row(t('props.cropZoom'), slider('cropZoom', Math.round(app.cropZoom() * 100), 100, 500, 5, '%'), 'zoomIn') : ''}
    ${row(t('props.mask'), select('mask', el.mask ?? (el.type === 'frame' ? 'rect' : 'none'), [...(el.type === 'image' ? [['none', t('mask.none')]] : []), ...FRAME_SHAPES.map((s) => [s, t(`shape.${s}`)])]), 'shapes')}
    ${row(t('props.corner'), num('radius', el.radius ?? 0, { min: 0, max: 2000, unit: 'px' }), 'rounding')}
    ${row(t('props.border'), color('stroke', el.stroke, { none: true }), 'lineColor')}
    ${row(t('props.borderWidth'), num('strokeWidth', el.strokeWidth ?? 0, { min: 0, max: 200, step: 0.5, unit: 'px' }), 'lineWeight')}`, 'picture')
    + (hasPicture ? group(t('props.filters'), `<div class="filter-grid">${filters}</div>`, 'sparkles')
    + group(t('props.adjust'), `${ADJUSTMENTS.map((a) => row(t(`adjust.${a}`), slider(`adjust.${a}`, adjust[a] ?? 0, a === 'blur' || a === 'sepia' || a === 'vignette' ? 0 : -100, 100))).join('')}${buttons([['resetAdjust', 'refresh', t('cmd.resetAdjust')]])}`, 'quality', false) : '');
}

/** The CSS filter that previews a filter preset on a thumbnail. */
export function cssFilter(a = {}) {
  const parts = [];
  if (a.brightness) parts.push(`brightness(${1 + a.brightness / 100})`);
  if (a.contrast) parts.push(`contrast(${1 + a.contrast / 100})`);
  if (a.saturation) parts.push(`saturate(${Math.max(0, 1 + a.saturation / 100)})`);
  if (a.sepia) parts.push(`sepia(${a.sepia / 100})`);
  if (a.hue) parts.push(`hue-rotate(${a.hue * 1.8}deg)`);
  if (a.blur) parts.push(`blur(${a.blur / 25}px)`);
  if (a.temperature) parts.push(a.temperature > 0 ? `sepia(${a.temperature / 300})` : `hue-rotate(${a.temperature / 5}deg)`);
  return parts.join(' ') || 'none';
}

function tableGroup(app, el) {
  const rows = el.rows;
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const grid = `<div class="data-grid" style="--cols:${cols}">${rows.map((row, r) => row.map((cell, c) => `<input type="text" data-cell="${r},${c}" value="${escapeHtml(cell)}" aria-label="${escapeHtml(t('props.cellN', { r: r + 1, c: c + 1 }))}"/>`).join('')).join('')}</div>`;
  return group(t('props.table'), `
    ${buttons([['table:rowAdd', 'rowBelow', t('cmd.rowAdd')], ['table:rowDel', 'rowDelete', t('cmd.rowDelete')], ['table:colAdd', 'colRight', t('cmd.colAdd')], ['table:colDel', 'colDelete', t('cmd.colDelete')], ['toggle:header', 'tableHeader', t('props.headerRow'), el.header]])}
    ${grid}
    <p class="lib-note">${icon('info')}<span>${escapeHtml(t('props.tableNote'))}</span></p>
    ${row(t('props.font'), fonts(app, el.font), 'font')}
    ${row(t('props.size'), num('size', el.size, { min: 4, max: 200, unit: 'px' }), 'fontUp')}
    ${row(t('props.color'), color('color', el.color), 'textColor')}
    ${row(t('props.headerFill'), color('headerFill', el.headerFill), 'cellShading')}
    ${row(t('props.headerColor'), color('headerColor', el.headerColor), 'textColor')}
    ${row(t('props.fill'), color('fill', el.fill, { none: true }), 'fillColor')}
    ${row(t('props.altFill'), color('altFill', el.altFill, { none: true }), 'fillColor')}
    ${row(t('props.border'), color('stroke', el.stroke, { none: true }), 'tableBorders')}
    ${row(t('props.borderWidth'), num('strokeWidth', el.strokeWidth ?? 1, { min: 0, max: 20, step: 0.5, unit: 'px' }), 'lineWeight')}
    ${buttons([['set:align:left', 'textAlignLeft', t('cmd.textLeft'), el.align === 'left'], ['set:align:center', 'textAlignCenter', t('cmd.textCenter'), el.align === 'center'], ['set:align:right', 'textAlignRight', t('cmd.textRight'), el.align === 'right']])}
    ${wideButton('table:csv', 'csvFile', t('cmd.tableFromCsv'))}`, 'table');
}

function chartGroup(app, el) {
  const series = el.series ?? [];
  const grid = `<div class="data-grid" style="--cols:${series.length + 1}">
    <span class="grid-head">${escapeHtml(t('props.label'))}</span>${series.map((s, k) => `<input type="text" class="grid-head" data-series-name="${k}" value="${escapeHtml(s.name)}" placeholder="${escapeHtml(t('props.seriesN', { n: k + 1 }))}"/>`).join('')}
    ${el.labels.map((label, i) => `<input type="text" data-label="${i}" value="${escapeHtml(label)}"/>${series.map((s, k) => `<input type="text" inputmode="decimal" data-value="${k},${i}" value="${escapeHtml(String(s.values[i] ?? ''))}"/>`).join('')}`).join('')}</div>`;
  return group(t('props.chart'), `
    ${row(t('props.chartKind'), `<button type="button" class="shape-pick" data-action="chartMenu" aria-haspopup="true">${chartPicture(el.chart, 28)}<span>${escapeHtml(t(`chart.${el.chart}`))}</span>${icon('chevronDown')}</button>`, 'chartIcon')}
    ${row(t('props.chartTitle'), text('title', el.title, t('props.chartTitlePlaceholder')), 'heading')}
    ${grid}
    ${buttons([['chart:rowAdd', 'rowBelow', t('cmd.chartRowAdd')], ['chart:rowDel', 'rowDelete', t('cmd.chartRowDelete')], ['chart:seriesAdd', 'colRight', t('cmd.seriesAdd')], ['chart:seriesDel', 'colDelete', t('cmd.seriesDelete')]])}
    ${wideButton('chart:csv', 'csvFile', t('cmd.chartFromCsv'))}
    <p class="prop-sub">${escapeHtml(t('props.chartColors'))}</p>
    <div class="prop-colors">${el.colors.map((c, i) => color(`colors.${i}`, c)).join('')}</div>
    ${buttons([['toggle:legend', 'list', t('props.legend'), el.legend], ['toggle:values', 'percent', t('props.values'), el.values], ['toggle:grid', 'grid', t('props.gridLines'), el.grid]])}
    ${row(t('props.font'), fonts(app, el.font), 'font')}
    ${row(t('props.size'), num('size', el.size, { min: 4, max: 120, unit: 'px' }), 'fontUp')}
    ${row(t('props.color'), color('color', el.color), 'textColor')}
    ${row(t('props.chartBg'), color('bg', el.bg, { none: true }), 'fillColor')}`, 'chartIcon');
}

function qrGroup(el) {
  return group(t('props.qr'), `
    ${row(t('props.qrText'), `<textarea data-prop="text" rows="3" placeholder="https://">${escapeHtml(el.text)}</textarea>`, 'link')}
    ${row(t('props.qrEcc'), select('ecc', el.ecc ?? 1, [[0, 'L (7%)'], [1, 'M (15%)'], [2, 'Q (25%)'], [3, 'H (30%)']]), 'quality')}
    ${row(t('props.qrColor'), color('fg', el.fg), 'textColor')}
    ${row(t('props.qrBg'), color('bg', el.bg, { none: true }), 'fillColor')}`, 'qr');
}

function videoGroup(el) {
  return group(t('props.video'), `
    ${row(t('props.videoAutoplay'), check('autoplay', el.autoplay, t('props.videoAutoplay'), 'play'))}
    ${row(t('props.videoLoop'), check('loop', el.loop, t('props.videoLoop'), 'refresh'))}
    ${row(t('props.videoMuted'), check('muted', el.muted, t('props.videoMuted'), 'eyeOff'))}
    <p class="lib-note">${icon('info')}<span>${escapeHtml(t('props.videoNote'))}</span></p>`, 'play');
}

function iconGroup(el) {
  return group(t('props.graphic'), `
    ${row(t('props.graphicKind'), `<button type="button" class="shape-pick" data-action="iconMenu">${graphicPicture(el.icon, 22)}<span>${escapeHtml(t(`graphic.${el.icon}`, null, el.icon))}</span>${icon('chevronDown')}</button>`, 'star')}
    ${row(t('draw.color'), color('color', el.color), 'lineColor')}
    ${row(t('props.thickness'), slider('strokeWidth', el.strokeWidth ?? 2, 0.5, 4, 0.1), 'lineWeight')}`, 'star');
}

function drawGroup(el) {
  return group(t('props.drawing'), `${row(t('draw.color'), color('color', el.color), 'lineColor')}${el.mode === 'stroke' ? row(t('props.thickness'), num('size', el.size, { min: 0.5, max: 200, step: 0.5, unit: 'px' }), 'lineWeight') : ''}`, 'pencil');
}

function emojiGroup(el) {
  return group(t('props.sticker'), `${row(t('props.stickerChar'), `<input type="text" data-prop="char" value="${escapeHtml(el.char)}" maxlength="16"/>`, 'emoji')}`, 'emoji');
}

function shadowGroup(el) {
  const s = el.shadow;
  return group(t('props.shadow'), `
    ${row(t('props.shadowOn'), check('shadow', Boolean(s), t('props.shadowOn'), 'shadow'))}
    ${s ? `${row(t('draw.color'), color('shadow.color', s.color ?? 'rgba(0,0,0,0.3)'))}
      ${row('X', num('shadow.x', s.x ?? 0, { min: -500, max: 500, unit: 'px' }))}${row('Y', num('shadow.y', s.y ?? 8, { min: -500, max: 500, unit: 'px' }))}
      ${row(t('props.blur'), num('shadow.blur', s.blur ?? 16, { min: 0, max: 500, unit: 'px' }))}` : ''}`, 'shadow', Boolean(s));
}

function linkGroup(el) {
  // Alt text: what a screen reader says for the element (kept in exported SVG, web pages and PDF).
  const alt = el.type === 'text' ? '' : row(t('props.alt'), `<textarea data-prop="alt" rows="2" placeholder="${escapeHtml(t('props.altPlaceholder'))}">${escapeHtml(el.alt ?? '')}</textarea>`, 'altText');
  return group(t('props.linkAndName'), `${row(t('props.link'), text('link', el.link ?? '', 'https://'), 'link')}${row(t('props.name'), text('name', el.name ?? '', t('props.namePlaceholder')), 'tag')}${alt}`, 'link', Boolean(el.link || el.name || el.alt));
}

const commandButtons = (list) => `<div class="prop-buttons">${list.map(([id, glyph, label, on]) => `<button type="button" class="prop-button ${on ? 'on' : ''}" data-command="${id}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" aria-pressed="${Boolean(on)}">${icon(glyph)}</button>`).join('')}</div>`;

/** Nothing selected: the tool in use and what it is set to (what the next element is made with). */
function toolPanel(app) {
  const tool = app.tool();
  const s = app.settings();
  const el = app.toolElement();
  const name = tool.startsWith('shape:') ? t(`shape.${tool.slice(6)}`) : t(`tool.${tool}`);
  const glyph = { select: 'pointer', draw: 'pencil', eraser: 'clear', text: 'textTool', sticky: 'notes', line: 'lineTool', arrow: 'arrowEnd', frame: 'picture' }[tool] ?? (tool === 'hand' ? 'hand' : 'shapes');
  const head = `<div class="sel-summary tool-summary" data-tool-panel="${escapeHtml(tool)}">${icon(glyph)}<span>${escapeHtml(name)}</span><small>${escapeHtml(t('props.toolSettings'))}</small></div>`;
  const note = (key) => `<p class="lib-note">${icon('info')}<span>${escapeHtml(t(key))}</span></p>`;
  const opacity = el ? row(t('props.opacity'), slider('opacity', Math.round((el.opacity ?? 1) * 100), 0, 100, 1, '%'), 'opacity') : '';
  if (tool === 'draw') {
    return `${head}${group(t('props.drawing'), `<div class="prop-buttons wrap brush-picks">${BRUSHES.map((b) => `<button type="button" class="prop-button ${s.brush === b ? 'on' : ''}" data-brush-pick="${b}" title="${escapeHtml(`${t(`brush.${b}`)} — ${t(`brush.${b}Tip`)}`)}" aria-label="${escapeHtml(t(`brush.${b}`))}" aria-pressed="${s.brush === b}">${icon(BRUSH_ICONS[b])}</button>`).join('')}<button type="button" class="prop-button" data-action="tool:eraser" title="${escapeHtml(t('brush.eraser'))}" aria-label="${escapeHtml(t('brush.eraser'))}">${icon('clear')}</button></div>
      ${row(t('draw.color'), `<button type="button" class="color-button" data-pen-pick style="--c:${s.penColor}" title="${escapeHtml(t('draw.color'))}" aria-label="${escapeHtml(t('draw.color'))}"><span class="color-chip"><i></i></span><b>${escapeHtml(s.penColor)}</b></button>`, 'lineColor')}
      ${row(t('draw.size'), `<span class="slider"><input type="range" data-fb-pen-size value="${s.penSize}" min="1" max="120" step="1"/><output>${s.penSize}</output></span>`, 'lineWeight')}`, 'pencil')}${note('props.toolNote')}`;
  }
  if (el) {
    const body = { text: () => textGroup(app, el), shape: () => shapeGroup(app, el), line: () => lineGroup(el), frame: () => group(t('props.frame'), `
      ${row(t('props.mask'), select('mask', el.mask, FRAME_SHAPES.map((id) => [id, t(`shape.${id}`)])), 'shapes')}
      ${row(t('props.corner'), num('radius', el.radius, { min: 0, max: 2000, unit: 'px' }), 'rounding')}
      ${row(t('props.border'), color('stroke', el.stroke, { none: true }), 'lineColor')}
      ${row(t('props.borderWidth'), num('strokeWidth', el.strokeWidth, { min: 0, max: 200, step: 0.5, unit: 'px' }), 'lineWeight')}`, 'picture') }[el.type]();
    return `${head}${body}${group(t('props.look'), opacity, 'opacity')}${shadowGroup(el)}${note('props.toolNote')}${wideButton('toolReset', 'refresh', t('props.toolReset'))}`;
  }
  if (tool === 'hand') return `${head}${note('props.handNote')}${commandButtons([['zoomOut', 'zoomOut', t('cmd.zoomOut')], ['zoomFit', 'fitPage', t('cmd.zoomFit')], ['zoomIn', 'zoomIn', t('cmd.zoomIn')]])}`;
  if (tool === 'eraser') return `${head}${note('props.eraserNote')}<div class="prop-buttons"><button type="button" class="button" data-action="tool:draw" title="${escapeHtml(t('tool.draw'))}">${icon('pencil')}<span>${escapeHtml(t('tool.draw'))}</span></button></div>`;
  return `${head}${group(t('props.toolOptions'), `${commandButtons([['snap', 'snap', t('cmd.snap'), s.snap], ['keepTool', 'pointer', t('cmd.keepTool'), s.keepTool], ['showGrid', 'grid', t('cmd.showGrid'), s.showGrid], ['showRulers', 'ruler', t('cmd.showRulers'), s.showRulers]])}`, 'gear')}${note('props.nothingSelected')}`;
}

function propsTab(app) {
  const els = app.selected();
  if (!els.length) return toolPanel(app);
  const el = els[0];
  const same = els.every((e) => e.type === el.type);
  let body = `<div class="sel-summary">${icon('pointer')}<span>${escapeHtml(els.length > 1 ? t('props.selectedN', { n: els.length }) : elementLabel(el))}</span><small>${escapeHtml(t(`type.${els.length > 1 && !same ? 'mixed' : el.type}`))}</small></div>`;
  if (same || els.length === 1) {
    if (el.type === 'text') body += textGroup(app, el);
    if (el.type === 'shape') body += shapeGroup(app, el);
    if (el.type === 'line') body += lineGroup(el);
    if (el.type === 'image' || el.type === 'frame') body += pictureGroup(app, el);
    if (el.type === 'table' && els.length === 1) body += tableGroup(app, el);
    if (el.type === 'chart' && els.length === 1) body += chartGroup(app, el);
    if (el.type === 'qr') body += qrGroup(el);
    if (el.type === 'video') body += videoGroup(el);
    if (el.type === 'icon') body += iconGroup(el);
    if (el.type === 'draw') body += drawGroup(el);
    if (el.type === 'emoji') body += emojiGroup(el);
  }
  body += arrangeGroup(app, els) + shadowGroup(el) + (els.length === 1 ? linkGroup(el) : '');
  return body;
}

function animateTab(app) {
  const els = app.selected();
  const page = app.page();
  const anim = els[0]?.anim ?? { kind: 'none', duration: 0.6, delay: 0 };
  const chips = (list, value, attr, prefix) => `<div class="anim-grid">${list.map((k) => `<button type="button" class="anim-tile ${k === value ? 'on' : ''}" data-${attr}="${k}"><span class="anim-demo demo-${k}"><i></i></span><small>${escapeHtml(t(`${prefix}.${k}`))}</small></button>`).join('')}</div>`;
  const now = page?.transition ?? 'none';
  const transitions = Object.entries(TRANSITION_GROUPS).map(([family, kinds]) => `<p class="trans-group">${escapeHtml(t(`transgroup.${family}`))}</p><div class="anim-grid">${kinds.map((k) => `<button type="button" class="anim-tile ${k === now ? 'on' : ''}" data-transition="${k}" aria-pressed="${k === now}" title="${escapeHtml(t(`pagetrans.${k}`))}"><span class="trans-demo ${k === 'none' ? 'none' : ''}" data-kind="${k}"><i class="from">A</i><i class="to">B</i></span><small>${escapeHtml(t(`pagetrans.${k}`))}</small></button>`).join('')}</div>`).join('');
  return `${els.length ? group(t('anim.elements'), `${chips(ANIMATIONS, anim.kind, 'anim', 'anim')}
      ${anim.kind !== 'none' ? row(t('anim.duration'), num('anim.duration', anim.duration ?? 0.6, { min: 0.1, max: 10, step: 0.1, unit: 's' }), 'clock') + row(t('anim.delay'), num('anim.delay', anim.delay ?? 0, { min: 0, max: 30, step: 0.1, unit: 's' }), 'hourglass') : ''}
      ${buttons([['animAll', 'layers', t('anim.applyPage')], ['animClear', 'clear', t('anim.clearPage')]])}`, 'sparkles') : `<p class="lib-note">${icon('info')}<span>${escapeHtml(t('anim.selectFirst'))}</span></p>`}
    ${page ? group(t('anim.page'), `${transitions}
      ${row(t('anim.pageTime'), `<input type="number" data-page-prop="duration" value="${page.duration ?? 5}" min="1" max="600" step="0.5" data-unit="s"/>`, 'clock')}
      ${buttons([['transitionAll', 'pageDuplicate', t('anim.transitionAll')]])}
      ${wideButton('present', 'presentation', t('cmd.present'), 'primary')}`, 'presentation') : ''}`;
}

function designTab(app) {
  const d = app.design();
  if (!d) return '';
  const u = d.unit || 'px';
  const colors = app.designColorUses();
  const brand = new Set((app.state.brand?.colors ?? []).map((c) => c.toLowerCase()));
  return group(t('props.design'), `
    ${row(t('props.title'), `<input type="text" data-design-prop="title" value="${escapeHtml(d.meta?.title ?? '')}"/>`, 'docProps')}
    ${row(t('props.author'), `<input type="text" data-design-prop="author" value="${escapeHtml(d.meta?.author ?? '')}"/>`, 'user')}
    ${row(t('props.size'), `<span class="design-size">${escapeHtml(`${formatLength(d.width, u)} × ${formatLength(d.height, u)} ${u}`)}</span>`, 'paperSize')}
    ${row(t('props.unit'), `<select data-design-prop="unit">${Object.keys(UNITS).map((x) => `<option value="${x}" ${x === u ? 'selected' : ''}>${escapeHtml(t(`unit.${x}`))}</option>`).join('')}</select>`, 'ruler')}
    ${wideButton('resizeDesign', 'resetSize', t('cmd.resize'), 'primary')}
    <p class="lib-note">${icon('info')}<span>${escapeHtml(t('props.stats', { pages: d.pages.length, elements: d.pages.reduce((s, p) => s + p.elements.length, 0) }))}</span></p>`, 'docProps')
    + group(t('props.designColors'), `<p class="lib-note">${icon('info')}<span>${escapeHtml(t('props.designColorsNote'))}</span></p>${colors.length ? `<ul class="design-colors">${colors.map(([c, n]) => `<li class="dc-row">
      <button type="button" class="dc-main" data-replace-color="${c}" title="${escapeHtml(t('props.editColor'))} ${c}"><span class="color-chip big"><i style="--c:${c}"></i></span><span class="dc-text"><b>${escapeHtml(c.toUpperCase())}</b><small>${escapeHtml(t('props.colorUses', { n }))}</small></span>${icon('edit')}</button>
      <button type="button" class="icon-button" data-color-copy="${c}" title="${escapeHtml(t('props.copyColor'))}" aria-label="${escapeHtml(t('props.copyColor'))}">${icon('copy')}</button>
      <button type="button" class="icon-button ${brand.has(c) ? 'on' : ''}" data-color-brand="${c}" ${brand.has(c) ? 'disabled' : ''} title="${escapeHtml(t(brand.has(c) ? 'props.inBrand' : 'props.colorToBrand'))}" aria-label="${escapeHtml(t('props.colorToBrand'))}">${icon('star')}</button></li>`).join('')}</ul>` : `<p class="lib-empty">${escapeHtml(t('props.noColors'))}</p>`}`, 'palette')
    + group(t('props.find'), `<div class="find-row"><input type="text" data-find="query" value="${escapeHtml(app.state.find.query)}" placeholder="${escapeHtml(t('find.query'))}"/></div><div class="find-row"><input type="text" data-find="replace" value="${escapeHtml(app.state.find.replace)}" placeholder="${escapeHtml(t('find.replace'))}"/></div>
      ${buttons([['find:prev', 'chevronUp', t('cmd.findPrev')], ['find:next', 'chevronDown', t('cmd.findNext')], ['find:replace', 'replace', t('cmd.replace')], ['find:all', 'replace', t('cmd.replaceAll')]])}<p class="find-status">${escapeHtml(app.state.find.status ?? '')}</p>`, 'search', Boolean(app.state.find.query));
}

const TABS = { props: propsTab, animate: animateTab, design: designTab };

/** The right panel's title bar, like the left one's: its icon and name, and the fold button at its right end. */
function titleBar(open) {
  const tip = t(open ? 'panel.foldRight' : 'panel.unfoldRight');
  return `<header class="left-titlebar right-titlebar"><h2>${icon('panelRight')}<span>${escapeHtml(t('panel.rightTitle'))}</span></h2><button type="button" class="icon-button panel-fold" data-command="rightPanel" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}" aria-expanded="${open}">${icon(open ? 'panelFoldRight' : 'panelFoldLeft')}</button></header>`;
}

export function renderProps(app, host) {
  const tab = app.settings().rightTab;
  // Folded: a rail of the tabs (icon and name); a tab opens the panel on it.
  if (!app.settings().rightOpen) {
    host.innerHTML = `${titleBar(false)}<nav class="side-rail right-rail" aria-label="${escapeHtml(t('panel.right'))}">${RIGHT_TABS.map((id) => `<button type="button" class="rail-tab ${id === tab ? 'on' : ''}" data-right-tab="${id}" title="${escapeHtml(t(`props.tab.${id}`))}">${icon(TAB_ICONS[id])}<span>${escapeHtml(t(`props.tab.${id}`))}</span></button>`).join('')}</nav>`;
    return;
  }
  const scroll = host.querySelector('.prop-scroll')?.scrollTop ?? 0;
  const openGroups = new Map([...host.querySelectorAll('.prop-group')].map((d) => [d.querySelector('summary span')?.textContent, d.open]));
  host.innerHTML = `${titleBar(true)}<div class="tabs prop-tabs" role="tablist">${RIGHT_TABS.map((id) => `<button type="button" class="tab ${id === tab ? 'active' : ''}" data-right-tab="${id}" role="tab" aria-selected="${id === tab}" title="${escapeHtml(t(`props.tab.${id}`))}">${icon(TAB_ICONS[id])}<span>${escapeHtml(t(`props.tab.${id}`))}</span></button>`).join('')}</div>
    <div class="prop-scroll">${app.design() ? TABS[tab](app) : `<p class="lib-note">${icon('info')}<span>${escapeHtml(t('props.noDesign'))}</span></p>`}</div>`;
  for (const d of host.querySelectorAll('.prop-group')) {
    const was = openGroups.get(d.querySelector('summary span')?.textContent);
    if (was !== undefined) d.open = was;
  }
  host.querySelector('.prop-scroll').scrollTop = scroll;
}

/** Shows a numeric value in the units of the design. */
export const unitValue = (app, px) => toUnit(px, app.design()?.unit || 'px');
