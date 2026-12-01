// Preferences: one object in localStorage ("mysvgeditor.settings"), always read through
// normalizeSettings so a missing, old or broken value falls back to its default.
import { THEME_IDS, normalizeCustom } from '../themes.js';

/**
 * The shape tool's shapes (crates/svgcore/src/shapes.rs draws them). Listed here because the settings
 * load before the Rust core; a unit test checks this list against the core's.
 */
export const SHAPE_KINDS = ['triangle', 'rightTriangle', 'diamond', 'parallelogram', 'trapezoid', 'hexagon', 'octagon', 'cross', 'arrowRight', 'arrowDouble', 'chevron', 'heart', 'cloud', 'callout', 'ring', 'crescent', 'lightning', 'cylinder'];

export const STORAGE_KEY = 'mysvgeditor.settings';

export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
export const ANIMATIONS = [
  'aurora', 'waves', 'particles', 'constellation', 'bubbles', 'gridflow', 'flowchart', 'starfield', 'rain', 'snow',
  'fireflies', 'ripples', 'coderain', 'hexagons', 'orbits', 'lava', 'spiral', 'confetti', 'nodes', 'ribbons',
  'bezier', 'shapes', 'mesh', 'selection',
];
export const LEFT_TABS = ['layers', 'objects', 'symbols', 'explorer'];
export const RIGHT_TABS = ['props', 'align', 'xml', 'swatches', 'history'];
export const BOTTOM_TABS = ['source', 'problems', 'log'];
export const GUIDE_SIZES = [70, 80, 90, 100, 110, 125, 140, 160, 180, 200];
export const UNITS = ['px', 'mm', 'cm', 'in', 'pt', 'pc'];
export const TOOL_IDS = ['select', 'node', 'rect', 'ellipse', 'star', 'spiral', 'line', 'shape', 'arc', 'table', 'connector', 'pen', 'pencil', 'brush', 'text', 'gradient', 'dropper', 'bucket', 'spray', 'eraser', 'knife', 'measure', 'zoom', 'hand'];

/** The options of each tool (the tool bar above the canvas shows them). */
export const TOOL_DEFAULTS = Object.freeze({
  rect: { rx: 0, ry: 0 },
  star: { corners: 5, ratio: 0.5, star: true, rounding: 0 },
  spiral: { turns: 3, divergence: 1, inner: 0 },
  shape: { kind: 'triangle' },
  arc: { kind: 'pie', start: 0, end: 270 },
  table: { rows: 4, cols: 4 },
  connector: { style: 'straight', arrow: true },
  pen: { mode: 'bezier' },
  pencil: { smoothing: 40, autoClose: true },
  brush: { width: 18, angle: 30, fixation: 80, thinning: 20 },
  spray: { radius: 40, amount: 2, scaleJitter: 30, rotateJitter: 30 },
  text: { fontFamily: 'Arial', fontSize: 32, fontWeight: 'normal', fontStyle: 'normal', textAnchor: 'start', lineHeight: 1.25, letterSpacing: 0 },
});

export const DEFAULTS = Object.freeze({
  language: 'ko',
  theme: 'light',
  customTheme: null,
  // UI font
  fontFamily: '',
  fontSize: 13,
  fontWeight: 400,
  fontStyle: 'normal',
  // the style new objects get
  defaultFill: '#4f8ef7',
  defaultStroke: '#1d3f8a',
  defaultStrokeWidth: 2,
  defaultLineStroke: '#1f2937',
  defaultBrushFill: '#1f2937',
  // canvas
  showRulers: true,
  showGrid: false,
  showGuides: true,
  showPage: true,
  showPalette: true,
  outlineMode: false,
  gridSize: 10,
  gridMajor: 5,
  snap: true,
  snapGrid: true,
  snapGuides: true,
  snapObjects: true,
  snapNodes: false,
  snapPage: true,
  snapDistance: 8,
  nudge: 1,
  // A click selects the element itself inside its groups (Ctrl: the group).
  selectInGroups: true,
  // The toolbox's and the palette's heights in their side panels (0: as tall as they need).
  toolboxHeight: 0,
  paletteHeight: 0,
  visualBounds: false,
  showObjectBoxes: false,
  // transforms
  optimizeTransforms: true,
  scaleStroke: true,
  precision: 3,
  // new documents
  newWidth: 800,
  newHeight: 600,
  newUnit: 'px',
  // tools
  tool: 'select',
  toolOptions: TOOL_DEFAULTS,
  // panels (left: layers / objects / symbols / explorer; right: properties / align / XML / swatches / history; bottom: source / problems / log)
  leftOpen: true,
  leftTab: 'layers',
  rightOpen: true,
  rightTab: 'props',
  bottomOpen: false,
  bottomTab: 'source',
  outlineWidth: 250,
  rightWidth: 300,
  bottomHeight: 220,
  // Two panes: the canvas on the left, the SVG source on the right (then not in the bottom panel).
  splitView: false,
  splitWidth: 480,
  showStatusBar: true,
  // saving and export
  saveFormat: 'inkscape',
  exportFormat: 'png',
  exportScale: 1,
  exportDpi: 96,
  exportBackground: '',
  exportArea: 'page',
  exportQuality: 92,
  swatches: [],
  // window and guide
  alwaysOnTop: false,
  // Desktop: GPU rendering (inside the browser process). Saved in launch.json by the Rust side; next start.
  hardwareAcceleration: true,
  guideSize: 100,
  guideLanguage: '',
  explorerRoot: '',
  showHidden: false,
  // files
  autoSave: false,
  autoSaveSeconds: 60,
  restoreSession: true,
  // start page
  showStartPage: true,
  startLayout: null,
  startCardOpacity: 80,
  startRecentCount: 8,
  startShowRecent: true,
  startShowSamples: true,
  startShowBackground: true,
  backgroundKind: 'animated',
  animation: 'constellation',
  animationSpeed: 100,
  animationRandom: false,
  animationInterval: 0,
});

const clamp = (value, low, high, fallback, round = true) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const v = Math.min(high, Math.max(low, n));
  return round ? Math.round(v) : v;
};
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);
const color = (value, fallback) => (typeof value === 'string' && (/^#[0-9a-f]{3,8}$/i.test(value) || value === 'none') ? value : fallback);

function toolOptions(raw) {
  const out = {};
  for (const [tool, defaults] of Object.entries(TOOL_DEFAULTS)) {
    const r = raw && typeof raw === 'object' && raw[tool] && typeof raw[tool] === 'object' ? raw[tool] : {};
    out[tool] = {};
    for (const [key, d] of Object.entries(defaults)) {
      const v = r[key];
      out[tool][key] = typeof d === 'number' ? (Number.isFinite(Number(v)) ? Number(v) : d) : typeof d === 'boolean' ? bool(v, d) : typeof v === 'string' && v ? v.slice(0, 80) : d;
    }
  }
  out.star.corners = clamp(out.star.corners, 3, 100, 5);
  out.star.ratio = clamp(out.star.ratio, 0.01, 1, 0.5, false);
  out.star.rounding = clamp(out.star.rounding, 0, 100, 0);
  out.shape.kind = SHAPE_KINDS.includes(out.shape.kind) ? out.shape.kind : 'triangle';
  out.arc.kind = ['pie', 'arc', 'chord'].includes(out.arc.kind) ? out.arc.kind : 'pie';
  out.arc.start = clamp(out.arc.start, -360, 360, 0);
  out.arc.end = clamp(out.arc.end, -360, 360, 270);
  out.table.rows = clamp(out.table.rows, 1, 50, 4);
  out.table.cols = clamp(out.table.cols, 1, 50, 4);
  out.connector.style = ['straight', 'elbow', 'curve'].includes(out.connector.style) ? out.connector.style : 'straight';
  out.spiral.turns = clamp(out.spiral.turns, 0.5, 50, 3, false);
  out.spiral.divergence = clamp(out.spiral.divergence, 0.2, 5, 1, false);
  out.spiral.inner = clamp(out.spiral.inner, 0, 90, 0);
  out.pencil.smoothing = clamp(out.pencil.smoothing, 0, 100, 40);
  out.brush.width = clamp(out.brush.width, 1, 200, 18);
  out.text.fontSize = clamp(out.text.fontSize, 1, 1000, 32, false);
  out.pen.mode = oneOf(out.pen.mode, ['bezier', 'polyline'], 'bezier');
  out.text.textAnchor = oneOf(out.text.textAnchor, ['start', 'middle', 'end'], 'start');
  return out;
}

/** A complete, valid settings object from whatever was stored. */
export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULTS;
  return {
    language: oneOf(r.language, ['ko', 'en'], d.language),
    theme: oneOf(r.theme, THEME_IDS, d.theme),
    customTheme: r.customTheme ? normalizeCustom(r.customTheme) : null,
    fontFamily: typeof r.fontFamily === 'string' ? r.fontFamily.slice(0, 80) : d.fontFamily,
    fontSize: clamp(r.fontSize, 11, 18, d.fontSize),
    fontWeight: oneOf(Number(r.fontWeight), [300, 400, 500, 600], d.fontWeight),
    fontStyle: oneOf(r.fontStyle, ['normal', 'italic'], d.fontStyle),
    defaultFill: color(r.defaultFill, d.defaultFill),
    defaultStroke: color(r.defaultStroke, d.defaultStroke),
    defaultStrokeWidth: clamp(r.defaultStrokeWidth, 0, 200, d.defaultStrokeWidth, false),
    defaultLineStroke: color(r.defaultLineStroke, d.defaultLineStroke),
    defaultBrushFill: color(r.defaultBrushFill, d.defaultBrushFill),
    showRulers: bool(r.showRulers, d.showRulers),
    showGrid: bool(r.showGrid, d.showGrid),
    showGuides: bool(r.showGuides, d.showGuides),
    showPage: bool(r.showPage, d.showPage),
    showPalette: bool(r.showPalette, d.showPalette),
    outlineMode: bool(r.outlineMode, d.outlineMode),
    gridSize: clamp(r.gridSize, 0.1, 1000, d.gridSize, false),
    gridMajor: clamp(r.gridMajor, 1, 50, d.gridMajor),
    snap: bool(r.snap, d.snap),
    snapGrid: bool(r.snapGrid, d.snapGrid),
    snapGuides: bool(r.snapGuides, d.snapGuides),
    snapObjects: bool(r.snapObjects, d.snapObjects),
    snapNodes: bool(r.snapNodes, d.snapNodes),
    snapPage: bool(r.snapPage, d.snapPage),
    snapDistance: clamp(r.snapDistance, 2, 30, d.snapDistance),
    nudge: clamp(r.nudge, 0.01, 100, d.nudge, false),
    selectInGroups: bool(r.selectInGroups, d.selectInGroups),
    toolboxHeight: clamp(r.toolboxHeight, 0, 2000, d.toolboxHeight, true),
    paletteHeight: clamp(r.paletteHeight, 0, 2000, d.paletteHeight, true),
    visualBounds: bool(r.visualBounds, d.visualBounds),
    showObjectBoxes: bool(r.showObjectBoxes, d.showObjectBoxes),
    optimizeTransforms: bool(r.optimizeTransforms, d.optimizeTransforms),
    scaleStroke: bool(r.scaleStroke, d.scaleStroke),
    precision: clamp(r.precision, 0, 8, d.precision),
    newWidth: clamp(r.newWidth, 0.01, 100000, d.newWidth, false),
    newHeight: clamp(r.newHeight, 0.01, 100000, d.newHeight, false),
    newUnit: oneOf(r.newUnit, UNITS, d.newUnit),
    tool: oneOf(r.tool, TOOL_IDS, d.tool),
    toolOptions: toolOptions(r.toolOptions),
    leftOpen: bool(r.leftOpen, d.leftOpen),
    leftTab: oneOf(r.leftTab, LEFT_TABS, d.leftTab),
    rightOpen: bool(r.rightOpen, d.rightOpen),
    rightTab: oneOf(r.rightTab, RIGHT_TABS, d.rightTab),
    bottomOpen: bool(r.bottomOpen, d.bottomOpen),
    bottomTab: oneOf(r.bottomTab, BOTTOM_TABS, d.bottomTab),
    showStatusBar: bool(r.showStatusBar, d.showStatusBar),
    outlineWidth: clamp(r.outlineWidth, 180, 560, d.outlineWidth),
    rightWidth: clamp(r.rightWidth, 240, 560, d.rightWidth),
    bottomHeight: clamp(r.bottomHeight, 90, 700, d.bottomHeight),
    splitView: bool(r.splitView, d.splitView),
    splitWidth: clamp(r.splitWidth, 240, 1600, d.splitWidth),
    saveFormat: oneOf(r.saveFormat, ['inkscape', 'plain'], d.saveFormat),
    exportFormat: oneOf(r.exportFormat, ['svg', 'svgOptimized', 'png', 'jpeg', 'webp', 'avif', 'gif', 'bmp', 'tiff', 'ico', 'pdf'], d.exportFormat),
    exportScale: clamp(r.exportScale, 0.05, 32, d.exportScale, false),
    exportDpi: clamp(r.exportDpi, 10, 2400, d.exportDpi),
    exportBackground: typeof r.exportBackground === 'string' ? r.exportBackground.slice(0, 20) : d.exportBackground,
    exportArea: oneOf(r.exportArea, ['page', 'drawing', 'selection'], d.exportArea),
    exportQuality: clamp(r.exportQuality, 10, 100, d.exportQuality),
    swatches: Array.isArray(r.swatches) ? r.swatches.filter((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).slice(0, 120) : [],
    alwaysOnTop: bool(r.alwaysOnTop, d.alwaysOnTop),
    hardwareAcceleration: bool(r.hardwareAcceleration, d.hardwareAcceleration),
    guideSize: oneOf(Number(r.guideSize), GUIDE_SIZES, d.guideSize),
    guideLanguage: oneOf(r.guideLanguage, ['', 'ko', 'en'], d.guideLanguage),
    explorerRoot: typeof r.explorerRoot === 'string' ? r.explorerRoot.slice(0, 1000) : d.explorerRoot,
    showHidden: bool(r.showHidden, d.showHidden),
    autoSave: bool(r.autoSave, d.autoSave),
    autoSaveSeconds: clamp(r.autoSaveSeconds, 5, 600, d.autoSaveSeconds),
    restoreSession: bool(r.restoreSession, d.restoreSession),
    showStartPage: bool(r.showStartPage, d.showStartPage),
    startLayout: r.startLayout && typeof r.startLayout === 'object' ? r.startLayout : null,
    startCardOpacity: clamp(r.startCardOpacity, 20, 100, d.startCardOpacity),
    startRecentCount: clamp(r.startRecentCount, 3, 20, d.startRecentCount),
    startShowRecent: bool(r.startShowRecent, d.startShowRecent),
    startShowSamples: bool(r.startShowSamples, d.startShowSamples),
    startShowBackground: bool(r.startShowBackground, d.startShowBackground),
    backgroundKind: oneOf(r.backgroundKind, ['animated', 'static'], d.backgroundKind),
    animation: oneOf(r.animation, ANIMATIONS, d.animation),
    animationSpeed: clamp(r.animationSpeed, 0, 300, d.animationSpeed),
    animationRandom: bool(r.animationRandom, d.animationRandom),
    animationInterval: oneOf(Number(r.animationInterval), ANIMATION_INTERVALS, d.animationInterval),
  };
}

export function loadSettings(storage) {
  try {
    return normalizeSettings(JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return normalizeSettings(null);
  }
}

export function storeSettings(storage, settings) {
  try { storage?.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* private mode, quota */ }
}
