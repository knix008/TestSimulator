// What the context menus hold. formatItems: how the selected elements look (a text's font, size,
// style and alignment; a shape's fill and border; a line's ends; a picture's crop and filter; a
// table's rows and columns; a chart's kind …), the part of the menu that differs by element.
// fieldItems: cut, copy, paste and select all for a text field. `app` is what app.js offers.
import { t } from '../i18n.js';
import * as native from '../platform/native.js';
import { walk, isGradient, fillColor } from '../design/model.js';
import { SHAPE_GROUPS, FRAME_SHAPES } from '../design/shapes.js';
import { TEXT_EFFECTS, FILTERS, CAPS, GRAPHIC_ICONS, BASE_FONTS, SWATCHES } from '../design/library.js';
import { CHART_GROUPS } from '../design/charts.js';
import { shapePicture, framePicture, chartPicture } from './pictures.js';

const TEXT_SIZES = [12, 16, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 96, 120, 144, 180, 240];
const WIDTHS = [1, 2, 3, 4, 6, 8, 12, 16, 24];
const DASHES = ['solid', 'dash', 'dot', 'longDash'];
const unquote = (font) => String(font ?? '').replace(/['"]/g, '');
const r1 = (n) => Math.round(Number(n) * 10) / 10;

/** No separator at the ends, none twice in a row. */
export function tidyItems(items) {
  const out = [];
  for (const item of items) if (item && (item !== 'sep' || (out.length && out[out.length - 1] !== 'sep'))) out.push(item);
  while (out[out.length - 1] === 'sep') out.pop();
  return out;
}

/** The text boxes and shapes of the selection, those inside groups too. */
export function textElements(els) {
  const out = [];
  walk(els.filter((el) => !el.locked), (el) => { if (['text', 'shape'].includes(el.type) && !el.locked) out.push(el); });
  return out;
}

// ───────────────────────── choices

/** One of a list of values: ticked when it is the one now. */
const choices = (app, prop, now, list) => list.map(([value, label, icon]) => ({ label, icon, checked: String(value) === String(now), run: () => app.setProp(prop, value) }));
/** The same, each with its picture drawn in place of the icon. */
const pictured = (items, list, picture) => items.map((item, i) => (list[i] === 'none' ? item : { ...item, flag: picture(list[i]) }));
/** Every kind of chart by family. */
export const chartKindItems = (app, now) => Object.entries(CHART_GROUPS).map(([group, kinds]) => ({ label: t(`chartgroup.${group}`), icon: 'chartIcon', items: pictured(choices(app, 'chart', now, kinds.map((k) => [k, t(`chart.${k}`), 'chartIcon'])), kinds, (k) => chartPicture(k, 22)) }));
/** Every shape by family; `pick` is what a choice does. */
export const shapeKindItems = (now, pick) => Object.entries(SHAPE_GROUPS).map(([group, ids]) => ({ label: t(`shapegroup.${group}`), icon: 'shapes', items: ids.map((id) => ({ label: t(`shape.${id}`), icon: 'shapes', flag: shapePicture(id, 18), checked: id === now, run: () => pick(id) })) }));
const toggle = (app, prop, el, label, icon) => ({ label: t(label), icon, checked: Boolean(el[prop]), run: () => app.setProp(prop, !el[prop]) });

/** Numbers to choose from (the one now among them), and any other. */
function numbers(app, prop, now, list, { label, icon, min, max, step = 1, none = false }) {
  const value = r1(now ?? 0);
  const all = [...new Set([...(none ? [0] : []), ...list, value])].sort((a, b) => a - b);
  return [
    ...all.map((n) => ({ label: n === 0 && none ? t('color.none') : `${n} px`, icon, checked: n === value, run: () => app.setProp(prop, n) })),
    'sep', { label: t('menu.otherValue'), icon: 'edit', run: () => app.askNumber(prop, { label, icon, value, min, max, step }) },
  ];
}

/** Colours to choose from: the brand's, the design's, the usual ones, and any other in the colour editor. */
export function colorItems(app, prop, value, { none = false, gradients = false } = {}) {
  const now = isGradient(value) ? '' : String(value ?? '').toLowerCase();
  const list = [...new Set([now, ...app.brandColors(), ...app.designColors(), '#000000', '#ffffff', ...SWATCHES.filter((_, i) => i > 5 && i % 3 === 0)]
    .filter((c) => typeof c === 'string' && /^#[0-9a-f]{6,8}$/i.test(c)).map((c) => c.toLowerCase()))].slice(0, 14);
  return tidyItems([
    ...(none ? [{ label: t('color.none'), swatch: '', checked: !value, run: () => app.setProp(prop, '') }, 'sep'] : []),
    ...list.map((c) => ({ label: c, swatch: c, checked: c === now, run: () => app.setProp(prop, c) })),
    'sep', { label: t('color.custom'), icon: 'palette', run: () => app.openColor(prop, { none, gradients }) },
  ]);
}
const color = (app, prop, value, label, icon, options) => ({ label: t(label), icon, items: colorItems(app, prop, value, options) });

function fontItems(app, now) {
  const all = app.fonts().filter(Boolean);
  const have = new Set(all.map((f) => f.toLowerCase()));
  const current = unquote(now);
  const near = [...new Set([current, ...app.usedFonts().map(unquote), ...BASE_FONTS.map(unquote).filter((f) => have.has(f.toLowerCase()))].filter(Boolean))].slice(0, 24);
  const one = (f, preview) => ({ label: f, icon: 'font', font: preview ? f : undefined, checked: f === current, run: () => app.setProp('font', f) });
  const rest = all.filter((f) => !near.includes(f));
  return tidyItems([
    { label: t('props.fontDefault'), icon: 'font', checked: !current, run: () => app.setProp('font', '') }, 'sep',
    ...near.map((f) => one(f, true)), 'sep',
    ...(rest.length ? [{ label: t('menu.allFonts'), icon: 'list', items: all.map((f) => one(f, false)) }] : []),
  ]);
}

const alignChoices = (justify) => [['left', t('cmd.textLeft'), 'textAlignLeft'], ['center', t('cmd.textCenter'), 'textAlignCenter'], ['right', t('cmd.textRight'), 'textAlignRight'], ...(justify ? [['justify', t('cmd.textJustify'), 'alignJustify']] : [])];

const fontAndSize = (app, el) => [
  { label: t('props.font'), icon: 'font', items: fontItems(app, el.font) },
  { label: t('props.size'), icon: 'fontUp', items: [
    { label: t('cmd.fontGrow'), icon: 'fontUp', run: () => app.scaleText(1.1) }, { label: t('cmd.fontShrink'), icon: 'fontDown', run: () => app.scaleText(1 / 1.1) }, 'sep',
    ...numbers(app, 'size', el.size, TEXT_SIZES, { label: t('props.size'), icon: 'fontUp', min: 4, max: 800 })] },
];

// ───────────────────────── by element

/** The row of buttons at the top: bold, italic … and the alignment, one click each. */
function textTools(app, el, real) {
  const mark = (prop, label, icon) => ({ label: t(label), icon, checked: Boolean(el[prop]), run: () => app.setProp(prop, !el[prop]) });
  return { tools: [
    mark('bold', 'cmd.bold', 'bold'), mark('italic', 'cmd.italic', 'italic'),
    ...(real ? [mark('underline', 'cmd.underline', 'underline'), mark('strike', 'cmd.strike', 'strike')] : []),
    'sep', ...choices(app, 'align', el.align, alignChoices(real)),
  ] };
}

function textItems(app, el, { tools = true } = {}) {
  const real = el.type === 'text';
  return [
    ...(tools ? [textTools(app, el, real)] : []),
    ...fontAndSize(app, el),
    { label: t('submenu.textStyle'), icon: 'bold', items: [
      toggle(app, 'bold', el, 'cmd.bold', 'bold'), toggle(app, 'italic', el, 'cmd.italic', 'italic'),
      ...(real ? [toggle(app, 'underline', el, 'cmd.underline', 'underline'), toggle(app, 'strike', el, 'cmd.strike', 'strike'), 'sep',
        ...choices(app, 'case', el.case ?? 'none', [['none', t('menu.caseNone'), 'textTool'], ['upper', t('cmd.uppercase'), 'caseChange'], ['lower', t('menu.lowercase'), 'caseChange']])] : []),
    ] },
    { label: t('submenu.textAlign'), icon: 'textAlignLeft', items: [
      ...choices(app, 'align', el.align, alignChoices(real)),
      ...(real ? [] : ['sep', ...choices(app, 'valign', el.valign, [['top', t('cmd.valignTop'), 'valignTop'], ['middle', t('cmd.valignMiddle'), 'valignMiddle'], ['bottom', t('cmd.valignBottom'), 'valignBottom']])]),
    ] },
    color(app, 'color', el.color, 'props.color', 'textColor'),
    ...(real ? [
      { label: t('submenu.list'), icon: 'listBullet', items: choices(app, 'list', el.list ?? 'none', [['none', t('menu.listNone'), 'textAlignLeft'], ['bullet', t('cmd.bullets'), 'listBullet'], ['number', t('cmd.numbering'), 'listNumber']]) },
      { label: t('submenu.spacing'), icon: 'lineSpacing', items: [
        { label: t('props.lineHeight'), icon: 'lineSpacing', items: choices(app, 'lineHeight', el.lineHeight ?? 1.3, [...new Set([0.8, 1, 1.15, 1.3, 1.5, 1.8, 2, el.lineHeight ?? 1.3])].sort((a, b) => a - b).map((n) => [n, String(n), 'lineSpacing'])) },
        { label: t('props.letterSpacing'), icon: 'letterSpacing', items: choices(app, 'letterSpacing', el.letterSpacing ?? 0, [...new Set([-5, 0, 2, 5, 10, 20, 40, el.letterSpacing ?? 0])].sort((a, b) => a - b).map((n) => [n, String(n), 'letterSpacing'])) },
      ] },
      { label: t('props.effect'), icon: 'sparkles', items: choices(app, 'effect.kind', el.effect?.kind ?? 'none', TEXT_EFFECTS.map((k) => [k, t(`effect.${k}`), 'sparkles'])) },
    ] : []),
  ];
}

function maskItems(app, el) {
  const list = [...(el.type === 'image' ? ['none'] : []), ...FRAME_SHAPES];
  return pictured(choices(app, 'mask', el.mask ?? (el.type === 'frame' ? 'rect' : 'none'), list.map((s) => [s, t(s === 'none' ? 'mask.none' : `shape.${s}`), s === 'none' ? 'picture' : 'shapes'])), list, (s) => framePicture(s, 20));
}
/** The border of a shape, picture or frame. */
const borderItems = (app, el) => ({ label: t('submenu.border'), icon: 'lineColor', items: [
  color(app, 'stroke', el.stroke, 'props.border', 'lineColor', { none: true }),
  { label: t('props.borderWidth'), icon: 'lineWeight', items: numbers(app, 'strokeWidth', el.strokeWidth, WIDTHS, { label: t('props.borderWidth'), icon: 'lineWeight', min: 0, max: 200, step: 0.5, none: true }) },
  ...(el.type === 'shape' ? [{ label: t('props.dash'), icon: 'linePattern', items: dashItems(app, el) }] : []),
] });
const dashItems = (app, el) => choices(app, 'dash', el.dash ?? 'solid', DASHES.map((d) => [d, t(`dash.${d}`), 'linePattern']));

const BY_TYPE = {
  text: (app, el) => [...textItems(app, el), 'sep', ...app.menuItems(['editText']), app.aiItem()],
  shape: (app, el) => {
    const written = String(el.text ?? '').trim();
    return [
      ...(written ? [textTools(app, el, false)] : []),
      color(app, 'fill', isGradient(el.fill) ? fillColor(el.fill) : el.fill, 'props.fill', 'fillColor', { none: true, gradients: true }),
      borderItems(app, el),
      { label: t('props.shapeKind'), icon: 'shapes', items: shapeKindItems(el.shape, (id) => app.setProp('shape', id)) },
      { label: t('submenu.textFormat'), icon: 'textTool', items: textItems(app, el, { tools: false }) },
      'sep', ...app.menuItems(['editText']), ...(written ? [app.aiItem()] : []),
    ];
  },
  line: (app, el) => [
    color(app, 'stroke', el.stroke, 'color.title', 'lineColor'),
    { label: t('props.thickness'), icon: 'lineWeight', items: numbers(app, 'strokeWidth', el.strokeWidth, WIDTHS, { label: t('props.thickness'), icon: 'lineWeight', min: 0.5, max: 200, step: 0.5 }) },
    { label: t('props.dash'), icon: 'linePattern', items: dashItems(app, el) },
    { label: t('props.startCap'), icon: 'arrowStart', items: choices(app, 'startCap', el.startCap, CAPS.map((c) => [c, t(`cap.${c}`), 'arrowStart'])) },
    { label: t('props.endCap'), icon: 'arrowEnd', items: choices(app, 'endCap', el.endCap, CAPS.map((c) => [c, t(`cap.${c}`), 'arrowEnd'])) },
    { label: t('props.route'), icon: 'routeCurved', items: choices(app, 'curve', el.curve ?? 'straight', [['straight', t('route.straight'), 'routeStraight'], ['elbow', t('route.elbow'), 'routeOrtho'], ['curve', t('route.curve'), 'routeCurved']]) },
    { label: t('cmd.reverseLine'), icon: 'reverse', run: () => app.action('reverseLine') },
  ],
  image: (app, el) => pictureItems(app, el),
  frame: (app, el) => pictureItems(app, el),
  draw: (app, el) => [color(app, 'color', el.color, 'color.title', 'lineColor')],
  icon: (app, el) => [
    color(app, 'color', el.color, 'color.title', 'lineColor'),
    { label: t('props.thickness'), icon: 'lineWeight', items: choices(app, 'strokeWidth', el.strokeWidth ?? 2, [0.5, 1, 1.5, 2, 2.5, 3, 4].map((n) => [n, String(n), 'lineWeight'])) },
    { label: t('props.graphicKind'), icon: 'star', items: choices(app, 'icon', el.icon, Object.keys(GRAPHIC_ICONS).map((id) => [id, t(`graphic.${id}`, null, id), 'star'])) },
  ],
  table: (app, el, cell) => [
    { tools: choices(app, 'align', el.align, alignChoices(false)) },
    ...(cell ? [
      { label: t('menu.editCell'), icon: 'edit', run: () => app.editCell(el, cell) },
      ...[['rowAbove', 'rowAbove'], ['rowBelow', 'rowBelow'], ['colLeft', 'colLeft'], ['colRight', 'colRight']].map(([kind, icon]) => ({ label: t(`menu.${kind}`), icon, run: () => app.tableEdit(el, kind, cell) })),
      { label: t('menu.rowDelete'), icon: 'rowDelete', danger: true, disabled: el.rows.length < 2, run: () => app.tableEdit(el, 'rowDelete', cell) },
      { label: t('menu.colDelete'), icon: 'colDelete', danger: true, disabled: Math.max(...el.rows.map((r) => r.length)) < 2, run: () => app.tableEdit(el, 'colDelete', cell) },
      'sep',
    ] : []),
    ...fontAndSize(app, el),
    { label: t('submenu.colors'), icon: 'palette', items: [
      color(app, 'color', el.color, 'props.color', 'textColor'), color(app, 'headerColor', el.headerColor, 'props.headerColor', 'textColor'), color(app, 'headerFill', el.headerFill, 'props.headerFill', 'cellShading'),
      color(app, 'fill', el.fill, 'props.fill', 'fillColor', { none: true }), color(app, 'altFill', el.altFill, 'props.altFill', 'fillColor', { none: true }), color(app, 'stroke', el.stroke, 'props.border', 'tableBorders', { none: true }),
    ] },
    toggle(app, 'header', el, 'props.headerRow', 'tableHeader'),
    { label: t('cmd.tableFromCsv'), icon: 'csvFile', run: () => app.action('table:csv') },
  ],
  chart: (app, el) => [
    { label: t('props.chartKind'), icon: 'chartIcon', items: chartKindItems(app, el.chart) },
    { label: t('submenu.data'), icon: 'csvFile', items: [
      ...[['rowAdd', 'cmd.chartRowAdd', 'rowBelow'], ['rowDel', 'cmd.chartRowDelete', 'rowDelete'], ['seriesAdd', 'cmd.seriesAdd', 'colRight'], ['seriesDel', 'cmd.seriesDelete', 'colDelete']].map(([a, label, icon]) => ({ label: t(label), icon, run: () => app.action(`chart:${a}`) })),
      'sep', { label: t('cmd.chartFromCsv'), icon: 'csvFile', run: () => app.action('chart:csv') },
    ] },
    toggle(app, 'legend', el, 'props.legend', 'list'), toggle(app, 'values', el, 'props.values', 'percent'), toggle(app, 'grid', el, 'props.gridLines', 'grid'),
    ...fontAndSize(app, el),
    color(app, 'color', el.color, 'props.color', 'textColor'),
    color(app, 'bg', el.bg, 'props.chartBg', 'fillColor', { none: true }),
  ],
  qr: (app, el) => [
    { label: t('menu.editQr'), icon: 'edit', run: () => app.editQr(el) },
    color(app, 'fg', el.fg, 'props.qrColor', 'textColor'),
    color(app, 'bg', el.bg, 'props.qrBg', 'fillColor', { none: true }),
    { label: t('props.qrEcc'), icon: 'quality', items: choices(app, 'ecc', el.ecc ?? 1, [[0, 'L (7%)', 'quality'], [1, 'M (15%)', 'quality'], [2, 'Q (25%)', 'quality'], [3, 'H (30%)', 'quality']]) },
  ],
  video: (app, el) => [toggle(app, 'autoplay', el, 'props.videoAutoplay', 'play'), toggle(app, 'loop', el, 'props.videoLoop', 'refresh'), toggle(app, 'muted', el, 'props.videoMuted', 'musicOff')],
};

function pictureItems(app, el) {
  const has = Boolean(el.src);
  const action = (id, label, icon) => ({ label: t(label), icon, run: () => app.action(id) });
  return [
    ...(has ? [{ ...app.menuItems(['crop'])[0], checked: undefined, label: t(app.cropping() ? 'cmd.cropDone' : 'cmd.crop') }] : []),
    action('replacePicture', has ? 'cmd.replacePicture' : 'cmd.choosePicture', 'imageReplace'),
    ...(has ? [
      action('removeBackground', 'cmd.removeBackground', 'transparentBg'),
      { label: t('props.filters'), icon: 'sparkles', items: [...choices(app, 'filter', el.filter ?? 'none', Object.keys(FILTERS).map((f) => [f, t(`filter.${f}`), 'sparkles'])), 'sep', action('resetAdjust', 'cmd.resetAdjust', 'refresh')] },
    ] : []),
    { label: t('props.mask'), icon: 'shapes', items: maskItems(app, el) },
    borderItems(app, el),
    ...(has ? [
      action('pictureColors', 'cmd.pictureColors', 'palette'),
      el.type === 'image' ? action('setAsBackground', 'cmd.setAsBackground', 'pageBg') : action('detachPicture', 'cmd.detachPicture', 'imageClear'),
    ] : []),
  ];
}

/**
 * How the selection looks: the items for its kind of element. Several of one kind change together;
 * a mixed selection (or a group) offers what its texts share. Locked elements offer nothing.
 */
export function formatItems(app, els, cell = null) {
  const free = els.filter((el) => !el.locked);
  if (!free.length) return [];
  const { type } = free[0];
  if (BY_TYPE[type] && free.every((el) => el.type === type)) return BY_TYPE[type](app, free[0], free.length === 1 ? cell : null);
  const texts = textElements(free);
  if (!texts.length) return [];
  return textItems(app, texts.find((el) => el.type === 'text') ?? texts[0]);
}

/** What typing in place offers: the format of the text, for the menu over its text field. */
export const typingItems = (app, el) => textItems(app, el);

// ───────────────────────── text fields

/** Whether an element takes typed text (not a slider, a tick box or a colour). */
export const isField = (el) => Boolean(el?.matches?.('textarea, input:not([type="range"], [type="checkbox"], [type="radio"], [type="color"], [type="button"], [type="file"])'));

async function readClipboard() {
  if (native.desktop) return (await native.clipboardReadAll().catch(() => null))?.text ?? '';
  return navigator.clipboard?.readText?.().catch(() => '') ?? '';
}

/** Undo-able cut, copy, paste, delete and select all for a text field, with what is selected in it now. */
export function fieldItems(el, { after = null } = {}) {
  const spans = typeof el.selectionStart === 'number'; // a number field has no caret the page can read
  const start = spans ? el.selectionStart : 0;
  const end = spans ? el.selectionEnd : el.value.length;
  const text = el.value.slice(start, end);
  const fixed = el.readOnly || el.disabled;
  const secret = el.type === 'password';
  const restore = () => {
    if (!el.isConnected) return false;
    el.focus({ preventScroll: true });
    if (spans) el.setSelectionRange(start, end); else el.select();
    return true;
  };
  const insert = (value) => {
    if (!restore()) return;
    if (!document.execCommand(value ? 'insertText' : 'delete', false, value)) {
      if (spans) el.setRangeText(value, start, end, 'end'); else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    after?.();
  };
  const copy = () => native.clipboardWrite(text).catch(() => { if (restore()) document.execCommand('copy'); });
  return [
    { label: t('cmd.cut'), icon: 'cut', key: 'Ctrl+X', disabled: !text || fixed || secret, run: async () => { await copy(); insert(''); } },
    { label: t('cmd.copy'), icon: 'copy', key: 'Ctrl+C', disabled: !text || secret, run: async () => { await copy(); restore(); } },
    { label: t('cmd.paste'), icon: 'paste', key: 'Ctrl+V', disabled: fixed, run: async () => { const value = await readClipboard(); if (value) insert(value); else restore(); } },
    { label: t('cmd.delete'), icon: 'trash', disabled: !text || fixed, run: () => insert('') },
    'sep',
    { label: t('cmd.selectAll'), icon: 'selectAll', key: 'Ctrl+A', disabled: !el.value, run: () => { if (el.isConnected) { el.focus({ preventScroll: true }); el.select(); } } },
  ];
}

/**
 * The context menu of a page with no menus of its own (a dialog window, the guide): a text field has
 * cut, copy and paste, selected text has copy, and the browser's own menu never shows.
 */
export function installFieldMenus(showMenu, doc = document) {
  doc.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (event.target.closest?.('.menu-layer')) return;
    const at = { left: event.clientX, top: event.clientY };
    if (isField(event.target)) { showMenu(fieldItems(event.target), at, { keepFocus: true }); return; }
    const text = String(doc.getSelection?.() ?? '');
    if (text.trim()) showMenu([{ label: t('cmd.copy'), icon: 'copy', key: 'Ctrl+C', run: () => native.clipboardWrite(text).catch(() => {}) }], at, { keepFocus: true });
  });
}
