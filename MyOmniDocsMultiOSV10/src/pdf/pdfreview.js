// Reviewing a PDF: the list of notes (filtered, sorted, with their answers and states), the properties
// of one, a summary, notes as files (FDF, XFDF), fixing notes in the page, stamps of one's own,
// measuring to a plan's scale, files pinned to the page, and redaction: marks, search, applying.
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { formDialog, confirmDialog } from './pdfdialog.js';
import { showMenu } from '../ui/menu.js';
import { section, row, num, text, area, select, color, toggle, buttons, actions, empty } from '../office/panel.js';

export const NOTE_ICONS = { text: 'pdfNote', freeText: 'pdfFreeText', highlight: 'highlight', underline: 'underline', strikeout: 'strike', squiggly: 'pdfSquiggly', ink: 'pdfInk', square: 'pdfSquare', circle: 'pdfCircle', line: 'slLine', arrow: 'slArrow', stamp: 'pdfStamp', image: 'picture', polygon: 'pdfPolygon', polyLine: 'pdfPolyLine', caret: 'pdfCaret', redact: 'pdfRedact', file: 'pdfAttachNote', sound: 'readAloud', link: 'pdfLink' };
const STATES = [['Accepted', 'check'], ['Rejected', 'close'], ['Completed', 'pdfFlag'], ['Cancelled', 'clear'], ['None', 'pdfStateNone']];
const ENDS = ['None', 'OpenArrow', 'ClosedArrow', 'Circle', 'Square', 'Diamond', 'Butt', 'Slash'];
const SHAPES = ['ink', 'square', 'circle', 'line', 'arrow', 'polygon', 'polyLine'];
/** What to look for when marking by pattern. */
const PATTERNS = {
  email: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu,
  phone: /(?:\+?\d{1,3}[ -.]?)?\(?0?\d{1,4}\)?[ -.]\d{3,4}[ -.]\d{4}\b/g,
  card: /\b(?:\d[ -]?){13,16}\b/g,
  resident: /\b\d{6}[ -]?[1-8]\d{6}\b/g,
  date: /\b(?:19|20)\d{2}[-./]\s?\d{1,2}[-./]\s?\d{1,2}\b|\b\d{1,2}[./]\d{1,2}[./](?:19|20)\d{2}\b/g,
};
const STAMP_KEY = 'myomnidocs.pdf.stamps';
const when = (iso) => { const d = new Date(iso); return iso && !Number.isNaN(+d) ? d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''; };

/** Notes with their answers and state: [{ ...note, replies, state }] (marks grouped with another are left out). */
export function threads(all) {
  const of = new Map(all.map((a) => [a.id, { ...a, replies: [], status: 'None' }]));
  const top = [];
  for (const a of of.values()) {
    if (a.type === 'link') continue;
    const to = a.replyTo ? of.get(a.replyTo) : null;
    if (!to || to === a) { if (!a.state) top.push(a); continue; }
    if (a.group) { to.with = [...(to.with ?? []), a]; continue; }
    if (a.state) { if ((a.stateModel ?? 'Review') === 'Review') { to.status = a.state; to.statusBy = a.author; } } else to.replies.push(a);
  }
  return top;
}

export function reviewPart(app, { ed, has, C, panelState, docName, parsePages, pagesText }) {
  const view = panelState.notes ??= { find: '', kind: '', author: '', status: '', sort: 'page' };
  let scale = { factor: 25.4 / 72, unit: 'mm' };
  const chosen = () => ed()?.selectedAnnot ?? null;
  const onNote = { enabled: () => has() && Boolean(chosen()) && chosen().type !== 'link' };
  const kindName = (a) => t(a.cloud ? 'pdf.annot.cloud' : a.measure ? 'pdf.annot.measure' : a.callout ? 'pdf.annot.callout' : a.subject === 'Replace' ? 'pdf.annot.replace' : `pdf.annot.${a.type}`, null, a.type);
  const loadMore = (e, side) => { if (e.annotsLoaded !== (e.editCount ?? 0) && !e.annotsReading) { e.annotsReading = true; e.loadAllAnnots().finally(() => { e.annotsReading = false; app.renderPanels(side); }); } };

  function shown(e) {
    const find = view.find.trim().toLowerCase();
    const list = threads(e.allAnnots()).filter((a) => (!view.kind || a.type === view.kind) && (!view.author || (a.author ?? '') === view.author) && (!view.status || a.status === view.status)
      && (!find || [a, ...a.replies].some((x) => `${x.contents ?? ''} ${x.author ?? ''} ${x.subject ?? ''}`.toLowerCase().includes(find))));
    const by = { date: (a, b) => String(b.modified ?? '').localeCompare(String(a.modified ?? '')), author: (a, b) => String(a.author ?? '').localeCompare(String(b.author ?? '')), type: (a, b) => a.type.localeCompare(b.type) }[view.sort];
    return list.sort((a, b) => by?.(a, b) || a.page - b.page || a.rect[1] - b.rect[1]);
  }

  /** The list in the left panel. */
  function renderList(e) {
    loadMore(e, 'left');
    const all = threads(e.allAnnots());
    const list = shown(e);
    const kinds = [...new Set(all.map((a) => a.type))].sort();
    const people = [...new Set(all.map((a) => a.author ?? ''))].filter(Boolean).sort();
    const filters = section('filter', t('pdf.notes.filter'), [
      row('search', t('pdf.notes.find'), text('noteFind', view.find, t('pdf.notes.findHint'))),
      row('comment', t('pdf.notes.kind'), select('noteKind', view.kind, [['', t('pdf.notes.all')], ...kinds.map((k) => [k, t(`pdf.annot.${k}`, null, k)])])),
      row('user', t('doc.author'), select('noteAuthor', view.author, [['', t('pdf.notes.all')], ...people.map((p) => [p, p])])),
      row('pdfFlag', t('pdf.notes.status'), select('noteStatus', view.status, [['', t('pdf.notes.all')], ...STATES.map(([s]) => [s, t(`pdf.state.${s}`)])])),
      row('pdfSortNotes', t('pdf.notes.sort'), select('noteSort', view.sort, ['page', 'date', 'author', 'type'].map((s) => [s, t(`pdf.notes.by.${s}`)]))),
    ].join(''));
    const item = (a) => `<button type="button" class="nav-item annot-item ${e.selectedAnnot?.id === a.id ? 'active' : ''}" data-act="annot:${a.page}:${escapeHtml(a.id)}">${icon(NOTE_ICONS[a.type] ?? 'comment')}<span class="annot-text"><b>${escapeHtml(kindName(a))}</b>${a.author ? ` <i>${escapeHtml(a.author)}</i>` : ''}${a.contents ? `<br/>${escapeHtml(a.contents.slice(0, 120))}` : ''}${a.status !== 'None' ? `<br/><em class="annot-state ${a.status.toLowerCase()}">${escapeHtml(t(`pdf.state.${a.status}`))}</em>` : ''}${a.replies.map((r) => `<br/><small>${icon('reply')}${escapeHtml(`${r.author ? `${r.author}: ` : ''}${(r.contents ?? '').slice(0, 80)}`)}</small>`).join('')}</span><span class="nav-meta">${a.page + 1}</span></button>`;
    const note = e.annotsLoaded !== (e.editCount ?? 0) ? `<div class="insp-note pdf-annots-note">${escapeHtml(t('pdf.notes.loading'))}</div>` : `<div class="insp-note pdf-annots-note">${escapeHtml(t('pdf.notes.count', { n: list.length, total: all.length }))}</div>`;
    return filters + (list.length ? list.slice(0, 1500).map(item).join('') : empty('comment', t(all.length ? 'pdf.notes.noneMatch' : 'pdf.noAnnots'))) + note
      + buttons([['pdf.noteSummary', 'pdfNoteSummary', t('pdf.noteSummary')], ['pdf.exportNotes', 'pdfExportNotes', t('pdf.exportNotes')], ['pdf.importNotes', 'pdfImportNotes', t('pdf.importNotes')], ['pdf.flattenNotes', 'pdfFlattenNotes', t('pdf.flattenNotes')], ['pdf.deleteNotes', 'pdfDeleteNotes', t('pdf.deleteNotes')]], { compact: true });
  }

  /** The properties of the chosen note in the right panel. */
  function renderNote(e) {
    const a = e.selectedAnnot;
    if (!a) return empty('pdfNote', t('pdf.noAnnotSelected'));
    const th = threads(e.allAnnots()).find((x) => x.id === a.id);
    const marks = ['highlight', 'underline', 'strikeout', 'squiggly'].includes(a.type);
    return section(NOTE_ICONS[a.type] ?? 'comment', kindName(a), [
      row('comment', t(a.type === 'freeText' ? 'pdf.text' : 'pdf.comment'), area('contents', a.contents ?? '')),
      row('textColor', t('slide.color'), color('annotColor', a.color, '#ffeb3b', false)),
      ['square', 'circle', 'polygon', 'freeText', 'redact', 'line', 'arrow'].includes(a.type) ? row('pdfFill', t('pdf.fill'), color('annotFill', a.fill && a.fill !== 'none' ? a.fill : '', '#ffffff')) : '',
      a.type !== 'redact' ? row('opacity', t('pdf.opacity'), num('annotOpacity', Math.round((a.opacity ?? 1) * 100), 5, 100, 5, '%')) : '',
      SHAPES.includes(a.type) || a.type === 'freeText' ? row('lineWeight', t('pdf.strokeWidth'), num('annotWidth', a.width ?? 2, 0, 24, 0.5, 'pt')) : '',
      SHAPES.includes(a.type) && a.type !== 'ink' ? row('pdfDash', t('pdf.lineStyle'), select('annotDash', a.cloud ? 'cloud' : a.dash?.length ? (a.dash[0] <= 2 ? 'dot' : 'dash') : 'solid', [['solid', t('pdf.line.solid')], ['dash', t('pdf.line.dash')], ['dot', t('pdf.line.dot')], ...(['square', 'polygon'].includes(a.type) ? [['cloud', t('pdf.line.cloud')]] : [])])) : '',
      ['line', 'arrow', 'polyLine'].includes(a.type) ? row('slArrow', t('pdf.lineStart'), select('annotStart', a.ends?.[0] ?? 'None', ENDS.map((x) => [x, t(`pdf.end.${x}`)]))) + row('slArrow', t('pdf.lineEnd'), select('annotEnd', a.ends?.[1] ?? (a.type === 'arrow' ? 'ClosedArrow' : 'None'), ENDS.map((x) => [x, t(`pdf.end.${x}`)]))) : '',
      a.type === 'freeText' ? row('fontUp', t('sheet.fmt.size'), num('annotFont', a.fontSize ?? 14, 6, 96, 1, 'pt')) : '',
      a.type === 'redact' ? row('textTool', t('pdf.redact.label'), text('annotLabel', a.label ?? '')) : '',
      a.file ? row('pdfAttachNote', t('pdf.attach.file'), `<code>${escapeHtml(typeof a.file === 'string' ? a.file : a.file.name ?? '')}</code>`) : '',
      row('user', t('doc.author'), text('annotAuthor', a.author ?? '')),
      row('tag', t('doc.subject'), text('annotSubject', a.subject ?? '')),
      row('lock', t('pdf.lockNote'), toggle('annotLocked', a.locked)),
      row('pagesPanel', t('pdf.page'), `<code>${a.page + 1}</code>`),
      a.modified ? row('clock', t('pdf.modified'), `<code>${escapeHtml(when(a.modified))}</code>`) : '',
      actions([['deleteAnnot', 'trash', t('action.delete')], ...(a.type === 'file' ? [['openAttached', 'pdfAttachSave', t('pdf.attach.open')]] : [])]),
    ].join(''))
      + (marks || a.type !== 'link' ? section('reply', t('pdf.replies'), [
        row('pdfFlag', t('pdf.notes.status'), select('annotState', th?.status ?? 'None', STATES.map(([s]) => [s, t(`pdf.state.${s}`)]))),
        ...(th?.replies ?? []).map((r) => `<div class="pdf-reply"><b>${escapeHtml(r.author || '—')}</b><time>${escapeHtml(when(r.modified ?? r.created))}</time><button type="button" class="icon-button" data-act="dropReply:${escapeHtml(r.id)}" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button><p>${escapeHtml(r.contents ?? '')}</p></div>`),
        buttons([['pdf.replyAnnot', 'reply', t('pdf.replyAnnot')]]),
      ].join('')) : '');
  }

  async function reply() {
    const e = ed(); const a = chosen();
    const v = await formDialog({ title: t('pdf.replyAnnot'), icon: 'reply', fields: [{ id: 'text', label: t('pdf.comment'), icon: 'comment', type: 'textarea', value: '', autofocus: true }] });
    if (v?.text.trim()) await answer(e, a, { contents: v.text.trim() });
  }
  async function answer(e, a, more) {
    const note = e.stampOf({ type: 'text', page: a.page, rect: [a.rect[0], a.rect[1], 20, 20], replyTo: a.id, color: a.color, ...more });
    await e.edit('annot', [{ op: 'addAnnot', annot: note }]);
    e.annotsLoaded = -1;
    await e.loadAllAnnots();
    app.renderPanels();
  }
  const setState = (state) => answer(ed(), chosen(), { state, stateModel: 'Review', contents: t(`pdf.state.${state}`) });

  /** All notes as a page to read, print or keep: opens as a document. */
  async function summary() {
    const e = ed();
    await e.loadAllAnnots();
    const list = shown(e);
    if (!list.length) { app.notify('info', t('pdf.noAnnots')); return; }
    const cell = (s) => `<td>${escapeHtml(s ?? '').replace(/\n/g, '<br>')}</td>`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(t('pdf.noteSummary.title'))}</title></head><body><h1>${escapeHtml(t('pdf.noteSummary.title'))}</h1><p>${escapeHtml(docName())} — ${escapeHtml(t('pdf.notes.count', { n: list.length, total: threads(e.allAnnots()).length }))}</p><table border="1"><thead><tr>${['pdf.page', 'pdf.notes.kind', 'doc.author', 'pdf.comment', 'pdf.notes.status', 'pdf.modified'].map((k) => `<th>${escapeHtml(t(k))}</th>`).join('')}</tr></thead><tbody>${list.map((a) => `<tr>${cell(String(a.page + 1))}${cell(kindName(a))}${cell(a.author)}${cell([a.contents, ...a.replies.map((r) => `↳ ${r.author ? `${r.author}: ` : ''}${r.contents ?? ''}`)].filter(Boolean).join('\n'))}${cell(a.status === 'None' ? '' : t(`pdf.state.${a.status}`))}${cell(when(a.modified))}</tr>`).join('')}</tbody></table></body></html>`;
    await app.openBytes(`${docName()}-${t('pdf.noteSummary.title')}.html`, b64(html));
  }

  async function exportNotes() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.exportNotes'), icon: 'pdfExportNotes', fields: [
      { id: 'format', label: t('pdf.data.format'), icon: 'exportFile', type: 'select', value: 'fdf', options: [['fdf', 'FDF (.fdf)'], ['xfdf', 'XFDF (.xfdf)'], ['json', 'JSON (.json)'], ['csv', 'CSV (.csv)']] },
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: '', placeholder: t('pdf.allPages') },
    ] });
    if (!v) return;
    const data = await app.core('pdf.dataExport', { id: e.doc.id, what: 'notes', format: v.format, pages: v.pages ? parsePages(v.pages, e.pageCount) : undefined });
    await app.saveBytesAs(`${docName()}.${v.format}`, data, [{ name: v.format.toUpperCase(), extensions: [v.format] }]);
  }

  async function importNotes() {
    const file = await app.chooseFile(['fdf', 'xfdf', 'json', 'pdf']);
    if (!file) return;
    const e = ed();
    let { data } = file;
    if (/\.pdf$/i.test(file.name)) {
      // Another copy of the file: its notes join these.
      const other = await app.core('pdf.open', { name: file.name, data });
      try { data = await app.core('pdf.dataExport', { id: other.id, what: 'notes', format: 'fdf' }); } finally { await app.core('pdf.close', { id: other.id }).catch(() => {}); }
    }
    const found = await app.core('pdf.dataRead', { id: e.doc.id, data });
    if (!found.notes) { app.notify('info', t('pdf.importNotes.none')); return; }
    if (await e.edit('importNotes', [{ op: 'importData', data, notes: true, fields: false }])) {
      e.annotsLoaded = -1; e.annots.clear();
      for (const [i] of e.rendered) e.refreshAnnots(i);
      app.notify('success', t('pdf.importNotes.done', { n: found.notes }));
      showList();
    }
  }
  const showList = () => { panelState.left = 'annots'; app.showPanel('left'); app.renderPanels('left'); };

  async function flattenNotes() {
    if (await confirmDialog({ title: t('pdf.flattenNotes'), message: t('pdf.flattenNotes.ask'), icon: 'pdfFlattenNotes' }) !== 'yes') return;
    await ed().edit('flattenNotes', [{ op: 'flattenAnnots' }]);
  }
  async function deleteNotes() {
    const e = ed();
    await e.loadAllAnnots();
    const n = threads(e.allAnnots()).length;
    if (!n) { app.notify('info', t('pdf.noAnnots')); return; }
    if (await confirmDialog({ title: t('pdf.deleteNotes'), message: t('pdf.deleteNotes.ask', { n }), icon: 'pdfDeleteNotes', danger: true }) !== 'yes') return;
    await e.edit('deleteNotes', [{ op: 'sanitize', comments: true }]);
  }

  async function measureDialog() {
    const v = await formDialog({ title: t('pdf.measureScale'), icon: 'pdfMeasureScale', note: t('pdf.measureScale.note'), fields: [
      { id: 'paper', label: t('pdf.measureScale.paper'), icon: 'resetSize', type: 'number', value: 1, min: 0.001, unit: 'mm' },
      { id: 'real', label: t('pdf.measureScale.real'), icon: 'pdfMeasureScale', type: 'number', value: Math.round(scale.factor / (25.4 / 72) * 1e6) / 1e6, min: 0.000001 },
      { id: 'unit', label: t('pdf.measureScale.unit'), icon: 'lineWeight', type: 'select', value: scale.unit, options: ['mm', 'cm', 'm', 'km', 'in', 'ft', 'pt'].map((u) => [u, u]) },
    ] });
    if (!v || !(v.paper > 0) || !(v.real > 0)) return;
    scale = { factor: (25.4 / 72) * (v.real / v.paper), unit: v.unit };
    app.notify('success', t('pdf.measureScale.set', { paper: v.paper, real: v.real, unit: v.unit }));
  }

  // ── stamps: the usual ones, one's own words, the date, a picture

  const ownStamps = () => { try { return JSON.parse(localStorage.getItem(STAMP_KEY) ?? '[]'); } catch { return []; } };
  async function ownStamp() {
    const v = await formDialog({ title: t('pdf.ownStamp'), icon: 'pdfOwnStamp', fields: [
      { id: 'text', label: t('pdf.ownStamp.text'), icon: 'textTool', value: '', autofocus: true },
      { id: 'color', label: t('slide.color'), icon: 'textColor', type: 'select', value: '#c62828', options: [['#c62828', t('pdf.ownStamp.red')], ['#2e7d32', t('pdf.ownStamp.green')], ['#1565c0', t('pdf.ownStamp.blue')], ['#212121', t('pdf.ownStamp.black')]] },
      { id: 'date', label: t('pdf.ownStamp.date'), icon: 'calendar', type: 'checkbox', value: false },
      { id: 'picture', label: t('pdf.ownStamp.picture'), icon: 'picture', type: 'checkbox', value: false },
    ], note: t('pdf.ownStamp.note') });
    if (!v) return;
    if (v.picture) {
      const file = await app.choosePicture();
      if (!file) return;
      const { imagePage } = await import('./pdfui.js');
      const p = await imagePage(file);
      const w = Math.min(160, p.width);
      ed().placePicture({ kind: 'picture', data: p.data, w, h: w * (p.height / p.width), label: v.text });
      app.notify('info', t('pdf.placeHint'));
      return;
    }
    if (!v.text.trim()) return;
    const stamp = { text: v.text.trim(), color: v.color, date: v.date };
    try { localStorage.setItem(STAMP_KEY, JSON.stringify([stamp, ...ownStamps().filter((s) => s.text !== stamp.text)].slice(0, 12))); } catch { /* private mode */ }
    nextStamp = stamp;
    ed().ctx.setTool(ed(), 'stamp');
    app.notify('info', t('pdf.placeHint'));
  }
  let nextStamp = null;
  const STAMPS = ['approved', 'rejected', 'draft', 'confidential', 'final', 'reviewed', 'void', 'urgent'];
  function putStamp(e, at, { text: label, color: c, date }) {
    const full = date ? `${label} ${new Date().toISOString().slice(0, 10)}` : label;
    const w = Math.max(90, [...full].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? 20 : 13), 0));
    return e.addAnnot({ type: 'stamp', page: at.page, rect: [at.x - w / 2, at.y - 18, w, 36], contents: full, color: c });
  }
  function chooseStamp(e, at) {
    if (nextStamp) { const s = nextStamp; nextStamp = null; putStamp(e, at, s); return; }
    const box = at.node.getBoundingClientRect();
    showMenu([
      ...STAMPS.map((s) => ({ label: t(`pdf.stamp.${s}`), icon: 'pdfStamp', run: () => putStamp(e, at, { text: t(`pdf.stamp.${s}`).toUpperCase(), color: ['rejected', 'void', 'urgent', 'confidential'].includes(s) ? '#c62828' : '#2e7d32' }) })),
      'sep',
      ...ownStamps().map((s) => ({ label: s.text, icon: 'pdfOwnStamp', run: () => putStamp(e, at, s) })),
      { label: t('pdf.ownStamp'), icon: 'pdfOwnStamp', run: ownStamp },
    ], { left: box.left + at.x * e.scale, top: box.top + at.y * e.scale });
  }

  // ── files pinned to a page

  async function attachAt(e, at) {
    const file = await app.chooseFile(['*']);
    if (!file) return;
    await e.edit('annot', [{ op: 'attachFile', name: file.name, data: file.data, annot: e.stampOf({ type: 'file', page: at.page, rect: [at.x - 10, at.y - 10, 20, 20], contents: file.name, color: '#1e88e5' }) }]);
    await e.refreshAnnots(at.page);
    e.ctx.setTool(e, 'select');
  }
  async function openAttached(e, a) {
    const list = await app.core('pdf.attachments', { id: e.doc.id });
    const name = typeof a.file === 'string' ? a.file : a.file?.name;
    const it = list.find((x) => x.page === a.page && x.name === name) ?? list.find((x) => x.name === name);
    if (!it) return;
    const f = await app.core('pdf.attachment', { id: e.doc.id, index: it.index });
    await app.saveBytesAs(f.name, f.data, [{ name: f.name.split('.').pop().toUpperCase(), extensions: [f.name.split('.').pop()] }]);
  }

  // ── redaction

  async function applyRedactions() {
    const e = ed();
    await e.loadAllAnnots();
    const n = e.allAnnots().filter((a) => a.type === 'redact').length;
    if (!n) { app.notify('info', t('pdf.applyRedactions.none')); return; }
    if (await confirmDialog({ title: t('pdf.applyRedactions'), message: t('pdf.applyRedactions.ask', { n }), detail: t('pdf.applyRedactions.detail'), icon: 'pdfApplyRedact', yes: t('pdf.applyRedactions.yes'), danger: true }) !== 'yes') return;
    if (await e.applyRedactions()) { app.notify('success', t('pdf.applyRedactions.done', { n })); }
  }

  /** Marks every place where words or a pattern stand. */
  async function redactSearch() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.redactSearch'), icon: 'pdfRedactSearch', width: 520, note: t('pdf.redactSearch.note'), fields: [
      { id: 'what', label: t('pdf.redactSearch.what'), icon: 'search', type: 'select', value: 'words', options: [['words', t('pdf.redactSearch.words')], ['regex', t('find.regex')], ...Object.keys(PATTERNS).map((k) => [k, t(`pdf.redactSearch.${k}`)])] },
      { id: 'words', label: t('pdf.redactSearch.list'), icon: 'textTool', type: 'textarea', rows: 4, value: '', placeholder: t('pdf.redactSearch.hint'), autofocus: true },
      { id: 'matchCase', label: t('find.matchCase'), icon: 'caseChange', type: 'checkbox', value: false },
      { id: 'wholeWord', label: t('find.wholeWord'), icon: 'textTool', type: 'checkbox', value: false },
      { id: 'label', label: t('pdf.redact.label'), icon: 'tag', value: '' },
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: '', placeholder: t('pdf.allPages') },
    ] });
    if (!v) return;
    let words = v.words.split('\n').map((w) => w.trim()).filter(Boolean);
    const regex = v.what === 'regex';
    if (PATTERNS[v.what]) words = [...new Set((await pagesText(e)).flatMap((p) => p.match(PATTERNS[v.what]) ?? []).map((w) => w.trim()).filter((w) => w.length > 4))];
    const pages = v.pages ? new Set(parsePages(v.pages, e.pageCount)) : null;
    const ops = [];
    const seen = new Set();
    for (const word of words) {
      const found = await app.core('pdf.search', { id: e.doc.id, query: word, matchCase: v.matchCase, wholeWord: !PATTERNS[v.what] && v.wholeWord, regex }).catch(() => null);
      if (!found) { app.notify('warning', t('pdf.badPattern')); return; }
      for (const f of found) {
        if (pages && !pages.has(f.page)) continue;
        for (const r of f.rects) {
          const key = `${f.page}:${r.map((x) => Math.round(x)).join(',')}`;
          if (seen.has(key)) continue;
          seen.add(key);
          ops.push({ op: 'addAnnot', annot: e.stampOf({ type: 'redact', page: f.page, rect: r, color: '#e53935', fill: '#000000', ...(v.label ? { label: v.label, labelColor: '#ffffff' } : {}) }) });
        }
      }
    }
    if (!ops.length) { app.notify('info', t('find.none')); return; }
    await e.edit('redactMark', ops);
    app.notify('success', t('pdf.redactSearch.done', { n: ops.length }));
    showList();
  }

  async function redactPages() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.redactPages'), icon: 'pdfRedactPage', fields: [{ id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: String(e.page + 1), placeholder: '1-3, 5', autofocus: true }] });
    const pages = v ? parsePages(v.pages, e.pageCount) : [];
    if (pages.length) await e.edit('redactMark', pages.map((page) => ({ op: 'addAnnot', annot: e.stampOf({ type: 'redact', page, rect: [0, 0, e.doc.pages[page].width, e.doc.pages[page].height], color: '#e53935', fill: '#000000' }) })));
  }

  // ── panel fields

  function field(key, value) {
    const e = ed();
    const filter = { noteFind: 'find', noteKind: 'kind', noteAuthor: 'author', noteStatus: 'status', noteSort: 'sort' }[key];
    if (filter) { view[filter] = value; app.renderPanels('left'); return true; }
    const a = e.selectedAnnot;
    if (!a) return false;
    if (key === 'annotState') { setState(value); return true; }
    const ends = [...(a.ends ?? ['None', a.type === 'arrow' ? 'ClosedArrow' : 'None'])];
    const patch = {
      annotFill: () => ({ fill: value || 'none' }),
      annotDash: () => (value === 'cloud' ? { cloud: true, dash: undefined } : { cloud: false, dash: { dash: [6, 4], dot: [1.5, 3] }[value] ?? [] }),
      annotStart: () => ({ ends: [value, ends[1]] }),
      annotEnd: () => ({ ends: [ends[0], value], ...(a.type === 'line' && value !== 'None' ? { type: 'arrow' } : {}) }),
      annotLabel: () => ({ label: value, labelColor: '#ffffff' }),
      annotSubject: () => ({ subject: value }),
      annotLocked: () => ({ locked: value === true || value === 'true' }),
      annotWidth: () => ({ width: Math.max(0, Number(value) || 0) }),
    }[key]?.();
    if (!patch) return false;
    e.updateAnnot({ ...a, ...patch });
    return true;
  }
  function act(kind, rest) {
    const e = ed();
    if (kind === 'dropReply') { const id = rest.join(':'); const r = e.allAnnots().find((x) => x.id === id); if (r) e.removeAnnot(r).then(() => { e.annotsLoaded = -1; return e.loadAllAnnots(); }).then(() => app.renderPanels()); return true; }
    if (kind === 'openAttached' && e.selectedAnnot) { openAttached(e, e.selectedAnnot); return true; }
    return false;
  }

  return {
    commands: {
      'pdf.replyAnnot': C('pdf.replyAnnot', 'reply', reply, onNote),
      'pdf.noteState': C('pdf.noteState', 'pdfFlag', () => showMenu(STATES.map(([s, g]) => ({ label: t(`pdf.state.${s}`), icon: g, run: () => setState(s) })), app.anchor('pdf.noteState')), onNote),
      'pdf.noteSummary': C('pdf.noteSummary', 'pdfNoteSummary', summary),
      'pdf.exportNotes': C('pdf.exportNotes', 'pdfExportNotes', exportNotes),
      'pdf.importNotes': C('pdf.importNotes', 'pdfImportNotes', importNotes),
      'pdf.flattenNotes': C('pdf.flattenNotes', 'pdfFlattenNotes', flattenNotes),
      'pdf.deleteNotes': C('pdf.deleteNotes', 'pdfDeleteNotes', deleteNotes),
      'pdf.measureScale': C('pdf.measureScale', 'pdfMeasureScale', measureDialog),
      'pdf.ownStamp': C('pdf.ownStamp', 'pdfOwnStamp', ownStamp),
      'pdf.applyRedactions': C('pdf.applyRedactions', 'pdfApplyRedact', applyRedactions),
      'pdf.redactSearch': C('pdf.redactSearch', 'pdfRedactSearch', redactSearch),
      'pdf.redactPages': C('pdf.redactPages', 'pdfRedactPage', redactPages),
    },
    hooks: { chooseStamp, attachAt, openAttached, measureScale: () => scale, hint: (what) => app.notify('info', t(`pdf.hint.${what}`)) },
    renderList, renderNote, field, act,
  };
}

const b64 = (s) => { const bytes = new TextEncoder().encode(s); let out = ''; for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(out); };
