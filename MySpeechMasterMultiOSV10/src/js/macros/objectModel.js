// package macros: the presentation object model macros see (JavaScript and BASIC alike).
// DOM-free: it edits a document JSON (normally the macro worker's copy of store.doc) and asks
// `host` for everything outside it (message boxes, the slide show, the editor's selection).
//
//   const om = createObjectModel({ doc: () => currentDoc, host })
//   om.root       Application members as globals (ActivePresentation, ActiveWindow, SlideShowWindows, …)
//   om.constants  mso* / pp* constants (lower-case keys for BASIC; jsConstants() for JavaScript)
//
// Units are OOXML-style: positions and sizes in points (1 pt = 4/3 px), colours as RGB longs
// (red + green·256 + blue·65536), collections 1-based. Objects keep ids, not JSON references, so
// they stay valid when the host replaces the document (after Application.RunCommand).
import { makeElement, makeSlide, makeTable, textBody, paragraph, resolveColor, walkElements, findElement } from '../core/model.js';
import { notesBodyOf, setNotesBody } from '../textmore/notesModel.js';
import { uid, deepClone } from '../core/util.js';

const PT = 0.75;   // px → pt
const toPt = (px) => Math.round(px * PT * 100) / 100;
const toPx = (pt) => Number(pt) / PT;
const num = (v, name = 'value') => { const n = Number(typeof v === 'boolean' ? (v ? -1 : 0) : v); if (!Number.isFinite(n)) throw oerr(`${name} must be a number`, 13); return n; };
const truthy = (v) => v === true || (typeof v === 'number' && v !== 0) || (typeof v === 'string' && /^(true|-?1)$/i.test(v));
const tri = (b) => (b ? -1 : 0);   // msoTrue / msoFalse
export function oerr(msg, n = 1004) { const e = new Error(msg); e.basicNumber = n; return e; }
const sig = (cls, name, params) => { cls.prototype[name].params = params; };

/** '#RRGGBB' ⇄ RGB long (BASIC RGB(r, g, b) = r + g·256 + b·65536). */
export function hexToRgbLong(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(String(hex || ''));
  if (!m) return 0;
  return parseInt(m[1], 16) + parseInt(m[2], 16) * 256 + parseInt(m[3], 16) * 65536;
}
export function rgbLongToHex(v) {
  const n = Math.max(0, Math.min(0xffffff, Math.round(Number(v) || 0)));
  const r = n & 255, g = (n >> 8) & 255, b = (n >> 16) & 255;
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

// ───────────── constants ─────────────
const SHAPE_TYPES = {
  1: 'rect', 2: 'parallelogram', 3: 'trapezoid', 4: 'diamond', 5: 'roundRect', 6: 'octagon', 7: 'triangle', 8: 'rtTriangle', 9: 'ellipse', 10: 'hexagon',
  11: 'plus', 12: 'pentagon', 13: 'can', 14: 'cube', 15: 'bevel', 16: 'foldedCorner', 17: 'smileyFace', 18: 'donut', 19: 'noSmoking', 20: 'blockArc',
  21: 'heart', 22: 'lightningBolt', 23: 'sun', 24: 'moon', 25: 'arc', 26: 'bracketPair', 27: 'bracePair', 28: 'plaque', 29: 'leftBracket', 30: 'rightBracket',
  31: 'leftBrace', 32: 'rightBrace', 33: 'rightArrow', 34: 'leftArrow', 35: 'upArrow', 36: 'downArrow', 37: 'leftRightArrow', 38: 'upDownArrow', 39: 'quadArrow', 40: 'leftRightUpArrow',
  41: 'bentArrow', 42: 'uturnArrow', 43: 'leftUpArrow', 44: 'bentUpArrow', 45: 'curvedRightArrow', 46: 'curvedLeftArrow', 47: 'curvedUpArrow', 48: 'curvedDownArrow', 49: 'stripedRightArrow', 50: 'notchedRightArrow',
  51: 'homePlate', 52: 'chevron', 53: 'rightArrowCallout', 54: 'leftArrowCallout', 55: 'upArrowCallout', 56: 'downArrowCallout', 57: 'leftRightArrowCallout', 58: 'upDownArrowCallout', 59: 'quadArrowCallout', 60: 'circularArrow',
  61: 'flowChartProcess', 62: 'flowChartAlternateProcess', 63: 'flowChartDecision', 64: 'flowChartInputOutput', 65: 'flowChartPredefinedProcess', 66: 'flowChartInternalStorage', 67: 'flowChartDocument', 68: 'flowChartMultidocument', 69: 'flowChartTerminator', 70: 'flowChartPreparation',
  71: 'flowChartManualInput', 72: 'flowChartManualOperation', 73: 'flowChartConnector', 74: 'flowChartOffpageConnector', 75: 'flowChartPunchedCard', 76: 'flowChartPunchedTape', 77: 'flowChartSummingJunction', 78: 'flowChartOr', 79: 'flowChartCollate', 80: 'flowChartSort',
  81: 'flowChartExtract', 82: 'flowChartMerge', 83: 'flowChartOnlineStorage', 84: 'flowChartDelay', 85: 'flowChartMagneticTape', 86: 'flowChartMagneticDisk', 87: 'flowChartMagneticDrum', 88: 'flowChartDisplay', 89: 'irregularSeal1', 90: 'irregularSeal2',
  91: 'star4', 92: 'star5', 93: 'star8', 94: 'star16', 95: 'star24', 96: 'star32', 97: 'ribbon2', 98: 'ribbon', 99: 'ellipseRibbon2', 100: 'ellipseRibbon',
  101: 'verticalScroll', 102: 'horizontalScroll', 103: 'wave', 104: 'doubleWave', 105: 'wedgeRectCallout', 106: 'wedgeRoundRectCallout', 107: 'wedgeEllipseCallout', 108: 'cloudCallout',
  145: 'heptagon', 146: 'decagon', 147: 'dodecagon', 179: 'cloud',
};
const SHAPE_NAMES = {
  1: 'Rectangle', 2: 'Parallelogram', 3: 'Trapezoid', 4: 'Diamond', 5: 'RoundedRectangle', 6: 'Octagon', 7: 'IsoscelesTriangle', 8: 'RightTriangle', 9: 'Oval', 10: 'Hexagon',
  11: 'Cross', 12: 'RegularPentagon', 13: 'Can', 14: 'Cube', 15: 'Bevel', 16: 'FoldedCorner', 17: 'SmileyFace', 18: 'Donut', 19: 'NoSymbol', 20: 'BlockArc',
  21: 'Heart', 22: 'LightningBolt', 23: 'Sun', 24: 'Moon', 25: 'Arc', 26: 'DoubleBracket', 27: 'DoubleBrace', 28: 'Plaque', 29: 'LeftBracket', 30: 'RightBracket',
  31: 'LeftBrace', 32: 'RightBrace', 33: 'RightArrow', 34: 'LeftArrow', 35: 'UpArrow', 36: 'DownArrow', 37: 'LeftRightArrow', 38: 'UpDownArrow', 39: 'QuadArrow', 40: 'LeftRightUpArrow',
  41: 'BentArrow', 42: 'UTurnArrow', 43: 'LeftUpArrow', 44: 'BentUpArrow', 45: 'CurvedRightArrow', 46: 'CurvedLeftArrow', 47: 'CurvedUpArrow', 48: 'CurvedDownArrow', 49: 'StripedRightArrow', 50: 'NotchedRightArrow',
  51: 'Pentagon', 52: 'Chevron', 53: 'RightArrowCallout', 54: 'LeftArrowCallout', 55: 'UpArrowCallout', 56: 'DownArrowCallout', 57: 'LeftRightArrowCallout', 58: 'UpDownArrowCallout', 59: 'QuadArrowCallout', 60: 'CircularArrow',
  61: 'FlowchartProcess', 62: 'FlowchartAlternateProcess', 63: 'FlowchartDecision', 64: 'FlowchartData', 65: 'FlowchartPredefinedProcess', 66: 'FlowchartInternalStorage', 67: 'FlowchartDocument', 68: 'FlowchartMultidocument', 69: 'FlowchartTerminator', 70: 'FlowchartPreparation',
  71: 'FlowchartManualInput', 72: 'FlowchartManualOperation', 73: 'FlowchartConnector', 74: 'FlowchartOffpageConnector', 75: 'FlowchartCard', 76: 'FlowchartPunchedTape', 77: 'FlowchartSummingJunction', 78: 'FlowchartOr', 79: 'FlowchartCollate', 80: 'FlowchartSort',
  81: 'FlowchartExtract', 82: 'FlowchartMerge', 83: 'FlowchartStoredData', 84: 'FlowchartDelay', 85: 'FlowchartSequentialAccessStorage', 86: 'FlowchartMagneticDisk', 87: 'FlowchartDirectAccessStorage', 88: 'FlowchartDisplay', 89: 'Explosion1', 90: 'Explosion2',
  91: '4pointStar', 92: '5pointStar', 93: '8pointStar', 94: '16pointStar', 95: '24pointStar', 96: '32pointStar', 97: 'UpRibbon', 98: 'DownRibbon', 99: 'CurvedUpRibbon', 100: 'CurvedDownRibbon',
  101: 'VerticalScroll', 102: 'HorizontalScroll', 103: 'Wave', 104: 'DoubleWave', 105: 'RectangularCallout', 106: 'RoundedRectangularCallout', 107: 'OvalCallout', 108: 'CloudCallout',
  145: 'Heptagon', 146: 'Decagon', 147: 'Dodecagon', 179: 'Cloud',
};
const PRESET_TO_TYPE = Object.fromEntries(Object.entries(SHAPE_TYPES).map(([k, v]) => [v, Number(k)]));
const LAYOUT_CONST = { 1: 'title', 2: 'title-content', 3: 'two-content', 7: 'title-content', 8: 'title-content', 11: 'title-only', 12: 'blank', 16: 'title-content', 29: 'two-content', 32: 'title-only', 33: 'section', 34: 'comparison', 36: 'picture-caption' };
const LAYOUT_OF_TYPE = { title: 1, obj: 2, tx: 2, twoObj: 29, twoTxTwoObj: 34, secHead: 33, titleOnly: 11, blank: 12, picTx: 36, cust: 32, 'title-content': 2, 'two-content': 29, comparison: 34, section: 33, 'title-only': 11, 'picture-caption': 36 };
const PH_TYPE = { title: 1, body: 2, body2: 2, subtitle: 4, caption: 2, caption2: 2, picture: 18, number: 13, footer: 15, date: 16, slideNumber: 13, sldNum: 13, dt: 16, ftr: 15 };
const DASH = { 1: 'solid', 2: 'dot', 3: 'dot', 4: 'dash', 5: 'dashDot', 6: 'dashDot', 7: 'longDash', 8: 'longDash' };
const DASH_OF = { solid: 1, dot: 3, dash: 4, dashDot: 5, longDash: 7 };
const ARROW = { 1: 'none', 2: 'triangle', 3: 'arrow', 4: 'stealth', 5: 'diamond', 6: 'oval' };
const ARROW_OF = Object.fromEntries(Object.entries(ARROW).map(([k, v]) => [v, Number(k)]));
const THEME_COLOR = { 1: 'text', 2: 'bg', 3: 'title', 4: 'bg', 5: 'accent1', 6: 'accent2', 7: 'accent3', 8: 'accent4', 9: 'accent5', 10: 'accent6', 11: 'link', 12: 'link', 13: 'text', 14: 'bg', 15: 'title', 16: 'bg' };
const THEME_COLOR_OF = { text: 13, bg: 14, title: 15, accent1: 5, accent2: 6, accent3: 7, accent4: 8, accent5: 9, accent6: 10, link: 11 };
const ALIGN = { 1: 'left', 2: 'center', 3: 'right', 4: 'justify', 5: 'justify' };
const ALIGN_OF = { left: 1, center: 2, right: 3, justify: 4 };
const ACTIONS = { 0: 'none', 1: 'next', 2: 'prev', 3: 'first', 4: 'last', 5: 'lastViewed', 6: 'end', 7: 'url', 8: 'macro', 9: 'program', 10: 'customShow' };
const ACTION_OF = Object.fromEntries(Object.entries(ACTIONS).map(([k, v]) => [v, Number(k)]));
const EFFECTS = { 0: 'none', 257: 'none', 513: 'random', 1537: 'dissolve', 1793: 'fade', 3849: 'fade', 3844: 'push', 3073: 'wipe', 3586: 'split' };

export const CONSTANTS = (() => {
  const c = {
    msoTrue: -1, msoFalse: 0, msoCTrue: 1, msoTriStateToggle: -3, msoTriStateMixed: -2,
    msoTextOrientationHorizontal: 1, msoTextOrientationUpward: 2, msoTextOrientationDownward: 3, msoTextOrientationVerticalFarEast: 4, msoTextOrientationVertical: 5,
    ppAlignLeft: 1, ppAlignCenter: 2, ppAlignRight: 3, ppAlignJustify: 4, ppAlignDistribute: 5,
    msoAlignLeft: 1, msoAlignCenter: 2, msoAlignRight: 3, msoAlignJustify: 4,
    msoAlignLefts: 0, msoAlignCenters: 1, msoAlignRights: 2, msoAlignTops: 3, msoAlignMiddles: 4, msoAlignBottoms: 5, msoDistributeHorizontally: 0, msoDistributeVertically: 1,
    msoAnchorTop: 1, msoAnchorTopBaseline: 2, msoAnchorMiddle: 3, msoAnchorBottom: 4,
    ppAutoSizeNone: 0, ppAutoSizeShapeToFitText: 1, msoAutoSizeNone: 0, msoAutoSizeShapeToFitText: 1, msoAutoSizeTextToFitShape: 2,
    msoBringToFront: 0, msoSendToBack: 1, msoBringForward: 2, msoSendBackward: 3, msoFlipHorizontal: 0, msoFlipVertical: 1,
    msoAutoShape: 1, msoCallout: 2, msoChart: 3, msoComment: 4, msoFreeform: 5, msoGroup: 6, msoEmbeddedOLEObject: 7, msoLine: 9, msoPicture: 13, msoPlaceholder: 14,
    msoTextEffect: 15, msoMedia: 16, msoTextBox: 17, msoTable: 19, msoInk: 22, msoDiagram: 24, msoGraphic: 28,
    msoLineSolid: 1, msoLineSquareDot: 2, msoLineRoundDot: 3, msoLineDash: 4, msoLineDashDot: 5, msoLineDashDotDot: 6, msoLineLongDash: 7, msoLineLongDashDot: 8,
    msoArrowheadNone: 1, msoArrowheadTriangle: 2, msoArrowheadOpen: 3, msoArrowheadStealth: 4, msoArrowheadDiamond: 5, msoArrowheadOval: 6,
    msoThemeColorDark1: 1, msoThemeColorLight1: 2, msoThemeColorDark2: 3, msoThemeColorLight2: 4, msoThemeColorAccent1: 5, msoThemeColorAccent2: 6, msoThemeColorAccent3: 7,
    msoThemeColorAccent4: 8, msoThemeColorAccent5: 9, msoThemeColorAccent6: 10, msoThemeColorHyperlink: 11, msoThemeColorFollowedHyperlink: 12, msoThemeColorText1: 13, msoThemeColorBackground1: 14, msoThemeColorText2: 15, msoThemeColorBackground2: 16,
    msoFillSolid: 1, msoFillPatterned: 2, msoFillGradient: 3, msoFillTextured: 4, msoFillBackground: 5, msoFillPicture: 6, msoGradientHorizontal: 1, msoGradientVertical: 2,
    msoConnectorStraight: 1, msoConnectorElbow: 2, msoConnectorCurve: 3,
    ppLayoutTitle: 1, ppLayoutText: 2, ppLayoutTwoColumnText: 3, ppLayoutTable: 4, ppLayoutTextAndChart: 5, ppLayoutChartAndText: 6, ppLayoutOrgchart: 7, ppLayoutChart: 8,
    ppLayoutTitleOnly: 11, ppLayoutBlank: 12, ppLayoutObject: 16, ppLayoutTwoObjects: 29, ppLayoutCustom: 32, ppLayoutSectionHeader: 33, ppLayoutComparison: 34, ppLayoutContentWithCaption: 35, ppLayoutPictureWithCaption: 36,
    ppPlaceholderTitle: 1, ppPlaceholderBody: 2, ppPlaceholderCenterTitle: 3, ppPlaceholderSubtitle: 4, ppPlaceholderObject: 7, ppPlaceholderSlideNumber: 13, ppPlaceholderFooter: 15, ppPlaceholderDate: 16, ppPlaceholderPicture: 18,
    ppMouseClick: 1, ppMouseOver: 2,
    ppActionNone: 0, ppActionNextSlide: 1, ppActionPreviousSlide: 2, ppActionFirstSlide: 3, ppActionLastSlide: 4, ppActionLastSlideViewed: 5, ppActionEndShow: 6, ppActionHyperlink: 7, ppActionRunMacro: 8, ppActionRunProgram: 9, ppActionNamedSlideShow: 10,
    ppSlideShowRunning: 1, ppSlideShowPaused: 2, ppSlideShowBlackScreen: 3, ppSlideShowWhiteScreen: 4, ppSlideShowDone: 5,
    ppSelectionNone: 0, ppSelectionSlides: 1, ppSelectionShapes: 2, ppSelectionText: 3,
    ppBulletNone: 0, ppBulletUnnumbered: 1, ppBulletNumbered: 2, ppBulletMixed: -2,
    ppCaseSentence: 1, ppCaseLower: 2, ppCaseUpper: 3, ppCaseTitle: 4, ppCaseToggle: 5,
    ppEffectNone: 0, ppEffectCut: 257, ppEffectRandom: 513, ppEffectDissolve: 1537, ppEffectFade: 1793, ppEffectFadeSmoothly: 3849,
    ppShowTypeSpeaker: 1, ppShowTypeWindow: 2, ppShowTypeKiosk: 3, ppAdvanceOnClick: 1, ppAdvanceOnTime: 2,
    ppViewNormal: 9, ppViewSlideSorter: 7, ppViewNotesPage: 3, ppViewOutline: 6, ppViewSlideMaster: 2,
  };
  for (const [k, v] of Object.entries(SHAPE_NAMES)) c[`msoShape${v}`] = Number(k);
  return c;
})();

/** Constants keyed in lower case (the BASIC interpreter's table). */
export function basicConstants() { return Object.fromEntries(Object.entries(CONSTANTS).map(([k, v]) => [k.toLowerCase(), v])); }

// ───────────── context ─────────────
class Ctx {
  constructor(getDoc, host) {
    this.getDoc = getDoc;
    this.host = host || {};
    this.ids = new Map();      // element id → numeric Id
    this.slideIds = new Map(); // slide id → SlideID
    this.nextId = 2;
    this.nextSlideId = 256;
    this.touched = false;
  }
  get doc() { const d = this.getDoc(); if (!d) throw oerr('No presentation is open', 91); return d; }
  mark() { this.touched = true; this.host.changed?.(); }
  slide(id) { const s = this.doc.slides.find((x) => x.id === id); if (!s) throw oerr('The slide was deleted', -2147188160); return s; }
  numId(elId) { if (!this.ids.has(elId)) this.ids.set(elId, this.nextId++); return this.ids.get(elId); }
  slideNum(id) { if (!this.slideIds.has(id)) this.slideIds.set(id, this.nextSlideId++); return this.slideIds.get(id); }
  color(c) { return resolveColor(c || '#000000', this.doc.theme) || '#000000'; }
}

class Base { get Application() { return this.ctx.app; } }

// ───────────── Application ─────────────
export class Application extends Base {
  constructor(ctx) { super(); this.ctx = ctx; ctx.app = this; this._pres = new Presentation(ctx); }
  get Name() { return 'MySpeechMaster'; }
  get Version() { return '16.0'; }
  get Build() { return '1.0.1'; }
  get OperatingSystem() { return this.ctx.host.os || 'MySpeechMaster'; }
  get Caption() { return `${this.ctx.doc.title || 'Presentation'} - MySpeechMaster`; }
  get Visible() { return -1; }
  get ActivePresentation() { return this._pres; }
  get Presentations() { return new SimpleCollection(this.ctx, () => [this._pres], 'Presentations'); }
  get ActiveWindow() { return new DocumentWindow(this.ctx); }
  get Windows() { return new SimpleCollection(this.ctx, () => [new DocumentWindow(this.ctx)], 'DocumentWindows'); }
  get SlideShowWindows() { return new SimpleCollection(this.ctx, () => (this.ctx.host.showState?.()?.running ? [new SlideShowWindow(this.ctx)] : []), 'SlideShowWindows'); }
  get ActiveSlideShowWindow() { const w = this.SlideShowWindows; if (!w.Count) throw oerr('No slide show is running', -2147188160); return w.Item(1); }
  /** Runs another macro by name (Application.Run "Module1.Macro", args…). */
  Run(name, ...args) { if (!this.ctx.host.runMacro) throw oerr('Run is not available here'); return this.ctx.host.runMacro(String(name).replace(/^.*!/, ''), args); }
  /** Runs an app command (as the recorder writes them); file, database and network commands are refused. */
  RunCommand(id) { if (!this.ctx.host.runCommand) throw oerr('RunCommand is not available here'); return this.ctx.host.runCommand(String(id)); }
  Quit() { throw oerr('Quit is not allowed in a macro', 5); }
  get CommandBars() { return { ExecuteMso: (id) => this.RunCommand(id), __typeName: 'CommandBars' }; }
}
sig(Application, 'Run', ['MacroName']);
Application.prototype.__typeName = 'Application';

/** A read-only 1-based collection over a list function. */
class SimpleCollection extends Base {
  constructor(ctx, list, typeName) { super(); this.ctx = ctx; this._list = list; this.__typeName = typeName; }
  get Count() { return this._list().length; }
  Item(i) { const l = this._list(); const k = Math.round(num(i)) - 1; if (k < 0 || k >= l.length) throw oerr('Index out of range', 9); return l[k]; }
  __items() { return this._list(); }
}
SimpleCollection.prototype.__default = 'Item';

// ───────────── Presentation ─────────────
export class Presentation extends Base {
  constructor(ctx) { super(); this.ctx = ctx; }
  get Name() { return `${this.ctx.doc.title || 'Presentation'}.pptm`; }
  get FullName() { return this.Name; }
  get Path() { return ''; }
  get Author() { return this.ctx.doc.author || ''; }
  set Author(v) { this.ctx.doc.author = String(v); this.ctx.mark(); }
  get Title() { return this.ctx.doc.title || ''; }
  set Title(v) { this.ctx.doc.title = String(v); this.ctx.mark(); }
  get Saved() { return this.ctx.host.saved?.() ? -1 : 0; }
  set Saved(v) { /* the editor owns the dirty flag */ }
  get ReadOnly() { return 0; }
  get Slides() { return new Slides(this.ctx); }
  get SlideWidth() { return toPt(this.ctx.doc.size.w); }
  set SlideWidth(v) { this.ctx.doc.size = { ...this.ctx.doc.size, w: Math.round(toPx(num(v))), preset: 'custom' }; this.ctx.mark(); }
  get SlideHeight() { return toPt(this.ctx.doc.size.h); }
  set SlideHeight(v) { this.ctx.doc.size = { ...this.ctx.doc.size, h: Math.round(toPx(num(v))), preset: 'custom' }; this.ctx.mark(); }
  get PageSetup() { return new PageSetup(this.ctx); }
  get SlideMaster() { return new Master(this.ctx, null); }
  get Designs() { return new SimpleCollection(this.ctx, () => (this.ctx.doc.masters || [{ id: null }]).map((m) => ({ Name: m.name || 'Default Theme', SlideMaster: new Master(this.ctx, m.id), __typeName: 'Design' })), 'Designs'); }
  get SlideShowSettings() { return new SlideShowSettings(this.ctx); }
  get SlideShowWindow() { return this.Application.ActiveSlideShowWindow; }
  get SectionProperties() { return new SectionProperties(this.ctx); }
  get Tags() { return new Tags(this.ctx, () => (this.ctx.doc.customData ||= {})); }
  get BuiltInDocumentProperties() {
    const d = this.ctx.doc;
    const get = (n) => {
      const k = String(n).toLowerCase();
      if (k === 'title') return { get Value() { return d.title || ''; }, set Value(v) { d.title = String(v); } };
      if (k === 'author') return { get Value() { return d.author || ''; }, set Value(v) { d.author = String(v); } };
      const map = { subject: 'subject', keywords: 'keywords', comments: 'comments', category: 'category', manager: 'manager', company: 'company' };
      if (!map[k]) throw oerr(`Unknown document property ${n}`, 5);
      return { get Value() { return d.properties?.[map[k]] || ''; }, set Value(v) { d.properties = { ...(d.properties || {}), [map[k]]: String(v) }; } };
    };
    const ctx = this.ctx;
    return { Item: (n) => { const p = get(n); return { __typeName: 'DocumentProperty', __default: 'Value', get Value() { return p.Value; }, set Value(v) { p.Value = v; ctx.mark(); }, Name: String(n) }; }, __default: 'Item', __typeName: 'DocumentProperties' };
  }
  Save() { throw oerr('Saving is not allowed in a macro (the sandbox has no file access); save the presentation yourself', 5); }
  SaveAs() { return this.Save(); }
  SaveCopyAs() { return this.Save(); }
  Close() { throw oerr('Close is not allowed in a macro', 5); }
  ApplyTemplate() { throw oerr('ApplyTemplate needs file access, which macros do not have', 5); }
}
Presentation.prototype.__typeName = 'Presentation';

class PageSetup extends Base {
  constructor(ctx) { super(); this.ctx = ctx; this._p = new Presentation(ctx); }
  get SlideWidth() { return this._p.SlideWidth; }
  set SlideWidth(v) { this._p.SlideWidth = v; }
  get SlideHeight() { return this._p.SlideHeight; }
  set SlideHeight(v) { this._p.SlideHeight = v; }
  get FirstSlideNumber() { return 1; }
}
PageSetup.prototype.__typeName = 'PageSetup';

class Master extends Base {
  constructor(ctx, id) { super(); this.ctx = ctx; this._id = id; }
  _m() { const ms = this.ctx.doc.masters || []; return ms.find((m) => m.id === this._id) || ms[0] || null; }
  get Name() { return this._m()?.name || 'Default Theme'; }
  get CustomLayouts() {
    return new SimpleCollection(this.ctx, () => (this._m()?.layouts || []).map((l) => new CustomLayout(this.ctx, this._m().id, l.id)), 'CustomLayouts');
  }
  get Background() { return { Fill: new FillFormat(this.ctx, [() => this._bgHost()]), __typeName: 'ShapeRange' }; }
  _bgHost() { const m = this._m(); return { get: () => m?.background || this.ctx.doc.theme.background, set: (f) => { if (m) m.background = f; else this.ctx.doc.theme.background = f; } }; }
  get Shapes() { const m = this._m(); if (!m) throw oerr('This presentation has no slide master', 5); return new Shapes(this.ctx, { kind: 'master', id: m.id }); }
}
Master.prototype.__typeName = 'Master';

class CustomLayout extends Base {
  constructor(ctx, masterId, id) { super(); this.ctx = ctx; this._m = masterId; this._id = id; }
  get Name() { const m = (this.ctx.doc.masters || []).find((x) => x.id === this._m); return m?.layouts.find((l) => l.id === this._id)?.name || this._id; }
  get __layout() { return { master: this._m, layout: this._id }; }
}
CustomLayout.prototype.__typeName = 'CustomLayout';

class SlideShowSettings extends Base {
  constructor(ctx) { super(); this.ctx = ctx; }
  get _s() { return (this.ctx.doc.settings ||= {}); }
  get StartingSlide() { return this._s.range?.from || 1; }
  set StartingSlide(v) { this._s.range = { ...(this._s.range || { kind: 'all' }), kind: 'range', from: Math.round(num(v)) }; this.ctx.mark(); }
  get EndingSlide() { return this._s.range?.to || this.ctx.doc.slides.length; }
  set EndingSlide(v) { this._s.range = { ...(this._s.range || { kind: 'all' }), kind: 'range', to: Math.round(num(v)) }; this.ctx.mark(); }
  get RangeType() { return this._s.range?.kind === 'range' ? 2 : 1; }
  set RangeType(v) { this._s.range = { ...(this._s.range || {}), kind: num(v) === 2 ? 'range' : 'all' }; this.ctx.mark(); }
  get LoopUntilStopped() { return tri(this._s.loop); }
  set LoopUntilStopped(v) { this._s.loop = truthy(v); this.ctx.mark(); }
  get ShowType() { return this._s.showType === 'kiosk' ? 3 : this._s.showType === 'window' ? 2 : 1; }
  set ShowType(v) { const n = num(v); this._s.showType = n === 3 ? 'kiosk' : n === 2 ? 'window' : 'speaker'; this._s.kiosk = n === 3; this.ctx.mark(); }
  get AdvanceMode() { return this._s.useTimings === false ? 1 : 2; }
  set AdvanceMode(v) { this._s.useTimings = num(v) !== 1; this.ctx.mark(); }
  /** Starts the slide show (from StartingSlide). */
  Run() {
    if (!this.ctx.host.startShow) throw oerr('The slide show cannot start here', 5);
    const from = this._s.range?.kind === 'range' ? (this._s.range.from || 1) - 1 : 0;
    this.ctx.host.startShow({ from });
    return new SlideShowWindow(this.ctx);
  }
}
SlideShowSettings.prototype.__typeName = 'SlideShowSettings';

class SectionProperties extends Base {
  constructor(ctx) { super(); this.ctx = ctx; }
  get _list() { return (this.ctx.doc.sections ||= []); }
  get Count() { return this._list.length; }
  Name(i) { const s = this._list[Math.round(num(i)) - 1]; if (!s) throw oerr('Index out of range', 9); return s.name; }
  Rename(i, name) { const s = this._list[Math.round(num(i)) - 1]; if (!s) throw oerr('Index out of range', 9); s.name = String(name); this.ctx.mark(); }
  FirstSlide(i) { const s = this._list[Math.round(num(i)) - 1]; if (!s) throw oerr('Index out of range', 9); return this.ctx.doc.slides.findIndex((x) => x.id === s.start) + 1; }
  AddBeforeSlide(slideIndex, name) {
    const sl = this.ctx.doc.slides[Math.round(num(slideIndex)) - 1];
    if (!sl) throw oerr('Index out of range', 9);
    this._list.push({ id: uid('sec'), name: String(name), start: sl.id });
    const order = this.ctx.doc.slides.map((s) => s.id);
    this._list.sort((a, b) => order.indexOf(a.start) - order.indexOf(b.start));
    this.ctx.mark();
    return this._list.findIndex((s) => s.start === sl.id) + 1;
  }
  Delete(i) { this._list.splice(Math.round(num(i)) - 1, 1); this.ctx.mark(); }
}
SectionProperties.prototype.__typeName = 'SectionProperties';

class Tags extends Base {
  constructor(ctx, obj) { super(); this.ctx = ctx; this._obj = obj; }
  get Count() { return Object.keys(this._obj()).length; }
  Add(name, value) { this._obj()[String(name).toUpperCase()] = String(value); this.ctx.mark(); }
  Item(name) { return this._obj()[String(name).toUpperCase()] ?? ''; }
  Name(i) { return Object.keys(this._obj())[Math.round(num(i)) - 1] ?? ''; }
  Value(i) { return Object.values(this._obj())[Math.round(num(i)) - 1] ?? ''; }
  Delete(name) { delete this._obj()[String(name).toUpperCase()]; this.ctx.mark(); }
}
Tags.prototype.__default = 'Item';
Tags.prototype.__typeName = 'Tags';

// ───────────── Slides ─────────────
export class Slides extends Base {
  constructor(ctx) { super(); this.ctx = ctx; }
  get Count() { return this.ctx.doc.slides.length; }
  Item(i) {
    const d = this.ctx.doc;
    if (typeof i === 'string' && !/^\d+$/.test(i)) {
      const k = i.toLowerCase();
      const s = d.slides.find((x, n) => (x.name || `Slide${n + 1}`).toLowerCase() === k);
      if (!s) throw oerr(`Item ${i} not found in the Slides collection`, 5941);
      return new Slide(this.ctx, s.id);
    }
    const n = Math.round(num(i));
    const s = d.slides[n - 1];
    if (!s) throw oerr(`Slides.Item: integer out of range (${n} is not between 1 and ${d.slides.length})`, 9);
    return new Slide(this.ctx, s.id);
  }
  FindBySlideID(id) { const n = num(id); for (const s of this.ctx.doc.slides) if (this.ctx.slideNum(s.id) === n) return new Slide(this.ctx, s.id); throw oerr('Slide not found', 5941); }
  /** Slides.Add(Index, Layout) — Layout is a ppLayout constant. */
  Add(index, layout) {
    const d = this.ctx.doc;
    const at = Math.max(1, Math.min(d.slides.length + 1, Math.round(num(index ?? d.slides.length + 1)))) - 1;
    const name = LAYOUT_CONST[Math.round(num(layout ?? 2))] || 'title-content';
    const s = makeSlide(d, name);
    d.slides.splice(at, 0, s);
    this.ctx.mark();
    return new Slide(this.ctx, s.id);
  }
  /** Slides.AddSlide(Index, CustomLayout). */
  AddSlide(index, customLayout) {
    const d = this.ctx.doc;
    const at = Math.max(1, Math.min(d.slides.length + 1, Math.round(num(index ?? d.slides.length + 1)))) - 1;
    const ref = customLayout?.__layout;
    const s = ref ? makeSlide(d, ref.layout, { master: ref.master }) : makeSlide(d, 'title-content');
    d.slides.splice(at, 0, s);
    this.ctx.mark();
    return new Slide(this.ctx, s.id);
  }
  Range(...idx) {
    const flat = idx.length === 1 && idx[0]?.data ? idx[0].data : idx.length === 1 && Array.isArray(idx[0]) ? idx[0] : idx;
    const list = flat.length ? flat.map((i) => this.Item(i)) : this.__items();
    return new SlideRange(this.ctx, list.map((s) => s._id));
  }
  InsertFromFile() { throw oerr('InsertFromFile needs file access, which macros do not have', 5); }
  Paste() { throw oerr('Paste is not available in macros', 5); }
  __items() { return this.ctx.doc.slides.map((s) => new Slide(this.ctx, s.id)); }
}
sig(Slides, 'Add', ['Index', 'Layout']);
sig(Slides, 'AddSlide', ['Index', 'pCustomLayout']);
Slides.prototype.__default = 'Item';
Slides.prototype.__typeName = 'Slides';

export class Slide extends Base {
  constructor(ctx, id) { super(); this.ctx = ctx; this._id = id; }
  get _s() { return this.ctx.slide(this._id); }
  get Parent() { return this.ctx.app.ActivePresentation; }
  get SlideIndex() { return this.ctx.doc.slides.findIndex((s) => s.id === this._id) + 1; }
  get SlideNumber() { return this.SlideIndex; }
  get SlideID() { return this.ctx.slideNum(this._id); }
  get Name() { return this._s.name || `Slide${this.SlideIndex}`; }
  set Name(v) { this._s.name = String(v); this.ctx.mark(); }
  get Layout() {
    const s = this._s;
    const m = (this.ctx.doc.masters || []).find((x) => x.id === s.master) || this.ctx.doc.masters?.[0];
    const l = m?.layouts?.find((x) => x.id === s.layout);
    return LAYOUT_OF_TYPE[l?.type] || LAYOUT_OF_TYPE[s.layout] || 32;
  }
  set Layout(v) {
    const name = LAYOUT_CONST[Math.round(num(v))];
    if (!name) throw oerr('Unknown layout', 5);
    const fresh = makeSlide(this.ctx.doc, name);
    const s = this._s;
    // keep the texts of placeholders that exist in both layouts
    for (const e of fresh.elements) {
      const old = s.elements.find((x) => x.placeholder && x.placeholder === e.placeholder);
      if (old?.text && e.text) e.text = old.text;
    }
    s.elements = [...fresh.elements, ...s.elements.filter((x) => !x.placeholder)];
    s.layout = fresh.layout;
    if (fresh.master) s.master = fresh.master;
    this.ctx.mark();
  }
  get CustomLayout() { const s = this._s; return new CustomLayout(this.ctx, s.master || this.ctx.doc.masters?.[0]?.id, s.layout); }
  set CustomLayout(v) { const ref = v?.__layout; if (!ref) throw oerr('CustomLayout expected', 13); const s = this._s; const fresh = makeSlide(this.ctx.doc, ref.layout, { master: ref.master }); s.layout = fresh.layout; s.master = fresh.master; this.ctx.mark(); }
  get Shapes() { return new Shapes(this.ctx, { kind: 'slide', id: this._id }); }
  get NotesPage() { return new NotesPage(this.ctx, this._id); }
  get HasNotesPage() { return -1; }
  get Background() { return { Fill: new FillFormat(this.ctx, [() => this._bgHost()]), __typeName: 'ShapeRange' }; }
  _bgHost() { return { get: () => this._s.background || { type: 'none' }, set: (f) => { this._s.background = f; } }; }
  get FollowMasterBackground() { return tri(!this._s.background); }
  set FollowMasterBackground(v) { if (truthy(v)) this._s.background = null; else this._s.background ||= deepClone(this.ctx.doc.theme.background || { type: 'solid', color: '#ffffff' }); this.ctx.mark(); }
  get DisplayMasterShapes() { return tri(!this._s.hideMaster); }
  set DisplayMasterShapes(v) { this._s.hideMaster = !truthy(v); this.ctx.mark(); }
  get SlideShowTransition() { return new SlideShowTransition(this.ctx, this._id); }
  get Tags() { return new Tags(this.ctx, () => (this._s.tags ||= {})); }
  get Comments() { return new SimpleCollection(this.ctx, () => (this._s.comments || []).map((c) => ({ Author: c.author || '', Text: c.text || '', __typeName: 'Comment' })), 'Comments'); }
  get TimeLine() { return { MainSequence: { get Count() { return 0; } }, __typeName: 'TimeLine' }; }
  Delete() {
    const d = this.ctx.doc;
    const i = d.slides.findIndex((s) => s.id === this._id);
    if (i < 0) throw oerr('The slide was deleted', -2147188160);
    if (d.slides.length === 1) throw oerr('A presentation needs at least one slide', 5);
    d.slides.splice(i, 1);
    this.ctx.mark();
  }
  Duplicate() {
    const d = this.ctx.doc;
    const i = d.slides.findIndex((s) => s.id === this._id);
    const copy = deepClone(d.slides[i]);
    copy.id = uid('s');
    walkElements(copy.elements, (e) => { e.id = uid('e'); });
    d.slides.splice(i + 1, 0, copy);
    this.ctx.mark();
    return new SlideRange(this.ctx, [copy.id]);
  }
  MoveTo(index) {
    const d = this.ctx.doc;
    const i = d.slides.findIndex((s) => s.id === this._id);
    const to = Math.max(1, Math.min(d.slides.length, Math.round(num(index)))) - 1;
    const [s] = d.slides.splice(i, 1);
    d.slides.splice(to, 0, s);
    this.ctx.mark();
  }
  Select() { this.ctx.host.gotoSlide?.(this._id); }
  Copy() { throw oerr('The clipboard is not available in macros', 5); }
  get Hidden() { return tri(this._s.hidden); }
  set Hidden(v) { this._s.hidden = truthy(v); this.ctx.mark(); }
}
sig(Slide, 'MoveTo', ['toPos']);
Slide.prototype.__typeName = 'Slide';

class SlideRange extends Base {
  constructor(ctx, ids) { super(); this.ctx = ctx; this._ids = ids; }
  get Count() { return this._ids.length; }
  Item(i) { const id = this._ids[Math.round(num(i)) - 1]; if (!id) throw oerr('Index out of range', 9); return new Slide(this.ctx, id); }
  __items() { return this._ids.map((id) => new Slide(this.ctx, id)); }
  _first() { return this.Item(1); }
  get SlideIndex() { return this._first().SlideIndex; }
  get SlideID() { return this._first().SlideID; }
  get Name() { return this._first().Name; }
  get Shapes() { return this._first().Shapes; }
  get NotesPage() { return this._first().NotesPage; }
  get Layout() { return this._first().Layout; }
  set Layout(v) { for (const s of this.__items()) s.Layout = v; }
  get SlideShowTransition() { return this._first().SlideShowTransition; }
  Delete() { for (const s of this.__items()) s.Delete(); }
  Duplicate() { return new SlideRange(this.ctx, this.__items().map((s) => s.Duplicate()._ids[0])); }
  MoveTo(i) { this._first().MoveTo(i); }
  Select() { this._first().Select(); }
}
SlideRange.prototype.__default = 'Item';
SlideRange.prototype.__typeName = 'SlideRange';

class SlideShowTransition extends Base {
  constructor(ctx, id) { super(); this.ctx = ctx; this._id = id; }
  get _t() { const s = this.ctx.slide(this._id); s.transition ||= { effect: 'none', duration: 0.7, direction: 'left', advance: { onClick: true, after: null } }; s.transition.advance ||= { onClick: true, after: null }; return s.transition; }
  get Hidden() { return tri(this.ctx.slide(this._id).hidden); }
  set Hidden(v) { this.ctx.slide(this._id).hidden = truthy(v); this.ctx.mark(); }
  get Duration() { return this._t.duration; }
  set Duration(v) { this._t.duration = num(v); this.ctx.mark(); }
  get AdvanceOnClick() { return tri(this._t.advance.onClick !== false); }
  set AdvanceOnClick(v) { this._t.advance.onClick = truthy(v); this.ctx.mark(); }
  get AdvanceOnTime() { return tri(this._t.advance.after != null); }
  set AdvanceOnTime(v) { if (!truthy(v)) this._t.advance.after = null; else this._t.advance.after ??= 5; this.ctx.mark(); }
  get AdvanceTime() { return this._t.advance.after ?? 0; }
  set AdvanceTime(v) { this._t.advance.after = num(v); this.ctx.mark(); }
  get EntryEffect() { const e = this._t.effect; const hit = Object.entries(EFFECTS).find(([, v]) => v === e); return hit ? Number(hit[0]) : 0; }
  set EntryEffect(v) { const e = EFFECTS[Math.round(num(v))]; if (!e) throw oerr('This transition effect is not available', 5); this._t.effect = e; this.ctx.mark(); }
  /** The app's own transition name (fade, push, transform, …). */
  get Effect() { return this._t.effect; }
  set Effect(v) { this._t.effect = String(v); this.ctx.mark(); }
}
SlideShowTransition.prototype.__typeName = 'SlideShowTransition';

class NotesPage extends Base {
  constructor(ctx, id) { super(); this.ctx = ctx; this._id = id; }
  get Shapes() { return new NotesShapes(this.ctx, this._id); }
  Item() { return this; }
}
NotesPage.prototype.__typeName = 'SlideRange';
class NotesShapes extends Base {
  constructor(ctx, id) { super(); this.ctx = ctx; this._id = id; }
  get Count() { return 2; }
  get Placeholders() { return new SimpleCollection(this.ctx, () => [new NotesShape(this.ctx, this._id, 'image'), new NotesShape(this.ctx, this._id, 'body')], 'Placeholders'); }
  Item(i) { return this.Placeholders.Item(i); }
  __items() { return this.Placeholders.__items(); }
}
NotesShapes.prototype.__default = 'Item';
NotesShapes.prototype.__typeName = 'Shapes';
class NotesShape extends Base {
  constructor(ctx, id, kind) { super(); this.ctx = ctx; this._id = id; this._kind = kind; }
  get Name() { return this._kind === 'body' ? 'Notes Placeholder 2' : 'Slide Image Placeholder 1'; }
  get HasTextFrame() { return tri(this._kind === 'body'); }
  get PlaceholderFormat() { return { Type: this._kind === 'body' ? 2 : 1, __typeName: 'PlaceholderFormat' }; }
  get TextFrame() {
    if (this._kind !== 'body') throw oerr('This shape has no text frame', 438);
    const ctx = this.ctx, id = this._id;
    return new TextFrame(ctx, { get: () => notesBodyOf(ctx.slide(id)), set: (tb) => { setNotesBody(ctx.slide(id), tb); ctx.mark(); }, el: null });
  }
  get TextFrame2() { return this.TextFrame; }
}
NotesShape.prototype.__typeName = 'Shape';

// ───────────── Shapes ─────────────
/** owner: { kind: 'slide' | 'master', id } */
function ownerList(ctx, owner) {
  if (owner.kind === 'slide') return ctx.slide(owner.id).elements;
  const m = (ctx.doc.masters || []).find((x) => x.id === owner.id);
  if (!m) throw oerr('The slide master was deleted', 5);
  return (m.elements ||= []);
}
function findIn(list, id) { let hit = null; walkElements(list, (e, parent) => { if (!hit && e.id === id) hit = { el: e, parent }; }); return hit; }

export class Shapes extends Base {
  constructor(ctx, owner) { super(); this.ctx = ctx; this._owner = owner; }
  get _list() { return ownerList(this.ctx, this._owner); }
  get Count() { return this._list.length; }
  Item(i) {
    const list = this._list;
    if (typeof i === 'string' && !/^\d+$/.test(i)) {
      const k = i.toLowerCase();
      const e = list.find((x) => shapeName(x, list).toLowerCase() === k) || list.find((x) => x.id === i);
      if (!e) throw oerr(`Item ${i} not found in the Shapes collection`, 5941);
      return new Shape(this.ctx, this._owner, e.id);
    }
    const n = Math.round(num(i));
    const e = list[n - 1];
    if (!e) throw oerr(`Shapes.Item: integer out of range (${n} is not between 1 and ${list.length})`, 9);
    return new Shape(this.ctx, this._owner, e.id);
  }
  __items() { return this._list.map((e) => new Shape(this.ctx, this._owner, e.id)); }
  get HasTitle() { return tri(this._list.some((e) => e.placeholder === 'title')); }
  get Title() { const e = this._list.find((x) => x.placeholder === 'title'); if (!e) throw oerr('This slide has no title placeholder', -2147188160); return new Shape(this.ctx, this._owner, e.id); }
  get Placeholders() { return new SimpleCollection(this.ctx, () => this._list.filter((e) => e.placeholder).map((e) => new Shape(this.ctx, this._owner, e.id)), 'Placeholders'); }
  AddTitle() {
    if (this._list.some((e) => e.placeholder === 'title')) throw oerr('The slide already has a title', 5);
    const fresh = makeSlide(this.ctx.doc, 'title-only');
    const t = fresh.elements.find((e) => e.placeholder === 'title') || makeElement('text', { placeholder: 'title', name: 'Title', x: 77, y: 36, w: 1126, h: 100 });
    this._list.unshift(t);
    this.ctx.mark();
    return new Shape(this.ctx, this._owner, t.id);
  }
  _add(el) {
    const list = this._list;
    if (!el.name) el.name = autoName(el, list);
    list.push(el);
    this.ctx.mark();
    return new Shape(this.ctx, this._owner, el.id);
  }
  /** AddShape(Type, Left, Top, Width, Height) — Type is an msoAutoShapeType constant. */
  AddShape(type, left, top, width, height) {
    const t = Math.round(num(type ?? 1, 'Type'));
    const prst = SHAPE_TYPES[t];
    if (!prst) throw oerr(`AutoShape type ${t} is not available`, 5);
    const el = makeElement('shape', { shape: prst, x: toPx(num(left ?? 0)), y: toPx(num(top ?? 0)), w: toPx(num(width ?? 72)), h: toPx(num(height ?? 72)), name: `${SHAPE_NAMES[t] || 'Shape'} ${this._list.length + 1}` });
    return this._add(el);
  }
  /** AddTextbox(Orientation, Left, Top, Width, Height). */
  AddTextbox(orientation, left, top, width, height) {
    const el = makeElement('text', { x: toPx(num(left ?? 0)), y: toPx(num(top ?? 0)), w: toPx(num(width ?? 144)), h: toPx(num(height ?? 36)), name: `TextBox ${this._list.length + 1}` });
    if (num(orientation ?? 1) === 5 || num(orientation ?? 1) === 4) el.text.vert = 'vert';
    return this._add(el);
  }
  AddLabel(orientation, left, top, width, height) { return this.AddTextbox(orientation, left, top, width, height); }
  /** AddLine(BeginX, BeginY, EndX, EndY). */
  AddLine(x1, y1, x2, y2) {
    const a = { x: toPx(num(x1)), y: toPx(num(y1)) }, b = { x: toPx(num(x2)), y: toPx(num(y2)) };
    const el = makeElement('line', { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y), flipH: (b.x < a.x) !== (b.y < a.y) && b.x < a.x, flipV: (b.x < a.x) !== (b.y < a.y) && b.x >= a.x, name: `Straight Connector ${this._list.length + 1}` });
    return this._add(el);
  }
  AddConnector(type, x1, y1, x2, y2) {
    const s = this.AddLine(x1, y1, x2, y2);
    const k = { 1: 'straight', 2: 'elbow', 3: 'curved' }[Math.round(num(type ?? 1))] || 'straight';
    if (k !== 'straight') { s._el.connector = { from: null, to: null, kind: k }; this.ctx.mark(); }
    return s;
  }
  /** AddTable(NumRows, NumColumns, Left, Top, Width, Height). */
  AddTable(rows, cols, left, top, width, height) {
    const r = Math.max(1, Math.round(num(rows))), c = Math.max(1, Math.round(num(cols)));
    const w = toPx(num(width ?? c * 72)), h = toPx(num(height ?? r * 28));
    const el = makeElement('table', { ...makeTable(r, c, w, h), x: toPx(num(left ?? 72)), y: toPx(num(top ?? 72)), w, h, name: `Table ${this._list.length + 1}` });
    return this._add(el);
  }
  /** AddPicture(FileName, LinkToFile, SaveWithDocument, Left, Top, Width, Height): FileName is a data: URL
   *  or the name / id of a picture already in the presentation (macros have no file access). */
  AddPicture(fileName, linkToFile, saveWithDocument, left, top, width, height) {
    const f = String(fileName ?? '');
    const d = this.ctx.doc;
    let media = null;
    if (/^data:image\//i.test(f)) media = this.ctx.host.addMedia?.(f);
    else if (d.media[f]) media = f;
    else media = Object.entries(d.media || {}).find(([, m]) => m.name && m.name.toLowerCase() === f.split(/[\\/]/).pop().toLowerCase())?.[0] || null;
    if (!media) throw oerr(`AddPicture: "${f}" — macros cannot read files; pass a data: URL or the name of a picture already in this presentation`, 53);
    const auto = width === undefined || num(width) < 0 || height === undefined || num(height) < 0;
    const el = makeElement('image', { media, x: toPx(num(left ?? 0)), y: toPx(num(top ?? 0)), w: auto ? 320 : toPx(num(width)), h: auto ? 240 : toPx(num(height)), name: `Picture ${this._list.length + 1}` });
    if (auto) el._macroAutoSize = true;   // the editor sets the picture's own size when it applies the macro's changes
    return this._add(el);
  }
  AddMediaObject() { throw oerr('AddMediaObject needs file access, which macros do not have', 5); }
  AddMediaObject2() { return this.AddMediaObject(); }
  AddOLEObject() { throw oerr('OLE objects are not available in macros', 5); }
  /** AddChart2(Style, Type, Left, Top, Width, Height): a column / bar / line / pie chart with sample data. */
  AddChart2(style, type, left, top, width, height) {
    const t = Math.round(num(type ?? 51));
    const kind = t >= 51 && t <= 54 ? 'column' : t >= 57 && t <= 59 ? 'bar' : (t === 4 || (t >= 63 && t <= 66)) ? 'line' : t === 5 || t === 69 ? 'pie' : t === -4120 ? 'doughnut' : t === -4169 ? 'scatter' : t === 1 || t === 76 ? 'area' : 'column';
    const el = makeElement('chart', { x: toPx(num(left ?? 72)), y: toPx(num(top ?? 72)), w: toPx(num(width ?? 480)), h: toPx(num(height ?? 300)), chart: { kind, categories: ['Category 1', 'Category 2', 'Category 3', 'Category 4'], series: [{ name: 'Series 1', values: [4.3, 2.5, 3.5, 4.5] }, { name: 'Series 2', values: [2.4, 4.4, 1.8, 2.8] }], title: 'Chart Title', legend: 'bottom', labels: false, stacked: false, gridlines: true }, name: `Chart ${this._list.length + 1}` });
    return this._add(el);
  }
  AddChart(type, left, top, width, height) { return this.AddChart2(-1, type, left, top, width, height); }
  Range(...idx) {
    const flat = idx.length === 1 && idx[0]?.data ? idx[0].data : idx.length === 1 && Array.isArray(idx[0]) ? idx[0] : idx;
    const items = flat.length ? flat.map((i) => this.Item(i)) : this.__items();
    return new ShapeRange(this.ctx, this._owner, items.map((s) => s._elId));
  }
  SelectAll() { this.ctx.host.select?.(this._owner.id, this._list.map((e) => e.id)); }
}
sig(Shapes, 'AddShape', ['Type', 'Left', 'Top', 'Width', 'Height']);
sig(Shapes, 'AddTextbox', ['Orientation', 'Left', 'Top', 'Width', 'Height']);
sig(Shapes, 'AddLabel', ['Orientation', 'Left', 'Top', 'Width', 'Height']);
sig(Shapes, 'AddLine', ['BeginX', 'BeginY', 'EndX', 'EndY']);
sig(Shapes, 'AddConnector', ['Type', 'BeginX', 'BeginY', 'EndX', 'EndY']);
sig(Shapes, 'AddTable', ['NumRows', 'NumColumns', 'Left', 'Top', 'Width', 'Height']);
sig(Shapes, 'AddPicture', ['FileName', 'LinkToFile', 'SaveWithDocument', 'Left', 'Top', 'Width', 'Height']);
sig(Shapes, 'AddChart2', ['Style', 'Type', 'Left', 'Top', 'Width', 'Height']);
Shapes.prototype.__default = 'Item';
Shapes.prototype.__typeName = 'Shapes';

function shapeName(e, list) { return e.name || autoName(e, list); }
function autoName(e, list) {
  const base = e.placeholder === 'title' ? 'Title' : e.type === 'text' ? 'TextBox' : e.type === 'image' ? 'Picture' : e.type === 'line' ? 'Straight Connector' : e.type === 'table' ? 'Table' : e.type === 'chart' ? 'Chart' : e.type === 'group' ? 'Group' : 'Shape';
  return `${base} ${list.indexOf(e) + 1}`;
}
function msoType(e) {
  if (e.placeholder) return 14;
  switch (e.type) {
    case 'shape': return 1; case 'text': return 17; case 'line': return 9; case 'image': return 13; case 'table': return 19; case 'chart': return 3;
    case 'group': return e.diagram ? 24 : 6; case 'media': return 16; case 'freeform': return 5; case 'icon': return 28; case 'ink': return 22; default: return 1;
  }
}

export class Shape extends Base {
  constructor(ctx, owner, elId) { super(); this.ctx = ctx; this._owner = owner; this._elId = elId; }
  get _el() {
    const hit = findIn(ownerList(this.ctx, this._owner), this._elId);
    if (!hit) throw oerr('The shape was deleted', -2147188160);
    return hit.el;
  }
  get _hit() { return findIn(ownerList(this.ctx, this._owner), this._elId); }
  get Parent() { return this._owner.kind === 'slide' ? new Slide(this.ctx, this._owner.id) : this.ctx.app.ActivePresentation.SlideMaster; }
  get Name() { return shapeName(this._el, ownerList(this.ctx, this._owner)); }
  set Name(v) { this._el.name = String(v); this.ctx.mark(); }
  get Id() { return this.ctx.numId(this._elId); }
  get Type() { return msoType(this._el); }
  get AutoShapeType() { const e = this._el; return e.type === 'shape' ? (PRESET_TO_TYPE[e.shape] || 1) : e.type === 'text' ? 1 : -2; }
  set AutoShapeType(v) { const e = this._el; const p = SHAPE_TYPES[Math.round(num(v))]; if (!p) throw oerr('Unknown AutoShape type', 5); if (e.type !== 'shape') throw oerr('Only AutoShapes have an AutoShapeType', 5); e.shape = p; e.adj = null; this.ctx.mark(); }
  get Left() { return toPt(this._el.x); }
  set Left(v) { this._el.x = toPx(num(v, 'Left')); this.ctx.mark(); }
  get Top() { return toPt(this._el.y); }
  set Top(v) { this._el.y = toPx(num(v, 'Top')); this.ctx.mark(); }
  get Width() { return toPt(this._el.w); }
  set Width(v) { const e = this._el; const w = Math.max(0, toPx(num(v, 'Width'))); if (e.lockAspect && e.w) e.h = e.h * (w / e.w); e.w = w; this.ctx.mark(); }
  get Height() { return toPt(this._el.h); }
  set Height(v) { const e = this._el; const h = Math.max(0, toPx(num(v, 'Height'))); if (e.lockAspect && e.h) e.w = e.w * (h / e.h); e.h = h; this.ctx.mark(); }
  get Rotation() { return this._el.rot || 0; }
  set Rotation(v) { this._el.rot = ((num(v) % 360) + 360) % 360; this.ctx.mark(); }
  get Visible() { return tri(!this._el.hidden); }
  set Visible(v) { this._el.hidden = !truthy(v); this.ctx.mark(); }
  get HorizontalFlip() { return tri(this._el.flipH); }
  get VerticalFlip() { return tri(this._el.flipV); }
  get LockAspectRatio() { return tri(this._el.lockAspect); }
  set LockAspectRatio(v) { this._el.lockAspect = truthy(v); this.ctx.mark(); }
  get AlternativeText() { return this._el.alt?.text || ''; }
  set AlternativeText(v) { const e = this._el; e.alt = { ...(e.alt || {}), text: String(v) }; this.ctx.mark(); }
  get Title() { return this._el.alt?.title || ''; }
  set Title(v) { const e = this._el; e.alt = { ...(e.alt || {}), title: String(v) }; this.ctx.mark(); }
  get ZOrderPosition() { return ownerList(this.ctx, this._owner).findIndex((e) => e.id === this._elId) + 1; }
  get IsPlaceholder() { return tri(!!this._el.placeholder); }
  get PlaceholderFormat() { const e = this._el; if (!e.placeholder) throw oerr('This shape is not a placeholder', -2147188160); return { Type: e.placeholder === 'title' && e.phType === 'ctrTitle' ? 3 : PH_TYPE[e.placeholder] || PH_TYPE[e.phType] || 7, __typeName: 'PlaceholderFormat' }; }
  get HasTextFrame() { const e = this._el; return tri(!!e.text && e.type !== 'table'); }
  get TextFrame() {
    const e = this._el;
    if (!e.text || e.type === 'table') throw oerr("This shape has no text frame (check HasTextFrame first)", 438);
    const ctx = this.ctx, self = this;
    return new TextFrame(ctx, { get: () => self._el.text, set: (tb) => { self._el.text = tb; ctx.mark(); }, el: () => self._el });
  }
  get TextFrame2() { return this.TextFrame; }
  get Fill() { const self = this; return new FillFormat(this.ctx, [() => ({ get: () => self._el.fill || { type: 'none' }, set: (f) => { self._el.fill = f; } })]); }
  get Line() { return new LineFormat(this.ctx, [() => this._el]); }
  get Shadow() {
    const self = this, ctx = this.ctx;
    return { __typeName: 'ShadowFormat', get Visible() { return tri(!!self._el.shadow); }, set Visible(v) { if (truthy(v)) self._el.shadow ||= { color: '#00000080', blur: 8, dx: 4, dy: 4 }; else delete self._el.shadow; ctx.mark(); } };
  }
  get HasTable() { return tri(this._el.type === 'table'); }
  get Table() { const e = this._el; if (e.type !== 'table') throw oerr('This shape is not a table', -2147188160); return new Table(this.ctx, this); }
  get HasChart() { return tri(this._el.type === 'chart'); }
  get HasDiagram() { return tri(!!this._el.diagram); }
  get Tags() { return new Tags(this.ctx, () => (this._el.tags ||= {})); }
  get GroupItems() { const e = this._el; if (e.type !== 'group') throw oerr('This shape is not a group', -2147188160); return new SimpleCollection(this.ctx, () => (this._el.children || []).map((c) => new Shape(this.ctx, this._owner, c.id)), 'GroupShapes'); }
  get ParentGroup() { const h = this._hit; if (!h?.parent) throw oerr('This shape is not in a group', -2147188160); return new Shape(this.ctx, this._owner, h.parent.id); }
  /** ActionSettings(ppMouseClick | ppMouseOver). */
  ActionSettings(which) { return new ActionSetting(this.ctx, this, Math.round(num(which ?? 1)) === 2 ? 'hover' : 'click'); }
  Delete() {
    const list = ownerList(this.ctx, this._owner);
    const h = findIn(list, this._elId);
    if (!h) throw oerr('The shape was deleted', -2147188160);
    const arr = h.parent ? h.parent.children : list;
    arr.splice(arr.indexOf(h.el), 1);
    this.ctx.mark();
  }
  Duplicate() {
    const list = ownerList(this.ctx, this._owner);
    const e = this._el;
    const c = deepClone(e);
    walkElements([c], (x) => { x.id = uid('e'); });
    c.x += 12; c.y += 12;
    if (c.name) c.name = `${c.name.replace(/ \d+$/, '')} ${list.length + 1}`;
    list.push(c);
    this.ctx.mark();
    return new ShapeRange(this.ctx, this._owner, [c.id]);
  }
  /** ZOrder(msoBringToFront | msoSendToBack | msoBringForward | msoSendBackward). */
  ZOrder(cmd) {
    const list = ownerList(this.ctx, this._owner);
    const i = list.findIndex((x) => x.id === this._elId);
    if (i < 0) throw oerr('Grouped shapes keep their order inside the group', 5);
    const [e] = list.splice(i, 1);
    const c = Math.round(num(cmd));
    const at = c === 0 ? list.length : c === 1 ? 0 : c === 2 ? Math.min(list.length, i + 1) : Math.max(0, i - 1);
    list.splice(at, 0, e);
    this.ctx.mark();
  }
  Flip(cmd) { const e = this._el; if (Math.round(num(cmd)) === 0) e.flipH = !e.flipH; else e.flipV = !e.flipV; this.ctx.mark(); }
  IncrementLeft(v) { this._el.x += toPx(num(v)); this.ctx.mark(); }
  IncrementTop(v) { this._el.y += toPx(num(v)); this.ctx.mark(); }
  IncrementRotation(v) { const e = this._el; e.rot = (((e.rot || 0) + num(v)) % 360 + 360) % 360; this.ctx.mark(); }
  ScaleWidth(f) { this._el.w *= num(f); this.ctx.mark(); }
  ScaleHeight(f) { this._el.h *= num(f); this.ctx.mark(); }
  Select(replace) { this.ctx.host.select?.(this._owner.id, [this._elId], replace === undefined ? true : truthy(replace)); }
  Ungroup() {
    const list = ownerList(this.ctx, this._owner);
    const i = list.findIndex((x) => x.id === this._elId);
    const e = list[i];
    if (!e || e.type !== 'group') throw oerr('This shape is not a group', 5);
    list.splice(i, 1, ...(e.children || []));
    this.ctx.mark();
    return new ShapeRange(this.ctx, this._owner, (e.children || []).map((c) => c.id));
  }
  Copy() { throw oerr('The clipboard is not available in macros', 5); }
  Cut() { return this.Copy(); }
  PickUp() { this.ctx._picked = deepClone({ fill: this._el.fill, line: this._el.line, shadow: this._el.shadow }); }
  Apply() { const p = this.ctx._picked; if (!p) return; const e = this._el; if (p.fill) e.fill = deepClone(p.fill); if (p.line) e.line = deepClone(p.line); if (p.shadow) e.shadow = deepClone(p.shadow); this.ctx.mark(); }
}
sig(Shape, 'ZOrder', ['ZOrderCmd']);
Shape.prototype.__typeName = 'Shape';

class ShapeRange extends Base {
  constructor(ctx, owner, ids) { super(); this.ctx = ctx; this._owner = owner; this._ids = ids; }
  get Count() { return this._ids.length; }
  Item(i) { if (typeof i === 'string' && !/^\d+$/.test(i)) { const s = this.__items().find((x) => x.Name.toLowerCase() === i.toLowerCase()); if (!s) throw oerr(`Item ${i} not found`, 5941); return s; } const id = this._ids[Math.round(num(i)) - 1]; if (!id) throw oerr('Index out of range', 9); return new Shape(this.ctx, this._owner, id); }
  __items() { return this._ids.map((id) => new Shape(this.ctx, this._owner, id)); }
  _first() { if (!this._ids.length) throw oerr('The range is empty', 5); return this.Item(1); }
  get Name() { return this._first().Name; }
  set Name(v) { this._first().Name = v; }
  get Id() { return this._first().Id; }
  get Type() { return this._first().Type; }
  get Left() { return this._first().Left; }
  set Left(v) { for (const s of this.__items()) s.Left = v; }
  get Top() { return this._first().Top; }
  set Top(v) { for (const s of this.__items()) s.Top = v; }
  get Width() { return this._first().Width; }
  set Width(v) { for (const s of this.__items()) s.Width = v; }
  get Height() { return this._first().Height; }
  set Height(v) { for (const s of this.__items()) s.Height = v; }
  get Rotation() { return this._first().Rotation; }
  set Rotation(v) { for (const s of this.__items()) s.Rotation = v; }
  get Visible() { return this._first().Visible; }
  set Visible(v) { for (const s of this.__items()) s.Visible = v; }
  get HasTextFrame() { return this._first().HasTextFrame; }
  get TextFrame() { return this._first().TextFrame; }
  get TextFrame2() { return this._first().TextFrame; }
  get Fill() { const items = this.__items(); return new FillFormat(this.ctx, items.map((s) => () => ({ get: () => s._el.fill || { type: 'none' }, set: (f) => { s._el.fill = f; } }))); }
  get Line() { const items = this.__items(); return new LineFormat(this.ctx, items.map((s) => () => s._el)); }
  get HasTable() { return this._first().HasTable; }
  get Table() { return this._first().Table; }
  ActionSettings(w) { return this._first().ActionSettings(w); }
  Delete() { for (const s of this.__items()) s.Delete(); }
  Duplicate() { return new ShapeRange(this.ctx, this._owner, this.__items().map((s) => s.Duplicate()._ids[0])); }
  ZOrder(c) { for (const s of this.__items()) s.ZOrder(c); }
  IncrementLeft(v) { for (const s of this.__items()) s.IncrementLeft(v); }
  IncrementTop(v) { for (const s of this.__items()) s.IncrementTop(v); }
  IncrementRotation(v) { for (const s of this.__items()) s.IncrementRotation(v); }
  Select() { this.ctx.host.select?.(this._owner.id, this._ids.slice(), true); }
  /** Align(msoAlignLefts …, RelativeTo: msoTrue = the slide). */
  Align(cmd, relativeTo) {
    const els = this.__items().map((s) => s._el);
    if (!els.length) return;
    const slide = truthy(relativeTo) || els.length === 1;
    const d = this.ctx.doc;
    const box = slide ? { l: 0, t: 0, r: d.size.w, b: d.size.h } : { l: Math.min(...els.map((e) => e.x)), t: Math.min(...els.map((e) => e.y)), r: Math.max(...els.map((e) => e.x + e.w)), b: Math.max(...els.map((e) => e.y + e.h)) };
    const c = Math.round(num(cmd));
    for (const e of els) {
      if (c === 0) e.x = box.l; else if (c === 1) e.x = (box.l + box.r - e.w) / 2; else if (c === 2) e.x = box.r - e.w;
      else if (c === 3) e.y = box.t; else if (c === 4) e.y = (box.t + box.b - e.h) / 2; else if (c === 5) e.y = box.b - e.h;
    }
    this.ctx.mark();
  }
  /** Distribute(msoDistributeHorizontally | msoDistributeVertically, RelativeTo). */
  Distribute(cmd, relativeTo) {
    const els = this.__items().map((s) => s._el);
    if (els.length < 2) return;
    const h = Math.round(num(cmd)) === 0;
    const k = h ? 'x' : 'y', sz = h ? 'w' : 'h';
    els.sort((a, b) => a[k] - b[k]);
    const d = this.ctx.doc;
    const lo = truthy(relativeTo) ? 0 : els[0][k];
    const hi = truthy(relativeTo) ? (h ? d.size.w : d.size.h) : els[els.length - 1][k] + els[els.length - 1][sz];
    const total = els.reduce((a, e) => a + e[sz], 0);
    const gap = (hi - lo - total) / (els.length - 1);
    let p = lo;
    for (const e of els) { e[k] = p; p += e[sz] + gap; }
    this.ctx.mark();
  }
  /** Group → the new group shape. */
  Group() {
    const list = ownerList(this.ctx, this._owner);
    const els = this._ids.map((id) => list.find((e) => e.id === id)).filter(Boolean);
    if (els.length < 2) throw oerr('Select at least two shapes to group', 5);
    const at = Math.max(...els.map((e) => list.indexOf(e)));
    const g = makeElement('group', { x: Math.min(...els.map((e) => e.x)), y: Math.min(...els.map((e) => e.y)), children: els, name: `Group ${list.length + 1}` });
    g.w = Math.max(...els.map((e) => e.x + e.w)) - g.x;
    g.h = Math.max(...els.map((e) => e.y + e.h)) - g.y;
    for (const e of els) list.splice(list.indexOf(e), 1);
    list.splice(Math.min(at, list.length), 0, g);
    this.ctx.mark();
    return new Shape(this.ctx, this._owner, g.id);
  }
}
sig(ShapeRange, 'Align', ['AlignCmd', 'RelativeTo']);
sig(ShapeRange, 'Distribute', ['DistributeCmd', 'RelativeTo']);
ShapeRange.prototype.__default = 'Item';
ShapeRange.prototype.__typeName = 'ShapeRange';

class ActionSetting extends Base {
  constructor(ctx, shape, which) { super(); this.ctx = ctx; this._shape = shape; this._which = which; }
  get _a() { const e = this._shape._el; return e.actions?.[this._which] || (this._which === 'click' && e.link ? e.link : null) || { kind: 'none' }; }
  _set(a) { const e = this._shape._el; delete e.link; e.actions = { click: e.actions?.click || null, hover: e.actions?.hover || null, [this._which]: a.kind === 'none' && !a.sound ? null : a }; this.ctx.mark(); }
  get Action() { return ACTION_OF[this._a.kind] ?? (this._a.kind === 'slide' ? 7 : 0); }
  set Action(v) { const k = ACTIONS[Math.round(num(v))]; if (!k) throw oerr('Unknown action', 5); const a = { ...this._a, kind: k }; if (k !== 'macro') delete a.macro; this._set(a); }
  /** The macro run by ppActionRunMacro ("Module1.Name" or "Name"). */
  get Run() { return this._a.kind === 'macro' ? this._a.macro || '' : ''; }
  set Run(v) { this._set({ ...this._a, kind: 'macro', macro: String(v) }); }
  get Hyperlink() {
    const self = this;
    return {
      __typeName: 'Hyperlink',
      get Address() { return self._a.kind === 'url' ? self._a.url || '' : ''; },
      set Address(v) { self._set({ ...self._a, kind: 'url', url: String(v) }); },
      get SubAddress() { const a = self._a; if (a.kind !== 'slide') return ''; const i = self.ctx.doc.slides.findIndex((s) => s.id === a.slide); return i >= 0 ? `${self.ctx.slideNum(a.slide)},${i + 1},` : ''; },
      set SubAddress(v) { const n = Number(String(v).split(',')[1] || String(v).split(',')[0]); const s = self.ctx.doc.slides[n - 1]; if (s) self._set({ ...self._a, kind: 'slide', slide: s.id }); },
      get ScreenTip() { return self._a.tip || ''; },
      set ScreenTip(v) { self._set({ ...self._a, tip: String(v) }); },
    };
  }
  get SlideShowName() { const a = this._a; return a.kind === 'customShow' ? (this.ctx.doc.customShows || []).find((c) => c.id === a.show)?.name || '' : ''; }
  get ShowAndReturn() { return tri(this._a.returnAfter !== false); }
  get AnimateAction() { return tri(!!this._a.highlight); }
  set AnimateAction(v) { this._set({ ...this._a, highlight: truthy(v) }); }
}
ActionSetting.prototype.__typeName = 'ActionSetting';

// ───────────── Table ─────────────
class Table extends Base {
  constructor(ctx, shape) { super(); this.ctx = ctx; this._shape = shape; }
  get _t() { return this._shape._el; }
  get Rows() {
    const self = this;
    return { __typeName: 'Rows', get Count() { return self._t.rows.length; }, Add: (before) => self._addRow(before), Item: (i) => ({ Height: toPt(self._t.rows[Math.round(num(i)) - 1].h), Delete: () => { self._t.rows.splice(Math.round(num(i)) - 1, 1); self.ctx.mark(); } }), __default: 'Item' };
  }
  get Columns() {
    const self = this;
    return { __typeName: 'Columns', get Count() { return self._t.cols.length; }, Add: (before) => self._addCol(before), Item: (i) => { const k = Math.round(num(i)) - 1; return { get Width() { return toPt(self._t.cols[k]); }, set Width(v) { self._t.cols[k] = toPx(num(v)); self._t.w = self._t.cols.reduce((a, b) => a + b, 0); self.ctx.mark(); }, Delete: () => { self._t.cols.splice(k, 1); for (const r of self._t.rows) r.cells.splice(k, 1); self.ctx.mark(); } }; }, __default: 'Item' };
  }
  _addRow(before) {
    const t = this._t;
    const at = before === undefined ? t.rows.length : Math.round(num(before)) - 1;
    const src = t.rows[Math.max(0, Math.min(t.rows.length - 1, at - 1))] || t.rows[0];
    const row = deepClone(src);
    for (const c of row.cells) { c.text = textBody([paragraph('', c.text?.paragraphs?.[0] ? { align: c.text.paragraphs[0].align } : {}, c.text?.paragraphs?.[0]?.runs?.[0] ? { ...c.text.paragraphs[0].runs[0], text: '' } : {})], { ...(c.text || {}), paragraphs: undefined }); c.rowSpan = 1; c.merged = false; }
    t.rows.splice(at, 0, row);
    t.h += row.h;
    this.ctx.mark();
  }
  _addCol(before) {
    const t = this._t;
    const at = before === undefined ? t.cols.length : Math.round(num(before)) - 1;
    const w = t.cols[Math.max(0, at - 1)] || 96;
    t.cols.splice(at, 0, w);
    for (const r of t.rows) { const src = r.cells[Math.max(0, at - 1)] || r.cells[0]; const c = deepClone(src); c.text = textBody([paragraph('')], { vAlign: 'middle', inset: { l: 8, t: 4, r: 8, b: 4 } }); c.colSpan = 1; c.merged = false; r.cells.splice(at, 0, c); }
    t.w += w;
    this.ctx.mark();
  }
  /** Cell(Row, Column). */
  Cell(r, c) {
    const t = this._t, ri = Math.round(num(r)) - 1, ci = Math.round(num(c)) - 1;
    if (!t.rows[ri] || !t.rows[ri].cells[ci]) throw oerr('The cell is outside the table', 9);
    const ctx = this.ctx, shape = this._shape;
    const cell = () => shape._el.rows[ri].cells[ci];
    const pseudo = {
      __typeName: 'Shape',
      get HasTextFrame() { return -1; },
      get TextFrame() { return new TextFrame(ctx, { get: () => cell().text, set: (tb) => { cell().text = tb; ctx.mark(); }, el: null }); },
      get TextFrame2() { return this.TextFrame; },
      get Fill() { return new FillFormat(ctx, [() => ({ get: () => cell().fill || { type: 'none' }, set: (f) => { cell().fill = f; } })]); },
    };
    return { __typeName: 'Cell', Shape: pseudo, get Selected() { return 0; } };
  }
}
sig(Table, 'Cell', ['Row', 'Column']);
Table.prototype.__typeName = 'Table';

// ───────────── fill / line / colour ─────────────
/** A colour slot: get() → model colour, set(model colour). */
class ColorFormat extends Base {
  constructor(ctx, slots) { super(); this.ctx = ctx; this._slots = slots; }
  get RGB() { const c = this._slots[0]?.get(); return hexToRgbLong(this.ctx.color(c)); }
  set RGB(v) { const hex = rgbLongToHex(v); for (const s of this._slots) s.set(keepAlpha(s.get(), hex)); this.ctx.mark(); }
  get ObjectThemeColor() { const c = String(this._slots[0]?.get() || ''); const m = /^theme:(\w+)/.exec(c); return m ? THEME_COLOR_OF[m[1]] || 0 : 0; }
  set ObjectThemeColor(v) { const n = THEME_COLOR[Math.round(num(v))]; if (!n) throw oerr('Unknown theme colour', 5); for (const s of this._slots) s.set(`theme:${n}`); this.ctx.mark(); }
  get SchemeColor() { return this.ObjectThemeColor; }
  get Type() { return String(this._slots[0]?.get() || '').startsWith('theme:') ? 2 : 1; }
  get TintAndShade() { return 0; }
  set TintAndShade(v) {
    const t = num(v);
    for (const s of this._slots) {
      const base = String(s.get() || '#000000').split(';')[0];
      s.set(t === 0 ? base : t > 0 ? `${base};lumMod=${1 - t};lumOff=${t}` : `${base};lumMod=${1 + t}`);
    }
    this.ctx.mark();
  }
}
ColorFormat.prototype.__default = 'RGB';
ColorFormat.prototype.__typeName = 'ColorFormat';
function keepAlpha(old, hex) { const m = /;alpha=([\d.]+)/.exec(String(old || '')); return m ? `${hex};alpha=${m[1]}` : hex; }

/** hosts: list of () => { get(): Fill, set(Fill) }. */
class FillFormat extends Base {
  constructor(ctx, hosts) { super(); this.ctx = ctx; this._hosts = hosts; }
  _each(fn) { for (const h of this._hosts) { const x = h(); fn(x.get(), (f) => x.set(f)); } this.ctx.mark(); }
  get _f() { return this._hosts[0]?.().get() || { type: 'none' }; }
  get Visible() { return tri(this._f.type !== 'none'); }
  set Visible(v) { this._each((f, set) => { if (truthy(v)) { if (f.type === 'none') set({ type: 'solid', color: f._color || 'theme:accent1' }); } else set({ type: 'none', _color: f.color }); }); }
  get Type() { return { none: 0, solid: 1, pattern: 2, gradient: 3, texture: 4, image: 6 }[this._f.type] ?? 1; }
  get ForeColor() {
    const self = this;
    return new ColorFormat(this.ctx, this._hosts.map((h) => ({
      get: () => { const f = h().get(); return f.type === 'gradient' ? f.stops?.[0]?.color : f.type === 'pattern' ? f.fg : f.color || '#ffffff'; },
      set: (c) => { const x = h(); const f = x.get(); if (f.type === 'gradient' && f.stops?.length) { f.stops[0].color = c; x.set(f); } else if (f.type === 'pattern') { f.fg = c; x.set(f); } else x.set({ type: 'solid', color: c }); self.ctx.mark(); },
    })));
  }
  get BackColor() {
    return new ColorFormat(this.ctx, this._hosts.map((h) => ({
      get: () => { const f = h().get(); return f.type === 'gradient' ? f.stops?.[f.stops.length - 1]?.color : f.type === 'pattern' ? f.bg : '#ffffff'; },
      set: (c) => { const x = h(); const f = x.get(); if (f.type === 'gradient' && f.stops?.length) { f.stops[f.stops.length - 1].color = c; x.set(f); } else if (f.type === 'pattern') { f.bg = c; x.set(f); } else x.set({ type: 'gradient', kind: 'linear', angle: 90, stops: [{ pos: 0, color: f.color || '#ffffff' }, { pos: 1, color: c }] }); },
    })));
  }
  /** 0 (opaque) … 1 (clear). */
  get Transparency() { const c = String(this._f.color || ''); const m = /;alpha=([\d.]+)/.exec(c); return m ? Math.round((1 - Number(m[1])) * 100) / 100 : 0; }
  set Transparency(v) { const t = Math.max(0, Math.min(1, num(v))); this._each((f, set) => { if (f.type === 'solid') set({ ...f, color: `${String(f.color || '#000000').replace(/;alpha=[\d.]+/, '')}${t > 0 ? `;alpha=${Math.round((1 - t) * 1000) / 1000}` : ''}` }); }); }
  Solid() { this._each((f, set) => set({ type: 'solid', color: f.color || f.stops?.[0]?.color || 'theme:accent1' })); }
  Background() { this._each((f, set) => set({ type: 'none' })); }
  /** TwoColorGradient(Style, Variant): ForeColor → BackColor. */
  TwoColorGradient(style, variant) {
    const ang = Math.round(num(style ?? 1)) === 2 ? 0 : 90;
    this._each((f, set) => set({ type: 'gradient', kind: 'linear', angle: ang, stops: [{ pos: 0, color: f.color || f.stops?.[0]?.color || 'theme:accent1' }, { pos: 1, color: f.stops?.[1]?.color || '#ffffff' }] }));
  }
  OneColorGradient(style, variant, degree) { this.TwoColorGradient(style, variant); }
  PresetGradient() { this.TwoColorGradient(1, 1); }
  UserPicture(name) { throw oerr('UserPicture needs file access; insert the picture with Shapes.AddPicture and a data: URL', 5); }
}
FillFormat.prototype.__typeName = 'FillFormat';

/** els: list of () => element (with .line). */
class LineFormat extends Base {
  constructor(ctx, els) { super(); this.ctx = ctx; this._els = els; }
  _each(fn) { for (const g of this._els) { const e = g(); e.line ||= { color: 'theme:text', width: 0, dash: 'solid', head: 'none', tail: 'none' }; fn(e.line); } this.ctx.mark(); }
  get _l() { return this._els[0]?.().line || { width: 0 }; }
  get Visible() { return tri((this._l.width || 0) > 0); }
  set Visible(v) { this._each((l) => { if (truthy(v)) { if (!(l.width > 0)) l.width = l._width || 1.33; } else { if (l.width > 0) l._width = l.width; l.width = 0; } }); }
  /** Weight in points. */
  get Weight() { return toPt(this._l.width || 0); }
  set Weight(v) { this._each((l) => { l.width = toPx(num(v)); }); }
  get ForeColor() { return new ColorFormat(this.ctx, this._els.map((g) => ({ get: () => g().line?.color || '#000000', set: (c) => { const e = g(); e.line ||= { width: 1.33, dash: 'solid' }; e.line.color = c; if (!(e.line.width > 0)) e.line.width = 1.33; } }))); }
  get DashStyle() { return DASH_OF[this._l.dash] || 1; }
  set DashStyle(v) { this._each((l) => { l.dash = DASH[Math.round(num(v))] || 'solid'; }); }
  get BeginArrowheadStyle() { return ARROW_OF[this._l.head] || 1; }
  set BeginArrowheadStyle(v) { this._each((l) => { l.head = ARROW[Math.round(num(v))] || 'none'; }); }
  get EndArrowheadStyle() { return ARROW_OF[this._l.tail] || 1; }
  set EndArrowheadStyle(v) { this._each((l) => { l.tail = ARROW[Math.round(num(v))] || 'none'; }); }
  get Transparency() { return 0; }
}
LineFormat.prototype.__typeName = 'LineFormat';

// ───────────── text ─────────────
/** host: { get(): TextBody, set(TextBody), el?: () => element }. */
class TextFrame extends Base {
  constructor(ctx, host) { super(); this.ctx = ctx; this._host = host; }
  get _tb() { return this._host.get() || textBody([paragraph('')]); }
  _save(fn) { const tb = this._tb; fn(tb); this._host.set(tb); }
  get HasText() { return tri(textOf(this._tb).length > 0); }
  get TextRange() { return new TextRange(this.ctx, this._host, 0, null); }
  get WordWrap() { return tri(this._tb.wrap !== false); }
  set WordWrap(v) { this._save((tb) => { tb.wrap = truthy(v); }); }
  get AutoSize() { return { none: 0, resize: 1, shrink: 2 }[this._tb.autofit] ?? 0; }
  set AutoSize(v) { this._save((tb) => { tb.autofit = ['none', 'resize', 'shrink'][Math.round(num(v))] || 'none'; }); }
  get VerticalAnchor() { return { top: 1, middle: 3, bottom: 4 }[this._tb.vAlign] || 1; }
  set VerticalAnchor(v) { this._save((tb) => { tb.vAlign = { 1: 'top', 2: 'top', 3: 'middle', 4: 'bottom', 5: 'bottom' }[Math.round(num(v))] || 'top'; }); }
  get Orientation() { return this._tb.vert ? 5 : 1; }
  set Orientation(v) { this._save((tb) => { if (num(v) === 1) delete tb.vert; else tb.vert = 'vert'; }); }
  get MarginLeft() { return toPt(this._tb.inset?.l ?? 10); }
  set MarginLeft(v) { this._save((tb) => { tb.inset = { ...(tb.inset || {}), l: toPx(num(v)) }; }); }
  get MarginRight() { return toPt(this._tb.inset?.r ?? 10); }
  set MarginRight(v) { this._save((tb) => { tb.inset = { ...(tb.inset || {}), r: toPx(num(v)) }; }); }
  get MarginTop() { return toPt(this._tb.inset?.t ?? 6); }
  set MarginTop(v) { this._save((tb) => { tb.inset = { ...(tb.inset || {}), t: toPx(num(v)) }; }); }
  get MarginBottom() { return toPt(this._tb.inset?.b ?? 6); }
  set MarginBottom(v) { this._save((tb) => { tb.inset = { ...(tb.inset || {}), b: toPx(num(v)) }; }); }
  get Column() { const self = this; return { get Number() { return self._tb.columns || 1; }, set Number(v) { self._save((tb) => { tb.columns = Math.max(1, Math.round(num(v))); }); }, __typeName: 'TextColumn2' }; }
  DeleteText() { this.TextRange.Delete(); }
}
TextFrame.prototype.__typeName = 'TextFrame';

/** The text of a body as the object model shows it: '\r' between paragraphs, '\v' for line breaks. */
function textOf(tb) { return (tb?.paragraphs || []).map((p) => (p.runs || []).map((r) => String(r.text ?? '').replace(/\n/g, '\v')).join('')).join('\r'); }

/** Character map: [{ p, r, o }] for every character of textOf(tb) (paragraph marks: r = -1). */
function charMap(tb) {
  const out = [];
  tb.paragraphs.forEach((p, pi) => {
    (p.runs || []).forEach((r, ri) => { for (let o = 0; o < String(r.text ?? '').length; o++) out.push({ p: pi, r: ri, o }); });
    if (pi < tb.paragraphs.length - 1) out.push({ p: pi, r: -1, o: 0 });
  });
  return out;
}

/** Splits runs so [start, end) is made of whole runs; returns the runs in the range. */
function isolateRuns(tb, start, end) {
  // split at end first so earlier offsets stay valid
  for (const at of [end, start]) {
    let pos = 0;
    for (const p of tb.paragraphs) {
      for (let ri = 0; ri < p.runs.length; ri++) {
        const r = p.runs[ri];
        const len = String(r.text ?? '').length;
        if (at > pos && at < pos + len) {
          const k = at - pos;
          const a = { ...r, text: r.text.slice(0, k) }, b = { ...r, text: r.text.slice(k) };
          p.runs.splice(ri, 1, a, b);
          break;
        }
        pos += len;
      }
      pos += 1;   // paragraph mark
    }
  }
  const out = [];
  let pos = 0;
  for (const p of tb.paragraphs) {
    for (const r of p.runs) {
      const len = String(r.text ?? '').length;
      if (pos >= start && pos + len <= end && (len > 0 || (start === end && pos === start))) out.push(r);
      pos += len;
    }
    pos += 1;
  }
  // an empty range in an empty paragraph: its (empty) run
  if (!out.length && start === end) { let q = 0; for (const p of tb.paragraphs) { const L = p.runs.reduce((a, r) => a + String(r.text ?? '').length, 0); if (start >= q && start <= q + L) { out.push(p.runs[p.runs.length - 1]); break; } q += L + 1; } }
  return out;
}

class TextRange extends Base {
  /** length null = to the end (the whole text of a frame). */
  constructor(ctx, host, start, length) { super(); this.ctx = ctx; this._host = host; this._start = start; this._len = length; }
  get _tb() { const tb = this._host.get(); if (!tb.paragraphs?.length) tb.paragraphs = [paragraph('')]; for (const p of tb.paragraphs) if (!p.runs?.length) p.runs = [{ text: '' }]; return tb; }
  _range() { const all = textOf(this._tb).length; const s = Math.min(this._start, all); const l = this._len === null ? all - s : Math.max(0, Math.min(this._len, all - s)); return [s, s + l]; }
  _save(fn) { const tb = this._tb; const r = fn(tb); this._host.set(tb); return r; }
  get Text() { const [a, b] = this._range(); return textOf(this._tb).slice(a, b); }
  set Text(v) { this._replace(String(v ?? '')); }
  get Length() { const [a, b] = this._range(); return b - a; }
  get Start() { return this._range()[0] + 1; }
  get Count() { return 1; }
  get Font() { return new Font(this); }
  get ParagraphFormat() { return new ParagraphFormat(this); }
  get IndentLevel() { return (this._paras()[0]?.level || 0) + 1; }
  set IndentLevel(v) { const lv = Math.max(0, Math.min(8, Math.round(num(v)) - 1)); this._save(() => { for (const p of this._paras()) p.level = lv; }); this.ctx.mark(); }
  get BoundLeft() { return this._host.el ? toPt(this._host.el().x) : 0; }
  get BoundTop() { return this._host.el ? toPt(this._host.el().y) : 0; }
  get ActionSettings() { return (w) => ({ Hyperlink: { set Address(v) { /* runs keep links via the shape action */ } } }); }
  /** Paragraphs of the range (model objects). */
  _paras() {
    const tb = this._tb; const [a, b] = this._range(); const map = charMap(tb);
    const first = map[a]?.p ?? (a >= map.length ? tb.paragraphs.length - 1 : 0);
    const last = b > a ? (map[b - 1]?.p ?? tb.paragraphs.length - 1) : first;
    return tb.paragraphs.slice(first, last + 1);
  }
  _replace(text) {
    const [a, b] = this._range();
    this._save((tb) => {
      const map = charMap(tb);
      const locate = (i) => {
        if (i >= map.length) { const pi = tb.paragraphs.length - 1; const p = tb.paragraphs[pi]; return { p: pi, r: p.runs.length - 1, o: String(p.runs[p.runs.length - 1].text ?? '').length }; }
        const m = map[i];
        if (m.r === -1) { const p = tb.paragraphs[m.p]; return { p: m.p, r: p.runs.length - 1, o: String(p.runs[p.runs.length - 1].text ?? '').length }; }
        return m;
      };
      const s = locate(a), e = locate(b);
      const sp = tb.paragraphs[s.p], ep = tb.paragraphs[e.p];
      const runProps = { ...sp.runs[s.r] }; delete runProps.text; delete runProps.field; delete runProps.math;
      const before = [...sp.runs.slice(0, s.r), { ...sp.runs[s.r], text: String(sp.runs[s.r].text ?? '').slice(0, s.o) }].filter((r, i, arr) => r.text !== '' || arr.length === 1);
      const after = [{ ...ep.runs[e.r], text: String(ep.runs[e.r].text ?? '').slice(e.o) }, ...ep.runs.slice(e.r + 1)].filter((r) => r.text !== '');
      const lines = text.replace(/\r\n|\n/g, '\r').split('\r').map((l) => l.replace(/\v/g, '\n'));
      const paras = lines.map((line, i) => {
        const base = i === 0 ? sp : { ...sp, bullet: sp.bullet ? deepClone(sp.bullet) : null };
        const runs = [];
        if (i === 0) runs.push(...before.filter((r) => r.text !== ''));
        if (line !== '') runs.push({ ...runProps, text: line });
        if (i === lines.length - 1) runs.push(...after);
        if (!runs.length) runs.push({ ...runProps, text: '' });
        const { runs: _r, ...pp } = base;
        return { ...deepClone(pp), runs };
      });
      // the last new paragraph keeps the end paragraph's properties when the range spanned paragraphs
      if (e.p !== s.p && paras.length) { const { runs: _r2, ...epp } = ep; Object.assign(paras[paras.length - 1], deepClone(epp), { runs: paras[paras.length - 1].runs }); }
      tb.paragraphs.splice(s.p, e.p - s.p + 1, ...paras);
    });
    if (this._len !== null) this._len = text.length;
    this.ctx.mark();
    return this;
  }
  InsertAfter(text) { const [, b] = this._range(); const r = new TextRange(this.ctx, this._host, b, 0); r._replace(String(text ?? '')); return new TextRange(this.ctx, this._host, b, String(text ?? '').length); }
  InsertBefore(text) { const [a] = this._range(); const r = new TextRange(this.ctx, this._host, a, 0); r._replace(String(text ?? '')); return new TextRange(this.ctx, this._host, a, String(text ?? '').length); }
  Delete() { this._replace(''); }
  /** Paragraphs(Start, Length) — 1-based; no arguments = every paragraph. */
  Paragraphs(start, length) {
    const [a, b] = this._range();
    const full = textOf(this._tb);
    const sub = full.slice(a, b);
    const parts = []; let pos = a;
    for (const t of sub.split('\r')) { parts.push([pos, t.length + 1]); pos += t.length + 1; }
    if (start === undefined) return new TextRange(this.ctx, this._host, a, b - a);
    const i = Math.round(num(start)) - 1, n = length === undefined ? 1 : Math.round(num(length));
    if (i < 0 || i >= parts.length) return new TextRange(this.ctx, this._host, b, 0);
    const last = parts[Math.min(parts.length - 1, i + n - 1)];
    const end = Math.min(b, last[0] + last[1]);
    return new TextRange(this.ctx, this._host, parts[i][0], end - parts[i][0]);
  }
  Characters(start, length) {
    const [a, b] = this._range();
    const s = a + Math.max(0, Math.round(num(start ?? 1)) - 1);
    const l = length === undefined ? 1 : Math.round(num(length));
    return new TextRange(this.ctx, this._host, Math.min(s, b), Math.max(0, Math.min(l, b - s)));
  }
  Words(start, length) {
    const [a, b] = this._range();
    const text = textOf(this._tb).slice(a, b);
    const words = [...text.matchAll(/\S+\s*/g)].map((m) => [a + m.index, m[0].length]);
    if (start === undefined) return new TextRange(this.ctx, this._host, a, b - a);
    const i = Math.round(num(start)) - 1, n = length === undefined ? 1 : Math.round(num(length));
    if (!words[i]) return new TextRange(this.ctx, this._host, b, 0);
    const last = words[Math.min(words.length - 1, i + n - 1)];
    return new TextRange(this.ctx, this._host, words[i][0], last[0] + last[1] - words[i][0]);
  }
  Lines(start, length) { return this.Paragraphs(start, length); }
  Sentences(start, length) {
    const [a, b] = this._range();
    const text = textOf(this._tb).slice(a, b);
    const s = [...text.matchAll(/[^.!?\r]+[.!?]*\s*/g)].map((m) => [a + m.index, m[0].length]);
    if (start === undefined) return new TextRange(this.ctx, this._host, a, b - a);
    const i = Math.round(num(start)) - 1;
    return s[i] ? new TextRange(this.ctx, this._host, s[i][0], s[i][1]) : new TextRange(this.ctx, this._host, b, 0);
  }
  Runs(start, length) {
    const tb = this._tb; const [a, b] = this._range();
    const runs = []; let pos = 0;
    tb.paragraphs.forEach((p, pi) => { for (const r of p.runs) { const L = String(r.text ?? '').length; if (L && pos + L > a && pos < b) runs.push([Math.max(a, pos), Math.min(b, pos + L) - Math.max(a, pos)]); pos += L; } if (pi < tb.paragraphs.length - 1) pos += 1; });
    if (start === undefined) return new TextRange(this.ctx, this._host, a, b - a);
    const r = runs[Math.round(num(start)) - 1];
    return r ? new TextRange(this.ctx, this._host, r[0], r[1]) : new TextRange(this.ctx, this._host, b, 0);
  }
  /** Find(FindWhat, After, MatchCase, WholeWords) → TextRange or Nothing. */
  Find(what, after, matchCase, wholeWords) {
    const [a, b] = this._range();
    const text = textOf(this._tb).slice(a, b);
    const w = String(what ?? '');
    if (!w) return null;
    const re = new RegExp(`${truthy(wholeWords) ? '\\b' : ''}${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${truthy(wholeWords) ? '\\b' : ''}`, truthy(matchCase) ? 'g' : 'gi');
    re.lastIndex = Math.max(0, Math.round(num(after ?? 0)));
    const m = re.exec(text);
    return m ? new TextRange(this.ctx, this._host, a + m.index, m[0].length) : null;
  }
  /** Replace(FindWhat, ReplaceWhat, After, MatchCase, WholeWords) → the replaced range or Nothing (first match). */
  Replace(what, repl, after, matchCase, wholeWords) {
    const hit = this.Find(what, after, matchCase, wholeWords);
    if (!hit) return null;
    hit._replace(String(repl ?? ''));
    return hit;
  }
  ChangeCase(type) {
    const t = Math.round(num(type));
    const s = this.Text;
    const out = t === 2 ? s.toLowerCase() : t === 3 ? s.toUpperCase() : t === 4 ? s.toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase()) : t === 5 ? [...s].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('') : s.toLowerCase().replace(/(^\s*|[.!?]\s+)(\S)/g, (m, p, c) => p + c.toUpperCase());
    // keep run formatting: replace character by character
    this._save((tb) => {
      const [a] = this._range(); let pos = 0, k = 0;
      tb.paragraphs.forEach((p, pi) => { for (const r of p.runs) { const L = String(r.text ?? '').length; const chars = [...String(r.text ?? '')]; for (let i = 0; i < L; i++) { if (pos + i >= a && k < out.length) { if (out[pos + i - a] !== undefined) chars[i] = out[pos + i - a]; } } r.text = chars.join(''); pos += L; } if (pi < tb.paragraphs.length - 1) pos += 1; });
      k = out.length;
    });
    this.ctx.mark();
  }
  Select() { if (this._host.el) { const e = this._host.el(); this.ctx.host.selectText?.(e.id); } }
  Copy() { throw oerr('The clipboard is not available in macros', 5); }
  /** Applies run properties to the range (Font setters). */
  _runs(fn) {
    const [a, b] = this._range();
    this._save((tb) => { for (const r of isolateRuns(tb, a, b)) fn(r); });
    this.ctx.mark();
  }
  _firstRun() { const tb = this._tb; const [a] = this._range(); const m = charMap(tb)[a]; const p = tb.paragraphs[m?.p ?? 0]; return p.runs[m && m.r >= 0 ? m.r : 0] || {}; }
}
sig(TextRange, 'Find', ['FindWhat', 'After', 'MatchCase', 'WholeWords']);
sig(TextRange, 'Replace', ['FindWhat', 'ReplaceWhat', 'After', 'MatchCase', 'WholeWords']);
sig(TextRange, 'Paragraphs', ['Start', 'Length']);
sig(TextRange, 'Characters', ['Start', 'Length']);
TextRange.prototype.__default = 'Text';
TextRange.prototype.__typeName = 'TextRange';
export { TextRange, TextFrame, FillFormat, LineFormat, ColorFormat };

class Font extends Base {
  constructor(range) { super(); this._r = range; this.ctx = range.ctx; }
  get Name() { const f = this._r._firstRun().font || 'theme:body'; return f.startsWith('theme:') ? (this.ctx.doc.theme.fonts?.[f.slice(6)] || f) : f; }
  set Name(v) { this._r._runs((r) => { r.font = String(v); }); }
  get Size() { return this._r._firstRun().size || 18; }
  set Size(v) { this._r._runs((r) => { r.size = num(v); }); }
  get Bold() { return tri(!!this._r._firstRun().b); }
  set Bold(v) { this._r._runs((r) => { r.b = truthy(v); }); }
  get Italic() { return tri(!!this._r._firstRun().i); }
  set Italic(v) { this._r._runs((r) => { r.i = truthy(v); }); }
  get Underline() { return tri(!!this._r._firstRun().u); }
  set Underline(v) { this._r._runs((r) => { r.u = truthy(v); }); }
  get Strikethrough() { return tri(!!this._r._firstRun().s); }
  set Strikethrough(v) { this._r._runs((r) => { r.s = truthy(v); }); }
  get Subscript() { return tri(this._r._firstRun().baseline === 'sub'); }
  set Subscript(v) { this._r._runs((r) => { r.baseline = truthy(v) ? 'sub' : 0; }); }
  get Superscript() { return tri(this._r._firstRun().baseline === 'super'); }
  set Superscript(v) { this._r._runs((r) => { r.baseline = truthy(v) ? 'super' : 0; }); }
  get Shadow() { return tri(!!this._r._firstRun().shadow); }
  set Shadow(v) { this._r._runs((r) => { if (truthy(v)) r.shadow = { color: '#00000080', blur: 4, dx: 2, dy: 2 }; else delete r.shadow; }); }
  get Color() { const r = this._r; return new ColorFormat(this.ctx, [{ get: () => r._firstRun().color || 'theme:text', set: (c) => r._runs((x) => { x.color = c; }) }]); }
  get Fill() { const r = this._r, ctx = this.ctx; return { __typeName: 'FillFormat', ForeColor: new ColorFormat(ctx, [{ get: () => r._firstRun().color || 'theme:text', set: (c) => r._runs((x) => { x.color = c; }) }]), Visible: -1 }; }
}
Font.prototype.__typeName = 'Font';

class ParagraphFormat extends Base {
  constructor(range) { super(); this._r = range; this.ctx = range.ctx; }
  _each(fn) { this._r._save(() => { for (const p of this._r._paras()) fn(p); }); this.ctx.mark(); }
  get Alignment() { return ALIGN_OF[this._r._paras()[0]?.align] || 1; }
  set Alignment(v) { const a = ALIGN[Math.round(num(v))]; if (!a) throw oerr('Unknown alignment', 5); this._each((p) => { p.align = a; }); }
  /** Points (lines when LineRuleBefore is true in the object model; this model keeps points). */
  get SpaceBefore() { return this._r._paras()[0]?.spaceBefore || 0; }
  set SpaceBefore(v) { this._each((p) => { p.spaceBefore = num(v); }); }
  get SpaceAfter() { return this._r._paras()[0]?.spaceAfter || 0; }
  set SpaceAfter(v) { this._each((p) => { p.spaceAfter = num(v); }); }
  get SpaceWithin() { return this._r._paras()[0]?.lineHeight || 1; }
  set SpaceWithin(v) { this._each((p) => { p.lineHeight = num(v); }); }
  get Bullet() {
    const self = this;
    return {
      __typeName: 'BulletFormat',
      get Visible() { return tri(!!self._r._paras()[0]?.bullet); },
      set Visible(v) { self._each((p) => { p.bullet = truthy(v) ? (p.bullet || p._bullet || { type: 'char', char: '•' }) : null; }); },
      get Type() { const b = self._r._paras()[0]?.bullet; return !b ? 0 : b.type === 'num' ? 2 : 1; },
      set Type(v) { const n = Math.round(num(v)); self._each((p) => { p.bullet = n === 0 ? null : n === 2 ? { type: 'num', style: '1.', start: 1 } : { type: 'char', char: '•' }; }); },
      get Character() { const b = self._r._paras()[0]?.bullet; return b?.char ? b.char.charCodeAt(0) : 8226; },
      set Character(v) { const c = typeof v === 'number' ? String.fromCharCode(v) : String(v)[0]; self._each((p) => { p.bullet = { type: 'char', char: c }; }); },
      get StartValue() { return self._r._paras()[0]?.bullet?.start || 1; },
      set StartValue(v) { self._each((p) => { if (p.bullet?.type === 'num') p.bullet.start = Math.round(num(v)); }); },
    };
  }
}
ParagraphFormat.prototype.__typeName = 'ParagraphFormat';

// ───────────── windows ─────────────
class DocumentWindow extends Base {
  constructor(ctx) { super(); this.ctx = ctx; }
  get View() { return new DocView(this.ctx); }
  get Selection() { return new Selection(this.ctx); }
  get Caption() { return this.ctx.app.Caption; }
  get ViewType() { return { normal: 9, sorter: 7, notes: 3, outline: 6, master: 2 }[this.ctx.host.view?.() || 'normal'] || 9; }
  set ViewType(v) { const k = { 9: 'normal', 7: 'sorter', 3: 'notes', 6: 'outline', 2: 'master', 1: 'normal' }[Math.round(num(v))]; if (k) this.ctx.host.setView?.(k); }
  Activate() { }
}
DocumentWindow.prototype.__typeName = 'DocumentWindow';
class DocView extends Base {
  constructor(ctx) { super(); this.ctx = ctx; }
  get Slide() { const id = this.ctx.host.currentSlide?.() || this.ctx.doc.slides[0]?.id; return new Slide(this.ctx, id); }
  /** GotoSlide(Index) — shows that slide in the editor. */
  GotoSlide(index) { const s = this.ctx.doc.slides[Math.round(num(index)) - 1]; if (!s) throw oerr('Index out of range', 9); this.ctx.host.gotoSlide?.(s.id); }
  get Zoom() { return this.ctx.host.zoom?.() || 100; }
  set Zoom(v) { this.ctx.host.setZoom?.(num(v)); }
  get Type() { return this.ctx.app.ActiveWindow.ViewType; }
}
DocView.prototype.__typeName = 'View';
class Selection extends Base {
  constructor(ctx) { super(); this.ctx = ctx; }
  get _sel() { return this.ctx.host.selection?.() || { slide: this.ctx.host.currentSlide?.(), ids: [] }; }
  get Type() { const s = this._sel; return s.ids?.length ? 2 : s.slide ? 1 : 0; }
  get ShapeRange() { const s = this._sel; if (!s.ids?.length) throw oerr('Nothing appropriate is currently selected', -2147188160); return new ShapeRange(this.ctx, { kind: 'slide', id: s.slide }, s.ids.filter((id) => findElement(this.ctx.slide(s.slide), id))); }
  get SlideRange() { const s = this._sel; return new SlideRange(this.ctx, [s.slide || this.ctx.doc.slides[0].id]); }
  get TextRange() { return this.ShapeRange.TextFrame.TextRange; }
  get HasChildShapeRange() { return 0; }
  Unselect() { this.ctx.host.select?.(this._sel.slide, [], true); }
}
Selection.prototype.__typeName = 'Selection';

class SlideShowWindow extends Base {
  constructor(ctx) { super(); this.ctx = ctx; }
  get View() { return new SlideShowView(this.ctx); }
  get Presentation() { return this.ctx.app.ActivePresentation; }
  Activate() { }
}
SlideShowWindow.prototype.__typeName = 'SlideShowWindow';
class SlideShowView extends Base {
  constructor(ctx) { super(); this.ctx = ctx; }
  get _st() { return this.ctx.host.showState?.() || { running: false }; }
  _cmd(c) { if (!this._st.running) throw oerr('No slide show is running', -2147188160); this.ctx.host.showCommand(c); }
  Next() { this._cmd({ cmd: 'next' }); }
  Previous() { this._cmd({ cmd: 'prev' }); }
  First() { const st = this._st; this._cmd({ cmd: 'goto', index: st.order?.[0] ?? 0 }); }
  Last() { const st = this._st; this._cmd({ cmd: 'goto', index: st.order?.at?.(-1) ?? this.ctx.doc.slides.length - 1 }); }
  /** GotoSlide(Index) — 1-based slide index. */
  GotoSlide(index) { const i = Math.round(num(index)) - 1; if (!this.ctx.doc.slides[i]) throw oerr('Index out of range', 9); this._cmd({ cmd: 'goto', index: i }); }
  Exit() { this._cmd({ cmd: 'end' }); }
  get CurrentShowPosition() { return (this._st.index ?? 0) + 1; }
  get Slide() { const s = this.ctx.doc.slides[this._st.index ?? 0]; if (!s) throw oerr('No slide is showing', 5); return new Slide(this.ctx, s.id); }
  get State() { const st = this._st; return !st.running ? 5 : st.mode === 'black' ? 3 : st.mode === 'white' ? 4 : 1; }
  set State(v) { const n = Math.round(num(v)); if (n === 3) this._cmd({ cmd: 'black' }); else if (n === 4) this._cmd({ cmd: 'white' }); else if (n === 5) this._cmd({ cmd: 'end' }); else if (this._st.mode) this._cmd({ cmd: this._st.mode }); }
  get PointerType() { return 1; }
  set PointerType(v) { const n = Math.round(num(v)); if (n === 2) this._cmd({ cmd: 'pen' }); }
  EraseDrawing() { this._cmd({ cmd: 'clearInk' }); }
  get AcceleratorsEnabled() { return -1; }
}
SlideShowView.prototype.__typeName = 'SlideShowView';

/**
 * The object model over `getDoc()` (re-read on every access). host — optional callbacks:
 *   changed(), msgBox, inputBox (globals, not here), addMedia(dataUrl) → media id, runMacro(name, args),
 *   runCommand(id), startShow({ from }), showState() → { running, index, mode, order }, showCommand(cmd),
 *   gotoSlide(slideId), currentSlide() → slide id, select(slideId, ids, replace), selection() → { slide, ids },
 *   view(), setView(kind), zoom(), setZoom(n), saved(), os
 */
export function createObjectModel({ getDoc, host = {} }) {
  const ctx = new Ctx(getDoc, host);
  const app = new Application(ctx);
  const root = {
    get Application() { return app; },
    get ActivePresentation() { return app.ActivePresentation; },
    get ActiveWindow() { return app.ActiveWindow; },
    get Presentations() { return app.Presentations; },
    get SlideShowWindows() { return app.SlideShowWindows; },
    get Windows() { return app.Windows; },
    get CommandBars() { return app.CommandBars; },
  };
  return { ctx, app, root, constants: basicConstants() };
}
