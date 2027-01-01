// Searching several PDFs at once: the open ones, or files chosen for it. What was found is listed file by
// file in the bottom panel; a click opens the file at the place.
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../ui/dom.js';
import { formDialog } from './pdfdialog.js';

const MOST = 2000;

export function pdfFind(app, { C, showTab }) {
  /** { query, opts, places: [{ from, page, index, snippet }], unread } of the last search; `from` is { name, doc?, data? }. */
  let last = null;
  const asked = { query: '', caseSensitive: false, wholeWord: false, regex: false, where: 'files' };

  async function search() {
    const open = app.documents().filter((d) => d.type === 'pdf' && d.editor);
    const v = await formDialog({ title: t('pdf.findInFiles'), icon: 'pdfFindFiles', fields: [
      { id: 'query', label: t('find.find'), icon: 'search', value: asked.query, autofocus: true },
      { id: 'where', label: t('pdf.findInFiles.where'), icon: 'openFile', type: 'select', value: open.length > 1 ? 'open' : 'files', options: [['files', t('pdf.findInFiles.files')], ['open', t('pdf.findInFiles.open', { n: open.length })]] },
      { id: 'caseSensitive', label: t('find.matchCase'), icon: 'caseChange', type: 'checkbox', value: asked.caseSensitive },
      { id: 'wholeWord', label: t('find.wholeWord'), icon: 'textTool', type: 'checkbox', value: asked.wholeWord },
      { id: 'regex', label: t('find.regex'), icon: 'symbol', type: 'checkbox', value: asked.regex },
    ] });
    if (!v?.query) return;
    Object.assign(asked, v);
    const files = v.where === 'open' ? open.map((doc) => ({ name: doc.name, doc })) : (await app.chooseFiles(['pdf']) ?? []).map((f) => ({ name: f.name, data: f.data }));
    if (!files.length) return;
    const opts = { caseSensitive: Boolean(v.caseSensitive), wholeWord: Boolean(v.wholeWord), regex: Boolean(v.regex) };
    const args = { query: v.query, matchCase: opts.caseSensitive, wholeWord: opts.wholeWord, regex: opts.regex };
    const now = { query: v.query, opts, places: [], unread: [] };
    app.notify('info', t('pdf.findInFiles.working', { n: files.length }));
    for (const from of files) {
      let id = from.doc?.editor.doc.id;
      const own = id === undefined;
      if (own) { try { id = (await app.core('pdf.open', { name: from.name, data: from.data })).id; } catch { now.unread.push(from.name); continue; } }
      try {
        const found = await app.core('pdf.search', { id, ...args });
        found.forEach((f, index) => now.places.push({ from, page: f.page, index, snippet: f.snippet }));
      } catch {
        if (opts.regex) { app.notify('warning', t('pdf.badPattern')); return; }
        now.unread.push(from.name);
      } finally { if (own) await app.core('pdf.close', { id }).catch(() => {}); }
    }
    last = now;
    showTab();
    const n = now.places.length;
    if (n) app.notify('info', t('pdf.findInFiles.done', { n, files: new Set(now.places.map((p) => p.from)).size }));
    else app.notify('warning', t('find.none'));
    if (now.unread.length) app.notify('warning', t('pdf.findInFiles.unread', { names: now.unread.join(', ') }));
  }

  /** Goes to a place found, opening its file first. */
  async function go(i) {
    const place = last?.places[i];
    if (!place) return;
    const { from } = place;
    if (from.doc && app.documents().includes(from.doc)) await app.activate(from.doc);
    else if (from.data) from.doc = await app.openBytes(from.name, from.data);
    else { app.notify('warning', t('pdf.findInFiles.closed', { name: from.name })); return; }
    const e = app.activeEditor('pdf');
    if (!e) return;
    await e.search(last.query, last.opts);
    e.showFound(Math.min(place.index, e.found.length - 1));
    showTab();
  }

  function render() {
    if (!last?.places.length) return null;
    let name = null;
    return `<ol class="bottom-list">${last.places.slice(0, MOST).map((p, i) => {
      const head = p.from === name ? '' : `<li class="pdf-found-file">${icon('pdfFile')}<b>${escapeHtml(p.from.name)}</b><span>${last.places.filter((x) => x.from === p.from).length}</span></li>`;
      name = p.from;
      return `${head}<li><button type="button" class="bottom-item" data-act="foundIn:${i}">${icon('search')}<span class="bottom-num">${p.page + 1}</span><span>${escapeHtml(p.snippet ?? '')}</span></button></li>`;
    }).join('')}</ol>`;
  }

  return {
    commands: { 'pdf.findInFiles': C('pdf.findInFiles', 'pdfFindFiles', search, { enabled: () => true }) },
    act: (kind, rest) => { if (kind !== 'foundIn') return false; go(Number(rest[0])); return true; },
    count: () => last?.places.length ?? 0,
    render,
  };
}
