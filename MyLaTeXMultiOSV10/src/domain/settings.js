// Preferences: one object in localStorage, always read through normalizeSettings, so that a missing, old
// or broken value falls back to its default. The kind of each value is the kind of its default.
import { UI_ZOOMS } from '../uizoom.js';
import { THEME_IDS, normalizeCustom } from '../themes.js';
import { SERVICES } from '../ai/services.js';

export const STORAGE_KEY = 'mylatex.settings';
export const ANIMATION_INTERVALS = [0, 15, 30, 60, 120, 300];
export const ANIMATIONS = ['aurora', 'waves', 'particles', 'constellation', 'bubbles', 'gridflow', 'flowchart', 'starfield', 'rain', 'snow', 'fireflies', 'ripples', 'coderain', 'hexagons', 'orbits', 'lava', 'spiral', 'confetti', 'nodes', 'ribbons', 'bezier', 'shapes', 'mesh', 'selection'];
export const TRANSITIONS = ['flip', 'flipUp', 'cube', 'cubeUp', 'carousel', 'door', 'swing', 'page', 'fold', 'zoom', 'tilt', 'spin', 'slide', 'random', 'none'];
export const TRANSITION_EASES = ['smooth', 'soft', 'snappy', 'spring', 'linear'];
export const TRANSITION_DEPTHS = ['near', 'normal', 'far'];
export const LEFT_TABS = ['outline', 'files', 'insert', 'math', 'signs', 'refs', 'pages', 'find'];
export const RIGHT_TABS = ['item', 'sources', 'info', 'ai'];
export const BOTTOM_TABS = ['problems', 'log', 'history', 'stats'];
/** What typesets: the engine that comes with the program, or one that is installed on the computer. */
export const ENGINES = ['tectonic', 'pdflatex', 'xelatex', 'lualatex'];
export const PANEL_LEAST = 240;
/** The left panel has eight tabs in its title. */
export const LEFT_LEAST = 288;
export const PANEL_MOST = 900;

export const DEFAULTS = Object.freeze({
  language: 'ko', theme: 'light', customTheme: null, fontFamily: '', fontSize: 13, fontWeight: 400, fontStyle: 'normal', uiZoom: 100, followContrast: true,
  // documents
  author: '', autosaveMinutes: 5, restoreSession: true, openIn: 'tab',
  // the text editor
  editorFont: '', editorSize: 14, editorLine: 1.6, indentSize: 2, lineNumbers: true, activeLine: true, wrap: true, spellcheck: false, mathPreview: true, snippetsPackages: true,
  // typesetting
  engine: 'tectonic', enginePlaces: '', buildOn: 'save', autoPackages: true, autoKorean: true, offline: false, shell: false, buildSeconds: 300, copyPdf: true,
  // the preview of the pages
  previewOn: true, previewPlace: 'beside', previewShare: 48, previewMode: 'width', previewZoom: 1, previewFollow: false,
  // view
  zoom: 1, zoomMode: 'page', across: 1, showStatusBar: true,
  leftOpen: true, rightOpen: true, bottomOpen: true, leftTab: 'outline', rightTab: 'item', bottomTab: 'problems', leftWidth: 288, rightWidth: 264, bottomHeight: 160,
  // start page
  showStartPage: true, askTutorial: true, startShowRecent: true, startShowBackground: true, startShowTransition: true, startRecentCount: 8, startCardOpacity: 82, startLayout: null,
  transition: 'flip', transitionMs: 650, transitionEase: 'smooth', transitionDepth: 'normal', transitionBack: true,
  backgroundKind: 'animated', animation: 'aurora', animationSpeed: 100, animationRandom: false, animationInterval: 0,
  // the user's guide window
  guideLanguage: '', guideSize: 100,
  // the assistant: which service, and for each its address and model; the keys are kept by the system (keystore), never here
  aiService: 'claude', aiModels: {}, aiUrls: {}, aiConfirm: true, aiThinking: true, aiEffort: 'medium', aiInstructions: '',
  // programs outside may run the commands (MCP, desktop)
  mcpOn: false, mcpWrite: true,
});
const CHOICES = {
  language: ['ko', 'en'], theme: THEME_IDS, uiZoom: UI_ZOOMS, fontStyle: ['normal', 'italic'], openIn: ['window', 'tab'], zoomMode: ['', 'width', 'page'], previewMode: ['', 'width', 'page'], previewPlace: ['beside', 'window'], engine: ENGINES, buildOn: ['save', 'type', 'off'], indentSize: [2, 4, 8], across: [1, 2],
  leftTab: LEFT_TABS, rightTab: RIGHT_TABS, bottomTab: BOTTOM_TABS, transition: TRANSITIONS, transitionEase: TRANSITION_EASES, transitionDepth: TRANSITION_DEPTHS,
  backgroundKind: ['animated', 'still'], animation: ANIMATIONS, animationInterval: ANIMATION_INTERVALS, guideLanguage: ['', 'ko', 'en'], aiService: SERVICES.map((s) => s.id), aiEffort: ['low', 'medium', 'high', 'xhigh', 'max'],
};
const RANGES = {
  fontSize: [10, 20], fontWeight: [100, 900], editorSize: [9, 32], editorLine: [1.1, 2.4], buildSeconds: [10, 3600], previewShare: [20, 80], previewZoom: [0.1, 5], autosaveMinutes: [0, 60], zoom: [0.1, 5], leftWidth: [LEFT_LEAST, PANEL_MOST], rightWidth: [PANEL_LEAST, PANEL_MOST], bottomHeight: [90, 520],
  startRecentCount: [3, 30], startCardOpacity: [20, 100], transitionMs: [200, 2000], animationSpeed: [0, 100], guideSize: [50, 250],
};
const words = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, v.slice(0, 500)])) : {});

export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const [key, usual] of Object.entries(DEFAULTS)) {
    const v = r[key];
    if (key === 'customTheme') out[key] = v ? normalizeCustom(v) : null;
    else if (key === 'startLayout') out[key] = v && typeof v === 'object' ? v : null;
    else if (key === 'aiModels' || key === 'aiUrls') out[key] = words(v);
    else if (CHOICES[key]) { const x = typeof usual === 'number' ? Number(v) : v; out[key] = CHOICES[key].includes(x) ? x : usual; } else if (typeof usual === 'boolean') out[key] = typeof v === 'boolean' ? v : usual;
    else if (typeof usual === 'number') { const n = Number(v ?? NaN); const [a, b] = RANGES[key]; out[key] = Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : usual; } else out[key] = typeof v === 'string' ? v.slice(0, 4000) : usual;
  }
  return out;
}
export function loadSettings(storage) {
  try { return normalizeSettings(JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null')); } catch { return normalizeSettings(null); }
}
export function storeSettings(storage, settings) {
  try { storage?.setItem(STORAGE_KEY, JSON.stringify(normalizeSettings(settings))); } catch { /* full or blocked: they live for this run */ }
}
/** First start after the installer: preferences back to their defaults (the token is used once). */
export function resetForNewInstall(storage, token) {
  if (!token || !storage || storage.getItem('mylatex.installToken') === String(token)) return;
  storage.removeItem(STORAGE_KEY);
  storage.setItem('mylatex.installToken', String(token));
}
export function applyInstallLanguage(storage, language) {
  if (language && storage) storeSettings(storage, { ...loadSettings(storage), language });
}

const RECENT = 'mylatex.recent';
export function loadRecent(storage) {
  try { const l = JSON.parse(storage?.getItem(RECENT) ?? '[]'); return Array.isArray(l) ? l.filter((x) => x && typeof x.path === 'string').slice(0, 30) : []; } catch { return []; }
}
export function storeRecent(storage, list) { try { storage?.setItem(RECENT, JSON.stringify(list.slice(0, 30))); } catch { /* as above */ } }
