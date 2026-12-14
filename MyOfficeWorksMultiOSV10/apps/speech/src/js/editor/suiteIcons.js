// MyOfficeWorks: the presentations function draws its menus, tool bars and panels with the program's
// line icons (one stroke picture per command, each in a colour of its own), the same set the other
// functions use (suite/line/ is a copy of the documents function's icons: scripts/sync-shared.mjs).
// Only inside MyOfficeWorks; outside it (the function's own tests and web build) uiIcons.js keeps its own.
import { icon as lineIcon, hasIcon } from '../suite/line/icons.js';
import { toneOf } from '../suite/line/icon-tones.js';

const inSuite = Boolean(globalThis.__OFFICEWORKS__);

// Line pictures the shared set has no equal for (24 × 24, drawn with the stroke).
const EXTRA = {
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>',
  audio: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  record: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"/>',
  animate: '<path d="M3 17c3 0 4.5-10 9-10s6 10 9 10"/><circle cx="12" cy="7" r="1.6"/><path d="M5 21h14"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.8"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a15 15 0 0 1-3 3.4M6.6 6.6C4.2 8.1 3 12 3 12s4 6 9 6a8.7 8.7 0 0 0 4-1"/>',
  volume: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  slideShow: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M10 7.5v5l4-2.5z"/><path d="M12 16v4M8 20h8"/>',
  screenRec: '<rect x="3" y="4" width="18" height="12" rx="2"/><circle cx="12" cy="10" r="2.6"/><path d="M8 20h8"/>',
  laser: '<circle cx="7" cy="17" r="2.5"/><path d="M9 15l11-11M15 4h5v5"/>',
  crop: '<path d="M6 2v16h16M2 6h16v16"/>',
  shapeMerge: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>',
};

// The presentations function's own names → the shared set's (only where the picture means the same).
const ALIAS = {
  new: 'fileNew', open: 'folderOpen', newSlide: 'pageAdd', text: 'textBox', shape: 'shapes', image: 'picture', chart: 'chartIcon',
  icons: 'star', line: 'lineTool', pen: 'pencil', front: 'bringFront', back: 'sendBack', forward: 'bringForward', backward: 'sendBackward',
  alignL: 'alignLeft', alignC: 'alignCenter', alignR: 'alignRight', alignT: 'alignTop', alignM: 'alignMiddle', alignB: 'alignBottom',
  distH: 'distributeH', distV: 'distributeV', regroup: 'groupShapes', fit: 'fitPage', playCurrent: 'stepForward', presenter: 'presentation',
  rehearse: 'clock', ai: 'sparkles', theme: 'palette', settings: 'gear', help: 'question', slides: 'viewPages', format: 'formatShape',
  slide: 'slideFile', document: 'file', tAlignL: 'textAlignLeft', tAlignC: 'textAlignCenter', tAlignR: 'textAlignRight', tAlignJ: 'alignJustify',
  bullets: 'listBullet', numbering: 'listNumber', indent: 'indentMore', outdent: 'indentLess', vTop: 'valignTop', vMid: 'valignMiddle', vBot: 'valignBottom',
  sup: 'superscript', sub: 'subscript', find: 'search', export: 'exportFile', pdf: 'pdfFile', pptx: 'slideFile', png: 'exportImage', html: 'htmlFile',
  movie: 'video', db: 'database', share: 'exportReport', sample: 'samples', sorter: 'grid', master: 'template', caret: 'caretDown',
  rotate: 'rotateRight', eraser: 'clear', blackScreen: 'moon', whiteScreen: 'sun', card: 'tag', poster: 'picture', letter: 'file',
  sizeSlide: 'paperSize', transition: 'flipH', background: 'pageBg', section: 'sectionBreak', hide: 'eyeOff', date: 'dateTime',
  slideNumber: 'pageNumber', artText: 'font', spell: 'spellcheck', magic: 'sparkles', window: 'fullscreen', monitor: 'presentation',
  first: 'stepBack', last: 'stepForward', mover: 'hand', lightbulb: 'bulb', download: 'importFile', upload: 'exportFile', connector: 'connectorTool',
  gradient: 'fillColor', replaceAll: 'replace', transform: 'rotateRight', eyedropper: 'drop', painter: 'formatPainter', mergeShapes: 'shapeMerge',
  editPoints: 'polyline', selPane: 'layers', altText: 'tag', sizePos: 'position', fontDlg: 'font', paraDlg: 'paragraphMark', bulletDlg: 'listBullet',
  replaceFonts: 'font', changeCase: 'caseChange', charSpacing: 'letterSpacing', textFill: 'textColor', textOutline: 'textColor', shapeStyles: 'quickStyle',
  picFormat: 'imageFormat', picChange: 'imageReplace', picReset: 'resetSize', picResetSize: 'resetSize', picScreenshot: 'screenRec', picRotL: 'rotateLeft', picRotR: 'rotateRight',
  screenRec: 'screenRec', soundtrack: 'audio', images: 'picture', fullScreen: 'fullscreen', bgAudio: 'audio', recordShow: 'record', narration: 'mic',
  animPane: 'animate', fxEntrance: 'animate', fxEmphasis: 'star', fxExit: 'exit', fxPath: 'polyline', effectOptions: 'gear', mouse: 'pointer',
  readingView: 'eye', subtitles: 'caption', captions: 'caption', commentPrev: 'chevronLeft', commentNext: 'chevronRight', users: 'user',
  inspect: 'search', compare: 'viewSwitch', proofSpell: 'spellcheck', proofCount: 'wordCount', proofRead: 'readAloud', proofLang: 'globe',
  tabs: 'viewSwitch', tabNew: 'fileNew', tabNext: 'chevronRight', tabPrev: 'chevronLeft', tabClose: 'closeTab', tabCloseAll: 'closeAll', tabCloseOthers: 'closeAll',
  tabDuplicate: 'duplicate', copyPath: 'copy', reveal: 'folder', startSettings: 'gear', resetLayout: 'autoArrange', shuffle: 'dice', sliders: 'gear',
  attachFile: 'link', drawTab: 'pencil', drawPen: 'pencil', drawPencil: 'pencil', drawHighlighter: 'highlight', drawEraser: 'clear', drawSelect: 'pointer',
  drawLasso: 'polyline', drawRuler: 'ruler', pasteOptions: 'paste', pasteSpecial: 'paste', pastePicture: 'picture', linkEdit: 'link', linkOpen: 'readerExternal',
  linkCopy: 'copy', linkRemove: 'unlink', wordDoc: 'wordFile', chartInsert: 'chartIcon', chartType: 'chartIcon', chartEditData: 'table', chartStyles: 'quickStyle',
  chartColors: 'palette', chartFilter: 'filter', olxPromote: 'indentLess', olxDemote: 'indentMore', olxUp: 'chevronUp', olxDown: 'chevronDown',
  secRename: 'pageRename', secRemove: 'trash', secUp: 'chevronUp', secDown: 'chevronDown', styles: 'styles', symSpecial: 'symbol', eqInline: 'equation',
  autocorrect: 'spellcheck', stylePara: 'paragraphMark', styleChar: 'font', styleList: 'listBullet', fmtShow: 'presentation', fmtSaveAs: 'saveAs',
  advancedMenu: 'grid', snapGrid: 'snap', ctxMore: 'menu', laserPointer: 'laser',
};

const svg = (name, body) => `<svg class="icon" data-icon="${name}" data-tone="${toneOf(name)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/** The program's line icon for `name`, or null (outside MyOfficeWorks, or a picture with no equal). */
export function suiteIcon(name) {
  if (!inSuite || !name) return null;
  const target = ALIAS[name] ?? name;
  if (EXTRA[target]) return svg(target, EXTRA[target]);
  return hasIcon(target) ? lineIcon(target) : null;
}
