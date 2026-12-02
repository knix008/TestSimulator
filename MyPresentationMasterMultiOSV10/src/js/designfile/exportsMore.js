// package designfile — more File › Save As / Export formats:
//   PowerPoint 97-2003 (.ppt, core ppt writer), Outline / RTF, XPS / OpenXPS, PowerPoint Picture
//   Presentation, Strict Open XML (.pptx), slide pictures as GIF / TIFF / BMP / SVG / EMF, PDF with
//   options (bookmarks, tags, PDF/A-1b metadata, hidden slides / comments / ink), Save a Copy, and
//   embedding the deck's TrueType fonts (PPTX and .spch).
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml, uid } from '../core/util.js';
import { plainText, titleElement, walkElements, makeElement, sectionOf } from '../core/model.js';
import { openDialog, toast, alertBox, progressBox } from '../editor/dialogs.js';
import { h, select, check, seg } from '../editor/controls.js';
import * as P from '../io/platform.js';
import { slideToCanvas } from '../io/rasterize.js';
import { docToBundle } from '../io/document.js';
import { zipDeflate, rewriteZip } from './thmx.js';
import { encodeBmp, encodeTiff, encodeEmf } from './imgEncoders.js';
import { buildPdf } from './pdfAdvanced.js';
import { outlineRtf, strictPptx } from './exportCore.js';
export { outlineRtf, toStrictXml, strictPptx } from './exportCore.js';
import { fontInfo, embeddingAllowed, embedFontsInPptx, fontsUsed } from './fontEmbed.js';

const getMedia = (id) => store.media.get(id);
const safe = (s) => String(s || t('untitled')).replace(/[\\/:*?"<>|]+/g, '_');
const enc = new TextEncoder();
const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const done = (target) => toast(t('dlg.exported', { path: typeof target === 'string' ? target : target.download }), { kind: 'ok' });

/** Which slides: { range: 'all'|'current'|'selected', hidden } → slides. */
export function pickSlides({ range = 'all', hidden = false } = {}) {
  const d = store.doc;
  if (range === 'current') return [store.slide];
  if (range === 'selected') { const ids = new Set(store.slideSelection?.length ? store.slideSelection : [store.slideId]); return d.slides.filter((s) => ids.has(s.id)); }
  return d.slides.filter((s) => hidden || !s.hidden);
}
const slideTitle = (s, i) => { const te = titleElement(s); const tx = te ? plainText(te.text).split(/\r?\n/)[0].trim() : ''; return tx || `${t('menu.slide')} ${i + 1}`; };
const slideText = (s) => { const out = []; walkElements(s.elements, (e) => { if (e.text) out.push(plainText(e.text)); if (e.altText || e.alt) out.push(e.altText || e.alt); }); return out.join('\n').trim(); };

// ── .ppt (PowerPoint 97-2003) ──
export async function saveAsPpt() {
  const files = await import('../io/files.js');
  return files.saveAs('ppt');
}

// ── Outline / RTF (outlineRtf: exportCore.js) ──
export async function exportRtf() {
  const target = await P.pickSavePath(`${safe(store.doc.title)}.rtf`, [{ name: 'Rich Text Format', extensions: ['rtf'] }]);
  if (!target) return null;
  const bytes = enc.encode(outlineRtf(store.doc));
  await P.writeFile(target, bytes, 'application/rtf');
  done(target);
  return bytes;
}

// ── shared: a slide rendered to pixels ──
async function rasterSlide(s, width, { ink = true } = {}) {
  const src = ink ? s : { ...s, elements: s.elements.filter((e) => e.type !== 'ink') };
  return slideToCanvas(src, store.doc, getMedia, width, { background: '#ffffff' });
}
const canvasBytes = (cv, type, q = 0.9) => new Promise((res, rej) => cv.toBlob((b) => (b ? b.arrayBuffer().then((a) => res(new Uint8Array(a))) : rej(new Error('canvas export blocked'))), type, q));

// ── XPS / OpenXPS ──
export async function xpsBytes(slides, { open = false, scale = 2, raster = false, onProgress = () => {} } = {}) {
  const d = store.doc;
  const NS = open ? 'http://schemas.openxps.org/oxps/v1.0' : 'http://schemas.microsoft.com/xps/2005/06';
  const REL = open ? 'http://schemas.openxps.org/oxps/v1.0' : 'http://schemas.microsoft.com/xps/2005/06';
  const files = [];
  const W = d.size.w, H = d.size.h;
  const pages = [];
  // package limits: vector pages (Path / Glyphs / ImageBrush, fonts as obfuscated .odttf); raster: true = pictures
  const vx = raster ? null : (await import('../limits/xpsVector.js')).xpsWriter({ doc: d, NS, REL, fontInfo, lang: getLang() === 'ko' ? 'ko-KR' : 'en-US', css: (await import('../io/rasterize.js')).RASTER_CSS, mediaUrl: (id) => { const m = getMedia(id); if (!m || !m.mime?.startsWith('image/')) return ''; let b = ''; for (let k = 0; k < m.data.length; k += 0x8000) b += String.fromCharCode(...m.data.subarray(k, k + 0x8000)); return `data:${m.mime};base64,${btoa(b)}`; } });
  for (let i = 0; i < slides.length; i++) {
    onProgress(i / slides.length, i);
    const n = i + 1;
    const name = slideTitle(slides[i], d.slides.indexOf(slides[i]));
    if (vx) {
      const pg = await vx.page(slides[i], n, { name, help: slideText(slides[i]).slice(0, 2000) });
      files.push({ name: `Documents/1/Pages/${n}.fpage`, data: enc.encode(pg.fpage) });
      files.push({ name: `Documents/1/Pages/_rels/${n}.fpage.rels`, data: enc.encode(pg.rels) });
      pages.push(`<PageContent Source="Pages/${n}.fpage" Width="${W}" Height="${H}"><PageContent.LinkTargets><LinkTarget Name="Slide${n}"/></PageContent.LinkTargets></PageContent>`);
      continue;
    }
    const cv = await rasterSlide(slides[i], Math.round(W * scale));
    const png = await canvasBytes(cv, 'image/png');
    files.push({ name: `Documents/1/Resources/Images/${n}.png`, data: png, store: true });
    files.push({ name: `Documents/1/Pages/${n}.fpage`, data: enc.encode(`<FixedPage xmlns="${NS}" xmlns:x="http://schemas.microsoft.com/xps/2005/06/resourcedictionary-key" Width="${W}" Height="${H}" xml:lang="${getLang() === 'ko' ? 'ko-KR' : 'en-US'}"><Path Name="Slide${n}" AutomationProperties.Name="${escapeHtml(name)}" AutomationProperties.HelpText="${escapeHtml(slideText(slides[i]).slice(0, 2000))}" Data="M 0,0 L ${W},0 ${W},${H} 0,${H} Z"><Path.Fill><ImageBrush ImageSource="/Documents/1/Resources/Images/${n}.png" Viewbox="0,0,${cv.width},${cv.height}" ViewboxUnits="Absolute" Viewport="0,0,${W},${H}" ViewportUnits="Absolute" TileMode="None"/></Path.Fill></Path></FixedPage>`) });
    files.push({ name: `Documents/1/Pages/_rels/${n}.fpage.rels`, data: enc.encode(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="R1" Type="${REL}/required-resource" Target="../Resources/Images/${n}.png"/></Relationships>`) });
    pages.push(`<PageContent Source="Pages/${n}.fpage" Width="${W}" Height="${H}"><PageContent.LinkTargets><LinkTarget Name="Slide${n}"/></PageContent.LinkTargets></PageContent>`);
  }
  // document outline (bookmarks) in the DocumentStructure part
  const outline = slides.map((s, i) => `<OutlineEntry OutlineLevel="1" OutlineTarget="Pages/${i + 1}.fpage#Slide${i + 1}" Description="${escapeHtml(slideTitle(s, d.slides.indexOf(s)))}"/>`).join('');
  const SNS = open ? 'http://schemas.openxps.org/oxps/v1.0/documentstructure' : 'http://schemas.microsoft.com/xps/2005/06/documentstructure';
  files.unshift(
    { name: '[Content_Types].xml', data: enc.encode(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="tif" ContentType="image/tiff"/><Default Extension="odttf" ContentType="application/vnd.ms-package.obfuscated-opentype"/><Default Extension="fdseq" ContentType="application/vnd.ms-package.xps-fixeddocumentsequence+xml"/><Default Extension="fdoc" ContentType="application/vnd.ms-package.xps-fixeddocument+xml"/><Default Extension="fpage" ContentType="application/vnd.ms-package.xps-fixedpage+xml"/><Default Extension="struct" ContentType="application/vnd.ms-package.xps-documentstructure+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`) },
    { name: '_rels/.rels', data: enc.encode(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="R0" Type="${REL}/fixedrepresentation" Target="/FixedDocumentSequence.fdseq"/><Relationship Id="R1" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="/docProps/core.xml"/></Relationships>`) },
    { name: 'docProps/core.xml', data: enc.encode(`<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeHtml(d.title || '')}</dc:title><dc:creator>${escapeHtml(d.author || '')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created></cp:coreProperties>`) },
    { name: 'FixedDocumentSequence.fdseq', data: enc.encode(`<FixedDocumentSequence xmlns="${NS}"><DocumentReference Source="Documents/1/FixedDocument.fdoc"/></FixedDocumentSequence>`) },
    { name: 'Documents/1/FixedDocument.fdoc', data: enc.encode(`<FixedDocument xmlns="${NS}">${pages.join('')}</FixedDocument>`) },
    { name: 'Documents/1/_rels/FixedDocument.fdoc.rels', data: enc.encode(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="R1" Type="${REL}/documentstructure" Target="Structure/DocStructure.struct"/></Relationships>`) },
    { name: 'Documents/1/Structure/DocStructure.struct', data: enc.encode(`<DocumentStructure xmlns="${SNS}"><DocumentStructure.Outline><DocumentOutline xml:lang="${getLang() === 'ko' ? 'ko-KR' : 'en-US'}">${outline}</DocumentOutline></DocumentStructure.Outline></DocumentStructure>`) },
  );
  if (vx) files.push(...vx.parts());
  return zipDeflate(files);
}
export async function exportXps({ open = false } = {}) {
  const o = await rangeDialog(t(open ? 'cmd.dfExportOxps' : 'cmd.dfExportXps'), open ? 'dfXps' : 'dfXps');
  if (!o) return null;
  const ext = open ? 'oxps' : 'xps';
  const target = await P.pickSavePath(`${safe(store.doc.title)}.${ext}`, [{ name: open ? 'OpenXPS' : 'XPS', extensions: [ext] }]);
  if (!target) return null;
  const pg = progressBox(t('dlg.exporting'));
  try {
    const bytes = await xpsBytes(o.slides, { open, onProgress: (k, i) => pg.set(k, t('dlg.rendering', { n: i + 1, total: o.slides.length })) });
    await P.writeFile(target, bytes, open ? 'application/oxps' : 'application/vnd.ms-xpsdocument');
    done(target);
    return bytes;
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return null; } finally { pg.close(); }
}

// ── range dialog (slides, hidden) ──
function rangeDialog(title, ic, extra = null) {
  const st = { range: 'all', hidden: false };
  const body = form(
    frow(t('dlg.range'), select([{ value: 'all', label: t('dlg.rangeAll') }, { value: 'current', label: t('dlg.rangeCurrent') }, { value: 'selected', label: t('df.rangeSelected') }], 'all', (v) => { st.range = v; })),
    frow('', check(t('dlg.includeHidden'), false, (v) => { st.hidden = v; })),
    ...(extra ? extra(st) : []),
  );
  return openDialog({ id: 'df-range', title, icon: ic, size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.export'), primary: true, icon: 'export', action: () => ({ ...st, slides: pickSlides(st) }) }] }).result;
}

// ── PowerPoint Picture Presentation ──
/** A copy of the deck where each slide is one picture (notes, transitions and timings kept). */
export async function pictureDeck(slides, { scale = 2, onProgress = () => {} } = {}) {
  const d = store.doc;
  const media = new Map();
  const out = JSON.parse(JSON.stringify(d));
  out.slides = [];
  for (let i = 0; i < slides.length; i++) {
    onProgress(i / slides.length, i);
    const cv = await rasterSlide(slides[i], Math.round(d.size.w * scale));
    const png = await canvasBytes(cv, 'image/png');
    const id = uid('m');
    media.set(id, { mime: 'image/png', name: `slide${i + 1}.png`, data: png });
    out.media[id] = { mime: 'image/png', name: `slide${i + 1}.png` };
    const s = slides[i];
    const img = makeElement('image', { name: `Slide ${i + 1}`, x: 0, y: 0, w: d.size.w, h: d.size.h, media: id, altText: slideText(s).slice(0, 1000) });
    out.slides.push({ id: s.id, layout: s.layout, master: s.master, background: { type: 'solid', color: '#ffffff' }, hidden: !!s.hidden, hideMaster: true, elements: [img], notes: s.notes || '', transition: JSON.parse(JSON.stringify(s.transition)), animations: [], comments: [] });
  }
  out.sections = (d.sections || []).filter((x) => out.slides.some((s) => s.id === x.start));
  return { doc: out, media };
}
export async function exportPicturePresentation() {
  const target = await P.pickSavePath(`${safe(store.doc.title)}.pptx`, P.FILTERS.pptxSave);
  if (!target) return null;
  const pg = progressBox(t('dlg.exporting'));
  try {
    const { doc, media } = await pictureDeck(store.doc.slides, { onProgress: (k, i) => pg.set(k * 0.9, t('dlg.rendering', { n: i + 1, total: store.doc.slides.length })) });
    const bytes = await P.packBundle(docToBundle(doc, media), 'pptx');
    await P.writeFile(target, bytes, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    done(target);
    return bytes;
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return null; } finally { pg.close(); }
}

// ── Strict Open XML (toStrictXml / strictPptx: exportCore.js) ──
export async function exportStrictPptx() {
  const target = await P.pickSavePath(`${safe(store.doc.title)}.pptx`, [{ name: 'Strict Open XML Presentation', extensions: ['pptx'] }]);
  if (!target) return null;
  const pg = progressBox(t('dlg.exporting'));
  try {
    const { forExport } = await import('../io/formats.js');
    let bytes = await P.packBundle(docToBundle(await forExport(store.doc), store.media), 'pptx');
    bytes = await strictPptx(bytes);
    await P.writeFile(target, bytes, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    done(target);
    return bytes;
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return null; } finally { pg.close(); }
}

// ── slide pictures: GIF / TIFF / BMP / SVG / EMF ──
export const IMAGE_FORMATS = { gif: 'image/gif', tiff: 'image/tiff', bmp: 'image/bmp', svg: 'image/svg+xml', emf: 'image/emf' };
export async function slideImageBytes(s, fmt, scale = 1) {
  const d = store.doc;
  if (fmt === 'svg') {
    const { vectorSvg } = await import('../pictures/vectorSvg.js');
    const dataUrl = (id) => { const m = getMedia(id); if (!m) return ''; let b = ''; for (let i = 0; i < m.data.length; i += 0x8000) b += String.fromCharCode(...m.data.subarray(i, i + 0x8000)); return `data:${m.mime};base64,${btoa(b)}`; };
    const { svg } = vectorSvg({ doc: d, slide: s, mediaUrl: dataUrl, box: { x: 0, y: 0, w: d.size.w, h: d.size.h }, scale });
    return enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n${svg}`);
  }
  const cv = await rasterSlide(s, Math.round(d.size.w * scale));
  const g = cv.getContext('2d');
  const px = g.getImageData(0, 0, cv.width, cv.height).data;
  if (fmt === 'bmp') return encodeBmp(px, cv.width, cv.height);
  if (fmt === 'tiff') return encodeTiff(px, cv.width, cv.height, Math.round(96 * scale));
  if (fmt === 'emf') return encodeEmf(px, cv.width, cv.height, { destW: d.size.w, destH: d.size.h });
  if (fmt === 'gif') { const { GifWriter } = await import('../media/gifEncoder.js'); const w = new GifWriter(cv.width, cv.height, { loop: null }); w.addFrame(px, 0); return w.finish(); }
  throw new Error(`unknown format ${fmt}`);
}
export async function exportSlideImages(fmt) {
  const st0 = { scale: 1 };
  const o = await rangeDialog(t(`cmd.dfExport${fmt[0].toUpperCase()}${fmt.slice(1)}`), 'png', fmt === 'svg' || fmt === 'emf' ? null : (st) => { st.scale = 1; return [frow(t('dlg.scaleFactor'), select([1, 1.5, 2, 3].map((v) => ({ value: String(v), label: `${v}× (${Math.round(store.doc.size.w * v)}×${Math.round(store.doc.size.h * v)})` })), '1', (v) => { st.scale = Number(v); }))]; });
  if (!o || !o.slides.length) return null;
  const scale = o.scale || st0.scale;
  const ext = fmt === 'tiff' ? 'tif' : fmt;
  let dir = null;
  if (P.isDesktop && o.slides.length > 1) { dir = await P.pickFolder(); if (!dir) return null; }
  const pg = progressBox(t('dlg.exporting'));
  const out = [];
  try {
    for (let i = 0; i < o.slides.length; i++) {
      if (pg.signal.aborted) return null;
      pg.set(i / o.slides.length, t('dlg.rendering', { n: i + 1, total: o.slides.length }));
      const bytes = await slideImageBytes(o.slides[i], fmt, scale);
      const name = `${safe(store.doc.title)}-${String(store.doc.slides.indexOf(o.slides[i]) + 1).padStart(2, '0')}.${ext}`;
      if (dir) await P.writeFile(P.joinPath(dir, name), bytes, IMAGE_FORMATS[fmt]);
      else out.push({ name, data: bytes });
    }
    if (!dir) {
      if (out.length === 1) { const tg = await P.pickSavePath(out[0].name, [{ name: fmt.toUpperCase(), extensions: [ext] }]); if (!tg) return null; await P.writeFile(tg, out[0].data, IMAGE_FORMATS[fmt]); done(tg); }
      else { const tg = await P.pickSavePath(`${safe(store.doc.title)}-${ext}.zip`, P.FILTERS.zip); if (!tg) return null; await P.writeFile(tg, await zipDeflate(out), 'application/zip'); done(tg); }
    } else done(dir);
    return out;
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return null; } finally { pg.close(); }
}

// ── PDF with options ──
export async function pdfOptionsDialog() {
  const d = store.doc;
  const st = { range: 'all', hidden: false, comments: false, ink: true, bookmarks: d.sections?.length ? 'sections' : 'slides', tags: true, pdfa: false, quality: 'standard' };
  const body = form(
    frow(t('dlg.range'), select([{ value: 'all', label: t('dlg.rangeAll') }, { value: 'current', label: t('dlg.rangeCurrent') }, { value: 'selected', label: t('df.rangeSelected') }], 'all', (v) => { st.range = v; })),
    frow(t('df.pdf.include'), h('div', { class: 'df-col' },
      (() => { const c = check(t('dlg.includeHidden'), false, (v) => { st.hidden = v; }); c.classList.add('df-pdf-hidden'); return c; })(),
      (() => { const c = check(t('df.pdf.comments'), false, (v) => { st.comments = v; }); c.classList.add('df-pdf-comments'); return c; })(),
      (() => { const c = check(t('df.pdf.ink'), true, (v) => { st.ink = v; }); c.classList.add('df-pdf-ink'); return c; })())),
    frow(t('df.pdf.bookmarks'), (() => { const s = seg([{ value: 'none', label: t('df.pdf.bmNone') }, { value: 'slides', label: t('df.pdf.bmSlides') }, { value: 'sections', label: t('df.pdf.bmSections') }], st.bookmarks, (v) => { st.bookmarks = v; }); s.classList.add('df-pdf-bm'); return s; })()),
    frow(t('df.pdf.nonPrint'), h('div', { class: 'df-col' },
      (() => { const c = check(t('df.pdf.tags'), true, (v) => { st.tags = v; }); c.classList.add('df-pdf-tags'); return c; })(),
      (() => { const c = check(t('df.pdf.pdfa'), false, (v) => { st.pdfa = v; }); c.classList.add('df-pdf-pdfa'); return c; })())),
    frow(t('df.pdf.quality'), (() => { const s = seg([{ value: 'standard', label: t('df.pdf.qStd') }, { value: 'min', label: t('df.pdf.qMin') }], 'standard', (v) => { st.quality = v; }); s.classList.add('df-pdf-q'); return s; })()),
  );
  const ok = await openDialog({ id: 'df-pdf', title: t('cmd.dfExportPdfOptions'), icon: 'pdf', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.export'), primary: true, icon: 'pdf', value: true }] }).result;
  if (!ok) return null;
  return exportPdfWith(st);
}
export async function pdfBytes(st, onProgress = () => {}) {
  const d = store.doc;
  const slides = st.slides || pickSlides(st);   // st.slides: package exportdoc (any page range)
  const scale = st.quality === 'min' ? 1 : 2;
  const pages = [];
  const k = 72 / 96;   // px → pt
  for (let i = 0; i < slides.length; i++) {
    onProgress(i / slides.length, i);
    const s = slides[i];
    const cv = await rasterSlide(s, Math.round(d.size.w * scale), { ink: st.ink });
    const jpeg = await canvasBytes(cv, 'image/jpeg', st.quality === 'min' ? 0.7 : 0.92);
    const idx = d.slides.indexOf(s);
    pages.push({
      jpeg, width: cv.width, height: cv.height, wPt: d.size.w * k, hPt: d.size.h * k,
      title: `${idx + 1}. ${slideTitle(s, idx)}`, section: sectionOf(d, s.id)?.name || '', alt: slideText(s) || slideTitle(s, idx),
      comments: st.comments ? (s.comments || []).map((c) => ({ x: (c.x || 0) * k, y: (c.y || 0) * k, author: c.author || '', text: [c.text, ...(c.replies || []).map((r) => `${r.author || ''}: ${r.text}`)].join('\n') })) : [],
    });
  }
  return buildPdf(pages, { title: d.title || t('untitled'), author: d.author || '', subject: d.properties?.subject || '', keywords: d.properties?.keywords || '', lang: getLang() === 'ko' ? 'ko-KR' : 'en-US', pdfa: st.pdfa, bookmarks: st.bookmarks, tags: st.tags });
}
export async function exportPdfWith(st) {
  const target = await P.pickSavePath(`${safe(store.doc.title)}.pdf`, P.FILTERS.pdf);
  if (!target) return null;
  const pg = progressBox(t('dlg.exporting'));
  try {
    const bytes = await pdfBytes(st, (k, i) => pg.set(k, t('dlg.rendering', { n: i + 1, total: pickSlides(st).length })));
    await P.writeFile(target, bytes, 'application/pdf');
    done(target);
    return bytes;
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return null; } finally { pg.close(); }
}

// ── Save a Copy (the open document keeps its own file and state) ──
export async function saveACopy() {
  const F = await import('../io/formats.js');
  const formats = [{ value: 'myspeech', label: 'MySpeechMaster (.spch)', ext: 'spch' }, ...F.SAVE_FORMATS.map((f) => ({ value: f.id, label: `${t(f.label)} (.${f.ext})`, ext: f.ext }))];
  const st = { format: 'myspeech' };
  const body = form(frow(t('df.copyFormat'), (() => { const s = select(formats, 'myspeech', (v) => { st.format = v; }); s.classList.add('df-copy-format'); return s; })()), h('div', { class: 'dlg-hint', text: t('df.copyHint') }));
  const ok = await openDialog({ id: 'df-copy', title: t('cmd.dfSaveCopy'), icon: 'saveAs', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.save'), primary: true, icon: 'save', value: true }] }).result;
  if (!ok) return null;
  const fmt = formats.find((f) => f.value === st.format);
  const stem = store.filePath ? store.filePath.split(/[\\/]/).pop().replace(/\.[^.]+$/, '') : safe(store.doc.title);
  const target = await P.pickSavePath(`${t('df.copyOf', { name: stem })}.${fmt.ext}`, [{ name: fmt.label, extensions: [fmt.ext] }]);
  if (!target) return null;
  const pg = progressBox(t('dlg.saving'), { cancellable: false });
  try {
    const doc = st.format === 'myspeech' ? store.doc : await F.forExport(store.doc);
    const bundle = docToBundle(doc, store.media);
    const written = await P.saveDocument(target, st.format, bundle);
    toast(t('msg.saved', { name: typeof written === 'string' ? written.split(/[\\/]/).pop() : written }), { kind: 'ok' });
    return written;
  } catch (e) { alertBox(t('msg.saveFailed', { msg: e.message || e }), { kind: 'error' }); return null; } finally { pg.close(); }
}

// ── font embedding ──
/** Local TrueType files of the deck's fonts that may be embedded: [{ family, style, ttf, permission }] + skipped. */
export async function collectFonts(doc = store.doc) {
  const families = fontsUsed(doc);
  const found = [], skipped = [];
  const take = (family, bytes) => {
    try {
      const info = fontInfo(bytes);
      if (!info.trueType) { skipped.push({ family, why: 'notTrueType' }); return; }
      if (!embeddingAllowed(info.fsType)) { skipped.push({ family, why: 'restricted' }); return; }
      if (!found.some((f) => f.family === family && f.style === info.style)) found.push({ family, style: info.style, ttf: bytes, fsType: info.fsType });
    } catch (e) { skipped.push({ family, why: String(e.message || e) }); }
  };
  if (P.isDesktop) {
    let files = [];
    try { files = await P.invoke('extras_font_files', { families }); } catch { files = []; }
    for (const f of files) {
      if (!/\.ttf$/i.test(f.path)) { if (!found.some((x) => x.family === f.family)) skipped.push({ family: f.family, why: 'notTrueType' }); continue; }
      try { take(f.family, await P.readFile(f.path)); } catch { skipped.push({ family: f.family, why: 'unreadable' }); }
    }
  } else if (typeof window !== 'undefined' && window.queryLocalFonts) {
    try {
      const all = await window.queryLocalFonts();
      for (const fam of families) for (const fd of all.filter((x) => x.family.toLowerCase() === fam.toLowerCase())) take(fam, new Uint8Array(await (await fd.blob()).arrayBuffer()));
    } catch { /* permission refused */ }
  }
  for (const fam of families) if (!found.some((f) => f.family === fam) && !skipped.some((s) => s.family === fam)) skipped.push({ family: fam, why: 'notFound' });
  return { found, skipped };
}
/** .spch: put the fonts into the document (media + doc.embeddedFonts) before it is written. */
export async function prepareEmbeddedFonts() {
  const { found } = await collectFonts();
  const list = [];
  for (const f of found) {
    const old = (store.doc.embeddedFonts || []).find((x) => x.family === f.family && x.style === f.style && store.media.get(x.media));
    const id = old?.media || store.addMedia(f.ttf, 'font/ttf', `${f.family}-${f.style}.ttf`);
    list.push({ family: f.family, style: f.style, media: id });
  }
  for (const f of store.doc.embeddedFonts || []) if (f.dropped && store.media.get(f.media) && !list.some((x) => x.family === f.family && x.style === f.style)) list.push(f);   // package limits: dropped font files stay
  store.doc.embeddedFonts = list;
  return list;
}
/** PPTX bytes with the fonts embedded. */
export async function pptxWithFonts(bytes) {
  const { found } = await collectFonts();
  // package limits: dropped font files kept in the document go into the PowerPoint file too
  for (const f of store.doc.embeddedFonts || []) {
    const m = f.dropped && store.media.get(f.media);
    if (!m || found.some((x) => x.family === f.family && x.style === f.style)) continue;
    try { const info = fontInfo(m.data); if (info.trueType && embeddingAllowed(info.fsType)) found.push({ family: f.family, style: f.style, ttf: m.data, fsType: info.fsType }); } catch { /* not a TrueType file */ }
  }
  return embedFontsInPptx(bytes, found, rewriteZip);
}
/** Registers the fonts embedded in an opened .spch (FontFace), so the deck shows in them here too. */
export async function registerEmbeddedFonts(doc = store.doc) {
  if (typeof FontFace === 'undefined' || !doc?.embeddedFonts?.length) return 0;
  let n = 0;
  for (const f of doc.embeddedFonts) {
    const m = store.media.get(f.media);
    if (!m) continue;
    try {
      const ff = new FontFace(f.family, m.data, { weight: /bold/i.test(f.style) ? '700' : '400', style: /italic/i.test(f.style) ? 'italic' : 'normal' });
      await ff.load(); document.fonts.add(ff); n++;
    } catch { /* bad font */ }
  }
  return n;
}
