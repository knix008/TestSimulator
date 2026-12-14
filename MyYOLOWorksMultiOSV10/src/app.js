// Main window: the title row with the menus, the toolbar, the work views in the middle (Image, Video,
// Batch, Dataset, Validate, Train, Benchmark, Compare, Export, Model), the left panel (Model,
// Parameters, Classes), the right panel (Results, Statistics, Info), the Log at the bottom and the
// status bar. The YOLO models run in the program itself (ONNX Runtime, yolo/engine.js) on the web and
// on the desktop; training, export and Ultralytics' own validation use the program's Python
// environment (desktop), which Settings › Packages installs, repairs and removes.
import { getCurrentWebview, getCurrentWindow } from './platform/tauriapi.js';
import { addRecent, loadRecent, loadRecentDirs, removeRecent, storeRecent, storeRecentDirs } from './domain/recent.js';
import {
  ANIMATIONS, BACKEND_IDS, loadSettings, motionFactor, PANEL_MAX, PANEL_MIN, BOTTOM_MAX_SHARE, RECENT_DIRS_KEY, RECENT_KEY, STORAGE_KEY, storeSettings, VIEWS, ZOOM, zoomStep, defaultSettings,
  FIT_ICONS,
  FIT_MODES,
} from './domain/settings.js';
import { switchFlag } from './flags.js';
import { dateTimeText, getLanguage, later, setLanguage, t, timeText } from './i18n.js';
import { animationIcon, icon } from './icons.js';
import * as native from './platform/native.js';
import { PopupHost } from './platform/popups.js';
import { applyFont, applyTheme, CUSTOM, DARK_THEMES, LIGHT_THEMES, resolveTheme, SYSTEM, themeName } from './themes.js';
import { escapeHtml, frameThrottle, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { startPageHtml } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { captureScreen, dropCapture, playScreen, popupOptions, screenChanging, screenOptions } from './ui/transition.js';
import { leftPanelHtml, logFoldedHtml, logPanelHtml, panelRailHtml, rightPanelHtml, SHOW_TOGGLES, taskIcon } from './ui/panels.js';
import { docPrintParams } from './ui/docprint.js';
import { availableBackends as engineBackends, runtimeThreads, YoloEngine } from './yolo/engine.js';
import { BUNDLED_MODELS, DATASETS, SAMPLE_VIDEOS, datasetById, FAMILY_LABELS, formatBytes, MODELS, modelById, PYTHON_BUILDS, pythonBuildUrl, RUNTIME_PACKAGES, TORCH_VARIANTS, ULTRALYTICS_VERSION } from './yolo/catalog.js';
import { classColor, drawLabels } from './yolo/draw.js';
import { isImageName, isVideoName } from './yolo/dataset.js';
import { baseName, bundledModelRef, bundledDataset, extensionOf, fileListDataset, folderDataset, readBytes, sampleImageRefs, sampleVideoRefs, checkSampleVideos } from './yolo/source.js';
import { resultRecord, toJson } from './yolo/formats.js';
import { DOC_KINDS, docWindowTitle } from './domain/helpdocs.js';
import { ImageView } from './views/image.js';
import { VideoView } from './views/video.js';
import { BatchView } from './views/batch.js';
import { DatasetView } from './views/dataset.js';
import { ValidateView } from './views/validate.js';
import { TrainView } from './views/train.js';
import { BenchmarkView } from './views/benchmark.js';
import { CompareView } from './views/compare.js';
import { ExportView } from './views/export.js';
import { ModelView } from './views/model.js';
import { watchCards } from './ui/cardfit.js';

const root = document.querySelector('#app');
const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const popups = new PopupHost();
popups.effect = (kind) => popupOptions(state.settings, kind);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const VERSION = native.BUILD.version;
const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;
const newId = () => Math.random().toString(36).slice(2, 10);

/** The work views, their icons and the classes that draw them. */
const VIEW_DEFS = {
  image: { icon: 'picture', make: (app) => new ImageView(app) },
  video: { icon: 'video', make: (app) => new VideoView(app) },
  batch: { icon: 'batch', make: (app) => new BatchView(app) },
  dataset: { icon: 'dataset', make: (app) => new DatasetView(app) },
  validate: { icon: 'validate', make: (app) => new ValidateView(app) },
  train: { icon: 'train', make: (app) => new TrainView(app) },
  benchmark: { icon: 'benchmark', make: (app) => new BenchmarkView(app) },
  compare: { icon: 'compare', make: (app) => new CompareView(app) },
  export: { icon: 'exportModel', make: (app) => new ExportView(app) },
  model: { icon: 'model', make: (app) => new ModelView(app) },
};

const state = {
  settings: loadSettings(globalThis.localStorage),
  recent: loadRecent(globalThis.localStorage),
  recentDirs: loadRecentDirs(globalThis.localStorage),
  showStart: true,
  views: {},
  view: null,
  current: null,
  highlight: -1,
  history: [],
  log: [],
  notice: null,
  busy: false,
  openMenu: null,
  lastMenuClose: { name: null, at: 0 },
  menuButton: null,
  nextMenuButton: null,
  maximized: false,
  minWidth: 0,
  quitting: false,
  pointer: null,
  zoom: 100,
  dynamicMenus: new Map(),
  /** Classes that count (a Set of class numbers), or null for all. */
  classFilter: null,
  classQuery: '',
  backends: null,
  runtime: '',
  loadingModel: false,
  /** Desktop: the Python environment, the installed models and datasets (env_status). */
  env: null,
  /** Web: model files the user opened, kept in the browser. */
  webModels: [],
  /** Datasets the user opened from a folder this session: id → Dataset. */
  userDatasets: new Map(),
  progressText: '',
  job: null,
};

const engine = new YoloEngine();

// ───────────────────────── notices, errors, log

let noticeTimer = 0;
function notify(kind, text) {
  state.notice = { kind, text, at: Date.now() };
  renderStatus();
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, kind === 'error' ? 12000 : 6000);
}

// `text` may be a function: the entry is then written again in the current language each time
// the log is shown, so switching the language translates the lines already there.
function log(text, kind = 'info') {
  const at = new Date();
  state.log.push({
    kind,
    get time() { return timeText(at, true); },
    get text() { return String(typeof text === 'function' ? text() : text); },
  });
  if (state.log.length > 2000) state.log.splice(0, state.log.length - 2000);
  renderLog();
}

function formatError(error) {
  const text = native.errorText(error);
  if (/^[a-z]+\.[a-zA-Z.]+$/.test(text) && t(text) !== text) return { message: t(text), detail: error?.detail ?? '' };
  return { message: text, detail: error?.detail ?? (error?.stack && !String(error.stack).startsWith(text) ? error.stack : error?.stack?.split('\n').slice(1).join('\n') ?? '') };
}

/** Shows an error in its own popup (details can be copied), in the status bar and in the log. */
function showError(titleKey, error, context = '') {
  const { message, detail } = formatError(error);
  console.error(titleKey, error);
  notify('error', `${t(titleKey)}: ${message}`);
  log(`${t(titleKey)}: ${message}`, 'error');
  const info = state.info;
  return popups.open('error', {
    title: t(titleKey), message, detail: detail ?? '', context, time: dateTimeText(new Date()),
    app: info ? `${info.name} ${info.version} (${info.web ? 'web' : `${info.os}/${info.arch}`}, ${info.commit})` : `MyYOLOWorks ${VERSION}`,
  });
}

window.addEventListener('error', (event) => showError('error.unexpected', event.error ?? event.message, event.filename ? `${event.filename}:${event.lineno}` : ''));
window.addEventListener('unhandledrejection', (event) => showError('error.unexpected', event.reason));

// ───────────────────────── models

/** A remembered model → the key that names it in lists. */
const modelKey = (ref) => (ref ? `${ref.source}:${ref.id || ref.path || ref.name}` : '');

/** Every model one can pick now: bundled, installed (desktop, converted to ONNX), and the user's files. */
function modelChoices() {
  const out = BUNDLED_MODELS.map((b) => {
    const m = modelById(b.id);
    return { key: `bundled:${b.id}`, source: 'bundled', task: b.task, label: m?.label ?? b.id, note: t('model.bundledNote'), ref: { kind: 'bundled', path: `models/${b.file}`, name: b.file, store: { source: 'bundled', id: b.id } } };
  });
  for (const m of state.env?.models ?? []) {
    if (!m.onnx) continue;
    const cat = modelById(m.id);
    out.push({ key: `installed:${m.id}`, source: 'installed', task: cat?.task ?? 'detect', label: cat?.label ?? m.id, note: FAMILY_LABELS[cat?.family] ?? '', tip: m.onnx, ref: { kind: 'path', path: m.onnx, name: baseName(m.onnx), store: { source: 'installed', id: m.id, path: m.onnx } } });
  }
  for (const item of state.recent.filter((r) => r.kind === 'model')) {
    if (item.web) {
      out.push({ key: `web:${item.path}`, source: 'file', task: item.task ?? 'detect', label: item.title || item.path, note: t('model.browserNote'), ref: { kind: 'web', name: item.path, store: { source: 'web', id: item.path, name: item.path } } });
    } else if (/\.onnx$/i.test(item.path)) {
      out.push({ key: `file:${item.path}`, source: 'file', task: item.task ?? 'detect', label: item.title || baseName(item.path), note: '', tip: item.path, ref: { kind: 'path', path: item.path, name: baseName(item.path), store: { source: 'file', path: item.path, name: baseName(item.path) } } });
    }
  }
  return out;
}

const currentModelKey = () => modelKey(state.settings.lastModel);

/** The bytes of a model choice's ref. */
async function modelBytes(ref) {
  if (ref.kind === 'web') {
    const bytes = await native.loadWebModel(ref.name);
    if (!bytes) throw new Error(t('error.modelGone', { name: ref.name }));
    return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  }
  return readBytes(ref);
}

/** Loads a model (a choice's ref) into the engine and tells every view. */
// Only one model is held at a time: loading another ends the previous one's worker, which gives its
// memory back. A progress window shows each step when the switch takes more than a moment.
const LOAD_STEPS = { read: 0.05, release: 0.25, runtime: 0.35, session: 0.6, warmup: 0.85 };
/** Reads a model (a choice's ref) and loads it into `target` (an engine), with the progress window. */
function loadInto(target, ref, name = ref.name ?? 'model.onnx') {
  const backend = state.settings.backend;
  return withProgress('progress.model', name, async (op, report) => {
    const step = (stage) => report({ fraction: LOAD_STEPS[stage], text: t(`progress.model.${stage}`, { backend: t(`backend.${backend}`) }) });
    step('read');
    const bytes = await modelBytes(ref);
    const t0 = performance.now();
    const loaded = await target.load(bytes, { name, backend, onStage: step, warmup: true });
    report({ fraction: 1, text: t('progress.model.done') });
    log(later('log.model', { name: target.name, task: () => t(`task.${loaded.task}`), ms: Math.round(performance.now() - t0), backend: ((b) => () => t(`backend.${b}`))(target.backend) }), 'success');
    return loaded;
  });
}

async function loadModel(ref, { quiet = false, forRun = false } = {}) {
  state.loadingModel = true;
  renderLeft();
  renderToolbarState();
  try {
    const model = await loadInto(engine, ref);
    state.runtime = engine.runtime || state.runtime;
    if (engine.fellBack) notify('info', t('notice.fellBack', { backend: t(`backend.${state.settings.backend}`) }));
    else if (!quiet) notify('success', t('notice.modelLoaded', { name: engine.name }));
    state.classFilter = null;
    updateSettings({ lastModel: ref.store ?? null }, { quiet: true });
    state.current = null;
    state.history = [];
    // Loaded for a run that is starting (no model yet): the views keep going. Otherwise a new model
    // takes the old results away and waits for Run.
    if (!forRun) for (const view of Object.values(state.views)) view.modelChanged?.(model);
    detectBackends();
    return engine;
  } catch (error) {
    showError('error.model', error, ref.name ?? '');
    return null;
  } finally {
    state.loadingModel = false;
    renderPanels();
    renderStatus();
    renderToolbarState();
  }
}

/** The model's name for the bars: the loaded one, else the one that loads when first needed. */
function modelName() {
  if (engine.loaded) return engine.name;
  const choices = modelChoices();
  const choice = choices.find((c) => c.key === currentModelKey()) ?? choices.find((c) => c.key === 'bundled:yolo26n');
  return choice?.ref.name ?? '';
}

/**
 * Which backends this browser has. Asking for a GPU adapter starts the GPU's machinery, so it is
 * asked only once a model is in use, or when a list of backends is shown.
 */
let backendsAsked = null;
function detectBackends() {
  backendsAsked ??= engineBackends().then((list) => {
    state.backends = list;
    log(later('log.backends', { list: () => list.map((b) => t(`backend.${b}`)).join(', ') }));
    renderLeft();
    renderToolbarState();
    return list;
  }).catch(() => null);
  return backendsAsked;
}

/** The engine with a model in it: the remembered one, else the bundled YOLO26n. */
async function ensureModel({ quiet = false } = {}) {
  if (engine.loaded) return engine;
  if (state.loadingModel) {
    while (state.loadingModel) await new Promise((resolve) => setTimeout(resolve, 50));
    return engine.loaded ? engine : null;
  }
  const choices = modelChoices();
  const remembered = choices.find((c) => c.key === currentModelKey());
  const choice = remembered ?? choices.find((c) => c.key === 'bundled:yolo26n');
  if (!choice) { if (!quiet) notify('info', t('notice.noModel')); return null; }
  return loadModel(choice.ref, { quiet: true, forRun: true });
}

async function loadModelKey(key) {
  const choice = modelChoices().find((c) => c.key === key);
  if (choice) await loadModel(choice.ref);
}

/** A model file chosen by the user: ONNX loads at once; PyTorch (.pt) is turned into ONNX first (desktop). */
async function openModelFile() {
  if (desktop) {
    const [path] = await native.chooseFiles(state.settings.lastDirectory, native.OPEN_FILTERS.model, false);
    if (!path) return;
    await openModelPath(path);
    return;
  }
  const [file] = await native.pickWithInput('.onnx', false);
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  await native.storeWebModel(file.name, bytes);
  rememberRecent({ path: file.name, title: file.name, kind: 'model', web: true });
  await loadModel({ kind: 'bytes', bytes, name: file.name, store: { source: 'web', id: file.name, name: file.name } });
}

async function openModelPath(path) {
  rememberDirectory(directoryOf(path));
  if (/\.pt$/i.test(path)) {
    if (!(await ensurePython())) return;
    const result = await pythonJob({ kind: 'export', model: path, format: 'onnx', imgsz: 640, simplify: true }).catch((error) => { showError('error.export', error); return null; });
    if (!result?.path) return;
    path = result.path;
  }
  rememberRecent({ path, title: baseName(path), kind: 'model' });
  await loadModel({ kind: 'path', path, name: baseName(path), store: { source: 'file', path, name: baseName(path) } });
}

const loadModelPath = (path) => openModelPath(path);

/** The path of the current model on this computer (for Python), or null. */
function currentModelPath() {
  const ref = state.settings.lastModel;
  if (!ref) return null;
  if (ref.source === 'installed') {
    const m = state.env?.models?.find((x) => x.id === ref.id);
    return m?.pt ?? m?.onnx ?? null;
  }
  if (ref.source === 'file') return ref.path;
  if (ref.source === 'bundled' && state.env?.resources) return `${state.env.resources}/models/${BUNDLED_MODELS.find((b) => b.id === ref.id)?.file}`;
  return null;
}

function predictOptions() {
  const s = state.settings;
  return { conf: s.conf, iou: s.iou, maxDet: s.maxDet, agnostic: s.agnostic, classes: state.classFilter ? [...state.classFilter] : null };
}

function drawOptions() {
  const s = state.settings;
  return {
    boxes: s.showBoxes, labels: s.showLabels, scores: s.showScores, masks: s.showMasks, keypoints: s.showKeypoints, skeleton: s.showSkeleton,
    tracks: s.showTracks, trails: s.showTrails, lineWidth: s.lineWidth, fontSize: s.labelSize, maskOpacity: s.maskOpacity / 100, kptThreshold: s.kptThreshold,
  };
}

/** Dataset labels drawn over a picture (dashed, so they differ from the model's boxes). */
function drawTruth(ctx, labels, width, height, { solid = false } = {}) {
  if (!labels?.length) return;
  if (solid) {
    const lw = Math.max(2, Math.round((width + height) / 2 * 0.004));
    for (const l of labels) {
      ctx.strokeStyle = classColor(l.cls);
      ctx.lineWidth = lw;
      const pts = l.points ?? l.polygon;
      if (pts) { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke(); if (l.polygon) { ctx.globalAlpha = 0.25; ctx.fillStyle = classColor(l.cls); ctx.fill(); ctx.globalAlpha = 1; } } else { const [x1, y1, x2, y2] = l.box; ctx.strokeRect(x1, y1, x2 - x1, y2 - y1); }
      if (l.keypoints) for (const [x, y, v] of l.keypoints) if (v > 0) { ctx.fillStyle = '#ff8000'; ctx.beginPath(); ctx.arc(x, y, lw * 1.3, 0, Math.PI * 2); ctx.fill(); }
    }
    return;
  }
  drawLabels(ctx, labels, width, height);
}

/** The five best classes written on a classified picture. */
function drawTopClasses(ctx, result, width, height) {
  const fs = Math.max(14, Math.round(Math.min(width, height) / 22));
  ctx.save();
  ctx.font = `600 ${fs}px system-ui, sans-serif`;
  const rows = result.top.map((x) => `${x.name} ${x.score.toFixed(2)}`);
  const w = Math.max(...rows.map((r) => ctx.measureText(r).width)) + fs;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(fs * 0.5, fs * 0.5, w, rows.length * fs * 1.35 + fs * 0.4);
  rows.forEach((r, i) => { ctx.fillStyle = i ? '#ffffff' : '#7CFFB2'; ctx.fillText(r, fs, fs * 0.5 + fs * (1.15 + i * 1.35)); });
  ctx.restore();
}

/** A view reports a new result: the right panel, the status bar and the class counts follow. */
function setCurrent(current, { quiet = false } = {}) {
  state.current = current;
  state.highlight = -1;
  if (current?.timing) {
    state.history.push(current.timing.total);
    if (state.history.length > 60) state.history.shift();
  }
  if (current && !current.video) log(current.result.task === 'classify'
    ? later('log.classified', { name: current.name, top: current.result.top[0]?.name ?? '', score: (current.result.top[0]?.score ?? 0).toFixed(3), ms: current.timing.total.toFixed(1) })
    : later('log.detected', { name: current.name, n: current.result.detections.length, ms: current.timing.total.toFixed(1) }));
  if (quiet) return;
  renderRight();
  if (state.settings.leftTab === 'classes') renderLeft();
  renderStatus();
  renderToolbarState();
}

// ───────────────────────── the Python environment (desktop)

const pythonReady = () => Boolean(state.env?.python?.installed && state.env?.torch?.installed && state.env?.ultralytics?.installed);

function pythonState() {
  const e = state.env;
  if (!desktop) return { ready: false, summary: t('env.webOnly') };
  if (!e) return { ready: false, summary: t('env.checking') };
  return { ready: pythonReady(), summary: pythonReady() ? `Python ${e.python.version} · PyTorch ${e.torch.version} · Ultralytics ${e.ultralytics.version}` : t('env.missingSummary') };
}

async function refreshEnv() {
  if (!desktop) return null;
  try {
    state.env = await native.invoke('env_status', { pythonPath: state.settings.pythonMode === 'custom' ? state.settings.pythonPath : null });
  } catch (error) {
    log(`env: ${native.errorText(error)}`, 'error');
  }
  for (const view of Object.values(state.views)) view.pythonChanged?.();
  postEnv();
  renderLeft();
  return state.env;
}

/** What the settings window shows on its Packages, Models and Datasets pages. */
function envForPopup() {
  return {
    desktop,
    env: state.env,
    catalog: { python: PYTHON_BUILDS, torch: TORCH_VARIANTS, packages: RUNTIME_PACKAGES, ultralytics: ULTRALYTICS_VERSION },
    webModels: state.recent.filter((r) => r.kind === 'model' && r.web).map((r) => r.path),
    job: state.job ? { kind: state.job.kind, text: state.progressText } : null,
    current: currentModelKey(),
  };
}

function postEnv() { if (popups.isOpen('settings')) popups.post('settings', { type: 'env-status', status: envForPopup() }); }

let envOps = 0;

/**
 * What env_install installs (the catalog is kept here, not in Rust): the Python build of this computer,
 * the PyTorch index of the chosen build (macOS: the default index), and the pip packages.
 */
function installPlan() {
  const key = state.env?.platformKey ?? '';
  const build = PYTHON_BUILDS[key] ?? null;
  const mac = key.startsWith('macos');
  const variant = mac ? 'default' : (state.settings.torchVariant === 'default' ? 'cpu' : state.settings.torchVariant);
  return {
    python: build ? { url: pythonBuildUrl(build.file), sha256: build.sha256, bytes: build.bytes } : null,
    pythonPath: state.settings.pythonMode === 'custom' ? state.settings.pythonPath : null,
    torchIndex: TORCH_VARIANTS.find((v) => v.id === variant)?.index ?? '',
    torchVariant: variant,
    ultralytics: RUNTIME_PACKAGES.find((p) => p.id === 'ultralytics')?.pip ?? [`ultralytics==${ULTRALYTICS_VERSION}`],
  };
}
/** One package step (python, torch, ultralytics, all) installed or removed, with progress in the settings window and a progress popup. */
async function envStep(action, step, extra = {}) {
  const op = `env-${++envOps}`;
  const label = t(`env.step.${step}`);
  try {
    await withProgress(action === 'remove' ? 'progress.remove' : 'progress.install', label, async (pop) => {
      const stop = await native.listen('pkg-progress', (p) => {
        if (p.op !== pop && p.op !== op) return;
        state.progressText = p.text ?? '';
        renderStatus();
        if (popups.isOpen('settings')) popups.post('settings', { type: 'env-progress', ...p });
      });
      try {
        if (action === 'remove') await native.invoke('env_remove', { step, pythonPath: state.settings.pythonMode === 'custom' ? state.settings.pythonPath : null });
        else await native.invoke('env_install', { step, op: pop, plan: installPlan(), ...extra });
      } finally { stop(); }
    }, { cancel: () => native.invoke('env_cancel', {}).catch(() => {}) });
    log(later(action === 'remove' ? 'log.removed' : 'log.installed', { name: label }), 'success');
    return true;
  } catch (error) {
    if (!/cancel/i.test(native.errorText(error))) showError(action === 'remove' ? 'error.remove' : 'error.install', error, label);
    return false;
  } finally {
    state.progressText = '';
    await refreshEnv();
  }
}

/** The Python environment, installed first when it is missing (Settings › Packages › install by itself, or asked). */
async function ensurePython() {
  if (!desktop) { notify('info', t('env.webOnly')); return false; }
  if (!state.env) await refreshEnv();
  if (pythonReady()) return true;
  if (!state.settings.autoInstallPackages) {
    const choice = await ask({ icon: 'package', title: t('env.askTitle'), message: t('env.askMessage'), buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'settings', label: t('env.openSettings'), icon: 'gear' }, { id: 'install', label: t('env.install'), icon: 'download', primary: true }] });
    if (choice === 'settings') { openSettings('packages'); return false; }
    if (choice !== 'install') return false;
  }
  log(later('log.autoInstall'));
  return envStep('install', 'all');
}

/** The .pt weights of a catalog model on this computer (downloaded when missing). */
async function ensureWeights(id) {
  const have = state.env?.models?.find((m) => m.id === id && m.pt);
  if (have) return have.pt;
  const m = modelById(id);
  if (!m) { notify('error', t('error.unknownModel', { id })); return null; }
  try {
    const path = await withProgress('progress.download', m.label, (op) => native.invoke('model_download', { id: m.id, url: m.url, sha256: m.sha256, bytes: m.bytes, op }), { cancel: () => native.invoke('env_cancel', {}).catch(() => {}) });
    log(later('log.downloaded', { name: m.label, size: formatBytes(m.bytes) }), 'success');
    await refreshEnv();
    return path;
  } catch (error) {
    showError('error.download', error, m.url);
    return null;
  }
}

/** A catalog model ready to run here: its weights downloaded and turned into ONNX (desktop). */
async function installModel(id, { load = false } = {}) {
  const m = modelById(id);
  if (!m) return false;
  const pt = await ensureWeights(id);
  if (!pt) return false;
  if (!(await ensurePython())) return false;
  try {
    const result = await pythonJob({ kind: 'export', model: pt, format: 'onnx', imgsz: m.imgsz, simplify: true, into_models: true });
    log(later('log.converted', { name: m.label }), 'success');
    await refreshEnv();
    if (load && result?.path) await loadModel({ kind: 'path', path: result.path, name: baseName(result.path), store: { source: 'installed', id, path: result.path } });
    return true;
  } catch (error) {
    if (!error?.cancelled) showError('error.export', error, m.label);
    return false;
  }
}

async function removeModel(id) {
  try {
    await native.invoke('model_remove', { id });
    log(later('log.removed', { name: modelById(id)?.label ?? id }));
  } catch (error) { showError('error.remove', error, id); }
  await refreshEnv();
}

async function installDataset(id) {
  const d = datasetById(id);
  if (!d || d.bundled) return null;
  try {
    const dir = await withProgress('progress.download', id, (op) => native.invoke('dataset_download', { id, url: d.url, sha256: d.sha256, bytes: d.bytes, op }), { cancel: () => native.invoke('env_cancel', {}).catch(() => {}) });
    log(later('log.downloaded', { name: id, size: formatBytes(d.bytes) }), 'success');
    await refreshEnv();
    return dir;
  } catch (error) {
    showError('error.download', error, d.url);
    return null;
  }
}

async function removeDataset(id) {
  try { await native.invoke('dataset_remove', { id }); log(later('log.removed', { name: id })); } catch (error) { showError('error.remove', error, id); }
  await refreshEnv();
}

/**
 * A Python job (train, val, export) in the program's environment: its events go to `onEvent`, its log
 * lines to the Log panel; resolves with the result, rejects with the error (or { cancelled }).
 */
async function pythonJob(job, onEvent = (_event) => {}) {
  if (!(await ensurePython())) throw Object.assign(new Error(t('env.notReady')), { cancelled: true });
  if (state.job) throw new Error(t('error.jobRunning'));
  const id = `job-${newId()}`;
  state.job = { id, kind: job.kind };
  renderStatus();
  log(later('log.jobStart', { kind: () => t(`job.${job.kind}`) }));
  return new Promise((resolve, reject) => {
    let stop = null;
    const finish = () => { stop?.(); state.job = null; state.progressText = ''; renderStatus(); postEnv(); };
    native.listen('job-event', (ev) => {
      if (ev.id !== id) return;
      if (ev.type === 'log') { log(ev.text, ev.level ?? 'info'); return; }
      if (ev.type === 'progress') { state.progressText = ev.text ?? ''; renderStatus(); }
      if (ev.type === 'epoch') { state.progressText = t('train.epochDone', { n: ev.epoch, total: ev.epochs }); renderStatus(); }
      if (ev.type === 'result') { finish(); log(later('log.jobDone', { kind: () => t(`job.${job.kind}`) }), 'success'); resolve(ev.result ?? {}); return; }
      if (ev.type === 'error') { finish(); reject(Object.assign(new Error(ev.message ?? 'error'), { detail: ev.detail ?? '' })); return; }
      if (ev.type === 'cancelled') { finish(); log(later('log.jobCancelled', { kind: () => t(`job.${job.kind}`) }), 'warn'); reject(Object.assign(new Error(t('log.jobCancelled', { kind: t(`job.${job.kind}`) })), { cancelled: true })); return; }
      onEvent(ev);
    }).then((unlisten) => {
      stop = unlisten;
      return native.invoke('job_start', { id, job: { ...job, models_dir: state.env?.dirs?.models ?? null }, pythonPath: state.settings.pythonMode === 'custom' ? state.settings.pythonPath : null });
    }).catch((error) => { finish(); reject(error); });
  });
}

function cancelPython() {
  if (state.job) native.invoke('job_cancel', { id: state.job.id }).catch(() => {});
}

// ───────────────────────── datasets

/** The datasets the forms offer: bundled, downloaded (desktop) and opened from a folder. */
function datasetChoices() {
  const installed = new Set((state.env?.datasets ?? []).map((d) => d.id));
  const out = DATASETS.filter((d) => d.bundled || installed.has(d.id)).map((d) => ({ id: d.id, label: `${d.id} · ${t(`task.${d.task}`)}${d.bundled ? '' : ` · ${t('dataset.downloaded')}`}`, task: d.task }));
  for (const [id, ds] of state.userDatasets) out.push({ id, label: `${ds.name} · ${t('dataset.folder')}`, task: ds.task });
  return out;
}

async function openDataset(id) {
  if (state.userDatasets.has(id)) return state.userDatasets.get(id);
  const entry = datasetById(id);
  if (entry?.bundled) return bundledDataset(id);
  const installed = state.env?.datasets?.find((d) => d.id === id);
  if (installed) return folderDataset(installed.dir, { id });
  throw new Error(t('error.datasetMissing', { id }));
}

/** A dataset folder chosen by the user (desktop: a folder; web: a folder through the browser). */
async function pickDataset() {
  try {
    let ds;
    if (desktop) {
      const dir = await native.chooseFolder(state.settings.lastDirectory);
      if (!dir) return null;
      ds = await withProgress('progress.dataset', baseName(dir), () => folderDataset(dir));
      ds.yamlPath = ds.files.find((f) => /(^|\/)data\.ya?ml$/i.test(f.rel))?.ref.path ?? null;
      rememberDirectory(dir, 'dataset');
    } else {
      const files = await pickFolderWeb();
      if (!files.length) return null;
      ds = await fileListDataset(files);
    }
    state.userDatasets.set(ds.id, ds);
    log(later('log.dataset', { name: ds.name, n: ds.files.length }));
    return ds;
  } catch (error) {
    showError('error.dataset', error);
    return null;
  }
}

/** The data.yaml path Python reads for a dataset (bundled ones are copied to a writable place first). */
async function datasetYamlPath(id) {
  const user = state.userDatasets.get(id);
  if (user) return user.yamlPath ?? null;
  const entry = datasetById(id);
  if (!entry) return null;
  if (entry.bundled) {
    try { return await native.invoke('dataset_prepare', { id }); } catch (error) { showError('error.dataset', error, id); return null; }
  }
  let installed = state.env?.datasets?.find((d) => d.id === id);
  if (!installed) {
    const choice = await ask({ icon: 'download', title: t('dataset.askTitle'), message: t('dataset.askMessage', { id, size: formatBytes(entry.bytes) }), buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'download', label: t('dataset.download'), icon: 'download', primary: true }] });
    if (choice !== 'download') return null;
    await installDataset(id);
    installed = state.env?.datasets?.find((d) => d.id === id);
  }
  return installed?.yaml ?? null;
}

// ───────────────────────── files

const directoryOf = (path) => String(path ?? '').replace(/[\\/][^\\/]*$/, '');

function rememberRecent(entry) {
  state.recent = addRecent(state.recent, entry);
  const item = state.recent[0];
  if (entry.task) item.task = entry.task;
  storeRecent(globalThis.localStorage, state.recent);
}

function rememberDirectory(dir, kind = 'folder') {
  if (!dir || !desktop) return;
  state.recentDirs = addRecent(state.recentDirs, { path: dir, title: baseName(dir), kind });
  storeRecentDirs(globalThis.localStorage, state.recentDirs);
  if (state.settings.lastDirectory !== dir) updateSettings({ lastDirectory: dir }, { quiet: true });
}

function pickFolderWeb() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.webkitdirectory = true;
    input.multiple = true;
    input.style.display = 'none';
    input.addEventListener('change', () => { resolve([...(input.files ?? [])]); input.remove(); });
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

async function pickImages({ multiple = true } = {}) {
  if (desktop) {
    const paths = await native.chooseFiles(state.settings.lastDirectory, native.OPEN_FILTERS.image, multiple);
    if (paths[0]) rememberDirectory(directoryOf(paths[0]));
    for (const p of paths.slice(0, 3)) rememberRecent({ path: p, title: baseName(p), kind: 'image' });
    return paths.map((path) => ({ kind: 'path', path, name: baseName(path) }));
  }
  const files = await native.pickWithInput('image/*', multiple);
  return files.map((file) => ({ kind: 'file', file, name: file.name }));
}

async function pickVideo() {
  if (desktop) {
    const [path] = await native.chooseFiles(state.settings.lastDirectory, native.OPEN_FILTERS.video, false);
    if (!path) return null;
    rememberDirectory(directoryOf(path));
    rememberRecent({ path, title: baseName(path), kind: 'video' });
    return { kind: 'path', path, name: baseName(path) };
  }
  const [file] = await native.pickWithInput('video/*', false);
  return file ? { kind: 'file', file, name: file.name } : null;
}

async function pickImageFolder() {
  if (desktop) {
    const dir = await native.chooseFolder(state.settings.lastDirectory);
    if (!dir) return [];
    rememberDirectory(dir);
    const paths = await native.invoke('list_files', { dir, extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp', 'tif', 'tiff'] });
    return paths.map((path) => ({ kind: 'path', path, name: baseName(path) }));
  }
  const files = (await pickFolderWeb()).filter((f) => isImageName(f.name));
  return files.map((file) => ({ kind: 'file', file, name: file.name }));
}

async function chooseWeightsFile() {
  const [path] = await native.chooseFiles(state.settings.lastDirectory, native.OPEN_FILTERS.weights, false);
  if (path) rememberDirectory(directoryOf(path));
  return path ?? null;
}

const MIMES = { json: 'application/json', csv: 'text/csv', txt: 'text/plain', png: 'image/png', jpg: 'image/jpeg', zip: 'application/zip', html: 'text/html' };

/** Saves text (results) through the save dialog (desktop) or the browser. */
async function saveText(name, text, mime = 'text/plain') {
  try {
    const ext = extensionOf(name);
    if (desktop) {
      const path = await native.chooseSavePath(state.settings.lastDirectory ? `${state.settings.lastDirectory}/${name}` : name, [native.SAVE_TYPES[ext] ? ext : 'json']);
      if (!path) return false;
      await native.writeTextFile(path, text, null);
      rememberDirectory(directoryOf(path));
      notify('success', t('notice.saved', { name: baseName(path) }));
      return true;
    }
    const saved = await native.saveFileWeb(text, { name, mime: mime || MIMES[ext] });
    if (saved) notify('success', t('notice.saved', { name: saved.name }));
    return Boolean(saved);
  } catch (error) {
    showError('error.save', error, name);
    return false;
  }
}

async function saveBytes(name, bytes, mime) {
  try {
    const ext = extensionOf(name);
    if (desktop) {
      const path = await native.chooseSavePath(state.settings.lastDirectory ? `${state.settings.lastDirectory}/${name}` : name, [native.SAVE_TYPES[ext] ? ext : 'zip']);
      if (!path) return false;
      await native.writeBinaryFile(path, bytes);
      rememberDirectory(directoryOf(path));
      notify('success', t('notice.saved', { name: baseName(path) }));
      return true;
    }
    const saved = await native.saveFileWeb(new Blob([bytes], { type: mime }), { name, mime });
    if (saved) notify('success', t('notice.saved', { name: saved.name }));
    return Boolean(saved);
  } catch (error) {
    showError('error.save', error, name);
    return false;
  }
}

async function saveCanvas(name, canvas) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return saveBytes(name, new Uint8Array(await blob.arrayBuffer()), 'image/png');
}

async function copyText(text) {
  await native.clipboardWrite(text);
}

const openFolder = (dir) => native.openExternal(dir).catch((error) => showError('error.open', error, dir));

/** Opens a recent entry: a picture, a video, a model or a folder. */
async function openRecent(path) {
  const item = state.recent.find((r) => r.path === path) ?? state.recentDirs.find((r) => r.path === path);
  if (!item) return;
  if (!item.web && desktop) {
    const [exists] = await native.pathsExist([path]);
    if (!exists) {
      notify('error', t('recent.missing', { name: baseName(path) }));
      state.recent = removeRecent(state.recent, path);
      storeRecent(globalThis.localStorage, state.recent);
      renderStartPageIfShown();
      return;
    }
  }
  const kind = item.kind ?? 'image';
  if (kind === 'model') { if (item.web) await loadModelKey(`web:${item.path}`); else await openModelPath(path); return; }
  if (kind === 'video') { showView('video'); await state.views.video.openRef({ kind: 'path', path, name: baseName(path) }); return; }
  if (kind === 'dataset') {
    const ds = await withProgress('progress.dataset', baseName(path), () => folderDataset(path)).catch((error) => { showError('error.dataset', error); return null; });
    if (!ds) return;
    ds.yamlPath = ds.files.find((f) => /(^|\/)data\.ya?ml$/i.test(f.rel))?.ref.path ?? null;
    state.userDatasets.set(ds.id, ds);
    showView('dataset');
    state.views.dataset.dataset = ds;
    state.views.dataset.fill();
    return;
  }
  if (kind === 'folder') {
    const paths = await native.invoke('list_files', { dir: path, extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp', 'tif', 'tiff'] });
    showView('batch');
    state.views.batch.add(paths.map((p) => ({ kind: 'path', path: p, name: baseName(p) })));
    return;
  }
  await openPicture({ kind: 'path', path, name: baseName(path) });
}

/** A picture into the Image view (from a list, a dataset, the start page). */
async function openPicture(ref, options = {}) {
  showView('image');
  await state.views.image.show(ref, options);
}

/** Files dropped on the window or given at start: pictures, videos, models, folders. */
async function openPaths(paths) {
  const images = paths.filter((p) => isImageName(p));
  const videos = paths.filter((p) => isVideoName(p));
  const models = paths.filter((p) => /\.(onnx|pt)$/i.test(p));
  for (const m of models.slice(0, 1)) await openModelPath(m);
  if (videos[0]) { showView('video'); rememberRecent({ path: videos[0], title: baseName(videos[0]), kind: 'video' }); await state.views.video.openRef({ kind: 'path', path: videos[0], name: baseName(videos[0]) }); return; }
  if (images.length === 1) { rememberRecent({ path: images[0], title: baseName(images[0]), kind: 'image' }); await openPicture({ kind: 'path', path: images[0], name: baseName(images[0]) }); return; }
  if (images.length > 1) { showView('batch'); state.views.batch.add(images.map((p) => ({ kind: 'path', path: p, name: baseName(p) }))); }
}

async function openFiles(files) {
  const images = files.filter((f) => isImageName(f.name) || f.type.startsWith('image/'));
  const videos = files.filter((f) => isVideoName(f.name) || f.type.startsWith('video/'));
  const models = files.filter((f) => /\.onnx$/i.test(f.name));
  for (const file of models.slice(0, 1)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await native.storeWebModel(file.name, bytes);
    rememberRecent({ path: file.name, title: file.name, kind: 'model', web: true });
    await loadModel({ kind: 'bytes', bytes, name: file.name, store: { source: 'web', id: file.name, name: file.name } });
  }
  if (videos[0]) { showView('video'); await state.views.video.openRef({ kind: 'file', file: videos[0], name: videos[0].name }); return; }
  if (images.length === 1) { await openPicture({ kind: 'file', file: images[0], name: images[0].name }); return; }
  if (images.length > 1) { showView('batch'); state.views.batch.add(images.map((file) => ({ kind: 'file', file, name: file.name }))); }
}

// ───────────────────────── views

function getView(id) {
  state.views[id] ??= VIEW_DEFS[id].make(appApi);
  return state.views[id];
}

function showView(id, { quiet = false } = {}) {
  if (!VIEW_DEFS[id]) return;
  if (state.showStart) { beginScreenChange('main'); state.showStart = false; }
  if (state.settings.view !== id) updateSettings({ view: id }, { quiet: true });
  if (!quiet) renderAll();
}

/** Mounts the current view into the view host (when it changed or after the start page). */
function mountView() {
  const host = root.querySelector('#view-host');
  if (!host) return;
  const id = state.settings.view;
  const view = getView(id);
  if (state.view === view && host.dataset.view === id && host.childElementCount) return;
  state.view?.unmount?.();
  host.innerHTML = '';
  host.dataset.view = id;
  state.view = view;
  view.mount(host);
  fitChanged();
  watchViewState(host);
}

// The toolbar's Run, Stop and Export follow what the view in front is doing (a batch starting, a video
// opened): its bar is drawn again then, and the toolbar is brought up to date with it.
const viewStateChanged = frameThrottle(() => renderToolbarState());
function watchViewState(host) {
  if (state.viewWatch?.host === host) return;
  state.viewWatch?.observer.disconnect();
  const observer = new MutationObserver(viewStateChanged);
  observer.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'aria-pressed'] });
  state.viewWatch = { host, observer };
}

function unmountView() {
  state.view?.unmount?.();
  state.view = null;
  const host = root.querySelector('#view-host');
  if (host) { host.innerHTML = ''; host.dataset.view = ''; }
}

/** The export menu of the Image and Batch views: JSON, CSV, YOLO labels, COCO, picture. */
function exportMenu(anchorEl, run, { png = true } = {}) {
  const kinds = [['json', 'jsonFile'], ['csv', 'csvFile'], ['yolo', 'labelFile'], ['coco', 'cocoFile'], ...(png ? [['png', 'exportImage']] : [])];
  const handlers = Object.fromEntries(kinds.map(([k]) => [`custom:export:${k}`, () => run(k)]));
  return showMenu(kinds.map(([k, glyph]) => ({ id: `custom:export:${k}`, label: t(`export.kind.${k}`), icon: glyph })), anchorBelow(anchorEl), 'context', { handlers, header: { icon: 'exportFile', title: t('image.export') } });
}

/** A dropdown of a view's bar: items { id, label, icon, checked?, disabled?, run } or '-'; opened under `anchorEl`. */
function dropMenu(anchorEl, header, items) {
  const handlers = {};
  const shown = items.map((item) => {
    if (item === '-') return { separator: true };
    handlers[`custom:drop:${item.id}`] = item.run;
    return { id: `custom:drop:${item.id}`, label: item.label, icon: item.icon, checked: item.checked, disabled: item.disabled };
  });
  return showMenu(shown, anchorBelow(anchorEl), 'context', { handlers, header });
}

/** Open, in the view in front: what that view works on. */
function openHere() {
  const view = state.showStart ? null : state.settings.view;
  if (view === 'video') return state.views.video.act('open');
  if (view === 'batch') return state.views.batch.act('addFiles');
  if (view === 'validate') return state.views.validate.act('openDataset');
  if (view === 'dataset') return run('openDataset');
  if (view === 'model' || view === 'export') return run('openModel');
  if (view === 'compare') return state.views.compare.act('open');
  return run('openImage');
}

/** A choice from a short list (cameras): a menu under the pointer's last place; resolves with the id or null. */
function chooseFrom(title, items) {
  return new Promise((resolve) => {
    const handlers = Object.fromEntries(items.map((item) => [`custom:pick:${item.id}`, () => resolve(item.id)]));
    const anchor = anchorBelow(root.querySelector('#view-host .view-bar') ?? root.querySelector('#toolbar'));
    showMenu(items.map((item) => ({ id: `custom:pick:${item.id}`, label: item.label, icon: item.icon })), anchor, 'context', { handlers, header: { icon: 'camera', title } }).then(() => setTimeout(() => resolve(null), 0));
  });
}

// ───────────────────────── zoom

function zoomChanged(percent) {
  state.zoom = percent;
  const input = root.querySelector('#zoom-value');
  if (input && document.activeElement !== input) input.value = `${percent}%`;
  const label = root.querySelector('#status-zoom');
  if (label) label.textContent = `${percent}%`;
}

function setPictureZoom(percent) { state.view?.zoom?.(percent); }

// How the picture fills its view: Picture and Compare share one choice (pictureFit), Video has its own
// (videoFit, also on its bar). Choosing one shows the picture that way at once.
const fitKey = () => state.view?.fitKey ?? 'pictureFit';
const currentFit = () => state.settings[fitKey()] ?? 'contain';

function setFitMode(mode) {
  if (!FIT_MODES.includes(mode)) return;
  updateSettings({ [fitKey()]: mode }, { quiet: true });
  state.view?.applyFit?.();
  fitChanged();
}

/** The fit button shows the fit in use. */
function fitChanged() {
  const button = root.querySelector('#toolbar [data-command="zoomFit"]');
  if (button) button.innerHTML = icon(FIT_ICONS[currentFit()]);
  renderToolbarState();
}
const viewZoom = () => state.view?.zoomPercent?.() ?? state.zoom;

function setUiZoom(value) {
  updateSettings({ zoom: Math.max(ZOOM.min, Math.min(ZOOM.max, Math.round(value))) });
}

function pointerAt(p) {
  state.pointer = p;
  const el = root.querySelector('#status-pointer');
  if (el) el.textContent = p ? `${Math.round(p.x)}, ${Math.round(p.y)}` : '—';
}

// ───────────────────────── commands

const toggle = (key) => updateSettings({ [key]: !state.settings[key] });
const hasPicture = () => !state.showStart && Boolean(state.views.image?.output) && state.settings.view === 'image';
/** The current view shows a result of a run (the picture and compare views can go back to before it). */
const resultShown = () => !state.showStart && Boolean(state.view?.hasResult?.());
const pictureView = () => !state.showStart && ['image', 'video', 'compare'].includes(state.settings.view);

const commands = {
  openImage: { icon: 'picture', label: 'action.openImage', run: async () => { const [ref] = await pickImages({ multiple: false }); if (ref) await openPicture(ref); } },
  openVideo: { icon: 'video', label: 'action.openVideo', key: 'Ctrl+Shift+O', run: async () => { const ref = await pickVideo(); if (ref) { showView('video'); await state.views.video.openRef(ref); } } },
  openCamera: { icon: 'camera', label: 'action.openCamera', run: async () => { showView('video'); await state.views.video.chooseCamera(); } },
  openFolder: { icon: 'folderOpen', label: 'action.openFolder', run: async () => { const refs = await pickImageFolder(); if (refs.length) { showView('batch'); state.views.batch.add(refs); } } },
  openModel: { icon: 'model', label: 'action.openModel', key: 'Ctrl+M', run: () => openModelFile() },
  openDataset: { icon: 'dataset', label: 'action.openDataset', run: async () => { const ds = await pickDataset(); if (ds) { showView('dataset'); state.views.dataset.dataset = ds; state.views.dataset.fill(); } } },
  recent: { icon: 'recent', label: 'action.recent', key: 'Ctrl+R', run: () => popups.open('recent', { recent: state.recent, recentDirs: state.recentDirs }) },
  startPage: { icon: 'home', label: 'action.startPage', key: 'Ctrl+Shift+H', run: () => showStartPage(true) },
  saveResultImage: { icon: 'exportImage', label: 'action.saveResultImage', key: 'Ctrl+S', enabled: () => hasPicture(), run: () => state.views.image.exportAs('png') },
  exportJson: { icon: 'jsonFile', label: 'export.kind.json', enabled: () => hasPicture(), run: () => state.views.image.exportAs('json') },
  exportCsv: { icon: 'csvFile', label: 'export.kind.csv', enabled: () => hasPicture(), run: () => state.views.image.exportAs('csv') },
  exportYolo: { icon: 'labelFile', label: 'export.kind.yolo', enabled: () => hasPicture(), run: () => state.views.image.exportAs('yolo') },
  exportCoco: { icon: 'cocoFile', label: 'export.kind.coco', enabled: () => hasPicture(), run: () => state.views.image.exportAs('coco') },
  // The toolbar's Open: what the view in front opens (a picture, a video, a dataset, a model), and the
  // list of everything that can be opened beside it.
  openHere: { icon: 'folderOpen', label: 'action.open', key: 'Ctrl+O', run: () => openHere() },
  openMenu: { icon: 'folderOpen', label: 'action.openMenu', run: (context) => showMenu(menuItems(SUBMENUS.open.items), context?.anchor ?? anchorFor('openMenu'), 'context', { header: { icon: 'folderOpen', title: t('submenu.open') } }) },
  openAddress: { icon: 'globe', label: 'action.openAddress', run: async () => { showView('video'); await state.views.video.act('address'); } },
  openScreen: { icon: 'desktopApp', label: 'action.openScreen', run: async () => { showView('video'); await state.views.video.act('screen'); } },
  // Stops what the view in front is doing: a batch, a validation, a benchmark, training, an export, a video.
  stop: { icon: 'stop', label: 'action.stop', enabled: () => !state.showStart && Boolean(state.view?.canStop?.()), run: async () => { await state.view?.act?.('stop'); renderToolbarState(); } },
  exportMenu: { icon: 'exportFile', label: 'action.exportMenu', enabled: () => (state.view?.exportable ? state.view.exportable() : hasPicture()), run: (context) => state.view?.exportFrom ? state.view.exportFrom(root.querySelector('#toolbar [data-command="exportMenu"]') ?? root.querySelector('#toolbar')) : showMenu(menuItems(SUBMENUS.exportTo.items), context?.anchor ?? anchorFor('exportMenu'), 'context', { header: { icon: 'exportFile', title: t('submenu.exportTo') } }) },
  print: { icon: 'print', label: 'action.print', key: 'Ctrl+P', enabled: () => hasPicture(), run: () => openPrint() },
  exit: { icon: 'exit', label: 'action.exit', key: 'Ctrl+Q', run: () => requestExit() },
  run: { icon: 'play', label: 'action.run', key: 'F5', enabled: () => !state.showStart, run: () => runCurrent() },
  clearResult: { icon: 'undo', label: 'action.clearResult', key: 'Shift+F5', enabled: () => resultShown(), run: () => { state.view?.clearResult?.(); renderToolbarState(); } },
  copyResults: { icon: 'copy', label: 'action.copyResults', key: 'Ctrl+Shift+C', enabled: () => Boolean(state.current), run: async () => { const c = state.current; await copyText(toJson([resultRecord(c.name, c.result, c.geometry, c.timing, engine.name)])); notify('success', t('notice.copied')); } },
  pasteImage: { icon: 'paste', label: 'action.pasteImage', key: 'Ctrl+V', run: async () => { showView('image'); await state.views.image.pasteImage(); } },
  resetParams: { icon: 'refresh', label: 'params.reset', run: () => { const d = defaultSettings(); updateSettings({ conf: d.conf, iou: d.iou, maxDet: d.maxDet, agnostic: d.agnostic }); } },
  modelMenu: { icon: 'model', label: 'action.modelMenu', run: (context) => modelMenu(context?.anchor ?? anchorFor('modelMenu')) },
  backendMenu: { icon: 'chip', label: 'action.backendMenu', run: (context) => showMenu(menuItems(SUBMENUS.backend.items), context?.anchor ?? anchorFor('backendMenu'), 'context', { header: { icon: 'chip', title: t('submenu.backend') } }) },
  manageModels: { icon: 'download', label: 'action.manageModels', run: () => openSettings('models') },
  manageDatasets: { icon: 'dataset', label: 'action.manageDatasets', run: () => openSettings('datasets') },
  packages: { icon: 'package', label: 'action.packages', run: () => openSettings('packages') },
  zoomIn: { icon: 'zoomIn', label: 'action.zoomIn', key: 'Ctrl+=', enabled: () => pictureView(), run: () => setPictureZoom(zoomStep(viewZoom(), 1)) },
  zoomOut: { icon: 'zoomOut', label: 'action.zoomOut', key: 'Ctrl+-', enabled: () => pictureView(), run: () => setPictureZoom(zoomStep(viewZoom(), -1)) },
  zoomFit: { icon: 'fitPage', label: 'action.zoomFit', key: 'Ctrl+0', enabled: () => pictureView(), run: () => setPictureZoom(0) },
  fitMenu: { icon: 'fitPage', label: 'action.fitMenu', enabled: () => pictureView(), run: (context) => showMenu(menuItems(SUBMENUS.fit.items), context?.anchor ?? anchorFor('fitMenu'), 'context', { header: { icon: 'fitPage', title: t('submenu.fit') } }) },
  zoomActual: { icon: 'zoomReset', label: 'action.zoomActual', key: 'Ctrl+1', enabled: () => pictureView(), run: () => setPictureZoom(100) },
  leftPanel: { icon: 'panelLeft', label: 'action.leftPanel', key: 'Ctrl+Shift+1', checked: () => state.settings.showLeftPanel, run: () => toggle('showLeftPanel') },
  rightPanel: { icon: 'panelRight', label: 'action.rightPanel', key: 'Ctrl+Shift+2', checked: () => state.settings.showRightPanel, run: () => toggle('showRightPanel') },
  bottomPanel: { icon: 'panelBottom', label: 'action.bottomPanel', key: 'Ctrl+J', checked: () => state.settings.showBottomPanel, run: () => toggle('showBottomPanel') },
  statusBar: { icon: 'statusBar', label: 'action.statusBar', checked: () => state.settings.showStatusBar, run: () => toggle('showStatusBar') },
  copyLog: { icon: 'copy', label: 'action.copyLog', run: async () => { await copyText(state.log.map((e) => `${e.time} ${e.kind.toUpperCase()} ${e.text}`).join('\n')); notify('success', t('notice.copied')); } },
  clearLog: { icon: 'trash', label: 'action.clearLog', run: () => { state.log = []; renderLog(); } },
  theme: { icon: 'palette', label: 'action.themeRandom', run: () => randomTheme() },
  themeMenu: { icon: 'palette', label: 'action.themeChoose', run: (context) => openThemePicker(context?.anchor) },
  language: { icon: 'globe', label: 'action.language', key: 'Ctrl+Shift+L', run: () => updateSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' }) },
  shuffleBackground: { icon: 'dice', label: 'action.shuffleBackground', key: 'Ctrl+Shift+B', run: () => shuffleBackground() },
  backgroundImage: { icon: 'imageBg', label: 'action.backgroundImage', run: () => chooseBackground() },
  clearBackground: { icon: 'imageClear', label: 'action.clearBackground', enabled: () => Boolean(state.settings.backgroundImage), run: () => removeBackground() },
  settings: { icon: 'gear', label: 'action.settings', key: 'Ctrl+,', run: () => openSettings() },
  userGuide: { icon: 'userGuide', label: 'action.userGuide', key: 'F1', run: () => openDocWindow('guide') },
  tutorialDoc: { icon: 'tutorialDoc', label: 'action.tutorialDoc', run: () => openDocWindow('tutorial') },
  shortcuts: { icon: 'keyboard', label: 'action.shortcuts', run: () => openSettings('shortcuts') },
  about: { icon: 'info', label: 'action.about', run: () => popups.open('about', { info: state.info, runtime: state.runtime, backends: state.backends, env: pythonState().summary }) },
};
for (const s of sampleImageRefs()) commands[`samplePicture:${s.name}`] = { icon: 'picture', label: '', text: s.name, run: () => openPicture(s) };
for (const s of SAMPLE_VIDEOS) commands[`sampleVideo:${s.id}`] = { icon: 'video', label: `video.sample.${s.id}`, run: async () => { showView('video'); await state.views.video.act('sample', { dataset: { value: s.id } }); } };
for (const mode of FIT_MODES) commands[`fit:${mode}`] = { icon: FIT_ICONS[mode], label: `fit.${mode}`, enabled: () => pictureView(), checked: () => pictureView() && currentFit() === mode, run: () => setFitMode(mode) };
for (const id of VIEWS) commands[`view:${id}`] = { icon: VIEW_DEFS[id].icon, label: `view.${id}`, checked: () => !state.showStart && state.settings.view === id, run: () => showView(id) };
VIEWS.forEach((id, i) => { if (i < 9) commands[`view:${id}`].key = `Alt+${i + 1}`; });
for (const b of BACKEND_IDS) commands[`backend:${b}`] = { icon: 'chip', label: `backend.${b}`, enabled: () => !state.backends || state.backends.includes(b), checked: () => state.settings.backend === b, run: () => setBackend(b) };

function commandEnabled(id) {
  const c = commands[id];
  return Boolean(c) && (c.enabled ? c.enabled() : true);
}

function commandTip(id) {
  const c = commands[id];
  if (!c) return id;
  if (c.text) return c.text;
  const label = id === 'zoomFit' ? `${t(c.label)}: ${t(`fit.${currentFit()}`)}` : t(c.label);
  return c.key ? `${label} (${keyLabel(c.key)})` : label;
}

async function run(id, context) {
  const c = commands[id];
  if (!c || !commandEnabled(id)) return;
  try {
    await c.run(context);
  } catch (error) {
    showError('error.command', error, id);
  }
  renderToolbarState();
}

async function runCurrent() {
  const view = state.view;
  if (view?.act) {
    if (view instanceof ImageView || view instanceof CompareView) await view.run();
    else if (view instanceof VideoView) await (!view.detecting ? view.start() : view.act(view.video.paused ? 'play' : 'pause'));
    else if (view instanceof BatchView) await view.run();
    else if (view instanceof ValidateView) await view.run();
    else if (view instanceof BenchmarkView) await view.run();
    else if (view instanceof TrainView) await view.start();
    else if (view instanceof ExportView) await view.run();
  }
}

async function setBackend(backend) {
  updateSettings({ backend }, { quiet: true });
  renderLeft();
  renderToolbarState();
  if (engine.loaded) await loadModelKey(currentModelKey());
}

function modelMenu(anchor) {
  const handlers = {};
  const items = [];
  const groups = [['bundled', t('model.bundled')], ['installed', t('model.installed')], ['file', t('model.files')]];
  for (const [source, title] of groups) {
    const list = modelChoices().filter((c) => c.source === source);
    if (!list.length) continue;
    if (items.length) items.push({ separator: true });
    items.push({ id: `custom:title:${source}`, label: title, icon: 'layers', disabled: true });
    for (const c of list) {
      handlers[`custom:model:${c.key}`] = () => loadModel(c.ref);
      items.push({ id: `custom:model:${c.key}`, label: c.label, icon: taskIcon(c.task), checked: c.key === currentModelKey() });
    }
  }
  items.push({ separator: true }, ...menuItems(['openModel', 'manageModels']));
  return showMenu(items, anchor, 'context', { handlers, header: { icon: 'model', title: t('action.modelMenu') } });
}

// ───────────────────────── menus and toolbar

const SUBMENUS = {
  exportTo: { icon: 'exportFile', items: ['saveResultImage', 'exportJson', 'exportCsv', 'exportYolo', 'exportCoco'] },
  views: { icon: 'launcher', items: VIEWS.map((id) => `view:${id}`) },
  zoom: { icon: 'zoomMenu', items: ['zoomIn', 'zoomOut', 'zoomFit', 'zoomActual'] },
  fit: { icon: 'fitPage', items: FIT_MODES.map((mode) => `fit:${mode}`) },
  open: { icon: 'folderOpen', items: ['openImage', 'pasteImage', 'openFolder', '-', 'openVideo', 'openAddress', 'openCamera', 'openScreen', '-', 'openDataset', 'openModel', '-', { sub: 'samplePictures' }, { sub: 'sampleVideos' }, '-', 'recent'] },
  samplePictures: { icon: 'picture', items: sampleImageRefs().map((s) => `samplePicture:${s.name}`) },
  sampleVideos: { icon: 'video', get items() { return sampleVideoRefs().map((s) => `sampleVideo:${s.id}`); } },
  panels: { icon: 'panelLeft', items: ['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar'] },
  backend: { icon: 'chip', items: BACKEND_IDS.map((b) => `backend:${b}`) },
  appearance: { icon: 'sparkles', items: ['theme', 'themeMenu', 'language', '-', 'shuffleBackground', 'backgroundImage', 'clearBackground'] },
};
const sub = (key) => ({ sub: key });
const MENUS = {
  file: ['openImage', 'pasteImage', 'openFolder', '-', 'openVideo', 'openAddress', 'openCamera', 'openScreen', '-', 'openDataset', 'openModel', sub('samplePictures'), sub('sampleVideos'), '-', 'recent', 'startPage', '-', sub('exportTo'), 'copyResults', 'print', '-', 'exit'],
  view: [sub('views'), '-', 'clearResult', '-', sub('zoom'), sub('fit'), sub('panels'), '-', sub('appearance')],
  model: ['run', 'stop', 'clearResult', '-', 'modelMenu', 'openModel', 'view:model', '-', sub('backend'), '-', 'view:compare', 'view:benchmark'],
  tools: ['view:dataset', 'view:validate', 'view:train', 'view:export', '-', 'packages', 'manageModels', 'manageDatasets', '-', 'settings'],
  help: ['userGuide', 'tutorialDoc', 'shortcuts', '-', 'settings', 'about'],
};
const MENU_ICONS = { file: 'file', view: 'eye', model: 'model', tools: 'tools', help: 'question' };

const TOOLBAR = [
  ['openSplit'],
  ['modelSplit', 'backendMenu'],
  ['run', 'stop', 'clearResult'],
  ['zoom', 'fitSplit'],
  ['exportMenu', 'copyResults', 'print'],
  ['view:validate', 'view:train', 'view:benchmark'],
];
const TITLE_PANEL_TOGGLES = ['leftPanel', 'bottomPanel', 'rightPanel'];
// The title bar's panel buttons show whether the panel is there (its part filled) or folded away.
const panelToggleIcon = (id) => `${commands[id].icon}${commands[id].checked() ? 'Shown' : 'Folded'}`;
const TOOLBAR_RIGHT = ['themeSplit', 'language', 'settings', 'about'];

function renderShell() {
  root.innerHTML = `
    <div class="app-bg" aria-hidden="true"><canvas class="anim-bg"></canvas><div class="image-bg"></div></div>
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <aside id="left-panel" class="side-panel" aria-label="${escapeHtml(t('panel.left'))}"></aside>
      <div class="splitter vertical panel-split" data-split="left" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="tabs"></div>
        <div id="center-body">
          <div id="view-host" class="view-host"></div>
          <div id="start-page" hidden></div>
          <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span>${escapeHtml(t('drop.here'))}</span></div></div>
        </div>
        <div class="splitter horizontal bottom-split" data-split="bottom" title="${escapeHtml(t('tip.bottomSplitter'))}" role="separator" aria-orientation="horizontal"></div>
        <section id="bottom-panel" aria-label="${escapeHtml(t('panel.log'))}"></section>
      </section>
      <div class="splitter vertical panel-split" data-split="right" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel" aria-label="${escapeHtml(t('panel.right'))}"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    ${desktop ? `<div class="resize-grip" data-resize-grip title="${escapeHtml(t('tip.resize'))}" aria-label="${escapeHtml(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" title="${escapeHtml(t('tip.resize'))}" aria-hidden="true">${icon('grip')}</div>`}`;
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  const onStart = state.showStart;
  const home = `<button class="menubar-item menubar-home ${onStart ? 'current' : ''}" data-home title="${escapeHtml(t('tip.home'))}" aria-label="${escapeHtml(t('menu.home'))}" aria-pressed="${onStart}">${icon('home')}<span>${escapeHtml(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${escapeHtml(`MyYOLOWorks v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyYOLOWorks</span><span class="app-brand-version" data-window-drag>v${escapeHtml(VERSION)}</span></div>`;
  const project = `<span class="app-brand-project ${modelName() ? '' : 'empty'}" data-window-drag title="${escapeHtml(modelName())}"><span class="app-brand-project-name" data-window-drag>${escapeHtml(modelName())}</span></span>`;
  const panels = `<div class="title-panel-toggles" role="group" aria-label="${escapeHtml(t('menu.view'))}">${TITLE_PANEL_TOGGLES.map((id) => `<button class="tool-button title-toggle" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(commands[id].label))}">${icon(panelToggleIcon(id))}</button>`).join('')}</div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  menubar.innerHTML = brand + home + Object.keys(MENUS).map((name) => `
    <button class="menubar-item ${state.openMenu === name ? 'open' : ''}" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${escapeHtml(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${escapeHtml(t(`menu.${name}`))}</span></button>`).join('')
    + `${project}<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
  renderToolbarState();
}

function windowButton(id) {
  if (!desktop) return;
  if (id === 'minimize') appWindow.minimize().catch(() => {});
  else if (id === 'maximize') appWindow.toggleMaximize().catch(() => {});
  else if (id === 'close') requestExit();
}

async function trackMaximized() {
  if (!desktop) return;
  const update = async () => {
    const maximized = await appWindow.isMaximized().catch(() => false);
    if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); }
  };
  await update();
  appWindow.onResized(() => update()).catch(() => {});
  const mark = (key) => { try { globalThis.localStorage?.setItem(key, String(Date.now())); } catch { /* private mode */ } };
  for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, () => mark('myyoloworks.main.input'), { capture: true, passive: true });
  window.addEventListener('focus', () => mark('myyoloworks.main.focus'));
}

let toolbarLanguage = null;

function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  toolbarLanguage = getLanguage();
  const plain = (id, extra = '') => {
    const command = commands[id];
    const glyph = id === 'language' ? switchFlag(getLanguage()) : icon(command.icon);
    return `<button class="tool-button ${extra}" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(command.label))}">${glyph}</button>`;
  };
  const button = (id) => {
    if (id === 'zoom') {
      return `<span class="stepper toolbar-zoom" title="${escapeHtml(t('tip.zoomValue'))}">
        <button class="tool-button stepper-button-tool" data-command="zoomOut" title="${escapeHtml(commandTip('zoomOut'))}" aria-label="${escapeHtml(t('action.zoomOut'))}">${icon('minus')}</button>
        <input class="stepper-value" id="zoom-value" type="text" inputmode="decimal" value="${state.zoom}%" title="${escapeHtml(t('tip.zoomValue'))}" aria-label="${escapeHtml(t('tip.zoomValue'))}" />
        <button class="tool-button stepper-button-tool" data-command="zoomIn" title="${escapeHtml(commandTip('zoomIn'))}" aria-label="${escapeHtml(t('action.zoomIn'))}">${icon('plus')}</button>
      </span>`;
    }
    // The model in use, by name: a click opens the list of models.
    if (id === 'modelSplit') return `<button class="tool-button tool-labeled model-button" data-command="modelMenu" title="${escapeHtml(commandTip('modelMenu'))}" aria-label="${escapeHtml(t('action.modelMenu'))}" aria-haspopup="true">${icon('model')}<span data-model-name>${escapeHtml(modelName() || t('model.none'))}</span>${icon('chevronDown', 'icon tiny')}</button>`;
    if (id === 'run') return `<button class="tool-button tool-labeled primary-tool" data-command="run" title="${escapeHtml(commandTip('run'))}" aria-label="${escapeHtml(t('action.run'))}">${icon('play')}<span>${escapeHtml(t('action.run'))}</span></button>`;
    // The fit in use (a click shows the picture that way again) and the list of fits.
    if (id === 'openSplit') return `<span class="split-button"><button class="tool-button tool-labeled" data-command="openHere" title="${escapeHtml(commandTip('openHere'))}" aria-label="${escapeHtml(t('action.open'))}">${icon('folderOpen')}<span>${escapeHtml(t('action.open'))}</span></button><button class="tool-button split-arrow" data-command="openMenu" title="${escapeHtml(commandTip('openMenu'))}" aria-label="${escapeHtml(t('action.openMenu'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'fitSplit') return `<span class="split-button">${plain('zoomFit').replace(icon('fitPage'), icon(FIT_ICONS[currentFit()]))}<button class="tool-button split-arrow" data-command="fitMenu" title="${escapeHtml(commandTip('fitMenu'))}" aria-label="${escapeHtml(t('action.fitMenu'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'themeSplit') return `<span class="split-button">${plain('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${escapeHtml(commandTip('themeMenu'))}" aria-label="${escapeHtml(t('action.themeChoose'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    return plain(id);
  };
  toolbar.innerHTML = `<div class="toolbar-inner">
    <div class="toolbar-left">${TOOLBAR.map((group) => `<div class="tool-group">${group.map(button).join('')}</div>`).join('<span class="tool-sep" aria-hidden="true"></span>')}</div>
    <span class="grow"></span>
    <div class="toolbar-right tool-group">${TOOLBAR_RIGHT.map(button).join('')}</div>
  </div>`;
  renderToolbarState();
  updateMinimumWidth();
}

function renderToolbarState() {
  for (const element of root.querySelectorAll('#toolbar [data-command], #menubar [data-command]')) {
    const id = element.dataset.command;
    element.disabled = !commandEnabled(id);
    element.title = commandTip(id);
    const checked = commands[id]?.checked?.();
    element.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) element.setAttribute('aria-pressed', String(Boolean(checked)));
  }
  for (const button of root.querySelectorAll('.title-toggle[data-command]')) {
    const glyph = panelToggleIcon(button.dataset.command);
    if (button.dataset.glyph !== glyph) { button.dataset.glyph = glyph; button.innerHTML = icon(glyph); }
  }
  const name = root.querySelector('[data-model-name]');
  if (name) name.textContent = state.loadingModel ? t('model.loading') : modelName() || t('model.none');
  const zoom = root.querySelector('#zoom-value');
  if (zoom && document.activeElement !== zoom) zoom.value = `${viewZoom()}%`;
}

function rowNeed(row) {
  if (!row) return 0;
  const style = getComputedStyle(row);
  const kids = [...row.children].filter((el) => getComputedStyle(el).display !== 'none' && !el.hidden);
  const sum = kids.reduce((total, el) => {
    const s = getComputedStyle(el);
    const grows = parseFloat(s.flexGrow) > 0;
    const width = grows ? parseFloat(s.minWidth) || 0 : Math.max(el.offsetWidth, el.scrollWidth);
    return total + width + (parseFloat(s.marginLeft) || 0) + (parseFloat(s.marginRight) || 0);
  }, 0);
  const gap = parseFloat(style.columnGap) || 0;
  return sum + gap * Math.max(0, kids.length - 1) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
}

/** The window is never so narrow that toolbar buttons or menus are hidden. */
function updateMinimumWidth() {
  requestAnimationFrame(() => {
    const toolbar = root.querySelector('#toolbar');
    const inner = root.querySelector('.toolbar-inner');
    if (!toolbar || !inner) return;
    const style = getComputedStyle(toolbar);
    const tools = rowNeed(inner) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    const width = Math.ceil(Math.max(rowNeed(root.querySelector('#menubar')), tools, 1000));
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    document.documentElement.style.setProperty('--min-width', `${width}px`);
    native.setMinimumSize(width, 640).catch(() => {});
  });
}

/** The tabs of the work views. */
function renderTabs() {
  const tabs = root.querySelector('#tabs');
  tabs.hidden = state.showStart;
  if (tabs.hidden) { tabs.innerHTML = ''; return; }
  const current = state.settings.view;
  tabs.innerHTML = `<div class="tab-strip"><div class="tab-list" role="tablist" aria-label="${escapeHtml(t('tabs.views'))}">${VIEWS.map((id, i) => `<div class="tab ${id === current ? 'active' : ''}" role="tab" aria-selected="${id === current}" data-view-tab="${id}" title="${escapeHtml(`${t(`view.${id}`)} — ${t(`view.${id}Tip`)}${i < 9 ? ` (${keyLabel(`Alt+${i + 1}`)})` : ''}`)}">${icon(VIEW_DEFS[id].icon)}<span class="tab-name">${escapeHtml(t(`view.${id}`))}</span>${(id === 'train' || id === 'export') && !desktop ? `<small class="tab-badge" title="${escapeHtml(t('view.desktopOnlyTitle'))}">${icon('desktopApp', 'icon tiny')}</small>` : ''}</div>`).join('')}</div></div>`;
}

// ───────────────────────── panels

function panelContext() {
  const found = {};
  for (const d of state.current?.result?.detections ?? []) found[d.cls] = (found[d.cls] ?? 0) + 1;
  if (state.current?.result?.top) for (const x of state.current.result.top) found[x.cls] = (found[x.cls] ?? 0) + 1;
  return {
    settings: state.settings,
    engine,
    loading: state.loadingModel,
    choices: modelChoices(),
    currentKey: currentModelKey(),
    backends: state.backends,
    classFilter: state.classFilter,
    classQuery: state.classQuery,
    foundCounts: found,
    current: state.current,
    highlight: state.highlight,
    history: state.history,
    names: engine.loaded ? engine.model.names : [],
    runtime: state.runtime,
    platform: state.info ? (state.info.web ? 'web' : `${state.info.os} / ${state.info.arch}`) : desktop ? 'desktop' : 'web',
    threads: runtimeThreads(),
    isolated: Boolean(globalThis.crossOriginIsolated),
    python: pythonState().summary,
  };
}

function renderLeft() {
  const panel = root.querySelector('#left-panel');
  if (!panel) return;
  if (!state.settings.showLeftPanel) { panel.innerHTML = panelRailHtml('left', state.settings.leftTab); return; }
  const scroll = panel.querySelector('.panel-body')?.scrollTop ?? 0;
  const search = document.activeElement?.id === 'class-search' ? document.activeElement.selectionStart : null;
  panel.innerHTML = leftPanelHtml(panelContext());
  const body = panel.querySelector('.panel-body');
  if (body) body.scrollTop = scroll;
  if (search !== null) { const input = panel.querySelector('#class-search'); input?.focus(); input?.setSelectionRange(search, search); }
}

function renderRight() {
  const panel = root.querySelector('#right-panel');
  if (!panel) return;
  if (!state.settings.showRightPanel) { panel.innerHTML = panelRailHtml('right', state.settings.rightTab); return; }
  const scroll = panel.querySelector('.panel-body')?.scrollTop ?? 0;
  panel.innerHTML = rightPanelHtml(panelContext());
  const body = panel.querySelector('.panel-body');
  if (body) body.scrollTop = scroll;
}

function renderLog() {
  const panel = root.querySelector('#bottom-panel');
  if (!panel) return;
  if (!state.settings.showBottomPanel) { panel.innerHTML = logFoldedHtml(state.log); return; }
  const list = panel.querySelector('#log-list');
  const atEnd = !list || list.scrollTop + list.clientHeight >= list.scrollHeight - 8;
  panel.innerHTML = logPanelHtml(state.log);
  const next = panel.querySelector('#log-list');
  if (next && atEnd) next.scrollTop = next.scrollHeight;
}

function renderPanels() { renderLeft(); renderRight(); }

function bottomHeight() {
  const max = Math.max(PANEL_MIN.bottom, Math.round(window.innerHeight * BOTTOM_MAX_SHARE));
  return Math.max(PANEL_MIN.bottom, Math.min(max, state.settings.bottomHeight));
}

// ───────────────────────── status bar

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const s = state.settings;
  const notice = state.notice;
  const items = [];
  items.push(`<span class="status-notice ${notice?.kind ?? ''}" title="${escapeHtml(notice?.text ?? t('status.ready'))}">${icon(notice?.kind === 'error' ? 'error' : notice?.kind === 'success' ? 'check' : 'info')}<span>${escapeHtml(notice?.text ?? (state.progressText || t('status.ready')))}</span></span>`);
  if (state.busy || state.job) items.push(`<span class="status-item busy" title="${escapeHtml(t('status.busy'))}">${icon('hourglass')}<span>${escapeHtml(state.job ? t(`job.${state.job.kind}`) : t('status.busy'))}</span></span>`);
  items.push(`<button class="status-item" data-command="modelMenu" title="${escapeHtml(t('status.modelTip'))}">${icon(engine.loaded ? taskIcon(engine.model.task) : 'model')}<span>${escapeHtml(modelName() || t('model.none'))}</span></button>`);
  items.push(`<button class="status-item" data-command="backendMenu" title="${escapeHtml(t('status.backendTip'))}">${icon('chip')}<span>${escapeHtml(t(`backend.${engine.loaded ? engine.backend : s.backend}`))}</span></button>`);
  const c = state.current;
  if (c && !state.showStart) {
    items.push(`<span class="status-item" title="${escapeHtml(t('status.timingTip'))}">${icon('clock')}<span>${escapeHtml(`${c.timing.pre.toFixed(1)} + ${c.timing.infer.toFixed(1)} + ${c.timing.post.toFixed(1)} ms`)}</span></span>`);
    items.push(`<span class="status-item" title="${escapeHtml(t('status.objectsTip'))}">${icon('list')}<span>${escapeHtml(c.result.task === 'classify' ? `${c.result.top[0]?.name ?? ''}` : t('status.objects', { n: c.result.detections.length }))}</span></span>`);
    items.push(`<span class="status-item" title="${escapeHtml(t('status.sizeTip'))}">${icon('ruler')}<span>${c.size[0]} × ${c.size[1]}</span></span>`);
  }
  if (pictureView()) {
    items.push(`<span class="status-item pointer-pos" title="${escapeHtml(t('status.pointerTip'))}">${icon('position')}<span id="status-pointer">${state.pointer ? `${Math.round(state.pointer.x)}, ${Math.round(state.pointer.y)}` : '—'}</span></span>`);
    items.push(`<button class="status-item" data-command="zoomFit" title="${escapeHtml(commandTip('zoomFit'))}">${icon('zoomIn')}<span id="status-zoom">${viewZoom()}%</span></button>`);
  }
  items.push(`<span class="status-item" title="${escapeHtml(t('status.theme', { name: themeName(s.theme, getLanguage()) }))}">${icon('palette')}<span>${escapeHtml(themeName(s.theme, getLanguage()))}</span></span>`);
  items.push(`<span class="status-item" title="${escapeHtml(t('status.language'))}">${icon('globe')}<span>${escapeHtml(t('status.language'))}</span></span>`);
  if (s.statusClock) items.push(`<span class="status-item clock" title="${escapeHtml(t('status.clock'))}">${icon('clock')}<span id="status-clock">${escapeHtml(timeText(new Date()))}</span></span>`);
  bar.innerHTML = items.join('');
}

function setBusy(busy) {
  state.busy = busy;
  renderStatus();
}

function progressStatus(text) {
  state.progressText = text;
  renderStatus();
}

// ───────────────────────── drawing everything

function renderAll() {
  const screen = currentScreen();
  beginScreenChange(screen);
  root.classList.toggle('no-status', !state.settings.showStatusBar);
  root.classList.toggle('no-left', !state.settings.showLeftPanel || state.showStart);
  root.classList.toggle('no-right', !state.settings.showRightPanel || state.showStart);
  root.classList.toggle('no-bottom', !state.settings.showBottomPanel || state.showStart);
  root.classList.toggle('on-start', state.showStart);
  root.style.setProperty('--bottom-height', `${bottomHeight()}px`);
  root.style.setProperty('--left-width', `${state.settings.leftWidth}px`);
  root.style.setProperty('--right-width', `${state.settings.rightWidth}px`);
  root.style.setProperty('--zoom', String(state.settings.zoom / 100));
  renderMenubar();
  if (toolbarLanguage !== getLanguage()) renderToolbar(); else renderToolbarState();
  renderTabs();
  const start = root.querySelector('#start-page');
  start.hidden = !state.showStart;
  if (state.showStart) { unmountView(); renderStartPage(); } else { startCards?.destroy(); startCards = null; startBackground?.destroy(); startBackground = null; start.innerHTML = ''; mountView(); closeWelcome(); }
  renderPanels();
  renderLog();
  renderStatus();
  updateBackgroundState();
  finishScreenChange(screen);
}

const currentScreen = () => (state.showStart ? 'start' : 'main');
let shownScreen = null;
let screenCapture = null;

function beginScreenChange(target) {
  if (screenCapture || shownScreen === null || target === shownScreen || document.hidden) return;
  const options = screenOptions(state.settings, target === 'start');
  if (options.kind === 'none' || (target === 'start' && !state.settings.screenTransitionBack)) return;
  screenCapture = captureScreen(root.querySelector('#workspace'), root);
  if (screenCapture) screenCapture.target = target;
}

function finishScreenChange(screen) {
  const capture = screenCapture;
  screenCapture = null;
  const from = shownScreen;
  shownScreen = screen;
  if (!capture) return;
  if (screen === from) { dropCapture(capture); return; }
  playScreen(capture.layer, root.querySelector('#workspace'), screenOptions(state.settings, screen === 'start')).catch(() => {}).finally(() => dropCapture(capture));
}

// ───────────────────────── start page

let startCards = null;

function renderStartPage() {
  const host = root.querySelector('#start-page');
  const scrollTop = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  host.innerHTML = startPageHtml(appApi);
  startCards = startBoard(host.querySelector('.start-board'), {
    saved: state.settings.startLayout,
    reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    onSave: (layout) => { state.settings.startLayout = layout; storeSettings(globalThis.localStorage, state.settings); },
  });
  host.querySelector('.start-scroll').scrollTop = scrollTop;
  const canvas = host.querySelector('.start-bg');
  startBackground?.destroy();
  startBackground = new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => motionFactor(state.settings.motionSpeed), kind: state.settings.animation, vivid: true });
  if (state.settings.backgroundKind === 'animated') startBackground.start(); else startBackground.draw();
  canvas.classList.toggle('static', state.settings.backgroundKind !== 'animated');
  host.style.setProperty('--start-bg-alpha', String(state.settings.startBackgroundOpacity / 100));
  host.style.setProperty('--start-image', state.backgroundUrl && state.settings.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none');
  host.classList.toggle('with-image', Boolean(state.backgroundUrl) && state.settings.backgroundKind === 'image');
}

const renderStartPageIfShown = () => { if (state.showStart) renderStartPage(); };

function showStartPage(show = true) {
  beginScreenChange(show ? 'start' : 'main');
  state.showStart = show;
  renderAll();
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'view': return showView(value);
    case 'command': return run(value);
    case 'demo': return startDemo(value);
    case 'family': updateSettings({ modelFilterFamily: value, modelFilterTask: 'all' }); return openSettings('models', { family: value });
    case 'open-recent': return openRecent(value);
    case 'remove-recent': state.recent = removeRecent(state.recent, value); storeRecent(globalThis.localStorage, state.recent); return renderStartPage();
    case 'clear-recent': state.recent = []; storeRecent(globalThis.localStorage, []); notify('success', t('notice.recentCleared')); return renderStartPage();
    case 'open-folder': return openRecent(value);
    case 'remove-folder': state.recentDirs = removeRecent(state.recentDirs, value); storeRecentDirs(globalThis.localStorage, state.recentDirs); return renderStartPage();
    case 'arrange': return startCards?.arrange();
    case 'start-settings': return openSettings('start');
    case 'screen-fx': updateSettings({ screenTransition: value }); return notify('info', t('notice.screenFx', { name: t(`fx.kind.${value}`) }));
    case 'fx-settings': return openSettings('screenFx');
    case 'help-menu': return showMenu(menuItems(MENUS.help), anchorBelow(target), 'help');
    case 'guide': return openDocWindow('guide');
    case 'tutorial-doc': return openDocWindow('tutorial');
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }); return notify('info', t('notice.animation', { name: t(`animation.${value}`) }));
    case 'shuffle': return shuffleBackground();
    case 'background-image': return chooseBackground();
    default: return undefined;
  }
}

/** A task demo from the start page: the bundled model of that task on its sample picture. */
async function startDemo(id) {
  const demos = {
    detect: ['yolo26n', 'bus.jpg'], segment: ['yolo26n-seg', 'bus.jpg'], pose: ['yolo26n-pose', 'zidane.jpg'], classify: ['yolo26n-cls', 'bus.jpg'], obb: ['yolo26n-obb', 'aerial.jpg'], classic: ['yolo11n', 'zidane.jpg'],
  };
  if (id === 'video') { showView('video'); return run('openVideo'); }
  if (id === 'camera') { showView('video'); return state.views.video.chooseCamera(); }
  if (id === 'validate') { updateSettings({ validateDataset: 'coco8' }, { quiet: true }); showView('validate'); return state.views.validate.run(); }
  if (id === 'benchmark') { showView('benchmark'); return undefined; }
  const [modelId, picture] = demos[id] ?? demos.detect;
  if (currentModelKey() !== `bundled:${modelId}` || !engine.loaded) await loadModel(bundledModelRef(modelId) && { ...bundledModelRef(modelId), store: { source: 'bundled', id: modelId } }, { quiet: true });
  return openPicture(sampleImageRefs().find((s) => s.name === picture), { run: true });
}

// ───────────────────────── background (animated / image)

let appBackground = null;
let startBackground = null;

function backgroundColors() {
  const theme = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme);
  return { bg: theme.colors.bg, accent: theme.colors.accent, text: theme.colors.text, dark: theme.dark, danger: '#e5484d' };
}

function updateBackgroundState() {
  const s = state.settings;
  const layer = root.querySelector('.app-bg');
  if (!layer) return;
  if (!appBackground) appBackground = new AnimatedBackground(layer.querySelector('.anim-bg'), { colors: backgroundColors, speed: () => motionFactor(s.motionSpeed), kind: s.animation });
  appBackground.speed = () => motionFactor(state.settings.motionSpeed);
  appBackground.setKind(s.animation);
  if (startBackground && startBackground.kind !== s.animation) startBackgroundChangedAt = Date.now();
  startBackground?.setKind(s.animation);
  const animated = s.backgroundKind === 'animated' && !state.showStart && !s.animationOnStartOnly && s.backgroundOpacity > 0;
  layer.classList.toggle('animated', animated);
  layer.classList.toggle('image', s.backgroundKind === 'image' && Boolean(state.backgroundUrl));
  layer.style.setProperty('--bg-opacity', String(s.backgroundOpacity / 100));
  const image = layer.querySelector('.image-bg');
  const fit = s.backgroundFit;
  image.style.backgroundImage = state.backgroundUrl && s.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none';
  image.style.backgroundSize = { cover: 'cover', contain: 'contain', tile: 'auto', center: 'auto', stretch: '100% 100%' }[fit];
  image.style.backgroundRepeat = fit === 'tile' ? 'repeat' : 'no-repeat';
  if (animated) appBackground.start(); else appBackground.stop();
  if (state.showStart && startBackground) {
    if (s.backgroundKind === 'animated') startBackground.start(); else { startBackground.stop(); startBackground.draw(); }
  }
}

let startBackgroundChangedAt = Date.now();

function randomAnimation(current) {
  const others = ANIMATIONS.filter((kind) => kind !== current);
  return others[Math.floor(Math.random() * others.length)];
}

function rotateStartBackground() {
  startBackgroundChangedAt = Date.now();
  const next = randomAnimation(state.settings.animation);
  const canvas = root.querySelector('#start-page .start-bg');
  if (!canvas) return updateSettings({ animation: next }, { quiet: true });
  canvas.classList.add('fading');
  setTimeout(() => {
    updateSettings({ animation: next }, { quiet: true });
    updateBackgroundState();
    renderStartChips();
    root.querySelector('#start-page .start-bg')?.classList.remove('fading');
  }, 450);
  return undefined;
}

/** The background card's chips follow an automatic change without redrawing the whole page. */
function renderStartChips() {
  for (const chip of root.querySelectorAll('#start-page [data-start="animation"]')) {
    const on = chip.dataset.value === state.settings.animation && state.settings.backgroundKind === 'animated';
    chip.classList.toggle('active', on);
    chip.classList.toggle('on', on);
    chip.setAttribute('aria-checked', String(on));
  }
}

function tickStartBackground() {
  const s = state.settings;
  const showing = state.showStart && s.backgroundKind === 'animated' && s.animationInterval > 0 && !document.hidden;
  if (!showing) { startBackgroundChangedAt = Date.now(); return; }
  if (Date.now() - startBackgroundChangedAt >= s.animationInterval * 1000) rotateStartBackground();
}

function shuffleBackground() {
  const next = (startBackground ?? appBackground)?.shuffle() ?? ANIMATIONS[0];
  updateSettings({ animation: next, backgroundKind: 'animated' });
  notify('info', t('notice.animation', { name: t(`animation.${next}`) }));
}

async function loadBackground() {
  try {
    state.backgroundUrl = await native.backgroundUrl(state.settings);
  } catch (error) {
    state.backgroundUrl = null;
    showError('error.background', error);
  }
  updateBackgroundState();
  renderStartPageIfShown();
}

async function chooseBackground() {
  try {
    if (desktop) {
      const path = await native.chooseImage(state.settings.lastDirectory);
      if (path) await setBackgroundFromPath(path);
    } else {
      const [file] = await native.pickWithInput('image/*');
      if (file) await setBackgroundFromFile(file);
    }
  } catch (error) {
    showError('error.background', error);
  }
}

async function setBackgroundFromPath(path) {
  const stored = await withProgress('progress.background', baseName(path), (op) => native.importBackground(path, op));
  updateSettings({ backgroundImage: stored, backgroundName: baseName(path), backgroundKind: 'image' });
  await loadBackground();
  notify('success', t('notice.background'));
}

async function setBackgroundFromFile(file) {
  await withProgress('progress.background', file.name, async () => native.storeWebBackground(file));
  updateSettings({ backgroundImage: `web:${file.name}:${Date.now()}`, backgroundName: file.name, backgroundKind: 'image' });
  await loadBackground();
  notify('success', t('notice.background'));
}

async function removeBackground() {
  await native.clearBackground();
  state.backgroundUrl = null;
  updateSettings({ backgroundImage: null, backgroundName: '', backgroundKind: state.settings.backgroundKind === 'image' ? 'animated' : state.settings.backgroundKind });
  notify('success', t('notice.backgroundCleared'));
}

// ───────────────────────── settings, theme

/** Settings that a view reacts to (thresholds rerun the model, the drawing options redraw). */
const VIEW_KEYS = ['conf', 'iou', 'maxDet', 'agnostic', 'showBoxes', 'showLabels', 'showScores', 'showMasks', 'showKeypoints', 'showSkeleton', 'showTracks', 'showTrails', 'showTruth', 'maskOpacity', 'lineWidth', 'labelSize', 'kptThreshold', 'tracking', 'exportSource'];

function updateSettings(patch, { quiet = false } = {}) {
  const previous = state.settings;
  state.settings = { ...state.settings, ...patch };
  storeSettings(globalThis.localStorage, state.settings);
  if (quiet) return;
  applySettings(previous);
}

function applySettings(previous = {}) {
  const s = state.settings;
  const theme = resolveTheme(s.theme, prefersDark(), s.customTheme);
  applyTheme(theme);
  applyFont(s);
  native.setWindowTheme(theme.dark);
  if (s.language !== getLanguage()) {
    setLanguage(s.language);
    native.setBackendLanguage(s.language);
    if (previous.language) notify('info', t('notice.language'));
    // Every view is drawn again in the new language.
    unmountView();
  }
  if (s.backgroundImage !== previous.backgroundImage) loadBackground();
  if (s.theme !== previous.theme && previous.theme) notify('info', t('notice.theme', { name: themeName(s.theme, getLanguage()) }));
  const changed = Object.keys(s).filter((k) => s[k] !== previous[k]);
  const viewKeys = changed.filter((k) => VIEW_KEYS.includes(k));
  if (viewKeys.length && !state.showStart) state.view?.settingsChanged?.(viewKeys);
  if (changed.includes('backend') && previous.backend && engine.loaded) loadModelKey(currentModelKey());
  if (changed.includes('pythonMode') || changed.includes('pythonPath')) refreshEnv();
  renderAll();
  updateMinimumWidth();
  // A font or its size changes the labels' widths without giving the bars new elements.
  state.fitter?.refit();
}

function randomTheme() {
  const all = [...DARK_THEMES, ...LIGHT_THEMES].filter((x) => x.id !== state.settings.theme);
  updateSettings({ theme: all[Math.floor(Math.random() * all.length)].id });
}

function openThemePicker(anchor) {
  const element = root.querySelector('.split-button [data-command="themeMenu"]')?.closest('.split-button') ?? root.querySelector('[data-command="themeMenu"]');
  const current = state.settings.theme;
  const L = getLanguage();
  const handlers = {
    'custom:theme-custom': () => updateSettings({ theme: CUSTOM }),
    'custom:theme-custom-settings': () => openSettings('appearance', { themeGroup: 'custom' }),
    'custom:theme-system': () => updateSettings({ theme: SYSTEM }),
  };
  const themeItems = (list) => list.map((theme) => {
    handlers[`custom:theme:${theme.id}`] = () => updateSettings({ theme: theme.id });
    return { id: `custom:theme:${theme.id}`, label: themeName(theme.id, L), swatch: theme.swatch, checked: current === theme.id };
  });
  const custom = resolveTheme(CUSTOM, prefersDark(), state.settings.customTheme);
  const group = (key, glyph, title, children) => ({ id: `grid:${key}`, grid: true, columns: 2, label: title, icon: glyph, items: children });
  const items = [
    { id: 'custom:theme-custom', label: t('theme.customUse'), swatch: custom.swatch, checked: current === CUSTOM },
    { id: 'custom:theme-custom-settings', label: t('theme.customSettings'), icon: 'gear' },
    { separator: true },
    { id: 'custom:theme-system', label: themeName(SYSTEM, L), icon: 'sun', checked: current === SYSTEM },
    group('themesDark', 'moon', t('theme.darkGroup', { count: DARK_THEMES.length }), themeItems(DARK_THEMES)),
    group('themesLight', 'sun', t('theme.lightGroup', { count: LIGHT_THEMES.length }), themeItems(LIGHT_THEMES)),
    { separator: true },
    ...menuItems(['theme']),
  ];
  return showMenu(items, anchor ?? anchorBelow(element), 'theme', { handlers, header: { icon: 'palette', title: t('theme.pickTitle') } });
}

function openSettings(tab = 'general', extra = {}) {
  const shortcuts = SHORTCUT_LIST().filter((row) => commands[row.id]).map((row) => ({ icon: commands[row.id].icon, label: t(commands[row.id].label), keys: row.keys }));
  return popups.open('settings', { tab, ...extra, status: envForPopup(), shortcuts });
}

// ───────────────────────── progress

/**
 * Runs `task(op, report)` and shows a progress popup when it takes longer than a moment. Rust reports
 * through 'io-progress' / 'pkg-progress' events for `op`; `cancel` adds a Cancel button.
 */
async function withProgress(titleKey, name, task, { cancel = null } = {}) {
  const op = `op-${newId()}`;
  let shown = false;
  let last = null;
  const timer = setTimeout(() => {
    shown = true;
    popups.open('progress', { title: t(titleKey), name, op, last, cancellable: Boolean(cancel) }).then((result) => { if (result?.choice === 'cancel') cancel?.(); });
  }, 250);
  const forward = (progress) => {
    if (progress.op !== op) return;
    last = progress;
    if (shown) popups.post('progress', { type: 'progress', ...progress });
  };
  const stops = await Promise.all([native.listen('io-progress', forward), native.listen('pkg-progress', forward)]);
  try {
    return await task(op, (progress) => forward({ op, ...progress }));
  } finally {
    clearTimeout(timer);
    for (const stop of stops) stop();
    if (shown) {
      popups.post('progress', { type: 'done' });
      setTimeout(() => popups.close('progress'), 300);
    }
  }
}

// ───────────────────────── print

function openPrint() {
  const view = state.views.image;
  if (!view?.output) return;
  const canvas = view.canvas.snapshot();
  const scale = Math.min(1, 1600 / Math.max(canvas.width, canvas.height));
  const small = document.createElement('canvas');
  small.width = Math.round(canvas.width * scale);
  small.height = Math.round(canvas.height * scale);
  small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
  const rec = resultRecord(view.name, view.output.result, view.output.geometry, view.output.timing, engine.name);
  popups.open('print', { image: small.toDataURL('image/jpeg', 0.9), record: rec, model: engine.name, task: engine.model.task });
}

// ───────────────────────── confirmation & exit

/** A line of text from the prompt window ({ title, label, value, icon }); null when cancelled. */
async function askText(params) {
  const result = await popups.open('prompt', params);
  return typeof result?.value === 'string' ? result.value : null;
}

async function ask(params) {
  const result = await popups.open('confirm', params);
  return result?.choice ?? 'cancel';
}

async function requestExit() {
  if (desktop) return appWindow.close();
  return undefined;
}

async function confirmExit() {
  if (!state.job) return true;
  const choice = await ask({ kind: 'exit', icon: 'warning', title: t('confirm.exitTitle'), message: t('confirm.exitJob', { kind: t(`job.${state.job.kind}`) }), buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'quit', label: t('confirm.quit'), icon: 'exit', danger: true, primary: true }] });
  if (choice === 'quit') { cancelPython(); return true; }
  return false;
}

// ───────────────────────── menus (popup windows)

const screenOffset = { x: 0, y: 0, measured: false };
function estimateOffset() {
  if (screenOffset.measured) return;
  const border = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
  screenOffset.x = window.screenX + border;
  screenOffset.y = window.screenY + Math.max(0, window.outerHeight - window.innerHeight - border);
}
window.addEventListener('pointermove', (event) => {
  if (!event.isTrusted) return;
  screenOffset.x = event.screenX - event.clientX;
  screenOffset.y = event.screenY - event.clientY;
  screenOffset.measured = true;
}, { passive: true });

function toScreen(x, y) {
  if (popups.useFrames) return { x: window.screenX + x, y: window.screenY + y };
  estimateOffset();
  return { x: screenOffset.x + x, y: screenOffset.y + y };
}

function anchorBelow(element) {
  const rect = (element ?? root.querySelector('#toolbar')).getBoundingClientRect();
  const point = toScreen(rect.left, rect.bottom + 2);
  return { ...point, flipY: toScreen(rect.left, rect.top - 2).y };
}

const anchorFor = (command) => anchorBelow(root.querySelector(`[data-command="${command}"]`) ?? root.querySelector('#toolbar'));

function menuItems(ids) {
  // A list with nothing in it (no sample videos in an installed program) is left out.
  ids = ids.filter((id) => typeof id !== 'object' || SUBMENUS[id.sub].items.length);
  return ids.map((id) => (id === '-' ? { separator: true } : typeof id === 'object' ? {
    id: `submenu:${id.sub}`, label: t(`submenu.${id.sub}`), icon: SUBMENUS[id.sub].icon, submenu: true,
    disabled: !SUBMENUS[id.sub].items.some((item) => item !== '-' && commandEnabled(item)),
  } : {
    id, label: commands[id].text ?? t(commands[id].label), icon: commands[id].icon, shortcut: commands[id].key ? keyLabel(commands[id].key) : '', disabled: !commandEnabled(id), checked: commands[id].checked?.(),
  }));
}

function withChildren(items, handlers, depth = 0) {
  return items.map((item) => {
    if (!item.submenu || item.children || depth > 3) return item;
    const key = item.id.slice('submenu:'.length);
    const dynamic = state.dynamicMenus.get(key);
    if (dynamic) Object.assign(handlers, dynamic.handlers);
    const children = dynamic ? dynamic.items : SUBMENUS[key] ? menuItems(SUBMENUS[key].items) : null;
    return children ? { ...item, children: withChildren(children, handlers, depth + 1) } : item;
  });
}

async function showMenu(items, anchor, name = 'context', context = {}) {
  state.openMenu = name;
  // The dropdown arrow that opened this menu (none for the menu bar, a right-click or a submenu).
  state.menuButton = state.nextMenuButton ?? null;
  state.nextMenuButton = null;
  renderMenubar();
  const header = context.header ?? (MENUS[name] ? { icon: MENU_ICONS[name], title: t(`menu.${name}`) } : { icon: 'model', title: 'MyYOLOWorks' });
  context = { ...context, handlers: { ...context.handlers } };
  items = withChildren(items, context.handlers);
  const result = await popups.open('menu', { items, name, header }, { anchor });
  if (state.openMenu === name) {
    state.openMenu = null;
    state.lastMenuClose = { name, at: Date.now() };
    renderMenubar();
  }
  const id = result?.id;
  if (!id) return undefined;
  if (id.startsWith('submenu:')) {
    const key = id.slice('submenu:'.length);
    const at = result.at ?? anchor;
    const where = { x: at.x, y: at.y, flipY: at.flipY ?? at.y };
    return showMenu(menuItems(SUBMENUS[key].items), where, name, { ...context, header: { icon: SUBMENUS[key].icon, title: t(`submenu.${key}`) } });
  }
  if (id.startsWith('custom:')) return context.handlers?.[id]?.();
  return run(id, context);
}

const MENU_HOVER_MS = 140;

function openMenubarMenu(name) {
  const element = root.querySelector(`[data-menu="${name}"]`);
  if (!element) return;
  showMenu(menuItems(MENUS[name]), anchorBelow(element), name);
}

function contextMenu(event, kind) {
  const point = toScreen(event.clientX, event.clientY);
  const anchor = { x: point.x + 1, y: point.y + 1, flipY: point.y };
  if (kind === 'picture') return showMenu(menuItems(['run', 'clearResult', '-', 'zoomIn', 'zoomOut', 'zoomFit', 'zoomActual', sub('fit'), '-', sub('exportTo'), 'copyResults', 'print']), anchor, 'context', { header: { icon: 'picture', title: t(`view.${state.settings.view}`) } });
  if (kind === 'start') return showMenu(menuItems(['openImage', 'openVideo', 'openModel', 'recent', '-', 'shuffleBackground', 'backgroundImage', '-', 'settings', 'about']), anchor, 'context', { header: { icon: 'home', title: t('action.startPage') } });
  if (kind === 'status') return showMenu(menuItems(['statusBar', '-', 'modelMenu', 'backendMenu', '-', 'theme', 'language']), anchor, 'context', { header: { icon: 'statusBar', title: t('action.statusBar') } });
  if (kind === 'tab') return showMenu(menuItems(SUBMENUS.views.items), anchor, 'context', { header: { icon: 'launcher', title: t('submenu.views') } });
  if (kind === 'panel') return showMenu(menuItems(['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', '-', 'settings']), anchor, 'context', { header: { icon: 'panelLeft', title: t('submenu.panels') } });
  if (kind === 'log') return showMenu(menuItems(['copyLog', 'clearLog', '-', 'bottomPanel']), anchor, 'context', { header: { icon: 'log', title: t('panel.log') } });
  return showMenu(menuItems(['openImage', 'openVideo', 'openModel', '-', 'settings', 'about']), anchor, 'context', { header: { icon: 'model', title: 'MyYOLOWorks' } });
}

function textContextMenu(element, event) {
  const point = toScreen(event.clientX, event.clientY);
  const anchor = { x: point.x + 1, y: point.y + 1, flipY: point.y };
  const handlers = {
    'custom:cut': () => { element.focus(); document.execCommand('cut'); },
    'custom:copy': () => { element.focus(); document.execCommand('copy'); },
    'custom:paste': async () => { element.focus(); const text = await native.clipboardRead().catch(() => ''); document.execCommand('insertText', false, text ?? ''); },
    'custom:selectAll': () => { element.focus(); element.select?.(); },
  };
  const hasSel = element.selectionStart !== element.selectionEnd;
  return showMenu([
    { id: 'custom:cut', label: t('action.cut'), icon: 'cut', shortcut: keyLabel('Ctrl+X'), disabled: !hasSel },
    { id: 'custom:copy', label: t('action.copy'), icon: 'copy', shortcut: keyLabel('Ctrl+C'), disabled: !hasSel },
    { id: 'custom:paste', label: t('action.paste'), icon: 'paste', shortcut: keyLabel('Ctrl+V') }, { separator: true },
    { id: 'custom:selectAll', label: t('action.selectText'), icon: 'selectAll', shortcut: keyLabel('Ctrl+A') },
  ], anchor, 'context', { handlers, header: { icon: 'edit', title: t('menu.edit') } });
}

// ───────────────────────── help documents

async function openDocWindow(kind) {
  const info = DOC_KINDS[kind];
  if (!info) return;
  const url = `${location.pathname}?viewer=${kind}&lang=${getLanguage() === 'en' ? 'en' : 'ko'}`;
  if (!desktop) {
    globalThis.open(url, `myyoloworks-doc-${kind}`)?.focus?.();
    return;
  }
  const dark = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
  try {
    await native.invoke('open_doc_window', { kind, title: docWindowTitle(t(info.title)), width: info.width, height: info.height, dark });
  } catch (error) {
    showError('error.docWindow', error);
  }
}

// ───────────────────────── drag & drop

function setDropActive(active) {
  root.classList.toggle('drop-active', active);
}

// ───────────────────────── events

function bindEvents() {
  root.addEventListener('click', (event) => {
    const target = event.target;
    const menu = target.closest('[data-menu]');
    if (menu) {
      const name = menu.dataset.menu;
      if (state.lastMenuClose.name === name && Date.now() - state.lastMenuClose.at < 300) return undefined;
      if (state.openMenu === name) return undefined;
      return openMenubarMenu(name);
    }
    if (target.closest('[data-home]')) return showStartPage(!state.showStart);
    const start = target.closest('[data-start]');
    if (start && !start.disabled) return onStartAction(start);
    const command = target.closest('[data-command]');
    if (command && !command.disabled) {
      const id = command.dataset.command;
      const dropdown = ['themeMenu', 'exportMenu', 'modelMenu', 'backendMenu', 'fitMenu', 'openMenu'].includes(id);
      // The arrow of a dropdown that is open closes it, as the menu bar does. Opened again, the menu window
      // still on the screen was resized and moved before its new items were drawn: it flickered.
      if (dropdown && state.menuButton === id && (state.openMenu || Date.now() - state.lastMenuClose.at < 300)) {
        if (state.openMenu) popups.hideMenu();
        return undefined;
      }
      if (dropdown) state.nextMenuButton = id;
      const anchor = dropdown ? anchorBelow(command.closest('.split-button') ?? command) : undefined;
      return run(id, { anchor });
    }
    const windowControl = target.closest('[data-window]');
    if (windowControl) return windowButton(windowControl.dataset.window);
    const viewTab = target.closest('[data-view-tab]');
    if (viewTab) return showView(viewTab.dataset.viewTab);
    const panelTab = target.closest('[data-panel-tab]');
    if (panelTab) {
      const [side, id] = panelTab.dataset.panelTab.split(':');
      // A tab of a folded panel's rail unfolds the panel on that tab.
      const shown = side === 'left' ? 'showLeftPanel' : 'showRightPanel';
      if (!state.settings[shown]) return updateSettings({ [side === 'left' ? 'leftTab' : 'rightTab']: id, [shown]: true });
      updateSettings({ [side === 'left' ? 'leftTab' : 'rightTab']: id }, { quiet: true });
      return side === 'left' ? renderLeft() : renderRight();
    }
    const modelPick = target.closest('[data-model-key]');
    if (modelPick) return loadModelKey(modelPick.dataset.modelKey);
    const backend = target.closest('[data-backend]');
    if (backend && !backend.disabled) return setBackend(backend.dataset.backend);
    const resultRow = target.closest('[data-result]');
    if (resultRow) {
      const index = Number(resultRow.dataset.result);
      state.highlight = state.highlight === index ? -1 : index;
      state.views.image?.setHighlight?.(state.highlight);
      return renderRight();
    }
    const showAll = target.closest('[data-show-all]');
    if (showAll) return updateSettings(Object.fromEntries(SHOW_TOGGLES.map(([key]) => [key, showAll.dataset.showAll === 'on'])));
    const classAll = target.closest('[data-class-all]');
    if (classAll) {
      if (classAll.dataset.classAll === 'on') state.classFilter = null;
      else if (classAll.dataset.classAll === 'off') state.classFilter = new Set();
      else {
        const found = new Set([...(state.current?.result?.detections ?? []).map((d) => d.cls), ...(state.current?.result?.top ?? []).map((x) => x.cls)]);
        state.classFilter = found.size ? found : null;
      }
      renderLeft();
      return state.view?.settingsChanged?.(['classFilter']);
    }
    // A button of the current work view (its bar, its empty state, its lists).
    const act = target.closest('[data-act]');
    if (act && !act.disabled && act.closest('#view-host')) return state.view?.act?.(act.dataset.act, act);
    return undefined;
  });

  root.addEventListener('contextmenu', (event) => {
    const editable = event.target.closest('input:not([type="range"]):not([type="checkbox"]), textarea');
    if (editable) { event.preventDefault(); return textContextMenu(editable, event); }
    if (event.defaultPrevented) return undefined;
    event.preventDefault();
    if (event.target.closest('#start-page')) return contextMenu(event, 'start');
    if (event.target.closest('#statusbar')) return contextMenu(event, 'status');
    if (event.target.closest('#tabs')) return contextMenu(event, 'tab');
    if (event.target.closest('#bottom-panel')) return contextMenu(event, 'log');
    if (event.target.closest('.view-stage')) return contextMenu(event, 'picture');
    if (event.target.closest('.side-panel, #toolbar, #menubar')) return contextMenu(event, 'panel');
    return contextMenu(event, 'default');
  });

  const settingValue = (target) => {
    const key = target.dataset.setting;
    if (target.type === 'checkbox') return target.checked;
    if (target.type === 'range' || target.type === 'number') return Number(target.value);
    if (typeof state.settings[key] === 'number') return Number(target.value);
    return target.value;
  };

  root.addEventListener('change', (event) => {
    const target = event.target;
    if (target.closest('#view-host') && state.view?.change?.(target)) return undefined;
    if (target.dataset.setting) return updateSettings({ [target.dataset.setting]: settingValue(target) });
    if (target.dataset.classToggle !== undefined) {
      const names = engine.loaded ? engine.model.names : [];
      const set = state.classFilter ? new Set(state.classFilter) : new Set(names.map((_, i) => i));
      const k = Number(target.dataset.classToggle);
      if (target.checked) set.add(k); else set.delete(k);
      state.classFilter = set.size === names.length ? null : set;
      renderLeft();
      return state.view?.settingsChanged?.(['classFilter']);
    }
    if ('startToggle' in target.dataset) return updateSettings({ showStartPage: target.checked }, { quiet: true });
    if (target.dataset.startFx) return updateSettings({ [target.dataset.startFx]: /Ms$/.test(target.dataset.startFx) ? Number(target.value) : target.value }, { quiet: true });
    if ('startFxBack' in target.dataset) return updateSettings({ screenTransitionBack: target.checked }, { quiet: true });
    if (target.id === 'zoom-value') return setPictureZoom(parseFloat(target.value) || 100);
    if ('startSpeed' in target.dataset) return updateSettings({ motionSpeed: Number(target.value) }, { quiet: true });
    if ('startOpacity' in target.dataset) return updateSettings({ startBackgroundOpacity: Number(target.value) }, { quiet: true });
    if ('startRandom' in target.dataset) return updateSettings({ animationRandom: target.checked }, { quiet: true });
    if ('startInterval' in target.dataset) { startBackgroundChangedAt = Date.now(); return updateSettings({ animationInterval: Number(target.value) }, { quiet: true }); }
    return undefined;
  });

  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target.type === 'range' && target.dataset.setting) {
      const out = target.parentElement.querySelector('output');
      if (out) out.textContent = Number(target.value).toFixed(target.step && Number(target.step) >= 1 ? 0 : 2);
    }
    if (target.id === 'class-search') {
      clearTimeout(bindEvents.searchTimer);
      bindEvents.searchTimer = setTimeout(() => { state.classQuery = target.value; renderLeft(); }, 150);
    }
    if ('startSpeed' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; state.settings.motionSpeed = Number(target.value); }
    if ('startOpacity' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; root.querySelector('#start-page')?.style.setProperty('--start-bg-alpha', String(target.value / 100)); }
  });

  root.addEventListener('keydown', (event) => {
    if (event.target.id === 'zoom-value' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) { event.preventDefault(); setPictureZoom(zoomStep(viewZoom(), event.key === 'ArrowUp' ? 1 : -1)); } else if (event.target.id === 'zoom-value' && event.key === 'Enter') event.target.blur();
  });

  root.addEventListener('wheel', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.defaultPrevented) return;
    if (event.target.closest('.view-stage')) return;
    event.preventDefault();
    setUiZoom(state.settings.zoom + (event.deltaY < 0 ? ZOOM.step : -ZOOM.step));
  }, { passive: false });

  root.querySelectorAll('[data-split="left"], [data-split="right"]').forEach((splitter) => splitter.addEventListener('pointerdown', (event) => {
    const side = splitter.dataset.split;
    if ((side === 'left' && !state.settings.showLeftPanel) || (side === 'right' && !state.settings.showRightPanel)) return;
    event.preventDefault();
    const key = side === 'left' ? 'leftWidth' : 'rightWidth';
    const startWidth = state.settings[key];
    const minimum = PANEL_MIN[side];
    pointerDrag(event, {
      cursor: 'col-resize',
      move: (dx) => {
        const width = Math.max(minimum, Math.min(PANEL_MAX, startWidth + (side === 'left' ? dx : -dx)));
        root.style.setProperty(side === 'left' ? '--left-width' : '--right-width', `${width}px`);
        state.settings[key] = width;
      },
      end: (e, moved) => { if (moved) updateSettings({ [key]: state.settings[key] }, { quiet: true }); },
    });
  }));
  root.querySelector('[data-split="bottom"]')?.addEventListener('pointerdown', (event) => {
    if (!state.settings.showBottomPanel) return;
    event.preventDefault();
    const startHeight = bottomHeight();
    pointerDrag(event, {
      cursor: 'row-resize',
      move: (dx, dy) => {
        const height = Math.max(PANEL_MIN.bottom, Math.min(Math.round(window.innerHeight * BOTTOM_MAX_SHARE), startHeight - dy));
        root.style.setProperty('--bottom-height', `${height}px`);
        state.settings.bottomHeight = height;
      },
      end: (e, moved) => { if (moved) updateSettings({ bottomHeight: state.settings.bottomHeight }, { quiet: true }); },
    });
  });

  let hoverTimer = 0;
  let hoverName = null;
  let lastPoint = null;
  const menubar = root.querySelector('#menubar');
  const cancelHover = () => { clearTimeout(hoverTimer); hoverTimer = 0; hoverName = null; };
  menubar?.addEventListener('mousemove', (event) => {
    const moved = Boolean(lastPoint) && (lastPoint.x !== event.screenX || lastPoint.y !== event.screenY);
    lastPoint = { x: event.screenX, y: event.screenY };
    const item = event.target.closest?.('[data-menu]');
    if (!item) return cancelHover();
    const name = item.dataset.menu;
    if (!moved || hoverName === name || state.openMenu === name) return undefined;
    cancelHover();
    if (Date.now() - state.lastMenuClose.at < 400) return undefined;
    const open = () => {
      hoverTimer = 0;
      if (!item.isConnected || state.openMenu === name || hoverName !== name) return;
      if (Date.now() - state.lastMenuClose.at < 400) return;
      openMenubarMenu(name);
    };
    hoverName = name;
    if (MENUS[state.openMenu]) open();
    else hoverTimer = setTimeout(open, MENU_HOVER_MS);
    return undefined;
  });
  menubar?.addEventListener('mouseleave', () => { cancelHover(); lastPoint = null; });
  menubar?.addEventListener('mousedown', cancelHover);

  root.querySelector('#menubar')?.addEventListener('mousedown', (event) => {
    if (!desktop || event.button !== 0 || !event.target.closest?.('[data-window-drag]')) return;
    event.preventDefault();
    if (event.detail === 2) appWindow?.toggleMaximize().catch(() => {});
    else native.invoke('window_drag', {}).catch(() => {});
  });
  root.querySelector('[data-resize-grip]')?.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    native.invoke('window_drag', { edge: 'SouthEast' }).catch(() => appWindow?.startResizeDragging('SouthEast').catch(() => {}));
  });

  window.addEventListener('resize', frameThrottle(() => root.style.setProperty('--bottom-height', `${bottomHeight()}px`)));
  document.addEventListener('keydown', onKeyDown, true);

  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (state.settings.theme !== SYSTEM) return;
    applySettings({ ...state.settings, theme: '' });
  });

  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      const previous = state.settings;
      state.settings = loadSettings(globalThis.localStorage);
      applySettings(previous);
    } else if (event.key === RECENT_KEY || event.key === RECENT_DIRS_KEY) {
      state.recent = loadRecent(globalThis.localStorage);
      state.recentDirs = loadRecentDirs(globalThis.localStorage);
      renderStartPageIfShown();
      renderLeft();
    }
  });

  if (!desktop) {
    let depth = 0;
    document.addEventListener('dragenter', (event) => { if ([...(event.dataTransfer?.types ?? [])].includes('Files')) { depth += 1; setDropActive(true); event.preventDefault(); } });
    document.addEventListener('dragover', (event) => { event.preventDefault(); });
    document.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) setDropActive(false); });
    document.addEventListener('drop', (event) => {
      event.preventDefault();
      depth = 0;
      setDropActive(false);
      openFiles([...(event.dataTransfer?.files ?? [])]).catch((error) => showError('error.open', error));
    });
    document.addEventListener('paste', (event) => {
      if (event.target.closest?.('input, textarea')) return;
      const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (file) { event.preventDefault(); openPicture({ kind: 'file', file, name: file.name || 'clipboard.png' }); }
    });
  }

  setInterval(() => {
    const clock = root.querySelector('#status-clock');
    if (clock) clock.textContent = timeText(new Date());
  }, 15000);
}

const SHORTCUTS = [
  ['o', false, 'openHere'], ['o', true, 'openVideo'], ['m', false, 'openModel'], ['r', false, 'recent'], ['s', false, 'saveResultImage'], ['p', false, 'print'],
  ['c', true, 'copyResults'], ['=', false, 'zoomIn'], ['+', false, 'zoomIn'], ['-', false, 'zoomOut'], ['0', false, 'zoomFit'], ['1', false, 'zoomActual'],
  [',', false, 'settings'], ['l', true, 'language'], ['!', true, 'leftPanel'], ['1', true, 'leftPanel'], ['@', true, 'rightPanel'], ['2', true, 'rightPanel'],
  ['j', false, 'bottomPanel'], ['q', false, 'exit'], ['h', true, 'startPage'], ['b', true, 'shuffleBackground'],
];

/** The shortcut list (Settings › Shortcuts shows it). */
const SHORTCUT_LIST = () => [
  ...SHORTCUTS.filter(([, , id], i) => SHORTCUTS.findIndex(([, , other]) => other === id) === i).map(([key, shift, id]) => ({ id, keys: keyLabel(`Ctrl+${shift ? 'Shift+' : ''}${key.toUpperCase()}`) })),
  { id: 'run', keys: 'F5' }, { id: 'clearResult', keys: keyLabel('Shift+F5') }, { id: 'userGuide', keys: 'F1' }, ...VIEWS.slice(0, 9).map((id, i) => ({ id: `view:${id}`, keys: keyLabel(`Alt+${i + 1}`) })),
];

function onKeyDown(event) {
  const key = event.key.toLowerCase();
  const editing = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
  const mod = event.ctrlKey || event.metaKey;
  if (event.altKey && !mod && /^[1-9]$/.test(event.key)) {
    const id = VIEWS[Number(event.key) - 1];
    if (id) { event.preventDefault(); showView(id); }
    return;
  }
  if (mod && !event.altKey) {
    if (editing && ['x', 'c', 'v', 'z', 'y', 'a'].includes(key)) return;
    if (key === 'v' && !event.shiftKey && desktop) { event.preventDefault(); run('pasteImage'); return; }
    const shortcut = SHORTCUTS.find(([k, shift]) => k === key && shift === event.shiftKey);
    if (shortcut) { event.preventDefault(); event.stopPropagation(); run(shortcut[2]); }
    return;
  }
  if (key === 'f1') { event.preventDefault(); run('userGuide'); return; }
  if (key === 'f5') { event.preventDefault(); run(event.shiftKey ? 'clearResult' : 'run'); return; }
  if (editing) {
    if (key === 'escape') event.target.blur();
    return;
  }
  if (!state.showStart && state.view?.keyDown?.(key)) event.preventDefault();
}

// ───────────────────────── popup actions

function bindPopupActions() {
  popups.on('error', (error) => showError('error.unexpected', error));
  popups.on('report-error', (data) => showError(data.titleKey ?? 'error.unexpected', Object.assign(new Error(data.message), { stack: data.detail ?? '' }), data.context ?? ''));
  popups.on('choose-background', () => chooseBackground());
  popups.on('clear-background', () => removeBackground());
  popups.on('shuffle-background', () => shuffleBackground());
  popups.on('open-recent', (data) => openRecent(data.path));
  popups.on('open-folder', (data) => openRecent(data.path));
  popups.on('notice', (data) => notify(data.kind ?? 'info', data.text));
  popups.on('printed', () => notify('success', t('notice.printed')));
  popups.on('open-settings', (data) => openSettings(data.tab ?? 'general', { themeGroup: data.themeGroup }));
  popups.on('show-start', () => showStartPage(true));
  popups.on('open-doc', (data) => openDocWindow(data.doc === 'guide' ? 'guide' : 'tutorial'));
  // Print from a document window (user's guide, tutorial): this program's print window, not the browser's dialog.
  popups.on('doc-print', async (data) => {
    try {
      const params = await docPrintParams(data.doc === 'tutorial' ? 'tutorial' : 'guide', data.lang === 'en' ? 'en' : 'ko');
      if (params) popups.open('print', params);
    } catch (error) { showError('error.print', error); }
  });
  popups.on('env-request', () => { postEnv(); refreshEnv(); });
  popups.on('env-install', (data) => envStep('install', data.step ?? 'all'));
  popups.on('env-remove', (data) => envStep('remove', data.step));
  popups.on('env-cancel', () => native.invoke('env_cancel', {}).catch(() => {}));
  popups.on('env-open-folder', () => { if (state.env?.dirs?.root) openFolder(state.env.dirs.root); });
  popups.on('env-choose-python', async () => {
    const [path] = await native.chooseFiles(null, [{ name: 'Python', extensions: ['exe', ''] }], false);
    if (path) updateSettings({ pythonMode: 'custom', pythonPath: path });
  });
  popups.on('model-install', (data) => installModel(data.id, { load: Boolean(data.load) }));
  popups.on('model-download', async (data) => { await ensureWeights(data.id); });
  popups.on('model-remove', (data) => removeModel(data.id));
  popups.on('model-load', (data) => loadModelKey(data.key));
  popups.on('model-forget', async (data) => {
    await native.forgetWebModel(data.name);
    state.recent = removeRecent(state.recent, data.name);
    storeRecent(globalThis.localStorage, state.recent);
    postEnv();
    renderLeft();
  });
  popups.on('model-cache', async (data) => {
    try {
      const cache = await caches.open('myyoloworks-models');
      await cache.addAll(data.files.map((f) => new URL(`../${f}`, import.meta.url).href));
      notify('success', t('notice.cached'));
    } catch (error) { showError('error.download', error); }
  });
  popups.on('dataset-install', (data) => installDataset(data.id));
  popups.on('dataset-remove', (data) => removeDataset(data.id));
  popups.on('dataset-open', (data) => { const d = state.env?.datasets?.find((x) => x.id === data.id); if (d) openFolder(d.dir); });
}

// ───────────────────────── start-up

/** What the views, the start page and the panels use. */
const appApi = {
  state,
  desktop,
  t,
  language: () => getLanguage(),
  version: () => (state.info?.version ?? VERSION),
  settings: () => state.settings,
  update: (patch, options) => updateSettings(patch, options),
  notify,
  log,
  error: (key, error, context) => showError(key, error, context),
  busy: setBusy,
  progressStatus,
  engine: () => engine,
  /** The picture of the Picture view (other views start from it). */
  currentPictureRef: () => state.views.image?.ref ?? null,
  ensureModel,
  loadModelPath,
  openModelFile,
  modelChoices,
  modelKey,
  currentModelKey,
  modelBytes,
  loadInto,
  currentModelPath,
  availableBackends: async () => state.backends ?? (await detectBackends()) ?? BACKEND_IDS,
  predictOptions,
  drawOptions,
  drawTruth,
  drawTopClasses,
  setCurrent,
  zoomChanged,
  fitChanged,
  pointerAt,
  showView,
  openPicture,
  pickImages,
  pickVideo,
  askText,
  streamServer: () => native.streamServer(state.settings.pythonMode === 'custom' ? state.settings.pythonPath : null),
  pickImageFolder,
  pickDataset,
  datasetChoices,
  openDataset,
  datasetYamlPath,
  chooseWeightsFile,
  saveText,
  saveBytes,
  saveCanvas,
  copyText,
  openFolder,
  exportMenu,
  dropMenu,
  chooseFrom,
  pythonState,
  ensurePython,
  ensureWeights,
  pythonJob,
  cancelPython,
  openSettings,
  run,
  commands,
  popups,
  anchorBelow,
  renderAll,
};

async function start() {
  renderShell();
  bindEvents();
  bindPopupActions();
  state.fitter = watchCards(root);
  document.fonts?.ready.then(() => state.fitter.refit()).catch(() => {});
  await popups.init();
  await checkSampleVideos();
  state.info = await native.appInfo().catch(() => null);
  if (state.settings.animationRandom) updateSettings({ animation: randomAnimation(state.settings.animation) }, { quiet: true });
  setInterval(tickStartBackground, 1000);
  document.title = `MyYOLOWorks v${state.info?.version ?? VERSION}`;
  native.setBackendLanguage(state.settings.language);
  state.showStart = state.settings.showStartPage;
  applySettings({});
  await loadBackground();
  log(later('log.start', { version: state.info?.version ?? VERSION, platform: desktop ? `${state.info?.os ?? ''} ${state.info?.arch ?? ''}` : 'web' }));

  if (desktop) {
    appWindow.onCloseRequested(async (event) => {
      if (state.quitting) return;
      event.preventDefault();
      if (await confirmExit()) {
        state.quitting = true;
        await native.quitApp();
      }
    });
    getCurrentWebview().onDragDropEvent((event) => {
      const { type } = event.payload;
      if (type === 'enter' || type === 'over') setDropActive(true);
      else if (type === 'leave') setDropActive(false);
      else if (type === 'drop') { setDropActive(false); openPaths(event.payload.paths ?? []).catch((error) => showError('error.open', error)); }
    });
    native.listen('fatal-error', (fatal) => {
      const error = new Error(fatal.message);
      error.stack = [`${t('error.location')}: ${fatal.location}`, fatal.log ? `${t('error.log')}: ${fatal.log}` : '', '', fatal.backtrace].join('\n');
      showError('error.fatal', error, fatal.location);
    });
    refreshEnv().then(() => {
      if (state.settings.autoInstallPackages && state.env && !pythonReady() && state.env.autoInstallOnStart) envStep('install', 'all');
    });
  }

  trackMaximized();
  const startFiles = await native.startupFiles().catch(() => []);
  if (startFiles.length) { state.showStart = false; await openPaths(startFiles); }
  renderAll();
  if (desktop) {
    await appWindow.show();
    await appWindow.setFocus();
    setTimeout(() => popups.prewarm('menu'), 400);
  }
  // No model is loaded yet: the first run loads the remembered one (with a progress window), so
  // starting the program costs neither the runtime's memory nor its start-up work.
  if (state.settings.showWelcome && state.showStart && !globalThis.__MYYOLOWORKS_NO_WELCOME && !new URLSearchParams(location.search).has('nowelcome')) setTimeout(openWelcome, 600);
}

/** The welcome window belongs to the start page: leaving the page closes it. */
function closeWelcome() {
  if (popups.isOpen('welcome')) popups.close('welcome');
}

async function openWelcome() {
  if (!state.showStart) return;
  const result = await popups.open('welcome', {});
  if (result?.choice === 'demo') startDemo('detect');
  else if (result?.choice === 'guide') openDocWindow('tutorial');
}

// Test hook: the E2E suites drive the app through this (no effect on normal use).
window.__myyoloworks = {
  state,
  t,
  commands,
  popups,
  run,
  engine,
  menus: { MENUS, SUBMENUS, enabled: (id) => commandEnabled(id) },
  api: appApi,
  views: () => state.views,
  debug: () => ({ openMenu: state.openMenu, showStart: state.showStart, view: state.settings.view, focus: document.activeElement?.outerHTML?.slice(0, 80) ?? null, pending: [...popups.pending.keys()] }),
  actions: { openWelcome, showView, showStartPage, openPicture, openPaths, openRecent, loadModel, loadModelKey, startDemo, updateSettings, openSettings, setPictureZoom, showMenu, openMenubarMenu, contextMenu, withProgress, refreshEnv, ensureModel, openDataset, setBackend },
  screenChange: () => ({ running: screenChanging(), shown: shownScreen }),
  catalog: { MODELS, DATASETS, BUNDLED_MODELS, pythonBuildUrl },
  animationIcon,
};

start()
  .catch((error) => showError('error.unexpected', error, 'start'))
  .finally(() => {
    if (desktop) appWindow.show().then(() => appWindow.setFocus()).catch(() => {});
  });
