// Whole pages: size, replacing, splitting, several on a sheet, booklets and posters, page labels,
// backgrounds and watermarks (and taking them out again), cropping, pictures of pages, printing.
import { t, getLanguage } from '../i18n.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';

const MM = 72 / 25.4;
export const PAPER = { A3: [297, 420], A4: [210, 297], A5: [148, 210], B4: [257, 364], B5: [182, 257], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8] };
const SPOTS = ['center', 'topLeft', 'top', 'topRight', 'left', 'right', 'bottomLeft', 'bottom', 'bottomRight', 'tile'];
const paperOptions = (more = []) => [...more, ...Object.entries(PAPER).map(([id, [w, h]]) => [id, `${id} (${w} × ${h} mm)`])];
/** A paper's size in points, lying or standing as `like` is (null: whatever the choice means). */
const paperPt = (id, like) => { const p = PAPER[id]; if (!p) return null; const [w, h] = p.map((v) => v * MM); return like && like.width > like.height ? [h, w] : [w, h]; };

/** Opens base64 PDF in the core for a moment. */
async function withFile(app, name, data, fn) {
  const doc = await app.core('pdf.open', { name, data });
  try { return await fn(doc); } finally { await app.core('pdf.close', { id: doc.id }).catch(() => {}); }
}

export function pagesPart(app, { ed, C, has, docName, parsePages, selectedPages, imagePage, panelState }) {
  const pagesField = (value = '') => ({ id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value, placeholder: t('pdf.allPages') });
  const pagesOf = (v) => (v.pages ? parsePages(v.pages, ed().pageCount) : undefined);
  const pickedText = () => (panelState.picked?.size ? [...panelState.picked].sort((a, b) => a - b).map((p) => p + 1).join(', ') : '');

  async function resize() {
    const e = ed();
    const p = e.doc.pages[e.page];
    const v = await formDialog({ title: t('pdf.resizePages'), icon: 'pdfResizePages', fields: [
      { id: 'paper', label: t('pdf.paperSize'), icon: 'paperSize', type: 'select', value: 'A4', options: paperOptions([['custom', t('pdf.customSize')]]) },
      { id: 'width', label: t('pdf.width'), icon: 'pdfFitWidth', type: 'number', value: Math.round(p.width / MM), min: 4, max: 5000, unit: 'mm' },
      { id: 'height', label: t('pdf.height'), icon: 'pdfFitPage', type: 'number', value: Math.round(p.height / MM), min: 4, max: 5000, unit: 'mm' },
      { id: 'mode', label: t('pdf.resize.content'), icon: 'resetSize', type: 'select', value: 'fit', options: [['fit', t('pdf.resize.fit')], ['keep', t('pdf.resize.keep')]] },
      { id: 'autoRotate', label: t('pdf.resize.turn'), icon: 'rotateRight', type: 'checkbox', value: true },
      pagesField(pickedText()),
    ], presets: { paper: Object.fromEntries(Object.entries(PAPER).map(([id, [width, height]]) => [id, { width, height }])) } });
    if (!v) return;
    await e.edit('resizePages', [{ op: 'resizePages', width: v.width * MM, height: v.height * MM, mode: v.mode, autoRotate: v.autoRotate, pages: pagesOf(v) }]);
  }

  async function replace() {
    const e = ed();
    const file = await app.chooseFile(['pdf']);
    if (!file) return;
    const count = await withFile(app, file.name, file.data, async (d) => d.pages.length);
    const v = await formDialog({ title: t('pdf.replacePages'), icon: 'pdfReplacePages', note: t('pdf.replacePages.note', { name: file.name, n: count }), fields: [
      { id: 'pages', label: t('pdf.replacePages.these'), icon: 'pagesPanel', value: pickedText() || String(e.page + 1), placeholder: '1-3, 5', autofocus: true },
      { id: 'from', label: t('pdf.replacePages.with'), icon: 'pdfInsertFile', value: '1', placeholder: '1-3, 5' },
    ] });
    if (!v) return;
    const pages = parsePages(v.pages, e.pageCount); const from = parsePages(v.from, count);
    if (pages.length && from.length) await e.edit('replacePages', [{ op: 'replacePages', data: file.data, pages, from }]);
  }

  // ── splitting

  async function split() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.split'), icon: 'pdfSplit', width: 520, fields: [
      { id: 'mode', label: t('pdf.splitMode'), icon: 'pdfSplit', type: 'select', value: 'every', options: [['every', t('pdf.split.every')], ['ranges', t('pdf.split.ranges')], ['size', t('pdf.split.size')], ...(e.doc.outline?.length ? [['outline', t('pdf.split.outline')]] : [])] },
      { id: 'n', label: t('pdf.split.pagesEach'), icon: 'pagesPanel', type: 'number', value: 1, min: 1, max: e.pageCount },
      { id: 'ranges', label: t('pdf.split.rangesLabel'), icon: 'pagesPanel', value: '', placeholder: '1-3; 4-6; 7-' },
      { id: 'mb', label: t('pdf.split.mb'), icon: 'pdfOptimize', type: 'number', value: 5, min: 0.05, max: 2000, step: 0.05, unit: 'MB' },
      { id: 'level', label: t('pdf.split.level'), icon: 'bookmark', type: 'number', value: 1, min: 1, max: 6 },
    ] });
    if (!v) return;
    const { id } = e.doc;
    let plan;
    if (v.mode === 'ranges') plan = String(v.ranges).split(';').map((part) => parsePages(part, e.pageCount)).filter((l) => l.length).map((l) => ({ from: l[0], to: l[l.length - 1] }));
    else plan = await app.core('pdf.splitPlan', { id, by: { every: 'pages', size: 'size', outline: 'outline' }[v.mode], every: Math.max(1, Math.round(v.n) || 1), bytes: Math.round((v.mb || 1) * 1048576), level: Math.max(1, Math.round(v.level) || 1) });
    if (!plan.length) return;
    const files = await app.core('pdf.split', { id, ranges: plan.map((p) => [p.from, p.to]) });
    const digits = String(files.length).length;
    const clean = (s) => String(s).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 80);
    const names = files.map((_, i) => `${docName()}-${String(i + 1).padStart(digits, '0')}${plan[i].name ? ` ${clean(plan[i].name)}` : ''}.pdf`);
    if (await toFolder(names.map((name, i) => ({ name, data: files[i] })))) app.notify('success', t('pdf.splitDone', { n: files.length }));
  }

  /** Files into a folder the person picks; without folders (the browser) a few open in tabs, more are downloaded. */
  async function toFolder(files) {
    const folder = await app.chooseFolder();
    if (folder) { for (const f of files) await app.writeFile(`${folder.replace(/[\\/]$/, '')}/${f.name}`, f.data); return true; }
    if (app.hasFolders()) return false; // the person pressed Cancel
    if (files.length <= 6 && files.every((f) => /\.pdf$/.test(f.name))) { for (const f of files) await app.openBytes(f.name, f.data); return true; }
    for (const f of files) { app.download(f.name, f.data); await new Promise((r) => { setTimeout(r, 150); }); }
    return true;
  }

  // ── laid out anew: several on a sheet, booklet, poster

  const firstSize = () => ed().doc.pages[0];
  async function impose(args, label) {
    const e = ed();
    app.notify('info', t('pdf.converting'));
    const data = await app.core('pdf.impose', { id: e.doc.id, ...args });
    await app.openBytes(`${docName()}-${label}.pdf`, data);
  }
  const marginField = (value) => ({ id: 'margin', label: t('pdf.margin'), icon: 'margins', type: 'number', value, min: 0, max: 60, unit: 'mm' });
  async function nup() {
    const v = await formDialog({ title: t('pdf.nup'), icon: 'pdfNup', fields: [
      { id: 'cols', label: t('pdf.nup.cols'), icon: 'columns', type: 'number', value: 2, min: 1, max: 20 },
      { id: 'rows', label: t('pdf.nup.rows'), icon: 'rowBelow', type: 'number', value: 2, min: 1, max: 20 },
      { id: 'order', label: t('pdf.nup.order'), icon: 'pdfTabOrder', type: 'select', value: 'across', options: [['across', t('pdf.nup.across')], ['down', t('pdf.nup.down')], ['acrossRtl', t('pdf.nup.acrossRtl')], ['downRtl', t('pdf.nup.downRtl')]] },
      { id: 'paper', label: t('pdf.paperSize'), icon: 'paperSize', type: 'select', value: 'A4', options: paperOptions() },
      { id: 'landscape', label: t('pdf.landscape'), icon: 'orientation', type: 'checkbox', value: false },
      marginField(6), { id: 'gap', label: t('pdf.nup.gap'), icon: 'lineSpacing', type: 'number', value: 3, min: 0, max: 60, unit: 'mm' },
      { id: 'border', label: t('pdf.nup.border'), icon: 'pdfSquare', type: 'checkbox', value: true },
      { id: 'notes', label: t('pdf.withNotes'), icon: 'comment', type: 'checkbox', value: true },
      pagesField(),
    ] });
    if (!v) return;
    const [w, h] = paperPt(v.paper, { width: v.landscape ? 2 : 1, height: v.landscape ? 1 : 2 });
    await impose({ mode: 'nup', cols: v.cols, rows: v.rows, order: v.order, width: w, height: h, margin: v.margin * MM, gap: v.gap * MM, border: v.border, notes: v.notes, pages: pagesOf(v) }, t('pdf.nup.name', { n: v.cols * v.rows }));
  }
  async function booklet() {
    const v = await formDialog({ title: t('pdf.booklet'), icon: 'pdfBooklet', note: t('pdf.booklet.note'), fields: [
      { id: 'paper', label: t('pdf.paperSize'), icon: 'paperSize', type: 'select', value: 'A4', options: paperOptions() },
      { id: 'sides', label: t('pdf.booklet.sides'), icon: 'pdfTwoPages', type: 'select', value: 'both', options: [['both', t('pdf.booklet.both')], ['front', t('pdf.booklet.front')], ['back', t('pdf.booklet.back')]] },
      { id: 'rtl', label: t('pdf.booklet.rtl'), icon: 'alignRight', type: 'checkbox', value: false },
      marginField(6), pagesField(),
    ] });
    if (!v) return;
    const [w, h] = paperPt(v.paper, { width: 2, height: 1 });
    await impose({ mode: 'booklet', width: w, height: h, rtl: v.rtl, sides: v.sides, margin: v.margin * MM, pages: pagesOf(v) }, t('pdf.booklet.name'));
  }
  async function poster() {
    const v = await formDialog({ title: t('pdf.poster'), icon: 'pdfPoster', note: t('pdf.poster.note'), fields: [
      { id: 'scale', label: t('pdf.poster.scale'), icon: 'zoomIn', type: 'number', value: 200, min: 10, max: 2000, unit: '%' },
      { id: 'paper', label: t('pdf.paperSize'), icon: 'paperSize', type: 'select', value: 'A4', options: paperOptions() },
      { id: 'landscape', label: t('pdf.landscape'), icon: 'orientation', type: 'checkbox', value: firstSize().width > firstSize().height },
      marginField(8), { id: 'overlap', label: t('pdf.poster.overlap'), icon: 'lineSpacing', type: 'number', value: 5, min: 0, max: 60, unit: 'mm' },
      { id: 'marks', label: t('pdf.poster.marks'), icon: 'crop', type: 'checkbox', value: true },
      pagesField(String(ed().page + 1)),
    ] });
    if (!v) return;
    const [w, h] = paperPt(v.paper, { width: v.landscape ? 2 : 1, height: v.landscape ? 1 : 2 });
    await impose({ mode: 'poster', scale: v.scale / 100, width: w, height: h, margin: v.margin * MM, overlap: v.overlap * MM, marks: v.marks, pages: pagesOf(v) }, t('pdf.poster.name'));
  }

  // ── labels, backgrounds, watermarks

  async function labels() {
    const e = ed();
    const { ranges } = await app.core('pdf.outlineLabels', { id: e.doc.id });
    const at = [...ranges].reverse().find((r) => r.page <= e.page) ?? { style: 'D', prefix: '', start: 1 };
    const v = await formDialog({ title: t('pdf.pageLabels'), icon: 'pdfPageLabels', note: t('pdf.pageLabels.note'), fields: [
      { id: 'page', label: t('pdf.pageLabels.from'), icon: 'goTo', type: 'number', value: e.page + 1, min: 1, max: e.pageCount },
      { id: 'style', label: t('pdf.pageLabels.style'), icon: 'listNumber', type: 'select', value: at.style, options: [['D', '1, 2, 3'], ['r', 'i, ii, iii'], ['R', 'I, II, III'], ['a', 'a, b, c'], ['A', 'A, B, C'], ['', t('pdf.pageLabels.none')]] },
      { id: 'prefix', label: t('pdf.bates.prefix'), icon: 'tag', value: at.prefix ?? '' },
      { id: 'start', label: t('pdf.startAt'), icon: 'slNumber', type: 'number', value: 1, min: 1, max: 100000 },
      { id: 'clear', label: t('pdf.pageLabels.clear'), icon: 'clear', type: 'checkbox', value: false },
    ] });
    if (!v) return;
    const page = Math.max(1, Math.min(e.pageCount, Math.round(v.page))) - 1;
    const next = v.clear ? [] : [...ranges.filter((r) => r.page !== page), { page, style: v.style, prefix: v.prefix, start: Math.max(1, Math.round(v.start)) }].sort((a, b) => a.page - b.page);
    if (next.length && next[0].page > 0) next.unshift({ page: 0, style: 'D', prefix: '', start: 1 });
    await e.edit('pageLabels', [{ op: 'setLabels', ranges: next }]);
  }

  async function background() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.background'), icon: 'pdfBackground', fields: [
      { id: 'what', label: t('pdf.background.what'), icon: 'pdfBackground', type: 'select', value: 'color', options: [['color', t('pdf.background.color')], ['picture', t('pdf.background.picture')]] },
      { id: 'color', label: t('slide.color'), icon: 'textColor', type: 'color', value: '#fff8e1' },
      { id: 'fit', label: t('pdf.background.fit'), icon: 'resetSize', type: 'select', value: 'fill', options: ['fill', 'fit', 'stretch'].map((k) => [k, t(`pdf.background.${k}`)]) },
      { id: 'opacity', label: t('pdf.opacity'), icon: 'opacity', type: 'number', value: 100, min: 5, max: 100, unit: '%' },
      pagesField(),
    ] });
    if (!v) return;
    const op = { op: 'background', opacity: (Number(v.opacity) || 100) / 100, pages: pagesOf(v) };
    if (v.what === 'picture') {
      const file = await app.choosePicture();
      if (!file) return;
      const p = await imagePage(file);
      Object.assign(op, { data: p.data, kind: p.kind, fit: v.fit });
    } else op.color = v.color || '#ffffff';
    await e.edit('background', [op]);
  }

  async function watermark() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.watermark'), icon: 'pdfWatermark', width: 520, fields: [
      { id: 'text', label: t('pdf.watermarkText'), icon: 'textTool', value: t('pdf.watermarkDefault'), autofocus: true },
      { id: 'picture', label: t('pdf.watermark.picture'), icon: 'picture', type: 'checkbox', value: false },
      { id: 'size', label: t('sheet.fmt.size'), icon: 'fontUp', type: 'number', value: 60, min: 6, max: 300, unit: 'pt' },
      { id: 'scale', label: t('pdf.watermark.scale'), icon: 'resetSize', type: 'number', value: 50, min: 5, max: 200, unit: '%' },
      { id: 'color', label: t('slide.color'), icon: 'textColor', type: 'color', value: '#c00000' },
      { id: 'opacity', label: t('pdf.opacity'), icon: 'opacity', type: 'number', value: 25, min: 5, max: 100, unit: '%' },
      { id: 'angle', label: t('slide.angle'), icon: 'rotateRight', type: 'number', value: 45, min: -180, max: 180, unit: '°' },
      { id: 'position', label: t('pdf.position'), icon: 'position', type: 'select', value: 'center', options: SPOTS.map((k) => [k, t(`pdf.spot.${k}`)]) },
      { id: 'under', label: t('pdf.watermark.under'), icon: 'sendBack', type: 'checkbox', value: false },
      pagesField(),
    ] });
    if (!v || (!v.text && !v.picture)) return;
    const op = { op: 'watermark', opacity: (Number(v.opacity) || 25) / 100, angle: Number(v.angle) || 0, position: v.position, under: v.under, pages: pagesOf(v) };
    if (v.picture) {
      const file = await app.choosePicture();
      if (!file) return;
      const p = await imagePage(file);
      Object.assign(op, { data: p.data, kind: p.kind, scale: (Number(v.scale) || 50) / 100 });
    } else Object.assign(op, { text: v.text, size: Number(v.size) || 60, color: v.color || '#c00000' });
    await e.edit('watermark', [op]);
  }

  async function removeMarks() {
    const e = ed();
    const have = await app.core('pdf.artifacts', { id: e.doc.id });
    const kinds = Object.entries(have).filter(([, n]) => n > 0);
    if (!kinds.length) { app.notify('info', t('pdf.removeMarks.none')); return; }
    const v = await formDialog({ title: t('pdf.removeMarks'), icon: 'pdfRemoveMarks', fields: [...kinds.map(([k, n]) => ({ id: k, label: `${t(`pdf.mark.${k}`, null, k)} (${n})`, icon: { watermark: 'pdfWatermark', background: 'pdfBackground' }[k.toLowerCase()] ?? 'pdfHeaderFooter', type: 'checkbox', value: true })), pagesField()] });
    const chosen = v ? kinds.map(([k]) => k).filter((k) => v[k]) : [];
    if (chosen.length) await e.edit('removeMarks', [{ op: 'removeArtifacts', kinds: chosen, pages: pagesOf(v) }]);
  }

  // ── cropping

  async function crop() {
    const e = ed();
    const p = e.doc.pages[e.page];
    const side = (id, label, max) => ({ id, label: t(label), icon: 'margins', type: 'number', value: 0, min: 0, max, unit: 'pt' });
    const v = await formDialog({ title: t('pdf.crop'), icon: 'crop', note: t('pdf.crop.note'), fields: [
      side('top', 'pdf.crop.top', p.height / 2), side('bottom', 'pdf.crop.bottom', p.height / 2), side('left', 'pdf.crop.left', p.width / 2), side('right', 'pdf.crop.right', p.width / 2),
      { id: 'auto', label: t('pdf.crop.white'), icon: 'pdfTrimWhite', type: 'checkbox', value: false },
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: pickedText() || `${e.page + 1}`, placeholder: '1-3, 5' },
    ] });
    if (!v) return;
    const pages = parsePages(v.pages, e.pageCount);
    const n = (k) => Math.max(0, Number(v[k]) || 0);
    if (v.auto) {
      const ops = [];
      for (const page of pages) { const box = await inkBox(e, page); if (box) ops.push({ op: 'crop', pages: [page], box }); }
      if (ops.length) await e.edit('crop', ops);
      return;
    }
    await e.edit('crop', pages.map((page) => { const q = e.doc.pages[page]; return { op: 'crop', pages: [page], box: [n('left'), n('top'), Math.max(10, q.width - n('left') - n('right')), Math.max(10, q.height - n('top') - n('bottom'))] }; }));
  }
  /** Where a page has anything on it, with a small margin. */
  async function inkBox(e, page) {
    const { width, height } = e.doc.pages[page];
    const img = new Image();
    img.src = `data:image/png;base64,${await e.pagePng(page, 1)}`;
    await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width; let y0 = c.height; let x1 = -1; let y1 = -1;
    for (let y = 0; y < c.height; y += 1) for (let x = 0; x < c.width; x += 1) { const k = (y * c.width + x) * 4; if (px[k + 3] > 8 && (px[k] < 246 || px[k + 1] < 246 || px[k + 2] < 246)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
    if (x1 < 0) return null;
    const k = width / c.width; const m = 6;
    const x = Math.max(0, x0 * k - m); const y = Math.max(0, y0 * k - m);
    return [x, y, Math.min(width, (x1 + 1) * k + m) - x, Math.min(height, (y1 + 1) * k + m) - y];
  }
  async function cropTo(e, page, rect) {
    e.ctx.setTool(e, 'select');
    const p = e.doc.pages[page];
    const x = Math.max(0, rect[0]); const y = Math.max(0, rect[1]);
    const box = [x, y, Math.min(p.width, rect[0] + rect[2]) - x, Math.min(p.height, rect[1] + rect[3]) - y];
    if (box[2] < 10 || box[3] < 10) return;
    if (await confirmDialog({ title: t('pdf.crop'), message: t('pdf.crop.ask'), icon: 'crop', yes: t('pdf.crop.yes') }) === 'yes') await e.edit('crop', [{ op: 'crop', pages: [page], box }]);
  }

  // ── pictures of pages

  async function toPictures(e, pages, { type = 'png', dpi = 150, quality = 0.9, gray = false } = {}) {
    const out = [];
    for (const p of pages) {
      let data = await e.pagePng(p, dpi / 72);
      if (type === 'jpg' || type === 'webp' || gray) {
        const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode();
        const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); if (gray) g.filter = 'grayscale(1)'; g.drawImage(img, 0, 0);
        data = c.toDataURL({ jpg: 'image/jpeg', webp: 'image/webp', png: 'image/png' }[type], quality).split(',')[1];
      }
      out.push({ page: p, data });
    }
    return out;
  }
  async function exportImage() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.exportImage'), icon: 'pdfExportImage', fields: [
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: pickedText() || String(e.page + 1), placeholder: t('pdf.allPages') },
      { id: 'type', label: t('pdf.data.format'), icon: 'picture', type: 'select', value: 'png', options: [['png', 'PNG'], ['jpg', 'JPEG'], ['webp', 'WebP']] },
      { id: 'dpi', label: t('pdf.exportImage.dpi'), icon: 'resetSize', type: 'number', value: 150, min: 36, max: 600, unit: 'dpi' },
      { id: 'quality', label: t('pdf.optimize.quality'), icon: 'opacity', type: 'number', value: 90, min: 10, max: 100, unit: '%' },
      { id: 'gray', label: t('pdf.exportImage.gray'), icon: 'pdfGray', type: 'checkbox', value: false },
    ] });
    if (!v) return;
    const pages = v.pages ? parsePages(v.pages, e.pageCount) : [...Array(e.pageCount).keys()];
    if (!pages.length) return;
    const list = await toPictures(e, pages, { ...v, quality: v.quality / 100 });
    const digits = String(e.pageCount).length;
    const named = list.map((x) => ({ name: `${docName()}-${String(x.page + 1).padStart(digits, '0')}.${v.type}`, data: x.data }));
    if (named.length === 1) await app.saveBytesAs(named[0].name, named[0].data, [{ name: v.type.toUpperCase(), extensions: [v.type] }]);
    else if (await toFolder(named)) app.notify('success', t('pdf.exportImage.done', { n: named.length }));
  }

  // ── printing

  /** Pages for the print window: { html, width, height } in millimetres. */
  async function printPlan(e, o = {}) {
    let doc = e.doc; let temp = [];
    const open = async (data) => { const d = await app.core('pdf.open', { name: 'print.pdf', data }); temp.push(d.id); return d; };
    try {
      let pages = o.pages ?? [...Array(doc.pages.length).keys()];
      if (o.odd) pages = pages.filter((p) => (o.odd === 'odd') === (p % 2 === 0));
      if (o.reverse) pages = [...pages].reverse();
      if (!pages.length) return null;
      const like = doc.pages[pages[0]];
      const size = o.paper && o.paper !== 'page' ? paperPt(o.paper, o.layout === 'booklet' ? { width: 2, height: 1 } : like) : null;
      const notes = o.notes !== 'none';
      if (o.layout && o.layout !== 'one') {
        const [width, height] = size ?? [like.width, like.height];
        const args = { booklet: { mode: 'booklet', rtl: o.rtl }, poster: { mode: 'poster', scale: (o.scale ?? 200) / 100, overlap: 14, marks: true } }[o.layout] ?? { mode: 'nup', cols: Number(o.layout.split('x')[0]), rows: Number(o.layout.split('x')[1]), border: o.border !== false };
        const turn = args.mode === 'nup' && (args.cols > args.rows) !== (width > height) && args.cols !== args.rows && like.width < like.height;
        doc = await open(await app.core('pdf.impose', { id: doc.id, pages, notes, width: turn ? height : width, height: turn ? width : height, margin: 14, ...args }));
        pages = [...Array(doc.pages.length).keys()];
      } else if (size || o.fit === 'actual') {
        doc = await open(await app.core('pdf.extract', { id: doc.id, pages }));
        pages = [...Array(doc.pages.length).keys()];
        if (size) doc = { ...doc, ...(await app.core('pdf.edit', { id: doc.id, ops: [{ op: 'resizePages', width: size[0], height: size[1], mode: o.fit === 'actual' ? 'keep' : 'fit' }] })) };
      }
      const first = doc.pages[pages[0]];
      // Sharp on paper, yet not too much for a long file.
      const dpi = o.dpi ?? (pages.length <= 24 ? 300 : pages.length <= 120 ? 200 : 144);
      const out = [];
      for (const i of pages) {
        const p = doc.pages[i];
        const scale = Math.min(dpi / 72, Math.sqrt(20e6 / (p.width * p.height)));
        const { png } = await app.core('pdf.render', { id: doc.id, page: i, scale, annots: notes });
        // A page lying the other way than the first is turned onto the paper.
        const turned = (p.width > p.height) !== (first.width > first.height);
        out.push(`<section class="print-pdf-page${turned ? ' turned' : ''}"><img src="data:image/png;base64,${png}" alt=""/></section>`);
      }
      const width = first.width / MM; const height = first.height / MM;
      const css = `html, body { margin: 0; background: #fff; } section { break-after: page; position: relative; width: ${width.toFixed(3)}mm; height: ${(height - 0.4).toFixed(3)}mm; overflow: hidden; display: flex; align-items: center; justify-content: center; } section:last-child { break-after: auto; } img { display: block;${o.gray ? " filter: grayscale(1);" : ""} max-width: 100%; max-height: 100%; width: 100%; height: 100%; object-fit: contain; } .turned img { position: absolute; left: 50%; top: 50%; width: ${(height - 0.4).toFixed(3)}mm; height: ${width.toFixed(3)}mm; max-width: none; max-height: none; transform: translate(-50%, -50%) rotate(90deg); }${o.gray ? ' img { filter: grayscale(1); }' : ''}`;
      const summary = o.notes === 'list' ? await notesSheet(e) : '';
      return { html: `<!doctype html><html lang="${getLanguage()}"><head><meta charset="utf-8"><style>${css}${summary ? ' .notes { display: block; font: 10pt sans-serif; padding: 12mm; box-sizing: border-box; height: auto; overflow: visible; } .notes table { border-collapse: collapse; width: 100%; } .notes td, .notes th { border: 0.2mm solid #999; padding: 1mm 1.5mm; text-align: left; vertical-align: top; }' : ''}</style></head><body>${out.join('')}${summary}</body></html>`, width, height, count: pages.length };
    } finally { for (const id of temp) await app.core('pdf.close', { id }).catch(() => {}); temp = []; }
  }
  async function notesSheet(e) {
    await e.loadAllAnnots();
    const rows = e.allAnnots().filter((a) => a.type !== 'link' && !a.state && (a.contents || a.replyTo));
    if (!rows.length) return '';
    return `<section class="notes"><h2>${escapeHtml(t('pdf.noteSummary.title'))}</h2><table><tr>${['pdf.page', 'doc.author', 'pdf.comment'].map((k) => `<th>${escapeHtml(t(k))}</th>`).join('')}</tr>${rows.map((a) => `<tr><td>${a.page + 1}</td><td>${escapeHtml(a.author ?? '')}</td><td>${escapeHtml(a.contents ?? '')}</td></tr>`).join('')}</table></section>`;
  }
  async function printSetup() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.printSetup'), icon: 'pdfPrintSetup', width: 520, note: t('pdf.printSetup.note'), ok: t('pdf.printSetup.go'), fields: [
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: pickedText(), placeholder: t('pdf.allPages') },
      { id: 'odd', label: t('pdf.print.which'), icon: 'pdfTwoPages', type: 'select', value: '', options: [['', t('pdf.allPages')], ['odd', t('pdf.print.odd')], ['even', t('pdf.print.even')]] },
      { id: 'layout', label: t('pdf.print.layout'), icon: 'pdfNup', type: 'select', value: 'one', options: [['one', t('pdf.print.one')], ...['2x1', '2x2', '3x2', '3x3', '4x4'].map((k) => [k, t('pdf.print.nup', { n: k.split('x').reduce((a, b) => a * b, 1) })]), ['booklet', t('pdf.booklet')], ['poster', t('pdf.poster')]] },
      { id: 'paper', label: t('pdf.paperSize'), icon: 'paperSize', type: 'select', value: 'page', options: paperOptions([['page', t('pdf.print.asPage')]]) },
      { id: 'fit', label: t('pdf.resize.content'), icon: 'resetSize', type: 'select', value: 'fit', options: [['fit', t('pdf.resize.fit')], ['actual', t('pdf.resize.keep')]] },
      { id: 'scale', label: t('pdf.poster.scale'), icon: 'zoomIn', type: 'number', value: 200, min: 10, max: 2000, unit: '%' },
      { id: 'notes', label: t('pdf.panel.annots'), icon: 'comment', type: 'select', value: 'page', options: [['page', t('pdf.print.notesOn')], ['none', t('pdf.print.notesOff')], ['list', t('pdf.print.notesList')]] },
      { id: 'reverse', label: t('pdf.print.reverse'), icon: 'pdfReverse', type: 'checkbox', value: false },
      { id: 'gray', label: t('pdf.exportImage.gray'), icon: 'pdfGray', type: 'checkbox', value: false },
    ] });
    if (!v) return;
    await app.print({ ...v, pages: v.pages ? parsePages(v.pages, e.pageCount) : undefined });
  }

  const reversePages = () => { const e = ed(); return e.edit('reorder', [{ op: 'reorder', order: [...Array(e.pageCount).keys()].reverse() }]); };

  return {
    commands: {
      'pdf.split': C('pdf.split', 'pdfSplit', split),
      'pdf.crop': C('pdf.crop', 'crop', crop),
      'pdf.watermark': C('pdf.watermark', 'pdfWatermark', watermark),
      'pdf.background': C('pdf.background', 'pdfBackground', background),
      'pdf.removeMarks': C('pdf.removeMarks', 'pdfRemoveMarks', removeMarks),
      'pdf.resizePages': C('pdf.resizePages', 'pdfResizePages', resize),
      'pdf.replacePages': C('pdf.replacePages', 'pdfReplacePages', replace),
      'pdf.reversePages': C('pdf.reversePages', 'pdfReverse', reversePages, { enabled: () => has() && ed().pageCount > 1 }),
      'pdf.nup': C('pdf.nup', 'pdfNup', nup),
      'pdf.booklet': C('pdf.booklet', 'pdfBooklet', booklet),
      'pdf.poster': C('pdf.poster', 'pdfPoster', poster),
      'pdf.pageLabels': C('pdf.pageLabels', 'pdfPageLabels', labels),
      'pdf.exportImage': C('pdf.exportImage', 'pdfExportImage', exportImage),
      'pdf.printSetup': C('pdf.printSetup', 'pdfPrintSetup', printSetup),
    },
    hooks: { cropTo },
    printPlan, toFolder, toPictures, selectedPages,
  };
}
