// Form design and form data: every property of a field, fields found on the page, copies, the order of
// the Tab key, and data as files (FDF, XFDF, JSON, CSV), also from many filled forms at once.
import { t } from '../i18n.js';
import { formDialog, confirmDialog } from './pdfdialog.js';

const MARK_KINDS = ['check', 'circle', 'cross', 'diamond', 'square', 'star'];
const BORDERS = ['solid', 'dashed', 'beveled', 'inset', 'underline'];
const ACTIONS = ['none', 'url', 'page', 'next', 'prev', 'first', 'last', 'print', 'reset', 'submit'];
const KEPT = ['other', 'script', 'hide'];
const CALCS = ['none', 'sum', 'product', 'average', 'minimum', 'maximum', 'formula'];

export function formsPart(app, { ed, C, has, docName, parsePages, selectedField, panelState }) {
  const onField = { enabled: () => has() && Boolean(selectedField()) };

  async function props() {
    const e = ed();
    const f = selectedField();
    if (!f) return;
    const typed = ['text', 'combo', 'list', 'push'].includes(f.type);
    const data = ['text', 'combo'].includes(f.type);
    const opts = (list) => list.map(([v, k]) => [v, t(k)]);
    const fmt = f.format ?? { kind: 'none' };
    const calc = f.calculate ?? { kind: 'none' };
    const act = f.action ?? { kind: 'none' };
    const pageOf = f.widgets[0];
    const fields = [
      { type: 'tab', id: 'general', label: t('pdf.field.general'), icon: 'pdfFieldProps' },
      { id: 'name', label: t('pdf.field.name'), icon: 'tag', value: f.name, autofocus: true },
      { id: 'tooltip', label: t('pdf.field.tooltip'), icon: 'comment', value: f.tooltip ?? '' },
      ...(f.type !== 'push' && f.type !== 'signature' ? [{ id: 'defaultValue', label: t('pdf.field.default'), icon: 'textTool', value: [].concat(f.defaultValue ?? '').join('; ') }] : []),
      { id: 'required', label: t('pdf.field.required'), icon: 'warning', type: 'checkbox', value: f.required },
      { id: 'readOnly', label: t('pdf.field.readOnly'), icon: 'lock', type: 'checkbox', value: f.readOnly },
      { id: 'visibility', label: t('pdf.field.visibility'), icon: 'eye', type: 'select', value: f.visibility ?? 'visible', options: ['visible', 'hidden', 'print', 'screen'].map((k) => [k, t(`pdf.field.vis.${k}`)]) },
      ...(f.type === 'text' ? [
        { id: 'multiline', label: t('pdf.field.multiline'), icon: 'listNumber', type: 'checkbox', value: f.multiline },
        { id: 'password', label: t('pdf.field.password'), icon: 'key', type: 'checkbox', value: f.password },
        { id: 'maxLen', label: t('pdf.field.maxLen'), icon: 'slNumber', type: 'number', value: f.maxLen ?? 0, min: 0, max: 10000 },
        { id: 'comb', label: t('pdf.field.comb'), icon: 'columns', type: 'checkbox', value: f.comb },
      ] : []),
      ...(['combo', 'list'].includes(f.type) ? [
        { id: 'options', label: t('pdf.field.options'), icon: 'pdfListBox', type: 'textarea', rows: 4, value: (f.options ?? []).map((o) => (o.value && o.value !== o.label ? `${o.label} = ${o.value}` : o.label)).join('\n') },
        { id: 'sort', label: t('pdf.field.sort'), icon: 'pdfSort', type: 'checkbox', value: f.sort },
        f.type === 'combo' ? { id: 'editable', label: t('pdf.field.editable'), icon: 'edit', type: 'checkbox', value: f.editable } : { id: 'multiSelect', label: t('pdf.field.multiSelect'), icon: 'check', type: 'checkbox', value: f.multiSelect },
      ] : []),
      { type: 'tab', id: 'look', label: t('pdf.field.look'), icon: 'palette' },
      ...(typed ? [
        { id: 'fontSize', label: t('pdf.field.fontSize'), icon: 'fontUp', type: 'number', value: f.fontSize ?? 0, min: 0, max: 144, unit: 'pt' },
        { id: 'align', label: t('pdf.field.align'), icon: 'textAlignLeft', type: 'select', value: String(f.align ?? 0), options: opts([['0', 'cmd.alignLeft'], ['1', 'cmd.alignCenter'], ['2', 'cmd.alignRight']]) },
      ] : []),
      ...(f.type !== 'signature' ? [{ id: 'color', label: t('pdf.field.color'), icon: 'textColor', type: 'color', value: f.color ?? '#000000' }] : []),
      { id: 'border', label: t('pdf.field.border'), icon: 'pdfSquare', type: 'color', value: f.border ?? '' },
      { id: 'fill', label: t('pdf.fill'), icon: 'pdfFill', type: 'color', value: f.fill ?? '', usual: '#ffffff' },
      { id: 'borderWidth', label: t('pdf.field.borderWidth'), icon: 'lineWeight', type: 'number', value: f.borderWidth ?? 1, min: 0, max: 12, step: 0.5, unit: 'pt' },
      { id: 'borderStyle', label: t('pdf.field.borderStyle'), icon: 'pdfDash', type: 'select', value: f.borderStyle ?? 'solid', options: BORDERS.map((k) => [k, t(`pdf.field.border.${k}`)]) },
      ...(['checkbox', 'radio'].includes(f.type) ? [{ id: 'mark', label: t('pdf.field.mark'), icon: 'check', type: 'select', value: f.mark ?? 'check', options: MARK_KINDS.map((k) => [k, t(`pdf.field.mark.${k}`)]) }] : []),
      ...(pageOf ? ['x', 'y', 'w', 'h'].map((k, i) => ({ id: `at${k}`, label: t(`pdf.field.at.${k}`), icon: i < 2 ? 'position' : 'resetSize', type: 'number', value: Math.round(pageOf.rect[i] * 100) / 100, min: 0, max: 15000, unit: 'pt' })) : []),
      ...(data ? [
        { type: 'tab', id: 'formats', label: t('pdf.field.formatTab'), icon: 'pdfFormat' },
        { id: 'format', label: t('pdf.field.format'), icon: 'pdfFormat', type: 'select', value: f.script && !f.format ? 'keep' : fmt.kind, options: [...(f.script ? [['keep', t('pdf.field.keepScript')]] : []), ...['none', 'number', 'percent', 'date', 'time', 'special'].map((k) => [k, t(`pdf.field.fmt.${k}`)])] },
        { id: 'decimals', label: t('pdf.field.decimals'), icon: 'slNumber', type: 'number', value: fmt.decimals ?? 2, min: 0, max: 10 },
        { id: 'separators', label: t('pdf.field.separators'), icon: 'listNumber', type: 'select', value: String(fmt.separators ?? 0), options: [['0', '1,234.56'], ['1', '1234.56'], ['2', '1.234,56'], ['3', '1234,56']] },
        { id: 'currency', label: t('pdf.field.currency'), icon: 'tag', value: fmt.currency ?? '' },
        { id: 'before', label: t('pdf.field.currencyBefore'), icon: 'alignLeft', type: 'checkbox', value: fmt.before !== false },
        { id: 'pattern', label: t('pdf.field.pattern'), icon: 'calendar', value: fmt.pattern ?? '', placeholder: 'yyyy-mm-dd · HH:MM' },
        { id: 'which', label: t('pdf.field.special'), icon: 'user', type: 'select', value: fmt.which ?? 'zip', options: ['zip', 'zip4', 'phone', 'ssn'].map((k) => [k, t(`pdf.field.special.${k}`)]) },
        { id: 'min', label: t('pdf.field.min'), icon: 'chevronDown', value: f.validate?.min ?? '' },
        { id: 'max', label: t('pdf.field.max'), icon: 'chevronUp', value: f.validate?.max ?? '' },
        { type: 'tab', id: 'calcTab', label: t('pdf.field.calcTab'), icon: 'pdfCalc' },
        { id: 'calc', label: t('pdf.field.calc'), icon: 'pdfCalc', type: 'select', value: calc.kind, options: CALCS.map((k) => [k, t(`pdf.field.calc.${k}`)]) },
        { id: 'calcFields', label: t('pdf.field.calcFields'), icon: 'pdfTextField', type: 'textarea', rows: 5, value: (calc.fields ?? []).join('\n'), placeholder: e.fields.filter((x) => x.type === 'text' && x.name !== f.name).slice(0, 6).map((x) => x.name).join('\n') },
        { id: 'formula', label: t('pdf.field.formula'), icon: 'pdfCalc', value: calc.formula ?? '', placeholder: 'Price * Count + 10' },
      ] : []),
      ...(f.type === 'push' ? [
        { type: 'tab', id: 'acts', label: t('pdf.field.action'), icon: 'pdfPushButton' },
        { id: 'caption', label: t('pdf.field.caption'), icon: 'textTool', value: f.caption ?? '' },
        { id: 'action', label: t('pdf.field.does'), icon: 'pdfPushButton', type: 'select', value: act.kind ?? 'none', options: [...ACTIONS, ...(KEPT.includes(act.kind) ? [act.kind] : [])].map((k) => [k, t(`pdf.action.${k}`)]) },
        { id: 'url', label: t('pdf.link.address'), icon: 'globe', value: act.url ?? '', placeholder: 'https://' },
        { id: 'page', label: t('pdf.page'), icon: 'goTo', type: 'number', value: (act.page ?? 0) + 1, min: 1, max: e.pageCount },
        { id: 'resets', label: t('pdf.field.resets'), icon: 'pdfFormReset', type: 'textarea', rows: 3, value: (act.fields ?? []).join('\n'), placeholder: t('pdf.field.resetsAll') },
      ] : []),
    ];
    const v = await formDialog({ title: t('pdf.fieldProps'), icon: 'pdfFieldProps', width: 560, fields, note: t(`pdf.fieldType.${f.type}`) });
    if (!v) return;
    const op = { op: 'updateField', name: f.name, newName: v.name.trim() || f.name, required: v.required, readOnly: v.readOnly, tooltip: v.tooltip, visibility: v.visibility, border: v.border || null, fill: v.fill || null, borderWidth: Number(v.borderWidth) || 0, borderStyle: v.borderStyle };
    const put = (k, value) => { if (value !== undefined) op[k] = value; };
    if (v.defaultValue !== undefined && v.defaultValue !== [].concat(f.defaultValue ?? '').join('; ')) op.defaultValue = v.defaultValue;
    for (const k of ['multiline', 'password', 'comb', 'sort', 'editable', 'multiSelect', 'mark', 'caption']) put(k, v[k]);
    if (v.color) op.color = v.color;
    if (f.type === 'text') op.maxLen = Math.max(0, Math.round(v.maxLen) || 0);
    if (op.comb && !op.maxLen) { app.notify('warning', t('pdf.field.combNeeds')); return; }
    if (typed) { op.fontSize = Math.max(0, Number(v.fontSize) || 0); op.align = Number(v.align) || 0; }
    if (v.options !== undefined) op.options = String(v.options).split(/\n|;/).map((x) => x.trim()).filter(Boolean).map((x) => { const m = /^(.*\S)\s+=\s+(\S.*)$/.exec(x); return m ? { label: m[1], value: m[2] } : x; });
    if (data) {
      if (v.format !== 'keep') {
        op.format = { number: { kind: 'number', decimals: v.decimals, separators: Number(v.separators), currency: v.currency, before: v.before }, percent: { kind: 'percent', decimals: v.decimals, separators: Number(v.separators) }, date: { kind: 'date', pattern: v.pattern || 'yyyy-mm-dd' }, time: { kind: 'time', pattern: v.pattern || 'HH:MM' }, special: { kind: 'special', which: v.which } }[v.format] ?? { kind: 'none' };
      }
      const limit = (x) => (String(x).trim() === '' || Number.isNaN(Number(x)) ? null : Number(x));
      if (limit(v.min) !== null || limit(v.max) !== null || f.validate) op.validate = { min: limit(v.min), max: limit(v.max) };
      if (v.calc !== 'none' || f.calculate) op.calculate = { kind: v.calc, fields: v.calcFields.split('\n').map((x) => x.trim()).filter(Boolean), formula: v.formula };
    }
    if (f.type === 'push' && !KEPT.includes(v.action)) op.action = { kind: v.action, url: v.url, page: Math.max(0, Math.round(v.page) - 1), fields: v.resets.split('\n').map((x) => x.trim()).filter(Boolean) };
    const ops = [op];
    const rect = pageOf ? [v.atx, v.aty, v.atw, v.ath].map(Number) : null;
    if (rect && rect.some((x, i) => Math.abs(x - pageOf.rect[i]) > 0.01) && rect[2] > 2 && rect[3] > 2) ops.push({ op: 'moveField', name: op.newName, widget: pageOf.id, page: pageOf.page, rect });
    e.selectedField = op.newName;
    await e.edit('field', ops);
  }

  async function detect() {
    const e = ed();
    const found = await app.core('pdf.detectFields', { id: e.doc.id });
    if (!found.length) { app.notify('info', t('pdf.detectFields.none')); return; }
    if (await confirmDialog({ title: t('pdf.detectFields'), message: t('pdf.detectFields.ask', { n: found.length, pages: new Set(found.map((f) => f.page)).size }), icon: 'pdfDetectFields', yes: t('pdf.detectFields.add') }) !== 'yes') return;
    if (await e.edit('addField', found.map((f) => ({ op: 'addField', ...f })))) { app.notify('success', t('pdf.detectFields.done', { n: found.length })); showFields(); }
  }
  const showFields = () => { panelState.left = 'fields'; app.showPanel('left'); app.renderPanels('left'); };

  async function exportData() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.exportData'), icon: 'pdfExportData', fields: [{ id: 'format', label: t('pdf.data.format'), icon: 'exportFile', type: 'select', value: 'fdf', options: [['fdf', 'FDF (.fdf)'], ['xfdf', 'XFDF (.xfdf)'], ['json', 'JSON (.json)'], ['csv', 'CSV (.csv)'], ['txt', t('pdf.data.tabs')]] }] });
    if (!v) return;
    const data = await app.core('pdf.dataExport', { id: e.doc.id, what: 'fields', format: v.format });
    await app.saveBytesAs(`${docName()}.${v.format}`, data, [{ name: v.format.toUpperCase(), extensions: [v.format] }]);
  }
  async function importData() {
    const file = await app.chooseFile(['fdf', 'xfdf', 'json', 'csv', 'txt', 'xml']);
    if (!file) return;
    const e = ed();
    let row = 0;
    let r = await app.core('pdf.dataRead', { id: e.doc.id, data: file.data });
    if (r.rows > 1) {
      const v = await formDialog({ title: t('pdf.importData'), icon: 'pdfImportData', fields: [{ id: 'row', label: t('pdf.importData.row', { n: r.rows }), icon: 'listNumber', type: 'number', value: 1, min: 1, max: r.rows, autofocus: true }] });
      if (!v) return;
      row = Math.max(1, Math.min(r.rows, Math.round(v.row))) - 1;
      r = await app.core('pdf.dataRead', { id: e.doc.id, data: file.data, row });
    }
    const n = Object.keys(r.values).length;
    if (!n && !r.notes) { app.notify('warning', t('pdf.importData.none')); return; }
    if (await e.edit('importData', [{ op: 'importData', data: file.data, row, fields: true, notes: r.notes > 0 }])) app.notify('success', t(r.unknown.length ? 'pdf.importData.some' : 'pdf.importData.done', { n, left: r.unknown.length }));
  }
  /** The values of many filled forms in one table: a spreadsheet. */
  async function collect() {
    const files = await app.chooseFiles(['pdf', 'fdf', 'xfdf', 'json']);
    if (!files?.length) return;
    const r = await app.core('pdf.dataCollect', { files });
    const bytes = new TextEncoder().encode(r.csv);
    let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    await app.openBytes(`${t('pdf.collectData.name')}.csv`, btoa(s));
    app.notify('success', t('pdf.collectData.done', { rows: r.rows, fields: r.fields }));
  }

  async function tabOrder() {
    const e = ed();
    const names = e.fields.filter((f) => f.widgets.some((w) => w.page === e.page)).map((f) => f.name);
    const v = await formDialog({ title: t('pdf.tabOrder'), icon: 'pdfTabOrder', note: t('pdf.tabOrder.note'), fields: [
      { id: 'by', label: t('pdf.tabOrder.by'), icon: 'pdfTabOrder', type: 'select', value: 'row', options: ['row', 'column', 'list'].map((k) => [k, t(`pdf.tabOrder.${k}`)]) },
      { id: 'names', label: t('pdf.tabOrder.names'), icon: 'pdfTextField', type: 'textarea', rows: 8, value: names.join('\n') },
      { id: 'all', label: t('pdf.allPages'), icon: 'pagesPanel', type: 'checkbox', value: false },
    ] });
    if (v) await e.edit('tabOrder', [{ op: 'tabOrder', by: v.by, names: v.names.split('\n').map((x) => x.trim()).filter(Boolean), ...(v.all ? {} : { pages: [e.page] }) }]);
  }

  async function copies() {
    const e = ed();
    const f = selectedField();
    const w = f?.widgets[0];
    if (!w) return;
    const v = await formDialog({ title: t('pdf.copyField'), icon: 'pdfFieldCopy', fields: [
      { id: 'where', label: t('pdf.copyField.where'), icon: 'pagesPanel', type: 'select', value: 'here', options: [['here', t('pdf.copyField.here')], ['pages', t('pdf.copyField.pages')]] },
      { id: 'cols', label: t('pdf.nup.cols'), icon: 'columns', type: 'number', value: 1, min: 1, max: 100 },
      { id: 'rows', label: t('pdf.nup.rows'), icon: 'rowBelow', type: 'number', value: 2, min: 1, max: 100 },
      { id: 'dx', label: t('pdf.copyField.dx'), icon: 'pdfFitWidth', type: 'number', value: Math.round(w.rect[2] + 10), unit: 'pt' },
      { id: 'dy', label: t('pdf.copyField.dy'), icon: 'pdfFitPage', type: 'number', value: Math.round(w.rect[3] + 6), unit: 'pt' },
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: '', placeholder: t('pdf.allPages') },
    ] });
    if (!v) return;
    await e.edit('copyField', [{ op: 'copyField', name: f.name, ...(v.where === 'pages' ? { pages: v.pages ? parsePages(v.pages, e.pageCount) : [...Array(e.pageCount).keys()] } : { rows: v.rows, cols: v.cols, dx: v.dx, dy: v.dy }) }]);
  }

  const fieldWrong = (e, f, r) => {
    const { min = null, max = null } = r.validate ?? f.validate ?? {};
    const range = min !== null && max !== null ? `${min} – ${max}` : min !== null ? `≥ ${min}` : max !== null ? `≤ ${max}` : '';
    app.notify('warning', r.error === 'range' ? t('pdf.field.wrongRange', { name: f.tooltip || f.name, range }) : t('pdf.field.wrongFormat', { name: f.tooltip || f.name, format: f.format?.pattern ?? t(`pdf.field.fmt.${f.format?.kind ?? 'number'}`) }));
  };

  return {
    commands: {
      'pdf.fieldProps': C('pdf.fieldProps', 'pdfFieldProps', props, onField),
      'pdf.copyField': C('pdf.copyField', 'pdfFieldCopy', copies, onField),
      'pdf.detectFields': C('pdf.detectFields', 'pdfDetectFields', detect),
      'pdf.tabOrder': C('pdf.tabOrder', 'pdfTabOrder', tabOrder, { enabled: () => has() && ed().fields.length > 1 }),
      'pdf.exportData': C('pdf.exportData', 'pdfExportData', exportData, { enabled: () => has() && ed().fields.length > 0 }),
      'pdf.importData': C('pdf.importData', 'pdfImportData', importData, { enabled: () => has() && ed().fields.length > 0 }),
      'pdf.collectData': C('pdf.collectData', 'pdfCollectData', collect, { enabled: () => true }),
    },
    hooks: { fieldWrong },
  };
}
