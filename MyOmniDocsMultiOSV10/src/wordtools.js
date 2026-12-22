// The word processor's further tools, beside the editing commands in app.js: mail merge (data from a
// spreadsheet, a CSV file or a typed list; merge, IF and record fields; preview; letters, envelopes
// and labels to a new document, to files, to PDF or to the printer), passwords and restricted
// editing, compare and combine, the document inspector, the accessibility checker and readability,
// more things to insert (column breaks, date and time, embedded files, text from a file, signature
// lines, QR codes and bar codes, charts, diagrams, drawings, linked text boxes, citations and the
// table of authorities), find with wildcards and special characters, go to, the outline view, split
// and side-by-side views, read mode, the immersive reader, zoom, the styles gallery, document themes,
// versions and the recovery of unsaved documents.
//
// app.js hands over what it has (ctx) and gets the commands, the menus' command ids and an API back.
// Every function that asks something takes the answers instead (`values`): the checks use that, and
// the desktop app, where the dialogs are windows of their own, is checked the same way.
import { formDialog, alertDialog, confirmDialog } from './ui/dialog.js';
import { useWindows, runInWindow } from './ui/winbridge.js';
import { renderDrawing, DRAWING_SIZE } from './ui/wordwindows.js';
import { escapeHtml } from './ui/dom.js';
import { icon } from './icons.js';
import { t, getLanguage } from './i18n.js';
import * as fmt from './editor/format.js';
import * as native from './platform/native.js';
import { chartSvg } from './office/chart.js';
import { chartDialog, drawable } from './wordcharts.js';
import { slidePng } from './slide/picture.js';
import { setShapes, setShapeSource, shapeList, prepareShapes } from './slide/render.js';
import { openPrint, printToPdfFile } from './ui/printwindow.js';
import { documentPdf } from './editor/pdfpages.js';
import { keepFont } from './editor/pdffonts.js';
import { masterTools } from './mastertools.js';
import { speak, blocksFrom } from './editor/readaloud.js';
import { setSpec, specOf, styleList, cssOf, withBase } from './editor/styles.js';
import { applyStyleTo } from './wordformat.js';
import { drawnChain, flowBoxes } from './editor/boxflow.js';
import { post, sendMessages } from './extras/mailsend.js';

const lang = () => getLanguage();
const stem = (name) => String(name ?? '').replace(/\.[^.]+$/, '');
const utf8 = (text) => new TextEncoder().encode(String(text ?? ''));
const errorText = (error) => String(error?.message ?? error ?? '');
const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote';

// ───────────────────────── merge fields (the core's codes: merge:Name, if:…, mergerec, mergenext)

export const MERGE_OPS = ['=', '<>', '<', '>', '<=', '>=', 'contains', 'empty', 'notEmpty'];
const enc = (s) => String(s ?? '').replace(/%/g, '%25').replace(/:/g, '%3A');
const dec = (s) => String(s ?? '').replace(/%3A/gi, ':').replace(/%25/g, '%');
export const isMergeCode = (code) => /^(merge:|if:)/.test(code) || code === 'mergerec' || code === 'mergenext';
export const ifCode = ({ field, op = '=', value = '', then = '', otherwise = '' }) => `if:${[field, op, value, then, otherwise].map(enc).join(':')}`;

/** What a merge field shows when no record is previewed (as the core's merge::field_label). */
export function mergeLabel(code) {
  if (code.startsWith('merge:')) return `«${code.slice(6)}»`;
  if (code === 'mergerec') return '«#»';
  if (code === 'mergenext') return '«Next»';
  if (code.startsWith('if:')) {
    const [field, op, value] = code.slice(3).split(':').map(dec);
    return op === 'empty' || op === 'notEmpty' ? `{IF «${field}» ${op}}` : `{IF «${field}» ${op || '='} "${value}"}`;
  }
  return '';
}

/** The usual categories of a table of authorities (1…7). */
export const AUTHORITY_CATEGORIES = [1, 2, 3, 4, 5, 6, 7];
export const AUTHORITIES = ':authorities';

// ───────────────────────── find: wildcards and special characters

/** Document themes: heading colour, accent, heading and body fonts. */
export const DOC_THEMES = {
  standard: { color: '#1f3864', accent: '#2f5496', heading: '', body: '' },
  ocean: { color: '#0b4f6c', accent: '#01baef', heading: 'Georgia', body: '' },
  forest: { color: '#2e5e3e', accent: '#5b8c51', heading: 'Cambria', body: 'Cambria' },
  sunset: { color: '#a33b20', accent: '#e07a2f', heading: 'Trebuchet MS', body: '' },
  violet: { color: '#4b2a7b', accent: '#7b52ab', heading: 'Segoe UI', body: 'Segoe UI' },
  slate: { color: '#333f4f', accent: '#5b6b7f', heading: 'Arial', body: 'Arial' },
  classic: { color: '#000000', accent: '#404040', heading: 'Times New Roman', body: 'Times New Roman' },
  modern: { color: '#0f6e6e', accent: '#14a3a3', heading: 'Verdana', body: 'Verdana' },
  korean: { color: '#1f3864', accent: '#2f5496', heading: 'Malgun Gothic', body: 'Malgun Gothic' },
};
const THEMED_STYLES = ['title', 'subtitle', 'h1', 'h2', 'h3', 'h4'];

export const DATE_FORMATS = [
  { id: 'long', fmt: { dateStyle: 'full' } },
  { id: 'medium', fmt: { dateStyle: 'long' } },
  { id: 'short', fmt: { dateStyle: 'short' } },
  { id: 'iso', iso: 'date' },
  { id: 'monthYear', fmt: { year: 'numeric', month: 'long' } },
  { id: 'dateTime', fmt: { dateStyle: 'long', timeStyle: 'short' } },
  { id: 'time', fmt: { timeStyle: 'short' } },
  { id: 'timeSeconds', fmt: { timeStyle: 'medium' } },
  { id: 'isoTime', iso: 'dateTime' },
];

export function dateText(id, when = new Date(), language = lang()) {
  const f = DATE_FORMATS.find((d) => d.id === id) ?? DATE_FORMATS[0];
  const pad = (n) => String(n).padStart(2, '0');
  if (f.iso === 'date') return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
  if (f.iso === 'dateTime') return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}:${pad(when.getMinutes())}`;
  return new Intl.DateTimeFormat(language === 'ko' ? 'ko-KR' : 'en-US', f.fmt).format(when);
}

// ───────────────────────── pictures drawn here (SVG and canvas → PNG)

const loadImage = (src) => new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('picture')); img.src = src; });

/** An SVG text as a PNG data URL `scale` times its own size (on white unless `transparent`). */
export async function svgToPng(svg, { scale = 2, background = '#ffffff' } = {}) {
  const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  const w = Math.max(1, Math.round((img.naturalWidth || 300) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || 150) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (background) { g.fillStyle = background; g.fillRect(0, 0, w, h); }
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/png');
}

/** A signature line as a picture: the ✕, the line and the signer's name and title under it. */
export function signaturePng({ name = '', title = '', email = '' }, width = 720, height = 260) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, width, height);
  g.strokeStyle = '#000000';
  g.fillStyle = '#000000';
  g.lineWidth = 3;
  const lineY = 140;
  g.font = '64px "Segoe UI", "Malgun Gothic", sans-serif';
  g.fillText('✕', 24, lineY - 16);
  g.beginPath();
  g.moveTo(20, lineY);
  g.lineTo(width - 20, lineY);
  g.stroke();
  g.font = '34px "Segoe UI", "Malgun Gothic", sans-serif';
  const lines = [name, title, email].filter((s) => String(s).trim());
  lines.forEach((text, i) => g.fillText(String(text), 24, lineY + 44 + i * 40, width - 48));
  return canvas.toDataURL('image/png');
}

/** The picture of an embedded file: a sheet of paper with its kind, and its name below. */
export function filePng(name, width = 270, height = 210) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  const [w, h, fold] = [96, 120, 30];
  const [x, y] = [(width - w) / 2, 10];
  g.lineWidth = 4;
  g.lineJoin = 'round';
  g.strokeStyle = '#5b6b7f';
  g.fillStyle = '#ffffff';
  g.beginPath();
  for (const [px, py] of [[x, y], [x + w - fold, y], [x + w, y + fold], [x + w, y + h], [x, y + h]]) g.lineTo(px, py);
  g.closePath();
  g.fill();
  g.stroke();
  g.beginPath();
  g.moveTo(x + w - fold, y);
  g.lineTo(x + w - fold, y + fold);
  g.lineTo(x + w, y + fold);
  g.stroke();
  g.textAlign = 'center';
  g.fillStyle = '#2b5d9b';
  g.font = 'bold 28px "Segoe UI", "Malgun Gothic", sans-serif';
  g.fillText(name.includes('.') ? name.split('.').pop().slice(0, 5).toUpperCase() : '', width / 2, y + 86, w - 12);
  g.fillStyle = '#202020';
  g.font = '28px "Segoe UI", "Malgun Gothic", sans-serif';
  let label = name;
  while (label.length > 4 && g.measureText(label).width > width - 8) label = `${label.slice(0, -2)}…`;
  g.fillText(label, width / 2, y + h + 46);
  return canvas.toDataURL('image/png');
}

/** Chart data typed as rows: the first row names the series (its first cell is left empty), each next row a category and its values. */
export function chartFromText(text, kind = 'column', title = '') {
  const rows = String(text ?? '').split(/\r?\n/).map((line) => line.split(/\t|,|;/).map((c) => c.trim())).filter((r) => r.some(Boolean));
  if (rows.length < 2) return null;
  const [head, ...body] = rows;
  const names = head.slice(1);
  const series = names.map((name, i) => ({ name: name || `${i + 1}`, values: body.map((r) => Number(String(r[i + 1] ?? '').replace(/,/g, '')) || 0) }));
  return { kind, title, categories: body.map((r) => r[0] ?? ''), series, legend: series.length > 1 || ['pie', 'doughnut'].includes(kind) ? 'bottom' : 'none' };
}

/** A chart's data sheet as text (tab-separated rows, as chartFromText reads them). */
export function chartToText(chart) {
  const series = chart?.series ?? [];
  const head = ['', ...series.map((s) => s.name ?? '')].join('\t');
  const count = Math.max(chart?.categories?.length ?? 0, ...series.map((s) => s.values?.length ?? 0));
  const rows = Array.from({ length: count }, (_, i) => [chart?.categories?.[i] ?? '', ...series.map((s) => s.values?.[i] ?? '')].join('\t'));
  return [head, ...rows].join('\n');
}

/** A chart as a PNG data URL (chartSvg on white): the data in the word processor's form (wordcharts.js) or the renderer's. */
export async function chartPng(chart, width = 560, height = 340) {
  const svg = chartSvg(drawable(chart), width, height, { font: 'Segoe UI, Malgun Gothic, sans-serif' });
  const wrapped = svg.includes('xmlns=') ? svg : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  return svgToPng(wrapped, { scale: 2 });
}


/** A small key-value store (IndexedDB) for versions and recovered documents. */
function store(name) {
  let opened = null;
  const db = () => (opened ??= new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('no storage')); return; }
    const req = indexedDB.open(`myomnidocs-${name}`, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('items');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
  const run = async (mode, fn) => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction('items', mode);
      const req = fn(tx.objectStore('items'));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
    });
  };
  return {
    get: (key) => run('readonly', (s) => s.get(key)),
    set: (key, value) => run('readwrite', (s) => s.put(value, key)),
    remove: (key) => run('readwrite', (s) => s.delete(key)),
    keys: () => run('readonly', (s) => s.getAllKeys()),
  };
}

const versionsStore = store('versions');
const recoveryStore = store('recovery');
// This run; it holds a lock of its name, so that another window sees that it is still there (suite/session.js).
export const SESSION = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
globalThis.navigator?.locks?.request(`myomnidocs-session-${SESSION}`, () => new Promise(() => {})).catch(() => {});
const MAX_VERSIONS = 20;

// ───────────────────────── the tools

export function wordTools(ctx) {
  const { C } = ctx;
  const doc = () => ctx.activeDoc();
  const view = () => ctx.view();
  const has = () => ctx.onDoc();
  const mm = () => doc()?.model?.mailMerge ?? null;
  const hasData = () => has() && Boolean(mm()?.fields?.length);
  const core = (method, args) => native.core(method, args);
  const ask = (params) => formDialog(params);

  // ── mail merge

  function mergeSpans(v = view()) {
    if (!v) return [];
    return [...v.body.querySelectorAll('span.field[data-field]'), ...v.notes.querySelectorAll('span.field[data-field]')].filter((s) => isMergeCode(s.dataset.field));
  }

  /** The merge fields show the record being previewed, or their «names». */
  async function refreshPreview(d = doc()) {
    if (!d?.view) return null;
    const spans = mergeSpans(d.view);
    const data = d.model.mailMerge;
    ctx.root.classList.toggle('merge-previewing', Boolean(d.mergePreview && d === doc()));
    if (!d.mergePreview || !data?.records?.length) {
      for (const s of spans) { const label = mergeLabel(s.dataset.field); if (s.textContent !== label) s.textContent = label; }
      return null;
    }
    const codes = [...new Set(spans.map((s) => s.dataset.field))];
    const r = await core('mergeValues', { mailMerge: data, position: d.mergePosition ?? 0, fields: codes });
    d.mergePosition = r.position;
    for (const s of spans) { const text = r.values[s.dataset.field] ?? ''; if (s.textContent !== text) s.textContent = text; }
    d.view.queueLayout();
    return r;
  }

  async function setMergeData(data, source) {
    ctx.changeModel('mailMerge', (m) => {
      const old = m.mailMerge ?? {};
      m.mailMerge = { kind: old.kind || 'letters', layout: old.layout || '', source, fields: data.fields, records: data.records, excluded: [], filters: [], current: 0 };
    });
    const d = doc();
    d.mergePosition = 0;
    await refreshPreview(d);
    ctx.notify('success', t('merge.loaded', { n: data.records.length, fields: data.fields.length }));
    return d.model.mailMerge;
  }

  /** Mailings → Use an existing list…: a spreadsheet (its first sheet with data, or the one chosen), CSV or text. values: { name, data (base64), sheet? }. */
  async function mailFromFile(values = null) {
    let file = values;
    if (!file) {
      const [chosen] = await native.chooseFiles([{ name: t('merge.dataFiles'), extensions: ['xlsx', 'xlsm', 'xlsb', 'xls', 'ods', 'csv', 'tsv', 'txt'] }], { multiple: false });
      if (!chosen) return null;
      file = { name: native.baseName(chosen.path), data: await native.readBase64(chosen) };
    }
    let data = await core('mergeData', { name: file.name, data: file.data, sheet: file.sheet ?? '' });
    if (!values && data.sheets.length > 1) {
      const pick = await ask({ title: t('cmd.mailFromFile'), icon: 'mergeSource', fields: [{ id: 'sheet', label: t('merge.sheet'), icon: 'csvFile', type: 'select', value: data.sheets[0], options: data.sheets.map((s) => [s, s]) }] });
      if (!pick) return null;
      if (pick.sheet !== data.sheets[0]) data = await core('mergeData', { name: file.name, data: file.data, sheet: pick.sheet });
    }
    if (!data.fields.length) { ctx.notify('warning', t('merge.noData')); return null; }
    return setMergeData(data, file.name);
  }

  /** Mailings → Type a new list…: one record a line, the first line names the fields (tab or comma between). values: { text }. */
  async function mailTypeList(values = null) {
    const m = mm();
    const text = m?.fields?.length ? [m.fields, ...m.records].map((r) => r.join('\t')).join('\n') : t('merge.sampleList');
    values ??= await ask({ title: t('cmd.mailTypeList'), icon: 'mergeTypeList', width: 640, note: t('merge.typeNote'), fields: [{ id: 'text', label: t('merge.list'), icon: 'mergeTypeList', type: 'textarea', rows: 10, value: text, autofocus: true }] });
    if (!values || !String(values.text).trim()) return null;
    const data = await core('mergeData', { name: 'list.txt', data: native.toBase64(utf8(values.text)) });
    if (!data.fields.length) { ctx.notify('warning', t('merge.noData')); return null; }
    return setMergeData(data, '');
  }

  /** Mailings → Edit recipients…: which records take part (by hand and by rules). values: { rules: [{ field, op, value }], excluded: [i] }. */
  async function mailEditList(values = null) {
    const m = mm();
    if (!m) return null;
    const shown = m.records.slice(0, 40);
    if (!values) {
      const fieldOptions = [['', t('merge.noRule')], ...m.fields.map((f) => [f, f])];
      const opOptions = MERGE_OPS.map((op) => [op, t(`merge.op.${op}`)]);
      const rule = (i) => m.filters[i] ?? { field: '', op: '=', value: '' };
      const ruleFields = [0, 1].flatMap((i) => [
        { id: `f${i}`, label: t('merge.rule', { n: i + 1 }), icon: 'filter', type: 'select', value: rule(i).field, options: fieldOptions },
        { id: `o${i}`, label: t('merge.operator'), icon: 'mergeIf', type: 'select', value: rule(i).op || '=', options: opOptions },
        { id: `v${i}`, label: t('merge.value'), icon: 'textTool', type: 'text', value: rule(i).value },
      ]);
      const recordFields = shown.map((r, i) => ({ id: `r${i}`, label: `${i + 1}. ${r.filter((x) => String(x).trim()).slice(0, 3).join(' · ')}`.slice(0, 44), icon: 'user', type: 'checkbox', value: !m.excluded.includes(i) }));
      const answer = await ask({ title: t('cmd.mailEditList'), icon: 'mergeRecipients', width: 560, labelWidth: 230, maxHeight: 460, note: m.records.length > shown.length ? t('merge.firstShown', { n: shown.length, total: m.records.length }) : '', fields: [...ruleFields, ...recordFields] });
      if (!answer) return null;
      values = {
        rules: [0, 1].map((i) => ({ field: answer[`f${i}`], op: answer[`o${i}`], value: answer[`v${i}`] })).filter((r) => r.field),
        excluded: [...shown.keys()].filter((i) => !answer[`r${i}`]).concat(m.excluded.filter((i) => i >= shown.length)),
      };
    }
    ctx.changeModel('mailMerge', (model) => { model.mailMerge = { ...model.mailMerge, filters: values.rules ?? [], excluded: values.excluded ?? [] }; });
    const d = doc();
    d.mergePosition = 0;
    const r = await core('mergeValues', { mailMerge: d.model.mailMerge, position: 0, fields: [] });
    await refreshPreview(d);
    ctx.notify('info', t('merge.active', { n: r.active.length, total: d.model.mailMerge.records.length }));
    return r.active;
  }

  function insertMergeCode(code) {
    const ok = ctx.edit('mergeField', () => fmt.insertHtml(`<span class="field" data-field="${escapeHtml(code)}" contenteditable="false">${escapeHtml(mergeLabel(code))}</span>&#8203;`));
    if (ok) refreshPreview();
    return ok;
  }

  /** Mailings → Insert merge field…: values { field }. */
  async function mailInsertField(values = null) {
    const m = mm();
    if (!m) return false;
    values ??= await ask({ title: t('cmd.mailInsertField'), icon: 'mergeField', fields: [{ id: 'field', label: t('merge.field'), icon: 'mergeField', type: 'select', value: m.fields[0], options: m.fields.map((f) => [f, f]) }] });
    if (!values?.field) return false;
    return insertMergeCode(`merge:${values.field}`);
  }

  /** Mailings → Rules → If…Then…Else…: values { field, op, value, then, otherwise }. */
  async function mailIfField(values = null) {
    const m = mm();
    if (!m) return false;
    values ??= await ask({ title: t('cmd.mailIfField'), icon: 'mergeIf', width: 520, fields: [
      { id: 'field', label: t('merge.field'), icon: 'mergeField', type: 'select', value: m.fields[0], options: m.fields.map((f) => [f, f]) },
      { id: 'op', label: t('merge.operator'), icon: 'mergeIf', type: 'select', value: '=', options: MERGE_OPS.map((op) => [op, t(`merge.op.${op}`)]) },
      { id: 'value', label: t('merge.value'), icon: 'textTool', type: 'text', value: '' },
      { id: 'then', label: t('merge.then'), icon: 'check', type: 'text', value: '' },
      { id: 'otherwise', label: t('merge.otherwise'), icon: 'close', type: 'text', value: '' },
    ] });
    if (!values?.field) return false;
    return insertMergeCode(ifCode(values));
  }

  async function showRecord(position) {
    const d = doc();
    if (!d?.model.mailMerge?.records?.length) { ctx.notify('warning', t('merge.noData')); return null; }
    d.mergePreview = true;
    d.mergePosition = Math.max(0, position);
    const r = await refreshPreview(d);
    if (r) ctx.notify('info', r.record == null ? t('merge.noneActive') : t('merge.showing', { n: r.position + 1, total: r.active.length, record: r.record + 1 }));
    ctx.renderToolbarState();
    return r;
  }

  async function mailPreview(on = null) {
    const d = doc();
    if (!d) return null;
    d.mergePreview = on ?? !d.mergePreview;
    if (d.mergePreview) return showRecord(d.mergePosition ?? 0);
    await refreshPreview(d);
    ctx.renderToolbarState();
    return null;
  }
  const step = async (to) => {
    const d = doc();
    const pos = d.mergePosition ?? 0;
    const r = await core('mergeValues', { mailMerge: d.model.mailMerge, position: 0, fields: [] });
    const last = Math.max(0, r.active.length - 1);
    return showRecord(to === 'first' ? 0 : to === 'last' ? last : Math.min(last, Math.max(0, pos + to)));
  };

  /** The document as it is now, merged with every record that takes part (one section a copy). */
  async function mergedDocument() {
    const d = doc();
    const model = await ctx.modelOf(d);
    if (!model.mailMerge?.records?.length) { ctx.notify('warning', t('merge.noData')); return null; }
    return { d, merged: await core('merge', { doc: model }), model };
  }

  async function mailFinishDoc() {
    const r = await mergedDocument();
    if (!r) return null;
    return ctx.newDocument(r.merged, t('merge.mergedName', { name: stem(r.d.name) }));
  }

  const FILE_FORMATS = [['docx', 'docx'], ['odocx', 'odocx'], ['odt', 'odt'], ['doc', 'doc'], ['rtf', 'rtf'], ['html', 'html'], ['txt', 'txt']];

  /** Finish → Individual files: one file a record (or a sheet of labels), named after the record. values { format }. */
  async function mailFinishFiles(values = null) {
    const d = doc();
    const model = await ctx.modelOf(d);
    if (!model.mailMerge?.records?.length) { ctx.notify('warning', t('merge.noData')); return 0; }
    values ??= await ask({ title: t('cmd.mailFinishFiles'), icon: 'mergeFiles', fields: [{ id: 'format', label: t('merge.format'), icon: 'saveAs', type: 'select', value: 'docx', options: FILE_FORMATS.map(([id, ext]) => [id, `${t(`format.${id}`, null, id.toUpperCase())} (.${ext})`]) }] });
    if (!values) return 0;
    const format = values.format;
    const ext = FILE_FORMATS.find(([id]) => id === format)?.[1] ?? format;
    const { docs, names } = await core('mergeEach', { doc: model });
    let dir = null;
    let first = null;
    if (native.desktop) {
      first = await native.chooseSavePath(`${names[0] ?? '1'}.${ext}`, [{ name: ext.toUpperCase(), extensions: [ext] }]);
      if (!first) return 0;
      dir = native.dirOf(first);
    }
    const sep = dir?.includes('\\') ? '\\' : '/';
    let n = 0;
    for (const [i, each] of docs.entries()) {
      const name = `${names[i] || i + 1}.${ext}`;
      const target = dir ? { path: i === 0 ? first : `${dir}${sep}${name}` } : { name };
      const saved = await native.saveDocument(each, format, target, 'export');
      if (!saved) break;
      n += 1;
    }
    ctx.notify('success', t('merge.filesWritten', { n }));
    return n;
  }

  /**
   * Finish → E-mail: one message a record, to the address in one of its fields; «Field» in the subject is
   * filled in as well. values { field, subject, as: 'html' | 'text' | 'docx' }.
   */
  async function mailFinishMail(values = null) {
    const d = doc();
    const model = await ctx.modelOf(d);
    const mm = model.mailMerge;
    if (!mm?.records?.length) { ctx.notify('warning', t('merge.noData')); return null; }
    if (!post.on) { await alertDialog({ title: t('cmd.mailFinishMail'), message: t('mail.desktopOnly'), icon: 'mergeMail' }); return null; }
    values ??= await ask({ title: t('cmd.mailFinishMail'), icon: 'mergeMail', width: 540, labelWidth: 190, note: t('merge.mailNote'), fields: [
      { id: 'field', label: t('merge.mailField'), icon: 'shareEmail', type: 'select', value: mm.fields.find((f) => /mail|메일/i.test(f)) ?? mm.fields[0], options: mm.fields.map((f) => [f, f]) },
      { id: 'subject', label: t('merge.mailSubject'), icon: 'tag', value: stem(d.name), autofocus: true },
      { id: 'as', label: t('merge.mailAs'), icon: 'saveAs', type: 'select', value: 'html', options: ['html', 'text', 'docx'].map((x) => [x, t(`merge.mailAs.${x}`)]) },
    ] });
    if (!values) return null;
    const bytes = (each, format) => core('export', { doc: each, format });
    const textOf = async (each, format) => new TextDecoder().decode(native.fromBase64(await bytes(each, format))).replace(/^\ufeff/, '');
    const { active } = await core('mergeValues', { mailMerge: mm, position: 0, fields: [] });
    const messages = [];
    for (const [position, record] of active.entries()) {
      const said = (await core('mergeValues', { mailMerge: mm, position, fields: mm.fields.map((f) => `merge:${f}`) })).values;
      const to = String(said[`merge:${values.field}`] ?? '').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
      if (!to.length) continue; // (a record without an address gets nothing)
      const subject = String(values.subject).replace(/«([^»]+)»/g, (all, f) => said[`merge:${f}`] ?? all);
      const each = await core('merge', { doc: { ...model, mailMerge: { ...mm, excluded: mm.records.map((_, i) => i).filter((i) => i !== record) } } });
      if (values.as === 'docx') messages.push({ to, subject, text: '', attachments: [{ name: `${subject.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'document'}.docx`, data: await bytes(each, 'docx') }] });
      else messages.push({ to, subject, text: await textOf(each, 'txt'), ...(values.as === 'html' ? { html: await textOf(each, 'html') } : {}) });
    }
    if (!messages.length) { ctx.notify('warning', t('mail.none')); return null; }
    return sendMessages(messages, { document: d.name });
  }

  /** What the print window gets for a model: its HTML and page setup. */
  async function printContent(model, title) {
    const full = new TextDecoder().decode(native.fromBase64(await core('export', { doc: model, format: 'html' })));
    const html = full.replace(/<\/head>/i, '<style data-print-doc>body { max-width: none !important; margin: 0 !important; padding: 0 !important; } hr.page-break { break-after: page; border: 0; margin: 0; }</style></head>');
    const pg = model.page ?? {};
    const paged = await ctx.pagedContent?.(full, model, title);
    if (paged) return paged;
    const page = { width: pg.width || 210, height: pg.height || 297, margins: [pg.marginTop ?? 25.4, pg.marginRight ?? 25.4, pg.marginBottom ?? 25.4, pg.marginLeft ?? 25.4] };
    return { kind: 'document', html, title, page };
  }
  /** A model to the print window (the printer or a PDF printer). */
  async function printModel(model, title, pdf = false) {
    return openPrint({ ...(await printContent(model, title)), pdf });
  }
  /** No font of the computer can be read here: the user may give a font file (kept for the next PDF). */
  async function choosePdfFont(chars) {
    const yes = await confirmDialog({ title: t('cmd.mailFinishPdf'), message: t('merge.pdfFont', { chars: [...chars].slice(0, 12).join('') }), icon: 'pdfFont', yes: t('pdf.font.choose') });
    if (yes !== 'yes') return false;
    const [file] = await native.chooseFiles([{ name: 'TTF · OTF · TTC', extensions: ['ttf', 'otf', 'ttc'] }], { multiple: false });
    if (!file) return false;
    return keepFont(native.baseName(file.path ?? file.name ?? file.file?.name ?? 'font'), native.fromBase64(await native.readBase64(file)));
  }

  /**
   * Finish → Merge to PDF: the merged letters written straight to a PDF file, no print window. On the
   * desktop the print view's pages (as Share as PDF writes them); in the browser the editor's own pages,
   * their text written as text with its fonts embedded (editor/pdfpages.js). values { path } (desktop: where; asked otherwise), { bytesOnly }
   * (browser: give the bytes back, save nothing). → the path (desktop) or the PDF's bytes, null when cancelled.
   */
  async function mailFinishPdf(values = null) {
    const r = await mergedDocument();
    if (!r) return null;
    const name = `${stem(r.d.name) || 'merge'}.pdf`;
    if (native.desktop) {
      const content = await printContent(r.merged, name);
      const path = values?.path ?? await native.chooseSavePdf(name);
      if (!path) return null;
      await printToPdfFile(content, path);
      ctx.notify('success', t('merge.pdfWritten', { name: native.baseName(path) }));
      return path;
    }
    const made = await ctx.busy(t('merge.pdfMaking'), () => documentPdf(ctx.objects().forPaper(r.merged), { core, settings: ctx.state.settings, name, refresh: (v) => ctx.updateTocs(v), ask: values?.bytesOnly ? null : choosePdfFont }));
    const bytes = native.fromBase64(made.data);
    if (values?.bytesOnly) return bytes;
    const saved = await native.saveBytes(bytes, name, 'PDF', 'pdf');
    if (!saved) return null;
    ctx.notify('success', t('merge.pdfWritten', { name: typeof saved === 'string' ? saved : name }));
    return bytes;
  }
  async function mailFinishPrint(pdf = false) {
    const r = await mergedDocument();
    if (!r) return null;
    return printModel(r.merged, `${stem(r.d.name)}${pdf ? '.pdf' : ''}`, pdf);
  }

  /** Mailings → Remove the data: the fields stay, the records go. */
  async function mailRemoveData(confirmed = false) {
    if (!confirmed && (await confirmDialog({ title: t('cmd.mailRemoveData'), message: t('merge.removeAsk'), icon: 'mergeDetach', yes: t('action.remove', null, t('action.ok')), danger: true })) !== 'yes') return false;
    const d = doc();
    d.mergePreview = false;
    ctx.changeModel('mailMerge', (m) => { m.mailMerge = null; });
    await refreshPreview(d);
    return true;
  }

  /** «Name» «Street» lines → the core's lines: field names, or fixed text as "=text". */
  const addressLines = (text) => String(text ?? '').split(/\r?\n/).map((line) => [...line.matchAll(/«([^»]+)»|([^«]+)/g)].map((m) => (m[1] ? m[1].trim() : `=${m[2].trim()}`)).filter((p) => p !== '=')).filter((l) => l.length);
  const defaultAddress = () => (mm()?.fields ?? []).slice(0, 3).map((f) => `«${f}»`).join('\n');
  let layouts = null;
  const mergeLayouts = async () => (layouts ??= await core('mergeLayouts', {}));

  /** Mailings → Envelopes…: values { id, returnAddress, address }. A new document, merged later. */
  async function envelopes(values = null) {
    const { envelopes: list } = await mergeLayouts();
    values ??= await ask({ title: t('cmd.envelopes'), icon: 'envelope', width: 560, note: t('merge.addressNote'), fields: [
      { id: 'id', label: t('merge.envelopeSize'), icon: 'envelope', type: 'select', value: list[0].id, options: list.map((e) => [e.id, `${t(`envelope.${e.id}`, null, e.id.toUpperCase())} (${e.width} × ${e.height} mm)`]) },
      { id: 'returnAddress', label: t('merge.returnAddress'), icon: 'home', type: 'textarea', rows: 3, value: '' },
      { id: 'address', label: t('merge.address'), icon: 'user', type: 'textarea', rows: 4, value: defaultAddress() },
    ] });
    if (!values) return null;
    const made = await core('envelope', { id: values.id, returnAddress: values.returnAddress ?? '', lines: addressLines(values.address), mailMerge: mm() ?? {} });
    return ctx.newDocument(made, t('merge.envelopeName'));
  }

  /** Mailings → Labels…: values { id, address }. */
  async function labels(values = null) {
    const { labels: list } = await mergeLayouts();
    values ??= await ask({ title: t('cmd.labels'), icon: 'labelSheet', width: 560, note: t('merge.addressNote'), fields: [
      { id: 'id', label: t('merge.labelSheet'), icon: 'labelSheet', type: 'select', value: list[0].id, options: list.map((s) => [s.id, t('merge.labelOption', { cols: s.columns, rows: s.rows, w: s.label[0], h: s.label[1], paper: s.paper[0] > 211 ? 'Letter' : 'A4' })]) },
      { id: 'address', label: t('merge.address'), icon: 'user', type: 'textarea', rows: 4, value: defaultAddress() },
    ] });
    if (!values) return null;
    const made = await core('labels', { id: values.id, lines: addressLines(values.address), mailMerge: mm() ?? {} });
    return ctx.newDocument(made, t('merge.labelsName'));
  }

  // ── passwords and restricted editing

  /** File → Protect → Encrypt with password…: values { password, confirm } (empty: no password). */
  async function encryptDoc(values = null) {
    const d = doc();
    if (!d) return false;
    values ??= await ask({ title: t('cmd.encryptDoc'), icon: 'fileLock', note: t('encrypt.note'), fields: [
      { id: 'password', label: t('encrypt.password'), icon: 'fileLock', type: 'password', value: '', autofocus: true },
      { id: 'confirm', label: t('encrypt.confirm'), icon: 'fileLock', type: 'password', value: '' },
    ] });
    if (!values) return false;
    if (String(values.password) !== String(values.confirm ?? values.password)) { ctx.notify('error', t('encrypt.mismatch')); return false; }
    d.password = String(values.password ?? '');
    // The next save writes the file again (with or without the password).
    d.savedSerial = -1;
    ctx.renderAll();
    ctx.notify('success', d.password ? t(['docx', 'dotx', 'odocx', 'odt', 'odm', 'doc'].includes(d.format) ? 'encrypt.set' : 'encrypt.setOther') : t('encrypt.removed'));
    return true;
  }

  /** A file that needs a password: asked for until it fits (or cancelled) → what native.openDocument gives. */
  async function openEncrypted(file, password = null) {
    const data = await native.readBase64(file);
    const name = file.file?.name ?? native.baseName(file.path);
    for (;;) {
      const pw = password ?? (await ask({ title: t('encrypt.openTitle'), icon: 'fileLock', note: name, fields: [{ id: 'password', label: t('encrypt.password'), icon: 'fileLock', type: 'password', value: '', autofocus: true }] }))?.password;
      if (pw == null) return null;
      try {
        const [model, kind] = await Promise.all([core('import', { name, data, password: pw }), core('detect', { name, data })]);
        return { doc: model, kind, path: file.path ?? name, name, handle: file.handle ?? null, web: Boolean(file.file || file.handle) || !native.desktop, password: pw };
      } catch (error) {
        if (!errorText(error).includes('PASSWORD_WRONG') || password != null) throw error;
        ctx.notify('error', t('encrypt.wrong'));
      }
    }
  }

  const PROTECT_MODES = ['readOnly', 'comments', 'trackedChanges', 'forms'];
  const protection = (d = doc()) => d?.model?.protection?.mode || '';
  /** Whether a change (by its undo label) is not allowed in the active document. */
  function blocks(label) {
    const mode = protection();
    if (mode === 'trackedChanges' && ['accept', 'reject', 'acceptAll', 'rejectAll', 'review'].includes(label)) { ctx.notify('warning', t('review.locked')); return true; }
    if (!mode || mode === 'trackedChanges' || ['protect', 'test'].includes(label)) return false;
    if (mode === 'comments' && ['comment', 'comments'].includes(label)) return false;
    if (mode === 'forms' && ['check', 'control'].includes(label)) return false;
    ctx.notify('warning', t('protect.blocked'));
    return true;
  }
  /** The editor of a protected document: read only (comments and forms through their commands), or always tracking. */
  function applyProtection(d = doc()) {
    if (!d?.view) return;
    const mode = protection(d);
    const locked = ['readOnly', 'comments', 'forms'].includes(mode);
    for (const el of [d.view.body, d.view.notes]) { el.contentEditable = locked ? 'false' : 'true'; ctx.plus?.().prepare(el, d); }
    if (d === doc()) {
      ctx.root.classList.toggle('doc-protected', Boolean(mode));
      if (mode === 'trackedChanges' && !ctx.state.settings.trackChanges) ctx.updateSettings({ trackChanges: true }, { quiet: true });
    }
  }

  /** Review → Restrict editing…: values { mode, password, confirm }. */
  async function restrictEditing(values = null) {
    const d = doc();
    if (!d) return false;
    values ??= await ask({ title: t('cmd.restrictEditing'), icon: 'restrictEdit', note: t('protect.note'), fields: [
      { id: 'mode', label: t('protect.mode'), icon: 'restrictEdit', type: 'select', value: protection(d) || 'readOnly', options: PROTECT_MODES.map((m) => [m, t(`protect.${m}`)]) },
      { id: 'password', label: t('encrypt.password'), icon: 'fileLock', type: 'password', value: '' },
      { id: 'confirm', label: t('encrypt.confirm'), icon: 'fileLock', type: 'password', value: '' },
    ] });
    if (!values) return false;
    if (String(values.password ?? '') !== String(values.confirm ?? values.password ?? '')) { ctx.notify('error', t('encrypt.mismatch')); return false; }
    const next = await core('protect', { protection: d.model.protection ?? {}, mode: values.mode, password: values.password ?? '' });
    ctx.changeModel('protect', (m) => { m.protection = next; });
    applyProtection(d);
    ctx.notify('success', t('protect.on', { mode: t(`protect.${values.mode}`) }));
    return true;
  }

  /** Review → Stop protection: values { password }. */
  async function stopProtection(values = null) {
    const d = doc();
    const current = d?.model.protection;
    if (!current?.mode) { ctx.notify('info', t('protect.none')); return false; }
    if (current.hash) {
      values ??= await ask({ title: t('cmd.stopProtection'), icon: 'unprotect', fields: [{ id: 'password', label: t('encrypt.password'), icon: 'fileLock', type: 'password', value: '', autofocus: true }] });
      if (!values) return false;
      if (!(await core('checkProtection', { protection: current, password: values.password ?? '' }))) { ctx.notify('error', t('encrypt.wrong')); return false; }
    }
    ctx.changeModel('protect', (m) => { m.protection = { mode: '', hash: '', salt: '', spin: 0 }; });
    applyProtection(d);
    ctx.notify('success', t('protect.off'));
    return true;
  }

  // ── compare and combine

  async function chooseDocument(values) {
    if (values?.data) return core('import', { name: values.name, data: values.data, password: values.password ?? '' });
    const [chosen] = await native.chooseFiles([{ name: t('filter.word'), extensions: ['odocx', 'mdoc', 'docx', 'docm', 'dotx', 'doc', 'odt', 'rtf', 'hwp', 'hwpx', 'html', 'md', 'txt'] }], { multiple: false });
    if (!chosen) return null;
    try {
      return await core('import', { name: native.baseName(chosen.path), data: await native.readBase64(chosen) });
    } catch (error) {
      if (!errorText(error).includes('PASSWORD_REQUIRED')) throw error;
      return (await openEncrypted(chosen))?.doc ?? null;
    }
  }

  /** Review → Compare…: the current document (original) with another (revised) → a new document with the differences as tracked changes. */
  async function compareDocs(values = null, method = 'compare') {
    const d = doc();
    if (!d) return null;
    const revised = await chooseDocument(values);
    if (!revised) return null;
    const original = await ctx.modelOf(d);
    const result = await ctx.busy(t('compare.working'), () => core(method, { original, revised, author: values?.author ?? ctx.authorName(), date: new Date().toISOString().slice(0, 19) + 'Z' }));
    const made = await ctx.newDocument(result, t(method === 'compare' ? 'compare.resultName' : 'compare.combinedName', { name: stem(d.name) }));
    ctx.updateSettings({ rightOpen: true, rightTab: 'review' }, { quiet: true });
    return made;
  }

  // ── the inspector, accessibility, readability

  /** The document again from a model (the inspector's cleaning), as one undo step. */
  async function replaceModel(d, model, label) {
    const parts = await core('toEditor', { doc: model });
    d.model = model;
    d.view.load(model, parts);
    ctx.commit(label);
    applyProtection(d);
  }

  const INSPECT_PARTS = ['comments', 'revisions', 'properties', 'headersFooters', 'mergeData', 'hiddenText', 'watermark'];
  /** File → Inspect document…: what the document carries, and what to remove. values { parts: [...] }. */
  const COMPAT_FORMATS = ['doc', 'rtf', 'docx', 'odt', 'hwp', 'hwpx', 'html', 'epub'];
  async function inspectDoc(values = null) {
    const d = doc();
    if (!d) return null;
    const model = await ctx.modelOf(d);
    const found = await core('inspect', { doc: model });
    const what = {
      comments: found.comments ? t('inspect.count', { n: found.comments }) : '',
      revisions: found.revisions ? t('inspect.count', { n: found.revisions }) : '',
      properties: found.properties.length || found.people.length ? [...found.people, ...found.properties].slice(0, 4).join(', ') : '',
      headersFooters: found.headersFooters ? t('inspect.found') : '',
      mergeData: found.mergeData ? t('inspect.found') : '',
      hiddenText: found.hiddenText ? t('inspect.count', { n: found.hiddenText }) : '',
      watermark: found.watermark ? t('inspect.found') : '',
    };
    if (!values) {
      const answer = await ask({ title: t('cmd.inspectDoc'), icon: 'docInspect', width: 580, labelWidth: 220, ok: t('inspect.remove'), note: t('inspect.note'), fields: INSPECT_PARTS.map((id) => ({ id, label: `${t(`inspect.${id}`)} — ${what[id] || t('inspect.none')}`, icon: id === 'comments' ? 'comment' : id === 'revisions' ? 'trackChanges' : id === 'properties' ? 'docProps' : id === 'headersFooters' ? 'header' : id === 'mergeData' ? 'mergeSource' : id === 'hiddenText' ? 'eye' : 'watermark', type: 'checkbox', value: Boolean(what[id]) && id !== 'headersFooters' && id !== 'watermark' })) });
      if (!answer) return found;
      values = { parts: INSPECT_PARTS.filter((id) => answer[id]) };
    }
    if (!values.parts?.length) return found;
    const cleaned = await core('clean', { doc: model, parts: values.parts });
    await replaceModel(d, cleaned, 'inspect');
    ctx.notify('success', t('inspect.removed', { n: values.parts.length }));
    return found;
  }

  /** File → Info → Check compatibility…: what other programs will not see of the document in a format. */
  async function checkCompatibility(values = null) {
    const d = doc();
    if (!d) return [];
    let format = values?.format;
    if (!format) {
      const pick = await ask({ title: t('cmd.checkCompatibility'), icon: 'docCompat', width: 480, labelWidth: 150, ok: t('compat.check'), fields: [{ id: 'format', label: t('compat.format'), icon: 'saveAs', type: 'select', value: 'doc', options: COMPAT_FORMATS.map((f) => [f, t(`format.${f}`)]) }] });
      if (!pick) return [];
      format = pick.format;
    }
    const losses = await core('compatibility', { doc: await ctx.modelOf(d), format });
    if (values?.quiet) return losses;
    const fname = t(`format.${format}`);
    if (!losses.length) { await alertDialog({ title: t('cmd.checkCompatibility'), message: t('compat.none', { format: fname }), icon: 'docCompat' }); return losses; }
    const words = (what) => t(`compat.what.${what}`, null, what.replace(/\./g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());
    const rows = losses.slice(0, 40).map((l, i) => ({ id: `l${i}`, label: `${t(`compat.area.${l.area}`)} · ${words(l.what)}`, icon: 'warning', type: 'info', value: t('compat.times', { n: l.count }) }));
    const first = losses.find((l) => l.block != null);
    const go = await ask({ title: t('cmd.checkCompatibility'), icon: 'docCompat', width: 640, labelWidth: 300, maxHeight: 440, ok: first ? t('access.goFirst') : t('action.close'), note: t('compat.count', { n: losses.length, format: fname }), fields: rows });
    if (go && first) revealBlock(first.block);
    return losses;
  }

  /** Review → Check accessibility: the issues, each with where it is; Go to shows the first. */
  async function checkAccessibility(values = null) {
    const d = doc();
    if (!d) return [];
    const issues = await core('accessibility', { doc: await ctx.modelOf(d) });
    if (values?.quiet) return issues;
    if (!issues.length) { await alertDialog({ title: t('cmd.checkAccessibility'), message: t('access.none'), icon: 'accessCheck' }); return issues; }
    const rows = issues.slice(0, 30).map((issue, i) => ({ id: `i${i}`, label: `${t(`access.severity.${issue.severity}`)} · ${t(`access.${issue.kind}`)}`, icon: issue.severity === 'error' ? 'error' : issue.severity === 'warning' ? 'warning' : 'info', type: 'info', value: issue.detail || '' }));
    const go = await ask({ title: t('cmd.checkAccessibility'), icon: 'accessCheck', width: 640, labelWidth: 280, maxHeight: 440, ok: t('access.goFirst'), note: t('access.count', { n: issues.length }), fields: rows });
    if (go) revealBlock(issues[0].block);
    return issues;
  }
  function revealBlock(index) {
    const el = view()?.body.children[index];
    if (!el) return;
    view().reveal(el);
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    ctx.rememberRange();
  }

  /** Review → Readability statistics. */
  async function readability(values = null) {
    const d = doc();
    if (!d) return null;
    const r = await core('readability', { doc: await ctx.modelOf(d) });
    if (values?.quiet) return r;
    const n = (v, digits = 1) => Number(v).toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-US', { maximumFractionDigits: digits });
    const rows = [
      ['words', n(r.words, 0)], ['sentences', n(r.sentences, 0)], ['paragraphs', n(r.paragraphs, 0)], ['characters', n(r.characters, 0)],
      ['wordsPerSentence', n(r.wordsPerSentence)], ['sentencesPerParagraph', n(r.sentencesPerParagraph)], ['charactersPerWord', n(r.charactersPerWord)],
      ['readingEase', r.hangulPercent > 50 ? '—' : n(r.readingEase)], ['gradeLevel', r.hangulPercent > 50 ? '—' : n(r.gradeLevel)],
      ['passive', `${n(r.passivePercent)} %`], ['longSentences', n(r.longSentences, 0)],
    ];
    await ask({ title: t('cmd.readability'), icon: 'readability', width: 480, labelWidth: 260, ok: t('action.ok'), note: r.hangulPercent > 50 ? t('readability.koreanNote') : t('readability.note'), fields: rows.map(([id, value]) => ({ id, label: t(`readability.${id}`), icon: 'readability', type: 'info', value: String(value) })) });
    return r;
  }

  // ── insert

  function columnBreak() {
    return ctx.edit('columnBreak', (r) => { fmt.insertBlockHtml(r, `<hr class="column-break" data-label="${escapeHtml(t('mark.columnBreak'))}">`); });
  }

  /** Insert → Date and time…: values { format, update } (update: a field that shows the day it is printed). */
  async function dateTime(values = null) {
    const now = new Date();
    values ??= await ask({ title: t('cmd.dateTime'), icon: 'dateTime', fields: [
      { id: 'format', label: t('dateTime.format'), icon: 'calendar', type: 'select', value: 'medium', options: DATE_FORMATS.map((f) => [f.id, dateText(f.id, now)]) },
      { id: 'update', label: t('dateTime.update'), icon: 'refresh', type: 'checkbox', value: false },
    ] });
    if (!values) return false;
    if (values.update) {
      const field = ['time', 'timeSeconds'].includes(values.format) ? 'time' : 'date';
      return ctx.insertField(field);
    }
    const text = dateText(values.format, now);
    return ctx.edit('dateTime', () => fmt.insertText(text));
  }

  /** Insert → Object…: a file kept in the document (or a link to it). values { name, data, mode: embed|link, path? }. */
  async function insertObject(values = null) {
    let v = values;
    if (!v) {
      const [chosen] = await native.chooseFiles([{ name: t('object.allFiles'), extensions: ['*'] }], { multiple: false });
      if (!chosen) return false;
      const answer = await ask({ title: t('cmd.insertObject'), icon: 'embedObject', note: native.baseName(chosen.path), fields: [{ id: 'mode', label: t('object.mode'), icon: 'embedObject', type: 'select', value: 'embed', options: [['embed', t('object.embed')], ...(native.desktop ? [['link', t('object.link')]] : [])] }] });
      if (!answer) return false;
      v = { name: native.baseName(chosen.path), mode: answer.mode, path: chosen.path, data: answer.mode === 'embed' ? await native.readBase64(chosen) : '' };
    }
    if (v.mode === 'embed' && v.data && v.data.length * 0.75 > 20 * 1024 * 1024) { ctx.notify('warning', t('object.tooBig')); return false; }
    if (v.mode === 'embed') {
      // (A picture with the file beside it: every format writes it as an object of its own.)
      const { fx } = await core('embedFile', { name: v.name, data: v.data });
      return ctx.edit('object', () => fmt.insertHtml(`<img src="${filePng(v.name)}" alt="${escapeHtml(v.name)}" style="width:67.5pt;height:52.5pt;" data-ix="${escapeHtml(JSON.stringify(fx))}">`));
    }
    const href = `file:///${String(v.path).replace(/\\/g, '/').replace(/^\/+/, '')}`;
    return ctx.edit('object', () => fmt.insertHtml(`<a href="${escapeHtml(href)}" title="${escapeHtml(v.name)}">📎 ${escapeHtml(v.name)}</a>&nbsp;`));
  }
  /** A click on a file an earlier version embedded as a link: saved where the user says. */
  async function openEmbedded(href) {
    const m = /^data:([^;,]*)(?:;name=([^;,]*))?;base64,(.*)$/s.exec(href);
    if (!m) return false;
    const name = decodeURIComponent(m[2] ?? 'file');
    const ext = native.extOf(name) || 'bin';
    await native.saveBytes(native.fromBase64(m[3]), name, ext.toUpperCase(), ext);
    return true;
  }

  /** Insert → Text from file…: another document's text at the caret. values { name, data }. */
  async function textFromFile(values = null) {
    const model = await chooseDocument(values);
    if (!model) return false;
    const html = await core('toHtml', { doc: model });
    await ctx.pasteHtml(html);
    return true;
  }

  /** Insert → Signature line…: values { name, title, email }. */
  async function signatureLine(values = null) {
    values ??= await ask({ title: t('cmd.signatureLine'), icon: 'signLine', fields: [
      { id: 'name', label: t('signature.name'), icon: 'user', type: 'text', value: ctx.state.settings.author || '', autofocus: true },
      { id: 'title', label: t('signature.title'), icon: 'tag', type: 'text', value: '' },
      { id: 'email', label: t('signature.email'), icon: 'envelope', type: 'text', value: '' },
    ] });
    if (!values) return false;
    return ctx.insertPictureUrl(signaturePng(values), t('signature.alt', { name: values.name || '' }).trim());
  }

  /** Insert → QR code…: values { text, level }. */
  async function qrCode(values = null) {
    values ??= await ask({ title: t('cmd.qrCode'), icon: 'qrCode', fields: [
      { id: 'text', label: t('qr.text'), icon: 'link', type: 'text', value: 'https://', autofocus: true },
      { id: 'level', label: t('qr.level'), icon: 'lock', type: 'select', value: 'M', options: ['L', 'M', 'Q', 'H'].map((l) => [l, t(`qr.level${l}`)]) },
    ] });
    if (!values?.text) return false;
    let svg;
    try { svg = await core('qrCode', { text: values.text, level: values.level ?? 'M' }); } catch (error) { ctx.notify('error', t(errorText(error).includes('TOO_LONG') ? 'qr.tooLong' : 'qr.failed')); return false; }
    return ctx.insertPictureUrl(await svgToPng(svg, { scale: 4 }), `QR: ${values.text}`);
  }

  /** Insert → Bar code…: values { text, kind: code128|ean13 }. */
  async function barcode(values = null) {
    values ??= await ask({ title: t('cmd.barcode'), icon: 'barcode', fields: [
      { id: 'kind', label: t('barcode.kind'), icon: 'barcode', type: 'select', value: 'code128', options: [['code128', 'Code 128'], ['ean13', 'EAN-13']] },
      { id: 'text', label: t('barcode.text'), icon: 'textTool', type: 'text', value: '', autofocus: true },
    ] });
    if (!values?.text) return false;
    let svg;
    try { svg = await core('barcode', { text: values.text, kind: values.kind }); } catch { ctx.notify('error', t(values.kind === 'ean13' ? 'barcode.badEan' : 'barcode.bad')); return false; }
    return ctx.insertPictureUrl(await svgToPng(svg, { scale: 3 }), `${values.kind === 'ean13' ? 'EAN-13' : 'Code 128'}: ${values.text}`);
  }

  // ── charts, diagrams and drawings: kept as data on their picture (data-graphic, data-graphic-data),
  // so they can be edited again; the files get the objects themselves (the core's graphics.rs).

  const graphicOf = (img) => { try { return img?.dataset.graphic ? { kind: img.dataset.graphic, data: JSON.parse(img.dataset.graphicData || 'null') } : null; } catch { return null; } };
  const selectedGraphic = () => { const el = ctx.selectedObject(); return el?.matches?.('img[data-graphic]') && el.isConnected ? el : null; };

  /**
   * Insert → Chart…: the chart dialog (every kind of the chart engine, a data sheet, a preview; wordcharts.js).
   * values: { chart } (the model's form), or { kind, title, data } (data: rows, the first naming the series). `target`: a chart to edit.
   */
  async function insertChart(values = null, target = null) {
    const old = graphicOf(target)?.data;
    if (!values) {
      const chart = await chartDialog(old);
      if (!chart) return false;
      values = { chart };
    }
    const chart = values.chart ?? chartFromText(values.data, values.kind, values.title);
    if (!chart) { ctx.notify('warning', t('chartData.empty')); return false; }
    // A chart edited again keeps its look (3-D view, shape, split, map, style, colours).
    if (old && !values.chart) for (const k of ['view3d', 'shape', 'ofPie', 'map', 'style', 'colors', 'fill', 'plotFill', 'fonts', 'dataLabels', 'axes']) if (old[k] !== undefined && chart[k] === undefined) chart[k] = old[k];
    return ctx.insertPictureUrl(await chartPng(chart), chart.title || t('cmd.insertChart'), { kind: 'chart', data: chart }, target);
  }

  let diagramInfo = null;
  async function ensureShapes() {
    if (!shapeList().length) {
      setShapeSource((args) => core('slide.shapePath', args));
      try { setShapes(await core('slide.shapes', {})); } catch { /* the stand-in rectangles */ }
    }
  }
  /** A diagram ({ layout, colors, style, nodes }) as a PNG data URL, laid out by the presentation core. */
  async function diagramPng(diagram) {
    await ensureShapes();
    const pres = await core('slide.new', { lang: lang() });
    const [w, h] = [640, 380];
    const children = await core('slide.layoutDiagram', { diagram, x: 0, y: 0, w, h, theme: pres.theme, lang: lang(), id: 'wd' });
    const deck = { ...pres, width: w, height: h };
    const slide = { ...(pres.slides?.[0] ?? {}), elements: [{ id: 'wd', type: 'diagram', x: 0, y: 0, w, h, diagram, children }], background: { kind: 'solid', color: '#ffffff' }, layout: '', hidden: false };
    deck.slides = [slide];
    await prepareShapes(deck);
    return slidePng(deck, slide, 1, w * 2);
  }
  /** Insert → Diagram…: a list, process, cycle or hierarchy diagram (the presentation editor's layouts). values { layout, colors, style, text }. `target`: a diagram to edit (its text pane, layout and colours). */
  async function smartArt(values = null, target = null) {
    diagramInfo ??= await core('slide.diagramLayouts', {});
    if (!values) {
      const old = graphicOf(target)?.data;
      const start = old?.nodes?.length ? old : await core('slide.diagramSample', { layout: 'basicProcess', lang: lang() });
      values = await ask({ title: t(target ? 'cmd.editGraphic' : 'cmd.smartArt'), icon: 'smartArt', width: 600, note: t('diagram.note'), fields: [
        { id: 'layout', label: t('diagram.layout'), icon: 'smartArt', type: 'select', value: old?.layout || 'basicProcess', options: diagramInfo.layouts.map((l) => [l.id, `${t(`slide.dg.${l.id}`, null, l.id)} (${t(`diagram.cat.${l.category}`, null, l.category)})`]) },
        { id: 'colors', label: t('diagram.colors'), icon: 'palette', type: 'select', value: old?.colors || 'accent1', options: diagramInfo.colors.map((c) => [c, t(`slide.dgColor.${c}`, null, c)]) },
        { id: 'style', label: t('diagram.style'), icon: 'styles', type: 'select', value: old?.style || 'flat', options: diagramInfo.styles.map((s) => [s, t(`slide.dgStyle.${s}`, null, s)]) },
        { id: 'text', label: t('diagram.text'), icon: 'outline', type: 'textarea', rows: 6, value: await core('slide.diagramText', { diagram: start }) },
      ] });
      if (!values) return false;
    }
    const nodes = await core('slide.diagramFromText', { text: values.text ?? '' });
    if (!nodes.length) { ctx.notify('warning', t('diagram.empty')); return false; }
    const diagram = { layout: values.layout || 'basicProcess', colors: values.colors || 'accent1', style: values.style || 'flat', nodes };
    return ctx.insertPictureUrl(await diagramPng(diagram), nodes.map((n) => n.text).join(', ').slice(0, 120), { kind: 'diagram', data: diagram }, target);
  }

  /** Insert → Drawing canvas…: draw with the pen, lines and shapes; the strokes stay editable. values { png, drawing } (from the dialog). `target`: a drawing to draw on again. */
  async function drawingCanvas(values = null, target = null) {
    const opts = { lang: lang(), drawing: graphicOf(target)?.data ?? null };
    values ??= useWindows()
      ? await runInWindow('drawing', opts, { title: t('cmd.drawingCanvas'), ...DRAWING_SIZE, fixed: true })
      : await renderDrawing(opts);
    if (typeof values === 'string') values = { png: values };
    if (!values?.png || typeof values.png !== 'string') return false;
    return ctx.insertPictureUrl(values.png, t('drawing.alt'), values.drawing?.strokes?.length ? { kind: 'drawing', data: values.drawing } : null, target);
  }

  /** Format → Edit chart, diagram or drawing (or a double click on one): its own dialog, filled in. values: that dialog's. */
  async function editGraphic(values = null, img = selectedGraphic()) {
    const kind = img?.dataset.graphic;
    if (!kind) { ctx.notify('info', t('graphic.select')); return false; }
    if (kind === 'chart') return insertChart(values, img);
    if (kind === 'diagram') return smartArt(values, img);
    if (kind === 'wordart') return ctx.plus().wordArt(values, img);
    // (Ink on the page: drawn on with the pen.)
    if (kind === 'drawing' && ctx.plus?.().inkOf(img)) return ctx.plus().modes.start('ink');
    if (kind === 'drawing') return drawingCanvas(values, img);
    return false;
  }

  /** Pictures of charts and diagrams read from a file that keeps only the object: drawn here. */
  async function drawGraphics(v) {
    for (const img of v?.body.querySelectorAll('img[data-graphic]') ?? []) {
      if (img.getAttribute('src') || img.dataset.drawing === '1') continue;
      const g = graphicOf(img);
      if (!g?.data) continue;
      img.dataset.drawing = '1';
      try {
        img.src = g.kind === 'chart' ? await chartPng(g.data) : g.kind === 'diagram' ? await diagramPng(g.data) : g.kind === 'wordart' ? ctx.plus?.().drawArt(img) ?? '' : '';
      } catch { /* left without a picture */ }
      delete img.dataset.drawing;
    }
  }

  // ── linked text boxes: the text runs on from one box into the next

  const textBoxes = (v = view()) => [...(v?.body.querySelectorAll('.shape[data-shape="textbox"]') ?? [])];
  function nameOf(box) {
    if (!box.dataset.name) {
      const used = new Set(textBoxes().map((b) => b.dataset.name).filter(Boolean));
      let n = 1;
      while (used.has(`TextBox${n}`)) n += 1;
      box.dataset.name = `TextBox${n}`;
    }
    return box.dataset.name;
  }
  const selectedBox = () => { const el = ctx.selectedObject(); return el?.matches?.('.shape[data-shape="textbox"]') && el.isConnected ? el : null; };
  /** The chains of boxes ([head, next, …]) of a view. */
  function chains(v = view()) {
    const boxes = textBoxes(v);
    const byName = new Map(boxes.filter((b) => b.dataset.name).map((b) => [b.dataset.name, b]));
    const targets = new Set(boxes.map((b) => b.dataset.next).filter(Boolean));
    const out = [];
    for (const head of boxes.filter((b) => b.dataset.next && !targets.has(b.dataset.name))) {
      const chain = [head];
      let at = head;
      while (at.dataset.next && byName.has(at.dataset.next) && !chain.includes(byName.get(at.dataset.next))) { at = byName.get(at.dataset.next); chain.push(at); }
      if (chain.length > 1) out.push(chain);
    }
    return out;
  }
  /** Lays the text of each chain out again: each box takes the words that fit, the rest goes on. */
  function flowChains(v = view()) {
    let changed = false;
    for (const chain of chains(v)) {
      // (Boxes whose text has looks of its own: editor/boxflow.js.)
      if (drawnChain(chain)) { changed = flowBoxes(v.flow) || changed; continue; }
      const text = chain.map((b) => b.textContent).join(' ').replace(/\s+/g, ' ').trim();
      const words = text ? text.split(' ') : [];
      let at = 0;
      chain.forEach((box, i) => {
        const last = i === chain.length - 1;
        let n = words.length - at;
        if (!last) {
          box.textContent = words.slice(at).join(' ');
          while (n > 0 && box.scrollHeight > box.clientHeight + 1) { n -= 1; box.textContent = words.slice(at, at + n).join(' '); }
        }
        const part = words.slice(at, at + n).join(' ');
        if (box.textContent !== part) box.textContent = part;
        at += n;
      });
      changed = true;
    }
    return changed;
  }
  /** Format → Text box → Link to the next box…: values { target } (the other box's index among the document's text boxes). */
  async function linkTextBox(values = null) {
    const box = selectedBox();
    if (!box) { ctx.notify('info', t('textLink.selectBox')); return false; }
    const others = textBoxes().filter((b) => b !== box && !b.dataset.next?.includes(nameOf(box)) && !chains().some((c) => c.indexOf(b) > 0));
    const free = others.filter((b) => !b.textContent.trim() || values);
    if (!free.length) { ctx.notify('info', t('textLink.noEmpty')); return false; }
    values ??= await ask({ title: t('cmd.linkTextBox'), icon: 'linkBoxes', note: t('textLink.note'), fields: [{ id: 'target', label: t('textLink.target'), icon: 'textBoxIcon', type: 'select', value: String(textBoxes().indexOf(free[0])), options: free.map((b) => [String(textBoxes().indexOf(b)), `${nameOf(b)}${b.textContent.trim() ? ` — ${b.textContent.trim().slice(0, 24)}` : ''}`]) }] });
    if (!values) return false;
    const target = textBoxes()[Number(values.target)];
    if (!target || target === box) return false;
    return ctx.edit('linkTextBox', () => { box.dataset.next = nameOf(target); nameOf(box); flowChains(); });
  }
  function unlinkTextBox() {
    const box = selectedBox();
    if (!box?.dataset.next) { ctx.notify('info', t('textLink.notLinked')); return false; }
    return ctx.edit('unlinkTextBox', () => { delete box.dataset.next; });
  }

  // ── citations and the table of authorities

  /** Insert → Mark citation…: the selected citation goes in the table of authorities. values { citation, category }. */
  async function markCitation(values = null) {
    if (!has()) return false;
    ctx.rememberRange();
    const range = ctx.lastRange()?.cloneRange() ?? null;
    const selected = range ? range.toString().trim().replace(/\s+/g, ' ').slice(0, 160) : '';
    values ??= await ask({ title: t('cmd.markCitation'), icon: 'markCitation', note: t('toa.markNote'), fields: [
      { id: 'citation', label: t('toa.citation'), icon: 'markCitation', type: 'text', value: selected, autofocus: true },
      { id: 'category', label: t('toa.category'), icon: 'tag', type: 'select', value: '1', options: AUTHORITY_CATEGORIES.map((n) => [String(n), t(`toa.cat${n}`)]) },
    ] });
    const citation = String(values?.citation ?? '').replace(/["<>&]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!citation) return false;
    if (range) { range.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(range); }
    const mark = document.createElement('span');
    mark.className = 'field';
    mark.contentEditable = 'false';
    mark.dataset.field = `ta:${Number(values.category) || 1}:${citation}`;
    const ok = ctx.edit('citationMark', () => fmt.insertNode(mark));
    ctx.updateTocs();
    return ok;
  }

  /** The table of authorities: each category with its citations and their pages. */
  function authoritiesHtml(v) {
    const cats = new Map();
    for (const field of v.body.querySelectorAll('.field[data-field^="ta:"]')) {
      const rest = field.dataset.field.slice(3);
      const at = rest.indexOf(':');
      if (at < 0) continue;
      const category = Number(rest.slice(0, at)) || 3;
      const citation = rest.slice(at + 1).trim();
      if (!citation) continue;
      if (!cats.has(category)) cats.set(category, new Map());
      const key = citation.toLocaleLowerCase();
      const list = cats.get(category);
      if (!list.has(key)) list.set(key, { citation, pages: new Set() });
      const block = field.closest(BLOCKS) ?? field.parentElement;
      if (v.view === 'print' && block) list.get(key).pages.add(v.pageOf(block));
    }
    const order = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });
    const rows = [...cats.keys()].sort((a, b) => a - b).map((n) => `<p class="l1"><span class="index-term">${escapeHtml(t(`toa.cat${n}`, null, String(n)))}</span><span class="toc-page"></span></p>${[...cats.get(n).values()].sort((a, b) => order(a.citation, b.citation)).map((c) => `<p class="l2"><span class="index-term">${escapeHtml(c.citation)}</span><span class="toc-page">${[...new Set([...c.pages].sort((a, b) => a - b).map((i) => v.pageLabel(i)))].join(', ')}</span></p>`).join('')}`).join('');
    return `<div class="toc index authorities" data-toc="1" data-levels="2" data-label="${AUTHORITIES}" contenteditable="false"><p class="toc-title">${escapeHtml(t('toa.title'))}</p>${rows || `<p class="toc-empty">${escapeHtml(t('toa.empty'))}</p>`}</div>`;
  }
  function tableOfAuthorities() {
    const ok = ctx.edit('authorities', (r) => { fmt.insertBlockHtml(r, authoritiesHtml(view())); });
    ctx.updateTocs();
    return ok;
  }

  // ── find and go to

  /** Edit → Advanced find…: values { query, replace, mode: plain|wildcards|regex, caseSensitive, wholeWord }. */
  async function findAdvanced(values = null) {
    const f = ctx.state.find;
    values ??= await ask({ title: t('cmd.findAdvanced'), icon: 'findSpecial', width: 560, labelWidth: 170, note: t('findx.note'), fields: [
      { id: 'query', label: t('findx.query'), icon: 'search', type: 'text', value: f.query, autofocus: true },
      { id: 'replace', label: t('findx.replace'), icon: 'replace', type: 'text', value: f.replace },
      { id: 'mode', label: t('findx.mode'), icon: 'findSpecial', type: 'select', value: f.wildcards ? 'wildcards' : f.regex ? 'regex' : 'plain', options: [['plain', t('findx.plain')], ['wildcards', t('findx.wildcards')], ['regex', t('findx.regex')]] },
      { id: 'caseSensitive', label: t('find.case'), icon: 'caseChange', type: 'checkbox', value: f.caseSensitive },
      { id: 'wholeWord', label: t('find.word'), icon: 'textTool', type: 'checkbox', value: f.wholeWord },
    ] });
    if (!values) return 0;
    Object.assign(f, { query: values.query ?? '', replace: values.replace ?? f.replace, caseSensitive: Boolean(values.caseSensitive), wholeWord: Boolean(values.wholeWord), regex: values.mode === 'regex', wildcards: values.mode === 'wildcards', index: -1 });
    ctx.updateSettings({ leftOpen: true, leftTab: 'find' }, { quiet: true });
    ctx.runFind(true);
    return f.matches.length;
  }

  const GO_TARGETS = ['page', 'section', 'heading', 'bookmark', 'table', 'picture', 'comment', 'footnote', 'endnote', 'field', 'equation'];
  function goTargets(kind, v = view()) {
    const b = v.body;
    switch (kind) {
      case 'heading': return [...b.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter((h) => !h.closest('.toc'));
      case 'bookmark': return [...b.querySelectorAll('[id]')].filter((el) => !/^h-\d+$/.test(el.id));
      case 'table': return [...b.querySelectorAll('table')];
      case 'picture': return [...b.querySelectorAll('img, .shape')];
      case 'comment': return [...b.querySelectorAll('span[data-comment]')].filter((s, i, all) => all.findIndex((x) => x.dataset.comment === s.dataset.comment) === i);
      case 'footnote': return [...b.querySelectorAll('sup.fn-ref:not([data-endnote])')];
      case 'endnote': return [...b.querySelectorAll('sup.fn-ref[data-endnote]')];
      case 'field': return [...b.querySelectorAll('span.field')];
      case 'equation': return [...b.querySelectorAll('.math')];
      case 'section': return [b.firstElementChild, ...b.querySelectorAll('hr.section-break')].filter(Boolean);
      default: return [];
    }
  }
  /** Edit → Go to…: values { what, target } (a number, + or − for the next or previous, or a bookmark's name). */
  async function goTo(values = null) {
    const v = view();
    if (!v) return null;
    values ??= await ask({ title: t('cmd.goTo'), icon: 'goToTarget', note: t('goto.note'), fields: [
      { id: 'what', label: t('goto.what'), icon: 'goToTarget', type: 'select', value: 'page', options: GO_TARGETS.map((id) => [id, t(`goto.${id}`)]) },
      { id: 'target', label: t('goto.target'), icon: 'pageNumber', type: 'text', value: '', autofocus: true },
    ] });
    if (!values) return null;
    const target = String(values.target ?? '').trim();
    if (values.what === 'page') {
      const now = v.currentPage();
      const index = /^[+-]\d*$/.test(target) ? now + (target[0] === '-' ? -1 : 1) * (Number(target.slice(1)) || 1) : (Number(target) || now + 1) - 1;
      const page = Math.min(v.pages - 1, Math.max(0, index));
      v.caretToPage(page);
      v.scrollToPage(page);
      ctx.renderStatus();
      return page;
    }
    const list = goTargets(values.what, v);
    if (!list.length) { ctx.notify('info', t('goto.none', { what: t(`goto.${values.what}`) })); return null; }
    const caret = ctx.lastRange()?.startContainer;
    const currentIndex = caret ? list.findIndex((el) => el.contains(caret) || (caret.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) : -1;
    let index;
    if (values.what === 'bookmark' && target && !/^\d+$/.test(target)) index = list.findIndex((el) => el.id === target);
    else if (/^[+-]\d*$/.test(target) || !target) index = (currentIndex < 0 ? 0 : currentIndex) + (target[0] === '-' ? -1 : target ? (Number(target.slice(1)) || 1) : 0);
    else index = Number(target) - 1;
    const el = list[Math.max(0, Math.min(list.length - 1, index))];
    if (!el || index < 0 && values.what === 'bookmark') { ctx.notify('info', t('goto.none', { what: t(`goto.${values.what}`) })); return null; }
    v.reveal(el);
    const range = document.createRange();
    if (el.matches('hr')) range.setStartAfter(el); else range.selectNodeContents(el.matches('table') ? el.querySelector('td, th') ?? el : el);
    range.collapse(true);
    const root = fmt.editableRoot(el) ?? v.body;
    root.focus({ preventScroll: true });
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    ctx.rememberRange();
    return el;
  }

  // ── outline view

  let outlineStyle = null;
  const outlineOn = () => ctx.root.classList.contains('outline-view');
  /** Indents each paragraph under its heading (a style sheet by position: nothing is written into the document). */
  function outlineIndents(v = view()) {
    if (!outlineStyle) { outlineStyle = document.createElement('style'); outlineStyle.dataset.outline = ''; document.head.appendChild(outlineStyle); }
    if (!outlineOn() || !v) { outlineStyle.textContent = ''; return; }
    let level = 0;
    const show = ctx.state.outlineLevel ?? 9;
    const rules = [];
    [...v.body.children].forEach((el, i) => {
      const h = /^H([1-6])$/.exec(el.tagName);
      const depth = h ? Number(h[1]) - 1 : level;
      if (h) level = Number(h[1]);
      const hidden = h ? Number(h[1]) > show : level >= show || show < 9 && !h;
      rules.push(`#app.outline-view .doc-body > :nth-child(${i + 1}) { margin-left: ${depth * 22 + 18}px !important; ${hidden ? 'display: none !important;' : ''} }`);
    });
    outlineStyle.textContent = rules.join('\n');
  }
  function viewOutline(on = null) {
    const want = on ?? !outlineOn();
    if (want === outlineOn()) return want;
    if (want) {
      ctx.state.outlineBefore = ctx.state.settings.view;
      if (ctx.state.settings.view !== 'web') ctx.updateSettings({ view: 'web' }, { quiet: true });
    } else if (ctx.state.outlineBefore && ctx.state.outlineBefore !== ctx.state.settings.view) ctx.updateSettings({ view: ctx.state.outlineBefore }, { quiet: true });
    ctx.root.classList.toggle('outline-view', want);
    outlineIndents();
    view()?.layout();
    ctx.renderAll();
    return want;
  }
  /** Promote (−1), demote (+1) or make body text (0) the selected paragraphs. */
  function outlineMove(dir) {
    return ctx.edit('outline', (r) => {
      const blocks = fmt.selectedBlocks(r).filter((b) => b.matches('p, h1, h2, h3, h4, h5, h6'));
      if (!blocks.length) return false;
      for (const block of blocks) {
        const h = /^H([1-6])$/.exec(block.tagName);
        let style;
        if (dir === 0) style = 'p';
        else if (h) style = `h${Math.min(6, Math.max(1, Number(h[1]) + dir))}`;
        else if (dir < 0) {
          let prev = block.previousElementSibling;
          while (prev && !/^H[1-6]$/.test(prev.tagName)) prev = prev.previousElementSibling;
          style = prev ? `h${Math.min(6, Number(prev.tagName[1]) + 1)}` : 'h1';
        } else continue;
        fmt.setBlockStyle(block, style);
      }
      return true;
    });
  }
  /** View → Outline → Show level…: values { level } (1…6, or 9 for all). */
  async function outlineLevels(values = null) {
    values ??= await ask({ title: t('cmd.outlineLevels'), icon: 'outlineLevels', fields: [{ id: 'level', label: t('outline.show'), icon: 'outlineLevels', type: 'select', value: String(ctx.state.outlineLevel ?? 9), options: [...[1, 2, 3, 4, 5, 6].map((n) => [String(n), t('outline.level', { n })]), ['9', t('outline.all')]] }] });
    if (!values) return null;
    ctx.state.outlineLevel = Number(values.level) || 9;
    if (!outlineOn()) viewOutline(true); else outlineIndents();
    return ctx.state.outlineLevel;
  }

  // ── split window and side by side (a picture of the pages that follows the document)

  let mirror = null;
  let mirrorTimer = 0;
  const mirrorMode = () => mirror?.dataset.mode ?? '';
  function closeMirror() {
    mirror?.remove();
    mirror = null;
    ctx.root.classList.remove('split-view', 'side-by-side');
  }
  function drawMirror() {
    if (!mirror) return;
    const d = mirror.dataset.mode === 'side' ? ctx.state.docs.find((x) => String(x.id) === mirror.dataset.doc) : doc();
    if (!d?.view) { closeMirror(); return; }
    const copy = d.view.zoomBox.cloneNode(true);
    for (const el of copy.querySelectorAll('[contenteditable]')) el.setAttribute('contenteditable', 'false');
    for (const el of copy.querySelectorAll('[id]')) el.removeAttribute('id');
    const scroll = mirror.querySelector('.mirror-scroll');
    const top = scroll.scrollTop;
    scroll.replaceChildren(copy);
    scroll.scrollTop = top;
    mirror.querySelector('.mirror-title').textContent = d.name;
  }
  function openMirror(mode, other = null) {
    closeMirror();
    const host = ctx.root.querySelector('#doc-host');
    if (!host) return null;
    mirror = document.createElement('div');
    mirror.className = 'doc-mirror';
    mirror.dataset.mode = mode;
    if (other) mirror.dataset.doc = String(other.id);
    mirror.innerHTML = `<div class="mirror-head">${icon(mode === 'side' ? 'sideBySide' : 'splitWindow')}<span class="mirror-title"></span><span class="grow"></span><button type="button" class="icon-button" data-mirror-close title="${escapeHtml(t('action.close'))}" aria-label="${escapeHtml(t('action.close'))}">${icon('close')}</button></div><div class="mirror-scroll doc-scroll"></div>`;
    mirror.querySelector('[data-mirror-close]').addEventListener('click', () => { closeMirror(); ctx.renderAll(); });
    // Side by side: the two scroll together.
    mirror.querySelector('.mirror-scroll').addEventListener('scroll', (event) => {
      if (mode !== 'side' || !ctx.state.syncScroll) return;
      const v = view();
      if (v) v.el.scrollTop = event.target.scrollTop;
    });
    host.appendChild(mirror);
    ctx.root.classList.add(mode === 'side' ? 'side-by-side' : 'split-view');
    drawMirror();
    return mirror;
  }
  function splitView() {
    if (mirrorMode() === 'split') { closeMirror(); ctx.renderAll(); return false; }
    openMirror('split');
    ctx.renderAll();
    return true;
  }
  /** View → Side by side…: another open document beside this one (scrolling together). values { doc } (its id). */
  async function sideBySide(values = null) {
    if (mirrorMode() === 'side') { closeMirror(); ctx.renderAll(); return false; }
    const others = ctx.state.docs.filter((x) => x.view && x !== doc());
    if (!others.length) { ctx.notify('info', t('side.noOther')); return false; }
    values ??= others.length === 1 ? { doc: others[0].id, sync: true } : await ask({ title: t('cmd.sideBySide'), icon: 'sideBySide', fields: [
      { id: 'doc', label: t('side.with'), icon: 'file', type: 'select', value: String(others[0].id), options: others.map((x) => [String(x.id), x.name]) },
      { id: 'sync', label: t('side.sync'), icon: 'sideBySide', type: 'checkbox', value: true },
    ] });
    if (!values) return false;
    ctx.state.syncScroll = values.sync !== false;
    const other = others.find((x) => String(x.id) === String(values.doc)) ?? others[0];
    openMirror('side', other);
    ctx.renderAll();
    return true;
  }

  // ── read mode and the immersive reader (layers over the window; Esc closes)

  let layer = null;
  function closeLayer() {
    layer?.stop?.();
    layer?.el.remove();
    document.removeEventListener('keydown', layerKeys, true);
    layer = null;
    ctx.root.classList.remove('reading');
  }
  function layerKeys(event) {
    if (!layer) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeLayer(); return; }
    if (layer.kind === 'read' && ['ArrowRight', 'PageDown', 'ArrowLeft', 'PageUp'].includes(event.key)) { event.preventDefault(); turnPage(['ArrowRight', 'PageDown'].includes(event.key) ? 1 : -1); }
  }
  function readContent() {
    const v = view();
    const copy = v.body.cloneNode(true);
    for (const el of copy.querySelectorAll('[contenteditable]')) el.removeAttribute('contenteditable');
    for (const el of copy.querySelectorAll('[data-push]')) el.removeAttribute('data-push');
    for (const el of copy.querySelectorAll('hr.page-break, hr.column-break, .field[data-field^="xe:"], .field[data-field^="ta:"]')) el.remove();
    return copy.innerHTML;
  }
  function turnPage(dir) {
    const box = layer?.el.querySelector('.read-pages');
    if (!box) return;
    box.scrollBy({ left: dir * box.clientWidth, behavior: 'instant' });
    updatePageCount();
  }
  function updatePageCount() {
    const box = layer?.el.querySelector('.read-pages');
    const out = layer?.el.querySelector('.read-count');
    if (!box || !out) return;
    const total = Math.max(1, Math.round(box.scrollWidth / Math.max(1, box.clientWidth)));
    const at = Math.min(total, Math.round(box.scrollLeft / Math.max(1, box.clientWidth)) + 1);
    out.textContent = t('readMode.page', { n: at, total });
  }
  function readMode() {
    if (layer?.kind === 'read') { closeLayer(); return false; }
    closeLayer();
    const d = doc();
    if (!d?.view) return false;
    ctx.flushTyping();
    const el = document.createElement('div');
    el.className = 'read-layer read-mode';
    el.innerHTML = `<div class="read-bar">${icon('readMode')}<b class="read-name">${escapeHtml(d.name)}</b><span class="grow"></span>
      <button type="button" class="icon-button" data-read="smaller" title="${escapeHtml(t('cmd.fontShrink'))}">${icon('fontDown')}</button>
      <button type="button" class="icon-button" data-read="larger" title="${escapeHtml(t('cmd.fontGrow'))}">${icon('fontUp')}</button>
      <button type="button" class="icon-button" data-read="prev" title="${escapeHtml(t('readMode.prev'))}">${icon('chevronLeft')}</button>
      <span class="read-count"></span>
      <button type="button" class="icon-button" data-read="next" title="${escapeHtml(t('readMode.next'))}">${icon('chevronRight')}</button>
      <button type="button" class="icon-button" data-read="close" title="${escapeHtml(t('action.close'))} (Esc)">${icon('close')}</button></div>
      <div class="read-pages doc-body">${readContent()}</div>`;
    document.body.appendChild(el);
    let size = 1;
    el.addEventListener('click', (event) => {
      const b = event.target.closest('[data-read]');
      if (!b) return;
      const what = b.dataset.read;
      if (what === 'close') closeLayer();
      else if (what === 'next' || what === 'prev') turnPage(what === 'next' ? 1 : -1);
      else { size = Math.min(1.8, Math.max(0.8, size + (what === 'larger' ? 0.1 : -0.1))); el.style.setProperty('--read-scale', String(size)); requestAnimationFrame(updatePageCount); }
    });
    el.querySelector('.read-pages').addEventListener('scroll', updatePageCount);
    layer = { kind: 'read', el };
    ctx.root.classList.add('reading');
    document.addEventListener('keydown', layerKeys, true);
    requestAnimationFrame(updatePageCount);
    return true;
  }

  const READER_THEMES = ['light', 'sepia', 'dark'];
  function immersiveReader() {
    if (layer?.kind === 'immersive') { closeLayer(); return false; }
    closeLayer();
    const d = doc();
    if (!d?.view) return false;
    ctx.flushTyping();
    const el = document.createElement('div');
    el.className = 'read-layer immersive-reader';
    el.dataset.theme = 'light';
    el.innerHTML = `<div class="read-bar">${icon('immersive')}<b class="read-name">${escapeHtml(d.name)}</b><span class="grow"></span>
      <button type="button" class="icon-button" data-imm="read" title="${escapeHtml(t('cmd.readAloud'))}">${icon('readAloud')}</button>
      <button type="button" class="icon-button" data-imm="smaller" title="${escapeHtml(t('cmd.fontShrink'))}">${icon('fontDown')}</button>
      <button type="button" class="icon-button" data-imm="larger" title="${escapeHtml(t('cmd.fontGrow'))}">${icon('fontUp')}</button>
      <button type="button" class="icon-button" data-imm="spacing" title="${escapeHtml(t('immersive.spacing'))}">${icon('lineSpacing')}</button>
      <button type="button" class="icon-button" data-imm="focus" title="${escapeHtml(t('immersive.focus'))}">${icon('focusMode')}</button>
      <button type="button" class="icon-button" data-imm="theme" title="${escapeHtml(t('immersive.theme'))}">${icon('palette')}</button>
      <button type="button" class="icon-button" data-imm="close" title="${escapeHtml(t('action.close'))} (Esc)">${icon('close')}</button></div>
      <div class="imm-scroll"><article class="imm-text doc-body">${readContent()}</article></div>`;
    document.body.appendChild(el);
    let size = 1.4;
    let reading = null;
    const blocks = () => [...el.querySelectorAll('.imm-text p, .imm-text li, .imm-text h1, .imm-text h2, .imm-text h3, .imm-text h4, .imm-text td')].filter((b) => b.textContent.trim());
    let focusAt = -1;
    const setFocus = (i) => {
      const all = blocks();
      for (const b of all) b.classList.remove('imm-current');
      focusAt = i;
      if (all[i]) { all[i].classList.add('imm-current'); all[i].scrollIntoView({ block: 'center' }); }
    };
    el.style.setProperty('--imm-size', String(size));
    el.addEventListener('click', (event) => {
      const b = event.target.closest('[data-imm]');
      if (!b) { const block = event.target.closest('.imm-text > *, .imm-text li'); if (el.classList.contains('line-focus') && block) setFocus(blocks().indexOf(block)); return; }
      const what = b.dataset.imm;
      if (what === 'close') closeLayer();
      else if (what === 'smaller' || what === 'larger') { size = Math.min(2.6, Math.max(1, size + (what === 'larger' ? 0.15 : -0.15))); el.style.setProperty('--imm-size', String(size)); }
      else if (what === 'spacing') el.classList.toggle('wide-spacing');
      else if (what === 'focus') { el.classList.toggle('line-focus'); setFocus(el.classList.contains('line-focus') ? Math.max(0, focusAt) : -1); }
      else if (what === 'theme') el.dataset.theme = READER_THEMES[(READER_THEMES.indexOf(el.dataset.theme) + 1) % READER_THEMES.length];
      else if (what === 'read') {
        if (reading) { reading.stop(); reading = null; return; }
        if (!globalThis.speechSynthesis || typeof SpeechSynthesisUtterance !== 'function') { ctx.notify('warning', t('read.unsupported')); return; }
        const items = blocksFrom(el.querySelector('.imm-text'), null).map((block) => ({ block }));
        reading = speak(items, { lang: lang(), onBlock: (block) => { if (block) { el.classList.add('line-focus'); setFocus(blocks().indexOf(block)); } }, onDone: () => { reading = null; } });
      }
    });
    layer = { kind: 'immersive', el, stop: () => reading?.stop() };
    ctx.root.classList.add('reading');
    document.addEventListener('keydown', layerKeys, true);
    return true;
  }

  // ── zoom, styles gallery, document themes

  const ZOOM_CHOICES = [50, 75, 100, 125, 150, 200, 300, 400];
  /** View → Zoom…: values { zoom (per cent), fit: ''|width|page }. */
  async function zoomDialog(values = null) {
    const now = Math.round((ctx.state.settings.zoom ?? 1) * 100);
    values ??= await ask({ title: t('cmd.zoomDialog'), icon: 'zoomDialog', fields: [
      { id: 'fit', label: t('zoomDlg.fit'), icon: 'fitWidth', type: 'select', value: '', options: [['', t('zoomDlg.percent')], ['width', t('cmd.fitWidth')], ['page', t('cmd.fitPage')]] },
      { id: 'zoom', label: t('zoomDlg.percent'), icon: 'zoomIn', type: 'number', value: now, min: 10, max: 500, step: 5, unit: '%' },
      { id: 'preset', label: t('zoomDlg.preset'), icon: 'zoomReset', type: 'select', value: ZOOM_CHOICES.includes(now) ? String(now) : '', options: [['', '—'], ...ZOOM_CHOICES.map((z) => [String(z), `${z} %`])] },
    ] });
    if (!values) return null;
    if (values.fit === 'width') ctx.fitWidth();
    else if (values.fit === 'page') ctx.fitPage();
    else {
      const percent = Number(values.preset) || Number(values.zoom) || 100;
      ctx.setZoom(Math.min(5, Math.max(0.1, percent / 100)));
    }
    return ctx.state.settings.zoom;
  }

  let gallery = null;
  function closeGallery() { gallery?.remove(); gallery = null; document.removeEventListener('pointerdown', galleryOutside, true); }
  function galleryOutside(event) { if (gallery && !gallery.contains(event.target)) closeGallery(); }
  /** Format → Styles gallery: every paragraph style drawn as it looks; a click applies it. */
  function stylesGallery(anchor = null) {
    if (gallery) { closeGallery(); return false; }
    const r = ctx.editorRoot();
    const current = r ? fmt.blockStyle(fmt.selectedBlocks(r)[0]) : 'p';
    gallery = document.createElement('div');
    gallery.className = 'style-gallery popup';
    const styles = styleList(doc()?.model);
    const sample = ([style, name]) => {
      const own = (doc()?.model.styles ?? []).find((s) => s.id === style && fmt.isOwnStyle(style));
      if (own) return `<p style="${escapeHtml(cssOf(withBase(own, doc().model.styles)))}">${escapeHtml(name)}</p>`;
      const tag = /^h[1-6]$/.test(style) ? style : style === 'code' ? 'pre' : 'p';
      const cls = ['p', 'code'].includes(style) || /^h[1-6]$/.test(style) ? '' : ` class="${style}"`;
      return `<${tag}${cls}>${escapeHtml(t(`style.${style}`))}</${tag}>`;
    };
    gallery.innerHTML = `<div class="sg-head">${icon('styleGallery')}<b>${escapeHtml(t('cmd.stylesGallery'))}</b></div><div class="sg-grid">${styles.map((s) => `<button type="button" class="sg-card ${s[0] === current ? 'active' : ''}" data-style="${escapeHtml(s[0])}" title="${escapeHtml(s[1])}"><div class="sg-sample doc-body">${sample(s)}</div></button>`).join('')}</div>`;
    document.body.appendChild(gallery);
    const at = (anchor instanceof Element ? anchor : ctx.root.querySelector('#toolbar'))?.getBoundingClientRect();
    gallery.style.left = `${Math.max(8, Math.min(window.innerWidth - gallery.offsetWidth - 8, at ? at.left : 80))}px`;
    gallery.style.top = `${Math.min(window.innerHeight - gallery.offsetHeight - 8, at ? at.bottom + 4 : 80)}px`;
    gallery.addEventListener('mousedown', (event) => event.preventDefault());
    gallery.addEventListener('click', (event) => {
      const card = event.target.closest('[data-style]');
      if (!card) return;
      applyStyle(card.dataset.style);
      closeGallery();
    });
    setTimeout(() => document.addEventListener('pointerdown', galleryOutside, true), 0);
    return true;
  }
  const applyStyle = (style) => ctx.edit('style', (root) => applyStyleTo(root, style, doc()?.model));

  /** Design → Document theme…: the colours and fonts of the headings and the body text. values { theme }. */
  async function docTheme(values = null) {
    const d = doc();
    if (!d) return null;
    values ??= await ask({ title: t('cmd.docTheme'), icon: 'docTheme', note: t('docTheme.note'), fields: [{ id: 'theme', label: t('docTheme.theme'), icon: 'docTheme', type: 'select', value: d.model.look?.theme && DOC_THEMES[d.model.look.theme] ? d.model.look.theme : 'standard', options: Object.keys(DOC_THEMES).map((id) => [id, t(`docTheme.${id}`)]) }] });
    if (!values) return null;
    const theme = DOC_THEMES[values.theme] ?? DOC_THEMES.standard;
    ctx.changeModel('docTheme', (m) => {
      m.look = { ...m.look, theme: values.theme === 'standard' ? '' : values.theme, font: theme.body };
      for (const id of THEMED_STYLES) {
        const spec = specOf(m, id);
        setSpec(m, id, { ...spec, color: values.theme === 'standard' ? '' : id === 'subtitle' || id === 'h4' ? theme.accent : theme.color, font: theme.heading });
      }
    });
    ctx.renderAll();
    return values.theme;
  }

  // ── versions (each save keeps one) and the recovery of unsaved documents

  const docKey = (d) => (d.path ? `p:${String(d.path).replace(/\\/g, '/').toLowerCase()}` : `n:${d.name}`);
  /** Keeps the document as it was saved (the last MAX_VERSIONS of each). */
  async function keepVersion(d, model, label = '') {
    try {
      const key = docKey(d);
      const list = (await versionsStore.get(key)) ?? [];
      list.unshift({ at: Date.now(), label, name: d.name, model: JSON.stringify(model) });
      await versionsStore.set(key, list.slice(0, MAX_VERSIONS));
      return list.length;
    } catch { return 0; }
  }
  /** File → Versions…: the saved versions; one opens as a new document or replaces this one. values { index, replace }. */
  async function versions(values = null) {
    const d = doc();
    if (!d) return null;
    let list = [];
    try { list = (await versionsStore.get(docKey(d))) ?? []; } catch { list = []; }
    if (values?.keep) { await keepVersion(d, await ctx.modelOf(d), values.label ?? t('versions.manual')); return keepVersionCount(d); }
    if (!list.length) {
      if (values) return null;
      const answer = await confirmDialog({ title: t('cmd.versions'), message: t('versions.none'), detail: t('versions.noneDetail'), icon: 'versionHistory', yes: t('versions.keepNow') });
      if (answer === 'yes') { await keepVersion(d, await ctx.modelOf(d), t('versions.manual')); ctx.notify('success', t('versions.kept')); }
      return null;
    }
    const when = (at) => new Date(at).toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' });
    values ??= await ask({ title: t('cmd.versions'), icon: 'versionHistory', width: 560, ok: t('versions.open'), fields: [
      { id: 'index', label: t('versions.version'), icon: 'versionHistory', type: 'select', value: '0', options: list.map((v, i) => [String(i), `${when(v.at)}${v.label ? ` — ${v.label}` : ''}`]) },
      { id: 'replace', label: t('versions.replace'), icon: 'refresh', type: 'checkbox', value: false },
      { id: 'keep', label: t('versions.keepNow'), icon: 'save', type: 'checkbox', value: false },
    ] });
    if (!values) return null;
    if (values.keep) { await keepVersion(d, await ctx.modelOf(d), t('versions.manual')); ctx.notify('success', t('versions.kept')); return null; }
    const chosen = list[Number(values.index) || 0];
    if (!chosen) return null;
    const model = JSON.parse(chosen.model);
    if (values.replace) { await replaceModel(d, model, 'version'); return d; }
    return ctx.newDocument(model, t('versions.name', { name: stem(chosen.name), when: when(chosen.at) }));
  }
  async function keepVersionCount(d) { try { return ((await versionsStore.get(docKey(d))) ?? []).length; } catch { return 0; } }

  /** Every changed document, kept aside now (a crash leaves them for the next start). */
  async function keepForRecovery() {
    let n = 0;
    for (const d of ctx.state.docs.filter((x) => x.view)) {
      const key = `${SESSION}:${d.id}`;
      try {
        if (!ctx.isDirty(d) && !d.typingDirty) { await recoveryStore.remove(key); continue; }
        const model = await ctx.modelOf(d);
        await recoveryStore.set(key, { at: Date.now(), name: d.name, path: d.path ?? '', model: JSON.stringify(model) });
        n += 1;
      } catch { /* no storage */ }
    }
    return n;
  }
  /** A document closed (saved or not on purpose): nothing to recover. */
  function forget(d) { recoveryStore.remove(`${SESSION}:${d.id}`).catch(() => {}); }
  async function recoverable() {
    try { return (await recoveryStore.keys()).filter((k) => !String(k).startsWith(`${SESSION}:`)); } catch { return []; }
  }
  /** File → Recover unsaved documents…: what an earlier run left unsaved; the chosen ones open again. values { keys: [...] | 'all' }. */
  async function recoverDocs(values = null) {
    const keys = await recoverable();
    if (!keys.length) { if (!values) await alertDialog({ title: t('cmd.recoverDocs'), message: t('recover.none'), icon: 'recoverDocs' }); return []; }
    const items = [];
    for (const key of keys) { const item = await recoveryStore.get(key).catch(() => null); if (item) items.push({ key, ...item }); }
    const when = (at) => new Date(at).toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' });
    if (!values) {
      const answer = await ask({ title: t('cmd.recoverDocs'), icon: 'recoverDocs', width: 560, labelWidth: 300, ok: t('recover.open'), note: t('recover.note'), fields: items.map((item, i) => ({ id: `d${i}`, label: `${item.name} — ${when(item.at)}`, icon: 'file', type: 'checkbox', value: true })) });
      if (!answer) return [];
      values = { keys: items.filter((_, i) => answer[`d${i}`]).map((item) => item.key) };
    }
    const wanted = values.keys === 'all' ? items.map((i) => i.key) : values.keys ?? [];
    const opened = [];
    for (const item of items) {
      if (wanted.includes(item.key)) opened.push(await ctx.newDocument(JSON.parse(item.model), t('recover.name', { name: stem(item.name) })));
      await recoveryStore.remove(item.key).catch(() => {});
    }
    return opened;
  }

  // ── the app's hooks

  /** After each change: merge preview, linked boxes, outline indents, the split view's copy. */
  function changed(d) {
    if (d !== doc()) return;
    if (d.view && chains(d.view).length) flowChains(d.view);
    if (outlineOn()) outlineIndents(d.view);
    if (d.mergePreview) refreshPreview(d);
    if (mirror) { clearTimeout(mirrorTimer); mirrorTimer = setTimeout(drawMirror, 300); }
    for (const hr of d.view?.body.querySelectorAll('hr.column-break:not([data-label])') ?? []) hr.dataset.label = t('mark.columnBreak');
  }
  /** Another document is shown. */
  function activated(d) {
    closeGallery();
    if (mirrorMode() === 'side' && mirror.dataset.doc === String(d?.id)) closeMirror();
    ctx.root.classList.toggle('merge-previewing', Boolean(d?.mergePreview));
    applyProtection(d);
    if (d?.view) for (const hr of d.view.body.querySelectorAll('hr.column-break:not([data-label])')) hr.dataset.label = t('mark.columnBreak');
    if (mirror) drawMirror();
    if (outlineOn()) outlineIndents(d?.view);
    master.hooks.activated(d);
    if (d?.view) {
      drawGraphics(d.view);
      if (chains(d.view).length) flowChains(d.view);
    }
  }

  setInterval(() => { keepForRecovery().catch(() => {}); }, 60000);
  globalThis.addEventListener?.('pagehide', () => { keepForRecovery().catch(() => {}); });

  // ── the commands

  // Master documents and their linked files (mastertools.js).
  const master = masterTools(ctx);

  const D = { enabled: has };
  const dataOn = { enabled: hasData };
  const previewing = () => Boolean(doc()?.mergePreview);
  const commands = {
    ...master.commands,
    // file
    exportDoc: C('cmd.exportDoc', 'docLegacy', () => ctx.saveDocument(doc(), { format: 'doc', copy: true }), { enabled: () => Boolean(ctx.view()) }),
    encryptDoc: C('cmd.encryptDoc', 'fileLock', () => encryptDoc(), { enabled: () => Boolean(ctx.view()), checked: () => Boolean(doc()?.password) }),
    inspectDoc: C('cmd.inspectDoc', 'docInspect', () => inspectDoc(), D),
    checkCompatibility: C('cmd.checkCompatibility', 'docCompat', (anchor, v) => checkCompatibility(v), D),
    versions: C('cmd.versions', 'versionHistory', () => versions(), D),
    recoverDocs: C('cmd.recoverDocs', 'recoverDocs', () => recoverDocs()),
    // edit
    findAdvanced: C('cmd.findAdvanced', 'findSpecial', () => findAdvanced(), { ...D, key: 'Ctrl+Alt+H' }),
    goTo: C('cmd.goTo', 'goToTarget', () => goTo(), { ...D, key: 'Ctrl+Alt+G' }),
    // insert
    columnBreak: C('cmd.columnBreak', 'columnBreak', () => columnBreak(), { ...D, key: 'Ctrl+Shift+Enter' }),
    dateTime: C('cmd.dateTime', 'dateTime', () => dateTime(), D),
    insertObject: C('cmd.insertObject', 'embedObject', () => insertObject(), D),
    textFromFile: C('cmd.textFromFile', 'textFromFile', () => textFromFile(), D),
    signatureLine: C('cmd.signatureLine', 'signLine', () => signatureLine(), D),
    qrCode: C('cmd.qrCode', 'qrCode', () => qrCode(), D),
    barcode: C('cmd.barcode', 'barcode', () => barcode(), D),
    insertChart: C('cmd.insertChart', 'docChart', () => insertChart(), D),
    smartArt: C('cmd.smartArt', 'smartArt', () => smartArt(), D),
    drawingCanvas: C('cmd.drawingCanvas', 'drawCanvas', () => drawingCanvas(), D),
    editGraphic: C('cmd.editGraphic', 'editGraphic', () => editGraphic(), { enabled: () => Boolean(selectedGraphic()) }),
    linkTextBox: C('cmd.linkTextBox', 'linkBoxes', () => linkTextBox(), D),
    unlinkTextBox: C('cmd.unlinkTextBox', 'unlinkBoxes', () => unlinkTextBox(), D),
    markCitation: C('cmd.markCitation', 'markCitation', () => markCitation(), { ...D, key: 'Alt+Shift+I' }),
    tableOfAuthorities: C('cmd.tableOfAuthorities', 'authorities', () => tableOfAuthorities(), D),
    // mailings
    mailFromFile: C('cmd.mailFromFile', 'mergeSource', () => mailFromFile(), D),
    mailTypeList: C('cmd.mailTypeList', 'mergeTypeList', () => mailTypeList(), D),
    mailEditList: C('cmd.mailEditList', 'mergeRecipients', () => mailEditList(), dataOn),
    mailRemoveData: C('cmd.mailRemoveData', 'mergeDetach', () => mailRemoveData(), dataOn),
    mailInsertField: C('cmd.mailInsertField', 'mergeField', () => mailInsertField(), dataOn),
    mailIfField: C('cmd.mailIfField', 'mergeIf', () => mailIfField(), dataOn),
    mailRecordField: C('cmd.mailRecordField', 'mergeRecNo', () => insertMergeCode('mergerec'), D),
    mailNextRecordField: C('cmd.mailNextRecordField', 'mergeNextRec', () => insertMergeCode('mergenext'), D),
    mailPreview: C('cmd.mailPreview', 'mergePreview', () => mailPreview(), { ...dataOn, checked: previewing }),
    mailFirst: C('cmd.mailFirst', 'recFirst', () => step('first'), dataOn),
    mailPrev: C('cmd.mailPrev', 'recPrev', () => step(-1), dataOn),
    mailNext: C('cmd.mailNext', 'recNext', () => step(1), dataOn),
    mailLast: C('cmd.mailLast', 'recLast', () => step('last'), dataOn),
    mailFinishDoc: C('cmd.mailFinishDoc', 'mergeDoc', () => mailFinishDoc(), dataOn),
    mailFinishFiles: C('cmd.mailFinishFiles', 'mergeFiles', () => mailFinishFiles(), dataOn),
    mailFinishPdf: C('cmd.mailFinishPdf', 'mergePdf', () => mailFinishPdf(), dataOn),
    mailFinishMail: C('cmd.mailFinishMail', 'mergeMail', () => mailFinishMail(), dataOn),
    mailFinishPrint: C('cmd.mailFinishPrint', 'mergePrint', () => mailFinishPrint(false), dataOn),
    envelopes: C('cmd.envelopes', 'envelope', () => envelopes(), { enabled: () => !ctx.state.showStart }),
    labels: C('cmd.labels', 'labelSheet', () => labels(), { enabled: () => !ctx.state.showStart }),
    // review
    restrictEditing: C('cmd.restrictEditing', 'restrictEdit', () => restrictEditing(), D),
    stopProtection: C('cmd.stopProtection', 'unprotect', () => stopProtection(), { enabled: () => has() && Boolean(protection()) }),
    compareDocs: C('cmd.compareDocs', 'compareDocs', () => compareDocs(), D),
    combineDocs: C('cmd.combineDocs', 'combineDocs', () => compareDocs(null, 'combine'), D),
    checkAccessibility: C('cmd.checkAccessibility', 'accessCheck', () => checkAccessibility(), D),
    readability: C('cmd.readability', 'readability', () => readability(), D),
    // view
    viewOutline: C('cmd.viewOutline', 'outlineView', () => viewOutline(), { ...D, checked: outlineOn }),
    outlinePromote: C('cmd.outlinePromote', 'promote', () => outlineMove(-1), { ...D, key: 'Alt+Shift+Left' }),
    outlineDemote: C('cmd.outlineDemote', 'demote', () => outlineMove(1), { ...D, key: 'Alt+Shift+Right' }),
    outlineBody: C('cmd.outlineBody', 'bodyText', () => outlineMove(0), D),
    outlineLevels: C('cmd.outlineLevels', 'outlineLevels', () => outlineLevels(), D),
    splitView: C('cmd.splitView', 'splitWindow', () => splitView(), { ...D, checked: () => mirrorMode() === 'split' }),
    sideBySide: C('cmd.sideBySide', 'sideBySide', () => sideBySide(), { ...D, checked: () => mirrorMode() === 'side' }),
    readMode: C('cmd.readMode', 'readMode', () => readMode(), { ...D, checked: () => layer?.kind === 'read' }),
    immersiveReader: C('cmd.immersiveReader', 'immersive', () => immersiveReader(), { ...D, checked: () => layer?.kind === 'immersive' }),
    zoomDialog: C('cmd.zoomDialog', 'zoomDialog', () => zoomDialog(), D),
    stylesGallery: C('cmd.stylesGallery', 'styleGallery', (anchor) => stylesGallery(anchor), D),
    docTheme: C('cmd.docTheme', 'docTheme', () => docTheme(), D),
  };

  const menus = {
    master: master.menu,
    file: ['exportDoc'],
    protect: ['encryptDoc', 'restrictEditing', 'stopProtection', 'sep', 'inspectDoc', 'checkAccessibility', 'checkCompatibility'],
    history: ['versions', 'recoverDocs'],
    edit: ['findAdvanced', 'goTo'],
    insert: ['columnBreak', 'dateTime', 'insertObject', 'textFromFile', 'signatureLine'],
    insertGraphics: ['insertChart', 'smartArt', 'drawingCanvas', 'editGraphic', 'qrCode', 'barcode'],
    textBoxes: ['linkTextBox', 'unlinkTextBox'],
    authorities: ['markCitation', 'tableOfAuthorities'],
    mailings: ['mailFromFile', 'mailTypeList', 'mailEditList', 'mailRemoveData', 'sep', 'mailInsertField', 'mailIfField', 'mailRecordField', 'mailNextRecordField', 'sep', 'mailPreview', 'mailFirst', 'mailPrev', 'mailNext', 'mailLast', 'sep', 'mailFinishDoc', 'mailFinishFiles', 'mailFinishPdf', 'mailFinishPrint', 'mailFinishMail', 'sep', 'envelopes', 'labels'],
    review: ['compareDocs', 'combineDocs', 'sep', 'restrictEditing', 'stopProtection', 'fillMode', 'sep', 'checkAccessibility', 'readability'],
    format: ['stylesGallery', 'docTheme'],
    view: ['viewOutline', 'readMode', 'immersiveReader', 'sep', 'splitView', 'sideBySide', 'zoomDialog'],
    outline: ['outlinePromote', 'outlineDemote', 'outlineBody', 'outlineLevels'],
  };

  const api = {
    master: master.api, masterHooks: master.hooks,
    mailFromFile, mailTypeList, mailEditList, mailInsertField, mailIfField, mailPreview, showRecord, mailFinishDoc, mailFinishFiles, mailFinishPdf, mailFinishPrint, mailFinishMail, mailRemoveData, envelopes, labels, refreshPreview, insertMergeCode,
    encryptDoc, openEncrypted, restrictEditing, stopProtection, applyProtection, blocks, compareDocs, inspectDoc, checkAccessibility, readability,
    columnBreak, dateTime, insertObject, openEmbedded, textFromFile, signatureLine, qrCode, barcode, insertChart, smartArt, drawingCanvas, editGraphic, drawGraphics, linkTextBox, unlinkTextBox, flowChains, markCitation, tableOfAuthorities, authoritiesHtml,
    findAdvanced, goTo, viewOutline, outlineMove, outlineLevels, splitView, sideBySide, closeMirror, readMode, immersiveReader, closeLayer, zoomDialog, stylesGallery, closeGallery, docTheme,
    keepVersion, versions, keepForRecovery, recoverDocs, recoverable, forget, changed, activated, printModel,
  };
  return { commands, menus, api };
}
