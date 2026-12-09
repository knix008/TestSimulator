// Files of the main window: new designs (templates, samples, a starting frame), opening (.mapd,
// .mapdt, .fig, SVG, pictures), saving, importing into the open design, exporting (pictures, SVG,
// PDF, the layers' export settings, design tokens, code), printing, recent files, libraries,
// auto-save and files dropped on the window.
import { activeTab, app, desktop, docName, measure, notify, popups, selNodes, showError, state, t } from './core.js';
import * as native from './platform/native.js';
import { DesignDocument } from './editor/document.js';
import { parse, serialize } from './design/format.js';
import { createDocument, createNode, clone, solid } from './design/model.js';
import { importDesignFile, isDesignArchive, imageInfo } from './design/import-fig.js';
import { resolvePage } from './design/resolve.js';
import { layerSvg, visualBox } from './design/render.js';
import { unionBoxes } from './design/geometry.js';
import { topFrames } from './design/prototype.js';
import { exportTokens } from './design/variables.js';
import { cssCode, htmlFor, exportables } from './design/inspect.js';
import { publishLibrary, enableLibrary, disableLibrary } from './design/components.js';
import { buildTemplate } from './domain/templates.js';
import { buildSample, SAMPLE_PROJECTS } from './domain/samples.js';
import { addRecent, loadRecent, loadRecentDirs, removeRecent, storeRecent, storeRecentDirs } from './domain/recent.js';
import { loadLibraries, storeLibraries, rememberLibrary, forgetLibrary } from './domain/libraries.js';
import { baseName, directoryOf, extensionOf, fileSafe, stripExtension, isImageFileName, isSvgFileName, isTemplateFileName } from './domain/paths.js';
import { bytesToBase64, pdfFromJpegs, zip } from './export/files.js';
import { encodeBmp, encodeTiff, imageFormat, rasterSize } from './export/image-encode.js';
import * as ops from './editor/ops.js';

const lang = () => state.settings.language;
const pick = (pair) => (lang() === 'ko' ? pair[0] : pair[1]);
const textEncoder = new TextEncoder();
const base64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

// ───────────────────────── designs in tabs

function untitledName() {
  state.untitled += 1;
  return `${t('file.untitled')}${state.untitled > 1 ? ` ${state.untitled}` : ''}`;
}

/** Opens a document object in a new tab (or replaces an empty untouched one). */
export function openDocument(doc, { path = null, name = null, handle = null, template = false, unsaved = false } = {}) {
  const tab = new DesignDocument(doc, { path, name: name ?? doc.name, handle, template, measure });
  tab.settle();
  // A sample or template copy starts unsaved (marked before the first draw, so the status bar says so).
  if (!template && !path) tab.saved = unsaved ? null : tab.state();
  // An untouched blank tab is replaced.
  const blank = activeTab();
  if (blank && !blank.path && !blank.dirty && blank.doc.pages.length === 1 && !blank.doc.pages[0].children.length && state.docs.length === 1) state.docs = [];
  state.docs.push(tab);
  app.activate(tab.id);
  return tab;
}

export function newDesign(templateId = 'blank') {
  const doc = buildTemplate(templateId, { language: lang() });
  if (templateId === 'blank') doc.name = untitledName();
  const tab = openDocument(doc, { name: doc.name, unsaved: templateId !== 'blank' });
  return tab;
}

/** File › New: the new-file popup (name and a starting frame size). */
export async function newDesignAsk() {
  const result = await popups.open('newfile', {});
  if (!result) return null;
  const doc = createDocument(result.name?.trim() || untitledName(), { page: t('page.default', { n: 1 }) });
  if (result.frame) {
    const [name, w, h] = result.frame;
    doc.pages[0].children.push(createNode('FRAME', { name, x: 0, y: 0, width: w, height: h, fills: [solid('#FFFFFF')] }));
  }
  const tab = openDocument(doc, { name: doc.name, unsaved: true });
  if (result.frame) requestAnimationFrame(() => state.view?.fitPage());
  return tab;
}

export function openTemplate(id) {
  const doc = buildTemplate(id, { language: lang() });
  const tab = openDocument(doc, { name: doc.name, unsaved: true });
  return tab;
}

export function openSample(id = SAMPLE_PROJECTS[0]?.id) {
  const sample = SAMPLE_PROJECTS.find((s) => s.id === id);
  const doc = buildSample(id, lang());
  const tab = openDocument(doc, { name: sample ? pick([sample.ko[0], sample.en[0]]) : doc.name, unsaved: true });
  return tab;
}

// ───────────────────────── recent

export function rememberRecent(entry) {
  // Re-read first: another window of the program may have added files since.
  state.recent = addRecent(loadRecent(globalThis.localStorage), entry);
  storeRecent(globalThis.localStorage, state.recent);
  if (entry.path && !entry.web) rememberDirectory(directoryOf(entry.path));
}

export function rememberDirectory(dir) {
  if (!dir) return;
  state.recentDirs = addRecent(loadRecentDirs(globalThis.localStorage), { path: dir });
  storeRecentDirs(globalThis.localStorage, state.recentDirs);
  app.updateSettings({ lastDirectory: dir }, { quiet: true });
}

export function forgetRecent(path) {
  state.recent = removeRecent(state.recent, path);
  storeRecent(globalThis.localStorage, state.recent);
}

// ───────────────────────── reading files

/** A document from a file's name and content (text or bytes): .mapd/.mapdt, .fig, SVG, pictures. */
export async function documentFrom(name, content, { onProgress = null } = {}) {
  const lower = name.toLowerCase();
  const bytes = content instanceof Uint8Array ? content : null;
  if (lower.endsWith('.fig') || (bytes && isDesignArchive(bytes))) {
    const data = bytes ?? textEncoder.encode(content);
    const { doc, warnings } = await importDesignFile(data, { name: stripExtension(baseName(name)), onProgress });
    if (warnings.length) notify('info', t('notice.importWarnings', { count: warnings.length }));
    return { doc, imported: true };
  }
  if (isSvgFileName(lower)) {
    const text = bytes ? new TextDecoder().decode(bytes) : content;
    const doc = createDocument(stripExtension(baseName(name)), { page: t('page.default', { n: 1 }) });
    const { importSvg } = await import('./design/svgimport.js');
    const node = importSvg(text, { name: stripExtension(baseName(name)) });
    doc.pages[0].children.push(node);
    return { doc, imported: true };
  }
  if (isImageFileName(lower)) {
    const data = bytes ?? textEncoder.encode(content);
    const doc = createDocument(stripExtension(baseName(name)), { page: t('page.default', { n: 1 }) });
    const info = imageInfo(data);
    const id = `img${Date.now().toString(36)}`;
    doc.images[id] = { src: `data:${info.mime};base64,${bytesToBase64(data)}`, width: info.width || 400, height: info.height || 300 };
    doc.pages[0].children.push(createNode('RECTANGLE', { name: stripExtension(baseName(name)), width: info.width || 400, height: info.height || 300, fills: [{ type: 'image', imageId: id, scaleMode: 'fill', opacity: 1, visible: true, scale: 1, rotation: 0, filters: {} }] }));
    return { doc, imported: true };
  }
  const text = bytes ? new TextDecoder().decode(bytes) : content;
  return { doc: parse(text), imported: false, template: isTemplateFileName(lower) };
}

const needsBytes = (path) => /\.(fig|png|jpe?g|gif|webp|bmp|avif|ico)$/i.test(path);

async function readPath(path) {
  if (needsBytes(path)) return base64ToBytes(await native.readBase64File(path, 'open'));
  return native.readTextFile(path, 'open');
}

/** Opens a file from disk (desktop). */
export async function openPath(path, { quiet = false } = {}) {
  const already = state.docs.find((tab) => tab.path === path);
  if (already) { app.activate(already.id); return already; }
  try {
    const big = /\.fig$/i.test(path);
    const run = async (progress) => {
      const content = await readPath(path);
      return documentFrom(baseName(path), content, { onProgress: progress });
    };
    const { doc, imported, template } = big ? await withProgress('progress.importing', baseName(path), run) : await run(null);
    const tab = openDocument(doc, { path: imported || template ? null : path, name: imported ? doc.name : stripExtension(baseName(path)), template });
    if (imported || template) tab.saved = null;
    rememberRecent({ path, name: baseName(path) });
    if (!quiet) notify('info', t('notice.opened', { name: baseName(path) }));
    return tab;
  } catch (error) {
    forgetRecentIfMissing(path, error);
    showError('error.open', error, path);
    return null;
  }
}

function forgetRecentIfMissing(path, error) {
  if (/not found|no such file|os error 2|cannot find/i.test(String(error?.message ?? error))) forgetRecent(path);
}

/** Opens files picked in the browser ({ name, content, handle }). */
export async function openContent(name, content, handle = null) {
  try {
    const big = /\.fig$/i.test(name);
    const run = (progress) => documentFrom(name, content, { onProgress: progress });
    const { doc, imported, template } = big ? await withProgress('progress.importing', name, run) : await run(null);
    const tab = openDocument(doc, { name: imported ? doc.name : stripExtension(name), handle: imported ? null : handle, template });
    if (imported || template) tab.saved = null;
    if (handle && !imported) { const key = `${Date.now()}`; await native.storeWebHandle(key, handle); rememberRecent({ path: name, name, web: true, key }); }
    notify('info', t('notice.opened', { name }));
    return tab;
  } catch (error) {
    showError('error.open', error, name);
    return null;
  }
}

/** File › Open. */
export async function openWithDialog(directory = null) {
  if (desktop) {
    const paths = await native.chooseDesignsToOpen(directory ?? state.settings.lastDirectory);
    for (const path of paths) await openPath(path);
    return;
  }
  const files = await native.pickDesignFilesWeb();
  for (const file of files) await openContent(file.name, file.content, file.handle);
}

/** File › Import a .fig design file. */
export async function importDesignDialog() {
  if (desktop) {
    const paths = await native.chooseFiles(state.settings.lastDirectory, [{ name: 'Design files (*.fig)', extensions: ['fig'] }]);
    for (const path of paths) await openPath(path);
    return;
  }
  const files = await native.pickWithInput('.fig', true);
  for (const file of files) await openContent(file.name, new Uint8Array(await file.arrayBuffer()));
}

/** Opens a recent entry (a path, or a web file handle). */
export async function openRecent(path) {
  const entry = state.recent.find((r) => r.path === path);
  if (entry?.web) {
    const handle = entry.key ? await native.loadWebHandle(entry.key) : null;
    if (!handle) { notify('error', t('recent.webGone')); forgetRecent(path); return null; }
    try {
      if ((await handle.queryPermission?.({ mode: 'read' })) !== 'granted') await handle.requestPermission?.({ mode: 'read' });
      const file = await handle.getFile();
      const content = /\.fig$/i.test(file.name) ? new Uint8Array(await file.arrayBuffer()) : await file.text();
      return openContent(file.name, content, handle);
    } catch (error) { showError('error.open', error, path); return null; }
  }
  return openPath(path);
}

// ───────────────────────── saving

/** Saves a tab (Save as when it has no file yet or for templates). Returns true when saved. */
export async function saveDoc(tab = activeTab(), { saveAs = false } = {}) {
  if (!tab) return false;
  try {
    const name = `${fileSafe(docName(tab))}.mapd`;
    const text = tab.text();
    if (desktop) {
      let path = tab.path;
      if (!path || saveAs || tab.template) {
        path = await native.chooseSavePath(`${state.settings.lastDirectory ? `${state.settings.lastDirectory}/` : ''}${name}`, ['mapd']);
        if (!path) return false;
        if (!/\.mapd$/i.test(path)) path += '.mapd';
      }
      await native.writeTextFile(path, text, 'save');
      tab.template = false;
      tab.markSaved(path);
      tab.name = stripExtension(baseName(path));
      rememberRecent({ path, name: baseName(path) });
    } else {
      const saved = await native.saveFileWeb(text, { name, handle: tab.handle, saveAs: saveAs || tab.template, mime: 'application/json' });
      if (!saved) return false;
      tab.handle = saved.handle;
      tab.name = stripExtension(saved.name);
      tab.template = false;
      tab.markSaved(null);
      if (saved.handle) { const key = `${Date.now()}`; await native.storeWebHandle(key, saved.handle); rememberRecent({ path: saved.name, name: saved.name, web: true, key }); }
    }
    notify('info', t('notice.saved', { name: docName(tab) }));
    app.afterChange?.();
    return true;
  } catch (error) {
    showError('error.save', error, docName(tab));
    return false;
  }
}

export async function saveAll() {
  for (const tab of state.docs.filter((d) => d.dirty)) if (!(await saveDoc(tab))) return false;
  return true;
}

/** Saves the design as a template (.mapdt). */
export async function saveTemplate() {
  const tab = activeTab();
  if (!tab) return;
  await saveExport(`${fileSafe(docName(tab))}.mapdt`, 'mapdt', serialize(tab.doc, { template: true }));
}

// ───────────────────────── writing exports

const MIMES = { mapdt: 'application/json', json: 'application/json', css: 'text/css', html: 'text/html', svg: 'image/svg+xml', pdf: 'application/pdf', zip: 'application/zip', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp', tiff: 'image/tiff' };

/** Writes an export (text, bytes or a Blob), asking where. Returns true when written. */
export async function saveExport(name, type, content) {
  try {
    if (desktop) {
      const path = await native.chooseSavePath(`${state.settings.lastDirectory ? `${state.settings.lastDirectory}/` : ''}${name}`, [type]);
      if (!path) return false;
      if (typeof content === 'string') await native.writeTextFile(path, content, 'export');
      else {
        const bytes = content instanceof Blob ? new Uint8Array(await content.arrayBuffer()) : content;
        await native.writeBase64File(path, bytesToBase64(bytes), 'export');
      }
      rememberDirectory(directoryOf(path));
      notify('info', t('notice.exported', { name: baseName(path) }));
      return true;
    }
    const blob = content instanceof Blob ? content : new Blob([content], { type: MIMES[type] ?? 'application/octet-stream' });
    const saved = await native.saveFileWeb(blob, { name, handle: null, saveAs: true, mime: MIMES[type] ?? 'application/octet-stream' });
    if (saved) notify('info', t('notice.exported', { name: saved.name }));
    return Boolean(saved);
  } catch (error) {
    showError('error.export', error, name);
    return false;
  }
}

// ───────────────────────── pictures of layers

/** Resolved layers of a page (the current one by default). */
function resolvedPage(tab, page = tab.page) {
  if (page.id === tab.page.id && state.view?.resolved?.length) return state.view.resolved;
  return resolvePage(tab.doc, page, { measure });
}

/** SVG of a set of resolved layers (in page coordinates): { svg, width, height, box }. */
export function svgOf(nodes, { background = null, padding = 0 } = {}) {
  const tab = activeTab();
  if (!nodes.length) return null;
  if (nodes.length === 1 && !background && !padding) return layerSvg(tab.doc, nodes[0], { measure });
  const box = unionBoxes(nodes.map(visualBox));
  const parts = nodes.map((n) => layerSvg(tab.doc, n, { measure }));
  const pad = padding;
  const width = Math.ceil(box.width + pad * 2);
  const height = Math.ceil(box.height + pad * 2);
  const inner = parts.map((p, i) => {
    const vb = visualBox(nodes[i]);
    const body = p.svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    return `<g transform="translate(${(vb.x - box.x + pad).toFixed(2)} ${(vb.y - box.y + pad).toFixed(2)})">${body}</g>`;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${background ? `<rect width="100%" height="100%" fill="${background}"/>` : ''}${inner}</svg>`;
  return { svg, width, height, box };
}

/** Draws an SVG into a canvas at a scale. */
export async function svgToCanvas(svg, width, height, scale = 1, background = null) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error(t('error.render'))); img.src = url; });
    const size = rasterSize(width, height, scale);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const c = canvas.getContext('2d');
    if (background) { c.fillStyle = background; c.fillRect(0, 0, canvas.width, canvas.height); }
    c.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
}

/** The bytes of a picture of an SVG in a format (png, jpeg, webp, bmp, tiff, svg). */
export async function imageBytes(svgInfo, formatId, { scale = 1, quality = 92, transparent = true, background = '#FFFFFF' } = {}) {
  const format = imageFormat(formatId);
  if (format.encoder === 'svg') return textEncoder.encode(svgInfo.svg);
  const canvas = await svgToCanvas(svgInfo.svg, svgInfo.width, svgInfo.height, scale, transparent && format.alpha ? null : background);
  if (format.encoder === 'bmp' || format.encoder === 'tiff') {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    return format.encoder === 'bmp' ? encodeBmp(data, canvas.width, canvas.height) : encodeTiff(data, canvas.width, canvas.height);
  }
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, format.mime, format.quality ? quality / 100 : undefined));
  if (!blob) throw new Error(t('error.render'));
  return new Uint8Array(await blob.arrayBuffer());
}

const IMAGE_CHOICE_KEY = 'myappdesigner.imageExport';

/** File › Export picture: the selection, the frame it is in, or the whole page. */
export async function exportImage() {
  const tab = activeTab();
  if (!tab) return;
  const roots = resolvedPage(tab);
  const sel = selNodes();
  const top = (n) => { let x = n; while (x?._parent) x = x._parent; return x; };
  const frames = [...new Set(sel.map(top))].filter(Boolean);
  const areas = [...(sel.length ? ['selection'] : []), ...(frames.length ? ['frame'] : []), 'page'];
  const nodesFor = (area) => (area === 'selection' ? sel : area === 'frame' ? frames : roots.filter((n) => n.visible !== false));
  const sizes = Object.fromEntries(areas.map((a) => { const box = unionBoxes(nodesFor(a).map(visualBox)); return [a, { width: box?.width ?? 0, height: box?.height ?? 0 }]; }));
  let last = null;
  try { last = JSON.parse(globalThis.localStorage?.getItem(IMAGE_CHOICE_KEY) ?? 'null'); } catch { last = null; }
  const choice = await popups.open('image', { areas, sizes, last });
  if (!choice) return;
  try { globalThis.localStorage?.setItem(IMAGE_CHOICE_KEY, JSON.stringify(choice)); } catch { /* private mode */ }
  const nodes = nodesFor(choice.area);
  if (!nodes.length) { notify('info', t('notice.nothingToExport')); return; }
  const info = svgOf(nodes, { background: choice.area === 'page' && !choice.transparent ? tab.page.background : null });
  const format = imageFormat(choice.format);
  const bytes = await imageBytes(info, choice.format, { scale: choice.scale, quality: choice.quality, transparent: choice.transparent, background: tab.page.background ?? '#FFFFFF' });
  const label = choice.area === 'selection' && sel.length === 1 ? sel[0].name : choice.area === 'frame' && frames.length === 1 ? frames[0].name : tab.page.name;
  await saveExport(`${fileSafe(label)}.${format.ext}`, format.ext === 'jpg' ? 'jpg' : format.ext, bytes);
}

/** File › Export SVG of the selection (or the page). */
export async function exportSvg() {
  const tab = activeTab();
  if (!tab) return;
  const nodes = selNodes().length ? selNodes() : resolvedPage(tab).filter((n) => n.visible !== false);
  if (!nodes.length) { notify('info', t('notice.nothingToExport')); return; }
  const info = svgOf(nodes);
  await saveExport(`${fileSafe(nodes.length === 1 ? nodes[0].name : tab.page.name)}.svg`, 'svg', info.svg);
}

/** File › Export PDF: every top-level frame of every page, one PDF page each at its own size. */
export async function exportPdf() {
  const tab = activeTab();
  if (!tab) return;
  await withProgress('progress.pdf', docName(tab), async (progress) => {
    const pages = [];
    const items = [];
    for (const page of tab.doc.pages) {
      const roots = resolvedPage(tab, page);
      const frames = roots.filter((n) => n.visible !== false && ['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION'].includes(n.type));
      for (const f of frames.length ? frames : roots.length ? [null] : []) items.push({ page, nodes: f ? [f] : roots });
    }
    for (let i = 0; i < items.length; i++) {
      const { page, nodes } = items[i];
      const info = svgOf(nodes, { background: nodes.length > 1 ? page.background : null });
      const canvas = await svgToCanvas(info.svg, info.width, info.height, 2, '#FFFFFF');
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height, pageWidth: info.width * 0.75, pageHeight: info.height * 0.75 });
      progress((i + 1) / items.length);
    }
    if (!pages.length) { notify('info', t('notice.nothingToExport')); return; }
    await saveExport(`${fileSafe(docName(tab))}.pdf`, 'pdf', pdfFromJpegs(pages, { title: docName(tab) }));
  });
}

/** Design panel › Export: the selected layer's export settings (several sizes / formats), one file or a ZIP. */
export async function exportLayers() {
  const tab = activeTab();
  const sel = selNodes();
  const list = sel.flatMap((n) => (n.exports ?? []).map((e) => ({ node: n, e })));
  if (!list.length) { notify('info', t('notice.nothingToExport')); return; }
  const files = [];
  for (const { node, e } of list) {
    const info = svgOf([node]);
    const format = e.format === 'jpg' ? 'jpeg' : e.format;
    if (format === 'pdf') {
      const canvas = await svgToCanvas(info.svg, info.width, info.height, e.scale ?? 1, '#FFFFFF');
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
      files.push({ name: `${fileSafe(node.name)}${e.suffix ?? ''}.pdf`, data: pdfFromJpegs([{ jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height, pageWidth: info.width * 0.75, pageHeight: info.height * 0.75 }], { title: node.name }) });
      continue;
    }
    const bytes = await imageBytes(info, format, { scale: e.scale ?? 1, quality: 92, transparent: true });
    files.push({ name: `${fileSafe(node.name)}${e.suffix ?? ''}.${imageFormat(format).ext}`, data: bytes });
  }
  if (files.length === 1) { await saveExport(files[0].name, extensionOf(files[0].name), files[0].data); return; }
  await saveExport(`${fileSafe(sel.length === 1 ? sel[0].name : docName(tab))}.zip`, 'zip', zip(files));
}

/** File › Export all frames: every exportable layer (with export settings) of the design, or every top frame as PNG, in a ZIP. */
export async function exportAllFrames() {
  const tab = activeTab();
  if (!tab) return;
  await withProgress('progress.exporting', docName(tab), async (progress) => {
    const files = [];
    const pages = tab.doc.pages;
    for (let p = 0; p < pages.length; p++) {
      const roots = resolvedPage(tab, pages[p]);
      const withSettings = roots.flatMap((r) => exportables(r));
      const targets = withSettings.length ? withSettings.flatMap((n) => n.exports.map((e) => ({ n, e }))) : topFrames({ children: roots }).map((n) => ({ n, e: { format: 'png', scale: 2, suffix: '' } }));
      for (const { n, e } of targets) {
        const format = e.format === 'jpg' ? 'jpeg' : e.format === 'pdf' ? 'png' : e.format;
        const bytes = await imageBytes(svgOf([n]), format, { scale: e.scale ?? 1 });
        files.push({ name: `${fileSafe(pages[p].name)}/${fileSafe(n.name)}${e.suffix ?? ''}.${imageFormat(format).ext}`, data: bytes });
      }
      progress((p + 1) / pages.length);
    }
    if (!files.length) { notify('info', t('notice.nothingToExport')); return; }
    await saveExport(`${fileSafe(docName(tab))}.zip`, 'zip', zip(files));
  });
}

/** Variables › Export: design tokens as JSON. */
export async function exportTokensFile() {
  const tab = activeTab();
  if (!tab) return;
  await saveExport(`${fileSafe(docName(tab))}.tokens.json`, 'json', JSON.stringify(exportTokens(tab.doc), null, 2));
}

/** File › Export code: CSS and HTML of the selection (or the frames of the page). */
export async function exportCode(kind = 'css') {
  const tab = activeTab();
  if (!tab) return;
  const nodes = selNodes().length ? selNodes() : resolvedPage(tab).filter((n) => n.visible !== false);
  if (!nodes.length) { notify('info', t('notice.nothingToExport')); return; }
  if (kind === 'css') {
    await saveExport(`${fileSafe(docName(tab))}.css`, 'css', nodes.map((n) => cssCode(n)).join('\n\n'));
    return;
  }
  const html = `<!DOCTYPE html>\n<html lang="${lang()}">\n<head>\n<meta charset="utf-8">\n<title>${docName(tab).replace(/</g, '&lt;')}</title>\n<style>body{margin:0;background:${tab.page.background ?? '#F5F5F5'};font-family:Inter,system-ui,sans-serif}</style>\n</head>\n<body>\n${nodes.map((n) => htmlFor(n)).join('\n')}\n</body>\n</html>\n`;
  await saveExport(`${fileSafe(docName(tab))}.html`, 'html', html);
}

// ───────────────────────── importing into the open design

/** File › Place pictures: pictures as image-filled rectangles in the view's middle. */
export async function importImages() {
  const images = await chooseImages({ multiple: true });
  if (images?.length) await ops.placeImages(images);
}

/** Picks pictures: [{ src (data URL), name, width, height }]. */
export async function chooseImages({ multiple = true } = {}) {
  const out = [];
  if (desktop) {
    const paths = await native.chooseFiles(state.settings.lastDirectory, [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico'] }], multiple);
    for (const path of paths) {
      const bytes = base64ToBytes(await native.readBase64File(path, 'open'));
      const info = imageInfo(bytes);
      out.push({ src: `data:${info.mime};base64,${bytesToBase64(bytes)}`, name: stripExtension(baseName(path)), width: info.width, height: info.height });
    }
    return out;
  }
  const files = await native.pickWithInput('image/*', multiple);
  for (const file of files) out.push(await pictureFromFile(file));
  return out;
}

export async function pictureFromFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = imageInfo(bytes);
  return { src: `data:${info.mime !== 'application/octet-stream' ? info.mime : file.type};base64,${bytesToBase64(bytes)}`, name: stripExtension(file.name), width: info.width, height: info.height };
}

/** File › Import SVG into the open design. */
export async function importSvgFile() {
  if (desktop) {
    const paths = await native.chooseFiles(state.settings.lastDirectory, [{ name: 'SVG (*.svg)', extensions: ['svg'] }]);
    for (const path of paths) ops.placeSvg(await native.readTextFile(path, 'open'), stripExtension(baseName(path)));
    return;
  }
  const files = await native.pickWithInput('.svg,image/svg+xml', true);
  for (const file of files) ops.placeSvg(await file.text(), stripExtension(file.name));
}

/** Files dropped on the window: designs open, pictures and SVG are placed into the open design. */
export async function handleDroppedFiles(files, point = null) {
  const pictures = [];
  for (const file of files) {
    const name = file.name;
    if (/\.(mapd|mapdt|fig)$/i.test(name) || (!activeTab() && (isSvgFileName(name) || isImageFileName(name)))) {
      const content = /\.fig$/i.test(name) || isImageFileName(name) ? new Uint8Array(await file.arrayBuffer()) : await file.text();
      await openContent(name, content, null);
    } else if (isSvgFileName(name)) ops.placeSvg(await file.text(), stripExtension(name), point);
    else if (isImageFileName(name) || file.type.startsWith('image/')) pictures.push(await pictureFromFile(file));
  }
  if (pictures.length) await ops.placeImages(pictures, point);
}

/** Paths dropped on the desktop window. */
export async function handleDroppedPaths(paths, point = null) {
  const pictures = [];
  for (const path of paths) {
    if (/\.(mapd|mapdt|fig)$/i.test(path) || !activeTab()) await openPath(path);
    else if (isSvgFileName(path)) ops.placeSvg(await native.readTextFile(path, 'open'), stripExtension(baseName(path)), point);
    else if (isImageFileName(path)) {
      const bytes = base64ToBytes(await native.readBase64File(path, 'open'));
      const info = imageInfo(bytes);
      pictures.push({ src: `data:${info.mime};base64,${bytesToBase64(bytes)}`, name: stripExtension(baseName(path)), width: info.width, height: info.height });
    }
  }
  if (pictures.length) await ops.placeImages(pictures, point);
}

// ───────────────────────── printing

/** The print popup asks for the pictures: one per top-level frame of every page. */
export function printItems() {
  const tab = activeTab();
  if (!tab) return [];
  const items = [];
  for (const page of tab.doc.pages) {
    const roots = resolvedPage(tab, page);
    const frames = roots.filter((n) => n.visible !== false && ['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION'].includes(n.type));
    const groups = frames.length ? frames.map((f) => [f]) : roots.length ? [roots] : [];
    for (const nodes of groups) {
      const info = svgOf(nodes);
      items.push({ name: nodes.length === 1 ? nodes[0].name : page.name, pageId: page.id, pageName: page.name, svg: info.svg, box: { x: 0, y: 0, w: info.width, h: info.height }, background: page.background });
    }
  }
  return items;
}

export function openPrint() {
  const tab = activeTab();
  if (!tab) return;
  popups.open('print', { title: docName(tab), pageId: tab.page.id });
}

// ───────────────────────── libraries

export function openLibraries() {
  const tab = activeTab();
  popups.open('libraries', { name: tab ? docName(tab) : '', enabled: (tab?.doc.libraries ?? []).map((l) => l.id) });
}

export function postLibraries() {
  const tab = activeTab();
  popups.post('libraries', { type: 'libraries-changed', enabled: (tab?.doc.libraries ?? []).map((l) => l.id) });
}

export function publishCurrentLibrary() {
  const tab = activeTab();
  if (!tab) return;
  const library = publishLibrary(tab.doc);
  library.name = docName(tab);
  storeLibraries(globalThis.localStorage, rememberLibrary(loadLibraries(globalThis.localStorage), library));
  notify('info', t('notice.libraryPublished', { name: library.name, count: library.components?.length ?? 0 }));
  postLibraries();
}

export function toggleLibrary(id, on) {
  const library = loadLibraries(globalThis.localStorage).find((l) => l.id === id);
  if (!library) return;
  app.change('op.library', (d) => (on ? enableLibrary(d, clone(library)) : disableLibrary(d, id)));
  postLibraries();
}

export function disableLibraryInDoc(id) {
  app.change('op.library', (d) => disableLibrary(d, id));
  postLibraries();
}

export function forgetPublishedLibrary(id) {
  storeLibraries(globalThis.localStorage, forgetLibrary(loadLibraries(globalThis.localStorage), id));
  postLibraries();
}

/** Adds a library from a design file: its components are published as a library. */
export async function addLibraryFile() {
  let name = null;
  let content = null;
  if (desktop) {
    const [path] = await native.chooseDesignsToOpen(state.settings.lastDirectory);
    if (!path) return;
    name = baseName(path);
    content = await readPath(path);
  } else {
    const [file] = await native.pickWithInput('.mapd,.mapdt,.fig', false);
    if (!file) return;
    name = file.name;
    content = /\.fig$/i.test(name) ? new Uint8Array(await file.arrayBuffer()) : await file.text();
  }
  try {
    const { doc } = await documentFrom(name, content);
    const library = publishLibrary(doc);
    library.name = stripExtension(name);
    storeLibraries(globalThis.localStorage, rememberLibrary(loadLibraries(globalThis.localStorage), library));
    notify('info', t('notice.libraryPublished', { name: library.name, count: library.components?.length ?? 0 }));
    postLibraries();
  } catch (error) { showError('error.open', error, name); }
}

// ───────────────────────── progress

/** Runs a long task with the progress popup: task(progress(fraction)). */
export async function withProgress(titleKey, name, task) {
  let opened = false;
  let last = 0;
  const timer = setTimeout(() => { opened = true; popups.open('progress', { title: t(titleKey), name }).catch(() => {}); }, 250);
  const progress = (fraction) => {
    const now = Date.now();
    if (!opened || now - last < 80) return;
    last = now;
    popups.post('progress', { type: 'progress', fraction, name });
  };
  try {
    return await task(progress);
  } finally {
    clearTimeout(timer);
    if (opened) popups.post('progress', { type: 'done' });
  }
}

// ───────────────────────── auto-save

let autoSaveTimer = 0;
export function scheduleAutoSave() {
  clearInterval(autoSaveTimer);
  const minutes = Number(state.settings.autoSaveMinutes) || 0;
  if (!minutes) return;
  autoSaveTimer = setInterval(async () => {
    for (const tab of state.docs) {
      if (!tab.dirty || (!tab.path && !tab.handle) || tab.template) continue;
      if (Date.now() - tab.autoSavedAt < minutes * 60_000 - 1000) continue;
      tab.autoSavedAt = Date.now();
      try {
        if (desktop) { await native.writeTextFile(tab.path, tab.text(), 'save'); tab.markSaved(tab.path); } else if (tab.handle) { await native.saveFileWeb(tab.text(), { name: tab.handle.name, handle: tab.handle }); tab.markSaved(null); }
        notify('info', t('notice.autoSaved', { name: docName(tab) }));
        app.renderTitleProject?.();
      } catch (error) { notify('error', `${t('error.save')}: ${native.errorText(error)}`); }
    }
  }, 30_000);
}

