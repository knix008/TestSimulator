// Main window: the title row (menus), the toolbar, the library (left), the preview (centre), the
// inspector (right), the timeline (bottom) and the status bar. One video project is open at a time.
// Files: .myvideo projects (media by path), .myvideot templates; export to MP4, WebM, GIF, WAV, PNG.
import { getCurrentWebview, getCurrentWindow } from './platform/tauriapi.js';
import { VideoDocument } from './domain/document.js';
import {
  ASPECTS, clipById, clipEnd, cloneProject, createProject, DEFAULT_SPHERE, FormatError, hasSound, isVisual, makeClip, mediaOf, newId, parseProjectText, projectDuration, serializeProject, trackById,
} from './domain/project.js';
import {
  addMarker, addTrack, clipForMedia, clipsAt, closeGaps, deleteClips, detachAudio, duplicateClips, freeTrack, isFree, pasteClips, placeClip, removeEmptyTracks, setSpeed, splitAt, transitionPartner,
} from './domain/timeline.js';
import { backgroundById, effectById, FONTS, LAYOUTS, nameOf, STICKERS, textStyleById, transitionById } from './domain/presets.js';
import { TEXT_EXTRA_KEYS } from './domain/presets-text.js';
import { customBackgroundById, newCustomId, removeCustomBackground, saveCustomBackground } from './domain/presets-backgrounds.js';
import { buildTemplate, templateById, TEMPLATE_GROUPS, TEMPLATES } from './domain/templates.js';
import { clearKeyframes, hasKeyframes, nextKeyframeTime, PATH_PROP, previousKeyframeTime, setEaseAt, setKeyframe, toggleKeyframe, VISUAL_KEYFRAME_PROPS } from './domain/keyframes.js';
import { autoCompose, composableMedia } from './domain/autocompose.js';
import { buildSample, SAMPLE_PREFIX, SAMPLE_PROJECTS } from './domain/samples.js';
import { unzip, zipStore } from './domain/zip.js';
import { addCaptions, captionCues, CAPTION_TEXT, CAPTION_Y, cuesFromScript, parseCaptions, toSrt, toVtt } from './domain/captions.js';
import { addRecent, loadRecent, loadRecentDirs, removeRecent, storeRecent, storeRecentDirs } from './domain/recent.js';
import {
  BOTTOM_MAX_SHARE, loadSettings, motionFactor, PANEL_MAX, PANEL_MIN, RECENT_DIRS_KEY, RECENT_KEY, SESSION_KEY, STORAGE_KEY, storeSettings, TIMELINE_ZOOM, ZOOM, ANIMATIONS,
} from './domain/settings.js';
import { CTRL_SHORTCUTS, PLAIN_SHORTCUTS } from './domain/shortcuts.js';
import { DOC_KINDS, docLabel, docWindowTitle } from './domain/helpdocs.js';
import { switchFlag } from './flags.js';
import { formatBytes, getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { PopupHost } from './platform/popups.js';
import { installPrinting } from './print/printhost.js';
import { applyFont, applyTheme, CUSTOM, DARK_THEMES, LIGHT_THEMES, randomThemeId, resolveTheme, SYSTEM, themeName } from './themes.js';
import { clamp, escapeHtml, frameThrottle, isMac, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { startPageHtml } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { captureScreen, dropCapture, playScreen, popupOptions, screenChanging, screenOptions } from './ui/transition.js';
import { MediaLibrary, mediaKindOf, probeUrl } from './media/library.js';
import { synthesizeAsync } from './media/synth-library.js';
import { musicById, soundById } from './domain/presets-audio.js';
import { encodeWav } from './export/wav.js';
import { editAccounts, uploadServices, uploadTo } from './features/upload.js';
import { speakText } from './ai/voice.js';
import { cleanVoice, denoise } from './media/audiofx.js';
import { findSilences, loudness, removeRanges, silencesOnTimeline } from './domain/silence.js';
import { canRecord, canRecordScreen, Recorder, recordingExt } from './media/recorder.js';
import { exportProject, exportSupport, formatById, snapshot } from './export/exporter.js';
import { TimelineView, timecode } from './ui/timeline.js';
import { PreviewView } from './ui/preview.js';
import { bindLibraryDrag, libraryHtml, paintPreviews, RAIL_IDS } from './ui/library.js';
import { StockPanel } from './ui/stock.js';
import { createPacks } from './ui/packs.js';
import { request } from './platform/net.js';
import { PACK_EXT } from './domain/pack-file.js';
import { ShareController } from './ui/share.js';
import { inspectorHtml, tabsFor } from './ui/inspector.js';
import { createAi } from './ai/features.js';
import { CLIP_SUBMENUS, createClipTools } from './features/clip-tools.js';
import { findSubtitles, fromAddress } from './features/from-web.js';
import { readSubtitleText } from './convert/subtitles.js';
import { createMoreTools, MORE_SUBMENUS } from './features/clip-more.js';
import { DEFAULT_SOUND, normalizeSound } from './media/soundfx.js';
import { EQ_PRESETS } from './domain/playback.js';
import { toolOf, TOOLS } from './tools/index.js';
import { sourceOf, engine } from './convert/engine.js';
import { TOOL_ICONS } from './tools/kit.js';

const root = document.querySelector('#app');
/** The AI features (ai/features.js), made once the app's API exists (start-up). */
let ai = null;
/** Following, repairs, scenes, beats, areas, looks, blocks (features/clip-tools.js). */
let clipTools = null;
/** There and back, split screen, backgrounds, levels, ready-made blocks (features/clip-more.js). */
let moreTools = null;
let packs = null;
const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const popups = new PopupHost();
popups.effect = (kind) => popupOptions(state.settings, kind);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const VERSION = native.BUILD.version;
const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;
const lang = () => getLanguage();
const baseName = (path) => String(path ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '';
const directoryOf = (path) => { const p = String(path ?? ''); const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')); return i > 0 ? p.slice(0, i) : ''; };
const extensionOf = (name) => (String(name).includes('.') ? String(name).split('.').pop().toLowerCase() : '');
const stripExtension = (name) => String(name).replace(/\.[^.\\/]+$/, '');
const fileSafe = (name) => String(name || 'video').replace(/[\\/:*?"<>|]/g, '_').trim() || 'video';
const isProjectName = (name) => ['myvideo', 'myvideot', 'myvideoz'].includes(extensionOf(name));
const isPackageName = (name) => extensionOf(name) === 'myvideoz';

const state = {
  settings: loadSettings(globalThis.localStorage),
  recent: loadRecent(globalThis.localStorage),
  recentDirs: loadRecentDirs(globalThis.localStorage),
  doc: null, // the active tab's video
  tabs: [], // { id, doc, selection, time }: one per open video (an empty tab has no doc)
  activeTab: null,
  selection: new Set(),
  clipboard: null,
  notice: null,
  info: null,
  openMenu: null,
  lastMenuClose: { name: null, at: 0 },
  quitting: false,
  dropActive: false,
  minWidth: 0,
  maximized: false,
  showStart: true,
  playing: false,
  mediaFilter: 'all',
  recording: null,
  recordMic: true,
  listening: null,
  fonts: [],
  dynamicMenus: new Map(),
  exporting: null,
};

const doc = () => state.doc;
let tabSeq = 0;
const tabRecord = (d = null, tool = null) => ({ id: `tab${tabSeq += 1}`, doc: d, selection: new Set(), time: 0, tool, view: null });
{ const first = tabRecord(); state.tabs.push(first); state.activeTab = first.id; }
const activeTabRecord = () => state.tabs.find((x) => x.id === state.activeTab) ?? null;
/** The active tab when it is a tool (the converter, the recorder …), and its running instance. */
const toolTab = () => { const tab = activeTabRecord(); return tab?.tool && !state.showStart ? tab : null; };
const toolView = () => toolTab()?.view ?? null;
/** Every open video (each tab's), the active one as it is now. */
const openDocs = () => state.tabs.map((x) => (x.id === state.activeTab ? state.doc : x.doc)).filter(Boolean);
const project = () => state.doc?.project ?? null;
const hasDoc = () => Boolean(state.doc);
const docName = (d = state.doc) => (d ? (d.path ? baseName(d.path) : d.name ?? (d.project.name || t('project.untitled'))) : '');

// ───────────────────────── notices & errors

let noticeTimer = 0;
function notify(kind, text) {
  state.notice = { kind, text, at: Date.now() };
  renderStatus();
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, kind === 'error' ? 12000 : 6000);
}

function formatError(error) {
  if (error instanceof FormatError || (error?.code && /^format\./.test(error.code))) return { message: t(error.code), detail: error.detail ?? '' };
  const text = native.errorText(error);
  if (/^[a-z]+\.[a-zA-Z.]+$/.test(text) && t(text) !== text) return { message: t(text), detail: error?.detail ?? '' };
  return { message: text, detail: error?.stack && !String(error.stack).startsWith(text) ? error.stack : error?.stack?.split('\n').slice(1).join('\n') ?? '' };
}

/** Shows an error in its own popup (details can be copied) and in the status bar. */
function showError(titleKey, error, context = '') {
  const { message, detail } = formatError(error);
  console.error(titleKey, error);
  notify('error', `${t(titleKey)}: ${message}`);
  const info = state.info;
  return popups.open('error', {
    title: t(titleKey), message, detail: detail ?? '', context, time: new Date().toLocaleString(),
    app: info ? `${info.name} ${info.version} (${info.web ? 'web' : `${info.os}/${info.arch}`}, ${info.commit})` : `MyVideoEditor ${VERSION}`,
  });
}

// The browser reports a ResizeObserver that could not deliver everything in one frame as an error; it is harmless.
const benign = (event) => /ResizeObserver loop/.test(String(event?.message ?? event?.error?.message ?? ''));
window.addEventListener('error', (event) => benign(event) || showError('error.unexpected', event.error ?? event.message, event.filename ? `${event.filename}:${event.lineno}` : ''));
window.addEventListener('unhandledrejection', (event) => showError('error.unexpected', event.reason));

// ───────────────────────── media: where a media item's file is

const generatedUrls = new Map();

/** A WAV blob URL for generated music or a sound effect (made once, in a worker: a promise). */
function generatedUrl(key) {
  if (!generatedUrls.has(key)) {
    const kind = key.split(':', 1)[0];
    const id = key.slice(kind.length + 1); // an endless track's id has colons of its own
    if (kind === 'logo') generatedUrls.set(key, state.settings.brand.logo);
    else generatedUrls.set(key, synthesizeAsync(kind, id).then((audio) => (audio ? URL.createObjectURL(new Blob([encodeWav(audio.channels, audio.rate)], { type: 'audio/wav' })) : null)).catch((error) => { generatedUrls.delete(key); throw error; }));
  }
  return generatedUrls.get(key);
}

async function samplePath(name) {
  if (!desktop) return new URL(`../samples/media/${encodeURIComponent(name)}`, import.meta.url).href;
  const path = await native.invoke('sample_media_path', { name });
  await native.allowMedia([path]);
  return native.mediaUrl(path);
}

/** The URL of a media item's file: generated, a bundled sample, a file on disk, or a web blob. Null when missing. */
async function resolveMedia(media) {
  if (media.generated) return generatedUrl(media.generated);
  if (media.path?.startsWith(SAMPLE_PREFIX)) return samplePath(media.path.slice(SAMPLE_PREFIX.length));
  if (media.path && desktop) {
    let path = media.path;
    let [exists] = await native.pathsExist([path]);
    // A project moved with its media: look beside the project file.
    if (!exists && state.doc?.path) {
      const beside = `${directoryOf(state.doc.path)}/${baseName(path)}`;
      [exists] = await native.pathsExist([beside]);
      if (exists) path = beside;
    }
    if (!exists) return null;
    await native.allowMedia([path]);
    return native.mediaUrl(path);
  }
  if (media.webId) {
    const blob = await native.loadWebMedia(media.webId);
    return blob ? URL.createObjectURL(blob) : null;
  }
  return null;
}

const library = new MediaLibrary({ resolve: resolveMedia });
library.unplayable = new Set();
library.onChange(frameThrottle(() => {
  if (state.settings.leftRail === 'media' && !state.showStart) renderLibrary();
  renderStatus();
}));

// Free online media (left panel › Online media) and sharing the exported video (File › Share).
const stock = new StockPanel({
  t, notify, showError, project: () => project(), dropPayload, importBlob, clipboardWrite: native.clipboardWrite,
  render: frameThrottle(() => { if (state.settings.leftRail === 'stock' && !state.showStart) renderLibraryKeepFocus(); }),
  projectEnd: () => (project() ? projectDuration(project()) : 0),
  form: (params) => popups.open('form', params),
  keys: () => state.settings.services.stockKeys,
  keepKeys: (stockKeys) => updateSettings({ services: { ...state.settings.services, stockKeys } }, { quiet: true }),
  colour: () => state.settings.brand.colors[0] ?? '#2563eb',
  download: desktop ? async (url) => { const got = await request({ url }, { timeout: 300 }); if (!got.ok) throw new Error(t('net.status', { status: got.status })); return new Blob([got.bytes]); } : null,
});
const sharing = new ShareController({
  t, desktop, popups, native, notify, showError, hasProject: () => Boolean(state.doc), savePackage: () => savePackage(), buildPackage: () => buildPackage(), exportVideo: () => run('exportVideo'),
  services: uploadServices(), upload: (service, file) => uploadTo(appApi, service, file), accounts: () => editAccounts(appApi),
});

/** Redraws the library and puts the focus back in the search box when it was there (typing goes on). */
function renderLibraryKeepFocus() {
  const box = ['[data-stock-query]', '[data-pack-query]'].find((sel) => document.activeElement?.matches?.(sel));
  const focused = Boolean(box);
  const caret = focused ? document.activeElement.selectionStart : null;
  renderLibrary();
  if (!focused) return;
  const input = root.querySelector(box);
  input?.focus();
  if (caret != null) input?.setSelectionRange(caret, caret);
}

/** Media of a file the user chose: probed for its length and size. */
async function mediaFromUrl(url, { name, kind, path = null, webId = null, size = 0, recorded = false }) {
  const info = await probeUrl(url, kind).catch(() => null);
  const media = {
    id: newId('m'), kind, name, path, webId, duration: info?.duration ?? (kind === 'image' ? 5 : 0), width: info?.width ?? 0, height: info?.height ?? 0,
    hasAudio: kind === 'image' ? false : info?.hasAudio ?? true, size, thumb: null, generated: null, recorded,
  };
  if (!info || (kind === 'video' && !info.width)) library.unplayable.add(media.id);
  library.setUrl(media.id, url);
  return media;
}

async function importPaths(paths, { place = null } = {}) {
  const items = [];
  for (const path of paths) {
    const name = baseName(path);
    const kind = mediaKindOf(name);
    if (!kind) { notify('error', t('notice.unsupportedFile', { name })); continue; }
    await native.allowMedia([path]);
    items.push(await mediaFromUrl(native.mediaUrl(path), { name, kind, path }));
  }
  return addMediaItems(items, { place });
}

async function importFiles(files, { place = null } = {}) {
  const items = [];
  for (const file of files) {
    const kind = mediaKindOf(file.name, file.type);
    if (!kind) { notify('error', t('notice.unsupportedFile', { name: file.name })); continue; }
    const webId = newId('w');
    await native.storeWebMedia(webId, file).catch(() => {});
    items.push(await mediaFromUrl(URL.createObjectURL(file), { name: file.name, kind, webId, size: file.size }));
  }
  return addMediaItems(items, { place });
}

/** A blob made here (a recording, speech, a still): stored as a file (desktop) or in the browser, then added. */
async function importBlob(blob, name, { place = null, recorded = true, credit = null } = {}) {
  const kind = mediaKindOf(name, blob.type);
  let media;
  if (desktop) {
    const path = await native.storeMediaFile(name, new Uint8Array(await blob.arrayBuffer()));
    await native.allowMedia([path]);
    media = await mediaFromUrl(native.mediaUrl(path), { name, kind, path, size: blob.size, recorded });
  } else {
    const webId = newId('w');
    await native.storeWebMedia(webId, blob).catch(() => {});
    media = await mediaFromUrl(URL.createObjectURL(blob), { name, kind, webId, size: blob.size, recorded });
  }
  // Free online media keep who made them and their license (the tooltip, the credits text).
  if (credit) media.credit = credit;
  return addMediaItems([media], { place });
}

/** Adds media to the project (a new project when none is open); `place` also puts them on the timeline. */
function addMediaItems(items, { place = null } = {}) {
  if (!items.length) return [];
  if (!state.doc) newProject({ silent: true });
  apply('op.import', (p) => {
    p.media.push(...items);
    if (place) {
      let at = place.at;
      for (const media of items) {
        const clip = placeClip(p, clipForMedia(media, { imageSeconds: state.settings.imageSeconds }), { at, trackId: place.trackId ?? preferredTrack(p, media.kind) });
        at = clipEnd(clip);
        if (place.select) state.selection = new Set([clip.id]);
      }
    }
  });
  notify('success', t('notice.imported', { count: items.length }));
  const unplayable = items.filter((m) => library.unplayable.has(m.id)).map((m) => m.id);
  if (unplayable.length) clipTools?.makePlayable(unplayable);
  return items;
}

/** Where a new media clip goes by default: the bottom visual track (the main video), the first audio track. */
function preferredTrack(p, kind) {
  const list = p.tracks.filter((tr) => tr.kind === (kind === 'audio' ? 'audio' : 'visual'));
  return (kind === 'audio' ? list[0] : list[list.length - 1])?.id ?? null;
}

async function importMediaDialog(kind = 'all', place = null) {
  try {
    if (desktop) {
      const paths = await native.chooseMediaFiles(state.settings.lastDirectory, kind);
      if (paths.length) { rememberDirectory(directoryOf(paths[0])); return await importPaths(paths, { place }); }
    } else {
      const files = await native.pickMediaWeb(kind);
      if (files.length) return await importFiles(files, { place });
    }
  } catch (error) {
    showError('error.import', error);
  }
  return [];
}

/** Puts another file in the place of a media item (a playable copy); the clips stay as they are. */
async function replaceMedia(id, blob, name) {
  let place;
  if (desktop) { const path = await native.storeMediaFile(name, new Uint8Array(await blob.arrayBuffer())); await native.allowMedia([path]); place = { path, webId: null, url: native.mediaUrl(path) }; } else { const webId = newId('w'); await native.storeWebMedia(webId, blob).catch(() => {}); place = { path: null, webId, url: URL.createObjectURL(blob) }; }
  const media = project()?.media.find((m) => m.id === id);
  if (!media) return;
  const info = await probeUrl(place.url, media.kind).catch(() => null);
  apply('op.relink', (p) => {
    const m = p.media.find((x) => x.id === id);
    Object.assign(m, { path: place.path, webId: place.webId, size: blob.size, width: info?.width || m.width, height: info?.height || m.height });
    const before = m.duration;
    if (info?.duration) m.duration = info.duration;
    // A clip placed before its length was known takes the whole file.
    if (!before && info?.duration) for (const c of p.clips) if (c.mediaId === id && c.type !== 'image') { c.in = 0; c.out = info.duration; c.duration = info.duration / c.speed; }
  });
  library.setUrl(id, place.url);
  for (const c of project().clips) if (c.mediaId === id) { const el = library.videos.get(c.id) ?? library.audios.get(c.id); if (el) el.src = place.url; }
  library.unplayable.delete(id);
  refreshAll();
}

/** Points missing media at files the user finds (one, or a folder that has them by name). */
async function relinkMedia(id) {
  const p = project();
  const media = p?.media.find((m) => m.id === id);
  if (!media) return;
  try {
    let path = null;
    let file = null;
    if (desktop) [path] = await native.chooseMediaFiles(state.settings.lastDirectory, media.kind);
    else [file] = await native.pickMediaWeb(media.kind);
    if (!path && !file) return;
    let url;
    if (path) { await native.allowMedia([path]); url = native.mediaUrl(path); } else { url = URL.createObjectURL(file); }
    apply('op.relink', (proj) => {
      const m = proj.media.find((x) => x.id === id);
      if (path) { m.path = path; m.webId = null; } else { m.webId = newId('w'); m.path = null; native.storeWebMedia(m.webId, file).catch(() => {}); }
    });
    library.setUrl(id, url);
    library.unplayable.delete(id);
    notify('success', t('notice.relinked', { name: media.name }));
    postMissing();
    refreshAll();
  } catch (error) {
    showError('error.import', error);
  }
}

async function relinkFolder() {
  if (!desktop) return relinkMedia(missingMedia()[0]?.id);
  const missing = missingMedia();
  if (!missing.length) return undefined;
  const [first] = await native.chooseMediaFiles(state.settings.lastDirectory, 'all');
  if (!first) return undefined;
  const dir = directoryOf(first);
  const candidates = missing.map((m) => `${dir}/${baseName(m.path ?? m.name)}`);
  const exists = await native.pathsExist(candidates);
  let count = 0;
  apply('op.relink', (p) => {
    missing.forEach((m, i) => { if (exists[i]) { p.media.find((x) => x.id === m.id).path = candidates[i]; count += 1; } });
  });
  for (const [i, m] of missing.entries()) if (exists[i]) library.forget(m.id);
  await Promise.all(missing.map((m) => library.url(m)));
  notify(count ? 'success' : 'info', t('notice.relinkedCount', { count }));
  postMissing();
  refreshAll();
  return undefined;
}

const missingMedia = () => (project()?.media ?? []).filter((m) => library.missing.has(m.id));
const postMissing = () => popups.post('missing', { type: 'missing', items: missingMedia().map((m) => ({ id: m.id, name: m.name, path: m.path, kind: m.kind })) });

/** After opening: checks every media file and offers to find the missing ones. */
async function checkMedia() {
  const p = project();
  if (!p) return;
  await Promise.all(p.media.map(async (m) => {
    const url = await library.url(m);
    if (!url || m.generated || m.kind === 'image') return;
    // A format this system cannot decode gets a badge (a video whose picture can't be decoded reports no size).
    const info = await probeUrl(url, m.kind).catch(() => null);
    if (!info || (m.kind === 'video' && !info.width)) library.unplayable.add(m.id); else library.unplayable.delete(m.id);
  }));
  if (project() !== p) return;
  const missing = missingMedia();
  refreshAll();
  if (missing.length) popups.open('missing', { items: missing.map((m) => ({ id: m.id, name: m.name, path: m.path, kind: m.kind })) });
  else ai?.syncMasks(); // background removal: masks from the AI cache, or made again
}

// ───────────────────────── editing (every change is one undo step)

/** Runs `fn(project)` as one undo step and redraws. */
function apply(labelKey, fn, { quiet = false } = {}) {
  const d = state.doc;
  if (!d) return undefined;
  stopLive();
  const result = d.apply(t(labelKey), fn);
  afterChange({ quiet });
  return result;
}

let liveActive = false;
function live(labelKey) { state.doc?.begin(t(labelKey)); liveActive = true; }
const liveChanged = frameThrottle(() => { state.doc?.touch(); preview?.refresh(); timeline?.render(); renderStatus(); renderTitleProject(); });
function commitLive() {
  if (!liveActive) return;
  liveActive = false;
  state.doc?.commit();
  afterChange();
}
function stopLive() { preview?.stopPicking?.(); if (liveActive) commitLive(); }

function afterChange({ quiet = false } = {}) {
  const p = project();
  if (p) {
    for (const id of [...state.selection]) if (!clipById(p, id)) state.selection.delete(id);
    pruneLibrary();
  }
  preview?.refresh();
  timeline?.render();
  renderInspector();
  if (!quiet) renderLibraryIf(['media', 'captions']);
  renderStatus();
  renderTitleProject();
  renderToolbarState();
  persistSession();
  ai?.syncMasks();
}

/** Lets go of media no open tab uses (the other tabs' videos keep theirs). */
function pruneLibrary() {
  const docs = openDocs();
  library.prune({ clips: docs.flatMap((d) => d.project.clips), media: docs.flatMap((d) => d.project.media) });
}

function refreshAll() { preview?.refresh(); timeline?.render(); renderInspector(); renderLibrary(); renderStatus(); }

function undo() {
  stopLive();
  const label = state.doc?.undo();
  if (label != null) { afterChange(); notify('info', t('notice.undone', { label })); }
}
function redo() {
  stopLive();
  const label = state.doc?.redo();
  if (label != null) { afterChange(); notify('info', t('notice.redone', { label })); }
}

// ───────────────────────── selection

const selectedClips = () => { const p = project(); return p ? [...state.selection].map((id) => clipById(p, id)).filter(Boolean) : []; };
const primaryClip = () => selectedClips()[0] ?? null;
const hasSelection = () => state.selection.size > 0;

function select(ids, { toggle = false } = {}) {
  if (toggle) { for (const id of ids) { if (state.selection.has(id)) state.selection.delete(id); else state.selection.add(id); } } else state.selection = new Set(ids);
  // A new kind of clip keeps the inspector tab when it has it.
  const clip = primaryClip();
  if (clip && !tabsFor(clip).includes(state.settings.rightRail)) updateSettings({ rightRail: tabsFor(clip)[0] }, { quiet: true });
  timeline?.render();
  preview?.refresh();
  renderInspector();
  renderLibraryIf(['captions']);
  renderStatus();
  renderToolbarState();
}

// ───────────────────────── the playhead

const time = () => preview?.time ?? 0;
function seek(t0, { scrub = false } = {}) {
  if (!preview) return;
  if (state.playing && scrub) preview.player.pause();
  preview.seek(t0);
}

function onTime(t0) {
  timeline?.movePlayhead(t0);
  if (state.playing) timeline?.follow(t0);
  const now = root.querySelector('#status-time');
  if (now) now.textContent = timecode(t0, { fps: project()?.fps ?? 30 });
  // The keyframe diamonds and keyed values in the inspector follow the playhead (not while playing).
  if (!state.playing && hasKeyframes(primaryClip())) renderInspectorSoon();
}
const renderInspectorSoon = frameThrottle(() => renderInspector());

function onPlayState(playing) {
  state.playing = playing;
  if (!playing) { preview?.refresh(); if (hasKeyframes(primaryClip())) renderInspector(); }
  renderToolbarState();
}

// ───────────────────────── adding things to the timeline

/** A clip of something from the library. `place.at` null: media go to the end of their track, the rest at the playhead. */
function clipOf(payload, p) {
  const s = state.settings;
  const L = lang();
  switch (payload.kind) {
    case 'text': {
      const style = textStyleById(payload.id);
      const content = style.text?.content ?? (payload.content ?? t('text.default'));
      return makeClip('text', {
        duration: s.textSeconds, name: content, text: { ...style.text, content, ...(s.brand.font ? { font: s.brand.font } : {}) }, transform: { ...(style.transform ?? {}) },
        animIn: style.animIn ?? 'fade', animOut: style.animOut ?? 'fade',
      });
    }
    case 'caption': return makeClip('caption', { duration: 3, name: t('captions.newCue'), text: { ...CAPTION_TEXT, content: t('captions.newCue') }, transform: { y: CAPTION_Y }, animIn: 'fade', animOut: 'fade' });
    case 'shape': return makeClip('shape', { duration: s.textSeconds, name: '', shape: { kind: payload.id, fill: s.brand.colors[0] ?? '#2563eb', stroke: '', strokeWidth: 0 }, transform: { scale: 0.8 }, animIn: 'pop', animOut: 'fade' });
    case 'sticker': return makeClip('sticker', { duration: s.textSeconds, name: nameOf(STICKERS.find((x) => x.id === payload.id), L), sticker: { kind: payload.id }, transform: { scale: 0.8 }, animIn: 'pop', animOut: 'fade' });
    case 'background':
    case 'overlay': {
      // The clip keeps a copy of the generator: it keeps drawing when a custom background is changed or deleted.
      const bg = payload.generator ? payload : backgroundById(payload.id) ?? customBackgroundById(s.customBackgrounds, payload.id);
      if (!bg) return null;
      return makeClip('background', { duration: s.imageSeconds, name: nameOf(bg, L), generator: { ...bg.generator } });
    }
    case 'music':
    case 'sound': {
      const def = payload.kind === 'music' ? musicById(payload.id) : soundById(payload.id);
      if (!def) return null;
      const key = `${payload.kind}:${payload.id}`;
      let media = p.media.find((m) => m.generated === key);
      if (!media) { media = { id: newId('m'), kind: 'audio', name: nameOf(def, L), path: null, webId: null, duration: def.seconds, width: 0, height: 0, hasAudio: true, size: 0, thumb: null, generated: key, recorded: false }; p.media.push(media); }
      return makeClip('audio', { mediaId: media.id, duration: def.seconds, in: 0, out: def.seconds, name: media.name, volume: payload.kind === 'music' ? 0.6 : 1, audioFadeOut: payload.kind === 'music' ? 2 : 0 });
    }
    case 'logo': {
      if (!s.brand.logo) return null;
      let media = p.media.find((m) => m.generated === 'logo');
      if (!media) { media = { id: newId('m'), kind: 'image', name: t('brand.logo'), path: null, webId: null, duration: 5, width: 512, height: 512, hasAudio: false, size: 0, thumb: null, generated: 'logo', recorded: false }; p.media.push(media); }
      generatedUrls.delete('logo');
      return makeClip('image', { mediaId: media.id, duration: s.imageSeconds, in: 0, out: s.imageSeconds, name: media.name, transform: { x: 0.88, y: 0.14, scale: 0.18 } });
    }
    default: return null;
  }
}

/** Something from the library dropped on the timeline (or added with its + button). */
function dropPayload(payload, { at = null, trackId = null } = {}) {
  if (!payload) return undefined;
  if (payload.kind === 'template') return newFromTemplate(payload.id);
  if (!state.doc) newProject({ silent: true });
  if (payload.kind === 'transition') return applyTransition(payload.id, { at, trackId });
  if (payload.kind === 'pack') return packs.use(payload.pack, payload.item, { at, trackId }).catch((error) => showError('pack.failed', error));
  if (payload.kind === 'stock') return stock.add(payload.id, { at, trackId, select: true });
  if (payload.kind === 'media') {
    const media = project().media.find((m) => m.id === payload.id);
    if (!media) return undefined;
    return apply('op.addClip', (p) => {
      const clip = placeClip(p, clipForMedia(media, { imageSeconds: state.settings.imageSeconds }), { at, trackId: trackId ?? preferredTrack(p, media.kind) });
      state.selection = new Set([clip.id]);
    });
  }
  return apply('op.addClip', (p) => {
    const clip = clipOf(payload, p);
    if (!clip) return;
    const track = trackId ? trackById(p, trackId) : null;
    let preferId = track && ((clip.type === 'audio') === (track.kind === 'audio')) ? track.id : null;
    if (!preferId && payload.kind === 'background') preferId = preferredTrack(p, 'visual');
    const start = at ?? time();
    clip.start = start;
    clip.trackId = freeTrack(p, clip.type === 'audio' ? 'audio' : 'visual', start, start + clip.duration, { preferId: preferId ?? (clip.type === 'audio' ? preferredTrack(p, 'audio') : p.tracks.find((tr) => tr.kind === 'visual')?.id) }).id;
    p.clips.push(clip);
    state.selection = new Set([clip.id]);
  });
}

/** Files dropped on the timeline (web): imported, then placed there. */
function dropFiles(files, place) { return importFiles(files, { place: { ...place, select: true } }); }

/** A transition onto the clip under the drop point, or onto the selected clips. */
function applyTransition(id, { at = null, trackId = null } = {}) {
  const p = project();
  let targets = selectedClips().filter(isVisual);
  if (at !== null && trackId) {
    const hit = p.clips.find((c) => c.trackId === trackId && at >= c.start && at < clipEnd(c));
    if (hit) targets = [hit];
  }
  if (!targets.length) { notify('info', t('notice.selectForTransition')); return undefined; }
  const seconds = state.settings.transitionSeconds;
  apply('op.transition', () => { for (const c of targets) c.transition = id === 'none' ? null : { kind: id, duration: c.transition?.duration ?? seconds }; });
  const withPartner = targets.filter((c) => transitionPartner(p, c));
  if (id !== 'none') notify(withPartner.length ? 'success' : 'info', withPartner.length ? t('notice.transitionSet', { name: nameOf(transitionById(id), lang()) }) : t('notice.transitionNoPartner'));
  return undefined;
}

// ───────────────────────── clip commands

function splitHere() {
  const p = project();
  const t0 = time();
  const ids = hasSelection() ? [...state.selection] : clipsAt(p, t0).map((c) => c.id);
  if (!ids.length) return;
  apply('op.split', (proj) => { const made = splitAt(proj, t0, ids); if (made?.length) state.selection = new Set(made.map((c) => c.id)); });
}

async function deleteSelected({ ripple = state.settings.rippleDelete } = {}) {
  if (!hasSelection()) return;
  const ids = [...state.selection];
  apply(ripple ? 'op.rippleDelete' : 'op.delete', (p) => { deleteClips(p, ids, { ripple }); removeEmptyTracks(p); });
  state.selection.clear();
  afterChange();
}

function copySelected({ cut = false } = {}) {
  const clips = selectedClips();
  if (!clips.length) return;
  const start = Math.min(...clips.map((c) => c.start));
  state.clipboard = { clips: JSON.parse(JSON.stringify(clips)), start, media: project().media.filter((m) => clips.some((c) => c.mediaId === m.id)) };
  if (cut) deleteSelected({ ripple: false });
  notify('info', t(cut ? 'notice.cut' : 'notice.copied', { count: clips.length }));
}

function paste() {
  if (!state.clipboard) return;
  if (!state.doc) newProject({ silent: true });
  apply('op.paste', (p) => {
    for (const m of state.clipboard.media) if (!p.media.some((x) => x.id === m.id)) p.media.push(JSON.parse(JSON.stringify(m)));
    const made = pasteClips(p, JSON.parse(JSON.stringify(state.clipboard.clips)), time());
    state.selection = new Set(made.map((c) => c.id));
  });
}

function duplicate() {
  if (!hasSelection()) return;
  apply('op.duplicate', (p) => { const made = duplicateClips(p, [...state.selection]); state.selection = new Set(made.map((c) => c.id)); });
}

function selectAll() { const p = project(); if (p) select(p.clips.map((c) => c.id)); }

/** The end of a move in the timeline: overlapping clips go to a free track (a new one below the rows when asked). */
function finishMove(ids, { newTrack = false } = {}) {
  const p = project();
  if (newTrack && ids.length) {
    const kind = clipById(p, ids[0]).type === 'audio' ? 'audio' : 'visual';
    const track = addTrack(p, kind, kind === 'visual' ? 0 : null);
    for (const id of ids) { const c = clipById(p, id); if ((c.type === 'audio') === (kind === 'audio')) c.trackId = track.id; }
  }
  for (const id of ids) {
    const c = clipById(p, id);
    if (!isFree(p, c.trackId, c.start, clipEnd(c), ids)) c.trackId = freeTrack(p, c.type === 'audio' ? 'audio' : 'visual', c.start, clipEnd(c), { preferId: c.trackId, except: ids }).id;
  }
  removeEmptyTracks(p);
  commitLive();
}

/** Sets a field (dot path) of every selected clip that has it. `liveEdit`: while a slider is dragged. */
function setClipField(path, value, { liveEdit = false } = {}) {
  const clips = selectedClips();
  if (!clips.length) return;
  const write = (clip) => {
    if (path === '@sphere') { if (clip.type === 'video' || clip.type === 'image') clip.sphere = value ? { ...DEFAULT_SPHERE } : null; return; }
    if (path === '@eq') { clip.audioFx = { ...(clip.audioFx ?? JSON.parse(JSON.stringify(DEFAULT_SOUND))), eq: [...EQ_PRESETS[value]] }; if (!liveEdit) clip.audioFx = normalizeSound(clip.audioFx); return; }
    if (path.startsWith('audioFx.')) clip.audioFx ??= JSON.parse(JSON.stringify(DEFAULT_SOUND));
    if (path === '@speed') { setSpeed(project(), clip.id, Number(value)); return; }
    if (path === '@layout') { const l = LAYOUTS.find((x) => x.id === value); if (l) Object.assign(clip.transform, l.transform); return; }
    // A keyed value: the key at the playhead is set (or added).
    if (PATH_PROP[path] && hasKeyframes(clip, PATH_PROP[path])) { setKeyframe(clip, PATH_PROP[path], clamp(time() - clip.start, 0, clip.duration), Number(value)); return; }
    const keys = path.split('.');
    let obj = clip;
    for (const k of keys.slice(0, -1)) { if (obj[k] == null) return; obj = obj[k]; }
    const last = keys[keys.length - 1];
    if (!(last in obj) && !['karaoke', 'karaokeColor', 'area', 'areaAmount', 'stroke', 'box', 'font', 'italic', 'upper', 'letterSpacing', 'strokeWidth', 'boxOpacity', 'shadow', 'align', 'width', 'weight'].includes(last)) return;
    obj[last] = value;
    if (path === 'text.boxOpacity' && value > 0 && !clip.text.box) clip.text.box = '#000000';
    if (path === 'text.stroke' && !clip.text.strokeWidth) clip.text.strokeWidth = 4;
    if (path.startsWith('audioFx.') && !liveEdit) clip.audioFx = normalizeSound(clip.audioFx);
    if (path === 'text.content') clip.name = String(value).split('\n')[0].slice(0, 60);
    if (['fadeIn', 'fadeOut', 'audioFadeIn', 'audioFadeOut'].includes(path)) clip[path] = Math.min(clip[path], clip.duration);
  };
  if (liveEdit) {
    live('op.edit');
    for (const clip of clips) write(clip);
    liveChanged();
    return;
  }
  stopLive();
  apply('op.edit', () => { for (const clip of clips) write(clip); });
}

function inspectorAction(id) {
  const clips = selectedClips();
  switch (id) {
    case 'export': return run('exportVideo');
    case 'snapshot': return run('snapshot');
    case 'aiReanalyse': return clips[0] ? ai?.reanalyse(clips[0]) : undefined;
    case 'aiTitle': return run('aiTitle');
    case 'rotateLeft': return apply('op.rotate', () => { for (const c of clips) c.transform.rotation = ((c.transform.rotation - 90 + 540) % 360) - 180; });
    case 'rotateRight': return apply('op.rotate', () => { for (const c of clips) c.transform.rotation = ((c.transform.rotation + 90 + 540) % 360) - 180; });
    case 'flipH': return apply('op.flip', () => { for (const c of clips) c.transform.flipH = !c.transform.flipH; });
    case 'flipV': return apply('op.flip', () => { for (const c of clips) c.transform.flipV = !c.transform.flipV; });
    case 'kfClearAll': return apply('op.keyframesClear', () => { for (const c of clips) clearKeyframes(c, time() - c.start); });
    case 'resetTransform': return apply('op.reset', () => { for (const c of clips) clearKeyframes(c, 0, VISUAL_KEYFRAME_PROPS); for (const c of clips) c.transform = { ...c.transform, x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false, crop: { l: 0, t: 0, r: 0, b: 0 } }; });
    case 'resetAdjust': return apply('op.reset', () => { for (const c of clips) { for (const k of Object.keys(c.adjust)) c.adjust[k] = 0; c.filter = 'none'; c.filterAmount = 1; } });
    case 'clearEffects': return apply('op.effects', () => { for (const c of clips) c.effects = []; });
    case 'split': return splitHere();
    case 'detachAudio': return apply('op.detachAudio', (p) => { for (const c of clips) if (c.type === 'video') detachAudio(p, c.id); });
    case 'freeze': return freezeFrame();
    case 'denoise': return cleanAudio('denoise');
    case 'cleanVoice': return cleanAudio('voice');
    case 'fadeBoth': return apply('op.fade', () => { for (const c of clips) { const f = Math.min(1, c.duration / 4); if (isVisual(c)) { c.fadeIn = f; c.fadeOut = f; } if (c.type === 'audio' || c.type === 'video') { c.audioFadeIn = f; c.audioFadeOut = f; } } });
    case 'fadeNone': return apply('op.fade', () => { for (const c of clips) { c.fadeIn = 0; c.fadeOut = 0; c.audioFadeIn = 0; c.audioFadeOut = 0; } });
    case 'transitionAll': {
      const tr = clips[0]?.transition;
      if (!tr) return undefined;
      return apply('op.transition', (p) => { for (const c of p.clips) if (isVisual(c) && transitionPartner(p, { ...c, transition: tr })) c.transition = { ...tr }; });
    }
    case 'soundReset': return apply('op.reset', () => { for (const c of clips) c.audioFx = null; });
    case 'lutNone': return setClipField('lut', '');
    default: return commands[id] ? run(id) : undefined;
  }
}

/** The keyframe buttons of the inspector: toggle a key at the playhead, go to the previous / next key, set the ease. */
function keyframeAction({ kfToggle, kfNav, kfProp, kfEase }) {
  const clip = primaryClip();
  if (!clip) return undefined;
  const local = time() - clip.start;
  if (kfToggle) {
    if (local < -1e-6 || local > clip.duration + 1e-6) return undefined;
    return apply('op.keyframe', () => { for (const c of selectedClips()) toggleKeyframe(c, kfToggle, clamp(time() - c.start, 0, c.duration)); });
  }
  if (kfNav) {
    const to = kfNav === 'next' ? nextKeyframeTime(clip, local, kfProp ? [kfProp] : undefined) : previousKeyframeTime(clip, local, kfProp ? [kfProp] : undefined);
    if (to !== null) { preview?.player.pause(); seek(clip.start + to); renderInspector(); }
    return undefined;
  }
  if (kfEase) return apply('op.keyframe', () => { for (const c of selectedClips()) setEaseAt(c, time() - c.start, kfEase); });
  return undefined;
}

function toggleEffect(id) {
  const def = effectById(id);
  apply('op.effects', () => {
    for (const c of selectedClips().filter(isVisual)) {
      const i = c.effects.findIndex((e) => e.id === id);
      if (i >= 0) c.effects.splice(i, 1);
      else if (c.effects.length < 8) c.effects.push({ id, amount: def?.def ?? 0.5 });
    }
  });
}

function applyTextStyle(id) {
  const style = textStyleById(id);
  apply('op.textStyle', () => {
    for (const c of selectedClips().filter((x) => x.text)) {
      const content = c.text.content;
      const base = { ...c.text, stroke: '', strokeWidth: 0, box: '', letterSpacing: 0, upper: false, italic: false, underline: false, font: '', shadowColor: 'rgba(0,0,0,0.55)', boxOpacity: 1, boxPadding: 0.4, boxRadius: 0.25, lineHeight: 1.2 };
      for (const key of TEXT_EXTRA_KEYS) delete base[key];
      c.text = { ...base, ...style.text, content };
      if (style.animIn) c.animIn = style.animIn;
    }
  });
}

/** A still of the frame at the playhead, put in for 3 s there (the rest moves on). */
async function freezeFrame() {
  const p = project();
  const clip = primaryClip();
  if (!clip || clip.type !== 'video') return;
  try {
    const t0 = clamp(time(), clip.start, clipEnd(clip) - 0.01);
    const bytes = await snapshot(p, library, t0, Math.min(p.width, p.height));
    const [media] = await importBlob(new Blob([bytes], { type: 'image/png' }), `${fileSafe(stripExtension(clip.name || 'frame'))}-${timecode(t0, { short: true }).replace(/:/g, '-')}.png`, { recorded: false });
    if (!media) return;
    apply('op.freeze', (proj) => {
      const ids = splitAt(proj, t0, [clip.id]);
      const right = ids?.[0];
      const shift = 3;
      for (const c of proj.clips) if (c.trackId === clip.trackId && c.start >= t0 - 1e-6) c.start += shift;
      const still = clipForMedia(media, { imageSeconds: shift });
      still.start = t0;
      still.trackId = clip.trackId;
      proj.clips.push(still);
      state.selection = new Set([still.id]);
      if (right) state.selection.add(right.id);
    });
  } catch (error) {
    showError('error.command', error, t('inspector.freeze'));
  }
}

// ───────────────────────── audio clean-up

/** The clip whose sound an audio tool works on: an audio clip, or a video that still plays its own sound. */
function soundClip() {
  const p = project();
  const clip = primaryClip();
  return p && clip && (clip.type === 'audio' || clip.type === 'video') && hasSound(p, clip) ? clip : null;
}

/** The decoded sound of a clip's media as planar channels, or null. */
async function clipSound(clip) {
  const media = mediaOf(project(), clip);
  const buffer = media && await library.decode(media);
  library.release(media?.id);
  if (!buffer) return null;
  return { media, rate: buffer.sampleRate, channels: Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)) };
}

/** Cuts the quiet stretches out of the selected clip (and its linked sound), closing the holes. */
async function removeSilence() {
  const clip = soundClip();
  if (!clip) return;
  try {
    notify('info', t('notice.analysing'));
    const sound = await clipSound(clip);
    if (!sound) { notify('error', t('inspector.noSound')); return; }
    const cfg = state.settings;
    const silences = findSilences(loudness(sound.channels, sound.rate), { threshold: cfg.silenceThreshold, minDuration: cfg.silenceMin, padding: cfg.silencePadding });
    const ranges = silencesOnTimeline(clip, silences);
    if (!ranges.length) { notify('info', t('notice.noSilence')); return; }
    let removed = 0;
    apply('op.removeSilence', (p) => { removed = removeRanges(p, clip.id, ranges); });
    notify('success', t('notice.silenceRemoved', { count: ranges.length, seconds: removed.toFixed(1) }));
  } catch (error) {
    showError('error.command', error, t('action.removeSilence'));
  }
}

/** Makes a cleaned copy of the clip's sound ('denoise' or 'voice') and plays it in place of the original. */
async function cleanAudio(mode = 'denoise') {
  const clip = soundClip();
  if (!clip) return;
  try {
    notify('info', t('notice.cleaning'));
    await new Promise((r) => setTimeout(r, 30));
    const sound = await clipSound(clip);
    if (!sound) { notify('error', t('inspector.noSound')); return; }
    const out = mode === 'voice' ? cleanVoice(sound.channels, sound.rate) : denoise(sound.channels, sound.rate);
    const blob = new Blob([encodeWav(out, sound.rate)], { type: 'audio/wav' });
    const name = `${fileSafe(stripExtension(sound.media.name || 'sound'))}-${mode === 'voice' ? 'voice' : 'clean'}.wav`;
    await replaceSound(clip, blob, name, mode === 'voice' ? 'op.cleanVoice' : 'op.denoise', mode === 'voice');
  } catch (error) {
    showError('error.command', error, t(mode === 'voice' ? 'action.cleanVoice' : 'action.denoise'));
  }
}

/** A treated copy of a clip's sound plays in place of the original (a video's sound is taken off it first). */
async function replaceSound(clip, blob, name, op, voice = false) {
  const [clean] = await importBlob(blob, name, { recorded: false });
  if (!clean) return;
  const ids = selectedClips().filter((c) => c.mediaId === clip.mediaId && (c.type === 'audio' || c.type === 'video')).map((c) => c.id);
  apply(op, (p) => {
    const done = [];
    for (const id of ids) {
      let target = clipById(p, id);
      if (target?.type === 'video') target = detachAudio(p, target.id);
      if (!target) continue;
      target.mediaId = clean.id;
      if (voice) target.enhance = false;
      done.push(target.id);
    }
    if (done.length) state.selection = new Set(done);
  });
  notify('success', t('notice.cleaned', { name }));
}

// ───────────────────────── tracks and markers

function addTrackCommand(kind = 'visual') { apply('op.addTrack', (p) => addTrack(p, kind, kind === 'visual' ? 0 : null)); }
function toggleTrack(id, key) { apply('op.track', (p) => { const tr = trackById(p, id); if (tr) tr[key] = !tr[key]; }); }
async function renameTrack(id) {
  const tr = trackById(project(), id);
  if (!tr) return;
  const result = await popups.open('prompt', { title: t('timeline.renameTrack'), label: t('timeline.trackName'), value: tr.name, icon: 'trackVisual' });
  if (result && 'value' in result) apply('op.rename', (p) => { trackById(p, id).name = String(result.value).trim(); });
}
function deleteTrack(id) {
  apply('op.deleteTrack', (p) => {
    const tr = trackById(p, id);
    if (!tr || p.tracks.filter((x) => x.kind === tr.kind).length <= 1) { if (tr) { p.clips = p.clips.filter((c) => c.trackId !== id); } return; }
    p.clips = p.clips.filter((c) => c.trackId !== id);
    p.tracks = p.tracks.filter((x) => x.id !== id);
  });
}
function moveTrack(id, direction) {
  apply('op.track', (p) => {
    const i = p.tracks.findIndex((x) => x.id === id);
    const j = i + direction;
    if (i < 0 || j < 0 || j >= p.tracks.length || p.tracks[j].kind !== p.tracks[i].kind) return;
    [p.tracks[i], p.tracks[j]] = [p.tracks[j], p.tracks[i]];
  });
}

function markerAdd() { if (hasDoc()) apply('op.marker', (p) => addMarker(p, time(), '')); }
async function renameMarker(id) {
  const m = project()?.markers.find((x) => x.id === id);
  if (!m) return;
  const result = await popups.open('prompt', { title: t('timeline.renameMarker'), label: t('timeline.markerName'), value: m.label, icon: 'marker' });
  if (result && 'value' in result) apply('op.marker', (p) => { p.markers.find((x) => x.id === id).label = String(result.value).trim(); });
}
function deleteMarker(id) { apply('op.marker', (p) => { p.markers = p.markers.filter((m) => m.id !== id); }); }
function markerStep(direction) {
  const p = project();
  if (!p?.markers.length) return;
  const t0 = time();
  const list = p.markers.map((m) => m.time).sort((a, b) => a - b);
  const next = direction > 0 ? list.find((x) => x > t0 + 1e-3) : [...list].reverse().find((x) => x < t0 - 1e-3);
  if (next !== undefined) seek(next);
}

function closeGapsCommand() {
  const clip = primaryClip();
  apply('op.closeGaps', (p) => { for (const tr of p.tracks) if (!clip || tr.id === clip.trackId) closeGaps(p, tr.id); });
}

// ───────────────────────── projects

function setDoc(d, { silent = false } = {}) {
  stopLive();
  preview?.player.pause();
  state.doc = d;
  const tab = activeTabRecord();
  if (tab) { tab.doc = d; tab.time = 0; }
  state.selection = new Set();
  if (tab) tab.selection = state.selection;
  state.showStart = false;
  pruneLibrary();
  mountEditor();
  if (preview) preview.seek(0);
  persistSession();
  renderAll();
  if (d && !silent) checkMedia();
}

/** Opens a video in the active tab when it is empty, else in a new tab (nothing open is replaced). */
function openDoc(d, options = {}) {
  if (state.doc || activeTabRecord()?.tool) newTab(d, options); else setDoc(d, options);
}

// ───────────────────────── tabs (one video each)

/** Keeps the active tab's video, selection and time in its record. */
function saveTabView() {
  const tab = activeTabRecord();
  if (!tab) return;
  tab.doc = state.doc;
  tab.selection = state.selection;
  if (preview && state.doc) tab.time = time();
}

function showTab(tab) {
  state.activeTab = tab.id;
  if (tab.doc) state.lastVideoTab = tab.id;
  state.doc = tab.doc;
  state.selection = tab.selection;
  state.showStart = false;
  pruneLibrary();
  mountEditor();
  if (preview) preview.seek(tab.time);
  persistSession();
  renderAll();
  scrollActiveTabIntoView();
}

/** A new tab: empty (the start buttons), or with a video. */
function newTab(d = null, options = {}) {
  stopLive();
  preview?.player.pause();
  saveTabView();
  const tab = tabRecord();
  state.tabs.push(tab);
  state.activeTab = tab.id;
  state.doc = null;
  state.selection = tab.selection;
  setDoc(d, options);
  scrollActiveTabIntoView();
  return tab;
}

// ───────────────────────── tools (a tab each, kept running while other tabs show)

/** Opens a tool: its tab when there is one, else the active tab if that is empty, else a new tab. */
async function openTool(id, params = null) {
  const def = toolOf(id);
  if (!def) return null;
  let tab = state.tabs.find((x) => x.tool === id);
  if (!tab) {
    const { default: View } = await def.load();
    stopLive();
    preview?.player.pause();
    saveTabView();
    const active = activeTabRecord();
    tab = !state.doc && active && !active.tool ? active : null;
    if (!tab) { tab = tabRecord(); state.tabs.push(tab); }
    tab.tool = id;
    const host = document.createElement('div');
    host.className = `tool-view tool-${id}`;
    host.dataset.tool = id;
    root.querySelector('#tool-host').append(host);
    tab.view = new View(appApi, host, params ?? {});
    showTab(tab);
    tab.view.render();
  } else if (tab.id !== state.activeTab || state.showStart) {
    if (tab.id === state.activeTab) showStartPage(false); else switchTab(tab.id);
  }
  if (params) await tab.view.open?.(params);
  return tab.view;
}

/** The tab with a video that was used last (a new video when none is open): where tools send their results. */
async function editorTab() {
  const tab = state.tabs.find((x) => x.id === state.lastVideoTab && x.doc) ?? state.tabs.find((x) => x.doc);
  if (tab) switchTab(tab.id); else newProject({ silent: true });
}

function switchTab(id) {
  const tab = state.tabs.find((x) => x.id === id);
  if (!tab) return;
  if (id === state.activeTab) { if (state.showStart) showStartPage(false); return; }
  stopLive();
  preview?.player.pause();
  saveTabView();
  showTab(tab);
}

function stepTab(direction) {
  if (state.tabs.length < 2) return;
  const i = state.tabs.findIndex((x) => x.id === state.activeTab);
  switchTab(state.tabs[(i + direction + state.tabs.length) % state.tabs.length].id);
}

/** Closes a tab (asks to save its changes first); the last tab stays, empty. */
async function closeTab(id = state.activeTab) {
  const tab = state.tabs.find((x) => x.id === id);
  if (!tab) return false;
  if (id !== state.activeTab && tab.doc?.dirty) switchTab(id);
  const d = id === state.activeTab ? state.doc : tab.doc;
  if (d?.dirty && !(await confirmClose(d))) return false;
  if (tab.view) {
    if (tab.view.busy && (await ask({ icon: 'warning', title: t('tools.busyTitle'), message: t('tools.busyMessage', { name: t(`tool.${tab.tool}`) }), buttons: [{ id: 'cancel', label: t('confirm.cancel'), primary: true }, { id: 'close', label: t('tools.closeAnyway'), danger: true }] })) !== 'close') return false;
    tab.view.destroy();
    tab.view.host.remove();
    tab.view = null;
    tab.tool = null;
    if (state.tabs.length === 1) { renderAll(); return true; }
  }
  if (state.tabs.length === 1) { if (state.doc) setDoc(null); return true; }
  const index = state.tabs.indexOf(tab);
  state.tabs.splice(index, 1);
  if (id === state.activeTab) {
    stopLive();
    preview?.player.pause();
    showTab(state.tabs[Math.min(index, state.tabs.length - 1)]);
  } else {
    pruneLibrary();
    persistSession();
    renderTabs();
  }
  return true;
}

function renderTabs() {
  const bar = root.querySelector('#tabs');
  if (!bar) return;
  const strip = bar.querySelector('.tab-strip');
  const scroll = strip?.scrollLeft ?? 0;
  const tabName = (d) => (d ? docName(d) : t('tabs.newTab'));
  const nav = (id, glyph) => `<button class="tab-scroll" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(commands[id].label))}" ${state.tabs.length < 2 ? 'disabled' : ''}>${icon(glyph)}</button>`;
  bar.innerHTML = `
    <div class="tab-strip"><div class="tab-list" role="tablist" aria-label="${escapeHtml(t('tabs.list'))}">
      ${state.tabs.map((x) => {
        const d = x.id === state.activeTab ? state.doc : x.doc;
        const active = x.id === state.activeTab;
        const name = x.tool ? t(`tool.${x.tool}`) : tabName(d);
        return `<div class="tab ${active ? 'active' : ''} ${d?.dirty ? 'dirty' : ''} ${d || x.tool ? '' : 'empty'}" role="tab" aria-selected="${active}" data-tab="${x.id}" title="${escapeHtml(d?.path ?? name)}">${icon(x.tool ? TOOL_ICONS[x.tool] : d ? 'clapper' : 'fileNew')}<span class="tab-name">${escapeHtml(name)}</span><span class="tab-dirty" aria-hidden="true">●</span><button class="tab-close" data-tab-close="${x.id}" title="${escapeHtml(t('tabs.close'))}" aria-label="${escapeHtml(t('tabs.close'))}">${icon('close')}</button></div>`;
      }).join('')}
    </div></div>
    <button class="tab-add" data-command="newTab" title="${escapeHtml(commandTip('newTab'))}" aria-label="${escapeHtml(t('action.newTab'))}">${icon('plus')}</button>
    <div class="tab-nav">${nav('prevTab', 'chevronLeft')}${nav('nextTab', 'chevronRight')}</div>`;
  const next = bar.querySelector('.tab-strip');
  next.scrollLeft = scroll;
}

function scrollActiveTabIntoView() {
  const strip = root.querySelector('#tabs .tab-strip');
  const tab = strip?.querySelector('.tab.active');
  if (!tab) return;
  const left = tab.offsetLeft;
  const right = left + tab.offsetWidth;
  if (left < strip.scrollLeft) strip.scrollLeft = left;
  else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth;
}

/** What an empty tab shows: the app, a line about it and the ways to start, in the middle. */
function renderEmptyTab() {
  const host = root.querySelector('#empty-tab');
  if (!host) return;
  const b = (id, glyph, label, extra = '') => `<button class="button empty-tab-button" data-command="${id}" title="${escapeHtml(commandTip(id))}" ${extra}>${icon(glyph)}<span>${escapeHtml(t(label))}</span></button>`;
  host.innerHTML = `<div class="empty-tab-hero">
      <img class="empty-tab-icon" src="${APP_ICON}" alt="" />
      <h1 class="empty-tab-title">MyVideoEditor</h1>
      <p class="empty-tab-text">${escapeHtml(t('emptyTab.text'))}</p>
      <div class="empty-tab-actions">
        ${b('new', 'fileNew', 'action.new')}${b('open', 'folderOpen', 'action.open')}
        ${b('newFromTemplate', 'templateVideo', 'action.newFromTemplate')}${b('importMedia', 'importMedia', 'action.importMedia')}
        ${b('recordScreen', 'recordScreen', 'action.recordScreen', canRecordScreen() ? '' : 'disabled')}${b('startPage', 'home', 'action.startPage')}
      </div>
      <div class="empty-tab-tools" role="group" aria-label="${escapeHtml(t('menu.tools'))}">${TOOLS.map((x) => `<button class="empty-tool" data-command="tool:${x.id}" title="${escapeHtml(commandTip(`tool:${x.id}`))}">${icon(TOOL_ICONS[x.id])}<span>${escapeHtml(t(`tool.${x.id}`))}</span></button>`).join('')}</div>
      <p class="empty-tab-hint">${icon('drop')}<span>${escapeHtml(t('emptyTab.hint'))}</span></p>
    </div>`;
}

function newProject({ aspect = state.settings.defaultAspect, fps = state.settings.defaultFps, name = '', silent = false } = {}) {
  openDoc(new VideoDocument(createProject({ name, aspect, fps })), { silent });
  if (!silent) notify('success', t('notice.newProject'));
  return state.doc;
}

/** Can this video be closed? (asks to save it first when it has changes) */
async function confirmClose(d = state.doc) {
  if (!d || !d.dirty) return true;
  const choice = await ask({
    icon: 'save', title: t('confirm.closeTitle'), message: t('confirm.closeMessage', { name: docName(d) }),
    buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'discard', label: t('confirm.discard'), icon: 'trash', danger: true }, { id: 'save', label: t('confirm.save'), icon: 'save', primary: true }],
  });
  if (choice === 'cancel') return false;
  if (choice === 'save') return d === state.doc ? saveDoc() : false;
  return true;
}

async function newProjectAsk() {
  const result = await popups.open('newvideo', {});
  if (!result) return;
  newProject({ aspect: result.aspect, fps: result.fps, name: result.name });
}

async function newFromTemplate(id) {
  const p = buildTemplate(id, { language: lang(), name: t(`template.${id}`), fps: state.settings.defaultFps });
  openDoc(new VideoDocument(p, { template: true, name: t(`template.${id}`) }));
  notify('success', t('notice.template', { name: t(`template.${id}`) }));
}

/**
 * Automatic video: the media of this video (all, or the ones picked), a style, a length and music
 * make a finished video in a new tab (the open one stays as it was).
 */
async function autoVideo() {
  const p = project();
  const items = p ? composableMedia(p.media).filter((m) => !library.missing.has(m.id)) : [];
  if (!items.length) { notify('info', t('autoVideo.noMedia')); return railOpen('media'); }
  const result = await popups.open('autovideo', {
    media: items.map((m) => ({ id: m.id, name: m.name, kind: m.kind })), title: p.name || '', style: state.autoVideo?.style, length: state.autoVideo?.length, music: state.autoVideo?.music,
  });
  if (!result?.media?.length) return;
  state.autoVideo = { style: result.style, length: result.length, music: result.music ?? '' };
  const chosen = items.filter((m) => result.media.includes(m.id));
  const base = p.name || docName(state.doc) || t('project.untitled');
  const made = autoCompose(chosen, {
    style: result.style, length: result.length, musicId: result.music, name: t('autoVideo.projectName', { name: base }), aspect: ASPECTS[p.aspect] ? p.aspect : '16:9', fps: p.fps,
    title: result.title, endText: t('autoVideo.endCard'), language: lang(),
  });
  if (!made) { notify('info', t('autoVideo.noMedia')); return undefined; }
  if (!ASPECTS[p.aspect]) { made.aspect = p.aspect; made.width = p.width; made.height = p.height; }
  made.background = p.background;
  const d = new VideoDocument(made, { name: made.name, template: true });
  d.saved = ''; // not saved yet: closing it asks first
  openDoc(d);
  notify('success', t('autoVideo.done', { name: made.name, length: timecode(projectDuration(made), { short: true }) }));
  return d;
}

async function openSample(id) {
  const p = buildSample(id, { language: lang() });
  if (!p) return;
  openDoc(new VideoDocument(p, { template: true, name: p.name }));
  notify('success', t('notice.sample', { name: p.name }));
}

// ───────────────────────── files

function rememberRecent(entry) {
  state.recent = addRecent(loadRecent(globalThis.localStorage), entry);
  storeRecent(globalThis.localStorage, state.recent);
  if (!entry.web) rememberDirectory(directoryOf(entry.path));
}

function rememberDirectory(dir) {
  if (!dir) return;
  state.recentDirs = addRecent(loadRecentDirs(globalThis.localStorage), { path: dir });
  storeRecentDirs(globalThis.localStorage, state.recentDirs);
  if (state.settings.lastDirectory !== dir) updateSettings({ lastDirectory: dir }, { quiet: true });
}

function openText(name, text, { path = null, handle = null } = {}) {
  const { project: p, kind } = parseProjectText(text);
  const template = kind === 'template' || extensionOf(name) === 'myvideot';
  openDoc(new VideoDocument(p, { path: template ? null : path, handle: template ? null : handle, name: template ? (p.name || stripExtension(name)) : name, template }));
  rememberRecent(path ? { path, title: p.name } : { path: name, title: p.name, web: true });
  notify('success', t('notice.opened', { name }));
}

async function openPath(path) {
  const name = baseName(path);
  const kind = mediaKindOf(name);
  if (kind) return importPaths([path], { place: { at: null } });
  if (!isProjectName(name)) { notify('error', t('notice.unsupportedFile', { name })); return undefined; }
  const same = (a) => a && a.replace(/\\/g, '/').toLowerCase() === path.replace(/\\/g, '/').toLowerCase();
  const open = state.tabs.find((x) => same((x.id === state.activeTab ? state.doc : x.doc)?.path));
  if (open) { switchTab(open.id); notify('info', t('notice.alreadyOpen', { name })); return undefined; }
  try {
    if (isPackageName(name)) {
      await native.allowMedia([path]);
      const bytes = await withProgress('progress.open', name, async () => new Uint8Array(await (await fetch(native.mediaUrl(path))).arrayBuffer()));
      await openPackage(name, bytes);
      rememberRecent({ path, title: stripExtension(name) });
      return undefined;
    }
    const text = await withProgress('progress.open', name, (op) => native.readTextFile(path, op));
    openText(name, text, { path });
  } catch (error) {
    showError('error.open', error, path);
  }
  return undefined;
}

async function openWithDialog(directory = null) {
  try {
    if (desktop) {
      const [path] = await native.chooseProjectToOpen(directory ?? state.settings.lastDirectory);
      if (path) await openPath(path);
    } else {
      const [file] = await native.pickProjectFilesWeb();
      if (file) {
        if (isPackageName(file.name)) await openPackage(file.name, await file.file.arrayBuffer());
        else openText(file.name, file.content, { handle: file.handle });
      }
    }
  } catch (error) {
    showError('error.open', error);
  }
}

async function openRecent(path) {
  const item = state.recent.find((entry) => entry.path === path);
  if (item?.web || !desktop) {
    const handle = await native.loadWebHandle(path);
    if (handle?.getFile) {
      try {
        if ((await handle.queryPermission?.({ mode: 'read' })) !== 'granted') await handle.requestPermission?.({ mode: 'read' });
        const file = await handle.getFile();
        openText(file.name, await file.text(), { handle });
        return undefined;
      } catch (error) {
        return showError('error.open', error, path);
      }
    }
    return notify('info', t('notice.webRecent'));
  }
  const [exists] = await native.pathsExist([path]);
  if (!exists) {
    const choice = await ask({
      icon: 'warning', title: t('recent.missingTitle'), message: t('recent.missingMessage', { path }),
      buttons: [{ id: 'keep', label: t('recent.keep') }, { id: 'remove', label: t('recent.removeEntry'), icon: 'trash', primary: true }],
    });
    if (choice === 'remove') { state.recent = removeRecent(state.recent, path); storeRecent(globalThis.localStorage, state.recent); renderAll(); }
    return undefined;
  }
  return openPath(path);
}

function clearRecentAll() {
  state.recent = [];
  state.recentDirs = [];
  storeRecent(globalThis.localStorage, []);
  storeRecentDirs(globalThis.localStorage, []);
  notify('success', t('notice.recentCleared'));
  renderAll();
}

const safeName = () => fileSafe(state.doc?.path ? stripExtension(baseName(state.doc.path)) : state.doc?.project.name || t('project.untitled'));

/** Saves the project (or, `template`, a copy as a template). New projects and templates ask for a file name. */
async function saveDoc({ saveAs = false, template = false } = {}) {
  const d = state.doc;
  if (!d) return false;
  stopLive();
  const ext = template ? 'myvideot' : 'myvideo';
  const text = serializeProject(d.project, { kind: template ? 'template' : 'project' });
  const suggested = `${safeName()}.${ext}`;
  try {
    if (desktop) {
      let path = template ? null : d.path;
      if (!path || saveAs || extensionOf(path) !== ext) {
        const dir = d.path ? directoryOf(d.path) : state.settings.lastDirectory;
        path = await native.chooseSavePath(dir ? `${dir}/${suggested}` : suggested, [ext]);
        if (!path) return false;
        if (extensionOf(path) !== ext) path = `${path}.${ext}`;
      }
      await withProgress('progress.save', baseName(path), (op) => native.writeTextFile(path, text, op));
      if (!template) { d.markSaved(path); d.name = null; d.fromTemplate = false; rememberRecent({ path, title: d.project.name }); }
      notify('success', t('notice.saved', { name: baseName(path) }));
    } else {
      const saved = await native.saveFileWeb(text, { name: suggested, handle: template ? null : d.handle, saveAs: template || saveAs || !d.handle });
      if (!saved) return false;
      if (!template) {
        d.handle = saved.handle;
        d.name = saved.name;
        d.markSaved(null);
        if (saved.handle) native.storeWebHandle(saved.name, saved.handle);
        rememberRecent({ path: saved.name, title: d.project.name, web: true });
      }
      notify('success', t('notice.saved', { name: saved.name }));
    }
    renderTitleProject();
    renderStatus();
    return true;
  } catch (error) {
    showError('error.save', error);
    return false;
  }
}

/** Writes bytes the user names (exports, captions, stills): a save dialog on the desktop, a download on the web. */
async function saveBytes(bytes, name, ext, mime) {
  if (desktop) {
    const dir = state.doc?.path ? directoryOf(state.doc.path) : state.settings.lastDirectory;
    let path = await native.chooseSavePath(dir ? `${dir}/${name}` : name, [ext]);
    if (!path) return null;
    if (extensionOf(path) !== ext) path = `${path}.${ext}`;
    await native.writeBinaryFile(path, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    rememberDirectory(directoryOf(path));
    return path;
  }
  const saved = await native.saveFileWeb(new Blob([bytes], { type: mime }), { name, saveAs: true, mime });
  return saved ? saved.name : null;
}

// ───────────────────────── packages (.myvideoz: the project with its media, to move it elsewhere)

const PACKAGE_PROJECT = 'project.myvideo';
const PACKAGE_PREFIX = 'package:';

/** The project and every media file it uses as the bytes of one .myvideoz file: { bytes, name } (null: no project). */
async function buildPackage() {
  const d = state.doc;
  if (!d) return null;
  const p = cloneProject(d.project);
  const files = [];
  await withProgress('progress.package', docName(), async () => {
    for (const m of p.media) {
      if (m.generated) continue;
      const url = await library.url(d.project.media.find((x) => x.id === m.id));
      if (!url) continue;
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
      const entry = `media/${m.id}-${fileSafe(m.name)}`;
      files.push({ name: entry, bytes });
      m.path = `${PACKAGE_PREFIX}${entry}`;
      m.webId = null;
    }
  });
  files.unshift({ name: PACKAGE_PROJECT, bytes: new TextEncoder().encode(serializeProject(p)) });
  return { bytes: zipStore(files), name: `${fileSafe(stripExtension(docName()) || p.name)}.myvideoz` };
}

/** Saves the project and every media file it uses as one .myvideoz file; returns where (null: not saved). */
async function savePackage() {
  try {
    const pack = await buildPackage();
    if (!pack) return null;
    const saved = await saveBytes(pack.bytes, pack.name, 'myvideoz', 'application/zip');
    if (saved) notify('success', t('notice.packageSaved', { name: baseName(saved), size: formatBytes(pack.bytes.length) }));
    return saved;
  } catch (error) {
    showError('error.package', error);
    return null;
  }
}

/** Opens a .myvideoz: its media are stored (desktop: the app's media folder; web: the browser's storage). */
async function openPackage(name, bytes) {
  const files = await unzip(bytes);
  const text = files.get(PACKAGE_PROJECT);
  if (!text) throw Object.assign(new Error('no project in the package'), { code: 'package.invalid' });
  const { project: p } = parseProjectText(new TextDecoder().decode(text));
  const urls = new Map();
  for (const m of p.media) {
    if (!m.path?.startsWith(PACKAGE_PREFIX)) continue;
    const data = files.get(m.path.slice(PACKAGE_PREFIX.length));
    if (!data) { m.path = null; continue; }
    if (desktop) {
      m.path = await native.storeMediaFile(m.name, data);
      await native.allowMedia([m.path]);
    } else {
      m.webId = newId('w');
      m.path = null;
      const blob = new Blob([data]);
      await native.storeWebMedia(m.webId, blob).catch(() => {});
      urls.set(m.id, URL.createObjectURL(blob));
    }
  }
  openDoc(new VideoDocument(p, { name: stripExtension(name), template: true }), { silent: true });
  for (const [id, url] of urls) library.setUrl(id, url);
  checkMedia();
  notify('success', t('notice.opened', { name }));
}

function persistSession() {
  try {
    globalThis.localStorage?.setItem(SESSION_KEY, JSON.stringify({ files: openDocs().map((d) => d.path).filter(Boolean) }));
  } catch { /* private mode */ }
}

async function restoreSession() {
  if (!desktop || !state.settings.restoreSession) return;
  if (state.instance && !state.instance.first) return;
  let files = [];
  try { files = JSON.parse(globalThis.localStorage?.getItem(SESSION_KEY) ?? '{}').files ?? []; } catch { /* none */ }
  if (!files.length) return;
  const exists = await native.pathsExist(files);
  for (const [i, file] of files.entries()) if (exists[i]) await openPath(file);
}

// ───────────────────────── export

let exportAbort = null;

async function exportVideo({ format = null } = {}) {
  const p = project();
  if (!p) return;
  stopLive();
  preview?.player.pause();
  const support = await exportSupport().catch(() => ({}));
  const range = selectionRange();
  const options = await popups.open('export', {
    name: docName(), duration: projectDuration(p), width: p.width, height: p.height, fps: p.fps, time: time(), support,
    selection: range, marks: null, format,
  });
  if (!options) return;
  if (options.format !== 'png' && projectDuration(p) <= 0) { notify('info', t('export.empty')); return; }
  const def = formatById(options.format);
  const name = `${safeName()}.${def.ext}`;
  exportAbort = new AbortController();
  const started = performance.now();
  state.exporting = { format: options.format };
  popups.open('rendering', { name, title: t('render.title') });
  let stage = 'prepare';
  const post = (message) => popups.post('rendering', message);
  try {
    const result = await exportProject(cloneProject(p), library, { ...options, time: time() }, {
      signal: exportAbort.signal,
      onProgress: (pr) => {
        stage = pr.stage;
        post({ type: 'render', phase: pr.stage, done: pr.frame ?? Math.round((pr.value ?? 0) * 100), total: pr.frames ?? 100, elapsed: (performance.now() - started) / 1000 });
      },
    });
    post({ type: 'render', phase: 'save', done: 0, total: 0 });
    const where = await saveBytes(result.bytes, name, def.ext, def.mime);
    if (!where) { popups.close('rendering'); notify('info', t('notice.exportCancelled')); return; }
    state.lastExport = where;
    const size = result.bytes.byteLength ?? result.bytes.length;
    // What File › Share offers: the file (desktop), or its bytes (web: the share sheet needs them).
    sharing.exported({ name: baseName(where), path: desktop ? where : null, size, bytes: desktop ? null : result.bytes, type: def.mime });
    post({ type: 'render-done', path: where, size });
    notify('success', t('notice.exported', { name: baseName(where), method: t(`export.method.${result.method}`) }));
  } catch (error) {
    if (exportAbort?.signal.aborted) { popups.close('rendering'); notify('info', t('notice.exportCancelled')); return; }
    post({ type: 'render-failed', message: formatError(error).message });
    showError('error.export', error, `${options.format} · ${stage}`);
  } finally {
    exportAbort = null;
    state.exporting = null;
  }
}

/** The span of the selected clips (for "export the selection"). */
function selectionRange() {
  const clips = selectedClips();
  if (!clips.length) return null;
  return { from: Math.min(...clips.map((c) => c.start)), to: Math.max(...clips.map(clipEnd)) };
}

async function saveSnapshot() {
  const p = project();
  if (!p) return;
  try {
    const t0 = time();
    const bytes = await snapshot(p, library, t0, Math.min(p.width, p.height));
    const where = await saveBytes(bytes, `${safeName()}-${timecode(t0, { short: true }).replace(/:/g, '-')}.png`, 'png', 'image/png');
    if (where) notify('success', t('notice.snapshot', { name: baseName(where) }));
  } catch (error) {
    showError('error.export', error, 'png');
  }
}

// ───────────────────────── recording (screen, camera, microphone)

let recorder = null;
let recordTimer = 0;

const recordSupport = () => ({ screen: canRecordScreen(), camera: canRecord(), screenCamera: canRecordScreen(), audio: canRecord(), photo: canRecord(), screenshot: canRecordScreen() });

/** Takes the still of a photo or screenshot session from its live preview and puts it at the playhead. */
async function takeStill() {
  const mode = state.recording?.mode;
  const video = root.querySelector('#rec-preview video');
  if (!mode || !video?.videoWidth) return;
  const canvas = Object.assign(document.createElement('canvas'), { width: video.videoWidth, height: video.videoHeight });
  canvas.getContext('2d').drawImage(video, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  cancelRecording();
  if (!blob) return;
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
  await importBlob(blob, `${t(`record.file.${mode}`)}-${stamp}.png`, { place: { at: time(), select: true } });
}

async function openRecorder(mode) {
  if (state.recording) return;
  recorder = new Recorder();
  recorder.onEnded = () => stopRecording();
  try {
    const stream = await recorder.open(mode, { mic: state.recordMic !== false });
    state.recording = { mode, started: false, elapsed: 0 };
    updateSettings({ leftRail: 'record' }, { quiet: true });
    renderLibrary();
    const host = root.querySelector('#rec-preview');
    if (host && stream.getVideoTracks().length) {
      const video = Object.assign(document.createElement('video'), { muted: true, autoplay: true, playsInline: true });
      video.srcObject = stream;
      host.append(video);
    } else if (host) host.innerHTML = `<div class="rec-mic">${icon('recordMic')}</div>`;
  } catch (error) {
    recorder?.close();
    recorder = null;
    state.recording = null;
    if (error?.name === 'NotAllowedError' || error?.name === 'AbortError') notify('info', t('record.denied'));
    else showError('error.record', error);
    renderLibrary();
  }
}

function startRecording() {
  if (!recorder || !state.recording) return;
  recorder.start();
  state.recording.started = true;
  renderLibraryKeepPreview();
  recordTimer = setInterval(() => {
    const el = root.querySelector('#rec-time');
    if (el && recorder) el.textContent = timecode(recorder.elapsed, { short: true });
  }, 250);
}

async function stopRecording() {
  if (!recorder) return;
  clearInterval(recordTimer);
  const r = recorder;
  recorder = null;
  const mode = state.recording?.mode;
  const started = state.recording?.started;
  state.recording = null;
  renderLibrary();
  if (!started) { r.close(); return; }
  try {
    const result = await r.stop();
    if (!result?.blob.size) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    await importBlob(result.blob, `${t(`record.file.${mode}`)}-${stamp}.${recordingExt(result.type)}`, { place: { at: time(), select: true } });
    updateSettings({ leftRail: 'media' }, { quiet: true });
    renderLibrary();
  } catch (error) {
    showError('error.record', error);
  }
}

function cancelRecording() {
  clearInterval(recordTimer);
  recorder?.close();
  recorder = null;
  state.recording = null;
  renderLibrary();
}

/** Redraws the record panel without dropping its live preview. */
function renderLibraryKeepPreview() {
  const video = root.querySelector('#rec-preview video');
  renderLibrary();
  if (video) root.querySelector('#rec-preview')?.append(video);
}

// ───────────────────────── text to speech (AI voices; on the desktop the system's too)

async function textToSpeech(text = '') {
  const result = await popups.open('tts', { text });
  if (!result?.text) return;
  try {
    if (result.voice.startsWith('ai:')) { await speakWithAi(result); return; }
    const path = await withProgress('progress.speech', result.text.slice(0, 40), () => native.speak(result.text, { voice: result.voice, rate: result.rate }));
    await native.allowMedia([path]);
    const media = await mediaFromUrl(native.mediaUrl(path), { name: `${t('tts.file')} — ${result.text.slice(0, 24)}.wav`, kind: 'audio', path, recorded: true });
    addMediaItems([media], { place: { at: time(), select: true } });
  } catch (error) {
    showError('error.speech', error);
  }
}

async function speakWithAi({ text, voice, rate, language, fine }) {
  if (!await ai.ensurePack({ voice: true }, t('tts.purpose'))) return;
  try {
    const said = await ai.withProgress({ title: t('tts.title'), icon: 'speech', text: t('tts.speaking') }, ({ signal, post }) => speakText(text, { voice: voice.slice(3), language, rate, fine }, { signal, onProgress: (m) => post({ text: t('tts.speaking'), ...m }) }));
    await importBlob(new Blob([encodeWav([said.audio], said.rate)], { type: 'audio/wav' }), `${t('tts.file')} — ${text.replace(/[\\/:*?"<>|\s]+/g, ' ').slice(0, 24).trim()}.wav`, { place: { at: time(), select: true } });
  } catch (error) {
    if (error?.name === 'AbortError') notify('info', t('ai.cancelled')); else throw error;
  }
}

// ───────────────────────── captions

function addCaptionHere() { dropPayload({ kind: 'caption' }, { at: time() }); }

/** `script`: text to start with (a script written by the AI server, ai/features.js). */
async function captionsFromScript(script = '') {
  if (!state.doc) newProject({ silent: true });
  const range = selectionRange();
  const result = await popups.open('captionscript', { selection: range, script: typeof script === 'string' ? script : '' });
  if (!result?.script) return;
  const p = project();
  const span = result.place === 'selection' && range ? range : { from: 0, to: Math.max(projectDuration(p), 5) };
  const cues = cuesFromScript(result.script, span.from, span.to, { words: result.words });
  if (!cues.length) return;
  apply('op.captions', (proj) => addCaptions(proj, cues, { name: t('captions.track') }));
  notify('success', t('notice.captions', { count: cues.length }));
}

async function importCaptions() {
  try {
    let name;
    let text;
    if (desktop) {
      const [path] = await native.chooseCaptionFile(state.settings.lastDirectory);
      if (!path) return;
      name = baseName(path);
      await native.allowMedia([path]);
      text = readSubtitleText(new Uint8Array(await (await fetch(native.mediaUrl(path))).arrayBuffer()));
    } else {
      const [file] = await native.pickWithInput('.srt,.vtt,text/vtt');
      if (!file) return;
      name = file.name;
      text = readSubtitleText(new Uint8Array(await file.arrayBuffer()));
    }
    addCaptionText(text, name);
  } catch (error) {
    showError('error.import', error);
  }
}

/** A file from an address goes into the media library. */
async function importFromLink() {
  const got = await fromAddress(appApi);
  if (got) await (got.path ? importPaths([got.path]) : importFiles([got.file]));
}

/** Subtitles found online become captions of the open video (looked up for its first video file). */
async function searchSubtitles() {
  const media = project()?.media.find((m) => m.kind === 'video' && m.path && !m.generated);
  const found = await findSubtitles(appApi, media ? { name: media.name, path: media.path } : null);
  if (found) addCaptionText(await found.source.file.text(), found.source.name);
}

function addCaptionText(text, name) {
  try {
    const cues = parseCaptions(text);
    if (!cues.length) { notify('error', t('notice.noCaptions', { name })); return; }
    if (!state.doc) newProject({ silent: true });
    apply('op.captions', (p) => addCaptions(p, cues, { name: stripExtension(name) }));
    notify('success', t('notice.captions', { count: cues.length }));
  } catch (error) {
    showError('error.import', error);
  }
}

async function exportCaptions(kind = 'srt') {
  const cues = captionCues(project());
  if (!cues.length) return;
  try {
    const text = kind === 'vtt' ? toVtt(cues) : kind === 'txt' ? `${cues.map((c) => c.text.replace(/\s*\n\s*/g, ' ')).join('\n')}\n` : toSrt(cues);
    const where = await saveBytes(new TextEncoder().encode(text), `${safeName()}.${kind}`, kind, { vtt: 'text/vtt', txt: 'text/plain' }[kind] ?? 'application/x-subrip');
    if (where) notify('success', t('notice.saved', { name: baseName(where) }));
  } catch (error) {
    showError('error.save', error);
  }
}

// ───────────────────────── brand kit

async function chooseBrandLogo() {
  try {
    let src = null;
    if (desktop) {
      const path = await native.chooseImage(state.settings.lastDirectory);
      if (path) src = `data:image/${extensionOf(path) === 'jpg' ? 'jpeg' : extensionOf(path) === 'svg' ? 'svg+xml' : extensionOf(path)};base64,${await native.readBase64File(path, `op-${newId()}`)}`;
    } else {
      const [file] = await native.pickWithInput('image/*');
      if (file) src = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
    }
    if (!src) return;
    src = await downscale(src, 512);
    updateSettings({ brand: { ...state.settings.brand, logo: src } }, { quiet: true });
    generatedUrls.delete('logo');
    for (const m of project()?.media ?? []) if (m.generated === 'logo') library.forget(m.id);
    renderLibrary();
    preview?.refresh();
  } catch (error) {
    showError('error.import', error);
  }
}

async function downscale(src, max) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  if (k >= 1 && src.length < 400_000) return src;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

/** Brand colours and font onto the selected text and shapes (all of them when nothing is selected). */
function applyBrand() {
  const brand = state.settings.brand;
  const targets = hasSelection() ? selectedClips() : project()?.clips ?? [];
  apply('op.brand', () => {
    for (const c of targets) {
      if (c.text && c.type === 'text') { if (brand.font) c.text.font = brand.font; if (c.text.box) c.text.box = brand.colors[0]; else c.text.color = brand.colors[2] && c.text.color === '#111111' ? brand.colors[2] : c.text.color; }
      if (c.shape) c.shape.fill = brand.colors[0];
    }
  });
}

const fontOptions = () => {
  const seen = new Set(FONTS.map(([v]) => v));
  return [...FONTS.map(([v, label]) => [v, label]), ...state.fonts.filter((f) => !seen.has(f)).slice(0, 200).map((f) => [`"${f}"`, f])];
};

// ───────────────────────── listening to music and sounds in the library

let listenAudio = null;
async function listen(key) {
  listenAudio?.pause();
  listenAudio = null;
  if (state.listening === key) { state.listening = null; renderLibrary(); return; }
  // The button turns to "stop" at once; the sound is written in a worker and plays when ready.
  state.listening = key;
  renderLibrary();
  const url = await Promise.resolve(generatedUrl(key)).catch(() => null);
  if (state.listening !== key) return;
  if (!url) { state.listening = null; renderLibrary(); return; }
  const audio = new Audio(url);
  listenAudio = audio;
  audio.volume = 0.8;
  audio.play().catch(() => {});
  audio.onended = () => { if (listenAudio !== audio) return; state.listening = null; listenAudio = null; renderLibrary(); };
}

// ───────────────────────── commands

const editing = () => hasDoc() && !state.showStart;
const toggle = (key) => updateSettings({ [key]: !state.settings[key] });
const canUndo = () => Boolean(toolTab() ? toolView()?.canUndo : state.doc?.history.canUndo);
const canRedo = () => Boolean(toolTab() ? toolView()?.canRedo : state.doc?.history.canRedo);

const commands = {
  // file
  new: { icon: 'fileNew', label: 'action.new', key: 'Ctrl+N', run: () => newProjectAsk() },
  newFromTemplate: { icon: 'templateVideo', label: 'action.newFromTemplate', run: (context) => templateMenu(context?.anchor) },
  open: { icon: 'folderOpen', label: 'action.open', key: 'Ctrl+O', run: () => openWithDialog() },
  startPage: { icon: 'home', label: 'action.startPage', key: 'Ctrl+Shift+H', checked: () => state.showStart, run: () => showStartPage(!state.showStart) },
  recent: { icon: 'recent', label: 'action.recent', key: 'Ctrl+R', run: () => popups.open('recent', {}) },
  clearRecent: { icon: 'clearHistory', label: 'action.clearRecent', enabled: () => state.recent.length > 0 || state.recentDirs.length > 0, run: () => clearRecentAll() },
  save: { icon: 'save', label: 'action.save', key: 'Ctrl+S', enabled: hasDoc, run: () => saveDoc() },
  saveAs: { icon: 'saveAs', label: 'action.saveAs', key: 'Ctrl+Shift+S', enabled: hasDoc, run: () => saveDoc({ saveAs: true }) },
  saveTemplate: { icon: 'template', label: 'action.saveTemplate', enabled: hasDoc, run: () => saveDoc({ template: true }) },
  savePackage: { icon: 'packageFile', label: 'action.savePackage', enabled: () => hasDoc() && !state.exporting, run: () => savePackage() },
  accounts: { icon: 'account', label: 'action.accounts', run: () => editAccounts(appApi) },
  share: { icon: 'share', label: 'action.share', enabled: () => !state.exporting, run: () => sharing.show() },
  importMedia: { icon: 'importMedia', label: 'action.importMedia', key: 'Ctrl+I', run: () => importMediaDialog() },
  exportVideo: { icon: 'exportVideo', label: 'action.exportVideo', key: 'Ctrl+E', enabled: hasDoc, run: () => exportVideo() },
  exportGif: { icon: 'exportGif', label: 'action.exportGif', enabled: hasDoc, run: () => exportVideo({ format: 'gif' }) },
  exportAudio: { icon: 'exportAudio', label: 'action.exportAudio', enabled: hasDoc, run: () => exportVideo({ format: 'wav' }) },
  snapshot: { icon: 'snapshot', label: 'action.snapshot', enabled: hasDoc, run: () => saveSnapshot() },
  exportSrt: { icon: 'captionExport', label: 'action.exportSrt', enabled: () => hasDoc() && captionCues(project()).length > 0, run: () => exportCaptions('srt') },
  exportTxt: { icon: 'transcript', label: 'action.exportTxt', enabled: () => hasDoc() && captionCues(project()).length > 0, run: () => exportCaptions('txt') },
  exportVtt: { icon: 'captionExport', label: 'action.exportVtt', enabled: () => hasDoc() && captionCues(project()).length > 0, run: () => exportCaptions('vtt') },
  exportMenu: { icon: 'chevronDown', label: 'action.exportMenu', enabled: hasDoc, run: (context) => showMenu(menuItems(SUBMENUS.exportTo.items), context?.anchor ?? anchorFor('exportMenu'), 'context', { header: { icon: 'exportFile', title: t('submenu.exportTo') } }) },
  missingMedia: { icon: 'warning', label: 'action.missingMedia', enabled: () => missingMedia().length > 0, run: () => popups.open('missing', { items: missingMedia().map((m) => ({ id: m.id, name: m.name, path: m.path, kind: m.kind })) }) },
  closeProject: { icon: 'closeTab', label: 'action.closeProject', key: 'Ctrl+W', enabled: () => hasDoc() || state.tabs.length > 1 || Boolean(activeTabRecord()?.tool), run: () => closeTab() },
  newTab: { icon: 'plus', label: 'action.newTab', key: 'Ctrl+Shift+T', run: () => newTab() },
  nextTab: { icon: 'chevronRight', label: 'action.nextTab', key: 'Ctrl+Tab', enabled: () => state.tabs.length > 1, run: () => stepTab(1) },
  prevTab: { icon: 'chevronLeft', label: 'action.prevTab', key: 'Ctrl+Shift+Tab', enabled: () => state.tabs.length > 1, run: () => stepTab(-1) },
  exit: { icon: 'exit', label: 'action.exit', key: isMac ? 'Ctrl+Q' : 'Alt+F4', run: () => requestExit() },
  // edit
  undo: { icon: 'undo', label: 'action.undo', key: 'Ctrl+Z', enabled: canUndo, run: () => (toolTab() ? toolView().undo() : undo()) },
  redo: { icon: 'redo', label: 'action.redo', key: 'Ctrl+Y', enabled: canRedo, run: () => (toolTab() ? toolView().redo() : redo()) },
  cut: { icon: 'cut', label: 'action.cut', key: 'Ctrl+X', enabled: hasSelection, run: () => copySelected({ cut: true }) },
  copy: { icon: 'copy', label: 'action.copy', key: 'Ctrl+C', enabled: hasSelection, run: () => copySelected() },
  paste: { icon: 'paste', label: 'action.paste', key: 'Ctrl+V', enabled: () => Boolean(state.clipboard), run: () => paste() },
  duplicate: { icon: 'duplicate', label: 'action.duplicate', key: 'Ctrl+D', enabled: hasSelection, run: () => duplicate() },
  delete: { icon: 'trash', label: 'action.delete', key: 'Delete', enabled: hasSelection, run: () => deleteSelected({ ripple: false }) },
  rippleDelete: { icon: 'rippleDelete', label: 'action.rippleDelete', key: 'Shift+Delete', enabled: hasSelection, run: () => deleteSelected({ ripple: true }) },
  selectAll: { icon: 'selectAll', label: 'action.selectAll', key: 'Ctrl+A', enabled: () => editing() && project().clips.length > 0, run: () => selectAll() },
  clearSelection: { icon: 'deselect', label: 'action.clearSelection', key: 'Esc', enabled: hasSelection, run: () => select([]) },
  // clip
  split: { icon: 'split', label: 'action.split', key: 'S', enabled: editing, run: () => splitHere() },
  renameClip: { icon: 'textTool', label: 'action.renameClip', key: 'F2', enabled: () => state.selection.size === 1, run: () => renameClip() },
  detachAudio: { icon: 'trackAudio', label: 'action.detachAudio', enabled: () => selectedClips().some((c) => c.type === 'video' && !c.muted), run: () => inspectorAction('detachAudio') },
  freezeFrame: { icon: 'snapshot', label: 'inspector.freeze', enabled: () => primaryClip()?.type === 'video', run: () => freezeFrame() },
  removeSilence: { icon: 'removeSilence', label: 'action.removeSilence', enabled: () => !!soundClip(), run: () => undefined }, // features/clip-more.js
  denoise: { icon: 'denoise', label: 'action.denoise', enabled: () => !!soundClip(), run: () => cleanAudio('denoise') },
  cleanVoice: { icon: 'enhanceVoice', label: 'action.cleanVoice', enabled: () => !!soundClip(), run: () => cleanAudio('voice') },
  closeGaps: { icon: 'magnet', label: 'action.closeGaps', enabled: editing, run: () => closeGapsCommand() },
  fadeBoth: { icon: 'adjFade', label: 'inspector.fadeBoth', enabled: hasSelection, run: () => inspectorAction('fadeBoth') },
  ...Object.fromEntries([0.5, 1, 2].map((s) => [`speed:${s}`, { icon: 'speedClip', label: `speed.${String(s).replace('.', '_')}`, enabled: () => selectedClips().some((c) => c.type === 'video' || c.type === 'audio'), checked: () => primaryClip()?.speed === s, run: () => setClipField('@speed', s) }])),
  reverseClip: { icon: 'reverseClip', label: 'inspector.reverse', enabled: () => selectedClips().some((c) => c.type === 'video' || c.type === 'audio'), checked: () => Boolean(primaryClip()?.reverse), run: () => setClipField('reverse', !primaryClip()?.reverse) },
  muteClip: { icon: 'volumeMute', label: 'inspector.mute', enabled: () => selectedClips().some((c) => c.type === 'video' || c.type === 'audio'), checked: () => Boolean(primaryClip()?.muted), run: () => setClipField('muted', !primaryClip()?.muted) },
  rotateRight: { icon: 'rotateCw', label: 'inspector.rotateRight', enabled: () => selectedClips().some(isVisual), run: () => inspectorAction('rotateRight') },
  flipH: { icon: 'flipH', label: 'inspector.flipH', enabled: () => selectedClips().some(isVisual), run: () => inspectorAction('flipH') },
  ...Object.fromEntries(LAYOUTS.map((l) => [`layout:${l.id}`, { icon: l.icon, label: `layout.${l.id}`, enabled: () => selectedClips().some(isVisual), run: () => setClipField('@layout', l.id) }])),
  // insert
  addText: { icon: 'textTitle', label: 'action.addText', key: 'Ctrl+T', run: () => dropPayload({ kind: 'text', id: 'plain' }) },
  addCaption: { icon: 'captions', label: 'captions.add', run: () => addCaptionHere() },
  captionsFromScript: { icon: 'captionScript', label: 'captions.fromScript', run: () => captionsFromScript() },
  importLink: { icon: 'fromLink', label: 'net.menu', run: () => importFromLink() },
  searchSubtitles: { icon: 'subtitleSearch', label: 'subs.menu', run: () => searchSubtitles() },
  importCaptions: { icon: 'captionImport', label: 'captions.import', run: () => importCaptions() },
  // AI (ai/features.js): the offline AI pack, and the AI server of Settings › AI
  aiCaptions: { icon: 'aiCaptions', label: 'ai.captionsAction', enabled: hasDoc, run: () => ai?.captions() },
  aiTranslate: { icon: 'aiTranslate', label: 'ai.translateAction', enabled: () => hasDoc() && captionCues(project()).length > 0, run: () => ai?.translate() },
  aiScript: { icon: 'aiScript', label: 'ai.scriptAction', run: () => { if (!state.doc) newProject({ silent: true }); return ai?.script(); } },
  aiTitle: { icon: 'aiTitle', label: 'ai.titleAction', run: () => { if (!state.doc) newProject({ silent: true }); return ai?.title(); } },
  aiRemoveBg: { icon: 'aiCutout', label: 'ai.removeBg', enabled: () => selectedClips().some((c) => c.type === 'video' || c.type === 'image'), checked: () => Boolean(primaryClip()?.removeBg), run: () => ai?.toggleRemoveBg(!primaryClip()?.removeBg) },
  textToSpeech: { icon: 'speech', label: 'action.textToSpeech', run: () => textToSpeech() },
  recordScreen: { icon: 'recordScreen', label: 'action.recordScreen', enabled: () => canRecordScreen() && !state.recording, run: () => { if (!state.doc) newProject({ silent: true }); openRecorder('screen'); } },
  recordCamera: { icon: 'recordCamera', label: 'action.recordCamera', enabled: () => canRecord() && !state.recording, run: () => openRecorder('camera') },
  recordScreenCamera: { icon: 'recordScreenCam', label: 'action.recordScreenCamera', enabled: () => canRecordScreen() && !state.recording, run: () => openRecorder('screenCamera') },
  recordAudio: { icon: 'recordMic', label: 'action.recordAudio', enabled: () => canRecord() && !state.recording, run: () => openRecorder('audio') },
  markerAdd: { icon: 'markerAdd', label: 'action.markerAdd', key: 'M', enabled: hasDoc, run: () => markerAdd() },
  markerNext: { icon: 'markerNext', label: 'action.markerNext', enabled: () => Boolean(project()?.markers.length), run: () => markerStep(1) },
  markerPrev: { icon: 'markerPrev', label: 'action.markerPrev', enabled: () => Boolean(project()?.markers.length), run: () => markerStep(-1) },
  addVideoTrack: { icon: 'trackVisual', label: 'action.addVideoTrack', enabled: hasDoc, run: () => addTrackCommand('visual') },
  addAudioTrack: { icon: 'trackAudio', label: 'action.addAudioTrack', enabled: hasDoc, run: () => addTrackCommand('audio') },
  addMusic: { icon: 'music', label: 'action.addMusic', run: () => railOpen('audio') },
  autoVideo: { icon: 'autoVideo', label: 'action.autoVideo', enabled: () => !state.exporting, run: () => autoVideo() },
  addTransition: { icon: 'transitionAdd', label: 'action.addTransition', enabled: () => selectedClips().some(isVisual), run: () => applyTransition('crossfade') },
  // playback
  playPause: { icon: 'play', label: 'action.playPause', key: 'Space', enabled: () => editing() && projectDuration(project()) > 0, checked: () => state.playing, run: () => preview?.player.toggle() },
  skipStart: { icon: 'skipStart', label: 'action.skipStart', key: 'Home', enabled: editing, run: () => seek(0) },
  skipEnd: { icon: 'skipEnd', label: 'action.skipEnd', key: 'End', enabled: editing, run: () => seek(projectDuration(project())) },
  frameBack: { icon: 'frameBack', label: 'action.frameBack', key: '←', enabled: editing, run: () => preview?.player.step(-1) },
  frameForward: { icon: 'frameForward', label: 'action.frameForward', key: '→', enabled: editing, run: () => preview?.player.step(1) },
  secondBack: { icon: 'frameBack', label: 'action.secondBack', key: 'Shift+←', enabled: editing, run: () => seek(Math.max(0, time() - 1)) },
  secondForward: { icon: 'frameForward', label: 'action.secondForward', key: 'Shift+→', enabled: editing, run: () => seek(time() + 1) },
  loopPlay: { icon: 'loopPlay', label: 'action.loopPlay', key: 'L', enabled: editing, checked: () => Boolean(preview?.player.loop), run: () => { preview.player.loop = !preview.player.loop; preview.showPlaying(state.playing); renderToolbarState(); } },
  fullscreenPreview: { icon: 'fullscreen', label: 'action.fullscreenPreview', key: 'F', enabled: editing, run: () => preview?.toggleFullscreen() },
  // view
  tlZoomIn: { icon: 'zoomIn', label: 'action.tlZoomIn', key: 'Ctrl+=', enabled: editing, run: () => setZoom(Math.round(state.settings.timelineZoom * 1.25)) },
  tlZoomOut: { icon: 'zoomOut', label: 'action.tlZoomOut', key: 'Ctrl+-', enabled: editing, run: () => setZoom(Math.round(state.settings.timelineZoom / 1.25)) },
  tlFit: { icon: 'fitWidth', label: 'action.tlFit', key: 'Ctrl+0', enabled: editing, run: () => fitTimeline() },
  snapTimeline: { icon: 'magnet', label: 'action.snapTimeline', key: 'N', checked: () => state.settings.snapTimeline, run: () => toggle('snapTimeline') },
  rippleMode: { icon: 'rippleDelete', label: 'action.rippleMode', checked: () => state.settings.rippleDelete, run: () => toggle('rippleDelete') },
  showWaveforms: { icon: 'audioFadeIn', label: 'action.showWaveforms', checked: () => state.settings.showWaveforms, run: () => toggle('showWaveforms') },
  showFilmstrips: { icon: 'filmStrip', label: 'action.showFilmstrips', checked: () => state.settings.showFilmstrips, run: () => toggle('showFilmstrips') },
  ...Object.fromEntries(['auto', 'full', 'half', 'quarter'].map((q) => [`previewQuality:${q}`, { icon: 'eye', label: `video.quality.${q}`, checked: () => state.settings.previewQuality === q, run: () => updateSettings({ previewQuality: q }) }])),
  ...Object.fromEntries(Object.keys(ASPECTS).map((id) => [`aspect:${id}`, { icon: ASPECTS[id].icon, label: `aspect.${id}`, suffix: id, enabled: hasDoc, checked: () => project()?.aspect === id, run: () => setAspect(id) }])),
  aspectMenu: { icon: 'aspectMenu', label: 'action.aspectMenu', enabled: hasDoc, run: (context) => showMenu(menuItems(SUBMENUS.aspect.items), context?.anchor ?? anchorFor('aspectMenu'), 'context', { header: { icon: 'aspectMenu', title: t('submenu.aspect') } }) },
  leftPanel: { icon: 'panelLeft', label: 'action.libraryPanel', key: 'Ctrl+Shift+1', checked: () => state.settings.showLeftPanel, run: () => toggle('showLeftPanel') },
  rightPanel: { icon: 'panelRight', label: 'action.inspectorPanel', key: 'Ctrl+Shift+2', checked: () => state.settings.showRightPanel, run: () => toggle('showRightPanel') },
  bottomPanel: { icon: 'panelBottom', label: 'action.timelinePanel', key: 'Ctrl+J', checked: () => state.settings.showBottomPanel, run: () => toggle('showBottomPanel') },
  statusBar: { icon: 'statusBar', label: 'action.statusBar', checked: () => state.settings.showStatusBar, run: () => toggle('showStatusBar') },
  theme: { icon: 'palette', label: 'action.themeRandom', run: () => updateSettings({ theme: randomThemeId(state.settings.theme) }) },
  themeMenu: { icon: 'chevronDown', label: 'action.themeChoose', run: (context) => openThemePicker(context?.anchor) },
  language: { icon: 'globe', label: 'action.language', key: 'Ctrl+Shift+L', run: () => updateSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' }) },
  shuffleBackground: { icon: 'dice', label: 'action.shuffleBackground', key: 'Ctrl+Shift+B', run: () => shuffleBackground() },
  backgroundImage: { icon: 'imageBg', label: 'action.backgroundImage', run: () => chooseBackground() },
  clearBackground: { icon: 'imageClear', label: 'action.clearBackground', enabled: () => Boolean(state.settings.backgroundImage) || state.settings.backgroundKind !== 'none', run: () => removeBackground() },
  // tools
  ...Object.fromEntries(TOOLS.map(({ id }) => [`tool:${id}`, { icon: TOOL_ICONS[id], label: `tool.${id}`, checked: () => toolTab()?.tool === id, run: () => openTool(id) }])),
  toolsMenu: { icon: 'toolbox', label: 'menu.tools', run: (context) => showMenu(menuItems(MENUS.tools), context?.anchor ?? anchorFor('toolsMenu'), 'tools') },
  engineSettings: { icon: 'engine', label: 'settings.engine', run: () => popups.open('settings', { tab: 'engine' }) },
  // help
  tutorial: { icon: 'tutorial', label: 'action.tutorial', key: 'F11', run: () => startTutorial() },
  userGuide: { icon: 'userGuide', label: 'action.userGuide', run: () => openDocWindow('guide') },
  tutorialDoc: { icon: 'tutorialDoc', label: 'action.tutorialDoc', run: () => openDocWindow('tutorial') },
  shortcuts: { icon: 'keyboard', label: 'action.shortcuts', run: () => popups.open('settings', { tab: 'shortcuts' }) },
  settings: { icon: 'gear', label: 'action.settings', key: 'Ctrl+,', run: () => popups.open('settings', { tab: 'general' }) },
  videoSettings: { icon: 'filmStrip', label: 'action.videoSettings', run: () => popups.open('settings', { tab: 'video' }) },
  about: { icon: 'info', label: 'action.about', key: 'F1', run: () => popups.open('about') },
  welcome: { icon: 'bulb', label: 'action.welcome', run: () => openWelcome() },
};

function commandEnabled(id) {
  const command = commands[id];
  return Boolean(command) && (command.enabled ? Boolean(command.enabled()) : true);
}

function commandTip(id) {
  const command = commands[id];
  if (!command) return id;
  const label = t(command.label);
  const tip = t(`tip.${id.replace(':', '.')}`, null, '');
  return `${label}${command.key ? ` (${keyLabel(command.key)})` : ''}${tip && tip !== `tip.${id}` ? ` — ${tip}` : ''}`;
}

/** A panel's own fold / unfold button (leftPanel, rightPanel): at the top of its rail. */
function panelButton(id) {
  const command = commands[id];
  const open = Boolean(command.checked());
  return `<button class="panel-collapse" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(command.label))}" aria-expanded="${open}">${icon(command.icon)}</button>`;
}

async function run(id, context) {
  const command = commands[id];
  if (!command || !commandEnabled(id)) return undefined;
  try {
    return await command.run(context);
  } catch (error) {
    return showError('error.command', error, t(command.label));
  }
}

async function renameClip() {
  const clip = primaryClip();
  if (!clip) return;
  if (clip.text) { openInspector(clip.id, { focusText: true }); return; }
  const result = await popups.open('prompt', { title: t('action.renameClip'), label: t('inspector.clipName'), value: clip.name, icon: 'textTool' });
  if (result && 'value' in result) apply('op.rename', () => { clip.name = String(result.value).trim(); });
}

/** A new shape for the project: the frame changes, every clip keeps its place relative to it. */
function setAspect(id) {
  const size = ASPECTS[id];
  apply('op.aspect', (p) => { p.aspect = id; p.width = size.width; p.height = size.height; });
  preview?.layout();
}

function setZoom(pps) {
  updateSettings({ timelineZoom: clamp(Math.round(pps), TIMELINE_ZOOM.min, TIMELINE_ZOOM.max) }, { quiet: true });
  timeline?.render();
  renderToolbarState();
}

function fitTimeline() {
  const p = project();
  const host = root.querySelector('#timeline-host');
  if (!p || !host) return;
  const length = Math.max(5, projectDuration(p));
  setZoom((host.clientWidth - 148 - 40) / length);
}

function railOpen(id) {
  updateSettings({ leftRail: id, showLeftPanel: true }, { quiet: true });
  root.classList.remove('no-left');
  renderLibrary();
}

function openInspector(id, { focusText = false } = {}) {
  if (!state.selection.has(id)) select([id]);
  const clip = primaryClip();
  if (!state.settings.showRightPanel) updateSettings({ showRightPanel: true }, { quiet: true });
  root.classList.remove('no-right');
  if (focusText && clip?.text) updateSettings({ rightRail: 'text' }, { quiet: true });
  renderInspector();
  if (focusText) requestAnimationFrame(() => { const area = root.querySelector('[data-focus-text]'); area?.focus(); area?.select(); });
}

// ───────────────────────── menus and toolbar

const SUBMENUS = {
  ...CLIP_SUBMENUS,
  ...MORE_SUBMENUS,
  exportTo: { icon: 'exportFile', items: ['exportVideo', 'exportGif', 'exportAudio', 'snapshot', '-', 'exportSrt', 'exportVtt', 'exportTxt', '-', 'saveTemplate'] },
  speed: { icon: 'speedClip', items: ['speed:0.5', 'speed:1', 'speed:2', '-', 'reverseClip', 'boomerang', 'repeatClip'] },
  layout: { icon: 'layout', items: LAYOUTS.map((l) => `layout:${l.id}`) },
  record: { icon: 'railRecord', items: ['recordScreen', 'recordCamera', 'recordScreenCamera', 'recordAudio', '-', 'textToSpeech'] },
  captions: { icon: 'captions', items: ['addCaption', 'captionsFromScript', 'importCaptions', 'searchSubtitles', '-', 'aiCaptions', 'aiTranslate', 'aiScript', '-', 'exportSrt', 'exportVtt', 'exportTxt'] },
  markers: { icon: 'marker', items: ['markerAdd', 'markerPrev', 'markerNext'] },
  tracks: { icon: 'trackAdd', items: ['addVideoTrack', 'addAudioTrack'] },
  aspect: { icon: 'aspectMenu', items: Object.keys(ASPECTS).map((id) => `aspect:${id}`) },
  timelineView: { icon: 'playhead', items: ['tlZoomIn', 'tlZoomOut', 'tlFit', '-', 'snapTimeline', 'rippleMode', 'showWaveforms', 'showFilmstrips'] },
  previewQuality: { icon: 'eye', items: ['previewQuality:auto', 'previewQuality:full', 'previewQuality:half', 'previewQuality:quarter'] },
  panels: { icon: 'panelLeft', items: ['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar'] },
  appearance: { icon: 'sparkles', items: ['theme', 'themeMenu', 'language', '-', 'shuffleBackground', 'backgroundImage', 'clearBackground'] },
  playback: { icon: 'play', items: ['playPause', 'skipStart', 'skipEnd', 'frameBack', 'frameForward', '-', 'loopPlay', 'fullscreenPreview'] },
};
const sub = (key) => ({ sub: key });
const MENUS = {
  file: ['new', 'newTab', 'newFromTemplate', 'open', 'startPage', 'recent', 'clearRecent', '-', 'save', 'saveAs', 'saveTemplate', 'savePackage', '-', 'importMedia', 'importLink', sub('exportTo'), 'share', 'accounts', 'missingMedia', '-', 'closeProject', '-', 'exit'],
  edit: ['undo', 'redo', '-', 'cut', 'copy', 'paste', 'duplicate', sub('style'), '-', 'delete', 'rippleDelete', '-', 'selectAll', 'clearSelection'],
  menuClip: ['split', 'blade', 'renameClip', '-', sub('speed'), 'muteClip', 'detachAudio', 'freezeFrame', '-', sub('track'), sub('repair'), sub('beats'), sub('soundTools'), sub('person'), '-', 'aiCaptions', 'aiTranslate', '-', 'fadeBoth', 'addTransition', sub('layout'), 'splitScreen', 'rotateRight', 'flipH', '-', 'closeGaps', 'saveBlock'],
  menuInsert: ['importMedia', sub('record'), '-', 'addText', sub('captions'), sub('areas'), 'addMusic', 'importLut', '-', 'autoVideo', '-', sub('markers'), sub('tracks')],
  tools: [...TOOLS.map(({ id }) => `tool:${id}`), '-', 'engineSettings'],
  view: [sub('playback'), sub('timelineView'), sub('previewQuality'), sub('aspect'), '-', sub('panels'), sub('appearance')],
  help: ['tutorial', 'tutorialDoc', 'userGuide', 'shortcuts', '-', 'settings', 'videoSettings', 'about'],
};
const MENU_ICONS = { file: 'file', edit: 'edit', menuClip: 'menuClip', menuInsert: 'menuInsert', tools: 'toolbox', view: 'eye', help: 'question' };

const TOOLBAR = [
  ['new', 'open', 'save', 'exportSplit'],
  ['undo', 'redo'],
  ['importMedia', 'recordScreen', 'addText', 'toolsMenu'],
  ['split', 'blade', 'delete', 'duplicate'],
  ['aspectMenu', 'snapTimeline'],
  ['tlZoomOut', 'tlFit', 'tlZoomIn'],
];
const TITLE_PANEL_TOGGLES = ['leftPanel', 'bottomPanel', 'rightPanel'];
const TOOLBAR_RIGHT = ['tutorial', 'themeSplit', 'language', 'settings', 'about'];

function renderShell() {
  root.innerHTML = `
    <div class="app-bg" aria-hidden="true"><canvas class="anim-bg"></canvas><div class="image-bg"></div></div>
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <aside id="left-panel" class="side-panel library" aria-label="${escapeHtml(t('panel.library'))}"></aside>
      <div class="splitter vertical panel-split" data-split="left" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="tabs"></div>
        <div id="center-body">
          <div id="editor">
            <div id="preview-host"></div>
            <div class="splitter horizontal bottom-split" data-split="bottom" title="${escapeHtml(t('tip.timelineSplitter'))}" role="separator" aria-orientation="horizontal"></div>
            <div id="timeline-host"></div>
          </div>
          <div id="start-page" hidden></div>
          <div id="empty-tab" hidden></div>
          <div id="tool-host" hidden></div>
          <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span></span></div></div>
        </div>
      </section>
      <div class="splitter vertical panel-split" data-split="right" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel inspector" aria-label="${escapeHtml(t('panel.inspector'))}"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    ${desktop ? `<div class="resize-grip" data-resize-grip title="${escapeHtml(t('tip.resize'))}" aria-label="${escapeHtml(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" title="${escapeHtml(t('tip.resize'))}" aria-hidden="true">${icon('grip')}</div>`}
    <div id="tutorial-layer"></div>`;
  bindLibraryDrag(root.querySelector('#left-panel'));
  stock.bind(root.querySelector('#left-panel'));
  packs.bind(root.querySelector('#left-panel'));
}

let preview = null;
let timeline = null;

/** The preview and the timeline exist while a project is open. */
function mountEditor() {
  if (state.doc && !preview) {
    preview = new PreviewView(root.querySelector('#preview-host'), appApi);
    timeline = new TimelineView(root.querySelector('#timeline-host'), appApi);
  } else if (!state.doc && preview) {
    preview.destroy();
    timeline.destroy();
    preview = null;
    timeline = null;
  }
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  const onStart = state.showStart;
  const home = `<button class="menubar-item menubar-home ${onStart ? 'current' : ''}" data-home title="${escapeHtml(t('tip.home'))}" aria-label="${escapeHtml(t('menu.home'))}" aria-pressed="${onStart}">${icon('home')}<span>${escapeHtml(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${escapeHtml(`MyVideoEditor v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyVideoEditor</span><span class="app-brand-version" data-window-drag>v${escapeHtml(VERSION)}</span></div>`;
  const projectBox = `<span class="app-brand-project" data-window-drag><span class="app-brand-project-name" data-window-drag></span><span class="app-brand-dirty" data-window-drag>●</span></span>`;
  const panels = `<div class="title-panel-toggles" role="group" aria-label="${escapeHtml(t('menu.view'))}">${TITLE_PANEL_TOGGLES.map((id) => `<button class="tool-button title-toggle" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(commands[id].label))}">${icon(commands[id].icon)}</button>`).join('')}</div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  menubar.innerHTML = brand + home + Object.keys(MENUS).map((name) => `
    <button class="menubar-item ${state.openMenu === name ? 'open' : ''}" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${escapeHtml(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${escapeHtml(t(`menu.${name}`))}</span></button>`).join('')
    + `${projectBox}<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
  renderTitleProject();
  renderToolbarState();
}

function renderTitleProject() {
  const box = root.querySelector('.app-brand-project');
  if (!box) return;
  const d = state.showStart ? null : state.doc;
  box.classList.toggle('empty', !d);
  box.classList.toggle('dirty', Boolean(d?.dirty));
  box.querySelector('.app-brand-project-name').textContent = d ? docName(d) : '';
  box.title = d ? `${d.path ?? docName(d)}${d.dirty ? ` (${t('status.modified')})` : ''}` : '';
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
  for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, () => mark('myvideoeditor.main.input'), { capture: true, passive: true });
  window.addEventListener('focus', () => mark('myvideoeditor.main.focus'));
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
  const labeled = (id) => `<button class="tool-button tool-labeled" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(commands[id].label))}">${icon(commands[id].icon)}<span>${escapeHtml(t(`toolbar.${id}`))}</span></button>`;
  const button = (id) => {
    if (id === 'exportSplit') return `<span class="split-button export-split"><button class="tool-button tool-labeled primary" data-command="exportVideo" title="${escapeHtml(commandTip('exportVideo'))}" aria-label="${escapeHtml(t('action.exportVideo'))}">${icon('exportVideo')}<span>${escapeHtml(t('toolbar.exportVideo'))}</span></button><button class="tool-button split-arrow primary" data-command="exportMenu" title="${escapeHtml(commandTip('exportMenu'))}" aria-label="${escapeHtml(t('action.exportMenu'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'themeSplit') return `<span class="split-button">${plain('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${escapeHtml(commandTip('themeMenu'))}" aria-label="${escapeHtml(t('action.themeChoose'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'aspectMenu') return `<button class="tool-button tool-labeled" data-command="aspectMenu" title="${escapeHtml(commandTip('aspectMenu'))}" aria-label="${escapeHtml(t('action.aspectMenu'))}" aria-haspopup="true">${icon('aspectMenu')}<span id="toolbar-aspect">${escapeHtml(project()?.aspect ?? state.settings.defaultAspect)}</span></button>`;
    if (['importMedia', 'split'].includes(id)) return labeled(id);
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
  const aspect = root.querySelector('#toolbar-aspect');
  if (aspect) aspect.textContent = project()?.aspect ?? state.settings.defaultAspect;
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
  const left = root.querySelector('.toolbar-left');
  if (!left) return;
  requestAnimationFrame(() => {
    const toolbar = root.querySelector('#toolbar');
    const style = getComputedStyle(toolbar);
    const inner = root.querySelector('.toolbar-inner');
    const tools = rowNeed(inner) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    const width = Math.ceil(Math.max(rowNeed(root.querySelector('#menubar')), tools, 1000));
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    document.documentElement.style.setProperty('--min-width', `${width}px`);
    native.setMinimumSize(width, 640).catch(() => {});
  });
}

// ───────────────────────── panels

const appState = { get showStart() { return state.showStart; }, get mediaFilter() { return state.mediaFilter; }, get recording() { return state.recording; }, get recordMic() { return state.recordMic; }, get listening() { return state.listening; } };

function renderLibrary() {
  const panel = root.querySelector('#left-panel');
  if (!panel) return;
  const scroll = panel.querySelector('.lib-scroll')?.scrollTop ?? 0;
  const rail = panel.querySelector('.lib-body')?.dataset.libBody;
  panel.innerHTML = libraryHtml(appApi);
  panel.querySelector('.lib-rail')?.insertAdjacentHTML('afterbegin', `${panelButton('leftPanel')}<span class="lib-rail-sep" aria-hidden="true"></span>`);
  const body = panel.querySelector('.lib-scroll');
  if (body && rail === state.settings.leftRail) body.scrollTop = scroll;
  paintPreviews(panel, { language: lang() });
}

function renderLibraryIf(rails) { if (rails.includes(state.settings.leftRail)) renderLibrary(); }

function renderInspector() {
  const panel = root.querySelector('#right-panel');
  if (!panel) return;
  const focused = document.activeElement;
  if (focused && panel.contains(focused) && focused.matches('textarea, input[type="text"]')) return;
  const scroll = panel.querySelector('.ins-body')?.scrollTop ?? 0;
  const styleScroll = panel.querySelector('.ins-style-grid')?.scrollTop ?? 0;
  panel.innerHTML = state.doc ? `${inspectorHtml(appApi)}` : '';
  const styles = panel.querySelector('.ins-style-grid');
  if (styles) { styles.scrollTop = styleScroll; paintPreviews(styles, { language: lang() }); }
  const body = panel.querySelector('.ins-body');
  if (body) body.scrollTop = scroll;
  panel.querySelector('.ins-tabs')?.insertAdjacentHTML('afterbegin', `${panelButton('rightPanel')}<span class="lib-rail-sep" aria-hidden="true"></span>`);
}

// ───────────────────────── status bar

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const s = state.settings;
  const notice = state.notice;
  const p = state.showStart ? null : project();
  const items = [];
  items.push(`<span class="status-notice ${notice?.kind ?? ''}" title="${escapeHtml(notice?.text ?? t('status.ready'))}">${icon(notice?.kind === 'error' ? 'error' : notice?.kind === 'success' ? 'check' : 'info')}<span>${escapeHtml(notice?.text ?? t('status.ready'))}</span></span>`);
  for (const [glyph, text, tip = text] of toolView()?.status?.() ?? []) items.push(`<span class="status-item" title="${escapeHtml(tip)}">${icon(glyph)}<span>${escapeHtml(text)}</span></span>`);
  if (p) {
    items.push(`<span class="status-item ${state.doc.dirty ? 'modified' : 'saved'}" title="${escapeHtml(state.doc.path ?? t('status.unsavedFile'))}">${icon(state.doc.dirty ? 'edit' : 'save')}<span>${escapeHtml(state.doc.dirty ? t('status.modified') : t('status.saved'))}</span></span>`);
    items.push(`<span class="status-item" title="${escapeHtml(t('status.timeTip'))}">${icon('playhead')}<span id="status-time">${escapeHtml(timecode(time(), { fps: p.fps }))}</span><span class="muted">/ ${escapeHtml(timecode(projectDuration(p), { fps: p.fps }))}</span></span>`);
    items.push(`<span class="status-item" title="${escapeHtml(t('status.formatTip'))}">${icon(ASPECTS[p.aspect]?.icon ?? 'aspectMenu')}<span>${escapeHtml(`${p.aspect} · ${p.width}×${p.height} · ${p.fps} fps`)}</span></span>`);
    if (state.selection.size) items.push(`<span class="status-item" title="${escapeHtml(t('status.selectedTip'))}">${icon('selectAll')}<span>${escapeHtml(t('status.selected', { count: state.selection.size }))}</span></span>`);
    const missing = missingMedia().length;
    if (missing) items.push(`<button class="status-item warn" data-command="missingMedia" title="${escapeHtml(commandTip('missingMedia'))}">${icon('warning')}<span>${escapeHtml(t('status.missing', { count: missing }))}</span></button>`);
    if (state.recording?.started) items.push(`<span class="status-item error-count">${icon('recordDot')}<span>${escapeHtml(t('status.recording'))}</span></span>`);
    items.push(`<label class="status-item zoom-slider" title="${escapeHtml(t('status.zoomTip'))}">${icon('zoomIn')}<input type="range" id="tl-zoom" min="${TIMELINE_ZOOM.min}" max="${TIMELINE_ZOOM.max}" step="1" value="${s.timelineZoom}" aria-label="${escapeHtml(t('status.zoomTip'))}" /></label>`);
  }
  items.push(`<span class="status-item" title="${escapeHtml(t('status.theme', { name: themeName(s.theme, getLanguage()) }))}">${icon('palette')}<span>${escapeHtml(themeName(s.theme, getLanguage()))}</span></span>`);
  items.push(`<span class="status-item" title="${escapeHtml(t('status.language'))}">${icon('globe')}<span>${escapeHtml(t('status.language'))}</span></span>`);
  if (s.statusClock) items.push(`<span class="status-item clock" title="${escapeHtml(t('status.clock'))}">${icon('clock')}<span id="status-clock">${escapeHtml(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</span></span>`);
  bar.innerHTML = items.join('');
}

function renderAll() {
  const screen = currentScreen();
  beginScreenChange(screen);
  const s = state.settings;
  root.classList.toggle('no-status', !s.showStatusBar);
  root.classList.toggle('no-left', !s.showLeftPanel);
  root.classList.toggle('no-right', !s.showRightPanel);
  root.classList.toggle('no-bottom', !s.showBottomPanel);
  preview?.showBottomPanel(s.showBottomPanel);
  root.classList.toggle('on-start', screen === 'start');
  root.classList.toggle('on-empty', screen === 'empty');
  root.classList.toggle('on-tool', screen === 'tool');
  root.style.setProperty('--timeline-height', `${timelineHeight()}px`);
  root.style.setProperty('--left-width', `${s.leftWidth}px`);
  root.style.setProperty('--right-width', `${s.rightWidth}px`);
  root.style.setProperty('--zoom', String(s.zoom / 100));
  renderMenubar();
  if (toolbarLanguage !== getLanguage()) renderToolbar(); else renderToolbarState();
  const start = root.querySelector('#start-page');
  const editor = root.querySelector('#editor');
  const empty = root.querySelector('#empty-tab');
  start.hidden = screen !== 'start';
  editor.hidden = screen !== 'main';
  empty.hidden = screen !== 'empty';
  const tools = root.querySelector('#tool-host');
  tools.hidden = screen !== 'tool';
  for (const tab of state.tabs) if (tab.view) tab.view.host.hidden = tab.id !== state.activeTab;
  if (toolLanguage !== getLanguage()) { if (toolLanguage) for (const tab of state.tabs) tab.view?.render(); toolLanguage = getLanguage(); }
  renderTabs();
  if (screen === 'empty') renderEmptyTab(); else empty.innerHTML = '';
  if (screen === 'start') renderStartPage();
  else {
    startCards?.destroy();
    startCards = null;
    startBackground?.destroy();
    startBackground = null;
    start.innerHTML = '';
    preview?.layout();
    preview?.renderTransport();
    timeline?.render();
  }
  renderLibrary();
  renderInspector();
  renderStatus();
  updateBackgroundState();
  finishScreenChange(screen);
}

function timelineHeight() {
  const max = Math.max(160, (globalThis.innerHeight || 800) * BOTTOM_MAX_SHARE);
  return clamp(state.settings.timelineHeight, PANEL_MIN.bottom, max);
}

// ───────────────────────── screen change (3D, Settings › Screen change)

const currentScreen = () => (state.showStart ? 'start' : activeTabRecord()?.tool ? 'tool' : hasDoc() ? 'main' : 'empty');
let toolLanguage = null;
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
  host.querySelector('.start-scroll').style.setProperty('--start-image', state.backgroundUrl && state.settings.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none');
  host.classList.toggle('with-image', Boolean(state.backgroundUrl) && state.settings.backgroundKind === 'image');
}

function showStartPage(show = true) {
  stopLive();
  preview?.player.pause();
  beginScreenChange(show ? 'start' : activeTabRecord()?.tool ? 'tool' : hasDoc() ? 'main' : 'empty');
  state.showStart = show;
  renderAll();
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'new': return newProjectAsk();
    case 'template': return newFromTemplate(value);
    case 'sample': return openSample(value);
    case 'open': return openWithDialog();
    case 'import': return importMediaDialog('all', { at: null });
    case 'record-screen': if (!state.doc) newProject({ silent: true }); return openRecorder('screen');
    case 'record-camera': if (!state.doc) newProject({ silent: true }); return openRecorder('camera');
    case 'tts': if (!state.doc) newProject({ silent: true }); return textToSpeech();
    case 'open-recent': return openRecent(value);
    case 'remove-recent': state.recent = removeRecent(state.recent, value); storeRecent(globalThis.localStorage, state.recent); return renderStartPage();
    case 'clear-recent': state.recent = []; storeRecent(globalThis.localStorage, []); notify('success', t('notice.recentCleared')); return renderStartPage();
    case 'open-folder': return openWithDialog(value);
    case 'remove-folder': state.recentDirs = removeRecent(state.recentDirs, value); storeRecentDirs(globalThis.localStorage, state.recentDirs); return renderStartPage();
    case 'clear-folders': state.recentDirs = []; storeRecentDirs(globalThis.localStorage, []); return renderStartPage();
    case 'tool': return openTool(value);
    case 'arrange': return startCards?.arrange();
    case 'theme-settings': return popups.open('settings', { tab: 'appearance' });
    case 'start-settings': return popups.open('settings', { tab: 'start' });
    case 'screen-fx': updateSettings({ screenTransition: value }); return notify('info', t('notice.screenFx', { name: t(`fx.kind.${value}`) }));
    case 'fx-settings': return popups.open('settings', { tab: 'screenFx' });
    case 'settings': return run('settings');
    case 'language': return run('language');
    case 'about': return run('about');
    case 'exit': return run('exit');
    case 'help-menu': return showMenu(menuItems(MENUS.help), anchorBelow(target), 'help');
    case 'tutorial': return startTutorial();
    case 'guide': return openDocWindow('guide');
    case 'tutorial-doc': return openDocWindow('tutorial');
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }); return notify('info', t('notice.animation', { name: t(`animation.${value}`) }));
    case 'shuffle': return shuffleBackground();
    case 'background-image': return chooseBackground();
    default: return undefined;
  }
}

function templateMenu(anchor) {
  const handlers = Object.fromEntries(TEMPLATES.map(([id]) => [`custom:${id}`, () => newFromTemplate(id)]));
  // Sixty templates: one group row each, the templates beside it.
  const items = TEMPLATE_GROUPS.map(([group, glyph, ids]) => ({
    id: `submenu:template-${group}`, label: t(`templateGroup.${group}`), icon: glyph, submenu: true,
    children: ids.map((id) => ({ id: `custom:${id}`, label: t(`template.${id}`), icon: templateById(id)[1] })),
  }));
  return showMenu(items, anchor ?? anchorBelow(root.querySelector('[data-menu="file"]')), 'context', { handlers, header: { icon: 'templateVideo', title: t('action.newFromTemplate') } });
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
  const onStart = currentScreen() === 'start';
  const animated = s.backgroundKind === 'animated' && !onStart && !s.animationOnStartOnly && s.backgroundOpacity > 0;
  layer.classList.toggle('animated', animated);
  layer.classList.toggle('image', s.backgroundKind === 'image' && Boolean(state.backgroundUrl));
  layer.style.setProperty('--bg-opacity', String(s.backgroundOpacity / 100));
  const image = layer.querySelector('.image-bg');
  const fit = s.backgroundFit;
  image.style.backgroundImage = state.backgroundUrl && s.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none';
  image.style.backgroundSize = { cover: 'cover', contain: 'contain', tile: 'auto', center: 'auto', stretch: '100% 100%' }[fit];
  image.style.backgroundRepeat = fit === 'tile' ? 'repeat' : 'no-repeat';
  if (animated) appBackground.start(); else appBackground.stop();
  if (onStart && startBackground) {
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
    root.querySelector('#start-page .start-bg')?.classList.remove('fading');
  }, 450);
  return undefined;
}

function tickStartBackground() {
  const s = state.settings;
  const showing = currentScreen() === 'start' && s.backgroundKind === 'animated' && s.animationInterval > 0 && !document.hidden && !tutorial?.state?.().active;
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
  if (currentScreen() === 'start' && root.querySelector('#start-page .start-board')) renderStartPage();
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
  updateSettings({ backgroundImage: null, backgroundName: '', backgroundKind: state.settings.backgroundKind === 'image' ? 'animated' : 'none' });
  notify('success', t('notice.backgroundCleared'));
}

// ───────────────────────── settings, theme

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
  }
  if (s.backgroundImage !== previous.backgroundImage) loadBackground();
  if (s.theme !== previous.theme && previous.theme) notify('info', t('notice.theme', { name: themeName(s.theme, getLanguage()) }));
  if (preview && s.previewQuality !== previous.previewQuality) preview.layout();
  renderAll();
  updateMinimumWidth();
}

function openThemePicker(anchor) {
  const element = root.querySelector('.split-button [data-command="themeMenu"]')?.closest('.split-button') ?? root.querySelector('[data-command="themeMenu"]');
  const current = state.settings.theme;
  const L = getLanguage();
  const handlers = {
    'custom:theme-custom': () => updateSettings({ theme: CUSTOM }),
    'custom:theme-custom-settings': () => popups.open('settings', { tab: 'appearance', themeGroup: 'custom' }),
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

// ───────────────────────── progress

async function withProgress(titleKey, name, task) {
  const op = `op-${newId()}`;
  let shown = false;
  let last = null;
  const timer = setTimeout(() => { shown = true; popups.open('progress', { title: t(titleKey), name, op, last }); }, 250);
  const unlisten = await native.listen('io-progress', (progress) => {
    if (progress.op !== op) return;
    last = progress;
    if (shown) popups.post('progress', { type: 'progress', ...progress });
  });
  try {
    return await task(op);
  } finally {
    clearTimeout(timer);
    unlisten();
    if (shown) { popups.post('progress', { type: 'done' }); setTimeout(() => popups.close('progress'), 300); }
  }
}

// ───────────────────────── custom backgrounds (left panel › Backgrounds › My backgrounds)

/** Opens the background editor for a new background (id null) or a saved one; saves or deletes what it answers. */
async function editCustomBackground(id = null) {
  const list = state.settings.customBackgrounds ?? [];
  const item = id ? list.find((b) => b.id === id) ?? null : null;
  if (id && !item) return undefined;
  const result = await popups.open('background', { item, count: list.length });
  if (!result) return undefined;
  const current = state.settings.customBackgrounds ?? [];
  if (result.action === 'delete' && item) {
    if (state.settings.confirmDelete) {
      const choice = await ask({ icon: 'trash', title: t('bgCustom.deleteTitle'), message: t('bgCustom.deleteMessage', { name: item.name || t('bgCustom.untitled') }), buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'delete', label: t('action.delete'), danger: true, primary: true }] });
      if (choice !== 'delete') return undefined;
    }
    updateSettings({ customBackgrounds: removeCustomBackground(current, item.id) }, { quiet: true });
    notify('info', t('bgCustom.deleted', { name: item.name || t('bgCustom.untitled') }));
  } else if (result.action === 'save' && result.item) {
    const saved = { ...result.item, id: item?.id ?? newCustomId() };
    const name = saved.name?.trim() || t('bgCustom.defaultName', { n: current.length + 1 });
    updateSettings({ customBackgrounds: saveCustomBackground(current, { ...saved, name }) }, { quiet: true });
    notify('success', t(item ? 'bgCustom.updated' : 'bgCustom.saved', { name }));
    if (result.add) { renderLibrary(); return dropPayload({ kind: 'background', id: saved.id }); }
  } else return undefined;
  return renderLibrary();
}

// ───────────────────────── confirmation & exit

async function ask(params) {
  const result = await popups.open('confirm', params);
  return result?.choice ?? 'cancel';
}

async function requestExit() {
  if (desktop) return appWindow.close();
  return undefined;
}

async function confirmExit() {
  if (state.exporting) {
    const choice = await ask({ icon: 'warning', title: t('confirm.exitTitle'), message: t('confirm.exportRunning'), buttons: [{ id: 'cancel', label: t('confirm.cancel'), primary: true }, { id: 'quit', label: t('confirm.quitAnyway'), danger: true }] });
    if (choice !== 'quit') return false;
    exportAbort?.abort();
  }
  const working = state.tabs.filter((x) => x.view?.busy);
  if (working.length && (await ask({ icon: 'warning', title: t('confirm.exitTitle'), message: t('tools.busyMessage', { name: working.map((x) => t(`tool.${x.tool}`)).join(', ') }), buttons: [{ id: 'cancel', label: t('confirm.cancel'), primary: true }, { id: 'quit', label: t('confirm.quitAnyway'), danger: true }] })) !== 'quit') return false;
  saveTabView();
  const dirty = state.tabs.filter((x) => x.doc?.dirty);
  if (!dirty.length) return true;
  const choice = await ask({
    kind: 'exit', icon: 'save', title: t('confirm.exitTitle'), message: t('confirm.exitMessage'), items: dirty.map((x) => docName(x.doc)),
    buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'discard', label: t('confirm.discard'), icon: 'trash', danger: true }, { id: 'save', label: t('confirm.save'), icon: 'save', primary: true }],
  });
  if (choice === 'save') {
    for (const tab of dirty) {
      switchTab(tab.id);
      if (!(await saveDoc())) return false;
    }
    return true;
  }
  return choice === 'discard';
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
  const rect = element.getBoundingClientRect();
  const point = toScreen(rect.left, rect.bottom + 2);
  return { ...point, flipY: toScreen(rect.left, rect.top - 2).y };
}

const anchorFor = (command) => anchorBelow(root.querySelector(`[data-command="${command}"]`) ?? root.querySelector('#toolbar'));

function menuItems(ids) {
  return ids.map((id) => (id === '-' ? { separator: true } : typeof id === 'object' ? {
    id: `submenu:${id.sub}`, label: t(`submenu.${id.sub}`), icon: SUBMENUS[id.sub].icon, submenu: true,
    disabled: !SUBMENUS[id.sub].items.some((item) => item !== '-' && commandEnabled(item)),
  } : {
    id, label: `${t(commands[id].label)}${commands[id].suffix ? ` (${commands[id].suffix})` : ''}`, icon: commands[id].icon, shortcut: commands[id].key ? keyLabel(commands[id].key) : '', disabled: !commandEnabled(id), checked: commands[id].checked?.(),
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
  renderMenubar();
  const header = context.header ?? (MENUS[name] ? { icon: MENU_ICONS[name], title: t(`menu.${name}`) } : { icon: 'clapper', title: 'MyVideoEditor' });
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

/** Context menus: a clip, a track, a marker, the timeline, the preview, the panels, the start page … */
function contextMenu(event, kind, payload = {}) {
  const point = toScreen(event.clientX, event.clientY);
  const anchor = { x: point.x + 1, y: point.y + 1, flipY: point.y };
  const p = project();
  if (kind === 'clip') {
    const clip = clipById(p, payload.id);
    if (!clip) return undefined;
    const handlers = { 'custom:split': () => { seek(payload.time); splitHere(); }, 'custom:inspect': () => openInspector(clip.id) };
    const items = [
      { id: 'custom:split', label: t('action.splitHere'), icon: 'split' },
      { id: 'custom:inspect', label: t('action.properties'), icon: 'adjustSliders' },
      { separator: true },
      ...menuItems(['cut', 'copy', 'paste', 'duplicate', sub('style'), '-', 'delete', 'rippleDelete', '-', 'renameClip', 'saveBlock']),
    ];
    if (clip.type === 'video' || clip.type === 'audio') items.push({ separator: true }, ...menuItems([sub('speed'), 'muteClip', ...(clip.type === 'video' ? ['detachAudio', 'freezeFrame'] : []), '-', ...(clip.type === 'video' ? [sub('track'), sub('repair')] : []), sub('beats'), sub('soundTools')]));
    if (isVisual(clip)) items.push({ separator: true }, ...menuItems(['fadeBoth', 'addTransition', sub('layout'), 'splitScreen', 'rotateRight', 'flipH', ...(clip.type === 'image' ? ['cutBars', 'autoColour'] : [])]));
    const aiItems = [...(clip.type === 'video' || clip.type === 'audio' ? ['aiCaptions'] : []), ...(clip.type === 'caption' ? ['aiTranslate'] : []), ...(clip.type === 'video' || clip.type === 'image' ? [sub('person')] : [])];
    if (aiItems.length) { if (!state.selection.has(clip.id)) select([clip.id]); items.push({ separator: true }, ...menuItems(aiItems)); }
    if (clip.mediaId && library.unplayable.has(clip.mediaId)) { handlers['custom:playable'] = () => clipTools.makePlayable([clip.mediaId]); items.push({ separator: true }, { id: 'custom:playable', label: t('playable.make'), icon: 'toolConverter' }); }
    if (clip.mediaId && library.missing.has(clip.mediaId)) { handlers['custom:relink'] = () => relinkMedia(clip.mediaId); items.push({ separator: true }, { id: 'custom:relink', label: t('media.relink'), icon: 'warning' }); }
    return showMenu(items, anchor, 'context', { handlers, header: { icon: 'menuClip', title: clip.name || t(`clip.${clip.type}`) } });
  }
  if (kind === 'track') {
    const tr = trackById(p, payload.id);
    const handlers = {
      'custom:rename': () => renameTrack(tr.id), 'custom:up': () => moveTrack(tr.id, -1), 'custom:down': () => moveTrack(tr.id, 1), 'custom:delete': () => deleteTrack(tr.id),
      'custom:mute': () => toggleTrack(tr.id, 'muted'), 'custom:hide': () => toggleTrack(tr.id, 'hidden'), 'custom:lock': () => toggleTrack(tr.id, 'locked'),
      'custom:select': () => select(p.clips.filter((c) => c.trackId === tr.id).map((c) => c.id)),
    };
    return showMenu([
      { id: 'custom:rename', label: t('timeline.renameTrack'), icon: 'textTool' },
      { id: 'custom:select', label: t('timeline.selectTrack'), icon: 'selectAll' },
      { separator: true },
      { id: 'custom:mute', label: t(tr.muted ? 'timeline.unmute' : 'timeline.mute'), icon: 'trackMute', checked: tr.muted },
      ...(tr.kind === 'visual' ? [{ id: 'custom:hide', label: t(tr.hidden ? 'timeline.show' : 'timeline.hide'), icon: 'trackHide', checked: tr.hidden }] : []),
      { id: 'custom:lock', label: t(tr.locked ? 'timeline.unlock' : 'timeline.lock'), icon: 'trackLock', checked: tr.locked },
      { separator: true },
      { id: 'custom:up', label: t('timeline.moveUp'), icon: 'arrowUp' },
      { id: 'custom:down', label: t('timeline.moveDown'), icon: 'arrowDown' },
      { separator: true },
      ...menuItems(['addVideoTrack', 'addAudioTrack']),
      { id: 'custom:delete', label: t('timeline.deleteTrack'), icon: 'trash' },
    ], anchor, 'context', { handlers, header: { icon: tr.kind === 'visual' ? 'trackVisual' : 'trackAudio', title: tr.name || t(tr.kind === 'visual' ? 'timeline.videoTrackPlain' : 'timeline.audioTrackPlain') } });
  }
  if (kind === 'marker') {
    const handlers = { 'custom:rename': () => renameMarker(payload.id), 'custom:delete': () => deleteMarker(payload.id), 'custom:go': () => seek(p.markers.find((m) => m.id === payload.id)?.time ?? 0) };
    return showMenu([{ id: 'custom:go', label: t('timeline.goMarker'), icon: 'playhead' }, { id: 'custom:rename', label: t('timeline.renameMarker'), icon: 'textTool' }, { id: 'custom:delete', label: t('timeline.deleteMarker'), icon: 'trash' }], anchor, 'context', { handlers, header: { icon: 'marker', title: t('timeline.marker') } });
  }
  if (kind === 'timeline') {
    const handlers = { 'custom:seek': () => seek(payload.time) };
    return showMenu([{ id: 'custom:seek', label: t('timeline.moveHere'), icon: 'playhead' }, { separator: true }, ...menuItems(['paste', 'selectAll', '-', 'split', 'markerAdd', 'closeGaps', '-', 'addVideoTrack', 'addAudioTrack', '-', 'tlZoomIn', 'tlZoomOut', 'tlFit', 'snapTimeline'])], anchor, 'context', { handlers, header: { icon: 'playhead', title: t('panel.timeline') } });
  }
  if (kind === 'preview') return showMenu(menuItems(['playPause', 'snapshot', 'fullscreenPreview', '-', sub('aspect'), sub('previewQuality'), '-', 'addText', 'importMedia']), anchor, 'context', { header: { icon: 'play', title: t('panel.preview') } });
  if (kind === 'media') {
    const media = p.media.find((m) => m.id === payload.id);
    if (!media) return undefined;
    const used = p.clips.some((c) => c.mediaId === media.id);
    const handlers = {
      'custom:add': () => dropPayload({ kind: 'media', id: media.id }),
      'custom:addHere': () => dropPayload({ kind: 'media', id: media.id }, { at: time() }),
      'custom:relink': () => relinkMedia(media.id),
      'custom:playable': () => clipTools.makePlayable([media.id]),
      'custom:remove': () => apply('op.removeMedia', (proj) => { proj.clips = proj.clips.filter((c) => c.mediaId !== media.id); proj.media = proj.media.filter((m) => m.id !== media.id); }),
    };
    return showMenu([
      { id: 'custom:add', label: t('media.addEnd'), icon: 'plus' },
      { id: 'custom:addHere', label: t('media.addHere'), icon: 'playhead' },
      { separator: true },
      { id: 'custom:relink', label: t('media.relink'), icon: 'folderOpen' },
      ...(library.unplayable.has(media.id) ? [{ id: 'custom:playable', label: t('playable.make'), icon: 'toolConverter' }] : []),
      { id: 'custom:remove', label: t(used ? 'media.removeUsed' : 'media.remove'), icon: 'trash' },
    ], anchor, 'context', { handlers, header: { icon: media.kind === 'audio' ? 'music' : media.kind === 'image' ? 'exportFrame' : 'exportVideo', title: media.name } });
  }
  if (kind === 'panel') return showMenu(menuItems(['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', '-', 'settings']), anchor, 'context', { header: { icon: 'panelLeft', title: t('submenu.panels') } });
  if (kind === 'start') return showMenu(menuItems(['new', 'open', 'recent', '-', 'shuffleBackground', 'backgroundImage', '-', 'tutorial', 'about']), anchor, 'context', { header: { icon: 'home', title: t('action.startPage') } });
  if (kind === 'status') return showMenu(menuItems(['statusBar', '-', 'tlZoomIn', 'tlZoomOut', 'tlFit', '-', 'theme', 'language']), anchor, 'context', { header: { icon: 'statusBar', title: t('action.statusBar') } });
  return showMenu(menuItems(['new', 'open', 'save', '-', 'undo', 'redo', '-', 'settings', 'about']), anchor, 'context', { header: { icon: 'clapper', title: 'MyVideoEditor' } });
}

function textContextMenu(element, event) {
  const point = toScreen(event.clientX, event.clientY);
  const anchor = { x: point.x + 1, y: point.y + 1, flipY: point.y };
  const handlers = {
    'custom:cut': () => { element.focus(); document.execCommand('cut'); },
    'custom:copy': () => { element.focus(); document.execCommand('copy'); },
    'custom:paste': async () => { element.focus(); const text = await native.clipboardRead().catch(() => ''); document.execCommand('insertText', false, text ?? ''); },
    'custom:selectAll': () => { element.focus(); element.select?.(); },
    'custom:undo': () => { element.focus(); document.execCommand('undo'); },
  };
  const hasSel = element.selectionStart !== element.selectionEnd;
  return showMenu([
    { id: 'custom:undo', label: t('action.undoText'), icon: 'undo', shortcut: keyLabel('Ctrl+Z') }, { separator: true },
    { id: 'custom:cut', label: t('action.cut'), icon: 'cut', shortcut: keyLabel('Ctrl+X'), disabled: !hasSel },
    { id: 'custom:copy', label: t('action.copy'), icon: 'copy', shortcut: keyLabel('Ctrl+C'), disabled: !hasSel },
    { id: 'custom:paste', label: t('action.paste'), icon: 'paste', shortcut: keyLabel('Ctrl+V') }, { separator: true },
    { id: 'custom:selectAll', label: t('action.selectText'), icon: 'selectAll', shortcut: keyLabel('Ctrl+A') },
  ], anchor, 'context', { handlers, header: { icon: 'edit', title: t('menu.edit') } });
}

// ───────────────────────── document and video windows

async function openDocWindow(kind) {
  const info = DOC_KINDS[kind];
  if (!info) return undefined;
  popups.hideMenu();
  const url = `${location.pathname}?viewer=${kind}&lang=${getLanguage() === 'en' ? 'en' : 'ko'}`;
  if (popups.inline) return openDocFrame(kind, url);
  if (!desktop) {
    // A window of its own (not a tab), sized like the desktop's document window.
    globalThis.open(url, `myvideoeditor-${docLabel(kind)}`, `popup=yes,width=${info.width},height=${info.height}`)?.focus?.();
    return undefined;
  }
  const dark = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
  try {
    await native.invoke('open_doc_window', { kind, title: docWindowTitle(t(info.title)), width: info.width, height: info.height, dark });
  } catch (error) {
    showError('error.docWindow', error);
  }
  return undefined;
}

function openDocFrame(kind, url) {
  const key = docLabel(kind);
  let frame = popups.frames.get(key);
  if (!frame) {
    frame = document.createElement('div');
    frame.className = `web-popup web-popup-doc web-popup-${key}`;
    frame.dataset.kind = key;
    frame.innerHTML = `<iframe title="${escapeHtml(key)}" src="${escapeHtml(url)}"></iframe>`;
    document.body.append(frame);
    popups.frames.set(key, frame);
  }
  return frame;
}

function closeDocFrames() {
  for (const kind of Object.keys(DOC_KINDS)) if (popups.frames.has(docLabel(kind))) popups.close(docLabel(kind));
}

// ───────────────────────── external drag & drop

async function handleDroppedPaths(paths, place = null) {
  if (toolView()) return toolView().drop(paths.map(sourceOf));
  const papers = paths.filter((p) => extensionOf(p) === 'pdf');
  if (papers.length) { await openTool('pdf', { sources: papers.map(sourceOf) }); paths = paths.filter((p) => !papers.includes(p)); if (!paths.length) return undefined; }
  const kits = paths.filter((p) => extensionOf(p) === PACK_EXT);
  if (kits.length) { await packs.openSources(kits.map(sourceOf)); paths = paths.filter((p) => !kits.includes(p)); if (!paths.length) return undefined; }
  const projects = paths.filter((p) => isProjectName(baseName(p)));
  const media = paths.filter((p) => mediaKindOf(baseName(p)));
  const captions = paths.filter((p) => ['srt', 'vtt'].includes(extensionOf(p)));
  for (const path of projects) await openPath(path);
  if (media.length) await importPaths(media, { place: place ?? { at: hasDoc() ? null : 0 } });
  for (const path of captions) {
    try {
      const cues = parseCaptions(await native.readTextFile(path, `op-${newId()}`));
      if (!state.doc) newProject({ silent: true });
      if (cues.length) apply('op.captions', (p) => addCaptions(p, cues, { name: stripExtension(baseName(path)) }));
    } catch (error) { showError('error.import', error, path); }
  }
  const other = paths.filter((p) => !projects.includes(p) && !media.includes(p) && !captions.includes(p));
  for (const path of other) notify('error', t('notice.unsupportedFile', { name: baseName(path) }));
  return undefined;
}

async function handleDroppedFiles(files) {
  if (toolView()) return toolView().drop(files.map(sourceOf));
  const papers = files.filter((f) => extensionOf(f.name) === 'pdf');
  if (papers.length) { await openTool('pdf', { sources: papers.map(sourceOf) }); files = files.filter((f) => !papers.includes(f)); if (!files.length) return undefined; }
  const kits = files.filter((f) => extensionOf(f.name) === PACK_EXT);
  if (kits.length) { await packs.openSources(kits.map(sourceOf)); files = files.filter((f) => !kits.includes(f)); if (!files.length) return undefined; }
  const projects = files.filter((f) => isProjectName(f.name));
  const media = files.filter((f) => mediaKindOf(f.name, f.type));
  const captions = files.filter((f) => ['srt', 'vtt'].includes(extensionOf(f.name)));
  // Each project opens in a tab of its own.
  for (const file of projects) {
    if (isPackageName(file.name)) await openPackage(file.name, await file.arrayBuffer()).catch((error) => showError('error.open', error, file.name));
    else openText(file.name, await file.text());
  }
  if (media.length) await importFiles(media, { place: { at: null } });
  for (const file of captions) {
    const cues = parseCaptions(await file.text());
    if (!state.doc) newProject({ silent: true });
    if (cues.length) apply('op.captions', (p) => addCaptions(p, cues, { name: stripExtension(file.name) }));
  }
  return undefined;
}

function setDropActive(active) {
  state.dropActive = active;
  const overlay = root.querySelector('.drop-overlay');
  overlay.classList.toggle('visible', active);
  overlay.querySelector('span').textContent = t('drop.hint');
}

// ───────────────────────── events

/** A number typed in the inspector: "120%" → 1.2 with data-scale 100. */
function fieldValue(target) {
  if (target.type === 'checkbox') return target.checked;
  if (target.type === 'color' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' && Number.isNaN(Number(target.value))) return target.value;
  const scale = Number(target.dataset.scale) || 1;
  const n = parseFloat(String(target.value).replace(/[^0-9.+-]/g, ''));
  if (!Number.isFinite(n)) return null;
  const min = target.dataset.min !== undefined ? Number(target.dataset.min) : -Infinity;
  const max = target.dataset.max !== undefined ? Number(target.dataset.max) : Infinity;
  return clamp(n, min, max) / scale;
}

/** Pointing at a look, an effect, an animation or a transition shows it in the preview before it is chosen. */
function bindTryOut() {
  const panel = root.querySelector('#right-panel');
  let shown = null;
  const stop = () => { if (shown) { shown = null; preview?.tryOut(null); } };
  panel.addEventListener('pointerover', (event) => {
    const el = event.target.closest?.('[data-clip-set], [data-effect-toggle], [data-transition-set]');
    if (el === shown) return;
    stop();
    const clip = primaryClip();
    if (!el || !clip || !isVisual(clip) || state.playing || event.pointerType === 'touch') return;
    const { clipSet, effectToggle, transitionSet } = el.dataset;
    let patch = null;
    let loop = null;
    if (effectToggle) { if (!clip.effects.some((e) => e.id === effectToggle)) patch = { effects: [...clip.effects, { id: effectToggle, amount: effectById(effectToggle)?.def ?? 0.5 }] }; } else if (transitionSet) {
      const transition = transitionSet === 'none' ? null : { kind: transitionSet, duration: clip.transition?.duration ?? state.settings.transitionSeconds };
      const tried = { ...clip, transition };
      if (transition && transitionPartner(project(), tried)) { patch = { transition }; loop = [clip.start - transition.duration / 2 - 0.2, clip.start + transition.duration / 2 + 0.2]; }
    } else if (clipSet) {
      const [path, raw] = clipSet.split(/=(.*)/s);
      let value; try { value = JSON.parse(raw); } catch { value = raw; }
      const length = Math.min(clip.duration, clip.animDuration + 0.5);
      if (['filter', 'lut'].includes(path)) patch = { [path]: value, ...(path === 'filter' ? { filterAmount: 1 } : { lutAmount: 1 }) };
      if (path === 'animIn' && value !== 'none') { patch = { animIn: value, fadeIn: 0 }; loop = [clip.start, clip.start + length]; }
      if (path === 'animOut' && value !== 'none') { patch = { animOut: value, fadeOut: 0 }; loop = [clipEnd(clip) - length, clipEnd(clip) - 0.01]; }
      if (path === 'motion' && value !== 'none') { patch = { motion: value }; loop = [clip.start, clipEnd(clip) - 0.01, Math.max(1, clip.duration / 2.5)]; }
      if (path === 'text.karaoke' && value) { patch = { text: { ...clip.text, karaoke: value } }; loop = [clip.start, clipEnd(clip) - 0.01, Math.max(1, clip.duration / 3)]; }
      if (path === 'shape.area') patch = { shape: { ...clip.shape, area: value } };
    }
    if (patch) { shown = el; preview?.tryOut(clip.id, patch, loop); }
  });
  panel.addEventListener('pointerleave', stop);
  panel.addEventListener('pointerdown', stop);
}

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
    const tabClose = target.closest('[data-tab-close]');
    if (tabClose) return closeTab(tabClose.dataset.tabClose);
    const tabItem = target.closest('[data-tab]');
    if (tabItem) return switchTab(tabItem.dataset.tab);
    const start = target.closest('[data-start]');
    if (start && !start.disabled) return onStartAction(start);
    const command = target.closest('[data-command]');
    if (command && !command.disabled) {
      const id = command.dataset.command;
      const anchor = ['themeMenu', 'exportMenu', 'aspectMenu', 'toolsMenu'].includes(id) ? anchorBelow(command.closest('.split-button') ?? command) : undefined;
      return run(id, { anchor });
    }
    const windowControl = target.closest('[data-window]');
    if (windowControl) return windowButton(windowControl.dataset.window);
    // Library
    const rail = target.closest('[data-rail]');
    if (rail) {
      if (!state.settings.showLeftPanel) return railOpen(rail.dataset.rail);
      updateSettings({ leftRail: rail.dataset.rail }, { quiet: true });
      return renderLibrary();
    }
    const add = target.closest('[data-lib-add]');
    if (add) { try { return dropPayload(JSON.parse(add.dataset.libAdd), { at: null }); } catch { return undefined; } }
    const template = target.closest('[data-lib-template]');
    if (template) return newFromTemplate(template.dataset.libTemplate);
    const libListen = target.closest('[data-lib-listen]');
    if (libListen) return listen(libListen.dataset.libListen);
    const filter = target.closest('[data-media-filter]');
    if (filter) { state.mediaFilter = filter.dataset.mediaFilter; return renderLibrary(); }
    const block = target.closest('[data-block]');
    if (block) return clipTools.addBlock(block.dataset.block);
    const ready = target.closest('[data-ready-block]');
    if (ready) return moreTools.addReadyBlock(ready.dataset.readyBlock);
    const blockRemove = target.closest('[data-block-remove]');
    if (blockRemove) return clipTools.removeBlock(blockRemove.dataset.blockRemove);
    const libAction = target.closest('[data-lib-action]');
    if (libAction && !libAction.disabled) return libraryAction(libAction.dataset.libAction);
    const cueSeek = target.closest('[data-cue-seek]');
    if (cueSeek) { const c = clipById(project(), cueSeek.dataset.cueSeek); if (c) { seek(c.start); select([c.id]); } return undefined; }
    const cueDelete = target.closest('[data-cue-delete]');
    if (cueDelete) return apply('op.delete', (p) => deleteClips(p, [cueDelete.dataset.cueDelete], { ripple: false }));
    // Inspector
    const insTab = target.closest('[data-ins-tab]');
    if (insTab) {
      updateSettings({ rightRail: insTab.dataset.insTab, showRightPanel: true }, { quiet: true });
      root.classList.remove('no-right');
      return renderInspector();
    }
    const set = target.closest('[data-clip-set]');
    if (set) { const [path, raw] = set.dataset.clipSet.split(/=(.*)/s); let value; try { value = JSON.parse(raw); } catch { value = raw; } return setClipField(path, value); }
    const effect = target.closest('[data-effect-toggle]');
    if (effect) return toggleEffect(effect.dataset.effectToggle);
    const style = target.closest('[data-text-style]');
    if (style) return applyTextStyle(style.dataset.textStyle);
    const transition = target.closest('[data-transition-set]');
    if (transition) return applyTransition(transition.dataset.transitionSet);
    const insAction = target.closest('[data-ins-action]');
    if (insAction && !insAction.disabled) return inspectorAction(insAction.dataset.insAction);
    const kf = target.closest('[data-kf-toggle], [data-kf-nav], [data-kf-ease]');
    if (kf && !kf.disabled) return keyframeAction(kf.dataset);
    const aspect = target.closest('[data-project-aspect]');
    if (aspect) return setAspect(aspect.dataset.projectAspect);
    const fps = target.closest('[data-project-fps]');
    if (fps) return apply('op.fps', (p) => { p.fps = Number(fps.dataset.projectFps); });
    return undefined;
  });

  root.addEventListener('contextmenu', (event) => {
    const editable = event.target.closest('input:not([type="range"]):not([type="checkbox"]):not([type="color"]), textarea');
    if (editable) { event.preventDefault(); return textContextMenu(editable, event); }
    if (event.defaultPrevented) return undefined;
    event.preventDefault();
    const mediaTile = event.target.closest('[data-media]');
    if (mediaTile) return contextMenu(event, 'media', { id: mediaTile.dataset.media });
    if (event.target.closest('#start-page')) return contextMenu(event, 'start');
    if (event.target.closest('#statusbar')) return contextMenu(event, 'status');
    if (event.target.closest('.side-panel, #toolbar, #menubar')) return contextMenu(event, 'panel');
    return contextMenu(event, 'default');
  });

  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target.dataset.clipField && target.type === 'range') {
      const value = fieldValue(target);
      if (value === null) return;
      const twin = target.parentElement.querySelector('.ins-number');
      if (twin) twin.value = `${target.value}${twin.dataset.unit ?? ''}`;
      setClipField(target.dataset.clipField, value, { liveEdit: true });
      return;
    }
    if (target.dataset.clipField === 'text.content') { setClipField('text.content', target.value, { liveEdit: true }); return; }
    if (target.dataset.cueText) {
      const c = clipById(project(), target.dataset.cueText);
      if (c) { live('op.edit'); c.text.content = target.value; c.name = target.value.slice(0, 60); liveChanged(); }
      return;
    }
    if (target.dataset.projectField === 'volume') { target.nextElementSibling.textContent = `${target.value}%`; live('op.volume'); project().volume = Number(target.value) / 100; liveChanged(); return; }
    if ('startSpeed' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; state.settings.motionSpeed = Number(target.value); }
    if ('startOpacity' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; root.querySelector('.start-inner')?.style.setProperty('--start-card-alpha', `${target.value}%`); }
    if (target.id === 'tl-zoom') setZoom(Number(target.value));
  });

  root.addEventListener('change', (event) => {
    const target = event.target;
    if (target.dataset.clipField) {
      if (target.type === 'range' || target.dataset.clipField === 'text.content') { commitLive(); return renderInspector(); }
      const value = fieldValue(target);
      if (value === null) return renderInspector();
      return setClipField(target.dataset.clipField, target.tagName === 'SELECT' && /^\d+$/.test(target.value) ? Number(target.value) : value);
    }
    if (target.dataset.cueText) return commitLive();
    if ('aiBgToggle' in target.dataset) return ai?.toggleRemoveBg(target.checked);
    if ('chromaToggle' in target.dataset) return apply('op.chroma', () => { for (const c of selectedClips()) c.chroma = target.checked ? { color: '#00ff00', similarity: 0.4, smoothness: 0.1, spill: 0.3 } : null; });
    if (target.dataset.projectField === 'name') return apply('op.rename', (p) => { p.name = target.value.trim(); });
    if (target.dataset.projectField === 'background') return apply('op.background', (p) => { p.background = target.value; });
    if (target.dataset.projectField === 'volume') return commitLive();
    if (target.dataset.brandColor !== undefined) { const colors = [...state.settings.brand.colors]; colors[Number(target.dataset.brandColor)] = target.value; updateSettings({ brand: { ...state.settings.brand, colors } }, { quiet: true }); return renderLibrary(); }
    if ('textCategory' in target.dataset) { state.textCategory = target.value; root.querySelector('#left-panel .lib-scroll')?.scrollTo(0, 0); return renderLibrary(); }
    if ('presetCategory' in target.dataset) {
      state.presetCategory = { ...state.presetCategory, [target.dataset.presetCategory]: target.value };
      if (['library', 'block'].includes(target.dataset.presetCategory)) { root.querySelector('#left-panel .lib-scroll')?.scrollTo(0, 0); return renderLibrary(); }
      return renderInspector();
    }
    if ('insTextCategory' in target.dataset) { state.insTextCategory = target.value; root.querySelector('.ins-style-grid')?.scrollTo(0, 0); return renderInspector(); }
    if ('brandFont' in target.dataset) return updateSettings({ brand: { ...state.settings.brand, font: target.value } }, { quiet: true });
    if (target.dataset.libSetting === 'recordMic') { state.recordMic = target.checked; return undefined; }
    if ('startToggle' in target.dataset) return updateSettings({ showStartPage: target.checked }, { quiet: true });
    if (target.dataset.startFx) return updateSettings({ [target.dataset.startFx]: /Ms$/.test(target.dataset.startFx) ? Number(target.value) : target.value }, { quiet: true });
    if ('startFxBack' in target.dataset) return updateSettings({ screenTransitionBack: target.checked }, { quiet: true });
    if ('startSpeed' in target.dataset) return updateSettings({ motionSpeed: Number(target.value) }, { quiet: true });
    if ('startOpacity' in target.dataset) return updateSettings({ startCardOpacity: Number(target.value) }, { quiet: true });
    if ('startRandom' in target.dataset) return updateSettings({ animationRandom: target.checked }, { quiet: true });
    if ('startInterval' in target.dataset) { startBackgroundChangedAt = Date.now(); return updateSettings({ animationInterval: Number(target.value) }, { quiet: true }); }
    return undefined;
  });

  bindTryOut();
  root.addEventListener('keydown', (event) => {
    if (event.target.matches?.('.ins-number, #right-panel input[type="text"]') && event.key === 'Enter') { event.preventDefault(); event.target.dispatchEvent(new Event('change', { bubbles: true })); event.target.blur(); }
  });
  root.addEventListener('focusout', (event) => { if (event.target.matches?.('#right-panel textarea')) setTimeout(() => renderInspector(), 0); });

  root.addEventListener('wheel', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.defaultPrevented) return;
    if (event.target.closest('#timeline-host')) return;
    event.preventDefault();
    updateSettings({ zoom: clamp(state.settings.zoom + (event.deltaY < 0 ? ZOOM.step : -ZOOM.step), ZOOM.min, ZOOM.max) });
  }, { passive: false });

  root.querySelectorAll('[data-split="left"], [data-split="right"]').forEach((splitter) => splitter.addEventListener('pointerdown', (event) => {
    const side = splitter.dataset.split;
    if ((side === 'left' && !state.settings.showLeftPanel) || (side === 'right' && !state.settings.showRightPanel)) return;
    event.preventDefault();
    const key = side === 'left' ? 'leftWidth' : 'rightWidth';
    const startWidth = state.settings[key];
    pointerDrag(event, {
      cursor: 'col-resize',
      move: (dx) => {
        const width = Math.max(PANEL_MIN[side], Math.min(PANEL_MAX, startWidth + (side === 'left' ? dx : -dx)));
        root.style.setProperty(side === 'left' ? '--left-width' : '--right-width', `${width}px`);
        state.settings[key] = width;
      },
      end: (e, moved) => { if (moved) { updateSettings({ [key]: state.settings[key] }, { quiet: true }); preview?.layout(); timeline?.render(); } },
    });
  }));
  root.querySelector('[data-split="bottom"]').addEventListener('pointerdown', (event) => {
    event.preventDefault();
    const startHeight = timelineHeight();
    pointerDrag(event, {
      cursor: 'row-resize',
      move: (dx, dy) => {
        state.settings.timelineHeight = Math.round(startHeight - dy);
        root.style.setProperty('--timeline-height', `${timelineHeight()}px`);
      },
      end: (e, moved) => { if (moved) { updateSettings({ timelineHeight: timelineHeight() }, { quiet: true }); timeline?.render(); } },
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
    if (MENUS[state.openMenu]) open(); else hoverTimer = setTimeout(open, MENU_HOVER_MS);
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

  window.addEventListener('resize', frameThrottle(() => {
    root.style.setProperty('--timeline-height', `${timelineHeight()}px`);
    timeline?.drawRuler();
  }));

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
      if (currentScreen() === 'start') renderStartPage();
      renderToolbarState();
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
      handleDroppedFiles([...(event.dataTransfer?.files ?? [])]);
    });
    window.addEventListener('beforeunload', (event) => { if (state.tabs.some((x) => x.view?.busy || x.doc?.dirty) || state.doc?.dirty) { event.preventDefault(); event.returnValue = ''; } });
  }

  setInterval(() => {
    const clock = root.querySelector('#status-clock');
    if (clock) clock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }, 15000);
  setInterval(() => {
    const minutes = state.settings.autoSaveMinutes;
    const d = state.doc;
    if (!minutes || !desktop || !d?.path || !d.dirty || state.exporting) return;
    if (Date.now() - (d.autoSavedAt ?? 0) > minutes * 60000) { d.autoSavedAt = Date.now(); saveDoc(); }
  }, 30000);
}

function libraryAction(id) {
  if (id.startsWith('record:')) return openRecorder(id.slice('record:'.length));
  if (id.startsWith('command:')) return run(id.slice('command:'.length));
  if (id === 'bg-custom-new' || id.startsWith('bg-custom-edit:')) return editCustomBackground(id.startsWith('bg-custom-edit:') ? id.slice('bg-custom-edit:'.length) : null);
  switch (id) {
    case 'import': return importMediaDialog('all');
    case 'import-audio': return importMediaDialog('audio');
    case 'record-screen': return openRecorder('screen');
    case 'record-start': return startRecording();
    case 'record-still': return takeStill();
    case 'record-stop': return stopRecording();
    case 'record-cancel': return cancelRecording();
    case 'tts': return textToSpeech();
    case 'relink': return run('missingMedia');
    case 'add-text': return dropPayload({ kind: 'text', id: 'plain' });
    case 'caption-add': return addCaptionHere();
    case 'caption-script': return captionsFromScript();
    case 'ai-captions': return run('aiCaptions');
    case 'ai-translate': return run('aiTranslate');
    case 'ai-script': return run('aiScript');
    case 'ai-title': return run('aiTitle');
    case 'caption-import': return importCaptions();
    case 'caption-export': return showMenu(menuItems(['exportSrt', 'exportVtt', 'exportTxt']), anchorFor('exportMenu'), 'context', { header: { icon: 'captionExport', title: t('captions.export') } });
    case 'brand-logo': return chooseBrandLogo();
    case 'brand-logo-add': return dropPayload({ kind: 'logo' });
    case 'brand-logo-clear': updateSettings({ brand: { ...state.settings.brand, logo: null } }, { quiet: true }); return renderLibrary();
    case 'brand-color-add': updateSettings({ brand: { ...state.settings.brand, colors: [...state.settings.brand.colors, '#ffffff'].slice(0, 8) } }, { quiet: true }); return renderLibrary();
    case 'brand-apply': return applyBrand();
    case 'auto-video': return run('autoVideo');
    case 'credits-copy': return stock.copyCredits();
    case 'credits-card': return stock.creditsCard();
    default: return undefined;
  }
}

function onKeyDown(event) {
  const key = event.key.toLowerCase();
  if (tutorial?.active && key === 'escape') { event.preventDefault(); tutorial.stop(); return; }
  const typing = event.target.closest?.('input:not([type="range"]):not([type="checkbox"]):not([type="color"]), textarea, select, [contenteditable="true"]');
  const mod = event.ctrlKey || event.metaKey;
  if (!typing && !state.openMenu && toolView()?.key(event)) { event.preventDefault(); event.stopPropagation(); return; }
  if (mod && event.altKey && !typing && !state.openMenu && ['c', 'v'].includes(key)) { event.preventDefault(); return run(key === 'c' ? 'copyStyle' : 'pasteStyle'); }
  if (mod && !event.altKey) {
    if (typing && ['x', 'c', 'v', 'z', 'y', 'a', 'delete'].includes(key)) return;
    const shortcut = CTRL_SHORTCUTS.find(([k, shift]) => k === key && shift === event.shiftKey);
    if (shortcut) { event.preventDefault(); event.stopPropagation(); run(shortcut[2]); }
    return;
  }
  if (typing) {
    if (key === 'escape') event.target.blur();
    return;
  }
  if (event.altKey) return;
  if (state.openMenu) return;
  const shortcut = PLAIN_SHORTCUTS.find(([k, shift]) => k === key && shift === event.shiftKey);
  if (!shortcut) return;
  // The editing keys work only on the editor (not over the start page, except F-keys).
  if (['start', 'tool'].includes(currentScreen()) && !/^f\d+$/.test(key)) return;
  event.preventDefault();
  run(shortcut[2]);
}

// ───────────────────────── popup actions

function bindPopupActions() {
  popups.on('error', (error) => showError('error.unexpected', error));
  // Printing the user's guide and the tutorial document: the print window (print/printhost.js).
  window.__myvideoeditorPrint = installPrinting({
    popups, native, desktop, notify, t,
    dark: () => resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark,
  });
  popups.on('report-error', (data) => showError(data.titleKey ?? 'error.unexpected', Object.assign(new Error(data.message), { stack: data.detail ?? '' }), data.context ?? ''));
  popups.on('choose-background', () => chooseBackground());
  popups.on('clear-background', () => removeBackground());
  popups.on('shuffle-background', () => shuffleBackground());
  popups.on('open-recent', (data) => openRecent(data.path));
  popups.on('open-folder', (data) => openWithDialog(data.path));
  popups.on('notice', (data) => notify(data.kind ?? 'info', data.text));
  popups.on('open-settings', (data) => popups.open('settings', { tab: data.tab ?? 'general', themeGroup: data.themeGroup }));
  popups.on('start-tutorial', () => startTutorial());
  popups.on('show-start', () => showStartPage(true));
  popups.on('cancel-export', () => exportAbort?.abort());
  popups.on('open-exported', (data) => { if (data.path) native.openExternal(desktop ? data.path : '').catch((error) => showError('error.open', error)); });
  popups.on('show-exported', (data) => { if (desktop && data.path) native.invoke('reveal_path', { path: data.path }).catch((error) => showError('error.open', error)); });
  sharing.bind(popups);
  popups.on('relink-media', (data) => relinkMedia(data.id));
  popups.on('relink-folder', () => relinkFolder());
  popups.on('raise-test-panic', () => native.invoke('raise_test_panic').catch((error) => showError('error.unexpected', error)));
}

// ───────────────────────── tutorial

let tutorial = null;

async function startTutorial(options = {}) {
  const { Tutorial } = await import('./ui/tutorial.js');
  tutorial ??= new Tutorial(appApi, root.querySelector('#tutorial-layer'));
  updateSettings({ tutorialOffered: true }, { quiet: true });
  await tutorial.start(options);
}

// ───────────────────────── start-up

/** What the views, the start page and the tutorial use. */
const appApi = {
  t,
  newTab, switchTab, closeTab,
  openTool, editorTab, importPaths, importFiles, importBlob, openPath, renderStatus, showMenu, toScreen, withProgress,
  engineInfo: (options) => engine.info(options),
  get tabs() { return state.tabs.map((x) => ({ id: x.id, active: x.id === state.activeTab, tool: x.tool ?? null, name: (x.id === state.activeTab ? state.doc : x.doc) ? docName(x.id === state.activeTab ? state.doc : x.doc) : null })); },
  desktop,
  library,
  state: appState,
  get selection() { return state.selection; },
  language: () => getLanguage(),
  version: () => (state.info?.version ?? VERSION),
  settings: () => state.settings,
  project,
  doc,
  getDoc: () => state.doc,
  setDoc,
  time,
  seek,
  select,
  live,
  liveChanged,
  commitLive,
  apply,
  finishMove,
  dropPayload,
  stock,
  get packs() { return packs; },
  dropFiles,
  toggleTrack,
  addTrack: () => addTrackCommand('visual'),
  renameTrack,
  renameMarker,
  setZoom,
  openInspector,
  contextMenu,
  onTime,
  onPlayState,
  run,
  commands,
  popups,
  notify,
  showError,
  recordSupport,
  fontOptions,
  splitClipAt(id, at) { seek(at); apply('op.split', (p) => { splitAt(p, at, [id]); }); },
  showStartPage,
  updateSettings,
  newProject,
  newFromTemplate,
  openSample,
  openMenubarMenu,
  shuffleBackground,
  renderAll,
  renderToolbarState,
  anchorBelow,
  ask,
  openDocWindow,
  closeDocFrames,
  railOpen,
  get recent() { return state.recent; },
  get recentDirs() { return state.recentDirs; },
  get preview() { return preview; },
  get timeline() { return timeline; },
  get ai() { return ai; },
};
engine.custom = () => state.settings.ffmpegPath;
ai = createAi(appApi, { captionsFromScript, renderInspector });
clipTools = createClipTools(appApi, {
  framePainter: (media, url) => ai.framePainter(media, url), clipSound, importBlob, replaceMedia,
  blade: () => state.blade, setBlade(on) { state.blade = on; root.querySelector('#timeline-host')?.classList.toggle('blade', on); if (on) notify('info', t('blade.hint')); renderToolbarState(); },
});
moreTools = createMoreTools(appApi, {
  framePainter: (media, url) => ai.framePainter(media, url), clipSound, importBlob, replaceSound, removeSilence,
  importPicture: async () => (await importMediaDialog('all')).find((m) => m.kind === 'image' || m.kind === 'video') ?? null,
}, clipTools);
packs = createPacks(appApi, {
  importBlob, saveBytes, addBlock: (block, at) => moreTools.addReadyBlock(block, at),
  render: frameThrottle(() => { if (state.settings.leftRail === 'packs' && !state.showStart) renderLibraryKeepFocus(); }),
});
Object.assign(commands, clipTools.commands, moreTools.commands);
Object.defineProperty(appState, 'blade', { get: () => Boolean(state.blade) });
// The start page reads app.state.recent / recentDirs (shared with UMLMaker's page).
Object.defineProperty(appState, 'recent', { get: () => state.recent });
Object.defineProperty(appState, 'recentDirs', { get: () => state.recentDirs });
Object.defineProperty(appState, 'textCategory', { get: () => state.textCategory ?? 'all' });
Object.defineProperty(appState, 'presetCategory', { get: () => state.presetCategory ?? null });
Object.defineProperty(appState, 'insTextCategory', { get: () => state.insTextCategory ?? null });

async function start() {
  renderShell();
  bindEvents();
  bindPopupActions();
  await popups.init();
  state.info = await native.appInfo().catch(() => null);
  state.instance = await native.instanceInfo().catch(() => ({ first: true, others: 0 }));
  if (state.settings.animationRandom) updateSettings({ animation: randomAnimation(state.settings.animation) }, { quiet: true });
  setInterval(tickStartBackground, 1000);
  document.title = `MyVideoEditor v${state.info?.version ?? VERSION}`;
  native.setBackendLanguage(state.settings.language);
  native.listFonts().then((fonts) => { state.fonts = fonts ?? []; }).catch(() => {});
  applySettings({});
  await loadBackground();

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
      else if (type === 'drop') {
        setDropActive(false);
        // Dropped on the timeline: the media go where they were dropped.
        const pos = event.payload.position;
        const scale = globalThis.devicePixelRatio || 1;
        const x = (pos?.x ?? -1) / scale;
        const y = (pos?.y ?? -1) / scale;
        const row = document.elementFromPoint(x, y)?.closest?.('#timeline-host [data-track]');
        const place = row && timeline ? { at: timeline.timeAtClient(x), trackId: row.dataset.track === 'new' ? null : row.dataset.track, select: true } : null;
        handleDroppedPaths(event.payload.paths ?? [], place);
      }
    });
    native.listen('fatal-error', (fatal) => {
      const detail = [`${t('error.location')}: ${fatal.location}`, `${t('error.thread')}: ${fatal.thread}`, fatal.log ? `${t('error.log')}: ${fatal.log}` : '', '', fatal.backtrace].join('\n');
      const error = new Error(fatal.message);
      error.stack = detail;
      showError('error.fatal', error, fatal.location);
    });
  }

  await restoreSession();
  trackMaximized();
  for (const path of await native.startupFiles().catch(() => [])) await openPath(path);
  if (!state.doc && !state.settings.showStartPage) newProject({ silent: true });
  state.showStart = !state.doc;
  renderAll();
  if (desktop) {
    await appWindow.show();
    await appWindow.setFocus();
    setTimeout(() => popups.prewarm('menu'), 400);
  }
  if (state.settings.showWelcome && currentScreen() === 'start' && !globalThis.__MYVIDEOEDITOR_NO_WELCOME && !new URLSearchParams(location.search).has('nowelcome')) setTimeout(openWelcome, 600);
}

/** The welcome popup (at start, over the start page): tutorial, a sample, or later. */
async function openWelcome() {
  updateSettings({ tutorialOffered: true }, { quiet: true });
  const result = await popups.open('welcome', {});
  if (result?.choice === 'tutorial') startTutorial();
  else if (result?.choice === 'sample') openSample(SAMPLE_PROJECTS[0].id);
}

// Test hook: the E2E suites drive the app through this (no effect on normal use).
window.__myvideoeditor = {
  state,
  t,
  commands,
  popups,
  run,
  library,
  menus: { MENUS, SUBMENUS, enabled: (id) => commandEnabled(id) },
  api: appApi,
  preview: () => preview,
  timeline: () => timeline,
  stock: () => stock,
  sharing: () => sharing,
  debug: () => ({ openMenu: state.openMenu, showStart: state.showStart, playing: state.playing, focus: document.activeElement?.outerHTML?.slice(0, 80) ?? null, pending: [...popups.pending.keys()] }),
  actions: {
    newProject, newFromTemplate, openSample, autoVideo, openPath, openText, saveDoc, select, apply, undo, redo, copySelected, paste, duplicate, deleteSelected, splitHere, dropPayload,
    importFiles, importPaths, importBlob, setClipField, inspectorAction, applyTransition, toggleEffect, applyTextStyle, setAspect, setZoom, fitTimeline, markerAdd, seek,
    exportVideo, saveSnapshot, captionsFromScript, importCaptions, exportCaptions, updateSettings, handleDroppedPaths, handleDroppedFiles, confirmExit, openRecent, showError,
    openMenubarMenu, contextMenu, toScreen, withProgress, showStartPage, startTutorial, openDocWindow, closeDocFrames, shuffleBackground, railOpen, openInspector, relinkMedia,
    freezeFrame, openTool, addTrackCommand, toggleTrack, deleteTrack, moveTrack, applyBrand, savePackage, openPackage,
  },
  domain: { TEMPLATES, SAMPLE_PROJECTS, buildTemplate, buildSample, templateById, exportProject, snapshot, cloneProject, makeClip, RAIL_IDS },
  tutorial: () => tutorial,
  ai: () => ai,
  screenChange: () => ({ running: screenChanging(), shown: shownScreen }),
};

start()
  .catch((error) => showError('error.unexpected', error, 'start'))
  .finally(() => {
    if (desktop) appWindow.show().then(() => appWindow.setFocus()).catch(() => {});
  });
