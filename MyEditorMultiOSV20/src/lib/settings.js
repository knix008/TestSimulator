// Default values of the Settings dialog / session (mirrors core/session.js).
// The session file is the source of truth; these fill in until it loads.
import { PROMPT_DEFAULT } from './prompt.js';

// The session file format core/session.js writes (its DEFAULTS.sessionVersion; test/settings-cases keeps them equal).
export const SESSION_VERSION = 9;

export const SETTINGS_DEFAULTS = {
  language: 'ko',
  theme: 'midnight',
  customThemes: [],        // user-made themes (settings › theme): [{ id, label, mode, colors }]
  fontFamily: '',
  fontSize: 12,
  lineHeight: 1.55,        // editor line height (× font size)
  tabSize: 4,
  insertSpaces: true,
  wordWrap: false,
  lineNumbers: true,
  showWhitespace: false,
  indentGuides: true,      // vertical lines at every tab stop of the indent
  highlightActiveLine: true,
  autoCloseBrackets: true,
  bracketMatching: true,
  foldGutter: true,
  minimap: true,
  columnRuler: true,       // a vertical line after column rulerColumn (lib/ruler.js)
  rulerColumn: 80,
  defaultEncoding: 'utf8',
  defaultLanguage: 'auto', // language of a new untitled document: auto (by what is typed / extension when saved) | plain | a language name
  defaultEol: 'lf',
  eolOnSave: 'keep',       // line ending written on save: keep (the file's own) | lf | crlf
  trimTrailingOnSave: false,
  finalNewlineOnSave: false,
  restoreSession: true,
  showStartOnLaunch: false,   // open the start page on every launch, even when tabs were restored
  autoSave: 'off',         // save edited files by itself: off | blur (when the window loses the focus) | delay (autoSaveDelay seconds after the last edit)
  autoSaveDelay: 5,
  reloadChangedFiles: true,
  confirmClose: true,
  sidebarVisible: true,
  sidebarCollapsed: false, // left panel folded to a rail (title bar / its header)
  previewCollapsed: false, // right panel (Markdown · HTML · SVG preview) folded to a rail
  bottomCollapsed: false,  // bottom panel folded to its tab row
  propsVisible: true,      // right panel: properties of the document and of the symbol at the cursor
  propsCollapsed: false,
  propsWidth: 300,
  treeShowHidden: false,   // the folder tree shows hidden (dot) files
  sidebarWidth: 240,
  searchVisible: false,
  searchRatio: 0.5,
  toolbarVisible: true,
  statusBarVisible: true,
  mdPreview: false,
  mdOutline: false,
  mdWysiwyg: true,          // Markdown: a WYSIWYG pane beside the source editor
  mdColWeights: { outline: 0.45, editor: 1, wysiwyg: 1, preview: 1 }, // structure ≈ 31% beside the editor (the running app); the three content panes reset to equal when one opens or closes
  spellCheck: true,
  spellCodeAll: false,
  autoIndent: true,
  lint: true,
  autocomplete: true,      // completion popup while typing (the language's own completions + words of the document)
  formatters: {},
  linters: {},             // language name → linter id ('auto' = first installed, 'none' = off for that language)
  formatOnSave: false,
  split: 'none',
  splitX: 0.5,             // editor panes: share of the left column (cols / grid)
  paneCount: 2,            // split = multi (the toolbar button): how many panes, laid out as a balanced grid (2‥9)
  colFracs: [],            // multi: column widths as fractions (empty = equal), dragged on the splitters
  rowFracs: [],            // multi: row heights as fractions
  splitY: 0.5,             // editor panes: share of the top row (rows / grid)
  termVisible: false,
  showTerminal: false,     // toolbar 터미널 button — independent of log / problems
  showLog: false,          // toolbar 로그 button
  showLint: false,         // toolbar Problems button
  bottomTab: 'terminal',   // which of the open bottom tabs is in front
  termHeight: 195,         // ~8 output lines (12.5px × 1.45) + header, splitter, padding
  termCwd: '',
  termShell: '',
  termColor: true,         // terminal output in colour: the programs' ANSI colours + errors / warnings / links highlighted; off = plain text
  termEol: 'auto',         // line ending Enter sends to a running program: auto (the shell's own) | lf | crlf
  termCr: 'overwrite',     // a lone CR in the output: overwrite (redraw the line, like a terminal) | newline | strip
  prompt: PROMPT_DEFAULT,  // terminal prompt theme (see prompt.js)
  customPrompts: [],       // user-saved prompt themes (settings › terminal): [{ id, label, config }]
  mdPreviewWidth: 0.5,
  htmlPreview: false,      // HTML live preview pane
  imagePreview: true,      // SVG: the picture next to the editor (binary images fill the pane themselves)
  printHeader: true,       // code print: file name / path at the top of the page
  printLineNumbers: true,  // code print: a line-number column
  printBorder: false,      // code print: a frame around each page
  printPageNumbers: false, // code print: "n / total" at the bottom of each page
  printDate: false,        // code print: the date in the header
  printSyntax: true,       // code print: keyword / string / comment colours
  printColor: true,        // code print: colour (off: grayscale, bold kept)
  printZebra: true,        // code print: alternating row tint
  printGutter: true,       // code print: shaded line-number column
  printWrap: true,         // code print: wrap long lines
  printFontSize: 9.5,      // code print: type size in pt
  printLineHeight: 1.45,   // code print: line height
  printPaper: 'a4',        // a4 · letter · legal · a5
  printLandscape: false,   // page orientation
  printMargin: 12,         // page margin in mm
  startLayout: null,      // the start page cards (lib/startlayout.js): null = the default arrangement
  startScreen: { scene: 'terminal', transparency: 80, motion: 100, cameraSpeed: 100, objectSpeed: 100, skySpeed: 100 },
};

export const SETTING_KEYS = Object.keys(SETTINGS_DEFAULTS);

// What the Settings dialog's "기본값으로 되돌리기" resets: the preferences the
// dialog edits. Not the UI language (chosen with the flag, a surprise to lose)
// and not the window layout (sidebar, panes, terminal…, set from the View menu).
export const RESET_KEYS = [
  'theme', 'fontFamily', 'fontSize', 'lineHeight', 'autoSave', 'autoSaveDelay', 'defaultLanguage', 'treeShowHidden', 'tabSize', 'insertSpaces', 'wordWrap', 'lineNumbers', 'showWhitespace', 'indentGuides', 'highlightActiveLine',
  'autoCloseBrackets', 'bracketMatching', 'foldGutter', 'minimap', 'columnRuler', 'rulerColumn', 'defaultEncoding', 'defaultEol', 'eolOnSave', 'trimTrailingOnSave', 'finalNewlineOnSave',
  'restoreSession', 'showStartOnLaunch', 'reloadChangedFiles', 'confirmClose', 'mdWysiwyg', 'spellCheck', 'spellCodeAll', 'autoIndent', 'lint', 'autocomplete',
  'formatters', 'linters', 'formatOnSave', 'termCwd', 'termShell', 'termColor', 'termEol', 'termCr', 'prompt',
  'printHeader', 'printLineNumbers', 'printBorder', 'printPageNumbers', 'printDate',
  'printSyntax', 'printColor', 'printZebra', 'printGutter', 'printWrap', 'printFontSize', 'printLineHeight',
  'printPaper', 'printLandscape', 'printMargin',
];
export const resetPatch = () => Object.fromEntries(RESET_KEYS.map((k) => [k, k === 'prompt' ? PROMPT_DEFAULT : Array.isArray(SETTINGS_DEFAULTS[k]) ? [] : typeof SETTINGS_DEFAULTS[k] === 'object' && SETTINGS_DEFAULTS[k] ? {} : SETTINGS_DEFAULTS[k]]));

export const BOTTOM_PANEL_FLAGS = { terminal: 'showTerminal', log: 'showLog', lint: 'showLint' };

// One bottom panel. While it is open, Terminal, Log and Problems are always its tabs.
export function visibleBottomTabs(st) {
  if (st && (st.showTerminal || st.showLog || st.showLint)) return ['terminal', 'log', 'lint'];
  return [];
}

export function activeBottomTab(st) {
  const tabs = visibleBottomTabs(st);
  if (!tabs.length) return (st && st.bottomTab) || 'terminal';
  const cur = (st && st.bottomTab) || 'terminal';
  return tabs.includes(cur) ? cur : tabs[0];
}

// Open the single bottom panel on `tab`, switch to that tab, or close the panel
// when that tab is already the one in front.
export function toggleBottomPanel(st, tab) {
  if (!BOTTOM_PANEL_FLAGS[tab]) return {};
  const open = !!(st && (st.showTerminal || st.showLog || st.showLint));
  if (open && activeBottomTab(st) === tab) return hideBottomPanel();
  return { showTerminal: true, showLog: true, showLint: true, termVisible: true, bottomTab: tab };
}

export function hideBottomPanel() {
  return { showTerminal: false, showLog: false, showLint: false, termVisible: false };
}

export const MD_COL_KEYS = ['outline', 'editor', 'wysiwyg', 'preview'];

// A positive finite weight per column; anything else falls back to 1.
export function mdColWeights(raw) {
  const out = {};
  for (const k of MD_COL_KEYS) {
    const n = raw && Number(raw[k]);
    const fallback = k === 'outline' ? SETTINGS_DEFAULTS.mdColWeights.outline : 1;
    out[k] = n > 0 && Number.isFinite(n) ? n : fallback;
  }
  return out;
}

// Editor, WYSIWYG and preview share the width equally. The structure column keeps its weight.
export function equalMdContent(raw) {
  return { ...mdColWeights(raw), editor: 1, wysiwyg: 1, preview: 1 };
}

export function pickSettings(obj) {
  const out = {};
  for (const k of SETTING_KEYS) out[k] = obj && obj[k] !== undefined && obj[k] !== null ? obj[k] : SETTINGS_DEFAULTS[k];   // null (the session's "unset" prompt) takes the default too
  if (out.termHeight === 75) out.termHeight = SETTINGS_DEFAULTS.termHeight;   // previous default: too short for eight lines
  if (out.startScreen && typeof out.startScreen === 'object') {
    const screen = { ...SETTINGS_DEFAULTS.startScreen, ...out.startScreen };
    // v7: the background starts at 80% transparency. A saved 0 is the previous default.
    const version = obj && obj.sessionVersion != null ? Number(obj.sessionVersion) || 1 : 1;
    if (version < 7 && screen.transparency === 0) screen.transparency = SETTINGS_DEFAULTS.startScreen.transparency;
    out.startScreen = screen;
  }
  if (obj && obj.showTerminal == null && obj.showLog == null && obj.showLint == null) {
    if (obj.termVisible) {
      const tab = obj.bottomTab || 'terminal';
      out.showTerminal = tab === 'terminal';
      out.showLog = tab === 'log';
      out.showLint = tab === 'lint';
    }
  }
  out.termVisible = !!(out.showTerminal || out.showLog || out.showLint);
  return out;
}

// Monospace fonts offered by the font picker (the input is free text too).
export const FONT_SUGGESTIONS = ['Cascadia Mono', 'Cascadia Code', 'JetBrains Mono', 'Fira Code', 'Consolas', 'D2Coding', 'Nanum Gothic Coding', 'Source Code Pro', 'Menlo', 'Monaco', 'SF Mono', 'DejaVu Sans Mono', 'Ubuntu Mono', 'Noto Sans Mono CJK KR', 'Courier New'];
