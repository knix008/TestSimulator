// What every tool tab shares: the base class (one element per tab, kept while other tabs show, so a
// conversion or a recording goes on), the controls, and the files a tool reads and writes.
import * as native from '../platform/native.js';
import { getLanguage, t } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../ui/dom.js';
import { engine, sourceOf } from '../convert/engine.js';
import { INPUT_EXTENSIONS, INPUTS, kindOf } from '../convert/formats.js';

export const e = escapeHtml;
export const named = (item) => item[getLanguage()] ?? item.en;
export const pad = (n, w = 2) => String(Math.floor(n)).padStart(w, '0');

/** 75.4 → "1:15" ("1:15.4" with tenths; hours when needed). */
export function clock(seconds, tenths = false) {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600);
  const rest = tenths ? (Math.floor((s % 60) * 10) / 10).toFixed(1).padStart(4, '0') : pad(s % 60);
  return `${h ? `${h}:` : ''}${h ? pad((s / 60) % 60) : Math.floor((s / 60) % 60)}:${rest}`;
}
/** "1:15.4", "75" or "0:01:15" → seconds (null when it is not a time). */
export function parseClock(text) {
  const parts = String(text).trim().split(':');
  if (!parts.length || parts.length > 3 || parts.some((p) => !/^\d+([.,]\d+)?$/.test(p))) return null;
  return parts.reduce((sum, p) => sum * 60 + Number(p.replace(',', '.')), 0);
}

// ───────────────────────── controls

export const btn = (act, glyph, label, { value, primary = false, danger = false, small = false, disabled = false, tip = label, only = false, active = false, cls = '' } = {}) => `<button type="button" class="button ${primary ? 'primary' : ''} ${danger ? 'danger' : ''} ${small ? 'small' : ''} ${only ? 'only-icon' : ''} ${active ? 'active' : ''} ${cls}" data-act="${act}" ${value === undefined ? '' : `data-value="${e(value)}"`} title="${e(tip)}" aria-label="${e(label)}" ${disabled ? 'disabled' : ''}>${icon(glyph)}${only ? '' : `<span>${e(label)}</span>`}</button>`;
export const row = (label, control, { glyph = '', cls = '' } = {}) => `<div class="tk-row ${cls}"><span class="tk-label">${glyph ? icon(glyph) : ''}<span>${e(label)}</span></span><span class="tk-control">${control}</span></div>`;
/** The icon of a select by the last part of its key (an option without one of its own shows it too). */
const SELECT_ICONS = {
  chapters: 'marker', drive: 'disc', pal: 'tv', target: 'disc', wide: 'aspectMenu', aspect: 'aspectMenu', ratio: 'aspectMenu', size: 'sameSize', height: 'sameSize', speed: 'speedClip', rate: 'speedClip', fps: 'fpsMenu',
  format: 'imageFormat', quality: 'quality', audioId: 'recordMic', micId: 'recordMic', videoId: 'recordCamera', cameraId: 'recordCamera', cameraPlace: 'pip', cameraShape: 'shapes', countdown: 'schedule', screen: 'recordScreen', width: 'lineWeight',
  vcodec: 'filmStrip', acodec: 'music', audioBitrate: 'quality', channels: 'volume', audioTrack: 'trackAudio', logoPlace: 'position', volume: 'volume', fit: 'fitContain', group: 'list', sort: 'sort', rotate: 'rotateCw', preset: 'eqSliders',
  bg: 'railBackgrounds', text: 'textStyle', sticker: 'stickers', shape: 'shapes', makeup: 'lipstick', method: 'magicWand', font: 'font',
};
export const select = (key, options, current, { disabled = false, glyph = SELECT_ICONS[key.split('.').pop()] ?? 'list' } = {}) => `<select data-opt="${key}" ${glyph ? `data-icon="${glyph}"` : ''} ${disabled ? 'disabled' : ''}>${options.map((o) => (o.group ? `<optgroup label="${e(o.group)}">${o.items.map(([v, l]) => `<option value="${e(v)}" ${String(v) === String(current) ? 'selected' : ''}>${e(l)}</option>`).join('')}</optgroup>` : `<option value="${e(o[0])}" ${String(o[0]) === String(current) ? 'selected' : ''}>${e(o[1])}</option>`)).join('')}</select>`;
export const toggle = (key, on, label = '', { disabled = false } = {}) => `<label class="switch-wrap" title="${e(label)}"><input type="checkbox" data-opt="${key}" ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''} aria-label="${e(label)}" /><span class="switch"></span></label>`;
export const slider = (key, value, min, max, { step = 1, unit = '' } = {}) => `<span class="tk-slider"><input type="range" data-opt="${key}" data-unit="${e(unit)}" min="${min}" max="${max}" step="${step}" value="${value}" /><output>${e(value)}${e(unit)}</output></span>`;
export const number = (key, value, { min = 0, max = 99999, step = 1, width = 72 } = {}) => `<input type="number" data-opt="${key}" min="${min}" max="${max}" step="${step}" value="${value ?? ''}" style="width:${width}px" />`;
export const text = (key, value, { placeholder = '', type = 'text' } = {}) => `<input type="${type}" data-opt="${key}" value="${e(value)}" placeholder="${e(placeholder)}" spellcheck="false" />`;
export const seg = (key, options, current) => `<span class="segmented" role="radiogroup">${options.map(([v, l, glyph]) => `<button type="button" class="segment ${String(v) === String(current) ? 'active' : ''}" role="radio" aria-checked="${String(v) === String(current)}" data-seg="${key}" data-value="${e(v)}" title="${e(l)}">${glyph ? icon(glyph) : ''}<span>${e(l)}</span></button>`).join('')}</span>`;
export const section = (title, glyph, body, { open = true, id = '' } = {}) => `<details class="tk-section" ${open ? 'open' : ''} ${id ? `data-section="${id}"` : ''}><summary>${icon(glyph)}<span>${e(title)}</span></summary><div class="tk-section-body">${body}</div></details>`;
export const emptyState = (glyph, title, hint, actions = '') => `<div class="tk-empty"><span class="tk-empty-icon">${icon(glyph)}</span><h2>${e(title)}</h2><p>${e(hint)}</p><div class="tk-empty-actions">${actions}</div></div>`;

// ───────────────────────── files

/** Shows the system's file dialog; answers sources ({ name, path | file, size }). */
export async function pickSources(app, kinds = ['video', 'audio', 'image'], { multiple = true, extensions = null } = {}) {
  const list = extensions ?? (kinds.length === 3 ? INPUT_EXTENSIONS : kinds.flatMap((k) => INPUTS[k]));
  if (app.desktop) {
    const name = extensions ? t('tools.files') : kinds.length === 1 ? t(`file.${kinds[0]}`) : t('file.media');
    const paths = await native.chooseFiles(app.settings().lastDirectory, [{ name, extensions: list }, ...(kinds.length > 1 && !extensions ? kinds.map((k) => ({ name: t(`file.${k}`), extensions: INPUTS[k] })) : [])], multiple);
    if (paths.length) app.updateSettings({ lastDirectory: paths[0].replace(/[\\/][^\\/]*$/, '') }, { quiet: true });
    return paths.map(sourceOf);
  }
  const files = await native.pickWithInput(extensions ? extensions.map((x) => `.${x}`).join(',') : `${kinds.map((k) => `${k}/*`).join(',')},${list.map((x) => `.${x}`).join(',')}`, multiple);
  return files.map(sourceOf);
}

export async function pickFolder(app, current = '') {
  const queue = globalThis.window?.__myvideoeditorFolderPicks;
  if (Array.isArray(queue) && queue.length) return queue.shift();
  const { openDialog } = await import('../platform/tauriapi.js');
  return (await openDialog({ directory: true, multiple: false, defaultPath: current || undefined })) ?? null;
}

const urls = new WeakMap();
/** A URL the page can show or play the source from. */
export async function urlOf(source) {
  if (source.file) { if (!urls.has(source)) urls.set(source, URL.createObjectURL(source.file)); return urls.get(source); }
  await native.allowMedia([source.path]);
  return native.mediaUrl(source.path);
}
export function dropUrl(source) { const url = urls.get(source); if (url) { URL.revokeObjectURL(url); urls.delete(source); } }
export const blobOf = (source) => engine.blobOf(source);

export async function loadImage(source) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = typeof source === 'string' ? source : await urlOf(source);
  try { await image.decode(); return image; } catch {
    if (typeof source === 'string') throw new Error(t('engine.unreadable', { name: '' }));
    // A picture the browser cannot show (HEIC, TIFF, PSD …): FFmpeg makes a PNG of it.
    const result = await engine.run({ inputs: [source], target: { ext: 'png' }, type: 'image/png', build: ({ inputs, output }) => [['-i', inputs[0], '-frames:v', '1', '-update', '1', output]] });
    const png = new Image();
    png.src = URL.createObjectURL(await engine.blob(result, 'image/png'));
    await png.decode();
    return png;
  }
}

/** The folder results go to: the user's own choice, else the app's folder in Videos / Music / Pictures. */
export const resultFolder = (app, kind) => (app.settings().resultFolder ? Promise.resolve(app.settings().resultFolder) : native.invoke('media_folder', { kind }));

/** Where a result is written on the desktop (a name not used yet); null in the browser. */
export async function resultPath(app, name, kind) {
  if (!app.desktop) return null;
  return native.invoke('free_path', { dir: await resultFolder(app, kind), name });
}

/** Saves a blob: into the results folder (desktop; answers its path) or as a download (browser; answers its name). */
export async function saveResult(app, blob, name, kind = kindOf(name) ?? 'video') {
  const path = await resultPath(app, name, kind);
  if (path) { await native.writeBinaryFile(path, new Uint8Array(await blob.arrayBuffer())); await native.allowMedia([path]); return path; }
  download(blob, name);
  return name;
}

export function download(blob, name) {
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(link);
  if (!globalThis.__myvideoeditorNoDownloads) link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

export const stem = (name) => String(name).replace(/\.[^.]+$/, '');
export const stamp = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`; };

/** Puts results into the video editor: a new tab's media (or the video open last). */
export async function sendToEditor(app, sources) {
  const paths = sources.filter((s) => s.path).map((s) => s.path);
  const files = sources.filter((s) => !s.path).map((s) => (s.file instanceof File ? s.file : new File([s.file], s.name, { type: s.file.type })));
  await app.editorTab();
  if (paths.length) await app.importPaths(paths, { place: { at: null } });
  if (files.length) await app.importFiles(files, { place: { at: null } });
}

/** The first use of the WebAssembly engine downloads it: asks once, then shows how far it is. */
export async function readyEngine(app, report) {
  const info = await engine.info();
  if (!info.ready) {
    const choice = await app.ask({ icon: 'download', title: t('engine.getTitle'), message: t(app.desktop ? 'engine.getDesktop' : 'engine.getWeb'), buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'get', label: t('engine.get'), icon: 'download', primary: true }] });
    if (choice !== 'get') return null;
  }
  return engine.ensure((done, total) => report?.(done / total));
}

// ───────────────────────── the base of a tool

export class Tool {
  constructor(app, host, params = {}) {
    this.app = app;
    this.host = host;
    this.params = params;
    this.stops = [];
    host.addEventListener('click', (event) => {
      const seg = event.target.closest('[data-seg]');
      if (seg) { event.stopPropagation(); this.option(seg.dataset.seg, seg.dataset.value, seg); return; }
      const act = event.target.closest('[data-act]');
      if (act && !act.disabled) { event.stopPropagation(); this.run(act.dataset.act, act.dataset.value, act, event); }
    });
    host.addEventListener('input', (event) => {
      const el = event.target.closest('[data-opt]');
      if (!el || el.type !== 'range') return;
      event.stopPropagation();
      const out = el.parentElement.querySelector('output');
      if (out) out.textContent = `${el.value}${el.dataset.unit ?? ''}`;
      this.option(el.dataset.opt, Number(el.value), el, true);
    });
    host.addEventListener('change', (event) => {
      const el = event.target.closest('[data-opt]');
      if (!el) return;
      event.stopPropagation();
      this.option(el.dataset.opt, el.type === 'checkbox' ? el.checked : el.type === 'range' || el.type === 'number' ? Number(el.value) : el.value, el, false);
    });
  }

  async run(act, value, element, event) {
    const name = `on_${act}`;
    if (!this[name]) return;
    try { await this[name](value, element, event); } catch (error) { if (error?.name !== 'AbortError') this.app.showError('error.command', error, this.title()); else this.app.notify('info', t('engine.stopped')); }
  }

  title() { return t(`tool.${this.id}`); }
  option() {}
  render() {}
  drop() {}
  key() { return false; }
  get busy() { return false; }
  /** Redraws without losing the scroll places and the open sections. */
  fill(html) {
    const places = [...this.host.querySelectorAll('[data-scroll]')].map((el) => [el.dataset.scroll, el.scrollTop]);
    const folds = new Map([...this.host.querySelectorAll('details[data-section]')].map((el) => [el.dataset.section, el.open]));
    this.host.innerHTML = html;
    for (const [key, top] of places) { const el = this.host.querySelector(`[data-scroll="${key}"]`); if (el) el.scrollTop = top; }
    for (const el of this.host.querySelectorAll('details[data-section]')) if (folds.has(el.dataset.section)) el.open = folds.get(el.dataset.section);
  }
  $(selector) { return this.host.querySelector(selector); }
  frame({ actions = '', stage = '', side = '', foot = '' }) {
    this.fill(`<header class="tk-head">${icon(TOOL_ICONS[this.id])}<h1>${e(this.title())}</h1><span class="grow"></span>${actions}</header>
      <div class="tk-main ${side ? '' : 'wide'}"><section class="tk-stage">${stage}</section>${side ? `<aside class="tk-side" data-scroll="side">${side}</aside>` : ''}</div>${foot ? `<footer class="tk-foot">${foot}</footer>` : ''}`);
  }
  destroy() { for (const stop of this.stops) stop(); this.stops = []; }
}

export const TOOL_ICONS = { converter: 'toolConverter', recorder: 'toolRecorder', photo: 'toolPhoto', capture: 'toolCapture', player: 'toolPlayer', burner: 'toolBurner', pdf: 'toolPdf', gallery: 'toolGallery' };
