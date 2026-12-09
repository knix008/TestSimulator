// What every module of the main window shares: the app state, the popup host, notices and errors,
// the open design, the selection and one-step changes. Modules register their functions on `app`
// (app.renderAll, app.afterChange …) so they can call each other without import cycles at load time.
import { getCurrentWindow } from './platform/tauriapi.js';
import * as native from './platform/native.js';
import { PopupHost } from './platform/popups.js';
import { getLanguage, t } from './i18n.js';
import { loadSettings } from './domain/settings.js';
import { loadRecent, loadRecentDirs } from './domain/recent.js';
import { baseName } from './domain/paths.js';
import { canvasMeasure } from './design/text.js';
import { splitRef } from './design/resolve.js';
import { findNode, locate } from './design/model.js';
import { apply as applyMatrix, invert } from './design/geometry.js';

export const root = document.querySelector('#app');
export const desktop = native.isDesktop();
export const appWindow = desktop ? getCurrentWindow() : null;
export const popups = new PopupHost();
export const measure = canvasMeasure();
export const VERSION = native.BUILD.version;
export const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;

export const state = {
  settings: loadSettings(globalThis.localStorage),
  recent: loadRecent(globalThis.localStorage),
  recentDirs: loadRecentDirs(globalThis.localStorage),
  docs: [],
  active: null,
  /** Selected layers of the current page: references (an id, or "instance/inner" inside instances). */
  selection: [],
  tool: 'move',
  /** The tool each toolbar group shows (the last one used). */
  toolGroups: { move: 'move', frame: 'frame', shape: 'rect', pen: 'pen' },
  /** A tool kept after drawing (double click on its button). */
  toolLocked: false,
  expanded: new Set(),
  collapsedSections: new Set(),
  layerQuery: '',
  assetQuery: '',
  activeComment: null,
  variableCollection: null,
  notice: null,
  info: null,
  openMenu: null,
  lastMenuClose: { name: null, at: 0 },
  quitting: false,
  untitled: 0,
  dropActive: false,
  minWidth: 0,
  maximized: false,
  clipboard: null,
  showStart: false,
  view: null,
  player: null,
  pointer: null,
  fonts: [],
  dynamicMenus: new Map(),
  /** The state before a text layer was drawn (its creation and first typing are one undo step). */
  createBefore: null,
};

/** Functions the modules register for each other (renderAll, afterChange, run …). */
export const app = {};

export const activeTab = () => state.docs.find((doc) => doc.id === state.active) ?? null;
export const lang = () => getLanguage();
export const docName = (tab) => (tab.path ? baseName(tab.path) : tab.name ?? tab.doc.name);
export const currentView = () => state.view;

// ───────────────────────── notices & errors

let noticeTimer = 0;
export function notify(kind, text) {
  state.notice = { kind, text, at: Date.now() };
  state.noticeLog = [...(state.noticeLog ?? []).slice(-199), state.notice];
  app.noticeLogged?.();
  app.renderStatus?.();
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; app.renderStatus?.(); }, kind === 'error' ? 12000 : 6000);
}

export function formatError(error) {
  const text = native.errorText(error);
  if (/^[a-z]+\.[a-zA-Z.]+$/.test(text) && t(text) !== text) return { message: t(text), detail: error?.detail ?? '' };
  return { message: text, detail: error?.stack && !String(error.stack).startsWith(text) ? error.stack : error?.stack?.split('\n').slice(1).join('\n') ?? '' };
}

/** Shows an error in its own popup (details can be copied) and in the status bar. */
export function showError(titleKey, error, context = '') {
  const { message, detail } = formatError(error);
  console.error(titleKey, error);
  notify('error', `${t(titleKey)}: ${message}`);
  const info = state.info;
  return popups.open('error', {
    title: t(titleKey), message, detail: detail ?? '', context, time: new Date().toLocaleString(),
    app: info ? `${info.name} ${info.version} (${info.web ? 'web' : `${info.os}/${info.arch}`}, ${info.commit})` : `MyAppDesigner ${VERSION}`,
  });
}

// ───────────────────────── changes

/** Applies a change to the open design as one undo step and redraws. mutate(doc, page, tab). */
export function change(labelKey, mutate) {
  const tab = activeTab();
  if (!tab) return undefined;
  const result = tab.apply(t(labelKey), (doc, page) => mutate(doc, page, tab));
  app.afterChange?.();
  return result;
}

// ───────────────────────── selection

export const selRefs = () => state.selection;
/** The selected layers as drawn (resolved: _ref, _box, _m, _parent …). */
export const selNodes = () => state.selection.map((ref) => state.view?.index.get(ref)).filter(Boolean);
/** Selected layers stored in the document (not the insides of instances). */
export const storedIds = (refs = state.selection) => refs.filter((ref) => !splitRef(ref).inInstance && findNode(activeTab()?.doc ?? { pages: [] }, ref));
export const hasSelection = () => state.selection.length > 0;
export const resolvedOf = (ref) => state.view?.index.get(ref) ?? null;

/** Where layers sit on the page, for design/edit.js (boxes and moves in rotated parents). */
export function editContext() {
  return {
    boxOf: (id) => { const n = resolvedOf(id); return n ? { x: n._box.x, y: n._box.y, w: n._box.width, h: n._box.height } : null; },
    toLocal: (id, dx, dy) => {
      const tab = activeTab();
      const at = tab ? locate(tab.doc, id) : null;
      const parent = at?.parent ? resolvedOf(at.parent.id) : null;
      if (!parent) return { x: dx, y: dy };
      const inv = invert(parent._m);
      const o = applyMatrix(inv, { x: 0, y: 0 });
      const p = applyMatrix(inv, { x: dx, y: dy });
      return { x: p.x - o.x, y: p.y - o.y };
    },
  };
}

// ───────────────────────── asking

export async function ask(params) {
  const result = await popups.open('confirm', params);
  return result?.choice ?? 'cancel';
}

/** A one-line text: the entered value, or null when cancelled. */
export async function prompt({ title, label, value = '', icon = 'edit' }) {
  const result = await popups.open('prompt', { title, label, value, icon });
  return result && typeof result.value === 'string' ? result.value : null;
}

// ───────────────────────── screen positions of popups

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

export function toScreen(x, y) {
  if (popups.useFrames) return { x: window.screenX + x, y: window.screenY + y };
  estimateOffset();
  return { x: screenOffset.x + x, y: screenOffset.y + y };
}

export function anchorBelow(element) {
  const rect = element.getBoundingClientRect();
  const point = toScreen(rect.left, rect.bottom + 2);
  return { ...point, flipY: toScreen(rect.left, rect.top - 2).y };
}

export const anchorAt = (event) => { const p = toScreen(event.clientX, event.clientY); return { x: p.x + 1, y: p.y + 1, flipY: p.y }; };

export { t };
