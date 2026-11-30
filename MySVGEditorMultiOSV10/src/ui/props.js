// The Properties panel: what the selection is and how it looks — its name, position and size, fill
// and stroke (none, a colour, a linear or radial gradient with its stops, a pattern), the stroke's
// width, dashes, ends, corners and markers, opacity, blend mode and filter effect, the text's font,
// and the numbers of rectangles, stars and pictures. With nothing selected: the document itself.
// It only draws; the app applies what changes (data-* attributes say what each control is).
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { stepper } from './panels.js';
import { paintOf, ownStyle, computedStyle, gradientStops, vectorAngle, DASHES, dashKind, MARKERS, markerKind, FILTERS, filterOf, BLEND_MODES, GRADIENT_PRESETS, PATTERNS } from '../editor/style.js';
import { docSize, displayName, labelOf, pageColor, hrefOf, isLayer } from '../editor/svgdoc.js';
import { UNITS } from '../domain/settings.js';
import { fmt, decompose } from '../editor/geom.js';
import { localMatrix } from '../editor/ops.js';
import { textLines } from '../editor/ops.js';

const row = (glyph, label, control, tip = '') => `<div class="row" ${tip ? `title="${escapeHtml(tip)}"` : ''}><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></div>`;
const section = (id, glyph, title, body, extra = '') => `<section class="prop-section" data-section="${id}"><h3 class="info-sub">${icon(glyph)}<span>${escapeHtml(title)}</span><span class="grow"></span>${extra}</h3><div class="form-rows compact">${body}</div></section>`;
const select = (attr, value, options) => `<select ${attr}>${options.map(([v, label]) => `<option value="${escapeHtml(v)}" ${String(v) === String(value) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
/** Buttons of which one is on; the group carries what they set (`attrs`), each button its value (data-seg-value). */
const segmented = (attrs, value, options) => `<span class="segmented" ${attrs}>${options.map(([v, glyph, label]) => `<button type="button" class="seg-button ${String(v) === String(value) ? 'active' : ''}" data-seg-value="${escapeHtml(v)}" title="${escapeHtml(label)}" aria-pressed="${String(v) === String(value)}">${icon(glyph)}</button>`).join('')}</span>`;
const toggle = (attr, on) => `<label class="switch-wrap"><input type="checkbox" ${attr} ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
const n = (v, p = 2) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? '' : fmt(Number(v), p));

export function propsBody(app) {
  const doc = app.docShown();
  if (!doc) return `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('panel.noDocument'))}</span></p>`;
  const sel = doc.selection.filter((el) => el.isConnected);
  if (!sel.length) return documentProps(app, doc);
  const first = sel[0];
  const parts = [objectSection(app, doc, sel), geometrySection(app, doc, sel)];
  const shapeish = sel.filter((el) => !['image', 'use', 'svg'].includes(el.localName));
  if (shapeish.length) {
    parts.push(paintSection(app, doc, sel, 'fill'));
    parts.push(paintSection(app, doc, sel, 'stroke'));
    parts.push(strokeStyleSection(app, doc, sel));
  }
  const text = sel.find((el) => el.localName === 'text');
  if (text) parts.push(textSection(app, doc, text));
  if (sel.length === 1 && first.localName === 'rect') parts.push(rectSection(first));
  if (sel.length === 1 && first.dataset?.msvStar) parts.push(starSection(first));
  if (sel.length === 1 && first.localName === 'image') parts.push(imageSection(first));
  parts.push(effectsSection(app, doc, sel));
  return parts.join('');
}

// ───────────────────────── the document (nothing selected)

function documentProps(app, doc) {
  const s = docSize(doc.svg);
  const color = pageColor(doc.svg);
  const set = app.settings();
  const vb = s.viewBox;
  const count = app.drawableCount();
  return [
    `<div class="info-name">${icon('svgFile')}<b>${escapeHtml(doc.name)}</b></div>`,
    `<p class="muted small-note">${escapeHtml(t('props.nothing', { n: count }))}</p>`,
    section('page', 'pageA4', t('props.page'), [
      row('widthIcon', t('field.width'), stepper('data-doc="width"', n(s.width, 3), 0.01, 100000, 1, s.unit)),
      row('heightIcon', t('field.height'), stepper('data-doc="height"', n(s.height, 3), 0.01, 100000, 1, s.unit)),
      row('ruler', t('field.unit'), select('data-doc="unit"', s.unit, UNITS.map((u) => [u, u]))),
      row('pageFit', t('props.viewBox'), `<input type="text" data-doc="viewBox" value="${escapeHtml([vb.x, vb.y, vb.width, vb.height].map((v) => fmt(v, 3)).join(' '))}" spellcheck="false"/>`),
      row('fill', t('props.pageColor'), `<span class="color-row"><input type="color" data-doc="pageColor" value="${escapeHtml(color || '#ffffff')}"/><label class="small-check"><input type="checkbox" data-doc="transparent" ${color ? '' : 'checked'}/><span>${escapeHtml(t('props.transparent'))}</span></label></span>`),
      row('scaleIcon', t('props.scaleContent'), toggle('data-doc-scale-content', app.state.scaleContent)),
    ].join(''), `<button class="small-button" data-command="docProps" title="${escapeHtml(t('action.docProps'))}">${icon('gear')}</button>`),
    section('grid', 'grid', t('props.grid'), [
      row('grid', t('action.toggleGrid'), toggle('data-setting-toggle="showGrid"', set.showGrid)),
      row('gridSize', t('settings.gridSize'), stepper('data-setting-number="gridSize"', set.gridSize, 0.1, 1000, 1, 'px')),
      row('grid', t('settings.gridMajor'), stepper('data-setting-number="gridMajor"', set.gridMajor, 1, 50, 1)),
      row('magnet', t('action.toggleSnap'), toggle('data-setting-toggle="snap"', set.snap)),
    ].join('')),
    section('defaults', 'brush', t('props.defaults'), [
      row('fill', t('props.defaultFill'), `<span class="color-row"><input type="color" data-setting-color="defaultFill" value="${escapeHtml(set.defaultFill === 'none' ? '#ffffff' : set.defaultFill)}"/><label class="small-check"><input type="checkbox" data-setting-none="defaultFill" ${set.defaultFill === 'none' ? 'checked' : ''}/><span>${escapeHtml(t('paint.none'))}</span></label></span>`),
      row('stroke', t('props.defaultStroke'), `<span class="color-row"><input type="color" data-setting-color="defaultStroke" value="${escapeHtml(set.defaultStroke === 'none' ? '#000000' : set.defaultStroke)}"/><label class="small-check"><input type="checkbox" data-setting-none="defaultStroke" ${set.defaultStroke === 'none' ? 'checked' : ''}/><span>${escapeHtml(t('paint.none'))}</span></label></span>`),
      row('strokeWidth', t('prop.strokeWidth'), stepper('data-setting-number="defaultStrokeWidth"', set.defaultStrokeWidth, 0, 200, 0.5, 'px')),
    ].join('')),
    section('docinfo', 'info', t('props.metadata'), [
      row('textTool', t('props.title'), `<input type="text" data-doc="title" value="${escapeHtml(doc.svg.querySelector(':scope > title')?.textContent ?? '')}"/>`),
      row('notes', t('props.description'), `<textarea data-doc="desc" rows="2">${escapeHtml(doc.svg.querySelector(':scope > desc')?.textContent ?? '')}</textarea>`),
    ].join('')),
  ].join('');
}

// ───────────────────────── object and geometry

function objectSection(app, doc, sel) {
  const first = sel[0];
  if (sel.length > 1) {
    const kinds = [...new Set(sel.map((el) => el.localName))];
    return `<div class="info-name">${icon('selectAll')}<b>${escapeHtml(t('status.selected', { n: sel.length }))}</b><span class="muted">${escapeHtml(kinds.join(', '))}</span></div>`;
  }
  const kind = t(`tag.${first.localName}`, null, first.localName);
  return `<div class="info-name">${icon(app.tagIcon(first))}<b>${escapeHtml(kind)}</b><span class="muted">${escapeHtml(displayName(first))}</span></div>
    <div class="form-rows compact">
      ${row('tag', t('field.id'), `<input type="text" data-object="id" value="${escapeHtml(first.id)}" spellcheck="false"/>`)}
      ${row('edit', t('field.label'), `<input type="text" data-object="label" value="${escapeHtml(labelOf(first))}" placeholder="${escapeHtml(t('field.labelHint'))}"/>`)}
      ${first.localName === 'a' ? row('link', t('field.url'), `<input type="text" data-object="href" value="${escapeHtml(hrefOf(first) ?? '')}"/>`) : ''}
      ${row('notes', t('field.titleTip'), `<input type="text" data-object="title" value="${escapeHtml(first.querySelector(':scope > title')?.textContent ?? '')}" placeholder="${escapeHtml(t('field.titleHint'))}"/>`)}
    </div>`;
}

function geometrySection(app, doc, sel) {
  const box = app.selectionBox();
  const single = sel.length === 1 ? sel[0] : null;
  const dec = single ? decompose(localMatrix(single)) : null;
  const unit = 'px';
  const lock = app.state.lockRatio;
  return section('geometry', 'moveHandle', t('props.geometry'), [
    row('xIcon', 'X', stepper('data-geom="x"', n(box?.x), -1e6, 1e6, 1, unit)),
    row('yIcon', 'Y', stepper('data-geom="y"', n(box?.y), -1e6, 1e6, 1, unit)),
    row('widthIcon', t('field.width'), stepper('data-geom="w"', n(box?.width), 0, 1e6, 1, unit)),
    row('heightIcon', t('field.height'), stepper('data-geom="h"', n(box?.height), 0, 1e6, 1, unit)),
    row('lock', t('props.lockRatio'), toggle('data-lock-ratio', lock)),
    row('rotateCW', t('props.rotation'), stepper('data-geom="rotation"', n(dec?.rotation ?? 0, 2), -360, 360, 15, '°')),
  ].join(''), `<span class="muted small">${escapeHtml(app.settings().visualBounds ? t('props.visualBox') : t('props.geometricBox'))}</span>`);
}

// ───────────────────────── fill and stroke

function paintSection(app, doc, sel, prop) {
  const first = sel.find((el) => !['image', 'use'].includes(el.localName)) ?? sel[0];
  const paint = paintOf(first, prop, doc.svg);
  const mixed = sel.length > 1 && sel.some((el) => paintOf(el, prop, doc.svg).type !== paint.type || paintOf(el, prop, doc.svg).color !== paint.color);
  const types = [['none', 'paintNone', t('paint.none')], ['color', 'paintFlat', t('paint.color')], ['linear', 'paintLinear', t('paint.linear')], ['radial', 'paintRadial', t('paint.radial')], ['pattern', 'paintPattern', t('paint.pattern')], ['unset', 'paintUnset', t('paint.unset')]];
  const current = paint.type === 'unset' && !paint.own ? 'unset' : paint.type;
  const opacityProp = `${prop}-opacity`;
  const op = ownStyle(first, opacityProp) || computedStyle(first, opacityProp) || '1';
  const lines = [row(prop === 'fill' ? 'fill' : 'stroke', t('paint.kind'), segmented(`data-paint-type="${prop}"`, current, types))];
  if (paint.type === 'color' || paint.type === 'unset') {
    const color = paint.color ?? (prop === 'fill' ? '#000000' : '#000000');
    lines.push(row('palette', t('paint.colour'), `<span class="color-row"><input type="color" data-paint-color="${prop}" value="${escapeHtml(color)}"/><input type="text" class="hex-input" data-paint-hex="${prop}" value="${escapeHtml(mixed ? '' : color)}" placeholder="${escapeHtml(mixed ? t('props.mixed') : '#rrggbb')}" spellcheck="false"/></span>`));
  }
  if (paint.type === 'linear' || paint.type === 'radial') {
    const stops = gradientStops(paint.el, doc.svg);
    lines.push(`<div class="gradient-bar" style="background:linear-gradient(90deg, ${stops.map((s) => `${hexA(s.color, s.opacity)} ${fmt(s.offset * 100, 1)}%`).join(', ')})"></div>`);
    lines.push(`<div class="stop-list">${stops.map((s, i) => `<div class="stop-row" data-stop-row="${i}">
        <input type="color" data-stop="${prop}:${i}:color" value="${escapeHtml(s.color)}" title="${escapeHtml(t('gradient.stopColor'))}"/>
        ${stepper(`data-stop="${prop}:${i}:offset"`, fmt(s.offset * 100, 1), 0, 100, 5, '%')}
        ${stepper(`data-stop="${prop}:${i}:opacity"`, fmt(s.opacity * 100, 0), 0, 100, 10, '%')}
        <button class="icon-button mini" data-stop-remove="${prop}:${i}" title="${escapeHtml(t('gradient.removeStop'))}" ${stops.length <= 2 ? 'disabled' : ''}>${icon('close')}</button>
      </div>`).join('')}</div>`);
    lines.push(`<div class="panel-actions left"><button class="small-button" data-stop-add="${prop}">${icon('plus')}<span>${escapeHtml(t('gradient.addStop'))}</span></button><button class="small-button" data-gradient-reverse="${prop}">${icon('reverse')}<span>${escapeHtml(t('gradient.reverse'))}</span></button><button class="small-button" data-tool-open="gradient">${icon('gradientTool')}<span>${escapeHtml(t('gradient.onCanvas'))}</span></button></div>`);
    if (paint.type === 'linear') lines.push(row('rotateCW', t('gradient.angle'), stepper(`data-gradient-angle="${prop}"`, vectorAngle(paint.el), -360, 360, 15, '°')));
    else lines.push(row('target', t('gradient.radius'), stepper(`data-gradient-radius="${prop}"`, fmt(parseFloat(paint.el.getAttribute('r') ?? '0.5') * (paint.el.getAttribute('gradientUnits') === 'userSpaceOnUse' ? 1 : 100), 1), 0, 100000, 5, paint.el.getAttribute('gradientUnits') === 'userSpaceOnUse' ? 'px' : '%')));
    lines.push(row('repeat', t('gradient.spread'), select(`data-gradient-spread="${prop}"`, paint.el.getAttribute('spreadMethod') || 'pad', [['pad', t('gradient.pad')], ['reflect', t('gradient.reflect')], ['repeat', t('gradient.repeat')]])));
    lines.push(`<div class="preset-grid">${GRADIENT_PRESETS.map((g) => `<button class="preset" data-gradient-preset="${prop}:${g.id}" title="${escapeHtml(t(`gradient.preset.${g.id}`))}" style="background:linear-gradient(90deg, ${g.stops.map((s) => `${hexA(s.color, s.opacity)} ${s.offset * 100}%`).join(', ')})"></button>`).join('')}</div>`);
  }
  if (paint.type === 'pattern') {
    const kind = (paint.el.dataset?.msvPattern ?? '').split(':')[0];
    const color = (paint.el.dataset?.msvPattern ?? '').split(':')[1] ?? '#333333';
    lines.push(row('paintPattern', t('pattern.kind'), select(`data-pattern-kind="${prop}"`, kind || 'custom', [...Object.keys(PATTERNS).map((k) => [k, t(`pattern.${k}`)]), ...(kind ? [] : [['custom', t('pattern.custom')]])])));
    lines.push(row('palette', t('paint.colour'), `<input type="color" data-pattern-color="${prop}" value="${escapeHtml(color)}"/>`));
    lines.push(row('scaleIcon', t('pattern.size'), stepper(`data-pattern-size="${prop}"`, fmt(parseFloat(paint.el.getAttribute('width') ?? '10'), 2), 1, 1000, 2, 'px')));
  }
  if (paint.type !== 'none') lines.push(row('opacity', t('paint.opacity'), stepper(`data-style-number="${opacityProp}" data-scale="100"`, fmt(parseFloat(op) * 100, 0), 0, 100, 5, '%')));
  if (prop === 'fill' && paint.type !== 'none') lines.push(row('fillRule', t('prop.fillRule'), segmented('data-style-choice="fill-rule"', ownStyle(first, 'fill-rule') || 'nonzero', [['nonzero', 'fillNonzero', t('prop.nonzero')], ['evenodd', 'fillEvenodd', t('prop.evenodd')]])));
  const swap = prop === 'stroke' ? `<button class="small-button" data-command="swapFillStroke" title="${escapeHtml(t('action.swapFillStroke'))}">${icon('swap')}</button>` : '';
  return section(prop, prop === 'fill' ? 'fill' : 'stroke', t(prop === 'fill' ? 'props.fill' : 'props.strokePaint'), lines.join(''), swap);
}

const hexA = (hex, opacity = 1) => {
  if (opacity >= 1) return hex;
  const a = Math.round(Math.max(0, Math.min(1, opacity)) * 255).toString(16).padStart(2, '0');
  return `${hex}${a}`;
};

function strokeStyleSection(app, doc, sel) {
  const first = sel.find((el) => !['image', 'use'].includes(el.localName)) ?? sel[0];
  const width = ownStyle(first, 'stroke-width') || computedStyle(first, 'stroke-width') || '1';
  const dash = dashKind(ownStyle(first, 'stroke-dasharray'));
  const cap = ownStyle(first, 'stroke-linecap') || 'butt';
  const join = ownStyle(first, 'stroke-linejoin') || 'miter';
  const miter = ownStyle(first, 'stroke-miterlimit') || '4';
  const markerOptions = [['', t('marker.none')], ...Object.keys(MARKERS).map((k) => [k, t(`marker.${k}`)])];
  const canMark = ['path', 'line', 'polyline', 'polygon'].includes(first.localName);
  const order = (ownStyle(first, 'paint-order') || 'normal').startsWith('stroke') ? 'stroke' : 'normal';
  const vector = ownStyle(first, 'vector-effect') === 'non-scaling-stroke';
  return section('strokeStyle', 'strokeWidth', t('props.strokeStyle'), [
    row('strokeWidth', t('prop.strokeWidth'), stepper('data-style-number="stroke-width"', fmt(parseFloat(width), 3), 0, 10000, 0.5, 'px')),
    row('dash', t('prop.dash'), select('data-dash', dash, [...Object.keys(DASHES).map((k) => [k, t(`dash.${k}`)]), ...(dash === 'custom' ? [['custom', t('dash.custom')]] : [])])),
    dash !== 'solid' ? row('dash', t('prop.dashPattern'), `<input type="text" data-style-text="stroke-dasharray" value="${escapeHtml(ownStyle(first, 'stroke-dasharray'))}" spellcheck="false"/>`) : '',
    dash !== 'solid' ? row('reverse', t('prop.dashOffset'), stepper('data-style-number="stroke-dashoffset"', fmt(parseFloat(ownStyle(first, 'stroke-dashoffset') || '0'), 2), -10000, 10000, 1, 'px')) : '',
    row('capRound', t('prop.cap'), segmented('data-style-choice="stroke-linecap"', cap, [['butt', 'capButt', t('cap.butt')], ['round', 'capRound', t('cap.round')], ['square', 'capSquare', t('cap.square')]])),
    row('joinRound', t('prop.join'), segmented('data-style-choice="stroke-linejoin"', join, [['miter', 'joinMiter', t('join.miter')], ['round', 'joinRound', t('join.round')], ['bevel', 'joinBevel', t('join.bevel')]])),
    join === 'miter' ? row('joinMiter', t('prop.miter'), stepper('data-style-number="stroke-miterlimit"', fmt(parseFloat(miter), 2), 1, 100, 1)) : '',
    canMark ? row('markerStart', t('prop.markerStart'), select('data-marker="start"', markerKind(first, 'start', doc.svg), markerOptions)) : '',
    canMark ? row('markerMid', t('prop.markerMid'), select('data-marker="mid"', markerKind(first, 'mid', doc.svg), markerOptions)) : '',
    canMark ? row('markerEnd', t('prop.markerEnd'), select('data-marker="end"', markerKind(first, 'end', doc.svg), markerOptions)) : '',
    row('layersBack', t('prop.paintOrder'), segmented('data-paint-order', order, [['normal', 'fill', t('paintOrder.normal')], ['stroke', 'stroke', t('paintOrder.stroke')]])),
    row('scaleIcon', t('prop.nonScaling'), toggle('data-vector-effect', vector)),
  ].join(''));
}

// ───────────────────────── text

export const FONT_LIST = ['Arial', 'Helvetica', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Segoe UI', 'Georgia', 'Times New Roman', 'Garamond', 'Courier New', 'Consolas', 'Impact', 'Comic Sans MS', 'Malgun Gothic', '맑은 고딕', 'Nanum Gothic', 'Noto Sans KR', 'Noto Serif KR', 'Gulim', 'Batang', 'sans-serif', 'serif', 'monospace', 'cursive', 'fantasy'];

function textSection(app, doc, el) {
  const family = (ownStyle(el, 'font-family') || computedStyle(el, 'font-family') || 'Arial').replace(/["']/g, '');
  const size = parseFloat(ownStyle(el, 'font-size') || computedStyle(el, 'font-size') || '16');
  const weight = ownStyle(el, 'font-weight') || 'normal';
  const style = ownStyle(el, 'font-style') || 'normal';
  const anchor = ownStyle(el, 'text-anchor') || 'start';
  const spacing = parseFloat(ownStyle(el, 'letter-spacing') || '0') || 0;
  const deco = ownStyle(el, 'text-decoration') || 'none';
  const fonts = [...new Set([...app.state.fonts, ...FONT_LIST])];
  const onPath = Boolean(el.querySelector('textPath'));
  return section('text', 'textTool', t('props.text'), [
    `<textarea class="text-content" data-text-content rows="3" spellcheck="false">${escapeHtml(textLines(el).join('\n'))}</textarea>`,
    row('font', t('text.font'), `<input type="text" list="font-list" data-style-text="font-family" value="${escapeHtml(family)}"/><datalist id="font-list">${fonts.map((f) => `<option value="${escapeHtml(f)}"></option>`).join('')}</datalist>`),
    row('fontSizeUp', t('text.size'), stepper('data-style-number="font-size"', fmt(size, 2), 0.1, 10000, 2, 'px')),
    row('bold', t('text.style'), `<span class="segmented"><button class="seg-button ${weight === 'bold' || Number(weight) >= 600 ? 'active' : ''}" data-text-toggle="bold" title="${escapeHtml(t('text.bold'))}">${icon('bold')}</button><button class="seg-button ${style === 'italic' ? 'active' : ''}" data-text-toggle="italic" title="${escapeHtml(t('text.italic'))}">${icon('italic')}</button><button class="seg-button ${deco.includes('underline') ? 'active' : ''}" data-text-toggle="underline" title="${escapeHtml(t('text.underline'))}">${icon('underline')}</button><button class="seg-button ${deco.includes('line-through') ? 'active' : ''}" data-text-toggle="strike" title="${escapeHtml(t('text.strike'))}">${icon('strike')}</button></span>`),
    row('alignLeft', t('text.anchor'), segmented('data-style-choice="text-anchor"', anchor, [['start', 'textLeft', t('text.start')], ['middle', 'textCenter', t('text.middle')], ['end', 'textRight', t('text.end')]])),
    row('letterSpacing', t('text.spacing'), stepper('data-style-number="letter-spacing"', fmt(spacing, 2), -1000, 1000, 0.5, 'px')),
    row('lineHeight', t('text.lineHeight'), stepper('data-text-lineheight', fmt(app.lineHeightOf(el), 2), 0.5, 5, 0.05, '×')),
    onPath ? row('textPathIcon', t('text.startOffset'), stepper('data-text-offset', parseFloat(el.querySelector('textPath').getAttribute('startOffset') || '0'), -100, 100, 5, '%')) : '',
  ].join(''));
}

// ───────────────────────── shapes and pictures

function rectSection(el) {
  return section('rect', 'rectTool', t('props.rect'), [
    row('cornerRadius', t('rect.rx'), stepper('data-attr-number="rx"', fmt(parseFloat(el.getAttribute('rx') ?? '0') || 0, 2), 0, 100000, 1, 'px')),
    row('cornerRadius', t('rect.ry'), stepper('data-attr-number="ry"', fmt(parseFloat(el.getAttribute('ry') ?? el.getAttribute('rx') ?? '0') || 0, 2), 0, 100000, 1, 'px')),
  ].join(''));
}

function starSection(el) {
  let o = {};
  try { o = JSON.parse(el.dataset.msvStar); } catch { o = {}; }
  return section('star', 'starTool', t('props.star'), [
    row('starTool', t('star.kind'), segmented('data-star-kind', o.star ? 'true' : 'false', [['false', 'polygonIcon', t('star.polygon')], ['true', 'starTool', t('star.star')]])),
    row('cornersIcon', t('star.corners'), stepper('data-star="corners"', o.corners ?? 5, 3, 100, 1)),
    o.star ? row('ratioIcon', t('star.ratio'), stepper('data-star="ratio"', fmt((o.ratio ?? 0.5) * 100, 0), 1, 100, 5, '%')) : '',
    row('cornerRadius', t('star.rounding'), stepper('data-star="rounding"', fmt((o.rounding ?? 0) * 100, 0), 0, 100, 5, '%')),
    row('rotateCW', t('props.rotation'), stepper('data-star="rotation"', fmt(o.rotation ?? -90, 1), -360, 360, 15, '°')),
  ].join(''));
}

function imageSection(el) {
  const href = hrefOf(el) ?? '';
  const par = el.getAttribute('preserveAspectRatio') || 'xMidYMid meet';
  return section('image', 'image', t('props.image'), [
    row('image', t('image.source'), `<span class="muted ellipsis" title="${escapeHtml(href.slice(0, 200))}">${escapeHtml(href.startsWith('data:') ? t('image.embedded', { kb: Math.round(href.length * 0.75 / 1024) }) : href)}</span>`),
    row('pageFit', t('image.aspect'), select('data-attr-text="preserveAspectRatio"', par, [['xMidYMid meet', t('image.meet')], ['xMidYMid slice', t('image.slice')], ['none', t('image.stretch')]])),
    row('pixelate', t('image.rendering'), select('data-style-text-select="image-rendering"', ownStyle(el, 'image-rendering') || 'auto', [['auto', t('image.smooth')], ['pixelated', t('image.pixelated')]])),
    `<div class="panel-actions left"><button class="small-button" data-command="replaceImage">${icon('folderOpen')}<span>${escapeHtml(t('image.replace'))}</span></button><button class="small-button" data-command="imageNaturalSize">${icon('zoomReset')}<span>${escapeHtml(t('image.natural'))}</span></button></div>`,
  ].join(''));
}

// ───────────────────────── effects

function effectsSection(app, doc, sel) {
  const first = sel[0];
  const opacity = parseFloat(ownStyle(first, 'opacity') || '1');
  const blend = ownStyle(first, 'mix-blend-mode') || 'normal';
  const f = filterOf(first, doc.svg);
  const kinds = [['', t('filter.none')], ...Object.keys(FILTERS).map((k) => [k, t(`filter.${k}`)]), ...(f?.kind === 'custom' ? [['custom', t('filter.custom')]] : [])];
  const params = f && f.kind !== 'custom' ? Object.entries(f.params).map(([key, value]) => {
    if (key === 'color') return row('palette', t(`filterParam.${key}`), `<input type="color" data-filter-param="${key}" value="${escapeHtml(value)}"/>`);
    const range = { amount: [0, 10, 0.1], dx: [-200, 200, 1], dy: [-200, 200, 1], blur: [0, 100, 0.5], opacity: [0, 1, 0.05], angle: [-360, 360, 15], frequency: [0.001, 2, 0.01], scale: [0, 200, 1], depth: [0, 10, 0.5], size: [1, 100, 1], width: [0, 50, 0.5] }[key] ?? [-1000, 1000, 1];
    return row('sliders', t(`filterParam.${key}`), stepper(`data-filter-param="${key}"`, fmt(value, 3), range[0], range[1], range[2]));
  }).join('') : '';
  const clip = ownStyle(first, 'clip-path') ? `<span class="chip">${icon('clip')}${escapeHtml(t('props.clipped'))}</span>` : '';
  const mask = ownStyle(first, 'mask') ? `<span class="chip">${icon('mask')}${escapeHtml(t('props.masked'))}</span>` : '';
  return section('effects', 'sparkles', t('props.effects'), [
    row('opacity', t('prop.opacity'), stepper('data-style-number="opacity" data-scale="100"', fmt(opacity * 100, 0), 0, 100, 5, '%')),
    row('blend', t('prop.blend'), select('data-style-text-select="mix-blend-mode"', blend, BLEND_MODES.map((m) => [m, t(`blend.${m}`)]))),
    row('filterIcon', t('prop.filter'), select('data-filter-kind', f?.kind ?? '', kinds)),
    params,
    clip || mask ? `<div class="chips">${clip}${mask}</div>` : '',
  ].join(''));
}

export { getLanguage, isLayer };
