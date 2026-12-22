// Print production and work on many files: the boxes of a page, printer's marks, lines too thin to print,
// colours in grey or in inks, the plates of a page (with overprinting), see-through places, headers and
// footers (with saved settings, changed later), Bates numbers across files, steps run over many files,
// portfolios, files of any kind joined into one PDF, and text recognition with a review of doubtful words.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { formDialog, openDialog } from './pdfdialog.js';
import { convertBytes, kindOfFile } from '../suite/convert.js';

const MM = 72 / 25.4;
const mm = (pt) => Math.round((pt / MM) * 10) / 10;
const PRESETS = 'myomnidocs.pdf.headerFooterPresets';
const REVIEW = 'myomnidocs.pdf.ocrReview';
const store = () => globalThis.localStorage;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const OTHER_FILES = ['pdf', 'docx', 'doc', 'odt', 'hwp', 'hwpx', 'rtf', 'txt', 'md', 'html', 'xlsx', 'xls', 'ods', 'csv', 'pptx', 'ppt', 'odp', 'png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'];

export function prodPart(app, { ed, C, has, docName, parsePages, imagePage }) {
  const pagesField = (value = '') => ({ id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value, placeholder: t('pdf.allPages') });
  const pagesOf = (v) => (v.pages ? parsePages(v.pages, ed().pageCount) : undefined);
  const lastNote = (e, op) => e.doc.notes?.filter((n) => n.op === op).pop();

  // ───────────────────────── boxes and marks

  async function pageBoxes() {
    const e = ed();
    const b = await app.core('pdf.boxes', { id: e.doc.id, page: e.page });
    const own = new Set(b.own);
    const fields = [];
    for (const k of ['trim', 'bleed', 'art']) {
      const r = b[k];
      fields.push({ type: 'tab', id: k, label: t(`pdf.box.${k}`), icon: { trim: 'pdfPageBoxes', bleed: 'pdfBleed', art: 'pdfArtBox' }[k] },
        { id: `${k}On`, label: t('pdf.box.use'), icon: 'check', type: 'checkbox', value: own.has(k) },
        { id: `${k}L`, label: t('pdf.box.left'), icon: 'alignLeft', type: 'number', value: mm(r[0]), min: 0, unit: 'mm' },
        { id: `${k}T`, label: t('pdf.box.top'), icon: 'moveUp', type: 'number', value: mm(r[1]), min: 0, unit: 'mm' },
        { id: `${k}W`, label: t('pdf.box.width'), icon: 'sizeWidth', type: 'number', value: mm(r[2]), min: 1, unit: 'mm' },
        { id: `${k}H`, label: t('pdf.box.height'), icon: 'sizeHeight', type: 'number', value: mm(r[3]), min: 1, unit: 'mm' });
    }
    fields.push({ type: 'tab', id: 'where', label: t('pdf.pages'), icon: 'pagesPanel' }, pagesField(`${e.page + 1}`));
    const v = await formDialog({ title: t('pdf.pageBoxes'), icon: 'pdfPageBoxes', width: 520, note: t('pdf.pageBoxes.note'), fields });
    if (!v) return;
    const op = { op: 'setBoxes', pages: pagesOf(v) };
    for (const k of ['trim', 'bleed', 'art']) op[k] = v[`${k}On`] ? [v[`${k}L`], v[`${k}T`], v[`${k}W`], v[`${k}H`]].map((x) => Number(x) * MM) : null;
    await e.edit('setBoxes', [op]);
  }

  async function printerMarks() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.printerMarks'), icon: 'pdfPrinterMarks', note: t('pdf.printerMarks.note'), fields: [
      { id: 'crop', label: t('pdf.marks.crop'), icon: 'pdfCropBox', type: 'checkbox', value: true },
      { id: 'bleed', label: t('pdf.marks.bleed'), icon: 'pdfBleed', type: 'checkbox', value: true },
      { id: 'registration', label: t('pdf.marks.registration'), icon: 'pdfRegistration', type: 'checkbox', value: true },
      { id: 'colorBars', label: t('pdf.marks.colorBars'), icon: 'pdfColorBars', type: 'checkbox', value: true },
      { id: 'pageInfo', label: t('pdf.marks.pageInfo'), icon: 'info', type: 'checkbox', value: true },
      { id: 'bleedSize', label: t('pdf.marks.bleedSize'), icon: 'pdfBleed', type: 'number', value: 3, min: 0, max: 25, unit: 'mm' },
      pagesField(),
    ] });
    if (!v) return;
    await e.edit('printerMarks', [{ op: 'printerMarks', crop: v.crop, bleed: v.bleed, registration: v.registration, colorBars: v.colorBars, pageInfo: v.pageInfo, bleedSize: Number(v.bleedSize) * MM, label: e.doc.name ?? docName(), date: today(), pages: pagesOf(v) }]);
  }

  async function fixHairlines() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.fixHairlines'), icon: 'pdfHairlines', note: t('pdf.fixHairlines.note'), fields: [
      { id: 'below', label: t('pdf.hairline.below'), icon: 'lineWeight', type: 'number', value: 0.25, min: 0, max: 5, step: 0.05, unit: 'pt' },
      { id: 'width', label: t('pdf.hairline.width'), icon: 'pdfHairlines', type: 'number', value: 0.5, min: 0.05, max: 5, step: 0.05, unit: 'pt' },
      pagesField(),
    ] });
    if (!v) return;
    if (!(await e.edit('fixHairlines', [{ op: 'fixHairlines', below: Number(v.below), width: Number(v.width), pages: pagesOf(v) }]))) return;
    app.notify('success', t('pdf.fixHairlines.done', { n: lastNote(e, 'fixHairlines')?.fixed ?? 0 }));
  }

  async function convertColors() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.convertColors'), icon: 'pdfConvertColors', note: t('pdf.convertColors.note'), fields: [
      { id: 'to', label: t('pdf.convertColors.to'), icon: 'palette', type: 'select', value: 'gray', options: [['gray', t('pdf.convertColors.gray')], ['cmyk', t('pdf.convertColors.cmyk')]] },
      pagesField(),
    ] });
    if (!v) return;
    await e.edit('convertColors', [{ op: 'convertColors', to: v.to, pages: pagesOf(v) }]);
  }

  // ───────────────────────── plates and see-through places

  async function outputPreview() {
    const e = ed();
    let over = true;
    let r = await app.core('pdf.separations', { id: e.doc.id, page: e.page, scale: 1, overprint: over });
    const shown = new Set(r.inks.map((x) => x.name));
    const plates = async () => Promise.all(r.plates.map(async (png) => {
      const img = new Image(); img.src = `data:image/png;base64,${png}`; await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: r.width, height: r.height }); const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, r.width, r.height).data;
    }));
    let data = await plates();
    const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    const draw = (box) => {
      const c = box.querySelector('canvas');
      Object.assign(c, { width: r.width, height: r.height });
      const g = c.getContext('2d');
      if (shown.size === r.inks.length) { const img = new Image(); img.onload = () => g.drawImage(img, 0, 0); img.src = `data:image/png;base64,${r.preview}`; return; }
      // Some inks only: each one laid over white, as it prints.
      const out = g.createImageData(r.width, r.height);
      const looks = r.inks.map((x) => hex(x.color));
      for (let i = 0; i < r.width * r.height; i += 1) {
        const px = [1, 1, 1];
        r.inks.forEach((ink, k) => { if (!shown.has(ink.name)) return; const a = 1 - data[k][i * 4] / 255; for (let j = 0; j < 3; j += 1) px[j] *= 1 - a * (1 - looks[k][j]); });
        out.data.set([px[0] * 255, px[1] * 255, px[2] * 255, 255], i * 4);
      }
      g.putImageData(out, 0, 0);
    };
    const list = () => r.inks.map((x) => `<label class="pdf-ink-row"><input type="checkbox" data-ink="${escapeHtml(x.name)}" ${shown.has(x.name) ? 'checked' : ''}/><i class="pdf-ink-swatch" style="background:${x.color}"></i><span>${escapeHtml(x.name)}</span><span class="pdf-ink-at" data-at="${escapeHtml(x.name)}"></span><span class="nav-meta">${x.coverage}%</span></label>`).join('');
    await openDialog({
      id: 'separations', title: t('pdf.outputPreview'), icon: 'pdfSeparations', width: 860,
      body: `<div class="pdf-sep"><div class="pdf-sep-view"><canvas></canvas></div><div class="pdf-sep-side"><div class="pdf-ink-list">${list()}</div>
        <label class="pdf-ink-row"><input type="checkbox" data-over checked/><span>${escapeHtml(t('pdf.outputPreview.overprint'))}</span></label>
        <div class="pdf-sep-tac">${escapeHtml(t('pdf.outputPreview.tac', { n: r.tac }))}</div><div class="pdf-sep-at muted"></div></div></div>`,
      buttons: [{ id: 'ok', label: t('action.close'), icon: 'check', primary: true }],
      onMount: (box) => {
        draw(box);
        box.addEventListener('change', async (event) => {
          const el = event.target;
          if (el.dataset.ink) { if (el.checked) shown.add(el.dataset.ink); else shown.delete(el.dataset.ink); draw(box); return; }
          if (el.matches('[data-over]')) {
            over = el.checked;
            r = await app.core('pdf.separations', { id: e.doc.id, page: e.page, scale: 1, overprint: over });
            data = await plates();
            box.querySelector('.pdf-sep-tac').textContent = t('pdf.outputPreview.tac', { n: r.tac });
            draw(box);
          }
        });
        // The inks under the pointer.
        box.querySelector('canvas').addEventListener('pointermove', (event) => {
          const c = event.currentTarget; const b = c.getBoundingClientRect();
          const x = Math.floor(((event.clientX - b.left) / b.width) * r.width); const y = Math.floor(((event.clientY - b.top) / b.height) * r.height);
          if (x < 0 || y < 0 || x >= r.width || y >= r.height) return;
          let sum = 0;
          r.inks.forEach((ink, k) => { const v = Math.round(100 - (data[k][(y * r.width + x) * 4] / 255) * 100); sum += v; const at = box.querySelector(`[data-at="${CSS.escape(ink.name)}"]`); if (at) at.textContent = `${v}%`; });
          box.querySelector('.pdf-sep-at').textContent = t('pdf.outputPreview.here', { n: sum });
        });
      },
    });
  }

  async function flattenPreview() {
    const e = ed();
    const { rects } = await app.core('pdf.transparency', { id: e.doc.id, page: e.page });
    const { png } = await app.core('pdf.render', { id: e.doc.id, page: e.page, scale: 1, annots: true });
    const p = e.doc.pages[e.page];
    const answer = await openDialog({
      id: 'flatten', title: t('pdf.flattenPreview'), icon: 'pdfFlattenPreview', width: 640,
      body: `<div class="pdf-flat-view" style="aspect-ratio:${p.width}/${p.height}"><img src="data:image/png;base64,${png}" alt=""/>${rects.map((r) => `<i class="pdf-flat-box" style="left:${(r[0] / p.width) * 100}%;top:${(r[1] / p.height) * 100}%;width:${(r[2] / p.width) * 100}%;height:${(r[3] / p.height) * 100}%"></i>`).join('')}</div>
        <p class="muted form-note">${escapeHtml(rects.length ? t('pdf.flattenPreview.found', { n: rects.length }) : t('pdf.flattenPreview.none'))}</p>`,
      buttons: [{ id: 'cancel', label: t('action.close'), icon: 'close' }, ...(rects.length ? [{ id: 'flatten', label: t('pdf.flattenPreview.apply'), icon: 'pdfFlatten', primary: true }] : [])],
    });
    if (answer !== 'flatten') return;
    if (await e.edit('flattenTransparency', [{ op: 'flattenTransparency' }])) app.notify('success', t('pdf.flattenPreview.done', { n: lastNote(e, 'flattenTransparency')?.pictures ?? 0 }));
  }

  // ───────────────────────── headers and footers

  const presets = () => { try { return JSON.parse(store().getItem(PRESETS) ?? '{}'); } catch { return {}; } };
  const hfValues = (s) => ({ hl: s.header?.[0] ?? '', hc: s.header?.[1] ?? '', hr: s.header?.[2] ?? '', fl: s.footer?.[0] ?? '', fc: s.footer?.[1] ?? '', fr: s.footer?.[2] ?? '', font: s.font ?? 'sans', bold: Boolean(s.bold), size: s.size ?? 9, color: s.color ?? '#000000', margin: mm(s.margin ?? 24), side: mm(s.side ?? s.margin ?? 24), start: s.start ?? 1 });

  /** The settings asked for (`now`: those of the headers already there). */
  async function hfDialog(title, glyph, now, { pages = '' } = {}) {
    const saved = presets();
    const usual = { header: ['', '{title}', '{date}'], footer: ['', '{n} / {total}', ''] };
    const val = hfValues(now ?? usual);
    const v = await formDialog({ title, icon: glyph, width: 560, note: t('pdf.hf.note'), presets: { preset: Object.fromEntries(Object.entries(saved).map(([k, s]) => [k, hfValues(s)])) }, fields: [
      { type: 'tab', id: 'text', label: t('pdf.hf.text'), icon: 'textTool' },
      ...(Object.keys(saved).length ? [{ id: 'preset', label: t('pdf.hf.preset'), icon: 'pdfHfPreset', type: 'select', value: '', options: [['', '—'], ...Object.keys(saved).map((k) => [k, k])] }] : []),
      { id: 'hl', label: t('pdf.hf.headerLeft'), icon: 'textAlignLeft', value: val.hl },
      { id: 'hc', label: t('pdf.hf.headerCenter'), icon: 'textAlignCenter', value: val.hc },
      { id: 'hr', label: t('pdf.hf.headerRight'), icon: 'textAlignRight', value: val.hr },
      { id: 'fl', label: t('pdf.hf.footerLeft'), icon: 'textAlignLeft', value: val.fl },
      { id: 'fc', label: t('pdf.hf.footerCenter'), icon: 'textAlignCenter', value: val.fc },
      { id: 'fr', label: t('pdf.hf.footerRight'), icon: 'textAlignRight', value: val.fr },
      { type: 'tab', id: 'look', label: t('pdf.hf.look'), icon: 'textColor' },
      { id: 'font', label: t('pdf.hf.font'), icon: 'fontUp', type: 'select', value: val.font, options: [['sans', t('pdf.font.sans')], ['serif', t('pdf.font.serif')], ['mono', t('pdf.font.mono')]] },
      { id: 'bold', label: t('pdf.font.bold'), icon: 'bold', type: 'checkbox', value: val.bold },
      { id: 'size', label: t('sheet.fmt.size'), icon: 'fontUp', type: 'number', value: val.size, min: 5, max: 36, unit: 'pt' },
      { id: 'color', label: t('slide.color'), icon: 'textColor', type: 'color', value: val.color },
      { type: 'tab', id: 'place', label: t('pdf.hf.place'), icon: 'position' },
      { id: 'margin', label: t('pdf.hf.margin'), icon: 'moveUp', type: 'number', value: val.margin, min: 0, max: 100, unit: 'mm' },
      { id: 'side', label: t('pdf.hf.side'), icon: 'alignLeft', type: 'number', value: val.side, min: 0, max: 100, unit: 'mm' },
      { id: 'start', label: t('pdf.startAt'), icon: 'listNumber', type: 'number', value: val.start, min: 0, max: 100000 },
      pagesField(pages),
      { id: 'saveAs', label: t('pdf.hf.saveAs'), icon: 'save', value: '', placeholder: t('pdf.hf.saveAsHint') },
    ] });
    if (!v) return null;
    const op = { op: 'headerFooter', header: [v.hl, v.hc, v.hr], footer: [v.fl, v.fc, v.fr], font: v.font, bold: v.bold, size: Number(v.size) || 9, color: v.color || '#000000', margin: Number(v.margin) * MM, side: Number(v.side) * MM, start: Math.round(Number(v.start)) || 1, date: today(), pages: pagesOf(v) };
    if (v.saveAs?.trim()) { const all = presets(); all[v.saveAs.trim()] = { ...op, pages: undefined, date: undefined }; store().setItem(PRESETS, JSON.stringify(all)); }
    return op;
  }

  async function headerFooter() {
    const e = ed();
    const op = await hfDialog(t('pdf.headerFooter'), 'pdfHeaderFooter', null);
    if (op) await e.edit('headerFooter', [op]);
  }

  async function editHeaderFooter() {
    const e = ed();
    const now = await app.core('pdf.headerFooter', { id: e.doc.id });
    if (!now) { app.notify('info', t('pdf.hf.none')); return; }
    const op = await hfDialog(t('pdf.editHeaderFooter'), 'pdfHfEdit', now, { pages: now.pages.length === e.pageCount ? '' : now.pages.map((p) => p + 1).join(',') });
    if (!op) return;
    await e.edit('editHeaderFooter', [{ op: 'removeArtifacts', kinds: ['header', 'footer'], pages: now.pages }, op]);
  }

  // ───────────────────────── Bates numbers

  const SPOTS = ['footerRight', 'footerCenter', 'footerLeft', 'headerRight', 'headerCenter', 'headerLeft'];
  async function batesFields(extra = []) {
    return formDialog({ title: t('pdf.bates'), icon: 'pdfBates', width: 520, fields: [
      { id: 'prefix', label: t('pdf.bates.prefix'), icon: 'tag', value: 'DOC-', autofocus: true },
      { id: 'start', label: t('pdf.startAt'), icon: 'listNumber', type: 'number', value: 1, min: 0, max: 999999999 },
      { id: 'digits', label: t('pdf.bates.digits'), icon: 'slNumber', type: 'number', value: 6, min: 1, max: 12 },
      { id: 'suffix', label: t('pdf.bates.suffix'), icon: 'tag', value: '' },
      { id: 'position', label: t('pdf.position'), icon: 'position', type: 'select', value: 'footerRight', options: SPOTS.map((p) => [p, t(`pdf.hf.${p}`)]) },
      { id: 'font', label: t('pdf.hf.font'), icon: 'fontUp', type: 'select', value: 'sans', options: [['sans', t('pdf.font.sans')], ['serif', t('pdf.font.serif')], ['mono', t('pdf.font.mono')]] },
      { id: 'size', label: t('sheet.fmt.size'), icon: 'fontUp', type: 'number', value: 9, min: 5, max: 36, unit: 'pt' },
      { id: 'color', label: t('slide.color'), icon: 'textColor', type: 'color', value: '#000000' },
      { id: 'margin', label: t('pdf.hf.margin'), icon: 'moveUp', type: 'number', value: mm(24), min: 0, max: 100, unit: 'mm' },
      ...extra,
    ] });
  }
  const batesOp = (v, start) => {
    const header = ['', '', '']; const footer = ['', '', ''];
    const slot = { Left: 0, Center: 1, Right: 2 }[v.position.replace(/^(header|footer)/, '')];
    (v.position.startsWith('header') ? header : footer)[slot] = '{bates}';
    return { op: 'headerFooter', header, footer, font: v.font, size: Number(v.size) || 9, color: v.color || '#000000', margin: Number(v.margin) * MM, bates: { prefix: v.prefix, suffix: v.suffix, start, digits: Math.round(v.digits) || 6 } };
  };
  async function bates() {
    const v = await batesFields();
    if (v) await ed().edit('bates', [batesOp(v, Math.round(v.start) || 0)]);
  }

  /** Runs `work(id)` on each file opened in the core; their new bytes come back to be saved together. */
  async function overFiles(files, work, suffix) {
    const out = [];
    for (const [i, f] of files.entries()) {
      app.notify('info', t('pdf.batch.working', { n: i + 1, total: files.length, name: f.name }));
      const doc = await app.core('pdf.open', { name: f.name, data: f.data });
      try { out.push({ name: f.name.replace(/\.pdf$/i, '') + suffix, data: await work(doc, i) }); } finally { await app.core('pdf.close', { id: doc.id }).catch(() => {}); }
    }
    return out;
  }
  const toFolder = (files) => app.pdfToFolder(files);

  async function batesFiles() {
    const files = await app.chooseFiles(['pdf']);
    if (!files?.length) return;
    const v = await batesFields();
    if (!v) return;
    let next = Math.round(v.start) || 0;
    const out = await overFiles(files, async (doc) => {
      await app.core('pdf.edit', { id: doc.id, ops: [batesOp(v, next)] });
      next += doc.pages.length;
      return app.core('pdf.bytes', { id: doc.id });
    }, '-bates.pdf');
    if (await toFolder(out)) app.notify('success', t('pdf.batesFiles.done', { n: out.length, last: `${v.prefix}${String(next - 1).padStart(Math.round(v.digits) || 6, '0')}${v.suffix}` }));
  }

  // ───────────────────────── steps over many files

  const STEPS = ['ocr', 'watermark', 'pageNumbers', 'bates', 'flatten', 'sanitize', 'optimize', 'protect'];
  async function actionWizard() {
    const v = await formDialog({ title: t('pdf.actionWizard'), icon: 'pdfActionWizard', width: 560, note: t('pdf.actionWizard.note'), fields: [
      { type: 'head', label: t('pdf.actionWizard.steps'), icon: 'listNumber' },
      ...STEPS.map((s) => ({ id: s, label: t(`pdf.step.${s}`), icon: { ocr: 'pdfOcr', watermark: 'pdfWatermark', pageNumbers: 'slNumber', bates: 'pdfBates', flatten: 'pdfFlatten', sanitize: 'pdfSanitize', optimize: 'pdfOptimize', protect: 'pdfProtect' }[s] ?? 'check', type: 'checkbox', value: s === 'optimize' })),
      { type: 'head', label: t('pdf.actionWizard.settings'), icon: 'gear' },
      { id: 'mark', label: t('pdf.step.markText'), icon: 'pdfWatermark', value: t('pdf.step.markUsual') },
      { id: 'prefix', label: t('pdf.bates.prefix'), icon: 'tag', value: 'DOC-' },
      { id: 'password', label: t('pdf.password'), icon: 'lock', type: 'password', value: '' },
      { id: 'lang', label: t('pdf.ocr.lang'), icon: 'globe', type: 'select', value: 'auto', options: OCR_LANGS.map((l) => [l, t(`pdf.ocr.${OCR_NAMES[l]}`)]) },
      { id: 'which', label: t('pdf.actionWizard.files'), icon: 'pdfFile', type: 'select', value: has() ? 'this' : 'choose', options: [...(has() ? [['this', t('pdf.actionWizard.this')]] : []), ['choose', t('pdf.actionWizard.choose')]] },
    ] });
    if (!v) return;
    const steps = STEPS.filter((s) => v[s]);
    if (!steps.length) { app.notify('info', t('pdf.actionWizard.nothing')); return; }
    if (v.protect && !v.password) { app.notify('warning', t('pdf.actionWizard.password')); return; }
    const files = v.which === 'this' ? [{ name: ed().doc.name ?? `${docName()}.pdf`, data: await app.core('pdf.bytes', { id: ed().doc.id }) }] : await app.chooseFiles(['pdf']);
    if (!files?.length) return;
    let bates = 1;
    const out = await overFiles(files, async (doc) => {
      const ops = [];
      if (v.ocr) for (const [page] of doc.pages.entries()) { const r = await app.core('pdf.ocr', { id: doc.id, page, lang: v.lang }); if (!r.skipped && r.words.length) ops.push({ op: 'textLayer', page, words: r.words }); }
      if (v.watermark && v.mark) ops.push({ op: 'watermark', text: v.mark, size: 48, color: '#c00000', opacity: 0.25, angle: 45, position: 'center' });
      if (v.pageNumbers) ops.push({ op: 'pageNumbers', format: '{n} / {total}', position: 'bottomCenter', size: 10, start: 1 });
      if (v.bates) { ops.push(batesOp({ position: 'footerRight', prefix: v.prefix, suffix: '', digits: 6, font: 'sans', size: 9, color: '#000000', margin: mm(24) }, bates)); bates += doc.pages.length; }
      if (v.flatten) ops.push({ op: 'flatten' }, { op: 'flattenAnnots' });
      if (v.sanitize) ops.push({ op: 'sanitize', metadata: true, private: true, scripts: true, hiddenText: true, hiddenLayers: true });
      if (v.optimize) ops.push({ op: 'optimize', quality: 75, dpi: 150, maxSide: 2000 });
      if (ops.length) await app.core('pdf.edit', { id: doc.id, ops });
      return v.protect ? app.core('pdf.save', { id: doc.id, protect: { userPassword: v.password, ownerPassword: v.password, method: 'aes256' }, seed: randomSeed() }) : app.core('pdf.bytes', { id: doc.id });
    }, '-done.pdf');
    if (await toFolder(out)) app.notify('success', t('pdf.actionWizard.done', { n: out.length, steps: steps.map((s) => t(`pdf.step.${s}`)).join(', ') }));
  }
  const randomSeed = () => { const a = new Uint8Array(32); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)); };

  // ───────────────────────── portfolios

  async function portfolio() {
    const e = ed();
    const p = await app.core('pdf.portfolio', { id: e.doc.id });
    const files = p?.files ?? (await app.core('pdf.attachments', { id: e.doc.id })).filter((f) => f.page === null || f.page === undefined);
    if (!files.length) { app.notify('info', t('pdf.portfolio.empty')); return; }
    const fields = p?.fields?.length ? p.fields : [{ key: 'Name', name: t('pdf.portfolio.name'), type: 'name' }, { key: 'Desc', name: t('pdf.portfolio.desc'), type: 'description' }, { key: 'Size', name: t('pdf.portfolio.size'), type: 'size' }];
    const cell = (f, c) => ({ name: f.name, description: f.description, size: `${Math.max(1, Math.round((f.size ?? 0) / 1024))} KB`, modified: f.modified ?? '', created: f.created ?? '' }[c.type] ?? f.values?.[c.key] ?? '');
    const rows = () => files.map((f, i) => `<tr data-file="${i}"><td>${icon('pdfFile')}</td>${fields.filter((c) => c.visible !== false).map((c) => (['text', 'date', 'number'].includes(c.type) ? `<td><input type="text" data-key="${escapeHtml(c.key)}" value="${escapeHtml(String(cell(f, c)))}"/></td>` : `<td>${escapeHtml(String(cell(f, c)))}</td>`)).join('')}<td><button type="button" class="icon-button" data-open="${i}" title="${escapeHtml(t('pdf.attach.open'))}">${icon('pdfAttachSave')}</button></td></tr>`).join('');
    let result = null;
    const answer = await openDialog({
      id: 'portfolio', title: t('pdf.portfolio'), icon: 'pdfPortfolio', width: 760,
      body: `<div class="pdf-folio"><div class="pdf-folio-bar"><span>${escapeHtml(t('pdf.portfolio.view'))}</span>${['details', 'tile', 'hidden'].map((x) => `<label><input type="radio" name="folioView" value="${x}" ${(p?.view ?? 'details') === x ? 'checked' : ''}/>${escapeHtml(t(`pdf.portfolio.view.${x}`))}</label>`).join('')}
        <label>${escapeHtml(t('pdf.portfolio.column'))}<input type="text" data-new-column placeholder="${escapeHtml(t('pdf.portfolio.columnHint'))}"/></label></div>
        <table class="pdf-folio-table"><thead><tr><th></th>${fields.filter((c) => c.visible !== false).map((c) => `<th>${escapeHtml(c.name)}</th>`).join('')}<th></th></tr></thead><tbody>${rows()}</tbody></table></div>`,
      buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, ...(p ? [{ id: 'remove', label: t('pdf.portfolio.remove'), icon: 'pdfPortfolioOff' }] : []), { id: 'ok', label: t(p ? 'action.ok' : 'pdf.portfolio.make'), icon: 'check', primary: true }],
      onMount: (box) => {
        box.addEventListener('click', async (event) => {
          const b = event.target.closest('[data-open]');
          if (!b) return;
          const f = files[Number(b.dataset.open)];
          const got = await app.core('pdf.attachment', { id: e.doc.id, index: f.index });
          if (/\.pdf$/i.test(got.name)) await app.openBytes(got.name, got.data); else await app.saveBytesAs(got.name, got.data, []);
        });
      },
      onButton: (id, box) => {
        if (id === 'ok') {
          const view = box.querySelector('[name="folioView"]:checked')?.value ?? 'details';
          const extra = box.querySelector('[data-new-column]').value.trim();
          const cols = [...fields.map((c) => ({ key: c.key, name: c.name, type: c.type, visible: c.visible }))];
          if (extra) cols.push({ key: extra.replace(/\W+/g, '_').slice(0, 40) || 'Note', name: extra, type: 'text' });
          const values = [];
          for (const tr of box.querySelectorAll('[data-file]')) for (const input of tr.querySelectorAll('[data-key]')) values.push({ file: files[Number(tr.dataset.file)].index, key: input.dataset.key, value: input.value });
          result = { view, fields: cols, values };
        }
        return true;
      },
    });
    if (answer === 'remove') { await e.edit('removePortfolio', [{ op: 'removePortfolio' }]); return; }
    if (answer !== 'ok' || !result) return;
    const r = result;
    await e.edit('setPortfolio', [{ op: 'setPortfolio', view: r.view, fields: r.fields, values: r.values }]);
  }

  async function makePortfolio() {
    const files = await app.chooseFiles(['*']);
    if (!files?.length) return;
    const r = await app.core('pdf.portfolioMake', { files: files.map((f) => ({ name: f.name, data: f.data })), cover: t('pdf.portfolio.cover', { n: files.length }) });
    await app.openBytes(`${t('pdf.portfolio')}.pdf`, r.data);
  }

  // ───────────────────────── files of any kind joined

  async function merge() {
    const files = await app.chooseFiles(OTHER_FILES);
    if (!files?.length) return;
    const list = [];
    const e = ed();
    if (e) list.push(await app.core('pdf.bytes', { id: e.doc.id }));
    for (const f of files) {
      if (/\.pdf$/i.test(f.name)) { list.push(f.data); continue; }
      app.notify('info', t('pdf.merge.converting', { name: f.name }));
      try {
        if (kindOfFile(f.name) === 'picture') {
          const file = new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name);
          list.push(await app.core('pdf.fromImages', { pages: [await imagePage(file)] }));
        } else list.push(await convertBytes(f.name, f.data, 'pdf'));
      } catch (error) { app.notify('warning', t('pdf.merge.skipped', { name: f.name, error: String(error?.message ?? error) })); }
    }
    if (list.length < 2) return;
    const data = await app.core('pdf.merge', { files: list });
    await app.openBytes(`${t('pdf.merged')}.pdf`, data);
  }

  // ───────────────────────── text recognition

  const OCR_LANGS = ['auto', 'ko', 'zh', 'ja', 'en'];
  const OCR_NAMES = { auto: 'auto', ko: 'korean', zh: 'chinese', ja: 'japanese', en: 'english' };
  async function ocr() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.ocr'), icon: 'pdfOcr', note: t('pdf.ocr.note'), fields: [
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', type: 'select', value: 'all', options: [['all', t('pdf.allPages')], ['current', t('pdf.ocr.current')]] },
      { id: 'lang', label: t('pdf.ocr.lang'), icon: 'globe', type: 'select', value: 'auto', options: OCR_LANGS.map((l) => [l, t(`pdf.ocr.${OCR_NAMES[l]}`)]) },
      { id: 'review', label: t('pdf.ocr.review'), icon: 'pdfOcrReview', type: 'checkbox', value: store().getItem(REVIEW) === '1' },
    ] });
    if (!v) return;
    store().setItem(REVIEW, v.review ? '1' : '0');
    const pages = v.pages === 'current' ? [e.page] : [...Array(e.pageCount).keys()];
    const ops = [];
    try {
      for (const [n, page] of pages.entries()) {
        app.notify('info', t('pdf.ocr.working', { n: n + 1, total: pages.length }));
        const r = await app.core('pdf.ocr', { id: e.doc.id, page, lang: v.lang });
        if (!r.skipped && r.words.length) ops.push({ op: 'textLayer', page, words: r.words });
      }
    } catch (error) { app.notify('error', String(error?.message ?? error)); return; }
    if (v.review && ops.length && !(await reviewWords(e, ops))) return;
    if (ops.length) await e.edit('ocr', ops);
    const words = ops.reduce((n, o) => n + o.words.length, 0);
    app.notify(ops.length ? 'success' : 'info', ops.length ? t('pdf.ocr.done', { pages: ops.length, words }) : t('pdf.ocr.nothing'));
  }

  /** The words read with doubt, each shown cut from the page beside a box to put it right. */
  async function reviewWords(e, ops) {
    const doubt = ops.flatMap((o) => o.words.map((w, k) => ({ page: o.page, k, w }))).filter((x) => (x.w.sure ?? 1) < 0.8).slice(0, 200);
    if (!doubt.length) return true;
    const shots = new Map();
    for (const page of new Set(doubt.map((d) => d.page))) shots.set(page, (await app.core('pdf.render', { id: e.doc.id, page, scale: 2, annots: false })).png);
    const body = `<div class="pdf-ocr-review">${doubt.map((d, i) => `<div class="pdf-ocr-word"><span class="pdf-ocr-shot" style="background-image:url(data:image/png;base64,${shots.get(d.page)});width:${Math.max(24, d.w.w * 2)}px;height:${Math.max(14, d.w.h * 2)}px;background-position:${-d.w.x * 2}px ${-d.w.y * 2}px;background-size:${e.doc.pages[d.page].width * 2}px auto"></span><input type="text" data-word="${i}" value="${escapeHtml(d.w.text)}" spellcheck="true"/><span class="nav-meta">${d.page + 1} · ${Math.round((d.w.sure ?? 0) * 100)}%</span></div>`).join('')}</div>`;
    const answer = await openDialog({
      id: 'ocrReview', title: t('pdf.ocr.reviewTitle', { n: doubt.length }), icon: 'pdfOcrReview', width: 620, body,
      buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
      onButton: (id, box) => { if (id === 'ok') for (const el of box.querySelectorAll('[data-word]')) { const d = doubt[Number(el.dataset.word)]; d.w.text = el.value.trim() || d.w.text; } return true; },
    });
    return answer === 'ok';
  }

  return {
    commands: {
      'pdf.pageBoxes': C('pdf.pageBoxes', 'pdfPageBoxes', pageBoxes),
      'pdf.printerMarks': C('pdf.printerMarks', 'pdfPrinterMarks', printerMarks),
      'pdf.fixHairlines': C('pdf.fixHairlines', 'pdfHairlines', fixHairlines),
      'pdf.convertColors': C('pdf.convertColors', 'pdfConvertColors', convertColors),
      'pdf.outputPreview': C('pdf.outputPreview', 'pdfSeparations', outputPreview),
      'pdf.flattenPreview': C('pdf.flattenPreview', 'pdfFlattenPreview', flattenPreview),
      'pdf.headerFooter': C('pdf.headerFooter', 'pdfHeaderFooter', headerFooter),
      'pdf.editHeaderFooter': C('pdf.editHeaderFooter', 'pdfHfEdit', editHeaderFooter),
      'pdf.bates': C('pdf.bates', 'pdfBates', bates),
      'pdf.batesFiles': C('pdf.batesFiles', 'pdfBatesFiles', batesFiles, { enabled: () => true }),
      'pdf.actionWizard': C('pdf.actionWizard', 'pdfActionWizard', actionWizard, { enabled: () => true }),
      'pdf.portfolio': C('pdf.portfolio', 'pdfPortfolio', portfolio),
      'pdf.makePortfolio': C('pdf.makePortfolio', 'pdfPortfolioNew', makePortfolio, { enabled: () => true }),
      'pdf.merge': C('pdf.merge', 'pdfMerge', merge, { enabled: () => true }),
      'pdf.ocr': C('pdf.ocr', 'pdfOcr', ocr),
    },
  };
}
