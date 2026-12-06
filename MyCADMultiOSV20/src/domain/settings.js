// Application settings: defaults, validation, and persistence in localStorage
// (shared by the main window and the popup windows, which watch it).
import { normalizeCustom, THEME_IDS } from '../themes.js';
import { LENGTH_UNITS } from './units.js';

export const STORAGE_KEY = 'mycad.settings.v1';
export const RECENT_KEY = 'mycad.recent.v1';
export const SESSION_KEY = 'mycad.session.v1';

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800];
export const FONT_STYLES = ['normal', 'italic'];
/** Text height of new texts and dimensions, mm on paper/drawing. */
export const TEXT_HEIGHT = { min: 1, max: 50 };
export const ZOOM = { min: 1, max: 20000 };
export const BOTTOM_TABS = ['problems', 'console'];
export const BACKGROUND_FITS = ['cover', 'contain', 'tile', 'center', 'stretch'];
export const SNAP_MODES = ['endpoint', 'midpoint', 'center', 'quadrant', 'intersection', 'nearest', 'perpendicular', 'parallel', 'extension', 'angle', 'special'];
/** Mechanical scenes drawn behind the start page. */
export const START_SCENES = [
  'gears', 'shaft', 'flange', 'fastener', 'bracket', 'housing', 'frame', 'pulley', 'spring', 'pipe',
  'vise', 'coupling', 'bearing', 'plate', 'cam', 'crank', 'lathe', 'mill', 'block', 'reducer',
];
/** Icon for each start-page scene (icons.js). */
export const START_SCENE_ICONS = {
  gears: 'gear', shaft: 'shaft', flange: 'flange', fastener: 'bolt', bracket: 'bracket',
  housing: 'housing', frame: 'frame', pulley: 'pulley', spring: 'spring', pipe: 'archPipe',
  vise: 'vise', coupling: 'coupling', bearing: 'bearing', plate: 'plate', cam: 'camDisc',
  crank: 'crank', lathe: 'lathe', mill: 'mill', block: 'solidBox', reducer: 'reducer',
};
/** Widths (px) the cursor's cross-hair can be drawn with. */
export const CROSSHAIR_WIDTHS = [1, 1.5, 2, 3];
export const GRID_SIZES = [0.5, 1, 2, 5, 10, 20, 25, 50, 100];
/** Length of the scale bar on screen (px). */
export const SCALE_BAR = { min: 30, max: 2000 };

export function defaultSettings(language = 'ko') {
  return {
    language,
    theme: 'light',
    customTheme: normalizeCustom(null),
    fontFamily: '',
    fontWeight: 400,
    fontStyle: 'normal',
    textHeight: 3.5,
    dimTextHeight: 3.5,
    dimPrecision: 1,
    backgroundImage: null,
    backgroundName: '',
    backgroundOpacity: 30,
    backgroundFit: 'cover',
    showLeftPanel: true,
    showRightPanel: true,
    showStatusBar: true,
    lastDirectory: null,
    confirmDelete: true,
    restoreSession: true,
    // The start page shows when the program starts (not when it opens files).
    showStartPage: true,
    /** The welcome popup (tutorial or not) when the program starts on the start page. */
    showWelcome: true,
    // Packages (CalculiX, Python packages) download by themselves when needed and at start.
    autoInstallPackages: true,
    // Start-page backdrop: which CAD scene, how see-through it is (0 solid … 100 hidden),
    // and how fast it moves. 20 is the designed pace; camera and parts are percents of that (100 = as designed).
    startScene: 'gears',
    startTransparency: 0,
    startMotion: 20,
    startCamera: 100,
    startObjects: 100,
    // The start page's card board (view/startlayout.js) and how see-through its cards are (20–100 %).
    startLayout: null,
    startCardOpacity: 80,
    statusClock: true,
    showGrid: true,
    showRulers: true,
    // Scale bar on the 2D canvas: shown, where (px from the bottom-left corner) and how long (px).
    showScaleBar: true,
    // Bottom panel: shown, which tab (problems | console) and how tall (px).
    showBottomPanel: true,
    bottomTab: 'problems',
    bottomPanelHeight: 200,
    macros: [],
    consoleLanguage: 'js',
    scaleBar: { x: 36, y: 14, width: 120 },
    extrudeHeight: 10,
    // Size of the numbers on the 3D axes (% of the normal size).
    axisLabelSize: 100,
    // 3D view: closed 2D outlines shown as plates of extrudeHeight (solids are always shown).
    extrude2d: true,
    // Draw style of the 3D view (view3d.js VIEW_STYLES).
    view3dStyle: 'asis',
    // Toolbar in one row or two (when the window is narrow).
    toolbarRows: 1,
    // Left panel sections that are folded.
    collapsedSections: [],
    // The 3D view's light (the sun): on/off, direction, strength, colour, shadows.
    light: { on: true, azimuth: 135, elevation: 55, intensity: 1, color: '#ffffff', shadows: true },
    // Unit lengths are shown and typed in (drawings always store mm).
    units: 'mm',
    gridSize: 10,
    snapGrid: false,
    // Draft_Snap_WorkingPlane (grid on the working plane) and Draft_Snap_Dimensions (live sizes at the cursor).
    snapWorkingPlane: true,
    snapDimensions: false,
    snapObject: true,
    ortho: false,
    // The Draft snaps that follow lines away from objects start off (as FreeCAD's snap toolbar).
    snapModes: Object.fromEntries(SNAP_MODES.map((mode) => [mode, !['nearest', 'perpendicular', 'parallel', 'extension', 'angle', 'special'].includes(mode)])),
    showLineWeights: true,
    crosshair: true,
    // Cross-hair of the 2D cursor: colour and line width (px).
    crosshairColor: '#e5484d',
    crosshairWidth: 1,
    author: '',
  };
}

const clamp = (value, min, max, fallback, round = true) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  const bounded = Math.min(max, Math.max(min, number));
  return round ? Math.round(bounded) : bounded;
};

/** Fills gaps and repairs out-of-range values. */
export function normalizeSettings(raw = {}, language) {
  const base = defaultSettings(raw?.language === 'en' || raw?.language === 'ko' ? raw.language : language);
  const s = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  s.language = s.language === 'en' ? 'en' : 'ko';
  // Saved macros (script console): [{ name, code, language: 'js' | 'python', source? (where an addon came from) }].
  s.macros = Array.isArray(s.macros) ? s.macros.filter((m) => m && typeof m.name === 'string' && typeof m.code === 'string').slice(0, 200).map((m) => ({ name: m.name.slice(0, 80), code: m.code.slice(0, 200000), language: m.language === 'python' ? 'python' : 'js', ...(typeof m.source === 'string' ? { source: m.source.slice(0, 500) } : {}) })) : [];
  s.consoleLanguage = s.consoleLanguage === 'python' ? 'python' : 'js';
  // Older settings had separate problems / console strips: they become tabs of the bottom panel.
  if (raw && typeof raw === 'object' && typeof raw.showBottomPanel !== 'boolean' && ('showProblems' in raw || 'showConsole' in raw)) {
    s.showBottomPanel = raw.showProblems !== false || raw.showConsole === true;
    s.bottomTab = raw.showConsole === true ? 'console' : 'problems';
  }
  delete s.showProblems;
  delete s.showConsole;
  s.bottomTab = BOTTOM_TABS.includes(s.bottomTab) ? s.bottomTab : 'problems';
  s.bottomPanelHeight = clamp(s.bottomPanelHeight, 90, 900, 200);
  s.startLayout = s.startLayout && typeof s.startLayout === 'object' && s.startLayout.cards && typeof s.startLayout.cards === 'object' ? s.startLayout : null;
  s.startCardOpacity = clamp(s.startCardOpacity, 20, 100, 80);
  s.theme = THEME_IDS.includes(s.theme) ? s.theme : base.theme;
  s.customTheme = normalizeCustom(s.customTheme);
  s.fontFamily = typeof s.fontFamily === 'string' ? s.fontFamily : '';
  s.fontWeight = FONT_WEIGHTS.includes(Number(s.fontWeight)) ? Number(s.fontWeight) : base.fontWeight;
  s.fontStyle = FONT_STYLES.includes(s.fontStyle) ? s.fontStyle : base.fontStyle;
  s.textHeight = clamp(s.textHeight, TEXT_HEIGHT.min, TEXT_HEIGHT.max, base.textHeight, false);
  s.dimTextHeight = clamp(s.dimTextHeight, TEXT_HEIGHT.min, TEXT_HEIGHT.max, base.dimTextHeight, false);
  s.dimPrecision = clamp(s.dimPrecision, 0, 4, base.dimPrecision);
  delete s.transparency;
  s.startScene = START_SCENES.includes(s.startScene) ? s.startScene : 'gears';
  s.startTransparency = clamp(s.startTransparency, 0, 100, 0);
  s.startMotion = clamp(s.startMotion, 0, 100, 20);
  s.startCamera = clamp(s.startCamera, 0, 300, 100);
  s.startObjects = clamp(s.startObjects, 0, 300, 100);
  s.backgroundOpacity = clamp(s.backgroundOpacity, 0, 100, base.backgroundOpacity);
  s.backgroundFit = BACKGROUND_FITS.includes(s.backgroundFit) ? s.backgroundFit : base.backgroundFit;
  s.backgroundImage = typeof s.backgroundImage === 'string' && s.backgroundImage ? s.backgroundImage : null;
  s.backgroundName = typeof s.backgroundName === 'string' ? s.backgroundName : '';
  s.lastDirectory = typeof s.lastDirectory === 'string' && s.lastDirectory ? s.lastDirectory : null;
  s.units = LENGTH_UNITS.includes(s.units) ? s.units : 'mm';
  s.axisLabelSize = clamp(s.axisLabelSize, 40, 250, 100);
  {
    const b = s.scaleBar && typeof s.scaleBar === 'object' ? s.scaleBar : {};
    s.scaleBar = { x: clamp(b.x, 0, 8000, 36), y: clamp(b.y, 0, 8000, 14), width: clamp(b.width, SCALE_BAR.min, SCALE_BAR.max, 120) };
  }
  s.gridSize = clamp(s.gridSize, 0.1, 1000, base.gridSize, false);
  s.extrudeHeight = clamp(s.extrudeHeight, 0.1, 1000, base.extrudeHeight, false);
  s.toolbarRows = s.toolbarRows === 2 ? 2 : 1;
  s.crosshairColor = /^#[0-9a-f]{6}$/i.test(s.crosshairColor ?? '') ? s.crosshairColor.toLowerCase() : base.crosshairColor;
  s.crosshairWidth = CROSSHAIR_WIDTHS.includes(Number(s.crosshairWidth)) ? Number(s.crosshairWidth) : base.crosshairWidth;
  s.view3dStyle = ['asis', 'shaded', 'flat', 'clay', 'hidden', 'xray', 'sketch', 'wireframe', 'mesh', 'points'].includes(s.view3dStyle) ? s.view3dStyle : 'asis';
  {
    const l = s.light && typeof s.light === 'object' ? s.light : {};
    const n = (v, d, lo, hi) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
    s.light = {
      on: l.on !== false, azimuth: ((n(l.azimuth, 135, -1e6, 1e6) % 360) + 360) % 360, elevation: n(l.elevation, 55, -89.9, 89.9), distance: n(l.distance, 0, 0, 1e9),
      intensity: n(l.intensity, 1, 0, 5), color: /^#[0-9a-f]{6}$/i.test(l.color ?? '') ? l.color.toLowerCase() : '#ffffff', shadows: l.shadows !== false,
    };
  }
  // Options of the Save dialog: back up the replaced file (.bak), compact .mcad, show the file in its folder.
  s.saveOptions = { backup: Boolean(s.saveOptions?.backup), compact: Boolean(s.saveOptions?.compact), reveal: Boolean(s.saveOptions?.reveal) };
  // BIM_Library: pieces saved from drawings [{ name, entities }].
  s.bimLibrary = Array.isArray(s.bimLibrary) ? s.bimLibrary.filter((item) => item && typeof item.name === 'string' && Array.isArray(item.entities)).slice(-50).map((item) => ({ name: item.name.slice(0, 60), entities: item.entities.slice(0, 500) })) : [];
  s.collapsedSections = Array.isArray(s.collapsedSections) ? [...new Set(s.collapsedSections.filter((id) => typeof id === 'string' && /^[a-zA-Z]{1,20}$/.test(id)))] : [];
  for (const key of ['showLeftPanel', 'showRightPanel', 'showStatusBar', 'confirmDelete', 'restoreSession', 'showStartPage', 'showWelcome', 'autoInstallPackages', 'statusClock', 'showGrid', 'showRulers', 'showScaleBar', 'showBottomPanel', 'snapGrid', 'snapObject', 'ortho', 'showLineWeights', 'crosshair', 'extrude2d']) {
    s[key] = typeof s[key] === 'boolean' ? s[key] : base[key];
  }
  s.snapModes = Object.fromEntries(SNAP_MODES.map((mode) => [mode, typeof s.snapModes?.[mode] === 'boolean' ? s.snapModes[mode] : base.snapModes[mode]]));
  s.author = typeof s.author === 'string' ? s.author.slice(0, 80) : '';
  return s;
}

const systemLanguage = () => (String(globalThis.navigator?.language ?? 'ko').toLowerCase().startsWith('ko') ? 'ko' : 'en');

export function loadSettings(storage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    return normalizeSettings(raw ? JSON.parse(raw) : {}, systemLanguage());
  } catch {
    return normalizeSettings({}, systemLanguage());
  }
}

export function storeSettings(storage, settings) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}
