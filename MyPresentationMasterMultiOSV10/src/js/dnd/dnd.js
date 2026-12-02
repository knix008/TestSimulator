// package dnd: drag & drop from outside the app — the OS file manager, other programs, web pages.
// Everything dropped lands where it was dropped (several things cascade), a drop indicator shows the
// target while dragging; on the slide list a drop inserts new slides at that place. Shift / Alt (or a
// drop onto a picture) opens the drop menu: Insert / Replace picture / Set as background / Insert as
// object / Insert slides / Open as new document / Link to file. One drop = one undo step.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { deepClone } from '../core/util.js';
import { makeElement, makeSlide, cloneSlide, paragraph, textBody, makeTable } from '../core/model.js';
import * as P from '../io/platform.js';
import { icon } from '../editor/uiIcons.js';
import { toast, alertBox, confirmBox, progressBox, openDialog } from '../editor/dialogs.js';
import * as D from './detect.js';

const MB = 1024 * 1024;
const INTERNAL = /^(application\/x-msm|application\/x-myspeech|text\/x-msm)/;
let canvasRef = null;

// ── what is being dragged ──
/** True for drags that come from outside the page (files, links, text from other programs). */
export function isExternal(dt) {
  const types = [...(dt?.types || [])];
  if (!types.length || types.some((x) => INTERNAL.test(x))) return false;
  if (types.includes('Files')) return true;   // the page itself never drags files
  if (internalDrag) return false;
  return types.includes('Files') || types.includes('text/uri-list') || types.includes('text/html') || types.includes('text/plain');
}
let internalDrag = false;   // a drag that started inside the page (selected text, thumbnails …)
document.addEventListener('dragstart', () => { internalDrag = true; }, true);
for (const ev of ['dragend', 'drop', 'pointerup']) document.addEventListener(ev, () => { setTimeout(() => { internalDrag = false; }, 0); }, true);

/** Read a DataTransfer now (it is empty after the event): { files, html, uris, text, path }. */
export function readPayload(dt) {
  const files = [...(dt?.files || [])];
  const get = (k) => { try { return dt.getData(k) || ''; } catch { return ''; } };
  return { files, html: get('text/html'), uris: D.parseUriList(get('text/uri-list')), text: get('text/plain') };
}

/**
 * The payload → a list of items:
 *   { src: 'file', file, name, size, path, kind, fmt }      a dropped file
 *   { src: 'url-image', url }                               a picture on a web page (fetched)
 *   { src: 'link', url, text }                              a hyperlink
 *   { src: 'text', text }                                   plain text
 */
export function payloadItems(pl, base = '') {
  if (pl.files.length) {
    return pl.files.map((f) => {
      const c = D.classify(f.name, null, f.type);
      return { src: 'file', file: f, name: f.name, size: f.size, path: f.path || null, kind: c.kind, fmt: c.fmt };
    });
  }
  const html = pl.html ? D.parseHtmlDrop(pl.html, base || pl.uris[0] || '') : null;
  const items = [];
  if (html?.images.length) for (const u of html.images) items.push({ src: 'url-image', url: u });
  else if (pl.uris.length) {
    for (const u of pl.uris) {
      if (/^data:image\//i.test(u) || D.IMAGE_URL_RE.test(u)) items.push({ src: 'url-image', url: u });
      else if (/^file:\/\//i.test(u)) {   // a file link (some file managers drag paths): read through the desktop
        const win = P.platformName === 'windows';
        const path = decodeURIComponent(u.replace(/^file:\/\/\/?/i, win ? '' : '/')).replace(/\//g, win ? '\\' : '/');
        items.push({ src: 'path', path, name: D.baseOf(path), size: 0, ...D.classify(D.baseOf(path)) });
      }
      else items.push({ src: 'link', url: u, text: html?.links.find((l) => l.href === u)?.text || (pl.text && pl.text !== u ? pl.text : u) });
    }
  } else if (html?.links.length && !html.text.replace(html.links.map((l) => l.text).join(''), '').trim()) {
    for (const l of html.links) items.push({ src: 'link', url: l.href, text: l.text });
  } else if (pl.text || html?.text) {
    const text = pl.text || html.text;
    if (/^https?:\/\/\S+$/i.test(text.trim())) items.push(D.IMAGE_URL_RE.test(text.trim()) ? { src: 'url-image', url: text.trim() } : { src: 'link', url: text.trim(), text: text.trim() });
    else items.push({ src: 'text', text });
  }
  return items;
}

// ── fetch / read ──
async function fileBytes(it) {
  if (it.bytes) return it.bytes;
  if (it.file) return (it.bytes = new Uint8Array(await it.file.arrayBuffer()));
  if (it.path && P.isDesktop) return (it.bytes = await P.readFile(it.path));
  throw new Error('no data');
}
/** Bytes of a URL: data: URLs here, web URLs through Rust on the desktop (no CORS), fetch() on the web. */
export async function fetchUrl(url) {
  const d = D.dataUrlBytes(url);
  if (d) return { bytes: d.bytes, mime: d.mime };
  if (P.isDesktop && /^https?:/i.test(url)) {
    const r = await P.invoke('dnd_fetch', { url });
    return { bytes: new Uint8Array(r), mime: '' };
  }
  const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), mime: res.headers.get('content-type') || '' };
}

// ── media helpers ──
/** Store bytes under a chosen id (for `<id>#png` copies). */
function putMedia(id, bytes, mime, name) {
  store.media.set(id, { mime, name, data: bytes, url: URL.createObjectURL(new Blob([bytes], { type: mime })) });
  store.doc.media[id] = { mime, name };
  return id;
}
/** A picture (any format) → { media, original, w, h, name } stored in the document. Arrays for multi-page TIFF 'all'. */
async function storePicture(bytes, name, opts = {}) {
  const { importPicture } = await import('./imageImport.js');
  const res = await importPicture(bytes, name, { pickPage: askTiffPage, ...opts });
  const one = (p) => {
    const media = store.addMedia(p.bytes, p.mime, p.original ? `${D.stemOf(name)}.${p.mime === 'image/jpeg' ? 'jpg' : 'png'}` : p.name);
    const original = p.original ? store.addMedia(p.original.bytes, p.original.mime, name) : null;
    if (p.raster && !store.media.has(`${media}#png`)) putMedia(`${media}#png`, p.raster, 'image/png', `${D.stemOf(name)}.png`);
    return { media, original, w: p.w, h: p.h, name: D.stemOf(name), fmt: p.fmt };
  };
  return Array.isArray(res) ? res.map(one) : one(res);
}
/** Multi-page TIFF: which page (index), 'all', or null (cancelled). */
async function askTiffPage(count) {
  const body = document.createElement('div');
  body.className = 'dnd-pages';
  body.innerHTML = `<div class="dlg-msg" style="margin-bottom:10px">${t('dnd.tiffPages', { n: count })}</div>`;
  const sel = document.createElement('select');
  sel.id = 'dnd-tiff-page';
  sel.style.width = '100%';
  sel.innerHTML = Array.from({ length: count }, (_, i) => `<option value="${i}">${t('dnd.page', { n: i + 1 })}</option>`).join('') + `<option value="all">${t('dnd.allPages')}</option>`;
  body.appendChild(sel);
  const r = await openDialog({ id: 'dnd-tiff', title: t('dnd.tiffTitle'), icon: 'dndPages', size: 's', body, buttons: [{ label: t('btn.cancel'), value: null, icon: 'close' }, { label: t('btn.ok'), primary: true, icon: 'check', action: () => sel.value }] }).result;
  return r == null ? null : r === 'all' ? 'all' : +r;
}

// ── element builders (nothing is put on a slide here) ──
const slideSize = () => store.doc.size;
function imageEl(p, opts = {}) {
  const { w, h } = D.fitSize(p.w, p.h, slideSize(), opts.frac || 0.8);
  return makeElement('image', { w, h, media: p.media, original: p.original || null, name: p.name, natW: p.w, natH: p.h });
}
function textEl(text, { link = null, size = 24 } = {}) {
  const lines = String(text).replace(/\r/g, '').split('\n').slice(0, 200);
  const paras = lines.map((ln) => paragraph(ln, {}, { size, color: link ? 'theme:link' : 'theme:text', ...(link ? { link, u: true } : {}) }));
  const longest = Math.max(...lines.map((l) => l.length), 4);
  const w = Math.min(slideSize().w * 0.8, Math.max(160, longest * size * 0.55 + 30));
  return makeElement('text', { w: Math.round(w), h: Math.round(Math.min(slideSize().h * 0.8, lines.length * size * 1.5 + 16)), name: t('cmd.textBox'), text: textBody(paras, { autofit: 'resize' }) });
}
function tableEl(rows) {
  const r = Math.min(rows.length, 30), c = Math.min(Math.max(...rows.map((x) => x.length)), 12);
  const w = Math.min(slideSize().w - 120, c * 160), h = Math.min(slideSize().h - 80, r * 40);
  const el = makeElement('table', { w, h, name: t('i.table'), ...makeTable(r, c, w, h) });
  for (let i = 0; i < r; i++) for (let k = 0; k < c; k++) el.rows[i].cells[k].text.paragraphs[0].runs[0].text = rows[i][k] ?? '';
  return { el, cut: rows.length > r || Math.max(...rows.map((x) => x.length)) > c };
}
function chartEl(chart) { return makeElement('chart', { w: 720, h: 420, name: t('i.chart'), chart }); }
async function mediaEl(bytes, name, kind, mime, linkPath = null) {
  const media = store.addMedia(bytes, mime, name);
  const el = makeElement('media', { w: kind === 'audio' ? 96 : 640, h: kind === 'audio' ? 96 : 360, media, kind, name: D.stemOf(name), ...(linkPath ? { linkPath } : {}) });
  if (kind === 'video') {
    try {   // poster frame and frame size now, so the drop stays one undo step
      const { frameAt } = await import('../media/mediaOps.js');
      const f = await frameAt(store.mediaUrl(media), 0.1);
      el.poster = store.addMedia(f.bytes, 'image/png', `${name} poster.png`);
      // the frame size: frameAt's own w / h can read 0 (the video is unloaded first) — the PNG header has it
      const dv = new DataView(f.bytes.buffer, f.bytes.byteOffset, f.bytes.byteLength);
      const fw = f.w || (f.bytes.length > 24 ? dv.getUint32(16) : 0), fh = f.h || (f.bytes.length > 24 ? dv.getUint32(20) : 0);
      if (fw && fh) { const s = D.fitSize(fw, fh, slideSize(), 0.7); el.w = s.w; el.h = s.h; el.natW = fw; el.natH = fh; }
    } catch { /* unreadable: no poster */ }
  }
  return el;
}
async function modelEl(bytes, name) {
  const { embedGltf } = await import('../media/mediaOps.js');
  const M = await import('../media/mediaModel.js');
  const format = M.modelFormatOf(name);
  if (format === 'gltf') bytes = new TextEncoder().encode(await embedGltf(new TextDecoder().decode(bytes)));
  const { parseModel, snapshotPng } = await import('../media/three3d.js');
  const model = await parseModel(bytes, format);
  const def = M.model3dDefaults();
  const media = store.addMedia(bytes, M.mediaMimeOfName(name) || 'application/octet-stream', name);
  let poster = null;
  try { poster = store.addMedia(await snapshotPng(model, { rot: def.orbit, zoom: 1, pan: { x: 0, y: 0 } }, 600, 600), 'image/png', `${name}.png`); } catch { /* no WebGL */ }
  const s = Math.round(Math.min(slideSize().w, slideSize().h) * 0.55);
  return makeElement('model3d', { w: s, h: s, media, format, poster, name: D.stemOf(name) });
}
function canPlay(kind, mime, name) {
  const m = mime || { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', opus: 'audio/ogg; codecs=opus' }[D.extOf(name)] || '';
  if (!m) return false;
  return !!document.createElement(kind === 'audio' ? 'audio' : 'video').canPlayType(m);
}
const mimeFor = (it) => it.file?.type || { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mkv: 'video/x-matroska', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', opus: 'audio/ogg', pdf: 'application/pdf' }[D.extOf(it.name)] || 'application/octet-stream';

/** Outline items ({ title, bullets, notes }) → new slides (not inserted). */
export function outlineSlides(doc, items) {
  return items.map((it) => {
    const layout = it.bullets?.length ? 'title-content' : 'title-only';
    const s = makeSlide(doc, layout);
    const title = s.elements.find((e) => e.placeholder === 'title');
    if (title) title.text.paragraphs[0].runs[0].text = it.title || '';
    const body = s.elements.find((e) => e.placeholder === 'body');
    if (body && it.bullets?.length) {
      const proto = body.text.paragraphs[0];
      body.text.paragraphs = it.bullets.map((b) => ({ ...deepClone(proto), level: typeof b === 'object' ? b.level || 0 : 0, runs: [{ ...proto.runs[0], text: typeof b === 'object' ? b.text : String(b) }] }));
    }
    s.notes = it.notes || '';
    return s;
  });
}
async function outlineOf(it, bytes) {
  const out = await import('../proof/outlineImport.js');
  if (it.kind === 'docx') return out.docxToOutline(bytes);
  return out.markdownToOutline(new TextDecoder().decode(bytes));
}
async function sheetRows(it, bytes) {
  if (it.kind === 'csv' || it.kind === 'tsv') return D.parseDelimited(new TextDecoder().decode(bytes), it.kind === 'tsv' ? '\t' : null);
  const { readZip } = await import('../io/zip.js');
  const files = await readZip(bytes, { only: (n) => n.startsWith('xl/') });
  for (const sh of D.xlsxSheets(files)) { const rows = D.xlsxRows(files, sh.path, { maxRows: 200, maxCols: 30 }); if (rows.length) return rows; }
  return [];
}

const MEDIA_KEY = /media|poster|preview|original|mask|image|audio|video|sound|captions|track|recording/i;
/** "Reuse slides": a presentation's slides with their media copied into this document (new ids). */
async function presentationSlides(bytes, name) {
  const F = await import('../io/formats.js');
  const { bundleToDoc } = await import('../io/document.js');
  const bundle = await F.withPassword((pw) => P.openDocumentBytes(bytes, name, pw), name);
  if (!bundle) return [];
  const { doc, media } = bundleToDoc(bundle);
  const map = new Map();
  for (const [id, m] of media) map.set(id, id.endsWith('#png') ? null : store.addMedia(m.data, m.mime, m.name));
  for (const [id, m] of media) if (id.endsWith('#png')) { const base = map.get(id.slice(0, -4)); if (base) putMedia(`${base}#png`, m.data, m.mime, m.name); }
  const remap = (o) => {
    if (Array.isArray(o)) { o.forEach((v, i) => { if (typeof v === 'string' && map.get(v)) o[i] = map.get(v); else if (v && typeof v === 'object') remap(v); }); return; }
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string' && map.get(v) && MEDIA_KEY.test(k)) o[k] = map.get(v);
      else if (v && typeof v === 'object') remap(v);
    }
  };
  return doc.slides.map((s) => { const c = cloneSlide(s); c.comments = []; remap(c); return c; });
}
async function pdfPictures(bytes, name, onPage) {
  const { openPdf } = await import('./pdfPages.js');
  const pdf = await openPdf(bytes);
  const out = [];
  try {
    for (let n = 1; n <= pdf.count; n++) {
      onPage?.(n, pdf.count);
      const pg = await pdf.page(n, 2000);
      out.push({ media: store.addMedia(pg.bytes, 'image/png', `${D.stemOf(name)} ${n}.png`), original: null, w: pg.w, h: pg.h, name: `${D.stemOf(name)} ${n}` });
    }
  } finally { pdf.close(); }
  return out;
}

// ── choosing what a drop does ──
/** Choices offered for the items at a target ({ where: 'canvas'|'list', hit }). The first one is the default. */
export function choicesFor(items, target) {
  const kinds = new Set(items.map((x) => (x.src === 'file' ? x.kind : x.src)));
  const only = (k) => kinds.size === 1 && kinds.has(k);
  const has = (k) => kinds.has(k);
  const pics = items.every((x) => (x.src === 'file' && x.kind === 'image') || x.src === 'url-image');
  const list = target.where === 'list';
  const c = [];
  const hitPic = target.hit && target.hit.type === 'image' && !target.hit.locked;
  if (list) {
    c.push({ id: 'slides', label: t('dnd.asSlides'), icon: 'newSlide' });
  } else {
    if (only('presentation')) c.push({ id: 'open', label: t('dnd.openNew'), icon: 'open' }, { id: 'slides', label: t('dnd.insertSlides'), icon: 'newSlide' });
    else if (pics && hitPic && target.hit.media) c.push({ id: 'insert', label: t('dnd.insertHere'), icon: 'dndInsert' }, { id: 'replace', label: t('dnd.replacePicture'), icon: 'dndReplace' });
    else c.push({ id: 'insert', label: t('dnd.insertHere'), icon: 'dndInsert' });
    if (pics && items.length === 1) c.push({ id: 'background', label: t('dnd.setBackground'), icon: 'background' });
    if (only('pdf')) c.push({ id: 'pages', label: t('dnd.pdfPages'), icon: 'dndPages' }, { id: 'pageSlides', label: t('dnd.pdfSlides'), icon: 'newSlide' });
    if (only('sheet') || only('csv') || only('tsv')) c.push({ id: 'chart', label: t('dnd.asChart'), icon: 'chart' });
    if (only('docx') || only('outline')) c.push({ id: 'textbox', label: t('dnd.asTextBox'), icon: 'text' });
    if ((only('docx') || only('outline')) && items.length === 1) c.push({ id: 'openDoc', label: t('dnd.openNew'), icon: 'open' });
  }
  if ((has('video') || has('audio')) && items.some((x) => x.path)) c.push({ id: 'link', label: t('dnd.linkFile'), icon: 'dndLinkFile' });
  if (items.some((x) => x.src === 'file' && x.kind !== 'file')) c.push({ id: 'object', label: t('dnd.asObject'), icon: 'attachFile' });
  return c;
}
/** The drop menu at the pointer; resolves to a choice id or null. */
function dropMenu(x, y, choices) {
  return new Promise((resolve) => {
    let done = false;
    const pick = (v) => { if (!done) { done = true; resolve(v); } };
    const rows = choices.map((ch) => ({ label: ch.label, icon: icon(ch.icon), action: () => pick(ch.id) }));
    rows.push({ separator: true }, { label: t('btn.cancel'), icon: icon('close'), action: () => pick(null) });
    window.ContextMenu.show(x, y, rows, { onHide: () => setTimeout(() => pick(null), 0) });
    document.body.dataset.dndMenu = '1';
  }).finally(() => { delete document.body.dataset.dndMenu; });
}

// ── the drop ──
/**
 * Handle a drop. target: { where: 'canvas'|'list'|'window', at: {x,y}|null, index: number|null,
 * hit: element|null, client: {x,y}, menu: bool (Shift / Alt) }. Returns what was done (tests).
 */
export async function handleDropPayload(pl, target) {
  const items = payloadItems(pl);
  if (!items.length) return null;
  // presentations (and anything without an open document) open in their own tab
  if (!store.doc || target.where === 'home') {
    const files = await import('../io/files.js');
    for (const it of items.filter((x) => x.src === 'file' && x.kind === 'presentation')) await files.openBytes(await fileBytes(it), it.name);
    if (items.some((x) => x.src !== 'file' || x.kind !== 'presentation')) toast(t('dnd.needDocument'), { kind: 'warn' });
    return 'open';
  }
  // drops made while an earlier one is still being inserted wait for it (each stays its own undo step)
  const prev = queue;
  let release;
  queue = new Promise((r) => { release = r; });
  try { await prev; return await dropNow(items, target); } finally { release(); }
}
let queue = Promise.resolve();
async function dropNow(items, target) {
  if (store.readOnly) { store.emit('readOnlyBlocked', t('dnd.drop')); return null; }
  const choices = choicesFor(items, target);
  let choice = choices[0]?.id;
  const hitPic = target.hit?.type === 'image' && target.hit.media && items.every((x) => (x.src === 'file' && x.kind === 'image') || x.src === 'url-image');
  if (target.menu || (hitPic && target.where === 'canvas')) {
    choice = await dropMenu(target.client?.x ?? 200, target.client?.y ?? 200, choices);
    if (!choice) return null;
  }
  // size limit
  const limit = (Number(settings.get('dndMaxMB')) || 200) * MB;
  const big = items.filter((x) => x.size > limit);
  if (big.length) {
    const r = await confirmBox(t('dnd.tooBig', { n: Math.round(limit / MB), list: big.map((x) => `${x.name} (${D.formatSize(x.size)})`).join(', ') }), { title: t('dnd.tooBigTitle'), buttons: [
      { label: t('btn.cancel'), value: null, icon: 'close' }, { label: t('dnd.skipBig'), value: 'skip', icon: 'minus' }, { label: t('dnd.insertAnyway'), value: 'all', primary: true, icon: 'check' }] });
    if (!r) return null;
    if (r === 'skip') { for (const b of big) items.splice(items.indexOf(b), 1); if (!items.length) return null; }
  }
  const total = items.reduce((n, x) => n + (x.size || 0), 0);
  const pg = total > 8 * MB || items.length > 4 || items.some((x) => x.kind === 'pdf' || x.src === 'url-image') ? progressBox(t('dnd.inserting')) : null;
  try { return await execute(items, target, choice, pg); }
  catch (e) { console.error(e); alertBox(t('dnd.failed', { msg: e.message || e }), { kind: 'error' }); return null; }
  finally { pg?.close(); }
}

async function execute(items, target, choice, pg) {
  const doc = store.doc;
  const entries = [];        // { el } | { slides: [] }
  const notes = [];          // messages after the drop
  const onSlide = target.where !== 'list';
  const step = (i, name) => pg?.set(items.length > 1 ? i / items.length : null, name);
  if (choice === 'open' || choice === 'openDoc') {
    const files = await import('../io/files.js');
    for (const it of items) {
      if (it.kind === 'presentation') { if (it.path && P.isDesktop) await files.openPath(it.path); else await files.openBytes(await fileBytes(it), it.name); }
      else { const ol = await outlineOf(it, await fileBytes(it)); await files.newDocument({}); if (ol.length) { const { insertOutlineSlides } = await import('../editor/ops.js'); insertOutlineSlides(ol, { replaceDoc: true }); } }
    }
    return 'open';
  }
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (pg?.signal.aborted) break;
    step(i, it.name || it.url || '');
    try {
      if (it.src === 'text') { entries.push({ el: textEl(it.text) }); continue; }
      if (it.src === 'link') { entries.push({ el: textEl(it.text || it.url, { link: it.url }) }); continue; }
      if (it.src === 'url-image') {
        let got;
        try { got = await fetchUrl(it.url); } catch (e) { notes.push(t('dnd.fetchFailed', { url: it.url, msg: e.message || e })); entries.push({ el: textEl(it.url, { link: it.url }) }); continue; }
        const name = D.nameFromUrl(it.url, got.mime);
        const pic = await storePicture(got.bytes, name, { page: 0 });
        entries.push({ el: imageEl(pic), pic });
        continue;
      }
      if (it.src === 'path') { it.name = D.baseOf(it.path); Object.assign(it, D.classify(it.name)); }
      const bytes = await fileBytes(it);
      if (!it.size) it.size = bytes.length;
      { const c = D.classify(it.name, bytes, it.file?.type); it.kind = c.kind; it.fmt = c.fmt; }   // by content now
      if (choice === 'object' && it.kind !== 'file') { entries.push({ el: await attach(it, bytes) }); continue; }
      switch (it.kind) {
        case 'presentation': entries.push({ slides: await presentationSlides(bytes, it.name) }); break;
        case 'image': {
          const pic = await storePicture(bytes, it.name);
          if (Array.isArray(pic)) { for (const p of pic) entries.push({ el: imageEl(p), pic: p }); } else entries.push({ el: imageEl(pic), pic });
          break;
        }
        case 'pdf':
          if (choice === 'pages' || choice === 'pageSlides' || !onSlide) {
            const pics = await pdfPictures(bytes, it.name, (n, c) => pg?.set(n / c, t('dnd.page', { n })));
            if (choice === 'pageSlides' || !onSlide) entries.push({ slides: pics.map((p) => pictureSlide(p)) });
            else for (const p of pics) entries.push({ el: imageEl(p), pic: p });
          } else entries.push({ el: await attach(it, bytes) });
          break;
        case 'docx': case 'outline': {
          if (choice === 'textbox') {
            const ol = await outlineOf(it, bytes);
            entries.push({ el: textEl(ol.flatMap((x) => [x.title, ...(x.bullets || []).map((b) => `  ${typeof b === 'object' ? b.text : b}`)]).filter(Boolean).join('\n'), { size: 18 }) });
          } else {
            const ol = await outlineOf(it, bytes);
            if (ol.length) entries.push({ slides: outlineSlides(doc, ol) }); else notes.push(t('dnd.emptyOutline', { name: it.name }));
          }
          break;
        }
        case 'sheet': case 'csv': case 'tsv': {
          const rows = D.squareRows(await sheetRows(it, bytes));
          if (!rows.length) { notes.push(t('dnd.emptySheet', { name: it.name })); break; }
          const chart = choice === 'chart' ? D.chartFromRows(rows) : null;
          if (choice === 'chart' && !chart) notes.push(t('dnd.noChart'));
          if (chart) entries.push({ el: chartEl(chart) });
          else { const { el, cut } = tableEl(rows); if (cut) notes.push(t('dnd.tableCut')); entries.push({ el }); }
          break;
        }
        case 'html': {
          const h = D.parseHtmlDrop(new TextDecoder().decode(bytes));
          entries.push({ el: h.text ? textEl(h.text.slice(0, 4000), { size: 18 }) : await attach(it, bytes) });
          break;
        }
        case 'video': case 'audio': {
          const mime = mimeFor(it);
          if (!canPlay(it.kind, it.file?.type, it.name)) { notes.push(t('dnd.cannotPlay', { name: it.name })); entries.push({ el: await attach(it, bytes) }); break; }
          entries.push({ el: await mediaEl(bytes, it.name, it.kind, mime, choice === 'link' ? it.path : null) });
          break;
        }
        case 'model3d': entries.push({ el: await modelEl(bytes, it.name) }); break;
        case 'font': {
          const family = await useFont(it.name, bytes);
          notes.push(family ? t('dnd.fontLoaded', { family }) : t('dnd.fontFailed', { name: it.name }));
          if (family) await import('../limits/droppedFonts.js').then((m) => m.keepDroppedFont(bytes, family, it.name)).catch(() => {});   // package limits: kept in the document
          entries.push({ el: await attach(it, bytes) });
          break;
        }
        default: entries.push({ el: await attach(it, bytes) });
      }
    } catch (e) {
      console.warn('drop', it.name || it.url, e);
      notes.push(e.message ? `${it.name || it.url}: ${e.message}` : String(e));
    }
  }
  if (pg?.signal.aborted) { toast(t('dnd.cancelled'), { kind: 'warn' }); return null; }
  const did = commit(entries, target, choice);
  for (const n of notes) toast(n, { kind: 'warn', ms: 5200 });
  return did;
}
async function attach(it, bytes) {
  const { makeAttachment } = await import('./attachment.js');
  return makeAttachment({ name: it.name, bytes, mime: mimeFor(it), linkPath: it.path || null });
}
function pictureSlide(p) {
  const s = makeSlide(store.doc, 'blank');
  const d = slideSize(), k = Math.min(d.w / p.w, d.h / p.h);
  const w = Math.round(p.w * k), h = Math.round(p.h * k);
  s.elements.push(makeElement('image', { media: p.media, original: p.original || null, name: p.name, x: Math.round((d.w - w) / 2), y: Math.round((d.h - h) / 2), w, h, natW: p.w, natH: p.h }));
  return s;
}
function elementSlide(el) {
  const s = makeSlide(store.doc, 'blank');
  const d = slideSize();
  if (el.type === 'image') {   // a picture fills the slide (Insert › Photo Album style)
    const k = Math.min(d.w / el.natW, d.h / el.natH);
    el.w = Math.round(el.natW * k); el.h = Math.round(el.natH * k);
  }
  el.x = Math.round((d.w - el.w) / 2); el.y = Math.round((d.h - el.h) / 2);
  s.elements.push(el);
  return s;
}
/** An empty content placeholder (body text) at the drop point takes a picture into its box. */
const emptyContent = (e) => e?.placeholder && /^body/.test(e.placeholder) && e.type === 'text' && !e.text?.paragraphs?.some((p) => p.runs.some((r) => r.text));

/** Put everything on the slide / into the deck as ONE undo step. */
function commit(entries, target, choice) {
  const els = entries.filter((x) => x.el).map((x) => x.el);
  const slides = entries.flatMap((x) => x.slides || []);
  if (!els.length && !slides.length) return null;
  const label = t('dnd.drop');
  const hit = target.hit;
  let selectIds = [], gotoId = null, what = 'insert';
  store.change(label, (doc) => {
    // the slide the drop was made on (a queued drop may commit after the user moved on)
    const cur = doc.slides.find((s) => s.id === (target.slideId || store.slideId)) || doc.slides.find((s) => s.id === store.slideId);
    if (target.where === 'list') {
      const made = [...slides, ...els.map(elementSlide)];
      const at = target.index == null ? doc.slides.length : Math.max(0, Math.min(doc.slides.length, target.index));
      doc.slides.splice(at, 0, ...made);
      gotoId = made[0]?.id; what = 'slides';
      return;
    }
    if (slides.length) {
      const idx = doc.slides.findIndex((s) => s.id === (target.slideId || store.slideId));
      doc.slides.splice(idx + 1, 0, ...slides);
      gotoId = slides[0].id; what = 'slides';
    }
    if (!els.length || !cur) return;
    const live = hit ? cur.elements.find((e) => e.id === hit.id) : null;
    if (choice === 'replace' && live?.type === 'image' && els[0].type === 'image') {
      const src = els[0];
      live.media = src.media; live.original = src.original || null; live.crop = D.fillCrop(src.natW, src.natH, live.w, live.h); live.natW = src.natW; live.natH = src.natH;
      if (live.picOut) live.picOut = null;
      selectIds = [live.id]; what = 'replace';
      return;
    }
    if (choice === 'background' && els[0].type === 'image') {
      cur.background = { type: 'image', media: els[0].media, mode: 'cover' };
      what = 'background';
      return;
    }
    let rest = els;
    // an empty picture placeholder (or empty content placeholder) under the pointer takes the first picture
    if (live && rest[0].type === 'image' && ((live.type === 'image' && live.placeholder && !live.media) || emptyContent(live))) {
      const src = rest[0];
      if (live.type === 'image') {
        live.media = src.media; live.original = src.original || null; live.natW = src.natW; live.natH = src.natH; live.crop = D.fillCrop(src.natW, src.natH, live.w, live.h);
        selectIds.push(live.id);
      } else {
        const k = Math.min(live.w / src.natW, live.h / src.natH, 1e9);
        src.w = Math.round(src.natW * k); src.h = Math.round(src.natH * k);
        src.x = Math.round(live.x + (live.w - src.w) / 2); src.y = Math.round(live.y + (live.h - src.h) / 2);
        cur.elements.splice(cur.elements.indexOf(live), 1, src);
        selectIds.push(src.id);
      }
      what = 'fill';
      rest = rest.slice(1);
    }
    const boxes = D.cascade(target.at, rest.map((e) => ({ w: e.w, h: e.h })), doc.size);
    rest.forEach((e, i) => { e.x = boxes[i].x; e.y = boxes[i].y; cur.elements.push(e); selectIds.push(e.id); });
  });
  if (gotoId) store.goto(gotoId);
  if (selectIds.length && !gotoId && target.slideId && target.slideId !== store.slideId) store.goto(target.slideId);
  if (selectIds.length) store.select(selectIds);
  return what;
}

/** A dropped font: usable in this window right away (document.fonts). Returns the family name or ''. */
async function useFont(name, bytes) {
  try {
    const family = D.stemOf(name).replace(/[-_](Regular|Bold|Italic|Light|Medium|Black|Thin|SemiBold|ExtraBold)$/i, '').replace(/[-_]+/g, ' ');
    const face = new FontFace(family, bytes.slice().buffer);
    await face.load();
    document.fonts.add(face);
    return family;
  } catch { return ''; }
}

// ── indicator while dragging ──
let ind = null;
function indicator() {
  if (ind) return ind;
  ind = document.createElement('div');
  ind.id = 'dnd-indicator';
  ind.innerHTML = '<div class="dnd-frame"></div><div class="dnd-target"></div><div class="dnd-point"></div><div class="dnd-label"></div>';
  document.body.appendChild(ind);
  return ind;
}
function hideIndicator() { if (ind) ind.style.display = 'none'; document.querySelectorAll('#slides-list .dnd-before, #slides-list .dnd-after').forEach((r) => r.classList.remove('dnd-before', 'dnd-after')); delete document.body.dataset.dndOver; }
function place(el, r) { Object.assign(el.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, display: 'block' }); }

/** Element under a slide point (top-most first; hidden ones skipped). */
export function elementAt(p) {
  const els = store.slide?.elements || [];
  for (let i = els.length - 1; i >= 0; i--) {
    const e = els[i];
    if (e.hidden) continue;
    if (p.x >= e.x && p.x <= e.x + e.w && p.y >= e.y && p.y <= e.y + Math.max(e.h, 4)) return e;
  }
  return null;
}
function canvasOver(e) {
  const cv = canvasRef;
  const host = cv.host.getBoundingClientRect();
  const p = cv.toSlide(e);
  const hit = elementAt(p);
  const box = indicator();
  box.style.display = 'block';
  place(box.querySelector('.dnd-frame'), host);
  const tgt = box.querySelector('.dnd-target');
  const z = cv.zoom;
  let label = t('dnd.hintInsert');
  if (hit && hit.type === 'image') {
    place(tgt, { left: host.left + hit.x * z, top: host.top + hit.y * z, width: hit.w * z, height: hit.h * z });
    label = hit.media ? t('dnd.hintPicture') : t('dnd.hintFill');
  } else if (emptyContent(hit)) {
    place(tgt, { left: host.left + hit.x * z, top: host.top + hit.y * z, width: hit.w * z, height: hit.h * z });
    label = t('dnd.hintFill');
  } else tgt.style.display = 'none';
  const pt = box.querySelector('.dnd-point');
  place(pt, { left: e.clientX - 9, top: e.clientY - 9, width: 18, height: 18 });
  const lb = box.querySelector('.dnd-label');
  lb.textContent = `${label} · ${t('dnd.hintMenu')}`;
  lb.style.display = 'block'; lb.style.left = `${e.clientX + 14}px`; lb.style.top = `${e.clientY + 14}px`;
  document.body.dataset.dndOver = hit?.type === 'image' ? (hit.media ? 'picture' : 'placeholder') : 'slide';
}
/** Index in the deck a slide-list drop goes to, and marks the row. */
function listIndex(e, box) {
  box.querySelectorAll('.dnd-before, .dnd-after').forEach((r) => r.classList.remove('dnd-before', 'dnd-after'));
  const rows = [...box.querySelectorAll('.thumb-row[data-id]')];
  if (!rows.length) return store.doc.slides.length;
  let row = e.target.closest?.('.thumb-row[data-id]');
  if (!row) row = rows.reduce((b, r) => (Math.abs(r.getBoundingClientRect().top + r.offsetHeight / 2 - e.clientY) < Math.abs(b.getBoundingClientRect().top + b.offsetHeight / 2 - e.clientY) ? r : b), rows[0]);
  const r = row.getBoundingClientRect();
  const after = e.clientY >= r.top + r.height / 2;
  row.classList.add(after ? 'dnd-after' : 'dnd-before');
  const i = store.doc.slides.findIndex((s) => s.id === row.dataset.id);
  return i < 0 ? store.doc.slides.length : i + (after ? 1 : 0);
}

/** Wire the drop targets: the slide (canvas), the slide list, and the rest of the window. */
export function initDnd(canvas) {
  canvasRef = canvas;
  const scroll = canvas.scroll;
  scroll.addEventListener('dragover', (e) => { if (!store.doc || !isExternal(e.dataTransfer)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; canvasOver(e); });
  scroll.addEventListener('dragleave', (e) => { if (!scroll.contains(e.relatedTarget)) hideIndicator(); });
  canvas.on('drop', (e, at) => {
    hideIndicator();
    if (!isExternal(e.dataTransfer) || canvas.editing?.el?.contains(e.target)) return;
    e.__dndHandled = true;
    const pl = readPayload(e.dataTransfer);
    handleDropPayload(pl, { where: 'canvas', at, slideId: store.slideId, hit: elementAt(at), client: { x: e.clientX, y: e.clientY }, menu: e.shiftKey || e.altKey });
  });
  const list = document.getElementById('slides-list');
  if (list) {
    list.addEventListener('dragover', (e) => { if (!store.doc || !isExternal(e.dataTransfer)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; listIndex(e, list); document.body.dataset.dndOver = 'list'; });
    list.addEventListener('dragleave', (e) => { if (!list.contains(e.relatedTarget)) hideIndicator(); });
    list.addEventListener('drop', (e) => {
      if (!store.doc || !isExternal(e.dataTransfer)) return;
      e.preventDefault(); e.__dndHandled = true;
      const index = listIndex(e, list);
      hideIndicator();
      handleDropPayload(readPayload(e.dataTransfer), { where: 'list', index, at: null, hit: null, client: { x: e.clientX, y: e.clientY }, menu: e.shiftKey || e.altKey });
    });
  }
  // anywhere else in the window: files only (a text drag onto a panel is not an insert)
  window.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    hideIndicator();
    if (e.__dndHandled || !e.dataTransfer?.files?.length) return;
    if (e.target.closest?.('input, textarea, [contenteditable="true"]') && !e.dataTransfer.files.length) return;
    e.preventDefault();
    import('../editor/ui.js').then(({ ui }) => handleDropPayload(readPayload(e.dataTransfer), { where: ui.homeOpen ? 'home' : 'window', at: null, hit: null, client: { x: e.clientX, y: e.clientY }, menu: e.shiftKey || e.altKey }));
  });
  window.addEventListener('dragend', hideIndicator);
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) hideIndicator(); });
  // double-click an attached file: its menu (open / save a copy / display)
  scroll.addEventListener('dblclick', async (e) => {
    const hit = canvas.hitElement(e);
    if (!hit || hit.type !== 'attachment') return;
    if (hit.embedKind === 'presentation') { (await import('../limits/embedObject.js')).openEmbedded(hit); return; }   // package limits: embedded presentation → new tab
    const { attachmentItems } = await import('./attachment.js');
    window.ContextMenu.show(e.clientX, e.clientY, attachmentItems(hit, icon));
  });
  window.__msmDnd = { handleDropPayload, payloadItems, choicesFor, elementAt };
}

/** Files handed over by code (files.handleDrop): the same pipeline as a drop at `at`. */
export function dropFiles(fileList, at = null) {
  const pl = { files: [...(fileList || [])], html: '', uris: [], text: '' };
  return handleDropPayload(pl, { where: at ? 'canvas' : 'window', at, hit: at ? elementAt(at) : null, client: null, menu: false });
}

/** Insert › Object…: any file as an attached-file object (icon / preview), at the slide centre. */
export async function insertObjectDialog() {
  if (!store.doc) return;
  const picked = await P.pickFiles({ multiple: true });
  if (!picked.length) return;
  const items = picked.map((f) => ({ src: 'file', name: f.name, size: f.bytes.length, bytes: f.bytes, path: f.path, ...D.classify(f.name, f.bytes) }));
  return execute(items, { where: 'canvas', at: null, hit: null }, 'object', null);
}

/** Insert › Picture / paste: any picture format → inserted picture (one undo step). */
export async function insertPictureBytes(bytes, name, { at = null, replace = null } = {}) {
  let pic;
  try { pic = await storePicture(bytes, name); } catch (e) { alertBox(e.message || String(e), { kind: 'error', detail: name }); return null; }
  const list = Array.isArray(pic) ? pic : [pic];
  if (!list.length) return null;
  const els = list.map((p) => imageEl(p));
  commit(els.map((el) => ({ el })), { where: 'canvas', at, hit: replace || (at ? elementAt(at) : null) }, replace ? 'replace' : 'insert');
  return els[0];
}
export { storePicture, putMedia };
