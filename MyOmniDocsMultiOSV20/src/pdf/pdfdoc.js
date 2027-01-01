// The file as a whole: bookmarks, attached files, layers, how it opens, hidden data, accessibility,
// size, archive levels, protection for certificates, and conversion.
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { nested, structureBody } from '../office/structure.js';
import { escapeHtml } from '../ui/dom.js';
import { formDialog, confirmDialog } from './pdfdialog.js';
import { openProgress, Cancelled } from '../ui/progress.js';
import { kv } from '../suite/store.js';
import { section, row, text, select, buttons, empty } from '../office/panel.js';

const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : `${Math.max(1, Math.round(n / 1024)).toLocaleString('en-US')} KB`);
const none = (v) => v === undefined || v === null;
const HIDDEN = { metadata: 'docProps', attachments: 'pdfAttach', scripts: 'pdfFormat', comments: 'comment', hiddenLayers: 'pdfLayerOff', hiddenText: 'pdfEditText', thumbnails: 'picture', private: 'lock', links: 'pdfLink', bookmarks: 'bookmark', fields: 'pdfTextField' };
export const TAG_TYPES = ['Document', 'Part', 'Art', 'Sect', 'Div', 'BlockQuote', 'TOC', 'TOCI', 'Index', 'H', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'L', 'LI', 'Lbl', 'LBody', 'Table', 'THead', 'TBody', 'TFoot', 'TR', 'TH', 'TD', 'Figure', 'Formula', 'Caption', 'Link', 'Annot', 'Form', 'Note', 'Reference', 'BibEntry', 'Quote', 'Code', 'Span', 'Artifact'];
/** Tags listed in the panel (a long file has many thousands). */
const TAG_ROWS = 1500;
const LEVELS = ['2b', '2u', '2a', '3b', '3u', '3a', 'x1a', 'x3', 'x4', 'ua'];
const CONVERT = ['docx', 'odt', 'rtf', 'hwpx', 'hwp', 'doc', 'html', 'md', 'epub', 'txt'];
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function docPart(app, { ed, C, has, docName, parsePages, panelState }) {
  const pagesField = () => ({ id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: '', placeholder: t('pdf.allPages') });
  const show = (side, tab) => { panelState[side] = tab; app.showPanel(side); app.renderPanels(side); };

  // ── bookmarks

  const tree = () => structuredClone(ed().doc.outline ?? []);
  const at = (items, path) => { let list = items; for (const i of path.slice(0, -1)) list = list[i]?.children ?? []; return { list, i: path[path.length - 1] }; };
  const picked = () => { const p = panelState.mark; if (!p || !has()) return null; const { list, i } = at(ed().doc.outline ?? [], p); return list?.[i] ?? null; };
  const onMark = { enabled: () => has() && Boolean(picked()) };
  async function setTree(items, path) { panelState.mark = path; await ed().edit('outline', [{ op: 'setOutline', items }]); app.renderPanels('left'); }
  const top = (e) => { const n = e.pagesEl.children[e.page]; return Math.max(0, Math.round((e.scroll.scrollTop - n.offsetTop) / e.scale)); };

  async function addMark() {
    const e = ed();
    const said = ed().selectedText().trim().replace(/\s+/g, ' ').slice(0, 120);
    const v = await formDialog({ title: t('pdf.addBookmark'), icon: 'pdfMarkAdd', fields: [
      { id: 'title', label: t('pdf.mark.title'), icon: 'bookmark', value: said || t('pdf.mark.default', { n: e.page + 1 }), autofocus: true },
      { id: 'page', label: t('pdf.page'), icon: 'goTo', type: 'number', value: e.page + 1, min: 1, max: e.pageCount },
      ...(picked() ? [{ id: 'under', label: t('pdf.mark.under'), icon: 'pdfMarkIn', type: 'checkbox', value: false }] : []),
    ] });
    if (!v?.title.trim()) return;
    const items = tree();
    const page = Math.max(0, Math.min(e.pageCount - 1, Math.round(v.page) - 1));
    const mark = { title: v.title.trim(), page, y: page === e.page ? top(e) : 0, children: [] };
    const p = panelState.mark;
    if (p && picked()) {
      const { list, i } = at(items, p);
      if (v.under) {
        list[i].children = [...(list[i].children ?? []), mark];
        list[i].open = true;
        await setTree(items, [...p, list[i].children.length - 1]);
      } else { list.splice(i + 1, 0, mark); await setTree(items, [...p.slice(0, -1), i + 1]); }
    } else {
      const k = items.findIndex((x) => x.page > page);
      items.splice(k < 0 ? items.length : k, 0, mark);
      await setTree(items, [k < 0 ? items.length - 1 : k]);
    }
    show('left', 'outline');
  }
  async function editMark() {
    const now = picked();
    const v = await formDialog({ title: t('pdf.editBookmark'), icon: 'pdfMarkEdit', fields: [
      { id: 'title', label: t('pdf.mark.title'), icon: 'bookmark', value: now.title, autofocus: true },
      { id: 'page', label: t('pdf.page'), icon: 'goTo', type: 'number', value: (now.page ?? 0) + 1, min: 1, max: ed().pageCount },
      { id: 'uri', label: t('pdf.link.address'), icon: 'globe', value: now.uri ?? '' },
      { id: 'bold', label: t('cmd.bold'), icon: 'bold', type: 'checkbox', value: now.bold },
      { id: 'italic', label: t('cmd.italic'), icon: 'italic', type: 'checkbox', value: now.italic },
      { id: 'color', label: t('slide.color'), icon: 'textColor', type: 'color', value: now.color && now.color !== '#000000' ? now.color : '' },
    ] });
    if (!v?.title.trim()) return;
    const items = tree(); const { list, i } = at(items, panelState.mark);
    const page = Math.round(v.page) - 1;
    Object.assign(list[i], { title: v.title.trim(), bold: v.bold, italic: v.italic, color: v.color || null, uri: v.uri.trim() || undefined }, page !== now.page ? { page, y: 0 } : {});
    await setTree(items, panelState.mark);
  }
  async function dropMark() {
    const items = tree(); const { list, i } = at(items, panelState.mark);
    list.splice(i, 1);
    await setTree(items, list.length ? [...panelState.mark.slice(0, -1), Math.min(i, list.length - 1)] : null);
  }
  async function moveMark(how) {
    const items = tree(); const p = [...panelState.mark]; const { list, i } = at(items, p);
    const home = p.slice(0, -1);
    let to;
    if (how === 'up' && i > 0) { [list[i - 1], list[i]] = [list[i], list[i - 1]]; to = [...home, i - 1]; }
    if (how === 'down' && i < list.length - 1) { [list[i + 1], list[i]] = [list[i], list[i + 1]]; to = [...home, i + 1]; }
    if (how === 'in' && i > 0) { const [m] = list.splice(i, 1); const into = list[i - 1]; into.children = [...(into.children ?? []), m]; into.open = true; to = [...home, i - 1, into.children.length - 1]; }
    if (how === 'out' && p.length > 1) { const [m] = list.splice(i, 1); const up = at(items, home); up.list.splice(up.i + 1, 0, m); to = [...home.slice(0, -1), up.i + 1]; }
    if (to) await setTree(items, to);
  }
  async function markHere() { const e = ed(); const items = tree(); const { list, i } = at(items, panelState.mark); Object.assign(list[i], { page: e.page, y: top(e), uri: undefined }); await setTree(items, panelState.mark); }

  /** Headings of the file: its tags when it has them, else the paragraphs in larger letters. */
  async function headings(e, readPages = true) {
    const heads = [];
    const { tags } = await app.core('pdf.tags', { id: e.doc.id });
    const walk = (l) => { for (const x of l ?? []) { const m = /^H([1-6])$/.exec(x.type); if (m && x.text?.trim()) heads.push({ level: Number(m[1]), title: x.text.trim(), page: x.page ?? 0, y: 0 }); walk(x.children); } };
    walk(tags);
    if (heads.length || !readPages) return heads;
    const pages = await app.core('pdf.pieces', { id: e.doc.id, pictures: false });
    const sizes = new Map();
    const paras = pages.flatMap((p) => p.blocks.filter((b) => b.type === 'text' && b.runs.length).map((b) => ({ page: p.page, y: b.rect[1], lines: b.lines, size: Math.max(...b.runs.map((r) => r.size)), bold: b.runs.every((r) => r.bold), text: b.runs.map((r) => r.text).join('').replace(/\s+/g, ' ').trim() })));
    for (const b of paras) sizes.set(Math.round(b.size), (sizes.get(Math.round(b.size)) ?? 0) + b.text.length);
    const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
    const big = paras.filter((b) => b.lines <= 2 && b.text.length > 1 && b.text.length < 120 && (b.size > body * 1.15 || (b.bold && b.size >= body && b.text.length < 60)));
    const steps = [...new Set(big.map((b) => Math.round(b.size)))].sort((a, b) => b - a);
    return big.map((b) => ({ level: Math.min(3, steps.indexOf(Math.round(b.size)) + 1), title: b.text, page: b.page, y: Math.max(0, b.y - 6) }));
  }
  async function autoMarks() {
    const e = ed();
    const heads = await headings(e);
    if (!heads.length) { app.notify('info', t('pdf.autoBookmarks.none')); return; }
    if (e.doc.outline?.length && await confirmDialog({ title: t('pdf.autoBookmarks'), message: t('pdf.autoBookmarks.ask'), icon: 'pdfMarkAuto' }) !== 'yes') return;
    const items = []; const stack = [{ level: 0, children: items }];
    for (const h of heads) {
      while (stack[stack.length - 1].level >= h.level) stack.pop();
      const m = { title: h.title, page: h.page, y: h.y, children: [], open: true };
      stack[stack.length - 1].children.push(m);
      stack.push({ level: h.level, children: m.children });
    }
    await setTree(items, null);
    app.notify('success', t('pdf.autoBookmarks.done', { n: heads.length }));
    show('left', 'outline');
  }

  /** The headings for the structure of a file without bookmarks: read once for each state of the file. */
  async function readHeads(e) {
    const count = e.editCount ?? 0;
    if (e.heads?.count === count || e.headsReading) return;
    e.headsReading = true;
    // (A long file without tags would be read through whole: its pages are the structure then.)
    const list = await headings(e, e.pageCount <= 80).catch(() => []);
    e.headsReading = false;
    e.heads = { count, list };
    if (ed() === e && panelState.left === 'structure') app.renderPanels('left');
  }
  /** Its bookmarks (or headings), the pages with their fields and notes, attached files and layers. */
  function renderStructure(e) {
    const marks = e.doc.outline ?? [];
    if (!marks.length) readHeads(e);
    readParts(e);
    const now = panelState.mark?.join('.');
    const mark = (o, path) => ({ id: `pdf.mark.${path.join('.')}`, text: o.title, icon: o.uri ? 'globe' : 'bookmark', act: `mark:${path.join('.')}`, meta: none(o.page) ? '' : e.labelOf(o.page), current: now === path.join('.'), children: (o.children ?? []).map((c, i) => mark(c, [...path, i])) });
    const notes = new Map();
    for (const a of e.allAnnots()) if (a.type !== 'link' && !a.state && !a.replyTo) notes.set(a.page, [...(notes.get(a.page) ?? []), a]);
    const pages = e.doc.pages.map((p, i) => ({
      id: `pdf.page.${i}`, text: t('pdf.structure.page', { n: e.labelOf(i) }), icon: 'pagesPanel', act: `page:${i}`, current: i === e.page && !e.selectedAnnot && !e.selectedField,
      children: [
        ...e.fields.filter((f) => (f.widgets?.[0]?.page ?? f.page) === i).map((f) => ({ text: f.name, icon: 'pdfTextField', act: `field:${f.name}`, current: e.selectedField === f.name })),
        ...(notes.get(i) ?? []).map((a) => ({ text: a.contents?.trim() || t(`pdf.annot.${a.type}`, null, a.type), icon: 'comment', act: `annot:${i}:${a.id}`, current: e.selectedAnnot?.id === a.id })),
      ],
    }));
    const { files = [], layers = [] } = e.parts ?? {};
    const heads = marks.length ? [] : e.heads?.list ?? [];
    return structureBody([
      { id: 'pdf.marks', name: t('pdf.panel.outline'), rows: marks.map((o, i) => mark(o, [i])) },
      { id: 'pdf.heads', name: t('panel.structure.headings'), count: heads.length, rows: nested(heads.map((h, i) => ({ level: h.level, id: `pdf.head.${i}`, text: h.title, icon: 'heading', act: `head:${i}`, meta: e.labelOf(h.page) }))) },
      { id: 'pdf.pages', name: t('pdf.panel.pages'), rows: pages },
      { id: 'pdf.files', name: t('pdf.attachments'), rows: files.map((f) => ({ text: f.name, icon: 'pdfAttach', act: 'parts', meta: kb(f.size ?? 0) })) },
      { id: 'pdf.layers', name: t('pdf.layers'), rows: layers.map((l) => ({ text: l.name, icon: 'layers', act: 'parts' })) },
    ]);
  }
  function renderOutline(e) {
    const now = panelState.mark?.join('.');
    const list = (items, path = []) => (items ?? []).map((o, i) => {
      const p = [...path, i].join('.');
      const tint = o.color && /^#[0-9a-f]{6}$/i.test(o.color) && o.color !== '#000000' ? `;color:${o.color}` : '';
      return `<button type="button" class="nav-item ${now === p ? 'active' : ''}" data-act="mark:${p}" style="padding-left:${8 + path.length * 14}px${tint}">${icon(o.uri ? 'globe' : 'bookmark')}<span style="${o.bold ? 'font-weight:700;' : ''}${o.italic ? 'font-style:italic' : ''}">${escapeHtml(o.title || '—')}</span><span class="nav-meta">${none(o.page) ? '' : escapeHtml(e.labelOf(o.page))}</span></button>${list(o.children, [...path, i])}`;
    }).join('');
    return (e.doc.outline?.length ? list(e.doc.outline) : empty('bookmark', t('pdf.noOutline')))
      + buttons([['pdf.addBookmark', 'pdfMarkAdd'], ['pdf.editBookmark', 'pdfMarkEdit'], ['pdf.deleteBookmark', 'pdfMarkDelete'], ['pdf.bookmarkUp', 'pdfMarkUp'], ['pdf.bookmarkDown', 'pdfMarkDown'], ['pdf.bookmarkIn', 'pdfMarkIn'], ['pdf.bookmarkOut', 'pdfMarkOut'], ['pdf.bookmarkHere', 'pdfMarkHere'], ['pdf.autoBookmarks', 'pdfMarkAuto']].map(([c, g]) => [c, g, t(c)]), { compact: true });
  }

  // ── attached files and layers (one panel)

  async function readParts(e) {
    if (e.parts?.count === (e.editCount ?? 0) || e.partsReading) return;
    e.partsReading = true;
    const count = e.editCount ?? 0;
    const [files, layers] = await Promise.all(['pdf.attachments', 'pdf.layers'].map((m) => app.core(m, { id: e.doc.id }).catch(() => [])));
    e.partsReading = false;
    e.parts = { count, files, layers };
    app.renderPanels('left');
  }
  function renderParts(e) {
    readParts(e);
    const { files = [], layers = [] } = e.parts ?? {};
    const btn = (act, glyph, label) => `<button type="button" class="icon-button" data-act="${act}" title="${escapeHtml(t(label))}" aria-label="${escapeHtml(t(label))}">${icon(glyph)}</button>`;
    const name = (title, notes, tip = title) => `<span class="pdf-part-name" title="${escapeHtml(tip)}"><b>${escapeHtml(title)}</b><small>${escapeHtml(notes.filter(Boolean).join(' · '))}</small></span>`;
    const fileRow = (f) => `<div class="pdf-part-row">${icon(none(f.page) ? 'pdfAttach' : 'pdfAttachNote')}${name(f.name, [kb(f.size ?? 0), f.description !== f.name && f.description, !none(f.page) && t('pdf.status', { n: f.page + 1, total: e.pageCount })], f.description || f.name)}${btn(`fileSave:${f.index}`, 'pdfAttachSave', 'pdf.attach.save')}${btn(`fileOpen:${f.index}`, 'exportFile', 'pdf.attach.openHere')}${btn(`fileDrop:${f.index}`, 'trash', 'action.delete')}</div>`;
    const layerRow = (l) => `<div class="pdf-part-row layer" style="padding-left:${l.level * 12}px">${btn(`layerShow:${l.id}`, l.visible ? 'eye' : 'pdfLayerOff', l.visible ? 'pdf.layer.hide' : 'pdf.layer.show')}${name(l.name || '—', [t(l.saved ? 'pdf.layer.opensShown' : 'pdf.layer.opensHidden'), l.locked && t('pdf.layer.locked')])}${btn(`layerEdit:${l.id}`, 'edit', 'pdf.layer.edit')}${btn(`layerDrop:${l.id}`, 'trash', 'pdf.layer.remove')}</div>`;
    const note = (k) => `<div class="insp-note">${escapeHtml(t(k))}</div>`;
    return section('pdfAttach', t('pdf.attachments'), `${files.map(fileRow).join('') || note('pdf.attachments.none')}${buttons([['pdf.attach', 'pdfAttach', t('pdf.attach')]])}`)
      + section('layers', t('pdf.layers'), `${layers.map(layerRow).join('') || note('pdf.layers.none')}${buttons([['pdf.addLayer', 'pdfLayerAdd', t('pdf.addLayer')], ['pdf.flattenLayers', 'pdfLayerFlat', t('pdf.flattenLayers')]])}`);
  }
  async function attach() {
    const files = await app.chooseFiles(['*']);
    if (!files?.length) return;
    await ed().edit('attach', files.map((f) => ({ op: 'attachFile', name: f.name, data: f.data, modified: new Date().toISOString().slice(0, 19) })));
    show('left', 'parts');
  }
  async function addLayer() {
    const v = await formDialog({ title: t('pdf.addLayer'), icon: 'pdfLayerAdd', note: t('pdf.addLayer.note'), fields: [{ id: 'name', label: t('pdf.layer.name'), icon: 'layers', value: '', autofocus: true }] });
    if (!v?.name.trim()) return;
    await ed().edit('layer', [{ op: 'addLayer', name: v.name.trim() }]);
    show('left', 'parts');
  }
  async function flattenLayers() {
    if (await confirmDialog({ title: t('pdf.flattenLayers'), message: t('pdf.flattenLayers.ask'), icon: 'pdfLayerFlat' }) === 'yes') await ed().edit('layer', [{ op: 'flattenLayers' }]);
  }
  async function fileAct(kind, index) {
    const e = ed();
    if (kind === 'fileDrop') {
      const name = e.parts?.files.find((f) => f.index === index)?.name ?? '';
      if (await confirmDialog({ title: t('pdf.attach.remove'), message: t('pdf.attach.removeAsk', { name }), icon: 'trash', danger: true }) === 'yes') await e.edit('attach', [{ op: 'removeAttachment', index }]);
      return;
    }
    const f = await app.core('pdf.attachment', { id: e.doc.id, index });
    const ext = f.name.split('.').pop().toLowerCase();
    // Only documents this program reads open here; anything else is saved, never run.
    if (kind === 'fileOpen' && /^(pdf|docx?|odt|rtf|hwpx?|xlsx?|ods|csv|pptx?|odp|txt|md|html?|epub)$/.test(ext)) await app.openBytes(f.name, f.data);
    else await app.saveBytesAs(f.name, f.data, [{ name: ext.toUpperCase(), extensions: [ext] }]);
  }
  async function layerAct(kind, id) {
    const e = ed();
    const l = e.parts?.layers.find((x) => x.id === id);
    if (!l) return;
    if (kind === 'layerShow') {
      await app.core('pdf.layersShow', { id: e.doc.id, show: { [id]: !l.visible } });
      e.parts = null; e.rendered.clear(); e.texts.clear();
      e.drawNear();
      app.renderPanels('left');
    } else if (kind === 'layerEdit') {
      const v = await formDialog({ title: t('pdf.layer.edit'), icon: 'layers', fields: [{ id: 'name', label: t('pdf.layer.name'), icon: 'tag', value: l.name, autofocus: true }, { id: 'visible', label: t('pdf.layer.opens'), icon: 'eye', type: 'checkbox', value: l.saved }, { id: 'locked', label: t('pdf.layer.lock'), icon: 'lock', type: 'checkbox', value: l.locked }] });
      if (v) await e.edit('layer', [{ op: 'setLayer', layer: id, name: v.name.trim() || l.name, visible: v.visible, locked: v.locked }]);
    } else if (await confirmDialog({ title: t('pdf.layer.remove'), message: t(l.visible ? 'pdf.layer.removeShown' : 'pdf.layer.removeHidden', { name: l.name }), icon: 'trash', danger: !l.visible }) === 'yes') await e.edit('layer', [{ op: 'removeLayer', layer: id }]);
  }

  // ── how the file opens

  async function opening() {
    const e = ed(); const o = e.doc.opening ?? {};
    const usual = ['', t('pdf.opening.default')];
    const zooms = typeof o.zoom === 'number' && !ZOOMS.includes(o.zoom) ? [...ZOOMS, o.zoom] : ZOOMS;
    const v = await formDialog({ title: t('pdf.opening'), icon: 'pdfOpening', fields: [
      { id: 'layout', label: t('pdf.opening.layout'), icon: 'pdfTwoPages', type: 'select', value: o.layout ?? '', options: [usual, ...[['SinglePage', 'pdf.view.single'], ['OneColumn', 'pdf.view.scroll'], ['TwoPageLeft', 'pdf.view.two'], ['TwoColumnLeft', 'pdf.view.twoScroll'], ['TwoPageRight', 'pdf.opening.twoCover'], ['TwoColumnRight', 'pdf.opening.twoScrollCover']].map(([k, l]) => [k, t(l)])] },
      { id: 'mode', label: t('pdf.opening.mode'), icon: 'leftPanel', type: 'select', value: o.mode ?? '', options: [usual, ...[['UseOutlines', 'pdf.panel.outline'], ['UseThumbs', 'pdf.panel.pages'], ['UseAttachments', 'pdf.attachments'], ['UseOC', 'pdf.layers'], ['FullScreen', 'pdf.present']].map(([k, l]) => [k, t(l)])] },
      { id: 'page', label: t('pdf.opening.page'), icon: 'goTo', type: 'number', value: (o.page ?? 0) + 1, min: 1, max: e.pageCount },
      { id: 'zoom', label: t('submenu.zoom'), icon: 'zoomIn', type: 'select', value: String(o.zoom ?? ''), options: [usual, ['fit', t('pdf.fitPage')], ['width', t('pdf.fitWidth')], ...zooms.map((z) => [String(z), `${Math.round(z * 100)}%`])] },
      { id: 'showTitle', label: t('pdf.opening.showTitle'), icon: 'textTool', type: 'checkbox', value: o.showTitle },
      { id: 'hideToolbar', label: t('pdf.opening.hideToolbar'), icon: 'pdfTools', type: 'checkbox', value: o.hideToolbar },
      { id: 'hideMenubar', label: t('pdf.opening.hideMenubar'), icon: 'listNumber', type: 'checkbox', value: o.hideMenubar },
      { id: 'rightToLeft', label: t('pdf.opening.rtl'), icon: 'alignRight', type: 'checkbox', value: o.rightToLeft },
    ] });
    if (!v) return;
    const zoom = ['fit', 'width'].includes(v.zoom) ? v.zoom : v.zoom ? Number(v.zoom) : null;
    await e.edit('opening', [{ op: 'setView', ...v, zoom, page: Math.max(0, Math.min(e.pageCount, Math.round(v.page)) - 1) }]);
  }

  // ── hidden data

  async function sanitize() {
    const e = ed();
    const found = await app.core('pdf.sanitizeScan', { id: e.doc.id });
    const asked = new Set(['links', 'bookmarks', 'fields']);
    const kinds = Object.keys(HIDDEN);
    const v = await formDialog({ title: t('pdf.sanitize'), icon: 'pdfSanitize', width: 520, note: t('pdf.sanitize.note'), ok: t('pdf.sanitize.go'), fields: kinds.map((k) => ({ id: k, label: `${t(`pdf.hidden.${k}`)} (${found[k] ?? 0})`, icon: HIDDEN[k], type: 'checkbox', value: !asked.has(k) && found[k] > 0 })) });
    const gone = v ? kinds.filter((k) => v[k]) : [];
    if (gone.length && await e.edit('sanitize', [{ op: 'sanitize', ...Object.fromEntries(gone.map((k) => [k, true])) }])) app.notify('success', t('pdf.sanitize.done', { list: gone.map((k) => t(`pdf.hidden.${k}`)).join(', ') }));
  }

  // ── accessibility

  async function readAccess(e) {
    const count = e.editCount ?? 0;
    if (e.access?.count === count || e.accessReading || e.accessStopped === count) return;
    const work = { done: 0, stop: false };
    e.accessReading = work;
    // Long files take a while: how far it is stands in the panel, with a button to stop.
    const checks = await scanAccess(e, async (done) => {
      work.done = done;
      const bar = document.querySelector('#right-panel .pdf-access-bar');
      if (bar) { bar.firstElementChild.style.width = `${Math.round(done * 100)}%`; bar.setAttribute('aria-valuenow', String(Math.round(done * 100))); }
      await new Promise((r) => { setTimeout(r); });
      return !work.stop && (e.editCount ?? 0) === count;
    }).catch(() => []);
    const tags = checks && await app.core('pdf.tags', { id: e.doc.id, limit: TAG_ROWS + 1 }).catch(() => ({ tags: null, lang: '' }));
    e.accessReading = null;
    if (checks) e.access = { count, checks, ...tags };
    else if (work.stop) e.accessStopped = count;
    if (ed() === e) app.renderPanels('right');
  }
  /** The check, a few pages at a time; `step` gets how far it is (0 to 1) and stops it by answering `false`. */
  async function scanAccess(e, step) {
    const scans = [];
    for (let from = 0, count = 2; from < e.pageCount;) {
      const started = performance.now();
      const pages = Array.from({ length: Math.min(count, e.pageCount - from) }, (_, k) => from + k);
      scans.push(...await app.core('pdf.accessScan', { id: e.doc.id, pages }));
      from += pages.length;
      count = nextCount(count, performance.now() - started);
      if (await step(from / e.pageCount) === false) return null;
    }
    return app.core('pdf.accessCheck', { id: e.doc.id, scans });
  }
  /** Pages for the next step, so that a step takes about a tenth of a second. */
  const nextCount = (count, ms) => (ms < 120 ? Math.min(64, count * 2) : Math.max(1, count >> 1));
  /** The same for other commands, with the window that says how far it is. */
  async function accessList(e) {
    const progress = openProgress({ title: t('pdf.access'), glyph: 'pdfAccess', large: true });
    try { return await scanAccess(e, async (done) => { progress.set(done, t('pdf.access.checking')); await progress.step(); return true; }); } finally { progress.close(); }
  }
  /** The document tagged step by step; the number of the finished job, `null` when it was stopped. */
  async function tagAll(e) {
    const progress = openProgress({ title: t('pdf.accessFix').replace(/…$/, ''), glyph: 'pdfAccessFix', large: true });
    let job = null;
    try {
      const s = await progress.run(() => app.core('pdf.tagStart', { id: e.doc.id }), (late) => app.core('pdf.tagDrop', { job: late.job }));
      job = s.job;
      for (let now = s, count = 2; !now.ready;) {
        const started = performance.now();
        now = await progress.run(() => app.core('pdf.tagStep', { job, count }));
        count = nextCount(count, performance.now() - started - 30);
        progress.set(now.done / Math.max(1, now.total), t('pdf.progress.pages', { n: Math.ceil(now.done / 2), total: now.total / 2 }));
      }
      return job;
    } catch (error) {
      if (job !== null) await app.core('pdf.tagDrop', { job }).catch(() => {});
      if (error instanceof Cancelled) return null;
      throw error;
    } finally { progress.close(); }
  }
  const tagAt = (list, id) => { for (const x of list ?? []) { if (x.id === id) return x; const y = tagAt(x.children, id); if (y) return y; } return null; };
  function renderAccess(e) {
    readAccess(e);
    const a = e.access;
    if (!a && e.accessReading) {
      const at = Math.round(e.accessReading.done * 100);
      return `${empty('pdfAccess', t('pdf.access.checking'))}<div class="pdf-access-work"><div class="pdf-access-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${at}" aria-label="${escapeHtml(t('pdf.access.checking'))}"><i style="width:${at}%"></i></div><button type="button" class="button" data-act="accessStop">${icon('close')}<span>${escapeHtml(t('action.cancel'))}</span></button></div>`;
    }
    if (!a) return `${empty('pdfAccess', t('pdf.access.stopped'))}<div class="pdf-access-work"><button type="button" class="button" data-act="accessAgain">${icon('pdfAccess')}<span>${escapeHtml(t('pdf.access.again'))}</span></button></div>`;
    const bad = a.checks.filter((c) => !c.ok);
    const line = (c) => `<button type="button" class="nav-item pdf-check ${c.ok ? 'good' : 'bad'}" data-act="checkPage:${c.pages?.[0] ?? -1}">${icon(c.ok ? 'check' : 'warning')}<span>${escapeHtml(t(`pdf.access.${c.code}`, null, c.code))}</span><span class="nav-meta">${c.ok ? '' : c.count}</span></button>`;
    let left = TAG_ROWS;
    const tags = (list, depth = 0) => (list ?? []).map((x) => {
      left -= 1;
      if (left < 0) return '';
      return `<button type="button" class="nav-item pdf-tag ${panelState.tag === x.id ? 'active' : ''}" data-act="tag:${x.id}" style="padding-left:${6 + Math.min(depth, 8) * 10}px"><code>${escapeHtml(x.type)}</code><span>${escapeHtml((x.alt || x.text || '').slice(0, 60))}</span><span class="nav-meta">${none(x.page) ? '' : x.page + 1}</span></button>${tags(x.children, depth + 1)}`;
    }).join('');
    const now = none(panelState.tag) ? null : tagAt(a.tags, panelState.tag);
    const tagRows = now && [
      row('tag', t('pdf.tag.type'), select('tagType', now.type, [...new Set([now.type, ...TAG_TYPES])].map((x) => [x, x]))),
      row('picture', t('pdf.tag.alt'), text('tagAlt', now.alt ?? '')),
      row('globe', t('pdf.tag.lang'), text('tagLang', now.lang ?? '', a.lang || 'ko-KR')),
    ].join('');
    return section('pdfAccess', t('pdf.access.result', { bad: bad.length, total: a.checks.length }), `${[...bad, ...a.checks.filter((c) => c.ok)].map(line).join('')}${buttons([['pdf.accessFix', 'pdfAccessFix', t('pdf.accessFix')]])}`)
      + section('tag', t('pdf.tag'), `${tagRows || ''}${buttons([['pdf.tagAdd', 'pdfTagAdd', t('pdf.tagAdd')], ['pdf.tagDelete', 'pdfTagDelete', t('pdf.tagDelete')], ['pdf.tagUp', 'pdfTagUp', t('pdf.tagUp')], ['pdf.tagDown', 'pdfTagDown', t('pdf.tagDown')], ['pdf.tagIn', 'pdfTagIn', t('pdf.tagIn')], ['pdf.tagOut', 'pdfTagOut', t('pdf.tagOut')], ['pdf.tool.tagBox', 'pdfTagBox', t('pdf.tool.tagBox')], ['pdf.readingOrder', 'pdfReadingOrder', t('pdf.readingOrder')], ['pdf.tableEditor', 'pdfTableTags', t('pdf.tableEditor')]], { compact: true })}`)
      + section('listNumber', t('pdf.tags'), a.tags ? tags(a.tags) + (left < 0 ? `<div class="insp-note">${escapeHtml(t('pdf.tags.more', { n: TAG_ROWS }))}</div>` : '') : `<div class="insp-note">${escapeHtml(t('pdf.tags.none'))}</div>`);
  }
  async function accessFix() {
    const e = ed();
    const has2 = e.doc.opening?.lang;
    const langs = new Map([...(has2 ? [[has2, has2]] : []), ['ko-KR', '한국어'], ['en-US', 'English'], ['ja-JP', '日本語'], ['zh-CN', '中文'], ['de-DE', 'Deutsch'], ['fr-FR', 'Français'], ['es-ES', 'Español']]);
    const v = await formDialog({ title: t('pdf.accessFix'), icon: 'pdfAccessFix', note: t('pdf.accessFix.note'), fields: [
      { id: 'title', label: t('doc.title'), icon: 'textTool', value: e.doc.meta?.title || docName() },
      { id: 'lang', label: t('pdf.tag.lang'), icon: 'globe', type: 'select', value: has2 || (getLanguage() === 'ko' ? 'ko-KR' : 'en-US'), options: [...langs] },
      { id: 'retag', label: t('pdf.accessFix.retag'), icon: 'tag', type: 'checkbox', value: false },
    ] });
    if (!v) return;
    const tagged = Boolean((e.access?.count === (e.editCount ?? 0) ? e.access : await app.core('pdf.tags', { id: e.doc.id, limit: 1 })).tags);
    const op = { op: 'fixAccess', lang: v.lang, title: v.title.trim(), retag: v.retag };
    if (v.retag || !tagged) {
      op.job = await tagAll(e);
      if (op.job === null) return;
    }
    await e.edit('access', [op]);
    show('right', 'access');
  }

  // ── size

  async function optimize() {
    const e = ed();
    const s = await app.core('pdf.sizes', { id: e.doc.id });
    const parts = ['pictures', 'fonts', 'content', 'forms', 'attached', 'rest'].filter((k) => s[k] > 0).map((k) => `${t(`pdf.size.${k}`)} ${kb(s[k])}`).join(' · ');
    const tick = (id, label, glyph, value = false) => ({ id, label: t(label), icon: glyph, type: 'checkbox', value });
    const presets = { level: { small: { images: true, quality: 45, dpi: 96, maxSide: 1200 }, usual: { images: true, quality: 75, dpi: 150, maxSide: 2000 }, print: { images: true, quality: 88, dpi: 300, maxSide: 5000 }, keep: { images: false } } };
    const v = await formDialog({ title: t('pdf.optimize'), icon: 'pdfOptimize', width: 560, maxHeight: 460, note: `${t('pdf.size.now', { total: kb(s.total) })} — ${parts}`, presets, fields: [
      { id: 'level', label: t('pdf.optimize.level'), icon: 'pdfOptimize', type: 'select', value: 'usual', options: ['small', 'usual', 'print', 'keep'].map((k) => [k, t(`pdf.optimize.level.${k}`)]) },
      tick('images', 'pdf.optimize.images', 'picture', true),
      { id: 'quality', label: t('pdf.optimize.quality'), icon: 'opacity', type: 'number', value: 75, min: 10, max: 95, unit: '%' },
      { id: 'dpi', label: t('pdf.optimize.dpi'), icon: 'resetSize', type: 'number', value: 150, min: 36, max: 1200, unit: 'dpi' },
      { id: 'maxSide', label: t('pdf.optimize.maxSide'), icon: 'pdfFitWidth', type: 'number', value: 2000, min: 200, max: 10000, unit: 'px' },
      tick('gray', 'pdf.exportImage.gray', 'pdfGray'), tick('compact', 'pdf.optimize.compact', 'pdfArchive', true), tick('stripMetadata', 'pdf.optimize.metadata', 'docProps'),
      tick('dropBookmarks', 'pdf.optimize.bookmarks', 'bookmark'), tick('dropAttachments', 'pdf.optimize.attachments', 'pdfAttach'), tick('dropScripts', 'pdf.optimize.scripts', 'pdfFormat'),
      { id: 'flatten', label: t('pdf.optimize.flatten'), icon: 'pdfFlatten', type: 'select', value: '', options: [['', t('pdf.optimize.flatten.none')], ['fields', t('pdf.panel.fields')], ['notes', t('pdf.panel.annots')], ['both', t('pdf.optimize.flatten.both')]] },
    ] });
    if (!v) return;
    const size = async (compact) => Math.round(((await app.core(compact ? 'pdf.save' : 'pdf.bytes', { id: e.doc.id, compact })).length * 3) / 4 / 1024);
    const before = await size(false);
    const { level, compact, flatten, ...rest } = v;
    const op = { op: 'optimize', ...rest, quality: Math.round(v.quality) || 75, dpi: Math.round(v.dpi) || 150, maxSide: Math.round(v.maxSide) || 2000 };
    if (flatten) op.flatten = flatten;
    if (!(await e.edit('optimize', [op]))) return;
    e.compact = compact;
    app.notify('success', t('pdf.optimize.done', { before, after: await size(compact) }));
  }

  // ── archive levels

  const presses = kv('press');

  async function archiveLevel(title, glyph, saving = false) {
    const tagged = Boolean((await app.core('pdf.tags', { id: ed().doc.id, limit: 1 })).tags);
    const mine = saving ? await presses.get('last').catch(() => null) : null;
    const v = await formDialog({ title, icon: glyph, width: 660, note: t(tagged ? 'pdf.pdfa.levelNote' : 'pdf.pdfa.levelUntagged'), fields: [{ id: 'level', label: t('pdf.pdfa.level'), icon: 'pdfArchive', type: 'select', value: '2b', options: LEVELS.filter((l) => tagged || l[0] === 'x' || !/a$/.test(l)).map((l) => [l, t(`pdf.pdfa.level.${l}`)]) }, ...(saving ? [{ id: 'press', label: t('pdf.press'), icon: 'print', type: 'select', value: mine ? 'mine' : '', options: [['', t('pdf.press.usual')], ...(mine ? [['mine', mine.name]] : []), ['file', t('pdf.press.file')]] }] : [])] });
    if (!v) return null;
    if (!saving) return v.level;
    if (v.level[0] !== 'x' || !v.press) return { level: v.level };
    const press = v.press === 'mine' ? mine : await pickPress();
    if (!press) return null;
    // The older standards know only the older kind of profile.
    if (press.version > 2 && v.level !== 'x4') { app.notify('warning', t('pdf.press.newer', { name: press.name })); return null; }
    return { level: v.level, press: press.data };
  }

  /** The color profile a printing house hands out; it is kept for the next time. */
  async function pickPress() {
    const [f] = (await app.chooseFiles(['icc', 'icm'], false)) ?? [];
    if (!f) return null;
    const said = await app.core('pdf.pressProfile', { data: f.data }).catch(() => null);
    if (!said) { app.notify('error', t('pdf.press.bad', { name: f.name })); return null; }
    const press = { ...said, data: f.data };
    await presses.set('last', press).catch(() => {});
    return press;
  }

  // ── protection for certificates

  async function recipients() {
    const list = [];
    for (const f of (await app.chooseFiles(['cer', 'crt', 'pem', 'der', 'p7b', 'p12', 'pfx'])) ?? []) {
      let password;
      if (/\.(p12|pfx)$/i.test(f.name)) {
        const v = await formDialog({ title: f.name, icon: 'pdfCerts', fields: [{ id: 'password', label: t('pdf.password'), icon: 'lock', type: 'password', value: '', autofocus: true }] });
        if (!v) continue;
        password = v.password;
      }
      try { list.push(...await app.core('pdf.recipients', { data: f.data, password })); } catch (error) { app.notify('error', `${f.name}: ${String(error?.message ?? error)}`); }
    }
    return list;
  }
  async function protectCert() {
    const e = ed();
    const list = await recipients();
    const good = list.filter((c) => c.usable);
    if (!good.length) { app.notify('warning', t(list.length ? 'pdf.protectCert.notUsable' : 'pdf.protectCert.none')); return; }
    const may = { print: 'print', copy: 'copy', edit: 'edit', annotate: 'comment' };
    const v = await formDialog({ title: t('pdf.protectCert'), icon: 'pdfProtectCert', note: t('pdf.protectCert.note'), width: 520, fields: [
      ...good.map((c, i) => ({ id: `c${i}`, label: c.info.subject || `${i + 1}`, icon: 'pdfCerts', type: 'checkbox', value: true })),
      { type: 'head', label: t('pdf.protectCert.may'), icon: 'key' },
      ...Object.keys(may).map((k) => ({ id: k, label: t(`pdf.protect.${k}`), icon: may[k], type: 'checkbox', value: true })),
    ] });
    const certs = v ? good.filter((_, i) => v[`c${i}`]).map((c) => c.certificate) : [];
    if (!certs.length) return;
    e.protection = { recipients: [{ certificates: certs, permissions: Object.fromEntries(Object.keys(may).map((k) => [k, v[k]])) }] };
    e.dirty = true;
    e.ctx.changed(e);
    app.notify('success', t('pdf.protectCert.set', { n: certs.length }));
  }

  // ── other formats

  async function convert() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.toWord'), icon: 'wordFile', fields: [
      { id: 'format', label: t('pdf.data.format'), icon: 'exportFile', type: 'select', value: 'docx', options: CONVERT.map((k) => [k, `${t(`pdf.convert.${k}`)} (.${k})`]) },
      { id: 'pictures', label: t('pdf.convert.pictures'), icon: 'picture', type: 'checkbox', value: true },
      { id: 'heads', label: t('pdf.convert.heads'), icon: 'pdfHeaderFooter', type: 'checkbox', value: false },
      { id: 'open', label: t('pdf.convert.open'), icon: 'eye', type: 'checkbox', value: true },
      pagesField(),
    ] });
    if (!v) return;
    app.notify('info', t('pdf.converting'));
    const pages = v.pages ? parsePages(v.pages, e.pageCount) : undefined;
    const data = await app.core('pdf.toDoc', { id: e.doc.id, format: v.format, pictures: v.pictures, heads: v.heads, pages });
    const name = `${docName()}.${v.format}`;
    if (v.open) await app.openBytes(name, data);
    else await app.saveBytesAs(name, data, [{ name: v.format.toUpperCase(), extensions: [v.format] }]);
  }
  const other = (id, glyph, method, ext, more, note) => async () => {
    const e = ed();
    const v = await formDialog({ title: t(id), icon: glyph, note: t(note), fields: [more, pagesField()] });
    if (!v) return;
    app.notify('info', t('pdf.converting'));
    const { pages, ...rest } = v;
    const data = await app.core(method, { id: e.doc.id, lang: getLanguage(), ...rest, pages: pages ? parsePages(pages, e.pageCount) : undefined });
    await app.openBytes(`${docName()}.${ext}`, data);
  };
  const toSheet = () => other('pdf.toSheet', 'sheetFile', 'pdf.toXlsx', 'xlsx', { id: 'oneSheet', label: t('pdf.toSheet.one'), icon: 'sheetFile', type: 'checkbox', value: false }, 'pdf.toSheet.note')();
  const toSlides = () => other('pdf.toSlides', 'slideFile', 'pdf.toPptx', 'pptx', { id: 'background', label: t('pdf.pptx.background'), icon: 'picture', type: 'checkbox', value: false }, 'pdf.pptx.note')();

  function act(kind, rest) {
    const e = ed();
    if (kind === 'mark') {
      panelState.mark = rest[0].split('.').map(Number);
      const m = picked();
      if (m?.uri) e.ctx.followLink(e, { uri: m.uri });
      else if (m && !none(m.page)) { e.go(m.page); if (m.y > 0) e.scroll.scrollTop = e.pagesEl.children[m.page].offsetTop + m.y * e.scale - 8; }
      app.renderPanels('left');
      return true;
    }
    if (kind === 'head') { const h = e.heads?.list[Number(rest[0])]; if (h) { e.go(h.page); if (h.y > 0) e.scroll.scrollTop = e.pagesEl.children[h.page].offsetTop + h.y * e.scale - 8; } return true; }
    if (kind === 'parts') { show('left', 'parts'); return true; }
    if (kind === 'tag') { panelState.tag = Number(rest[0]); const x = tagAt(e.access?.tags, panelState.tag); if (x && !none(x.page) && x.page !== e.page) e.go(x.page); app.renderPanels('right'); return true; }
    if (kind === 'accessStop') { if (e.accessReading) e.accessReading.stop = true; return true; }
    if (kind === 'accessAgain') { e.accessStopped = null; app.renderPanels('right'); return true; }
    if (kind === 'checkPage') { if (Number(rest[0]) >= 0) e.go(Number(rest[0])); return true; }
    const run = /^file(Save|Open|Drop)$/.test(kind) ? fileAct : /^layer(Show|Edit|Drop)$/.test(kind) ? layerAct : null;
    if (run) run(kind, Number(rest[0])).catch((error) => e.ctx.showError?.(error));
    return Boolean(run);
  }
  function field(k, value) {
    const patch = { tagType: { type: value }, tagAlt: { alt: value }, tagLang: { lang: value } }[k];
    if (!patch || none(panelState.tag)) return false;
    ed().edit('tag', [{ op: 'setTag', tag: panelState.tag, ...patch }]);
    return true;
  }

  return {
    commands: {
      'pdf.addBookmark': C('pdf.addBookmark', 'pdfMarkAdd', addMark, { key: 'Ctrl+Shift+D' }),
      'pdf.editBookmark': C('pdf.editBookmark', 'pdfMarkEdit', editMark, onMark),
      'pdf.deleteBookmark': C('pdf.deleteBookmark', 'pdfMarkDelete', dropMark, onMark),
      'pdf.bookmarkUp': C('pdf.bookmarkUp', 'pdfMarkUp', () => moveMark('up'), onMark),
      'pdf.bookmarkDown': C('pdf.bookmarkDown', 'pdfMarkDown', () => moveMark('down'), onMark),
      'pdf.bookmarkIn': C('pdf.bookmarkIn', 'pdfMarkIn', () => moveMark('in'), onMark),
      'pdf.bookmarkOut': C('pdf.bookmarkOut', 'pdfMarkOut', () => moveMark('out'), onMark),
      'pdf.bookmarkHere': C('pdf.bookmarkHere', 'pdfMarkHere', markHere, onMark),
      'pdf.autoBookmarks': C('pdf.autoBookmarks', 'pdfMarkAuto', autoMarks),
      'pdf.attach': C('pdf.attach', 'pdfAttach', attach),
      'pdf.parts': C('pdf.parts', 'layers', () => show('left', 'parts')),
      'pdf.addLayer': C('pdf.addLayer', 'pdfLayerAdd', addLayer),
      'pdf.flattenLayers': C('pdf.flattenLayers', 'pdfLayerFlat', flattenLayers),
      'pdf.opening': C('pdf.opening', 'pdfOpening', opening),
      'pdf.sanitize': C('pdf.sanitize', 'pdfSanitize', sanitize),
      'pdf.access': C('pdf.access', 'pdfAccess', () => show('right', 'access')),
      'pdf.accessFix': C('pdf.accessFix', 'pdfAccessFix', accessFix),
      'pdf.optimize': C('pdf.optimize', 'pdfOptimize', optimize),
      'pdf.protectCert': C('pdf.protectCert', 'pdfProtectCert', protectCert),
      'pdf.toWord': C('pdf.toWord', 'wordFile', convert),
      'pdf.toSheet': C('pdf.toSheet', 'sheetFile', toSheet),
      'pdf.toSlides': C('pdf.toSlides', 'slideFile', toSlides),
    },
    renderStructure, renderOutline, renderParts, renderAccess, accessList, act, field, archiveLevel,
  };
}
