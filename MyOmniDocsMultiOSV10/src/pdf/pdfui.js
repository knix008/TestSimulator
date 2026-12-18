// The PDF editor's commands, menus, tool bars, panels and dialogs.
import { PdfEditor, ANNOT_TOOLS, TOOL_COLORS } from './pdfeditor.js';
import { sidePanel, bottomPanel, bottomEmpty, section, row, num, text, area, select, color, toggle, buttons, actions, empty } from '../office/panel.js';
import { swatchMenu, bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';

export const PDF_FORMATS = [
  { id: 'pdf', name: 'PDF (.pdf)', key: 'format.pdf', extensions: ['pdf'] },
  { id: 'txt', name: 'Text (.txt)', key: 'format.txt', extensions: ['txt'] },
];

const TOOL_ICONS = { select: 'pdfSelect', hand: 'pdfHand', highlight: 'highlight', underline: 'underline', strikeout: 'strike', squiggly: 'pdfSquiggly', note: 'pdfNote', freeText: 'pdfFreeText', ink: 'pdfInk', square: 'pdfSquare', circle: 'pdfCircle', line: 'slLine', arrow: 'slArrow', stamp: 'pdfStamp', redact: 'pdfRedact', eraser: 'pdfEraser' };
const STAMPS = ['approved', 'rejected', 'draft', 'confidential', 'final', 'reviewed', 'void', 'urgent'];
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

/** "1-3, 5, 8-" → zero-based page indexes. */
export function parsePages(value, count) {
  const out = new Set();
  for (const part of String(value ?? '').split(/[,\s]+/).filter(Boolean)) {
    const m = /^(\d*)\s*-\s*(\d*)$/.exec(part);
    if (m) { const a = m[1] ? Number(m[1]) : 1; const b = m[2] ? Number(m[2]) : count; for (let p = Math.max(1, a); p <= Math.min(count, b); p += 1) out.add(p - 1); }
    else if (/^\d+$/.test(part)) { const p = Number(part); if (p >= 1 && p <= count) out.add(p - 1); }
  }
  return [...out].sort((a, b) => a - b);
}

export function pdfKind(app) {
  const ed = () => app.activeEditor('pdf');
  const has = () => Boolean(ed());
  const C = (label, glyph, run, extra = {}) => ({ label, icon: glyph, run, enabled: has, ...extra });
  const panelState = app.panelState('pdf', { left: 'thumbs', right: 'props', bottom: 'found' });
  const setTool = (tool) => { const e = ed(); if (!e) return; e.setTool(tool); app.refresh(); };
  const pagesArg = () => [ed().page];

  const toolCommands = Object.fromEntries(ANNOT_TOOLS.map((tool) => [`pdf.tool.${tool}`, C(`pdf.tool.${tool}`, TOOL_ICONS[tool], () => setTool(ed().tool === tool && tool !== 'select' ? 'select' : tool), { checked: () => has() && ed().tool === tool, key: { select: 'V', hand: 'H' }[tool] ? undefined : undefined })]));

  const commands = {
    ...toolCommands,
    'pdf.toolColor': C('pdf.toolColor', 'textColor', () => { const e = ed(); const tool = TOOL_COLORS[e.tool] ? e.tool : 'highlight'; swatchMenu(app.anchor('pdf.toolColor'), (c) => { if (!c) return; e.toolColor[tool] = c; if (e.selectedAnnot) e.updateAnnot({ ...e.selectedAnnot, color: c }); app.refresh(); }, { current: e.toolColor[tool] }); }),
    'pdf.strokeWidth': C('pdf.strokeWidth', 'lineWeight', () => showMenu([1, 2, 3, 4, 6, 8, 12].map((w) => ({ label: `${w} pt`, icon: 'lineWeight', checked: ed().strokeWidth === w ? true : undefined, run: () => { ed().strokeWidth = w; } })), app.anchor('pdf.strokeWidth'))),
    // pages
    'pdf.firstPage': C('pdf.firstPage', 'pageFirst', () => ed().go(0), { key: 'Ctrl+Home' }),
    'pdf.prevPage': C('pdf.prevPage', 'pagePrev', () => ed().go(ed().page - 1)),
    'pdf.nextPage': C('pdf.nextPage', 'pageNext', () => ed().go(ed().page + 1)),
    'pdf.lastPage': C('pdf.lastPage', 'pageLast', () => ed().go(ed().pageCount - 1), { key: 'Ctrl+End' }),
    'pdf.goToPage': C('pdf.goToPage', 'goTo', async () => { const v = await formDialog({ title: t('pdf.goToPage'), icon: 'goTo', fields: [{ id: 'page', label: t('pdf.page'), icon: 'goTo', type: 'number', value: ed().page + 1, min: 1, max: ed().pageCount, autofocus: true }] }); if (v) ed().go(Number(v.page) - 1); }, { key: 'Ctrl+G' }),
    'pdf.rotateRight': C('pdf.rotateRight', 'rotateRight', () => ed().edit('rotate', [{ op: 'rotate', pages: selectedPages(), angle: 90 }]), { key: 'Ctrl+Shift+=' }),
    'pdf.rotateLeft': C('pdf.rotateLeft', 'rotateLeft', () => ed().edit('rotate', [{ op: 'rotate', pages: selectedPages(), angle: 270 }]), { key: 'Ctrl+Shift+-' }),
    'pdf.rotate180': C('pdf.rotate180', 'rotate180', () => ed().edit('rotate', [{ op: 'rotate', pages: selectedPages(), angle: 180 }])),
    'pdf.deletePage': C('pdf.deletePage', 'pageDelete', () => deletePages()),
    'pdf.insertBlank': C('pdf.insertBlank', 'pageAdd', () => { const e = ed(); const p = e.doc.pages[e.page]; e.edit('insertBlank', [{ op: 'insertBlank', at: e.page + 1, width: p.width, height: p.height }]); }),
    'pdf.insertPdf': C('pdf.insertPdf', 'pdfInsertFile', () => insertPdf()),
    'pdf.insertImages': C('pdf.insertImages', 'picture', () => insertImages()),
    'pdf.duplicatePage': C('pdf.duplicatePage', 'pageDuplicate', () => ed().edit('duplicate', [{ op: 'duplicate', page: ed().page }])),
    'pdf.movePageUp': C('pdf.movePageUp', 'pageMoveUp', () => movePage(-1)),
    'pdf.movePageDown': C('pdf.movePageDown', 'pageMoveDown', () => movePage(1)),
    'pdf.extract': C('pdf.extract', 'pdfExtract', () => extractDialog()),
    'pdf.split': C('pdf.split', 'pdfSplit', () => splitDialog()),
    'pdf.merge': C('pdf.merge', 'pdfMerge', () => mergeDialog(), { enabled: () => true }),
    'pdf.crop': C('pdf.crop', 'crop', () => cropDialog()),
    'pdf.watermark': C('pdf.watermark', 'pdfWatermark', () => watermarkDialog()),
    'pdf.pageNumbers': C('pdf.pageNumbers', 'slNumber', () => pageNumbersDialog()),
    'pdf.properties': C('pdf.properties', 'docProps', () => propertiesDialog()),
    'pdf.exportText': C('pdf.exportText', 'textFile', () => app.saveAs?.('txt')),
    'pdf.exportImage': C('pdf.exportImage', 'pdfExportImage', () => exportImage()),
    'pdf.toWord': C('pdf.toWord', 'wordFile', () => toWord()),
    'pdf.fitWidth': C('pdf.fitWidth', 'pdfFitWidth', () => ed().setZoom('width'), { checked: () => has() && ed().fit === 'width' }),
    'pdf.fitPage': C('pdf.fitPage', 'pdfFitPage', () => ed().setZoom('page'), { checked: () => has() && ed().fit === 'page' }),
    'pdf.findNext': C('pdf.findNext', 'chevronDown', () => ed().showFound(ed().foundIndex + 1), { key: 'F3' }),
    'pdf.findPrev': C('pdf.findPrev', 'chevronUp', () => ed().showFound(ed().foundIndex - 1), { key: 'Shift+F3' }),
    'pdf.editAnnot': C('pdf.editAnnot', 'edit', () => { const e = ed(); if (e.selectedAnnot) editAnnot(e, e.selectedAnnot); }, { enabled: () => has() && Boolean(ed().selectedAnnot) }),
    'pdf.deleteAnnot': C('pdf.deleteAnnot', 'trash', () => { const e = ed(); if (e.selectedAnnot) e.removeAnnot(e.selectedAnnot); }, { enabled: () => has() && Boolean(ed().selectedAnnot) }),
  };

  const selectedPages = () => {
    const set = panelState.picked?.size ? [...panelState.picked] : pagesArg();
    return set.filter((p) => p < ed().pageCount);
  };

  async function deletePages() {
    const e = ed();
    const pages = selectedPages();
    if (pages.length >= e.pageCount) { app.notify('warning', t('pdf.lastPage.cannotDelete')); return; }
    if (!(await confirmDialog({ title: t('pdf.deletePage'), message: t('pdf.deleteConfirm', { n: pages.length }), icon: 'pageDelete', danger: true }))) return;
    panelState.picked = new Set();
    await e.edit('deletePages', [{ op: 'delete', pages }]);
  }

  async function movePage(dir) {
    const e = ed();
    const from = e.page; const to = from + dir;
    if (to < 0 || to >= e.pageCount) return;
    const order = [...Array(e.pageCount).keys()];
    [order[from], order[to]] = [order[to], order[from]];
    await e.edit('reorder', [{ op: 'reorder', order }]);
    e.go(to);
  }

  async function reorderTo(from, to) {
    const e = ed();
    const order = [...Array(e.pageCount).keys()];
    const [p] = order.splice(from, 1);
    order.splice(to, 0, p);
    await e.edit('reorder', [{ op: 'reorder', order }]);
    e.go(to);
  }

  async function insertPdf() {
    const file = await app.chooseFile?.(['pdf']);
    if (!file) return;
    const e = ed();
    await e.edit('insertPdf', [{ op: 'insertPdf', at: e.page + 1, data: file.data }]);
  }

  async function insertImages() {
    const file = await app.choosePicture();
    if (!file) return;
    const e = ed();
    const page = await imagePage(file);
    const pdf = await app.core('pdf.fromImages', { pages: [page] });
    await e.edit('insertImages', [{ op: 'insertPdf', at: e.page + 1, data: pdf }]);
  }

  async function extractDialog() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.extract'), icon: 'pdfExtract', fields: [{ id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: panelState.picked?.size ? [...panelState.picked].map((p) => p + 1).join(',') : `${e.page + 1}`, placeholder: '1-3, 5', autofocus: true }] });
    if (!v) return;
    const pages = parsePages(v.pages, e.pageCount);
    if (!pages.length) return;
    const data = await app.core('pdf.extract', { id: e.doc.id, pages });
    await app.openBytes?.(`${baseName(app.activeName?.() ?? 'document')}-${t('pdf.extracted')}.pdf`, data);
  }

  async function splitDialog() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.split'), icon: 'pdfSplit', fields: [
      { id: 'mode', label: t('pdf.splitMode'), icon: 'pdfSplit', type: 'select', value: 'every', options: [['every', t('pdf.split.every')], ['ranges', t('pdf.split.ranges')]] },
      { id: 'n', label: t('pdf.split.pagesEach'), icon: 'pagesPanel', type: 'number', value: 1, min: 1, max: e.pageCount },
      { id: 'ranges', label: t('pdf.split.rangesLabel'), icon: 'pagesPanel', value: '', placeholder: '1-3; 4-6; 7-' },
    ] });
    if (!v) return;
    let ranges = [];
    if (v.mode === 'every') { const n = Math.max(1, Number(v.n) || 1); for (let p = 0; p < e.pageCount; p += n) ranges.push([p, Math.min(e.pageCount - 1, p + n - 1)]); }
    else ranges = String(v.ranges).split(';').map((part) => parsePages(part, e.pageCount)).filter((l) => l.length).map((l) => [l[0], l[l.length - 1]]);
    if (!ranges.length) return;
    const files = await app.core('pdf.split', { id: e.doc.id, ranges });
    const folder = await app.chooseFolder?.();
    if (!folder) { for (const [i, data] of files.entries()) await app.openBytes?.(`${baseName(app.activeName?.() ?? 'document')}-${i + 1}.pdf`, data); return; }
    for (const [i, data] of files.entries()) await app.writeFile?.(`${folder}/${baseName(app.activeName?.() ?? 'document')}-${i + 1}.pdf`, data);
    app.notify('success', t('pdf.splitDone', { n: files.length }));
  }

  async function mergeDialog() {
    const files = await app.chooseFiles?.(['pdf']);
    if (!files?.length) return;
    const list = [];
    const e = ed();
    if (e) list.push(await app.core('pdf.bytes', { id: e.doc.id }));
    list.push(...files.map((f) => f.data));
    if (list.length < 2) return;
    const data = await app.core('pdf.merge', { files: list });
    await app.openBytes?.(`${t('pdf.merged')}.pdf`, data);
  }

  async function cropDialog() {
    const e = ed();
    const p = e.doc.pages[e.page];
    const v = await formDialog({ title: t('pdf.crop'), icon: 'crop', fields: [
      { id: 'top', label: t('page.marginTop'), icon: 'margins', type: 'number', value: 0, min: 0, max: p.height / 2, unit: 'pt' },
      { id: 'bottom', label: t('page.marginBottom'), icon: 'margins', type: 'number', value: 0, min: 0, max: p.height / 2, unit: 'pt' },
      { id: 'left', label: t('page.marginLeft'), icon: 'margins', type: 'number', value: 0, min: 0, max: p.width / 2, unit: 'pt' },
      { id: 'right', label: t('page.marginRight'), icon: 'margins', type: 'number', value: 0, min: 0, max: p.width / 2, unit: 'pt' },
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: `${e.page + 1}`, placeholder: '1-3, 5' },
    ] });
    if (!v) return;
    const pages = parsePages(v.pages, e.pageCount);
    const n = (k) => Math.max(0, Number(v[k]) || 0);
    await e.edit('crop', [{ op: 'crop', pages, box: [n('left'), n('top'), p.width - n('left') - n('right'), p.height - n('top') - n('bottom')] }]);
  }

  async function watermarkDialog() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.watermark'), icon: 'pdfWatermark', fields: [
      { id: 'text', label: t('pdf.watermarkText'), icon: 'textTool', value: t('pdf.watermarkDefault'), autofocus: true },
      { id: 'size', label: t('sheet.fmt.size'), icon: 'fontUp', type: 'number', value: 60, min: 6, max: 300, unit: 'pt' },
      { id: 'color', label: t('slide.color'), icon: 'textColor', type: 'color', value: '#c00000' },
      { id: 'opacity', label: t('pdf.opacity'), icon: 'opacity', type: 'number', value: 25, min: 5, max: 100, unit: '%' },
      { id: 'angle', label: t('slide.angle'), icon: 'rotateRight', type: 'number', value: 45, min: -90, max: 90, unit: '°' },
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: '', placeholder: t('pdf.allPages') },
    ] });
    if (!v?.text) return;
    const pages = v.pages ? parsePages(v.pages, e.pageCount) : undefined;
    await e.edit('watermark', [{ op: 'watermark', text: v.text, size: Number(v.size) || 60, color: v.color || '#c00000', opacity: (Number(v.opacity) || 25) / 100, angle: Number(v.angle) || 0, pages }]);
  }

  async function pageNumbersDialog() {
    const e = ed();
    const positions = ['bottomCenter', 'bottomRight', 'bottomLeft', 'topCenter', 'topRight', 'topLeft'];
    const v = await formDialog({ title: t('pdf.pageNumbers'), icon: 'slNumber', fields: [
      { id: 'format', label: t('pdf.numberFormat'), icon: 'slNumber', value: '{n} / {total}' },
      { id: 'position', label: t('pdf.position'), icon: 'position', type: 'select', value: 'bottomCenter', options: positions.map((p) => [p, t(`pdf.pos.${p}`)]) },
      { id: 'size', label: t('sheet.fmt.size'), icon: 'fontUp', type: 'number', value: 10, min: 5, max: 48, unit: 'pt' },
      { id: 'start', label: t('pdf.startAt'), icon: 'listNumber', type: 'number', value: 1, min: 0, max: 100000 },
    ] });
    if (!v) return;
    await e.edit('pageNumbers', [{ op: 'pageNumbers', format: v.format || '{n}', position: v.position, size: Number(v.size) || 10, start: Number(v.start) || 1 }]);
  }

  async function propertiesDialog() {
    const e = ed();
    const m = e.doc.meta ?? {};
    const v = await formDialog({ title: t('pdf.properties'), icon: 'docProps', fields: [
      { id: 'title', label: t('doc.title'), icon: 'textTool', value: m.title ?? '' },
      { id: 'author', label: t('doc.author'), icon: 'user', value: m.author ?? '' },
      { id: 'subject', label: t('doc.subject'), icon: 'tag', value: m.subject ?? '' },
      { id: 'keywords', label: t('doc.keywords'), icon: 'tag', value: m.keywords ?? '' },
    ] });
    if (!v) return;
    await e.edit('meta', [{ op: 'setMeta', meta: v }]);
    app.refresh();
  }

  async function exportImage() {
    const e = ed();
    const png = await e.pagePng(e.page, 2);
    await app.saveBytesAs?.(`${baseName(app.activeName?.() ?? 'page')}-${e.page + 1}.png`, png, [{ name: 'PNG', extensions: ['png'] }]);
  }

  /** PDF → a word-processor document with each page's text (paragraph per line block). */
  async function toWord() {
    const e = ed();
    const pages = await app.core('pdf.toText', { id: e.doc.id });
    await app.newWordFromText?.(`${baseName(app.activeName?.() ?? 'document')}.odocx`, pages);
  }

  async function editAnnot(e, annot, fresh = false) {
    const textual = ['text', 'freeText', 'highlight', 'underline', 'strikeout', 'squiggly', 'square', 'circle', 'ink', 'line', 'arrow', 'stamp'].includes(annot.type);
    if (!textual) return;
    const v = await bodyDialog({
      title: t(`pdf.annot.${annot.type}`, null, t('pdf.editAnnot')), glyph: TOOL_ICONS[annot.type === 'text' ? 'note' : annot.type] ?? 'edit', width: 460,
      body: formRows([
        formRow('comment', t(annot.type === 'freeText' ? 'pdf.text' : 'pdf.comment'), `<textarea data-a="contents" rows="5">${escapeHtml(annot.contents ?? '')}</textarea>`),
        formRow('textColor', t('slide.color'), `<input type="color" data-a="color" value="${escapeHtml(annot.color ?? '#ffeb3b')}"/>`),
        annot.type === 'freeText' ? formRow('fontUp', t('sheet.fmt.size'), `<input type="number" data-a="fontSize" min="6" max="96" value="${annot.fontSize ?? 14}"/>`) : '',
        formRow('user', t('doc.author'), `<input type="text" data-a="author" value="${escapeHtml(annot.author ?? '')}"/>`),
      ]),
      onMount: (box) => box.querySelector('textarea')?.focus(),
      read: (box) => ({ contents: box.querySelector('[data-a="contents"]').value, color: box.querySelector('[data-a="color"]').value, author: box.querySelector('[data-a="author"]').value, fontSize: Number(box.querySelector('[data-a="fontSize"]')?.value) || annot.fontSize }),
    });
    if (!v) { if (fresh && annot.type === 'freeText' && !annot.contents) e.removeAnnot(annot); return; }
    await e.updateAnnot({ ...annot, ...v });
  }

  async function chooseStamp(e, at) {
    showMenu(STAMPS.map((s) => ({ label: t(`pdf.stamp.${s}`), icon: 'pdfStamp', run: () => { const label = t(`pdf.stamp.${s}`).toUpperCase(); const w = Math.max(90, label.length * 13); e.addAnnot({ type: 'stamp', page: at.page, rect: [at.x - w / 2, at.y - 18, w, 36], contents: label, color: ['rejected', 'void', 'urgent', 'confidential'].includes(s) ? '#c62828' : '#2e7d32' }); } })), { left: at.node.getBoundingClientRect().left + at.x * e.scale, top: at.node.getBoundingClientRect().top + at.y * e.scale });
  }

  function contextMenu(e, event, annot) {
    const items = annot
      ? [...app.menuItems(['pdf.editAnnot', 'pdf.deleteAnnot']), 'sep', { label: t('slide.color'), icon: 'textColor', run: () => swatchMenu({ left: event.clientX, top: event.clientY }, (c) => c && e.updateAnnot({ ...annot, color: c })) }]
      : [...app.menuItems(['copy', 'selectAll', 'sep', 'pdf.tool.select', 'pdf.tool.hand', 'sep', 'pdf.tool.highlight', 'pdf.tool.note', 'pdf.tool.freeText', 'sep', 'pdf.rotateRight', 'pdf.rotateLeft', 'pdf.insertBlank', 'pdf.duplicatePage', 'pdf.deletePage', 'sep', 'pdf.properties'])];
    showMenu(items, { left: event.clientX, top: event.clientY });
  }

  // ───────────────────────── menus and tool bars

  function menus(menuItems) {
    return {
      edit: [...menuItems(['undo', 'redo', 'sep', 'copy', 'selectAll', 'sep', 'find', 'pdf.findNext', 'pdf.findPrev', 'sep', 'pdf.editAnnot', 'pdf.deleteAnnot', 'sep', 'settings'])],
      annotate: [
        ...menuItems(['pdf.tool.select', 'pdf.tool.hand', 'sep', 'pdf.tool.highlight', 'pdf.tool.underline', 'pdf.tool.strikeout', 'pdf.tool.squiggly', 'sep', 'pdf.tool.note', 'pdf.tool.freeText', 'pdf.tool.ink', 'sep', 'pdf.tool.square', 'pdf.tool.circle', 'pdf.tool.line', 'pdf.tool.arrow', 'pdf.tool.stamp', 'sep', 'pdf.tool.redact', 'pdf.tool.eraser', 'sep', 'pdf.toolColor', 'pdf.strokeWidth']),
      ],
      pages: menuItems(['pdf.insertBlank', 'pdf.insertPdf', 'pdf.insertImages', 'pdf.duplicatePage', 'pdf.deletePage', 'sep', 'pdf.rotateRight', 'pdf.rotateLeft', 'pdf.rotate180', 'sep', 'pdf.movePageUp', 'pdf.movePageDown', 'sep', 'pdf.crop', 'pdf.watermark', 'pdf.pageNumbers']),
      tools: menuItems(['pdf.merge', 'pdf.split', 'pdf.extract', 'sep', 'pdf.toWord', 'pdf.exportText', 'pdf.exportImage', 'sep', 'pdf.properties']),
      view: [
        { label: t('submenu.zoom'), icon: 'zoomIn', items: [...menuItems(['zoomIn', 'zoomOut', 'zoom100', 'pdf.fitWidth', 'pdf.fitPage']), 'sep', ...ZOOMS.map((z) => ({ label: `${Math.round(z * 100)}%`, icon: 'zoomIn', disabled: !has(), run: () => ed().setZoom(z) }))] },
        { label: t('pdf.navigate'), icon: 'goTo', items: menuItems(['pdf.firstPage', 'pdf.prevPage', 'pdf.nextPage', 'pdf.lastPage', 'sep', 'pdf.goToPage']) },
        'sep', ...menuItems(['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'sep']),
        { label: `${t('cmd.themeMenu')}…`, icon: 'palette', run: () => app.run('themeMenu') },
        ...menuItems(['language', 'sep', 'home']),
      ],
    };
  }

  const toolbar = [
    ['new', 'open', 'save', 'print'],
    ['undo', 'redo'],
    ['pdf.prevPage', 'pdf.nextPage', 'pdf.goToPage'],
    ['pdf.fitWidth', 'pdf.fitPage', 'pdf.rotateRight'],
    ['pdf.merge', 'pdf.split', 'find'],
    ['zoom'],
  ];

  function renderFormatbar(host, h) {
    host.innerHTML = `<div class="toolbar-inner"><div class="toolbar-left">
      ${h.group(['pdf.tool.select', 'pdf.tool.hand'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['pdf.tool.highlight', 'pdf.tool.underline', 'pdf.tool.strikeout', 'pdf.tool.squiggly'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['pdf.tool.note', 'pdf.tool.freeText', 'pdf.tool.ink', 'pdf.tool.stamp'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['pdf.tool.square', 'pdf.tool.circle', 'pdf.tool.line', 'pdf.tool.arrow'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['pdf.tool.redact', 'pdf.tool.eraser'])}
      <div class="tool-group">${h.split('pdf.toolColor')}${h.split('pdf.strokeWidth')}</div>
      <span class="tool-sep" aria-hidden="true"></span>
      <div class="tool-group format-fields"><span class="pdf-page-box"><input id="pdf-page" class="stepper-value" type="text" inputmode="numeric" value="1" aria-label="${escapeHtml(t('pdf.page'))}"/><span id="pdf-pages" class="stepper-unit">/ 1</span></span></div>
      ${h.group(['pdf.insertBlank', 'pdf.deletePage', 'pdf.extract'])}
    </div></div>`;
  }

  function formatbarState(host) {
    const e = ed();
    for (const el of host.querySelectorAll('input')) el.disabled = !e;
    if (!e) return;
    const page = host.querySelector('#pdf-page');
    if (page && document.activeElement !== page) page.value = String(e.page + 1);
    const total = host.querySelector('#pdf-pages');
    if (total) total.textContent = `/ ${e.pageCount}`;
    const swatch = host.querySelector('[data-command="pdf.toolColor"] .split-swatch');
    if (swatch) swatch.style.background = e.toolColor[e.tool] ?? e.toolColor.highlight;
  }

  function formatbarChange(el) {
    const e = ed();
    if (!e) return false;
    if (el.id === 'pdf-page') { const n = Number(el.value); if (n >= 1) e.go(Math.min(e.pageCount, n) - 1); e.focus(); return true; }
    return false;
  }

  // ───────────────────────── panels

  const LEFT_TABS = () => [['thumbs', 'pagesPanel', t('pdf.panel.pages')], ['outline', 'bookmark', t('pdf.panel.outline')], ['annots', 'comment', t('pdf.panel.annots')]];
  const RIGHT_TABS = () => [['props', 'docProps', t('pdf.panel.props')], ['annot', 'pdfNote', t('pdf.panel.annot')]];
  const thumbCache = new Map();

  function renderLeft(host, open) {
    const e = ed();
    const tab = panelState.left;
    let body = '';
    if (!e) body = empty('info', t('bottom.noDocument'));
    else if (tab === 'thumbs') {
      const picked = panelState.picked ?? new Set();
      body = `<div class="pdf-thumbs" data-pdf-thumbs>${e.doc.pages.map((p, i) => `<div class="pdf-thumb ${i === e.page ? 'active' : ''} ${picked.has(i) ? 'picked' : ''}" data-act="page:${i}" data-thumb="${i}" draggable="true"><div class="pdf-thumb-box" style="aspect-ratio:${p.width}/${p.height}"><img alt="" data-thumb-img="${i}" ${thumbCache.has(`${e.doc.id}:${i}`) ? `src="${thumbCache.get(`${e.doc.id}:${i}`)}"` : ''}/></div><span class="thumb-num">${i + 1}</span></div>`).join('')}</div>`;
    } else if (tab === 'outline') {
      const items = (list, depth = 0) => (list ?? []).map((o) => `<button type="button" class="nav-item" data-act="page:${o.page}" style="padding-left:${8 + depth * 14}px">${icon('bookmark')}<span>${escapeHtml(o.title)}</span><span class="nav-meta">${o.page + 1}</span></button>${items(o.children, depth + 1)}`).join('');
      body = e.doc.outline?.length ? items(e.doc.outline) : empty('bookmark', t('pdf.noOutline'));
    } else {
      const all = [];
      for (const [page, list] of e.annots) for (const a of list) if (a.type !== 'link') all.push({ ...a, page });
      all.sort((a, b) => a.page - b.page || a.rect[1] - b.rect[1]);
      body = all.length ? all.map((a) => `<button type="button" class="nav-item annot-item ${e.selectedAnnot?.id === a.id ? 'active' : ''}" data-act="annot:${a.page}:${escapeHtml(a.id)}">${icon(TOOL_ICONS[a.type === 'text' ? 'note' : a.type] ?? 'comment')}<span><b>${escapeHtml(t(`pdf.annot.${a.type}`, null, a.type))}</b>${a.contents ? ` — ${escapeHtml(a.contents.slice(0, 60))}` : ''}</span><span class="nav-meta">${a.page + 1}</span></button>`).join('') : empty('comment', t('pdf.noAnnots'));
      body += `<div class="insp-note pdf-annots-note">${escapeHtml(t('pdf.annotsLoadedNote'))}</div>`;
    }
    host.innerHTML = sidePanel({ side: 'left', open, tabs: LEFT_TABS(), tab, body, glyph: 'navigator' });
    if (e && tab === 'thumbs') { wireThumbs(host); loadThumbs(host, e); host.querySelector('.pdf-thumb.active')?.scrollIntoView({ block: 'nearest' }); }
  }

  async function loadThumbs(host, e) {
    const imgs = [...host.querySelectorAll('[data-thumb-img]:not([src])')];
    const observer = new IntersectionObserver(async (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const i = Number(entry.target.dataset.thumbImg);
        const key = `${e.doc.id}:${i}:${e.editCount ?? 0}`;
        if (!thumbCache.has(key)) {
          const out = await app.core('pdf.thumb', { id: e.doc.id, page: i, width: 240 }).catch(() => null);
          if (!out) continue;
          thumbCache.set(key, `data:image/png;base64,${out.png}`);
        }
        entry.target.src = thumbCache.get(key);
      }
    }, { root: host.querySelector('.panel-body') ?? host, rootMargin: '300px' });
    imgs.forEach((img) => observer.observe(img));
  }

  function wireThumbs(host) {
    const list = host.querySelector('[data-pdf-thumbs]');
    if (!list || list.dataset.wired) return;
    list.dataset.wired = '1';
    let from = -1;
    list.addEventListener('click', (event) => {
      const th = event.target.closest('[data-thumb]');
      if (!th || !(event.ctrlKey || event.metaKey || event.shiftKey)) { panelState.picked = new Set(); return; }
      event.stopPropagation();
      const i = Number(th.dataset.thumb);
      const picked = panelState.picked ?? (panelState.picked = new Set());
      if (event.shiftKey) { const a = Math.min(ed().page, i); const b = Math.max(ed().page, i); for (let p = a; p <= b; p += 1) picked.add(p); }
      else if (picked.has(i)) picked.delete(i); else picked.add(i);
      th.classList.toggle('picked', picked.has(i));
      app.renderPanels('left');
    }, true);
    list.addEventListener('dragstart', (event) => { from = Number(event.target.closest('[data-thumb]')?.dataset.thumb ?? -1); event.dataTransfer.effectAllowed = 'move'; });
    list.addEventListener('dragover', (event) => { if (from < 0) return; event.preventDefault(); list.querySelectorAll('.drop-before').forEach((n) => n.classList.remove('drop-before')); event.target.closest('[data-thumb]')?.classList.add('drop-before'); });
    list.addEventListener('drop', (event) => { event.preventDefault(); const over = event.target.closest('[data-thumb]'); const to = over ? Number(over.dataset.thumb) : ed().pageCount - 1; if (from >= 0 && to !== from) reorderTo(from, to > from ? to - 1 : to); from = -1; });
    list.addEventListener('dragend', () => { from = -1; list.querySelectorAll('.drop-before').forEach((n) => n.classList.remove('drop-before')); });
    list.addEventListener('contextmenu', (event) => {
      const th = event.target.closest('[data-thumb]');
      if (!th) return;
      event.preventDefault();
      ed().go(Number(th.dataset.thumb));
      showMenu(app.menuItems(['pdf.insertBlank', 'pdf.insertPdf', 'pdf.duplicatePage', 'pdf.deletePage', 'sep', 'pdf.rotateRight', 'pdf.rotateLeft', 'sep', 'pdf.movePageUp', 'pdf.movePageDown', 'sep', 'pdf.extract', 'pdf.exportImage']), { left: event.clientX, top: event.clientY });
    });
  }

  function renderRight(host, open) {
    const e = ed();
    let tab = panelState.right;
    if (e?.selectedAnnot && panelState.autoAnnot !== e.selectedAnnot.id) { panelState.autoAnnot = e.selectedAnnot.id; tab = panelState.right = 'annot'; }
    let body = '';
    if (!e) body = empty('info', t('bottom.noDocument'));
    else if (tab === 'props') {
      const m = e.doc.meta ?? {};
      const p = e.doc.pages[e.page] ?? { width: 0, height: 0 };
      body = [
        section('docProps', t('pdf.document'), [
          row('textTool', t('doc.title'), text('title', m.title ?? '')),
          row('user', t('doc.author'), text('author', m.author ?? '')),
          row('tag', t('doc.subject'), text('subject', m.subject ?? '')),
          row('tag', t('doc.keywords'), text('keywords', m.keywords ?? '')),
          row('info', t('pdf.creator'), `<code>${escapeHtml(m.creator ?? '—')}</code>`),
          row('info', t('pdf.producer'), `<code>${escapeHtml(m.producer ?? '—')}</code>`),
          row('info', t('pdf.version'), `<code>${escapeHtml(e.doc.version ?? '—')}</code>`),
          row('lock', t('pdf.encrypted'), `<code>${e.doc.encrypted ? t('pdf.yes') : t('pdf.no')}</code>`),
        ].join('')),
        section('pagesPanel', t('pdf.page'), [
          row('pagesPanel', t('pdf.pageCount'), `<code>${e.pageCount}</code>`),
          row('resetSize', t('pdf.pageSize'), `<code>${Math.round(p.width / 72 * 254) / 10} × ${Math.round(p.height / 72 * 254) / 10} mm</code>`),
          row('rotateRight', t('pdf.rotation'), `<code>${p.rotation ?? 0}°</code>`),
          buttons([['pdf.rotateLeft', 'rotateLeft', t('pdf.rotateLeft')], ['pdf.rotateRight', 'rotateRight', t('pdf.rotateRight')], ['pdf.duplicatePage', 'pageDuplicate', t('pdf.duplicatePage')], ['pdf.deletePage', 'pageDelete', t('pdf.deletePage')]], { compact: true }),
        ].join('')),
        section('pdfInk', t('pdf.toolSettings'), [
          row('textColor', t('slide.color'), color('toolColor', e.toolColor[TOOL_COLORS[e.tool] ? e.tool : 'highlight'], '#ffeb3b')),
          row('lineWeight', t('pdf.strokeWidth'), num('strokeWidth', e.strokeWidth, 0.5, 24, 0.5, 'pt')),
        ].join('')),
      ].join('');
    } else {
      const a = e.selectedAnnot;
      if (!a) body = empty('pdfNote', t('pdf.noAnnotSelected'));
      else body = section(TOOL_ICONS[a.type === 'text' ? 'note' : a.type] ?? 'comment', t(`pdf.annot.${a.type}`, null, a.type), [
        row('comment', t(a.type === 'freeText' ? 'pdf.text' : 'pdf.comment'), area('contents', a.contents ?? '')),
        row('textColor', t('slide.color'), color('annotColor', a.color, '#ffeb3b')),
        row('opacity', t('pdf.opacity'), num('annotOpacity', Math.round((a.opacity ?? 1) * 100), 5, 100, 5, '%')),
        ['ink', 'square', 'circle', 'line', 'arrow'].includes(a.type) ? row('lineWeight', t('pdf.strokeWidth'), num('annotWidth', a.width ?? 2, 0.5, 24, 0.5, 'pt')) : '',
        a.type === 'freeText' ? row('fontUp', t('sheet.fmt.size'), num('annotFont', a.fontSize ?? 14, 6, 96, 1, 'pt')) : '',
        row('user', t('doc.author'), text('annotAuthor', a.author ?? '')),
        row('pagesPanel', t('pdf.page'), `<code>${a.page + 1}</code>`),
        actions([['deleteAnnot', 'trash', t('action.delete')]]),
      ].join(''));
    }
    host.innerHTML = sidePanel({ side: 'right', open, tabs: RIGHT_TABS(), tab, body, glyph: 'inspector' });
  }

  function renderBottom(host, open) {
    const e = ed();
    const tab = panelState.bottom;
    let body;
    if (!e) body = bottomEmpty(t('bottom.noDocument'));
    else body = e.found.length ? `<ol class="bottom-list">${e.found.slice(0, 2000).map((f, i) => `<li><button class="bottom-item ${i === e.foundIndex ? 'active' : ''}" data-act="found:${i}">${icon('search')}<span class="bottom-num">${f.page + 1}</span><span>${escapeHtml(f.snippet ?? '')}</span></button></li>`).join('')}</ol>` : bottomEmpty(t('bottom.noResults'));
    host.innerHTML = bottomPanel({ open, tabs: [['found', 'search', t('sheet.panel.found'), e?.found.length ?? 0]], tab, body });
  }

  function onAct(act) {
    const e = ed();
    if (!e) return;
    const [kind, ...rest] = act.split(':');
    if (kind === 'page') { e.go(Number(rest[0])); return; }
    if (kind === 'found') { e.showFound(Number(rest[0])); app.renderPanels('bottom'); return; }
    if (kind === 'annot') { const page = Number(rest[0]); const id = rest.slice(1).join(':'); e.go(page); const a = (e.annots.get(page) ?? []).find((x) => x.id === id); if (a) e.selectAnnot(a); return; }
    if (kind === 'deleteAnnot') { if (e.selectedAnnot) e.removeAnnot(e.selectedAnnot); return; }
    if (commands[act]) app.run(act);
  }

  function onField(key, value) {
    const e = ed();
    if (!e) return;
    const n = Number(value);
    if (['title', 'author', 'subject', 'keywords'].includes(key)) { e.edit('meta', [{ op: 'setMeta', meta: { ...(e.doc.meta ?? {}), [key]: value } }]); return; }
    if (key === 'toolColor') { e.toolColor[TOOL_COLORS[e.tool] ? e.tool : 'highlight'] = value; return; }
    if (key === 'strokeWidth') { if (n > 0) e.strokeWidth = n; return; }
    const a = e.selectedAnnot;
    if (!a) return;
    const patch = { contents: { contents: value }, annotColor: { color: value }, annotOpacity: { opacity: Math.max(0.05, Math.min(1, n / 100)) }, annotWidth: { width: n }, annotFont: { fontSize: n }, annotAuthor: { author: value } }[key];
    if (patch) e.updateAnnot({ ...a, ...patch });
  }

  function status(e) {
    const items = [];
    items.push(`<span class="status-item">${icon('pagesPanel')}<span>${escapeHtml(t('pdf.status', { n: e.page + 1, total: e.pageCount }))}</span></span>`);
    const p = e.doc.pages[e.page];
    if (p) items.push(`<span class="status-item">${icon('resetSize')}<span>${Math.round(p.width / 72 * 25.4)} × ${Math.round(p.height / 72 * 25.4)} mm</span></span>`);
    items.push(`<span class="status-item">${icon(TOOL_ICONS[e.tool])}<span>${escapeHtml(t(`pdf.tool.${e.tool}`))}</span></span>`);
    if (e.found.length) items.push(`<span class="status-item">${icon('search')}<span>${e.foundIndex + 1} / ${e.found.length}</span></span>`);
    return items.join('');
  }

  async function find(query, opts) {
    const e = ed();
    if (!e) return [];
    const found = await e.search(query, opts);
    app.renderPanels('bottom');
    return found;
  }

  /** Pages for printing: each page drawn by the core. */
  async function printPages(e) {
    const out = [];
    for (let i = 0; i < e.pageCount; i += 1) {
      const png = await e.pagePng(i, 2);
      const p = e.doc.pages[i];
      out.push(`<section class="print-pdf-page" style="aspect-ratio:${p.width}/${p.height}"><img src="data:image/png;base64,${png}" alt=""/></section>`);
    }
    return out;
  }

  return {
    type: 'pdf',
    commands,
    menuIcons: { edit: 'edit', annotate: 'highlight', pages: 'pagesPanel', tools: 'pdfTools', view: 'eye' },
    menuOrder: ['file', 'edit', 'annotate', 'pages', 'tools', 'view', 'help'],
    menus,
    toolbar,
    renderFormatbar,
    formatbarState,
    formatbarChange,
    renderLeft, renderRight, renderBottom,
    leftTabs: LEFT_TABS, rightTabs: RIGHT_TABS,
    onAct, onField, onSeg: onField,
    status,
    find,
    printPages,
    formats: PDF_FORMATS,
    defaultFormat: 'pdf',
    hooks: { contextMenu, editAnnot, chooseStamp, setTool: (e, tool) => setTool(tool) },
    create: (host, ctx, doc) => new PdfEditor(host, ctx, doc),
    parsePages,
  };
}

const baseName = (name) => String(name).replace(/\.[^.\\/]+$/, '');

/** A picture file as a page for pdf.fromImages (JPEG passes through, others become PNG). */
export async function imagePage(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
    const jpeg = /jpe?g$/i.test(file.type) || /\.jpe?g$/i.test(file.name ?? '');
    let data;
    if (jpeg) { let s = ''; for (let k = 0; k < buf.length; k += 0x8000) s += String.fromCharCode(...buf.subarray(k, k + 0x8000)); data = btoa(s); }
    else { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); data = c.toDataURL('image/png').split(',')[1]; }
    // Page size: the picture at 96 dpi in points.
    return { data, kind: jpeg ? 'jpeg' : 'png', width: img.naturalWidth * 0.75, height: img.naturalHeight * 0.75 };
  } finally { URL.revokeObjectURL(url); }
}
