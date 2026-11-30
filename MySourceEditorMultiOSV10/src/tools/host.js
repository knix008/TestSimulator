// The main window's side of the tool windows (src/tools/toolwin.js): each request names an operation that runs on
// the active document (find and replace in JavaScript over the editor's text — positions are the editor's own),
// the project's symbol database or the file system (the Rust core and the desktop backend); the answer goes back to
// the window that asked.
import { EditorSelection } from '@codemirror/state';
import * as native from '../platform/native.js';
import { t } from '../i18n.js';
import { MACROS_KEY, SCRIPTS_KEY, TEMPLATES_KEY, TOOLS_KEY, loadList, saveList } from '../domain/settings.js';
import { loadMacros, putMacro, saveMacros, stepsToText, textToSteps, describeSteps } from '../domain/macro.js';
import { baseName, dirName } from '../editor/documents.js';
import { fromBase64, toBase64 } from '../core/core.js';
import { extraOps } from './host-extra.js';

const id = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** A JavaScript RegExp from the find options (UltraEdit "Perl" regular expressions are close to these). */
export function patternRegex({ value, regex = false, caseSensitive = false, wholeWord = false }, { global = true } = {}) {
  if (!value) throw new Error(t('find.empty'));
  let body = regex ? value : value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (wholeWord) body = `(?<![\\p{L}\\p{N}_])(?:${body})(?![\\p{L}\\p{N}_])`;
  return new RegExp(body, `${global ? 'g' : ''}${caseSensitive ? '' : 'i'}mu`);
}

/** The replacement with UltraEdit-style escapes: \n, \t; $1 … group references stay for regular expressions. */
const unescape = (s) => String(s ?? '').replace(/\\(n|t|r|\\)/g, (m, c) => ({ n: '\n', t: '\t', r: '\r', '\\': '\\' })[c]);

/**
 * app: { docs, projects, intel, settings(), updateSettings, notify, popups, desktop, core, indexKey(tab), activeTab(), activeEditor(), ask, withProgress,
 *        copyText, openIndexed(path, at), showResults(r), openCompare(a, b, o), run(id), insertText, startOutput, appendOutput, endOutput, playMacro, recorder(),
 *        lastMacro(), setLastMacro(steps), languages(), encodings(), languageName(id), openPreview() }
 */
export function createToolHost(app) {
  const core = app.core;
  const need = () => {
    const ed = app.activeEditor();
    if (!ed) throw new Error(t('tool.noDocument'));
    return ed;
  };
  let lastFind = null;

  const remember = (value, key = 'searchHistory') => {
    if (!value) return;
    const list = [value, ...app.settings()[key].filter((x) => x !== value)].slice(0, 30);
    app.updateSettings({ [key]: list }, { quiet: true });
  };

  /** Matches in the editor's text (all of them, or from a position). */
  function matchesIn(ed, pattern, { from = 0, to = null, limit = 100000 } = {}) {
    const re = patternRegex(pattern);
    const text = ed.view.state.sliceDoc(from, to ?? ed.length());
    const out = [];
    let m;
    while ((m = re.exec(text)) && out.length < limit) {
      if (m[0].length === 0) { re.lastIndex += 1; if (re.lastIndex > text.length) break; continue; }
      out.push({ from: from + m.index, to: from + m.index + m[0].length, match: m });
    }
    return out;
  }

  function scopeOf(ed, args) {
    if (args.inSelection) { const s = ed.view.state.selection.main; if (!s.empty) return { from: s.from, to: s.to }; }
    return { from: 0, to: ed.length() };
  }

  /** One search from the caret, forwards or backwards, wrapping when asked (UltraEdit find next/previous). */
  function find(args, backwards = false) {
    const ed = need();
    const pattern = args.pattern;
    lastFind = { pattern, wrap: args.wrap !== false, inSelection: false };
    remember(pattern.value);
    const sel = ed.view.state.selection.main;
    const all = matchesIn(ed, pattern, scopeOf(ed, args));
    if (!all.length) return { found: false, message: t('find.notFound') };
    let hit;
    let wrapped = false;
    if (!backwards) { hit = all.find((m) => m.from >= sel.to && !(m.from === sel.from && m.to === sel.to)) ?? all.find((m) => m.from > sel.from); if (!hit && args.wrap !== false) { hit = all[0]; wrapped = true; } }
    else { hit = [...all].reverse().find((m) => m.to <= sel.from); if (!hit && args.wrap !== false) { hit = all.at(-1); wrapped = true; } }
    if (!hit) return { found: false, message: t('find.noMore') };
    ed.select(hit.from, hit.to, { center: true, focus: false });
    const index = all.indexOf(hit) + 1;
    return { found: true, wrapped, index, count: all.length, message: t(wrapped ? 'find.wrapped' : 'find.found', { i: index, n: all.length }) };
  }

  const ops = {
    // ───────── find and replace in the document
    findNext: (a) => find(a, false),
    findPrev: (a) => find(a, true),
    async findStep({ backwards }) {
      if (!lastFind) { app.popups.open('find', {}); return null; }
      return find(lastFind, backwards);
    },
    /** Ctrl+F3: the word at the caret, without the window. */
    findWord({ backwards }) {
      const ed = need();
      const w = ed.selection().empty ? ed.wordAtCursor()?.text : ed.selection().text;
      if (!w) return null;
      const r = find({ pattern: { value: w, regex: false, caseSensitive: true, wholeWord: ed.selection().empty }, wrap: true }, backwards);
      app.notify(r.found ? 'info' : 'warning', r.message);
      return r;
    },
    count(a) {
      const ed = need();
      const n = matchesIn(ed, a.pattern, scopeOf(ed, a)).length;
      remember(a.pattern.value);
      return { count: n, message: t('find.count', { n }) };
    },
    markAll(a) {
      const ed = need();
      const all = matchesIn(ed, a.pattern, scopeOf(ed, a));
      ed.setMarks(all.map((m) => ({ from: m.from, to: m.to })));
      remember(a.pattern.value);
      return { count: all.length, message: t('find.marked', { n: all.length }) };
    },
    /** Every match as carets (multi-selection). */
    selectAll(a) {
      const ed = need();
      const all = matchesIn(ed, a.pattern, scopeOf(ed, a), { limit: 5000 });
      if (!all.length) return { count: 0, message: t('find.notFound') };
      ed.view.dispatch({ selection: EditorSelection.create(all.map((m) => EditorSelection.range(m.from, m.to))) });
      return { count: all.length, message: t('find.selected', { n: all.length }) };
    },
    /** Find all: the list in the bottom panel (UltraEdit "list lines containing string"). */
    findAll(a) {
      const ed = need();
      const tab = app.activeTab();
      const all = matchesIn(ed, a.pattern, scopeOf(ed, a), { limit: app.settings().findAllLimit });
      const d = ed.doc();
      const matches = all.map((m) => { const line = d.lineAt(m.from); return { line: line.number, col: m.from - line.from, len: m.to - m.from, text: line.text, from: m.from }; });
      ed.setMarks(all.map((m) => ({ from: m.from, to: m.to })));
      remember(a.pattern.value);
      app.showResults({ title: t('results.find', { value: a.pattern.value }), total: all.length, files: matches.length ? [{ path: app.indexKey(tab), count: matches.length, matches }] : [] });
      return { count: all.length, message: t('find.count', { n: all.length }) };
    },
    replace(a) {
      const ed = need();
      const sel = ed.view.state.selection.main;
      const re = patternRegex(a.pattern, { global: false });
      const selected = ed.view.state.sliceDoc(sel.from, sel.to);
      remember(a.replacement, 'replaceHistory');
      const whole = new RegExp(`^(?:${re.source})$`, re.flags);
      if (!sel.empty && whole.test(selected)) {
        const out = a.pattern.regex ? selected.replace(new RegExp(`^(?:${re.source})$`, re.flags), unescape(a.replacement)) : unescape(a.replacement);
        ed.view.dispatch({ changes: { from: sel.from, to: sel.to, insert: out }, selection: { anchor: sel.from + out.length }, userEvent: 'input.replace' });
      }
      return find(a, false);
    },
    replaceAll(a) {
      const ed = need();
      const { from, to } = scopeOf(ed, a);
      const re = patternRegex(a.pattern);
      const text = ed.view.state.sliceDoc(from, to);
      let n = 0;
      const rep = unescape(a.replacement);
      const out = text.replace(re, (...m) => { n += 1; return a.pattern.regex ? rep.replace(/\$(\d+|&)/g, (x, g) => (g === '&' ? m[0] : m[Number(g)] ?? '')) : rep; });
      if (n) ed.view.dispatch({ changes: { from, to, insert: out }, userEvent: 'input.replace' });
      remember(a.pattern.value);
      remember(a.replacement, 'replaceHistory');
      return { count: n, message: t('find.replaced', { n }) };
    },
    clearMarks() { app.activeEditor()?.setMarks([]); return true; },
    checkRegex: ({ value }) => { try { patternRegex({ value, regex: true }); return { ok: true }; } catch (error) { return { ok: false, error: error.message }; } },

    // ───────── find in files
    async pickFolder() { if (!app.desktop) throw new Error(t('devices.desktopOnly')); return native.chooseFolder(app.settings().lastDirectory); },
    async findInFiles(a) {
      const pattern = a.pattern;
      remember(pattern.value);
      app.updateSettings({ fifInclude: a.include ?? '', fifExclude: a.exclude ?? '' }, { quiet: true });
      let r;
      if (a.scope === 'open') {
        const files = [];
        let count = 0;
        for (const tab of app.docs.tabs.filter((x) => x.kind === 'text')) {
          const all = matchesIn(tab.editor, pattern, {}, { limit: 5000 });
          if (!all.length) continue;
          count += all.length;
          const d = tab.editor.doc();
          files.push({ path: app.indexKey(tab), count: all.length, matches: all.map((m) => { const line = d.lineAt(m.from); return { line: line.number, col: m.from - line.from, len: m.to - m.from, text: line.text, from: m.from }; }) });
        }
        r = { files, count, fileCount: app.docs.tabs.length };
      } else if (app.desktop && (a.scope === 'folder' || (a.scope === 'project' && app.projects.current))) {
        const roots = a.scope === 'folder' ? [a.folder].filter(Boolean) : app.projects.current.roots;
        if (!roots.length) throw new Error(t('find.noFolder'));
        r = await app.withProgress('progress.findInFiles', pattern.value, (op) => native.invoke('src_find_in_files', { roots, include: a.include ?? '', exclude: a.exclude ?? '', pattern, limit: app.settings().findAllLimit, fallback: app.settings().fallbackEncoding, op }), { delay: 200, cancellable: true });
      } else {
        // the browser (or no project): the texts the symbol database holds
        r = await core('searchIndex', { pattern, include: a.include ?? '', exclude: a.exclude ?? '', limit: app.settings().findAllLimit });
      }
      app.showResults({ title: t('results.findInFiles', { value: pattern.value }), total: r.count, truncated: r.truncated, files: r.files });
      return { count: r.count, files: r.files.length, searched: r.fileCount, message: t('fif.done', { n: r.count.toLocaleString(), files: r.files.length, searched: r.fileCount }) };
    },
    async replaceInFiles(a) {
      if (!app.desktop) {
        // the browser: open documents only
        let total = 0;
        for (const tab of app.docs.tabs.filter((x) => x.kind === 'text' && !x.doc.readonly)) {
          const re = patternRegex(a.pattern);
          const text = tab.editor.text();
          let n = 0;
          const rep = unescape(a.replacement);
          const out = text.replace(re, (...m) => { n += 1; return a.pattern.regex ? rep.replace(/\$(\d+|&)/g, (x, g) => (g === '&' ? m[0] : m[Number(g)] ?? '')) : rep; });
          if (n) { tab.editor.setText(out); total += n; }
        }
        return { count: total, message: t('rif.done', { n: total, files: '' }) };
      }
      const found = await ops.findInFiles({ ...a });
      if (!found.count) return { count: 0, message: t('find.notFound') };
      const list = await app.withProgress('progress.findInFiles', a.pattern.value, (op) => native.invoke('src_find_in_files', { roots: a.scope === 'folder' ? [a.folder] : app.projects.current?.roots ?? [], include: a.include ?? '', exclude: a.exclude ?? '', pattern: a.pattern, limit: 1000000, fallback: app.settings().fallbackEncoding, op }), { delay: 200 });
      const paths = list.files.map((f) => f.path);
      if (await app.ask({ kind: 'rif', icon: 'replaceInFiles', title: t('action.replaceInFiles'), message: t('rif.confirm', { n: list.count.toLocaleString(), files: paths.length }), buttons: [{ id: 'cancel', label: t('common.cancel'), primary: true }, { id: 'replace', label: t('find.replaceAll'), icon: 'replaceAll', danger: true }] }) !== 'replace') return { count: 0, message: t('notice.cancelled') };
      // open documents are changed in their editor (undoable), the rest on disk
      const openPaths = new Set();
      for (const tab of app.docs.tabs.filter((x) => x.kind === 'text' && x.doc.path)) {
        if (!paths.some((p) => p.toLowerCase() === tab.doc.path.toLowerCase())) continue;
        openPaths.add(tab.doc.path.toLowerCase());
        const re = patternRegex(a.pattern);
        const rep = unescape(a.replacement);
        tab.editor.setText(tab.editor.text().replace(re, (...m) => (a.pattern.regex ? rep.replace(/\$(\d+|&)/g, (x, g) => (g === '&' ? m[0] : m[Number(g)] ?? '')) : rep)));
      }
      const rest = paths.filter((p) => !openPaths.has(p.toLowerCase()));
      const r = await app.withProgress('progress.replaceInFiles', a.pattern.value, (op) => native.invoke('src_replace_in_files', { files: rest, pattern: a.pattern, replacement: a.replacement, backup: Boolean(a.backup), fallback: app.settings().fallbackEncoding, op }), { delay: 200, cancellable: true });
      remember(a.replacement, 'replaceHistory');
      if (app.projects.current) app.projects.rebuild();
      return { count: r.count, errors: r.errors, message: t('rif.done', { n: r.count.toLocaleString(), files: r.changed.length + openPaths.size }) };
    },

    // ───────── go to
    gotoInfo() {
      const tab = app.activeTab();
      if (tab?.kind === 'text') { const c = tab.editor.cursor(); return { kind: 'text', line: c.line, col: c.col, lines: c.lines, length: c.length }; }
      if (tab?.hex) return { kind: 'hex', offset: tab.hex.caret, length: tab.hex.bytes.length };
      return null;
    },
    goto(a) {
      const tab = app.activeTab();
      const text = String(a.value ?? '').trim();
      if (tab?.hex) {
        const n = /^0x/i.test(text) ? parseInt(text.slice(2), 16) : /h$/i.test(text) ? parseInt(text, 16) : Number(text);
        if (!Number.isFinite(n)) return { ok: false, error: t('goto.bad') };
        tab.hex.goto(n);
        return { ok: true };
      }
      const ed = need();
      app.intel.pushHistory();
      if (a.mode === 'offset') { const n = Number(text); if (!Number.isFinite(n)) return { ok: false, error: t('goto.bad') }; ed.select(n, n); return { ok: true }; }
      const m = /^([+-]?\d+)?(?:\s*[:,]\s*(\d+))?$/.exec(text);
      if (!m) return { ok: false, error: t('goto.bad') };
      let line = m[1] ? Number(m[1]) : ed.cursor().line;
      if (/^[+-]/.test(m[1] ?? '')) line = ed.cursor().line + Number(m[1]);
      ed.gotoLine(Math.max(1, Math.min(ed.lines(), line)), m[2] ? Number(m[2]) : 1);
      return { ok: true };
    },

    // ───────── project symbols
    async symbolSearch(a) { return core('symbolSearch', { query: a.query ?? '', kinds: a.kinds ?? [], limit: a.limit ?? 400, path: a.path || undefined }); },
    async openSymbol(s) { app.intel.pushHistory(); await app.openIndexed(s.path, { line: s.line, col: (s.col ?? 0) + 1, len: s.name?.length ?? 0 }); return true; },
    async kinds() { return core('kinds'); },

    // ───────── projects
    projects() { return { list: app.projects.all(), current: app.projects.current, stats: app.projects.stats, indexing: app.projects.indexing, desktop: app.desktop, defaults: { include: app.settings().projectInclude, exclude: app.settings().projectExclude } }; },
    async projectCreate(a) {
      if (app.desktop) {
        if (!a.roots?.length) throw new Error(t('project.noRoots'));
        await app.projects.create({ name: a.name, roots: a.roots, include: a.include, exclude: a.exclude });
      } else {
        if (typeof globalThis.showDirectoryPicker !== 'function') throw new Error(t('project.webNeedsChrome'));
        const handle = await globalThis.showDirectoryPicker({ id: 'mysrc-project', mode: 'read' });
        await app.projects.create({ name: a.name || handle.name, handle, include: a.include, exclude: a.exclude });
      }
      app.enterProject();
      return ops.projects();
    },
    async projectOpen(a) { await app.projects.open(a.id); app.enterProject(); return ops.projects(); },
    async projectSave(a) { const p = app.projects.all().find((x) => x.id === a.id); if (!p) throw new Error(t('project.missing')); app.projects.update({ ...p, name: a.name ?? p.name, roots: a.roots ?? p.roots, include: a.include ?? p.include, exclude: a.exclude ?? p.exclude }); return ops.projects(); },
    async projectRebuild() { await app.projects.rebuild(); return ops.projects(); },
    async projectClose() { app.projects.close(); return ops.projects(); },
    async projectRemove(a) { app.projects.remove(a.id); return ops.projects(); },

    // ───────── compare
    compareDocs() { return app.docs.tabs.filter((x) => x.kind === 'text').map((x) => ({ id: x.id, name: x.doc.name, path: x.doc.path, active: x.id === app.docs.activeId })); },
    async compareRun(a) {
      const pick = async (v) => {
        if (v?.tabId) return app.docs.tabs.find((x) => x.id === v.tabId);
        if (v?.path) { const r = await native.invoke('src_read', { path: v.path, encoding: 'auto', fallback: app.settings().fallbackEncoding }); const l = await core('detectLanguage', { path: v.path, text: r.text.slice(0, 300) }); return { name: baseName(v.path), text: r.text, lang: l.id, readonly: true }; }
        if (v?.text != null) return { name: v.name ?? 'text', text: v.text, lang: v.lang ?? 'plaintext' };
        return null;
      };
      const left = await pick(a.left);
      const rightSide = await pick(a.right);
      if (!left || !rightSide) throw new Error(t('compare.need'));
      app.updateSettings({ compareIgnoreCase: Boolean(a.ignoreCase), compareIgnoreSpace: Boolean(a.ignoreSpace) }, { quiet: true });
      await app.openCompare(left, rightSide, { collapse: Boolean(a.collapse) });
      return true;
    },
    async pickFile() {
      if (app.desktop) { const [p] = await native.chooseAnyFiles(app.settings().lastDirectory, false); return p ? { path: p, name: baseName(p) } : null; }
      const [p] = await native.pickOpenWeb(false);
      if (!p) return null;
      const bytes = new Uint8Array(await p.file.arrayBuffer());
      const d = await core('decode', { data: toBase64(bytes), encoding: 'auto', fallback: app.settings().fallbackEncoding });
      return { name: p.file.name, text: d.text };
    },
    async compareWithFile({ path }) {
      const tab = app.activeTab();
      if (tab?.kind !== 'text') throw new Error(t('tool.noDocument'));
      return ops.compareRun({ left: { tabId: tab.id }, right: { path } });
    },
    async compareFolders(a) { return native.invoke('src_compare_folders', { a: a.a, b: a.b, include: a.include ?? '', exclude: a.exclude ?? app.settings().projectExclude }); },
    async compareFolderFile(a) { return ops.compareRun({ left: { path: a.a }, right: { path: a.b } }); },

    // ───────── sort, columns, statistics, encodings, checksums
    async sort(a) {
      const ed = need();
      const s = ed.view.state.selection.main;
      const d = ed.doc();
      const from = s.empty ? 0 : d.lineAt(s.from).from;
      const to = s.empty ? ed.length() : d.lineAt(s.to).to;
      const text = ed.view.state.sliceDoc(from, to);
      const r = await core('textOp', { op: a.op, text, options: a.options ?? {} });
      ed.replaceRange(from, to, r.text, !s.empty);
      return { message: t('sort.done', { n: r.text.split('\n').length }) };
    },
    async columns(a) {
      const ed = need();
      const s = ed.view.state.selection.main;
      const d = ed.doc();
      const fromLine = d.lineAt(s.from);
      const toLine = d.lineAt(s.to);
      const from = s.empty ? 0 : fromLine.from;
      const to = s.empty ? ed.length() : toLine.to;
      const column = a.column === 'caret' ? s.from - fromLine.from : Number(a.column) || 0;
      const r = await core('textOp', { op: a.op, text: ed.view.state.sliceDoc(from, to), options: { ...a.options, column } });
      ed.replaceRange(from, to, r.text, !s.empty);
      return { message: t('columns.done') };
    },
    async stats(a) {
      const ed = need();
      const sel = ed.selection();
      const text = a.scope === 'selection' && !sel.empty ? sel.text : ed.text();
      const r = await core('textStats', { text });
      return { ...r, selection: !sel.empty && a.scope === 'selection' };
    },
    encodingInfo() {
      const tab = app.activeTab();
      if (tab?.kind !== 'text') return null;
      return { encoding: tab.doc.encoding, bom: tab.doc.bom, eol: tab.doc.eol, list: app.encodings(), path: tab.doc.path, lossy: tab.doc.lossy };
    },
    async setEncoding(a) {
      const tab = app.activeTab();
      if (tab?.kind !== 'text') throw new Error(t('tool.noDocument'));
      if (a.mode === 'reopen') { await app.docs.reinterpret(tab, a.encoding); return { message: t('encoding.reopened', { encoding: a.encoding }) }; }
      const bad = /^utf-/.test(a.encoding) ? [] : await core('unmappable', { text: tab.editor.text(), encoding: a.encoding });
      Object.assign(tab.doc, { encoding: a.encoding, bom: /^utf-/.test(a.encoding) ? Boolean(a.bom) : false, eol: a.eol ?? tab.doc.eol, modified: true });
      tab.editor.refreshEol();
      app.renderAll();
      return { message: t('encoding.converted', { encoding: a.encoding }), unmappable: bad };
    },
    async hash(a) {
      const tab = app.activeTab();
      let args;
      if (tab?.hex) args = { data: toBase64(tab.hex.bytes) };
      else {
        const ed = need();
        const sel = ed.selection();
        const text = a.scope === 'selection' && !sel.empty ? sel.text : ed.text();
        args = { text: a.asSaved ? text.replace(/\n/g, { crlf: '\r\n', lf: '\n', cr: '\r' }[tab.doc.eol] ?? '\n') : text, encoding: a.asSaved ? tab.doc.encoding : 'utf-8', bom: a.asSaved ? tab.doc.bom : false };
      }
      if (a.text != null) args = { text: a.text, encoding: 'utf-8' };
      return core('hash', { ...args, algorithms: a.algorithms ?? [] });
    },
    insert({ text }) { app.insertText(text); return true; },
    copy({ text }) { app.copyText(text); return true; },
    async insertFile() {
      let text;
      if (app.desktop) { const [p] = await native.chooseAnyFiles(app.settings().lastDirectory, false); if (!p) return false; text = (await native.invoke('src_read', { path: p, encoding: 'auto', fallback: app.settings().fallbackEncoding })).text; }
      else { const [p] = await native.pickOpenWeb(false); if (!p) return false; text = (await core('decode', { data: toBase64(new Uint8Array(await p.file.arrayBuffer())), encoding: 'auto' })).text; }
      app.insertText(text.replace(/\r\n?/g, '\n'));
      return true;
    },

    // ───────── macros
    macros() { const last = app.lastMacro(); const n = describeSteps(last); return { list: loadMacros().map((m) => ({ ...m, summary: describeSteps(m.steps), text: stepsToText(m.steps) })), last: { steps: last, summary: n, text: stepsToText(last) }, recording: app.recorder().recording }; },
    macroRecord() { app.run('macroRecord'); return ops.macros(); },
    async macroPlay(a) { const steps = a.name ? loadMacros().find((m) => m.name === a.name)?.steps : a.text != null ? textToSteps(a.text) : app.lastMacro(); await app.playMacro(steps, a.times === 'end' ? Infinity : Math.max(1, Number(a.times) || 1)); return ops.macros(); },
    macroSave(a) { const steps = a.text != null ? textToSteps(a.text) : app.lastMacro(); saveMacros(putMacro(loadMacros(), a.name, steps)); return ops.macros(); },
    macroDelete(a) { saveMacros(loadMacros().filter((m) => m.name !== a.name)); return ops.macros(); },
    macroUse(a) { const m = loadMacros().find((x) => x.name === a.name); if (m) app.setLastMacro(m.steps); return ops.macros(); },
    macroParse(a) { const steps = textToSteps(a.text); return { summary: describeSteps(steps) }; },

    // ───────── scripts (UltraEdit JavaScript scripting)
    scripts() { return loadList(SCRIPTS_KEY); },
    scriptSave(a) { const list = loadList(SCRIPTS_KEY).filter((x) => x.id !== a.id); const item = { id: a.id ?? id(), name: a.name || 'script', source: a.source }; list.push(item); saveList(SCRIPTS_KEY, list); return { list, id: item.id }; },
    scriptDelete(a) { const list = loadList(SCRIPTS_KEY).filter((x) => x.id !== a.id); saveList(SCRIPTS_KEY, list); return list; },
    async scriptRun(a) { return runScript(a.source); },

    // ───────── the user's tools
    userTools() { return { list: loadList(TOOLS_KEY), desktop: app.desktop }; },
    userToolSave(a) { const list = loadList(TOOLS_KEY).filter((x) => x.id !== a.tool.id); const tool = { ...a.tool, id: a.tool.id ?? id() }; list.push(tool); saveList(TOOLS_KEY, list); return { list, id: tool.id }; },
    userToolDelete(a) { const list = loadList(TOOLS_KEY).filter((x) => x.id !== a.id); saveList(TOOLS_KEY, list); return { list }; },
    async runUserTool(a) {
      if (!app.desktop) throw new Error(t('devices.desktopOnly'));
      const tool = a.tool ?? loadList(TOOLS_KEY).find((x) => x.id === a.id);
      if (!tool) throw new Error(t('usertools.missing'));
      const tab = app.activeTab();
      if (tool.save && tab?.kind === 'text' && tab.doc.modified && tab.doc.path) await app.docs.save(tab);
      const doc = tab?.doc;
      const ed = tab?.kind === 'text' ? tab.editor : null;
      const c = ed?.cursor();
      const vars = { f: doc?.path ?? '', n: doc?.name?.replace(/\.[^.]*$/, '') ?? '', e: doc?.name?.includes('.') ? doc.name.split('.').pop() : '', p: dirName(doc?.path ?? ''), l: c?.line ?? '', c: c?.col ?? '', s: ed?.selectedText() ?? '', w: ed?.wordAtCursor()?.text ?? '', r: app.projects.current?.roots?.[0] ?? '' };
      const fill = (s) => String(s ?? '').replace(/%([fnepclswr%])/g, (m, k) => (k === '%' ? '%' : String(vars[k] ?? '')));
      const args = (tool.args ?? '').match(/"[^"]*"|\S+/g)?.map((x) => fill(x.replace(/^"|"$/g, ''))) ?? [];
      const op = `tool-${id()}`;
      app.startOutput(`${tool.name}: ${fill(tool.program)} ${args.join(' ')}`, op);
      try {
        const r = await native.invoke('src_run_tool', { program: fill(tool.program), args, cwd: fill(tool.cwd) || vars.p || null, shell: Boolean(tool.shell), input: tool.stdin === 'selection' ? vars.s : tool.stdin === 'document' ? ed?.text() ?? '' : null, op });
        app.endOutput(r.code);
        if (tool.output === 'replace' && ed && r.code === 0) { const s = ed.view.state.selection.main; if (s.empty) ed.setText(r.stdout); else ed.replaceRange(s.from, s.to, r.stdout); }
        else if (tool.output === 'newDoc') await app.docs.openText(r.stdout, `${tool.name}.txt`);
        else if (tool.output === 'insert' && ed) app.insertText(r.stdout);
        app.notify(r.code === 0 ? 'success' : 'warning', t('usertools.finished', { name: tool.name, code: r.code ?? '?', ms: r.ms }));
        if (tool.reload && tab?.doc.path) await app.docs.reload(tab, { quiet: true });
        return { code: r.code };
      } catch (error) { app.endOutput(null); throw error; }
    },

    // ───────── smart rename (Source Insight)
    async renamePreview(a) {
      const r = await core('references', { name: a.name, limit: 100000 });
      const byFile = new Map();
      for (const x of r.items) { if (!byFile.has(x.path)) byFile.set(x.path, []); byFile.get(x.path).push(x); }
      return { total: r.total, files: [...byFile.entries()].map(([path, items]) => ({ path, count: items.length, lines: items.slice(0, 5).map((x) => ({ line: x.line, text: x.text.trim().slice(0, 140) })) })) };
    },
    async renameApply(a) {
      if (!/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(a.newName)) throw new Error(t('rename.badName'));
      let files = 0;
      let count = 0;
      const errors = [];
      for (const path of a.files) {
        const open = app.docs.tabs.find((x) => x.kind === 'text' && app.indexKey(x)?.toLowerCase() === path.toLowerCase());
        try {
          if (open) await core('indexFile', { path, text: open.editor.text(), lang: open.doc.lang });
          const r = await core('renameText', { path, name: a.name, newName: a.newName });
          if (!r.count) continue;
          if (open) open.editor.setText(r.text, { userEvent: 'input.rename' });
          else if (app.desktop && !path.startsWith('samples/') && !path.startsWith('untitled/')) {
            // the file keeps its encoding and BOM; its line breaks are in the text already ("lf" writes them as they are)
            const info = await native.invoke('src_read', { path, encoding: 'auto', fallback: app.settings().fallbackEncoding });
            await native.invoke('src_write', { path, text: r.text, encoding: info.encoding, bom: info.bom, eol: 'lf', backup: Boolean(a.backup) });
          } else continue;
          await core('indexFile', { path, text: r.text });
          files += 1;
          count += r.count;
        } catch (error) { errors.push(`${path}: ${error.message ?? error}`); }
      }
      app.projects.refreshFiles();
      return { files, count, errors, message: t('rename.done', { n: count, files }) };
    },

    // ───────── snippets (clips)
    snippets() { return loadList(TEMPLATES_KEY); },
    snippetSave(a) { const list = loadList(TEMPLATES_KEY).filter((x) => x.id !== a.id); const item = { id: a.id ?? id(), name: a.name || 'clip', trigger: a.trigger ?? '', text: a.text ?? '', lang: a.lang ?? '' }; list.push(item); list.sort((x, y) => x.name.localeCompare(y.name)); saveList(TEMPLATES_KEY, list); return { list, id: item.id }; },
    snippetDelete(a) { const list = loadList(TEMPLATES_KEY).filter((x) => x.id !== a.id); saveList(TEMPLATES_KEY, list); return list; },
    snippetInsert(a) { const s = loadList(TEMPLATES_KEY).find((x) => x.id === a.id); if (s) app.insertSnippet(s); return true; },
    selectionText() { return app.activeEditor()?.selectedText() ?? ''; },
    openTool(a) { setTimeout(() => app.popups.open(a.kind, a.params ?? {}), 50); return true; },
    help({ topic }) { app.openDocWindow('guide'); void topic; return true; },
  };

  /** Runs a user script with an `editor` object (UltraEdit's activeDocument) and `app`. One undo step per call. */
  async function runScript(source) {
    const log = [];
    const ed = app.activeEditor();
    const doc = () => { if (!ed) throw new Error(t('tool.noDocument')); return ed; };
    const editor = {
      get text() { return doc().text(); }, set text(v) { doc().setText(String(v)); },
      get selection() { return doc().selectedText(); },
      replaceSelection(v) { const e = doc(); e.view.dispatch(e.view.state.replaceSelection(String(v))); },
      insert(v) { app.insertText(String(v)); },
      get line() { return doc().cursor().line; }, get column() { return doc().cursor().col; },
      get lineCount() { return doc().lines(); },
      lineText(n) { return doc().lineText(n); },
      gotoLine(n, c = 1) { doc().gotoLine(n, c); },
      select(from, to) { doc().select(from, to); },
      find(value, o = {}) { return find({ pattern: { value, ...o }, wrap: o.wrap !== false }, Boolean(o.backwards)).found; },
      replaceAll(value, replacement, o = {}) { return ops.replaceAll({ pattern: { value, ...o }, replacement }).count; },
      get name() { return app.activeTab()?.doc.name; }, get path() { return app.activeTab()?.doc.path; }, get language() { return app.activeTab()?.doc.lang; },
    };
    const api = {
      run: (cmdId) => app.run(cmdId), notify: (text) => app.notify('info', String(text)), newDocument: (text = '', lang = 'plaintext') => app.docs.newDocument({ text, lang }),
      core: (method, args) => core(method, args), textOp: async (op, text, options) => (await core('textOp', { op, text, options })).text,
    };
    const print = (...args) => log.push(args.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
    const started = performance.now();
    // eslint-disable-next-line no-new-func
    const fn = new Function('editor', 'app', 'print', 'console', `"use strict"; return (async () => {\n${source}\n})();`);
    try {
      const result = await fn(editor, api, print, { log: print, error: print, warn: print });
      if (result !== undefined) log.push(`→ ${typeof result === 'string' ? result : JSON.stringify(result)}`);
      return { ok: true, log, ms: Math.round(performance.now() - started) };
    } catch (error) {
      return { ok: false, log, error: String(error?.stack ?? error?.message ?? error) };
    }
  }

  Object.assign(ops, extraOps(app));

  async function handle({ tool, op, args, seq }) {
    const reply = (payload) => app.popups.post(tool, { type: 'tool-reply', seq, ...payload });
    try {
      const fn = ops[op];
      if (!fn) throw new Error(`unknown tool operation ${op}`);
      reply({ result: (await fn(args ?? {})) ?? null });
    } catch (error) {
      reply({ error: String(error?.message ?? error) });
    }
  }

  return { handle, ops, runScript, get lastFind() { return lastFind; } };
}

export { fromBase64 };
