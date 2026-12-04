// Preferences: one object in localStorage ("mytextmaster.settings"), always read through
// normalizeSettings so a missing, old or broken value falls back to its default.
import { THEME_IDS, normalizeCustom } from '../themes.js';
import { EMOJI_TABS } from './emoji.js';

export const STORAGE_KEY = 'mytextmaster.settings';

export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
export const ANIMATIONS = [
  'aurora', 'waves', 'particles', 'constellation', 'bubbles', 'gridflow', 'flowchart', 'starfield', 'rain', 'snow',
  'fireflies', 'ripples', 'coderain', 'hexagons', 'orbits', 'lava', 'spiral', 'confetti', 'nodes', 'ribbons',
  'fireworks', 'petals', 'clouds', 'lanterns',
];
export const VIEW_MODES = ['editor', 'split', 'preview', 'wysiwyg'];
export const LEFT_TABS = ['explorer', 'outline', 'documents', 'projects'];
export const RIGHT_TABS = ['info', 'structure', 'bookmarks', 'search', 'clipboard', 'ascii'];
export const BOTTOM_TABS = ['problems', 'log', 'results'];
export const SPELL_LANGUAGES = ['both', 'en', 'ko'];
export const GUIDE_SIZES = [70, 80, 90, 100, 110, 125, 140, 160, 180, 200];
export const TAB_SIZES = [2, 4, 8];
export const EDITOR_FONTS = ['Consolas', 'D2Coding', 'Cascadia Code', 'JetBrains Mono', 'Fira Code', 'Menlo', 'Courier New', 'monospace'];
export const PREVIEW_STYLES = ['github', 'document', 'academic', 'plain'];

export const DEFAULTS = Object.freeze({
  language: 'ko',
  theme: 'light',
  customTheme: null,
  // UI font
  fontFamily: '',
  fontSize: 13,
  fontWeight: 400,
  fontStyle: 'normal',
  // editor
  editorFont: 'Consolas',
  editorFontSize: 14,
  tabSize: 4,
  insertSpaces: true,
  wordWrap: true,
  lineNumbers: true,
  highlightActiveLine: true,
  showWhitespace: false,
  minimap: true,
  columnRuler: true,
  rulerColumn: 80,
  indentGuides: true,
  changeHistory: true,
  autoCloseBrackets: true,
  // preview
  viewMode: 'split',
  syncScroll: true,
  previewStyle: 'github',
  previewScripts: false,
  // panels (left: explorer / outline / documents; right: info / bookmarks / find in files; bottom: problems / log)
  leftOpen: true,
  leftTab: 'outline',
  // the emoji palette at the bottom of the left panel (open, and which category)
  emojiOpen: true,
  emojiTab: 'smileys',
  emojiHeight: 236,
  rightOpen: false,
  rightTab: 'info',
  bottomOpen: false,
  bottomTab: 'problems',
  outlineWidth: 260,
  rightWidth: 300,
  bottomHeight: 190,
  showStatusBar: true,
  splitRatio: 0.5,
  // spelling (Hunspell English + Korean, the user's dictionary), pictures in the source
  spellCheck: true,
  spellLanguages: 'both',
  inlineImages: true,
  // window and guide
  alwaysOnTop: false,
  guideSize: 100,
  guideLanguage: '',
  explorerRoot: '',
  showHidden: false,
  // files
  autoSave: false,
  autoSaveSeconds: 30,
  restoreSession: true,
  // What Ctrl+N, the + tab and New create: plain text (.txt) unless the user picks Markdown or HTML.
  defaultKind: 'text',
  // 2 since 1.0.2: older versions stored defaultKind 'markdown' as the default (moved once to 'text').
  defaultKindRev: 2,
  // start page
  showStartPage: true,
  startLayout: null,
  startCardOpacity: 80,
  startRecentCount: 8,
  startShowRecent: true,
  startShowSamples: true,
  startShowBackground: true,
  backgroundKind: 'animated',
  animation: 'aurora',
  // 0–100 on the start page; 50 is normal speed, 100 twice as fast (the old scale's 200).
  animationSpeed: 50,
  animationSpeedScale: 2,
  animationRandom: false,
  animationInterval: 0,
});

const clamp = (value, low, high, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(high, Math.max(low, Math.round(n))) : fallback;
};
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);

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
    editorFont: typeof r.editorFont === 'string' && r.editorFont.trim() ? r.editorFont.trim().slice(0, 80) : d.editorFont,
    editorFontSize: clamp(r.editorFontSize, 9, 32, d.editorFontSize),
    tabSize: oneOf(Number(r.tabSize), TAB_SIZES, d.tabSize),
    insertSpaces: bool(r.insertSpaces, d.insertSpaces),
    wordWrap: bool(r.wordWrap, d.wordWrap),
    lineNumbers: bool(r.lineNumbers, d.lineNumbers),
    highlightActiveLine: bool(r.highlightActiveLine, d.highlightActiveLine),
    showWhitespace: bool(r.showWhitespace, d.showWhitespace),
    minimap: bool(r.minimap, d.minimap),
    columnRuler: bool(r.columnRuler, d.columnRuler),
    rulerColumn: clamp(r.rulerColumn, 20, 400, d.rulerColumn),
    indentGuides: bool(r.indentGuides, d.indentGuides),
    changeHistory: bool(r.changeHistory, d.changeHistory),
    autoCloseBrackets: bool(r.autoCloseBrackets, d.autoCloseBrackets),
    viewMode: oneOf(r.viewMode, VIEW_MODES, d.viewMode),
    syncScroll: bool(r.syncScroll, d.syncScroll),
    previewStyle: oneOf(r.previewStyle, PREVIEW_STYLES, d.previewStyle),
    previewScripts: bool(r.previewScripts, d.previewScripts),
    leftOpen: bool(r.leftOpen, typeof r.showOutline === 'boolean' ? r.showOutline : d.leftOpen),
    leftTab: oneOf(r.leftTab, LEFT_TABS, d.leftTab),
    emojiOpen: bool(r.emojiOpen, d.emojiOpen),
    emojiTab: oneOf(r.emojiTab, EMOJI_TABS, d.emojiTab),
    emojiHeight: clamp(r.emojiHeight, 110, 700, d.emojiHeight),
    rightOpen: bool(r.rightOpen, d.rightOpen),
    rightTab: oneOf(r.rightTab, RIGHT_TABS, d.rightTab),
    bottomOpen: bool(r.bottomOpen, d.bottomOpen),
    bottomTab: oneOf(r.bottomTab, BOTTOM_TABS, d.bottomTab),
    showStatusBar: bool(r.showStatusBar, d.showStatusBar),
    outlineWidth: clamp(r.outlineWidth, 180, 560, d.outlineWidth),
    // 240: the six tab icons, the name's icon and the collapse button fit in the title bar.
    rightWidth: clamp(r.rightWidth, 240, 560, d.rightWidth),
    bottomHeight: clamp(r.bottomHeight, 90, 600, d.bottomHeight),
    spellCheck: bool(r.spellCheck, d.spellCheck),
    spellLanguages: oneOf(r.spellLanguages, SPELL_LANGUAGES, d.spellLanguages),
    inlineImages: bool(r.inlineImages, d.inlineImages),
    alwaysOnTop: bool(r.alwaysOnTop, d.alwaysOnTop),
    guideSize: oneOf(Number(r.guideSize), GUIDE_SIZES, d.guideSize),
    guideLanguage: oneOf(r.guideLanguage, ['', 'ko', 'en'], d.guideLanguage),
    explorerRoot: typeof r.explorerRoot === 'string' ? r.explorerRoot.slice(0, 1000) : d.explorerRoot,
    showHidden: bool(r.showHidden, d.showHidden),
    splitRatio: Number.isFinite(Number(r.splitRatio)) ? Math.min(0.85, Math.max(0.15, Number(r.splitRatio))) : d.splitRatio,
    autoSave: bool(r.autoSave, d.autoSave),
    autoSaveSeconds: clamp(r.autoSaveSeconds, 5, 600, d.autoSaveSeconds),
    restoreSession: bool(r.restoreSession, d.restoreSession),
    // Before 1.0.2 every saved settings object carried the old default 'markdown': it becomes 'text' once;
    // a kind chosen after that (defaultKindRev 2) is kept.
    defaultKind: r.defaultKindRev >= 2 || r.defaultKind === 'html' ? oneOf(r.defaultKind, ['markdown', 'html', 'text'], d.defaultKind) : d.defaultKind,
    defaultKindRev: 2,
    showStartPage: bool(r.showStartPage, d.showStartPage),
    startLayout: r.startLayout && typeof r.startLayout === 'object' ? r.startLayout : null,
    startCardOpacity: clamp(r.startCardOpacity, 0, 100, d.startCardOpacity),
    startRecentCount: clamp(r.startRecentCount, 3, 20, d.startRecentCount),
    startShowRecent: bool(r.startShowRecent, d.startShowRecent),
    startShowSamples: bool(r.startShowSamples, d.startShowSamples),
    startShowBackground: bool(r.startShowBackground, d.startShowBackground),
    backgroundKind: oneOf(r.backgroundKind, ['animated', 'static'], d.backgroundKind),
    animation: oneOf(r.animation, ANIMATIONS, d.animation),
    // Saved on the old 0–300 scale (100 = normal): halved once, so the background keeps its speed.
    animationSpeed: clamp(r.animationSpeedScale === 2 || r.animationSpeed === undefined ? r.animationSpeed : Math.round(Number(r.animationSpeed) / 2), 0, 100, d.animationSpeed),
    animationSpeedScale: 2,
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
