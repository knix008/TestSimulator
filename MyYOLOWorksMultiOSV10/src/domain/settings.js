// Application settings: defaults, validation, and persistence in localStorage
// (shared by the main window and the popup windows, which watch it). Loaded
// again on the next start.
import { normalizeCustom, THEME_IDS } from '../themes.js';
import { POPUP_DEFAULT, POPUP_MS, SCREEN_MS, TRANSITION_DEPTHS, TRANSITION_EASES, TRANSITION_KINDS } from '../ui/transition.js';

export const STORAGE_KEY = 'myyoloworks.settings.v1';
export const RECENT_KEY = 'myyoloworks.recent.v1';
export const RECENT_DIRS_KEY = 'myyoloworks.recentDirs.v1';
export const SESSION_KEY = 'myyoloworks.session.v1';
export const PRINT_KEY = 'myyoloworks.print.v1';

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800];
export const FONT_STYLES = ['normal', 'italic'];
export const FONT_SIZE = { min: 9, max: 28 };
export const ZOOM = { min: 50, max: 200, step: 10 };
/** Picture zoom in percent (toolbar, status bar, Ctrl+wheel); 0 = fit to the view. */
// How a picture or a video frame fills its view (Settings: pictureFit, videoFit), with the icon each is shown with.
export const FIT_MODES = ['contain', 'width', 'height', 'cover', 'stretch', 'actual'];
export const FIT_ICONS = { contain: 'fitPage', width: 'fitWidth', height: 'fitHeight', cover: 'fullscreen', stretch: 'stretch', actual: 'zoomReset' };
export const CANVAS_ZOOM = { min: 5, max: 1600, steps: [5, 10, 15, 20, 25, 33, 50, 67, 75, 100, 125, 150, 200, 300, 400, 600, 800, 1200, 1600] };
/** Narrowest side panels that still show all of their content. */
/** The left and right panels always have the same width (one value, either splitter changes both). */
export const PANEL_MIN = { left: 300, right: 300, bottom: 90 };
export const PANEL_MAX = 600;
/** The bottom (Log) panel is never taller than this share of the window. */
export const BOTTOM_MAX_SHARE = 0.6;
export const BACKGROUND_KINDS = ['animated', 'image', 'none'];
/** Choices for the start page's automatic background change (seconds; 0 = off). */
export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
/**
 * Motion speed of the moving backgrounds, 0–100 %: 100 % is the fastest (three times the pace the
 * backgrounds were designed at). Settings from before kept 0–300 % in `animationSpeed`; they are read
 * once as a third of that, so the backgrounds keep the pace they had.
 */
export const MOTION_SPEED = { min: 0, max: 100, def: 33, full: 3 };
/** The pace factor the backgrounds run at for a motion speed setting. */
export const motionFactor = (percent) => (Math.min(MOTION_SPEED.max, Math.max(MOTION_SPEED.min, Number(percent) || 0)) / 100) * MOTION_SPEED.full;
/** The moving backgrounds (ui/background.js): all of them pictures of what this program does. */
export const ANIMATIONS = [
  'detections', 'scanner', 'tracks', 'pose', 'segments', 'rotated', 'anchors', 'heatmap',
  'network', 'features', 'curves', 'confusion', 'training', 'classes', 'radar', 'datarain',
];
const LEGACY_ANIMATIONS = {};
export const BACKGROUND_FITS = ['cover', 'contain', 'tile', 'center', 'stretch'];
export const DATE_FORMATS = ['iso', 'ko', 'us', 'eu'];
export const PAPERS = ['A3', 'A4', 'A5', 'B4', 'B5', 'Letter', 'Legal', 'Tabloid'];
/** The work views of the main window (tabs above the picture). */
export const VIEWS = ['image', 'video', 'batch', 'dataset', 'validate', 'train', 'benchmark', 'compare', 'export', 'model'];
/** Inference backends of the ONNX engine (yolo/engine.js). */
export const BACKEND_IDS = ['wasm', 'webgpu', 'webgl', 'webnn'];
export const TRAIN_OPTIMIZERS = ['auto', 'SGD', 'Adam', 'AdamW', 'NAdam', 'RAdam', 'RMSProp', 'MuSGD'];
export const TRAIN_DEVICES = ['auto', 'cpu', 'cuda', 'mps'];
export const EXPORT_FORMATS = ['onnx', 'torchscript', 'openvino', 'tflite', 'saved_model', 'coreml', 'ncnn', 'engine'];
export const TORCH_VARIANT_IDS = ['cpu', 'cu126', 'cu128', 'default'];
/** Picture sizes the training and export forms offer. */
export const IMAGE_SIZES = [160, 224, 256, 320, 416, 480, 512, 640, 736, 800, 960, 1024, 1280];

/**
 * The first start after the installer: the program opens in the language chosen there, also when
 * earlier settings are kept. Later the user's own choice counts: the installer hands this over once.
 */
export function applyInstallLanguage(storage, language) {
  if (!storage || (language !== 'ko' && language !== 'en')) return false;
  try {
    let saved = {};
    try { saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}') ?? {}; } catch { /* unreadable: start over */ }
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...saved, language }));
    return true;
  } catch {
    return false;
  }
}

export function defaultSettings(language = 'ko') {
  return {
    language,
    theme: 'light',
    customTheme: normalizeCustom(null),
    fontFamily: '',
    fontSize: 13,
    fontWeight: 400,
    fontStyle: 'normal',
    zoom: 100,
    backgroundKind: 'animated',
    animation: 'detections',
    motionSpeed: MOTION_SPEED.def,
    animationRandom: true,
    animationInterval: 30,
    animationOnStartOnly: false,
    backgroundImage: null,
    backgroundName: '',
    backgroundOpacity: 18,
    backgroundFit: 'cover',
    showStartPage: true,
    // Settings › Start page: which parts the start page shows.
    startShowRecent: true,
    startShowDemos: true,
    startShowModels: true,
    startShowBackground: true,
    startShowTransition: true,
    startShowTutorialBanner: true,
    startRecentCount: 8,
    // The start page's cards: where the user moved them (null: the default arrangement), and how
    // opaque the start page's background (animation or picture) is.
    startLayout: null,
    startBackgroundOpacity: 100,
    // Settings › Screen change: the 3D change between the start page and the main screen (ui/transition.js).
    screenTransition: 'flip',
    screenTransitionMs: 650,
    screenTransitionEase: 'smooth',
    screenTransitionDepth: 'normal',
    screenTransitionBack: true,
    // Settings › Popups: how a popup window comes in when shown; one kind for all, and each popup's own
    // ({ [popup kind]: kind | 'default' }, a missing popup follows the kind for all).
    popupTransition: 'zoom',
    popupTransitionMs: 380,
    popupTransitionEase: 'snappy',
    popupTransitionDepth: 'normal',
    popupTransitionKinds: {},
    showLeftPanel: true,
    showRightPanel: true,
    showStatusBar: true,
    // The bottom panel (Log: what the engine, the downloads and the Python jobs report).
    showBottomPanel: true,
    bottomHeight: 170,
    leftWidth: 320,
    rightWidth: 320,
    lastDirectory: null,
    restoreSession: true,
    confirmDelete: true,
    dateFormat: language === 'ko' ? 'iso' : 'us',
    showTime: false,
    statusClock: true,
    rowHeight: 26,
    tutorialOffered: false,
    /** The welcome popup at every start (its own check box and Settings › Start page). */
    showWelcome: true,
    tutorialDone: false,
    // ── the work views
    view: 'image',
    leftTab: 'model',
    rightTab: 'results',
    // ── inference (Settings › Inference, left panel)
    backend: 'wasm',
    conf: 0.25,
    iou: 0.7,
    maxDet: 300,
    agnostic: false,
    autoRun: true,
    // ── what the picture shows
    showBoxes: true,
    showLabels: true,
    showScores: true,
    showMasks: true,
    showKeypoints: true,
    showSkeleton: true,
    showTracks: true,
    showTrails: true,
    showTruth: true,
    maskOpacity: 45,
    lineWidth: 0,
    labelSize: 0,
    kptThreshold: 0.5,
    // ── video and tracking
    tracking: true,
    trackHigh: 0.5,
    trackLow: 0.1,
    trackBuffer: 30,
    videoEveryFrame: false,
    /** How a video fills its view: contain (all of it, proportions kept), cover, stretch, actual (100%). */
    videoFit: 'contain',
    pictureFit: 'contain',
    cameraId: '',
    // The web or stream addresses opened last in the Video view (newest first).
    videoAddresses: [],
    // ── the model used last ({ source: 'bundled' | 'file' | 'installed' | 'web', id, path, name })
    lastModel: null,
    compareModel: null,
    modelFilterFamily: 'all',
    modelFilterTask: 'all',
    // ── packages (Settings › Packages): installed when needed, from the settings or by themselves
    autoInstallPackages: true,
    torchVariant: 'cpu',
    pythonMode: 'managed',
    pythonPath: '',
    // ── training (desktop, Python)
    trainDataset: 'coco8',
    trainModel: 'yolo26n',
    trainFromScratch: false,
    trainEpochs: 10,
    trainImgsz: 640,
    trainBatch: 8,
    trainDevice: 'auto',
    trainWorkers: 2,
    trainOptimizer: 'auto',
    trainLr0: 0.01,
    trainPatience: 50,
    trainCache: false,
    trainAmp: true,
    trainMosaic: true,
    trainFliplr: 0.5,
    trainName: '',
    trainExportOnnx: true,
    // ── export (desktop, Python)
    exportFormat: 'onnx',
    exportImgsz: 640,
    exportHalf: false,
    exportDynamic: false,
    exportSimplify: true,
    exportOpset: 0,
    exportNms: false,
    exportSource: '',
    // ── validation and benchmark
    validateDataset: 'coco8',
    validateSplit: 'val',
    validateEngine: 'onnx',
    benchRuns: 20,
    benchWarmup: 3,
    benchBackends: ['wasm', 'webgpu'],
  };
}

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};
const clampFloat = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};
/** A remembered model: where it comes from and how to find it again. */
const modelRef = (value) => (value && typeof value === 'object' && typeof value.source === 'string' && (typeof value.id === 'string' || typeof value.path === 'string')
  ? { source: value.source, id: String(value.id ?? ''), path: String(value.path ?? ''), name: String(value.name ?? '') } : null);

/** Fills gaps and repairs out-of-range values. */
export function normalizeSettings(raw = {}, language) {
  // Only 'en' or 'ko' (a missing language gave Korean settings with the US date format).
  const base = defaultSettings(raw?.language === 'en' || raw?.language === 'ko' ? raw.language : language === 'en' ? 'en' : 'ko');
  const s = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  s.language = base.language; // an unknown stored language falls back like the defaults did (not always to 'ko')
  s.theme = THEME_IDS.includes(s.theme) ? s.theme : base.theme;
  s.customTheme = normalizeCustom(s.customTheme);
  s.fontFamily = typeof s.fontFamily === 'string' ? s.fontFamily : '';
  s.fontSize = clamp(s.fontSize, FONT_SIZE.min, FONT_SIZE.max, base.fontSize);
  s.fontWeight = FONT_WEIGHTS.includes(Number(s.fontWeight)) ? Number(s.fontWeight) : base.fontWeight;
  s.fontStyle = FONT_STYLES.includes(s.fontStyle) ? s.fontStyle : base.fontStyle;
  s.zoom = clamp(s.zoom, ZOOM.min, ZOOM.max, 100);
  s.backgroundKind = BACKGROUND_KINDS.includes(s.backgroundKind) ? s.backgroundKind : base.backgroundKind;
  s.animation = ANIMATIONS.includes(s.animation) ? s.animation : LEGACY_ANIMATIONS[s.animation] ?? base.animation;
  if (raw?.motionSpeed === undefined && raw?.animationSpeed !== undefined) s.motionSpeed = clamp(Number(raw.animationSpeed) / 3, MOTION_SPEED.min, MOTION_SPEED.max, MOTION_SPEED.def);
  delete s.animationSpeed;
  s.motionSpeed = clamp(s.motionSpeed, MOTION_SPEED.min, MOTION_SPEED.max, MOTION_SPEED.def);
  s.animationRandom = s.animationRandom !== false;
  // Seconds between automatic changes on the start page; 0 = never.
  s.animationInterval = ANIMATION_INTERVALS.includes(Number(s.animationInterval)) ? Number(s.animationInterval) : base.animationInterval;
  s.backgroundOpacity = clamp(s.backgroundOpacity, 0, 100, base.backgroundOpacity);
  s.backgroundFit = BACKGROUND_FITS.includes(s.backgroundFit) ? s.backgroundFit : base.backgroundFit;
  s.backgroundImage = typeof s.backgroundImage === 'string' && s.backgroundImage ? s.backgroundImage : null;
  s.lastDirectory = typeof s.lastDirectory === 'string' && s.lastDirectory ? s.lastDirectory : null;
  s.leftWidth = clamp(s.leftWidth, PANEL_MIN.left, PANEL_MAX, base.leftWidth);
  s.rightWidth = clamp(s.rightWidth, PANEL_MIN.right, PANEL_MAX, base.rightWidth);
  s.bottomHeight = clamp(s.bottomHeight, PANEL_MIN.bottom, 2000, base.bottomHeight);
  s.dateFormat = DATE_FORMATS.includes(s.dateFormat) ? s.dateFormat : base.dateFormat;
  s.rowHeight = clamp(s.rowHeight, 20, 44, 26);
  s.startRecentCount = Math.round(clamp(s.startRecentCount, 1, 10, 8));
  s.startBackgroundOpacity = Math.round(clamp(s.startBackgroundOpacity, 10, 100, 100));
  s.startLayout = s.startLayout && typeof s.startLayout === 'object' && !Array.isArray(s.startLayout) ? s.startLayout : null;
  s.view = VIEWS.includes(s.view) ? s.view : base.view;
  s.leftTab = ['model', 'params', 'classes'].includes(s.leftTab) ? s.leftTab : base.leftTab;
  s.rightTab = ['results', 'stats', 'info'].includes(s.rightTab) ? s.rightTab : base.rightTab;
  s.backend = BACKEND_IDS.includes(s.backend) ? s.backend : base.backend;
  s.conf = clampFloat(s.conf, 0.01, 0.99, base.conf);
  s.iou = clampFloat(s.iou, 0.05, 0.95, base.iou);
  s.maxDet = clamp(s.maxDet, 1, 1000, base.maxDet);
  s.maskOpacity = clamp(s.maskOpacity, 0, 100, base.maskOpacity);
  s.lineWidth = clamp(s.lineWidth, 0, 20, 0);
  s.labelSize = clamp(s.labelSize, 0, 64, 0);
  s.kptThreshold = clampFloat(s.kptThreshold, 0, 1, base.kptThreshold);
  s.trackHigh = clampFloat(s.trackHigh, 0.05, 0.95, base.trackHigh);
  s.trackLow = clampFloat(s.trackLow, 0.01, 0.9, base.trackLow);
  s.trackBuffer = clamp(s.trackBuffer, 1, 300, base.trackBuffer);
  s.cameraId = typeof s.cameraId === 'string' ? s.cameraId : '';
  s.videoAddresses = Array.isArray(s.videoAddresses) ? s.videoAddresses.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim().slice(0, 2000)).slice(0, 10) : [];
  s.lastModel = modelRef(s.lastModel);
  s.compareModel = modelRef(s.compareModel);
  s.modelFilterFamily = typeof s.modelFilterFamily === 'string' ? s.modelFilterFamily : 'all';
  s.modelFilterTask = typeof s.modelFilterTask === 'string' ? s.modelFilterTask : 'all';
  s.torchVariant = TORCH_VARIANT_IDS.includes(s.torchVariant) ? s.torchVariant : base.torchVariant;
  s.pythonMode = s.pythonMode === 'custom' ? 'custom' : 'managed';
  s.pythonPath = typeof s.pythonPath === 'string' ? s.pythonPath.trim() : '';
  s.trainDataset = typeof s.trainDataset === 'string' && s.trainDataset ? s.trainDataset : base.trainDataset;
  s.trainModel = typeof s.trainModel === 'string' && s.trainModel ? s.trainModel : base.trainModel;
  s.trainEpochs = clamp(s.trainEpochs, 1, 1000, base.trainEpochs);
  s.trainImgsz = IMAGE_SIZES.includes(Number(s.trainImgsz)) ? Number(s.trainImgsz) : base.trainImgsz;
  s.trainBatch = clamp(s.trainBatch, -1, 256, base.trainBatch);
  s.trainDevice = TRAIN_DEVICES.includes(s.trainDevice) ? s.trainDevice : base.trainDevice;
  s.trainWorkers = clamp(s.trainWorkers, 0, 32, base.trainWorkers);
  s.trainOptimizer = TRAIN_OPTIMIZERS.includes(s.trainOptimizer) ? s.trainOptimizer : base.trainOptimizer;
  s.trainLr0 = clampFloat(s.trainLr0, 0.00001, 1, base.trainLr0);
  s.trainPatience = clamp(s.trainPatience, 0, 1000, base.trainPatience);
  s.trainFliplr = clampFloat(s.trainFliplr, 0, 1, base.trainFliplr);
  s.trainName = typeof s.trainName === 'string' ? s.trainName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) : '';
  s.exportFormat = EXPORT_FORMATS.includes(s.exportFormat) ? s.exportFormat : base.exportFormat;
  s.exportImgsz = IMAGE_SIZES.includes(Number(s.exportImgsz)) ? Number(s.exportImgsz) : base.exportImgsz;
  s.exportOpset = clamp(s.exportOpset, 0, 22, 0);
  s.exportSource = typeof s.exportSource === 'string' ? s.exportSource : '';
  s.validateDataset = typeof s.validateDataset === 'string' && s.validateDataset ? s.validateDataset : base.validateDataset;
  s.validateSplit = ['val', 'train', 'test'].includes(s.validateSplit) ? s.validateSplit : 'val';
  s.validateEngine = s.validateEngine === 'python' ? 'python' : 'onnx';
  s.benchRuns = clamp(s.benchRuns, 1, 500, base.benchRuns);
  s.benchWarmup = clamp(s.benchWarmup, 0, 50, base.benchWarmup);
  s.benchBackends = Array.isArray(s.benchBackends) ? s.benchBackends.filter((b) => BACKEND_IDS.includes(b)) : [...base.benchBackends];
  if (!s.benchBackends.length) s.benchBackends = ['wasm'];
  for (const key of ['showStartPage', 'showLeftPanel', 'showRightPanel', 'showBottomPanel', 'showStatusBar', 'restoreSession', 'confirmDelete', 'showTime', 'statusClock', 'tutorialOffered', 'showWelcome', 'tutorialDone', 'animationOnStartOnly',
    'startShowRecent', 'startShowDemos', 'startShowModels', 'startShowBackground', 'startShowTransition', 'startShowTutorialBanner',
    'agnostic', 'autoRun', 'showBoxes', 'showLabels', 'showScores', 'showMasks', 'showKeypoints', 'showSkeleton', 'showTracks', 'showTrails', 'showTruth',
    'tracking', 'videoEveryFrame', 'autoInstallPackages', 'trainFromScratch', 'trainCache', 'trainAmp', 'trainMosaic', 'trainExportOnnx',
    'exportHalf', 'exportDynamic', 'exportSimplify', 'exportNms']) {
    s[key] = typeof s[key] === 'boolean' ? s[key] : base[key];
  }
  s.videoFit = FIT_MODES.includes(s.videoFit) ? s.videoFit : base.videoFit;
  s.pictureFit = FIT_MODES.includes(s.pictureFit) ? s.pictureFit : base.pictureFit;
  s.screenTransition = TRANSITION_KINDS.includes(s.screenTransition) ? s.screenTransition : base.screenTransition;
  s.screenTransitionMs = clamp(s.screenTransitionMs, SCREEN_MS.min, SCREEN_MS.max, base.screenTransitionMs);
  s.screenTransitionEase = TRANSITION_EASES.includes(s.screenTransitionEase) ? s.screenTransitionEase : base.screenTransitionEase;
  s.screenTransitionDepth = TRANSITION_DEPTHS.includes(s.screenTransitionDepth) ? s.screenTransitionDepth : base.screenTransitionDepth;
  s.screenTransitionBack = typeof s.screenTransitionBack === 'boolean' ? s.screenTransitionBack : base.screenTransitionBack;
  s.popupTransition = TRANSITION_KINDS.includes(s.popupTransition) ? s.popupTransition : base.popupTransition;
  s.popupTransitionMs = clamp(s.popupTransitionMs, POPUP_MS.min, POPUP_MS.max, base.popupTransitionMs);
  s.popupTransitionEase = TRANSITION_EASES.includes(s.popupTransitionEase) ? s.popupTransitionEase : base.popupTransitionEase;
  s.popupTransitionDepth = TRANSITION_DEPTHS.includes(s.popupTransitionDepth) ? s.popupTransitionDepth : base.popupTransitionDepth;
  // Only known values, and no 'default' entries (a missing popup follows the kind for all).
  const own = s.popupTransitionKinds && typeof s.popupTransitionKinds === 'object' && !Array.isArray(s.popupTransitionKinds) ? s.popupTransitionKinds : {};
  s.popupTransitionKinds = Object.fromEntries(Object.entries(own).filter(([name, value]) => /^[a-z]+$/.test(name) && value !== POPUP_DEFAULT && TRANSITION_KINDS.includes(value)));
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

/** The next drawing zoom step in or out from `value`. */
export function zoomStep(value, direction) {
  const steps = CANVAS_ZOOM.steps;
  if (direction > 0) return steps.find((step) => step > value) ?? steps[steps.length - 1];
  return [...steps].reverse().find((step) => step < value) ?? steps[0];
}

// ───────────────────────── a new installation

/** Remembers which installation's reset was done (the installer leaves a new token each time). */
export const INSTALL_RESET_KEY = 'myyoloworks.installReset';
/** Stored lists that are the user's own data, kept by a new installation. */
const KEEP_KEYS = [RECENT_KEY, RECENT_DIRS_KEY, SESSION_KEY, 'myyoloworks.history.v1'];
/** Settings that are the user's data rather than preferences: the Python environment, the last model, background image, tutorial history. */
const KEEP_SETTINGS = ['pythonMode', 'pythonPath', 'torchVariant', 'lastModel', 'backgroundImage', 'backgroundName', 'lastDirectory', 'tutorialOffered', 'tutorialDone'];

/**
 * After the installer ran (it hands over `token`): every preference goes back to its default —
 * theme, fonts, zoom, panels, view options, popup places, print choices — while recent files and
 * folders, the Python environment choice and the background image stay. Done once per token. Returns whether anything was reset.
 */
export function resetForNewInstall(storage, token) {
  if (!storage || !token) return false;
  try {
    if (storage.getItem(INSTALL_RESET_KEY) === String(token)) return false;
    let saved = {};
    try { saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}') ?? {}; } catch { /* unreadable: nothing to keep */ }
    const keys = [];
    for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
    for (const key of keys) if (key?.startsWith('myyoloworks.') && !KEEP_KEYS.includes(key)) storage.removeItem(key);
    const kept = Object.fromEntries(KEEP_SETTINGS.filter((key) => key in saved).map((key) => [key, saved[key]]));
    if (Object.keys(kept).length) storage.setItem(STORAGE_KEY, JSON.stringify(kept));
    storage.setItem(INSTALL_RESET_KEY, String(token));
    return true;
  } catch {
    return false;
  }
}
