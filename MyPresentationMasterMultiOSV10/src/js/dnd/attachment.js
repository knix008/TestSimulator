// package dnd: "attached file" objects (PowerPoint: Insert › Object › Display as icon). The file's bytes are
// document media; the slide shows a preview card (PNG media `preview`): the first PDF page, the first slide
// of a presentation, the first page of a Word file, the first rows of a sheet, the first lines of a text
// file, a video frame, an audio waveform, the picture itself — or a large coloured icon by file type —
// with the file name and size underneath. The card is a picture, so editor, show, export and print all draw it.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { makeElement } from '../core/model.js';
import * as P from '../io/platform.js';
import { extOf, stemOf, fileTypeStyle, formatSize, TEXT_PREVIEW_EXTS, PRESENTATION_EXTS, classify, parseDelimited, xlsxSheets, xlsxRows } from './detect.js';
import { toast, alertBox } from '../editor/dialogs.js';

export const CARD_W = 480, CARD_H = 400;

function canvasOf(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function rrect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function ellipsize(g, text, maxW) {
  if (g.measureText(text).width <= maxW) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (g.measureText(`${text.slice(0, mid)}…`).width <= maxW) lo = mid; else hi = mid - 1; }
  return `${text.slice(0, lo)}…`;
}
/** Two lines at most: break the name where it fits, ellipsize the rest (keeps the extension visible). */
function nameLines(g, name, maxW) {
  if (g.measureText(name).width <= maxW) return [name];
  let cut = name.length;
  while (cut > 1 && g.measureText(name.slice(0, cut)).width > maxW) cut--;
  const rest = name.slice(cut);
  if (g.measureText(rest).width <= maxW) return [name.slice(0, cut), rest];
  const ext = extOf(name);
  const tail = ext ? `….${ext}` : '…';
  let k = rest.length;
  while (k > 0 && g.measureText(rest.slice(0, k) + tail).width > maxW) k--;
  return [name.slice(0, cut), rest.slice(0, k) + tail];
}

/** A big document icon with a coloured band naming the type (PDF, DOC, XLS …). */
export function drawFileIcon(g, cx, cy, size, name) {
  const { label, color } = fileTypeStyle(name);
  const w = size * 0.78, h = size, x = cx - w / 2, y = cy - h / 2, fold = w * 0.28;
  g.save();
  g.shadowColor = 'rgba(0,0,0,.18)'; g.shadowBlur = size * 0.06; g.shadowOffsetY = size * 0.02;
  g.beginPath(); g.moveTo(x, y + 6); g.arcTo(x, y, x + 6, y, 6); g.lineTo(x + w - fold, y); g.lineTo(x + w, y + fold); g.lineTo(x + w, y + h - 6); g.arcTo(x + w, y + h, x + w - 6, y + h, 6); g.lineTo(x + 6, y + h); g.arcTo(x, y + h, x, y + h - 6, 6); g.closePath();
  g.fillStyle = '#ffffff'; g.fill();
  g.shadowColor = 'transparent';
  g.lineWidth = 2; g.strokeStyle = '#c7ced8'; g.stroke();
  g.beginPath(); g.moveTo(x + w - fold, y); g.lineTo(x + w - fold, y + fold); g.lineTo(x + w, y + fold); g.closePath(); g.fillStyle = '#e3e8ef'; g.fill(); g.stroke();
  // text lines
  g.strokeStyle = '#d5dbe3'; g.lineWidth = size * 0.025;
  for (let i = 0; i < 4; i++) { const ly = y + fold + size * 0.08 + i * size * 0.075; g.beginPath(); g.moveTo(x + w * 0.16, ly); g.lineTo(x + w * (i === 3 ? 0.6 : 0.84), ly); g.stroke(); }
  // band
  const bh = size * 0.26, by = y + h - bh - size * 0.1;
  g.fillStyle = color; rrect(g, x - w * 0.08, by, w * 0.86, bh, 6); g.fill();
  g.fillStyle = '#ffffff'; g.font = `700 ${Math.round(bh * (label.length > 3 ? 0.46 : 0.58))}px "Segoe UI", system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(label, x - w * 0.08 + w * 0.43, by + bh / 2 + 1);
  g.restore();
}

/** The card: preview (or icon) on top, name and size below → PNG bytes. */
export async function drawCard({ name, size, preview = null, kindLabel = '' }) {
  const c = canvasOf(CARD_W, CARD_H), g = c.getContext('2d');
  g.fillStyle = '#ffffff'; rrect(g, 1, 1, CARD_W - 2, CARD_H - 2, 18); g.fill();
  g.lineWidth = 2; g.strokeStyle = '#cfd6df'; g.stroke();
  const area = { x: 22, y: 20, w: CARD_W - 44, h: 248 };
  if (preview) {
    const pw = preview.width, ph = preview.height, k = Math.min(area.w / pw, area.h / ph);
    const w = pw * k, h = ph * k, x = area.x + (area.w - w) / 2, y = area.y + (area.h - h) / 2;
    g.save(); g.shadowColor = 'rgba(0,0,0,.22)'; g.shadowBlur = 10; g.shadowOffsetY = 3; g.fillStyle = '#fff'; g.fillRect(x, y, w, h); g.restore();
    g.drawImage(preview, x, y, w, h);
    g.lineWidth = 1; g.strokeStyle = '#d0d6de'; g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    // small type badge on the preview
    const { label, color } = fileTypeStyle(name);
    g.font = '700 17px "Segoe UI", system-ui, sans-serif';
    const bw = g.measureText(label).width + 16;
    g.fillStyle = color; rrect(g, x + 8, y + h - 34, bw, 26, 6); g.fill();
    g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(label, x + 16, y + h - 20);
  } else drawFileIcon(g, CARD_W / 2, area.y + area.h / 2, 220, name);
  g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.fillStyle = '#111827'; g.font = '600 34px "Segoe UI", "Malgun Gothic", system-ui, sans-serif';
  const lines = nameLines(g, name, CARD_W - 36).slice(0, 2);
  if (lines.length > 1) g.font = '600 28px "Segoe UI", "Malgun Gothic", system-ui, sans-serif';
  const nl = lines.length > 1 ? nameLines(g, name, CARD_W - 36).slice(0, 2) : lines;
  nl.forEach((ln, i) => g.fillText(ln, CARD_W / 2, (nl.length > 1 ? 302 : 314) + i * 32));
  g.fillStyle = '#4b5563'; g.font = '24px "Segoe UI", "Malgun Gothic", system-ui, sans-serif';
  g.fillText(ellipsize(g, [kindLabel, formatSize(size)].filter(Boolean).join(' · '), CARD_W - 36), CARD_W / 2, nl.length > 1 ? 380 : 368);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

// ── previews ──
function textPage(lines, { mono = true, title = '' } = {}) {
  const c = canvasOf(420, 300), g = c.getContext('2d');
  g.fillStyle = mono ? '#fbfcfd' : '#ffffff'; g.fillRect(0, 0, c.width, c.height);
  let y = 26;
  if (title) { g.fillStyle = '#111827'; g.font = '700 20px "Segoe UI", "Malgun Gothic", sans-serif'; g.fillText(ellipsize(g, title, 390), 16, y); y += 26; }
  g.font = mono ? '14px Consolas, "Cascadia Mono", monospace' : '15px "Segoe UI", "Malgun Gothic", sans-serif';
  for (const ln of lines) {
    if (y > c.height - 8) break;
    const it = typeof ln === 'string' ? { text: ln } : ln;
    g.fillStyle = it.head ? '#1f3a68' : '#374151';
    g.font = it.head ? '700 17px "Segoe UI", "Malgun Gothic", sans-serif' : mono ? '14px Consolas, "Cascadia Mono", monospace' : '15px "Segoe UI", "Malgun Gothic", sans-serif';
    g.fillText(ellipsize(g, it.text.replace(/\t/g, '    '), 390), 16, y);
    y += it.head ? 24 : mono ? 18 : 20;
  }
  return c;
}
function gridPreview(rows) {
  const c = canvasOf(440, 280), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  const nc = Math.min(5, Math.max(1, ...rows.map((r) => r.length))), nr = Math.min(10, rows.length);
  const cw = c.width / nc, rh = c.height / Math.max(nr, 6);
  g.font = '13px "Segoe UI", "Malgun Gothic", sans-serif'; g.textBaseline = 'middle';
  for (let r = 0; r < nr; r++) for (let k = 0; k < nc; k++) {
    if (r === 0) { g.fillStyle = '#217346'; g.fillRect(k * cw, 0, cw, rh); }
    else if (r % 2 === 0) { g.fillStyle = '#eef6f0'; g.fillRect(k * cw, r * rh, cw, rh); }
    g.fillStyle = r === 0 ? '#fff' : '#1f2937';
    g.fillText(ellipsize(g, String(rows[r][k] ?? ''), cw - 10), k * cw + 5, r * rh + rh / 2);
  }
  g.strokeStyle = '#c9d3cc'; g.lineWidth = 1;
  for (let k = 0; k <= nc; k++) { g.beginPath(); g.moveTo(k * cw + 0.5, 0); g.lineTo(k * cw + 0.5, nr * rh); g.stroke(); }
  for (let r = 0; r <= nr; r++) { g.beginPath(); g.moveTo(0, r * rh + 0.5); g.lineTo(c.width, r * rh + 0.5); g.stroke(); }
  return c;
}
async function bitmapOf(bytes, mime) { return createImageBitmap(new Blob([bytes], { type: mime })); }
async function videoFrame(bytes, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime || 'video/mp4' }));
  const v = document.createElement('video');
  v.muted = true; v.preload = 'auto'; v.src = url;
  try {
    await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('video')); setTimeout(() => rej(new Error('timeout')), 8000); });
    v.currentTime = Math.min(1, (v.duration || 2) / 3);
    await new Promise((res, rej) => { v.onseeked = res; setTimeout(() => rej(new Error('timeout')), 8000); });
    const c = canvasOf(v.videoWidth || 320, v.videoHeight || 180);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
async function waveform(bytes) {
  const AC = window.OfflineAudioContext || window.AudioContext;
  const ac = new AC(1, 44100, 44100);
  const buf = await ac.decodeAudioData(bytes.slice().buffer);
  const data = buf.getChannelData(0);
  const c = canvasOf(440, 200), g = c.getContext('2d');
  g.fillStyle = '#f0fdf4'; g.fillRect(0, 0, c.width, c.height);
  const n = 110, step = Math.floor(data.length / n) || 1;
  g.fillStyle = '#0b8043';
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (let k = i * step; k < (i + 1) * step && k < data.length; k += 16) peak = Math.max(peak, Math.abs(data[k]));
    const h = Math.max(2, peak * (c.height - 20));
    g.fillRect(i * 4 + 2, (c.height - h) / 2, 3, h);
  }
  return c;
}

/** The preview picture of a file (a canvas / bitmap), or null when only the icon fits. Never throws. */
export async function filePreview(name, bytes, mime = '') {
  const ext = extOf(name);
  const { kind } = classify(name, bytes, mime);
  try {
    if (kind === 'image') {
      const { importPicture } = await import('./imageImport.js');
      let pic = await importPicture(bytes, name, { page: 0 });
      if (Array.isArray(pic)) pic = pic[0];
      return pic ? await bitmapOf(pic.raster || pic.bytes, pic.raster ? 'image/png' : pic.mime) : null;
    }
    if (kind === 'pdf') {
      const { openPdf } = await import('./pdfPages.js');
      const pdf = await openPdf(bytes);
      try { return (await pdf.page(1, 640)).canvas; } finally { pdf.close(); }
    }
    if (PRESENTATION_EXTS.includes(ext)) {
      const { bundleToDoc } = await import('../io/document.js');
      const { slideToPng } = await import('../io/rasterize.js');
      const { doc, media } = bundleToDoc(await P.openDocumentBytes(bytes, name));
      if (!doc.slides.length) return null;
      return bitmapOf(await slideToPng(doc.slides[0], doc, (id) => media.get(id), 640), 'image/png');
    }
    if (kind === 'docx') {
      const { readZip } = await import('../io/zip.js');
      const { parseDocxParagraphs } = await import('../proof/outlineImport.js');
      const files = await readZip(bytes, { only: (n) => n === 'word/document.xml' });
      const paras = parseDocxParagraphs(new TextDecoder().decode(files.get('word/document.xml') || new Uint8Array())).filter((p) => p.text);
      return textPage(paras.slice(0, 16).map((p) => ({ text: p.text, head: p.kind === 'heading' || p.kind === 'title' })), { mono: false });
    }
    if (kind === 'sheet') {
      const { readZip } = await import('../io/zip.js');
      const files = await readZip(bytes, { only: (n) => n.startsWith('xl/') });
      const sh = xlsxSheets(files)[0];
      return sh ? gridPreview(xlsxRows(files, sh.path, { maxRows: 12, maxCols: 6 })) : null;
    }
    if (kind === 'csv' || kind === 'tsv') return gridPreview(parseDelimited(new TextDecoder().decode(bytes.subarray(0, 20000)), kind === 'tsv' ? '\t' : null));
    if (kind === 'video') return await videoFrame(bytes, mime);
    if (kind === 'audio') return await waveform(bytes);
    if (TEXT_PREVIEW_EXTS.includes(ext) || kind === 'outline' || kind === 'html' || /^text\//.test(mime)) {
      const text = new TextDecoder().decode(bytes.subarray(0, 8000));
      return textPage(text.replace(/\r/g, '').split('\n').slice(0, 20));
    }
  } catch (e) { console.warn('preview', name, e); }
  return null;
}

/** Kind words under the name ("PDF document · 3 pages" style; here: the type). */
export function kindLabel(name) {
  const ext = extOf(name);
  const k = classify(name).kind;
  const key = { pdf: 'dnd.kindPdf', docx: 'dnd.kindDocx', sheet: 'dnd.kindSheet', csv: 'dnd.kindSheet', tsv: 'dnd.kindSheet', presentation: 'dnd.kindPresentation', video: 'dnd.kindVideo', audio: 'dnd.kindAudio', image: 'dnd.kindImage', font: 'dnd.kindFont', model3d: 'dnd.kindModel', outline: 'dnd.kindText', html: 'dnd.kindText' }[k];
  return key ? t(key) : ext ? t('dnd.kindFile', { ext: ext.toUpperCase() }) : t('dnd.kindGeneric');
}

/**
 * Store the file + its preview card and return an `attachment` element (not inserted yet).
 * `box`: { x, y, w, h } on the slide (w/h default 240 × 200). `linkPath`: the original path (desktop).
 */
export async function makeAttachment({ name, bytes, mime = '', linkPath = null, display = 'preview' }, box = {}) {
  const fileMime = mime || 'application/octet-stream';
  const media = store.addMedia(bytes, fileMime, name);
  const preview = display === 'icon' ? null : await filePreview(name, bytes, fileMime);
  const card = await drawCard({ name, size: bytes.length, preview, kindLabel: kindLabel(name) });
  const pv = store.addMedia(card, 'image/png', `${stemOf(name)}.preview.png`);
  const w = box.w || CARD_W / 2, h = box.h || CARD_H / 2;
  return makeElement('attachment', { x: box.x ?? 100, y: box.y ?? 100, w, h, media, preview: pv, fileName: name, fileSize: bytes.length, fileMime, display: preview ? 'preview' : 'icon', linkPath, name });
}

/** Switch an attachment between its preview and the plain type icon (the card is drawn again). */
export async function setDisplay(el, display) {
  const m = store.media.get(el.media);
  if (!m) return;
  const preview = display === 'icon' ? null : await filePreview(el.fileName, m.data, el.fileMime);
  const card = await drawCard({ name: el.fileName, size: el.fileSize, preview, kindLabel: kindLabel(el.fileName) });
  const pv = store.addMedia(card, 'image/png', `${stemOf(el.fileName)}.preview.png`);
  const { updateEl } = await import('../editor/ops.js');
  updateEl(el.id, t('dnd.changeDisplay'), (x) => { x.preview = pv; x.display = preview ? 'preview' : 'icon'; });
}

/** Open the attached file with its program: desktop → a temp copy opened by the OS; web → a new tab / download. */
export async function openAttachment(el) {
  const m = store.media.get(el.media);
  if (!m) { alertBox(t('dnd.attachMissing'), { kind: 'error' }); return; }
  if (el.embedKind === 'presentation') { await (await import('../limits/embedObject.js')).openEmbedded(el); return; }   // package limits
  if (P.isDesktop) {
    try { await P.invokeRaw('dnd_open_temp', m.data, { name: el.fileName || 'file' }); }
    catch (e) { alertBox(t('dnd.openFailed', { msg: e.message || e }), { kind: 'error' }); }
    return;
  }
  const url = URL.createObjectURL(new Blob([m.data], { type: el.fileMime || m.mime }));
  const w = /^(application\/pdf|image\/|text\/|video\/|audio\/)/.test(el.fileMime || m.mime) ? window.open(url, '_blank', 'noopener') : null;
  if (!w) await P.writeFile({ download: el.fileName || 'file' }, m.data, el.fileMime || m.mime);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
/** Save a copy of the attached file. */
export async function saveAttachmentCopy(el) {
  const m = store.media.get(el.media);
  if (!m) { alertBox(t('dnd.attachMissing'), { kind: 'error' }); return; }
  const ext = extOf(el.fileName);
  const target = await P.pickSavePath(el.fileName || 'file', ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : undefined);
  if (!target) return;
  const out = await P.writeFile(target, m.data, el.fileMime || m.mime);
  toast(t('msg.saved', { name: String(out).split(/[\\/]/).pop() }), { kind: 'ok' });
}

/** Context-menu rows for an attachment (right-click, double-click). */
export function attachmentItems(el, icon) {
  return [
    { label: el.embedKind === 'presentation' ? t('lim.openEmbedded') : t('dnd.openFile'), icon: icon('dndOpenFile'), action: () => openAttachment(el) },   // package limits: embedded presentation
    { label: t('dnd.saveCopy'), icon: icon('saveAs'), action: () => saveAttachmentCopy(el) },
    { label: t('dnd.showPreview'), icon: icon('dndPreview'), checked: el.display !== 'icon', action: () => setDisplay(el, 'preview') },
    { label: t('dnd.showIcon'), icon: icon('attachFile'), checked: el.display === 'icon', action: () => setDisplay(el, 'icon') },
  ];
}
